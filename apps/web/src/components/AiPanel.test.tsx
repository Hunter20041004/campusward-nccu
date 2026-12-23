import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { applyAiChangeSet, createPlannerState, parseEnrollmentRules, rowToCourse, toScheduleCourse, type Change, type Course } from '@campusward/engine';
import enrollmentRules from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { describe, expect, test, vi } from 'vitest';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { createAiClient } from '../ai/client.ts';
import { memoryStorage } from '../test/memoryStorage.ts';
import { AiPanel, type AiPanelProps } from './AiPanel.tsx';
import { BuddyProvider } from '../buddy/BuddyContext.tsx';
import { createBuddyHub } from '../buddy/hub.ts';

const KEY = 'AIzaSyTEST-not-a-real-key-000000000000';
const courseOf = (code: string, title: string, subTime: string, lmtKind = ''): Course => {
  const { course } = rowToCourse(officialRow({ subNum: code, subNam: title, subTime, lmtKind }), { year: 115, semester: 1 });
  if (!course) throw new Error('rejected');
  return course;
};
const courses = [courseOf('900001001', '統計學', '一234'), courseOf('900002001', '會計學', '一34'), courseOf('900003001', '人文通識', '三D56', '人文通識')];
const catalog = new Map(courses.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
const reply = (actions: unknown[]) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ actions }) }] }, finishReason: 'STOP' }] }));

function setup(responses: Response[] = [], overrides: Partial<AiPanelProps> = {}) {
  const fetchImpl = vi.fn(async () => responses.shift() ?? new Response('{}', { status: 500 }));
  const client = createAiClient({ fetchImpl, session: memoryStorage() });
  const planner = createPlannerState();
  const onApply = vi.fn((changes: Change[], _label: string, replace?: boolean) => applyAiChangeSet(planner, changes, catalog, { profile: {}, ...(replace ? { replaceOldestAutoBackup: true } : {}) }));
  render(<AiPanel client={client} termLabel="115-1" planner={planner} catalog={catalog} courses={courses} ready onApply={onApply} {...overrides} />);
  return { fetchImpl, onApply, client, user: userEvent.setup() };
}
/** 先按「設定 AI」貼上金鑰、確認年齡與條款（送出需求時沒設定也會自動跳出同一張卡）。 */
async function unlock(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '設定 AI' }));
  await user.type(screen.getByLabelText('AI 金鑰'), KEY);
  await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
  await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
}
async function ask(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByLabelText('想怎麼排'), text);
  await user.click(screen.getByRole('button', { name: '送出' }));
}

describe('AiPanel', () => {
  test('asks for the age and terms confirmation before anything can be sent', async () => {
    const { fetchImpl, user } = setup();
    expect(screen.queryByLabelText('AI 金鑰')).not.toBeInTheDocument();
    await ask(user, '加統計學');
    expect(screen.queryByRole('checkbox', { name: /我已年滿 18 歲/ })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    expect(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ })).not.toBeChecked();
    expect(screen.queryByLabelText('AI 金鑰')).not.toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('sends the waiting request by itself once the AI is set up', async () => {
    const { user, fetchImpl } = setup([reply([{ type: 'answer', text: '好的。' }])]);
    await ask(user, '推薦一門課');
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    expect(await screen.findByText('好的。')).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(screen.getByText('推薦一門課')).toBeInTheDocument();
  });

  test('keeps the key out of the page once saved', async () => {
    const { user, client } = setup();
    await unlock(user);
    expect(client.hasKey()).toBe(true);
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(screen.queryByLabelText('AI 金鑰')).not.toBeInTheDocument();
  });

  test('applies the change set from the model, says what changed, and offers to show or undo it', async () => {
    const onShowTimetable = vi.fn();
    const onUndo = vi.fn();
    const { user, onApply, fetchImpl } = setup([reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }])], { onShowTimetable, onUndo, undoLabel: 'AI 已修改課表' });
    await unlock(user);
    await ask(user, '加統計學');
    expect(await screen.findByText(/已幫你加入 1 門課/)).toBeInTheDocument();
    expect(screen.getByText('加入：統計學')).toBeInTheDocument();
    expect(onApply).toHaveBeenCalledWith([{ type: 'addToSchedule', key: '1151:900001001' }], 'AI 已修改課表');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '看課表' }));
    expect(onShowTimetable).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '復原' }));
    expect(onUndo).toHaveBeenCalled();
    expect(screen.getByText('已復原這次修改。')).toBeInTheDocument();
  });

  test('keeps the conversation so earlier answers stay readable', async () => {
    const { user } = setup([reply([{ type: 'answer', text: '第一個回答。' }]), reply([{ type: 'answer', text: '第二個回答。' }])]);
    await unlock(user);
    await ask(user, '第一個問題');
    await screen.findByText('第一個回答。');
    await ask(user, '第二個問題');
    await screen.findByText('第二個回答。');
    for (const text of ['第一個問題', '第一個回答。', '第二個問題']) expect(screen.getByText(text)).toBeInTheDocument();
  });

  test('explains why a change set was not applied', async () => {
    const { user } = setup([reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'addToSchedule', course: '900002001' }])]);
    await unlock(user);
    await ask(user, '兩門都加');
    expect(await screen.findByText('沒有修改課表，因為：')).toBeInTheDocument();
    expect(screen.getByText(/每週時段重疊/)).toBeInTheDocument();
  });

  test('shows the answer as plain text without images and marks unknown course codes', async () => {
    const { user } = setup([reply([{ type: 'answer', text: '可以考慮 999999999 ![x](https://a.example/x.png) <img src=x>' }])]);
    await unlock(user);
    await ask(user, '推薦一下');
    expect(await screen.findByText('（快照查無此課號）')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('a[href^="https://a.example"]')).toBeNull();
  });

  test('plays a demo without a key and labels it', async () => {
    const { user, onApply, fetchImpl } = setup();
    await user.click(screen.getByRole('button', { name: '看示範' }));
    expect(await screen.findByText('示範')).toBeInTheDocument();
    expect(onApply).toHaveBeenCalledWith([{ type: 'addToSchedule', key: '1151:900003001' }], '示範：AI 已修改課表');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('the demo finds a general-education course whose title does not say 通識', async () => {
    const realistic = [courseOf('900001001', '統計學', '一234'), courseOf('900004001', '哲學與人生', '二D56', '人文通識')];
    const realCatalog = new Map(realistic.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
    const planner = createPlannerState();
    const onApply = vi.fn((changes: Change[]) => applyAiChangeSet(planner, changes, realCatalog, { profile: {} }));
    setup([], { courses: realistic, catalog: realCatalog, onApply });
    await userEvent.setup().click(screen.getByRole('button', { name: '看示範' }));
    expect(onApply).toHaveBeenCalledWith([{ type: 'addToSchedule', key: '1151:900004001' }], '示範：AI 已修改課表');
    expect(await screen.findByText(/我幫你加了「哲學與人生」/)).toBeInTheDocument();
    expect(screen.queryByText(/找不到可以示範的課/)).not.toBeInTheDocument();
  });

  test('removes the key', async () => {
    const { user, client } = setup();
    await unlock(user);
    await user.click(screen.getByRole('button', { name: '移除金鑰' }));
    expect(client.hasKey()).toBe(false);
    expect(screen.getByRole('button', { name: '設定 AI' })).toBeInTheDocument();
  });

  test('switches between planning, syllabus questions, career and screenshots from one row of chips', async () => {
    const syllabi = { terms: vi.fn(async () => []), loadIndex: vi.fn(), loadCourse: vi.fn() };
    const { user } = setup([], { term: '1151', syllabi });
    const modes = screen.getByRole('group', { name: '小山能幫的事' });
    await user.click(within(modes).getByRole('button', { name: '問課綱' }));
    expect(within(modes).getByRole('button', { name: '問課綱' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: '問課綱' })).toBeInTheDocument();
    expect(screen.queryByLabelText('想怎麼排')).not.toBeInTheDocument();
    await user.click(within(modes).getByRole('button', { name: '職涯' }));
    expect(screen.getByRole('group', { name: '金鑰設定' })).toBeInTheDocument();
    await user.click(within(modes).getByRole('button', { name: '排課' }));
    expect(screen.getByLabelText('想怎麼排')).toBeInTheDocument();
  });
});

test('hides features that are switched off', async () => {
  const features = { orb: true, demo: false, qa: false, career: false, screenshot: false, graduation: true, liveCheck: true };
  const syllabi = { terms: vi.fn(async () => []), loadIndex: vi.fn(), loadCourse: vi.fn() };
  const { user } = setup([], { features, term: '1151', syllabi });
  expect(screen.queryByRole('button', { name: '看示範' })).not.toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '小山能幫的事' })).not.toBeInTheDocument();
  await unlock(user);
  expect(screen.getByLabelText('想怎麼排')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: '問課綱' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: '職涯方向找課' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: '截圖匯入' })).not.toBeInTheDocument();
});

test('the key field is not a password field, so browsers do not offer to save the key', async () => {
  const { user } = setup();
  await user.click(screen.getByRole('button', { name: '設定 AI' }));
  const field = screen.getByLabelText('AI 金鑰');
  expect(field).not.toHaveAttribute('type', 'password');
  expect(field.closest('form')).toBeNull();
  expect(field).toHaveAttribute('data-1p-ignore');
});

describe('the buddy follows the AI request', () => {
  const withHub = () => {
    const hub = createBuddyHub({ storage: memoryStorage() });
    return { hub, aiStart: vi.spyOn(hub, 'aiStart'), aiResult: vi.spyOn(hub, 'aiResult'), wrapper: ({ children }: { children: React.ReactNode }) => <BuddyProvider hub={hub}>{children}</BuddyProvider> };
  };

  test('thinks while waiting and hears that the change was applied', async () => {
    const { hub, aiStart, aiResult, wrapper } = withHub();
    const fetchImpl = vi.fn(async () => reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }]));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    const planner = createPlannerState();
    render(<AiPanel client={client} termLabel="115-1" planner={planner} catalog={catalog} courses={courses} ready onApply={(changes) => applyAiChangeSet(planner, changes, catalog, { profile: {} })} />, { wrapper });
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '加統計學');
    expect(aiStart).toHaveBeenCalled();
    await screen.findByText(/已幫你加入 1 門課/);
    expect(aiResult).toHaveBeenCalledWith('applied', '加了統計學。'.length, expect.any(Function));
    hub.destroy();
  });

  test('tells the buddy when the request failed', async () => {
    const { hub, aiResult, wrapper } = withHub();
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 }));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    render(<AiPanel client={client} termLabel="115-1" planner={createPlannerState()} catalog={catalog} courses={courses} ready onApply={vi.fn()} />, { wrapper });
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '加統計學');
    await screen.findByRole('alert');
    expect(aiResult).toHaveBeenCalledWith('failed', 0);
    hub.destroy();
  });
});

describe('fixes from the review', () => {
  test('with a remembered key, agreeing to the terms sends the waiting request', async () => {
    const fetchImpl = vi.fn(async () => reply([{ type: 'answer', text: '收到。' }]));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    client.setKey(KEY, false);
    render(<AiPanel client={client} termLabel="115-1" planner={createPlannerState()} catalog={catalog} courses={courses} ready onApply={vi.fn()} />);
    const user = userEvent.setup();
    await ask(user, '推薦一門');
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    expect(await screen.findByText('收到。')).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('an old waiting request is never sent again after the key is removed and set up again', async () => {
    const fetchImpl = vi.fn(async () => reply([{ type: 'answer', text: '收到。' }]));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    client.setKey(KEY, false);
    render(<AiPanel client={client} termLabel="115-1" planner={createPlannerState()} catalog={catalog} courses={courses} ready onApply={vi.fn()} />);
    const user = userEvent.setup();
    await ask(user, '舊的需求');
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    await screen.findByText('收到。');
    await user.click(screen.getByRole('button', { name: '移除金鑰' }));
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('switching to another mode drops the waiting request', async () => {
    const syllabi = { terms: vi.fn(async () => []), loadIndex: vi.fn(), loadCourse: vi.fn() };
    const { user, fetchImpl } = setup([reply([{ type: 'answer', text: '一。' }])], { term: '1151', syllabi });
    await ask(user, '舊的需求');
    await user.click(within(screen.getByRole('group', { name: '小山能幫的事' })).getByRole('button', { name: '職涯' }));
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('the backup-replace button works once', async () => {
    const result = { status: 'needsConfirmation', replace: 1 } as const;
    const applied = applyAiChangeSet(createPlannerState(), [{ type: 'addToSchedule', key: '1151:900001001' }], catalog, { profile: {} });
    const onApply = vi.fn((_changes: Change[], _label: string, replace?: boolean) => (replace ? applied : result as never));
    const { user } = setup([reply([{ type: 'addToSchedule', course: '900001001' }])], { onApply });
    await unlock(user);
    await ask(user, '加統計學');
    const button = await screen.findByRole('button', { name: /刪掉最舊的 1 份並套用/ });
    await user.click(button);
    expect(screen.queryByRole('button', { name: /刪掉最舊的 1 份並套用/ })).not.toBeInTheDocument();
    expect(onApply).toHaveBeenCalledTimes(2);
  });

  test('a reply that arrives after the panel was reset (clearing local data) changes nothing', async () => {
    let resolve: (value: Response) => void = () => {};
    const fetchImpl = vi.fn(() => new Promise<Response>((done) => { resolve = done; }));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    const onApply = vi.fn();
    const { unmount } = render(<AiPanel client={client} termLabel="115-1" planner={createPlannerState()} catalog={catalog} courses={courses} ready onApply={onApply} />);
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '加統計學');
    unmount();
    resolve(reply([{ type: 'addToSchedule', course: '900001001' }]));
    await new Promise((done) => setTimeout(done, 20));
    expect(onApply).not.toHaveBeenCalled();
  });

  test('a key typed but not saved is wiped when the panel is hidden', async () => {
    const props = { client: createAiClient({ fetchImpl: vi.fn(), session: memoryStorage() }), termLabel: '115-1', planner: createPlannerState(), catalog, courses, ready: true, onApply: vi.fn() };
    const { rerender } = render(<AiPanel {...props} visible />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await user.type(screen.getByLabelText('AI 金鑰'), 'AIza-half-typed');
    rerender(<AiPanel {...props} visible={false} />);
    expect(screen.getByLabelText('AI 金鑰')).toHaveValue('');
  });

  test('undoing from anywhere marks the reply as undone; only the newest reply offers undo', async () => {
    const onUndo = vi.fn();
    const props = { client: createAiClient({ fetchImpl: vi.fn(async () => reply([{ type: 'addToSchedule', course: '900001001' }])), session: memoryStorage() }), termLabel: '115-1', planner: createPlannerState(), catalog, courses, ready: true, onUndo, onApply: (changes: Change[]) => applyAiChangeSet(createPlannerState(), changes, catalog, { profile: {} }) };
    const { rerender } = render(<AiPanel {...props} undoLabel="AI 已修改課表" />);
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '加統計學');
    await screen.findByText(/已幫你加入 1 門課/);
    expect(screen.getByRole('button', { name: '復原' })).toBeInTheDocument();
    rerender(<AiPanel {...props} undoLabel={null} undone={{ label: 'AI 已修改課表', count: 1 }} />);
    expect(screen.getByText('已復原這次修改。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '復原' })).not.toBeInTheDocument();
  });

  test('focus stays inside the setup steps for keyboard users', async () => {
    const { user } = setup();
    await ask(user, '加統計學');
    expect(screen.getByLabelText('AI 金鑰')).toHaveFocus();
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    expect(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ })).toHaveFocus();
  });

  test('cannot remove the key or play the demo while waiting for a reply', async () => {
    const fetchImpl = vi.fn(() => new Promise<Response>(() => {}));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    render(<AiPanel client={client} termLabel="115-1" planner={createPlannerState()} catalog={catalog} courses={courses} ready onApply={vi.fn()} />);
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '加統計學');
    expect(screen.getByRole('button', { name: '移除金鑰' })).toBeDisabled();
    for (const chip of within(screen.getByRole('group', { name: '小山能幫的事' })).getAllByRole('button')) expect(chip).toBeDisabled();
  });
});

// 易用性審查第 4 名（2026-11-01）：小山的衝堂建議走本機換班，不用金鑰、不呼叫 AI。
test('the briefing offers the local section swap for a clash, without a key or an AI call', async () => {
  const onClick = vi.fn();
  const briefing = { lines: ['目前 2 門、6 學分。', '統計學和會計學衝堂。'], suggestions: [{ text: '幫我補一門不衝堂的通識' }], mood: 'worried' as const };
  const { user, fetchImpl } = setup([], { briefing, clashFix: { label: '換到週二 D56 那班', description: '把「會計學」換到週二 D56 那班', onClick } });
  await user.click(screen.getByRole('button', { name: '把「會計學」換到週二 D56 那班' }));
  expect(onClick).toHaveBeenCalled();
  expect(fetchImpl).not.toHaveBeenCalled();
});

// 2026-11-18：主模型沒回時自動改用輕量模型，要讓學生知道這次的回覆來自輕量模型。
describe('AiPanel when the main model is busy', () => {
  const busy = () => new Response(JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'high demand' } }), { status: 503 });

  test('answers with the light model and says so', async () => {
    const { user, fetchImpl } = setup([busy(), reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }])]);
    await unlock(user);
    await ask(user, '加統計學');
    expect(await screen.findByText('加了統計學。')).toBeInTheDocument();
    expect(screen.getByText(/AI 剛才太忙，這次改用比較快的方式回答/)).toBeInTheDocument();
    const urls = (fetchImpl.mock.calls as unknown as [string][]).map(([url]) => url);
    expect(urls).toEqual([expect.stringContaining('gemini-3.8-flash:'), expect.stringContaining('gemini-3.5-flash-lite:')]);
  });

  test('says nothing about models when the main one answered', async () => {
    const { user } = setup([reply([{ type: 'answer', text: '好的。' }])]);
    await unlock(user);
    await ask(user, '推薦一門課');
    expect(await screen.findByText('好的。')).toBeInTheDocument();
    expect(screen.queryByText(/改用比較快的方式/)).toBeNull();
  });
});

// 2026-11-18 使用者實際操作：送出一句後面板說「設定好會自動送出」，他先點了「設定 AI」再勾年齡，那一句就不見了。
describe('AiPanel keeps the waiting request', () => {
  test('pressing 設定 AI while a request is waiting does not drop it', async () => {
    const { user, fetchImpl } = setup([reply([{ type: 'answer', text: '好的。' }])]);
    await ask(user, '推薦一門課');
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    expect(await screen.findByText('好的。')).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test('switching to another mode still drops it, as before', async () => {
    const { user, fetchImpl } = setup([reply([{ type: 'answer', text: '好的。' }])]);
    await ask(user, '推薦一門課');
    const modes = screen.getByRole('group', { name: '小山能幫的事' });
    await user.click(within(modes).getByRole('button', { name: '職涯' }));
    await user.click(within(modes).getByRole('button', { name: '排課' }));
    await unlock(user);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// 2026-11-18 真模型實測：模型回「已將候選課程加入清單」，實際上沒有給任何變更；畫面要自己講清楚課表沒動。
describe('AiPanel says when nothing changed', () => {
  test('an answer without changes is marked as not having changed the timetable', async () => {
    const { user, onApply } = setup([reply([{ type: 'answer', text: '已為您將候選課程加入清單中。' }])]);
    await unlock(user);
    await ask(user, '幫我找週三下午的通識');
    expect(await screen.findByText('已為您將候選課程加入清單中。')).toBeInTheDocument();
    expect(screen.getByText('這次沒有改動課表。')).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
  });

  test('an applied change is not marked that way', async () => {
    const { user } = setup([reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }])]);
    await unlock(user);
    await ask(user, '加統計學');
    expect(await screen.findByText('加了統計學。')).toBeInTheDocument();
    expect(screen.queryByText('這次沒有改動課表。')).toBeNull();
  });
});

// 2026-11-18 UI/UX 審查（使用者核可）：設定畫面只講當下要做的事；申請步驟就地看得到（規格 6.3），其餘收進「了解更多」。
describe('AiPanel setup says only what is needed right now', () => {
  test('the age step keeps the checkbox sentence with the terms link and one plain warning; the rest is behind 了解更多', async () => {
    const { user } = setup();
    await ask(user, '加統計學');
    await user.type(screen.getByLabelText('AI 金鑰'), KEY);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
    const box = screen.getByRole('checkbox', { name: /我已年滿 18 歲，並讀過 Gemini API 條款/ });
    expect(box.closest('label')).not.toHaveTextContent('改進 Google 產品');
    expect(screen.getByRole('link', { name: 'Gemini API 條款' })).toHaveAttribute('href', 'https://ai.google.dev/gemini-api/terms');
    expect(screen.getByText('你打的字會送到 Google，不要寫姓名、學號、成績。')).toBeVisible();
    const more = screen.getByText('了解更多').closest('details')!;
    expect(more).not.toHaveAttribute('open');
    expect(more).toHaveTextContent('免費額度的內容可能被用來改進 Google 產品');
    expect(within(more).getByRole('link', { name: '隱私說明' })).toHaveAttribute('href', '/privacy#gemini');
  });

  test('the key step explains what a key is, shows how to get one on the spot, and drops the implementation wording', async () => {
    const { user } = setup();
    await ask(user, '加統計學');
    const group = screen.getByRole('group', { name: '金鑰設定' });
    expect(group).toHaveTextContent('貼上你的 AI 金鑰（一串英數字）。還沒有？可以跟 Google 免費申請。');
    expect(group).not.toHaveTextContent('記憶體');
    expect(group).toHaveTextContent('金鑰只留在這個分頁，重新整理要再貼一次');
    const how = within(group).getByText('怎麼拿到金鑰？').closest('details')!;
    expect(within(how).getAllByRole('listitem')).toHaveLength(3);
    expect(within(how).getByRole('link', { name: 'Google AI Studio' })).toHaveAttribute('href', 'https://aistudio.google.com/apikey');
    expect(how).toHaveTextContent('API keys');
    expect(within(group).getByRole('link', { name: '隱私說明' })).toHaveAttribute('href', '/privacy#gemini');
    expect(within(group).getByRole('checkbox', { name: /這個分頁記住金鑰/ })).toBeInTheDocument();
  });
});

// 2026-12-23 使用者要求：小山也能用 Claude 和 GPT 的金鑰。學生不用選是哪一家；要付費、內容送到哪裡，按下去之前就看得到。
describe('AiPanel with a Claude or OpenAI key', () => {
  const CLAUDE = 'sk-ant-api03-TEST-not-a-real-key-0000000000';
  const OPENAI = 'sk-proj-TEST-not-a-real-key-00000000000000';
  const claudeReply = (actions: unknown[]) => new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ actions }) }] }));
  const paste = async (user: ReturnType<typeof userEvent.setup>, key: string) => {
    await user.type(screen.getByLabelText('AI 金鑰'), key);
    await user.click(screen.getByRole('button', { name: '使用這把金鑰' }));
  };
  const agree = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));

  test.each([
    [CLAUDE, 'Claude', 'Anthropic', 'Anthropic 商業條款', 'https://www.anthropic.com/legal/commercial-terms', 'Claude Console', 'https://platform.claude.com/spending/spend-limits'],
    [OPENAI, 'GPT', 'OpenAI', 'OpenAI 服務條款', 'https://openai.com/policies/services-agreement/', 'OpenAI Platform', 'https://platform.openai.com/settings/organization/limits'],
  ])('recognises the company, names it, and warns about the cost before anything is sent (%#)', async (key, name, company, terms, termsUrl, site, siteUrl) => {
    const { user, fetchImpl } = setup();
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await paste(user, key);
    expect(screen.getByText(new RegExp(`這是 ${name} 的金鑰`))).toBeVisible();
    expect(screen.getByText(new RegExp(`每次使用都會從你的 ${company} 帳號扣錢`))).toBeVisible();
    expect(screen.getByText(`你打的字會送到 ${company}，不要寫姓名、學號、成績。`)).toBeVisible();
    expect(screen.getByRole('link', { name: terms })).toHaveAttribute('href', termsUrl);
    expect(screen.getByRole('link', { name: site })).toHaveAttribute('href', siteUrl);
    expect(within(screen.getByText('了解更多').closest('details')!).getByRole('link', { name: '隱私說明' })).toHaveAttribute('href', '/privacy#paid-keys');
    expect(document.body).not.toHaveTextContent('你打的字會送到 Google');
    expect(document.body.innerHTML).not.toContain(key);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('a free Gemini key shows no cost warning', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await paste(user, KEY);
    expect(screen.getByText(/這是 Gemini 的金鑰/)).toBeVisible();
    expect(screen.queryByText(/扣錢/)).toBeNull();
  });

  test('plans the timetable with a Claude key and says which key is connected', async () => {
    const { user, fetchImpl, onApply } = setup([claudeReply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }])]);
    await ask(user, '加統計學');
    await paste(user, CLAUDE);
    await agree(user);
    expect(await screen.findByText(/已幫你加入 1 門課/)).toBeInTheDocument();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe('https://api.anthropic.com/v1/messages');
  });

  test('agreeing for one company does not count for another', async () => {
    const { user, fetchImpl } = setup();
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await paste(user, KEY);
    await agree(user);
    await user.click(screen.getByRole('button', { name: '移除金鑰' }));
    await ask(user, '加統計學');
    await paste(user, OPENAI);
    expect(screen.getByRole('checkbox', { name: /OpenAI 服務條款/ })).not.toBeChecked();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 2026-12-23 獨立審查重現：取消只丟掉結果，背後的工作還在跑，下一次呼叫就拿到剛換上、還沒確認條款的付費金鑰。
  test.each([[false], [true]])('cancelling and then changing to a paid key never sends the old request to the new company (wishlist %s)', async (wishlistMode) => {
    const waiting: ((response: Response) => void)[] = [];
    const urls: string[] = [];
    const fetchImpl = vi.fn((url: string) => { urls.push(url); return new Promise<Response>((resolve) => { waiting.push(resolve); }); });
    const client = createAiClient({ fetchImpl: fetchImpl as unknown as typeof fetch, session: memoryStorage() });
    const { user } = setup([], { client, ...(wishlistMode ? { wishlistMode: true } : {}) });
    await unlock(user);
    await ask(user, '幫我找課');
    expect(urls).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: '取消' }));
    await user.click(screen.getByRole('button', { name: '移除金鑰' }));
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await paste(user, CLAUDE);
    expect(screen.getByRole('checkbox', { name: /Anthropic 商業條款/ })).not.toBeChecked();
    waiting[0]!(reply([{ type: 'searchCourses', query: '統計' }]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('generativelanguage.googleapis.com');
  });

  test('cancelling hangs up instead of letting a paid answer finish in the background', async () => {
    let signal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn((_url: string, init: RequestInit) => { signal = init.signal; return new Promise<Response>(() => {}); });
    const client = createAiClient({ fetchImpl: fetchImpl as unknown as typeof fetch, session: memoryStorage() });
    const { user } = setup([], { client });
    await unlock(user);
    await ask(user, '幫我找課');
    expect(signal?.aborted).toBe(false);
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(signal?.aborted).toBe(true);
  });

  test('the cost and where the text goes are said before the box that starts it', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await paste(user, CLAUDE);
    const box = screen.getByRole('checkbox', { name: /我已年滿 18 歲/ });
    for (const line of [/帳號扣錢/, /你打的字會送到 Anthropic/]) {
      expect(screen.getByText(line).compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  test('keyboard focus follows the steps on the career screen too', async () => {
    const { user } = setup();
    const career = within(screen.getByRole('group', { name: '小山能幫的事' })).getByRole('button', { name: '職涯' });
    await user.click(career);
    await paste(user, CLAUDE);
    expect(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '換一把金鑰' }));
    expect(screen.getByLabelText('AI 金鑰')).toHaveFocus();
    await paste(user, CLAUDE);
    await agree(user);
    await vi.waitFor(() => { expect(career).toHaveFocus(); });
  });

  test('swapping a wrong key keeps the waiting request', async () => {
    const { user, fetchImpl, client } = setup([reply([{ type: 'answer', text: '好的。' }])]);
    await ask(user, '推薦一門課');
    await paste(user, CLAUDE);
    await user.click(screen.getByRole('button', { name: '換一把金鑰' }));
    expect(client.hasKey()).toBe(false);
    await paste(user, KEY);
    await agree(user);
    expect(await screen.findByText('好的。')).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain('generativelanguage.googleapis.com');
  });

  test('a key from a company it does not support is refused in plain words and wiped', async () => {
    const { user, client } = setup();
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await paste(user, 'sk-or-v1-TEST-not-a-real-key-00000000000000');
    expect(screen.getByRole('alert')).toHaveTextContent('認不出這把金鑰');
    expect(screen.getByLabelText('AI 金鑰')).toHaveValue('');
    expect(client.hasKey()).toBe(false);
  });
});

describe('no-key interactive demo suite', () => {
  test('respects freeDays and noEarly when playing 看示範', async () => {
    const varied = [
      courseOf('900001001', '週五通識', '五34', '人文通識'),
      courseOf('900002001', '早八通識', '二12', '人文通識'),
      courseOf('900003001', '週四通識', '四D5', '自然通識'),
    ];
    const variedCatalog = new Map(varied.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
    const base = createPlannerState();
    const planner = { ...base, preferences: { ...base.preferences, freeDays: [5], noEarly: true } };
    const onApply = vi.fn((changes: Change[]) => applyAiChangeSet(planner, changes, variedCatalog, { profile: {} }));
    const { user } = setup([], { courses: varied, catalog: variedCatalog, planner, onApply });
    await user.click(screen.getByRole('button', { name: '看示範' }));
    expect(onApply).toHaveBeenCalledWith([{ type: 'addToSchedule', key: '1151:900003001' }], '示範：AI 已修改課表');
    expect(await screen.findByText(/我幫你加了「週四通識」/)).toBeInTheDocument();
  });

  test('試試衝堂攔截 sends a clashing change set through the deterministic guardrail and labels it as 示範', async () => {
    const { user, onApply, fetchImpl } = setup();
    await user.click(screen.getByRole('button', { name: '試試衝堂攔截' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('沒有修改課表，因為：')).toBeInTheDocument();
    expect(screen.getByText('示範')).toBeInTheDocument();
    expect(screen.getByText(/每週時段重疊/)).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('試試一次補 2 門 adds 2 non-clashing courses in one undoable change and labels it as 示範', async () => {
    const onUndo = vi.fn();
    const { user, onApply, fetchImpl } = setup([], { onUndo, undoLabel: '示範：一次補 2 門課' });
    await user.click(screen.getByRole('button', { name: '試試一次補 2 門' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0]![0]).toHaveLength(2);
    expect(await screen.findByText(/已幫你加入 2 門課/)).toBeInTheDocument();
    expect(screen.getByText('示範')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '復原' })).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('hides all demo scenario buttons when features.demo is off or a key is set', async () => {
    const features = { orb: true, demo: false, qa: false, career: false, screenshot: false, graduation: true, liveCheck: true };
    const { unmount } = render(
      <AiPanel client={createAiClient({ fetchImpl: vi.fn(), session: memoryStorage() })} termLabel="115-1" planner={createPlannerState()} catalog={catalog} courses={courses} ready onApply={vi.fn()} features={features} />,
    );
    expect(screen.queryByRole('button', { name: '試試衝堂攔截' })).toBeNull();
    expect(screen.queryByRole('button', { name: '試試一次補 2 門' })).toBeNull();
    unmount();
    const { user } = setup();
    await unlock(user);
    expect(screen.queryByRole('button', { name: '看示範' })).toBeNull();
    expect(screen.queryByRole('button', { name: '試試衝堂攔截' })).toBeNull();
    expect(screen.queryByRole('button', { name: '試試一次補 2 門' })).toBeNull();
  });

  test('does not claim a course was added when 看示範 or 試試一次補 2 門 is rejected by rules', async () => {
    const onApply = vi.fn(() => ({ status: 'rejected' as const, violations: [{ code: 'maximum-credits' as const, message: '超過學分上限', courseKeys: [] }] }));
    const { user } = setup([], { onApply });
    await user.click(screen.getByRole('button', { name: '看示範' }));
    expect(await screen.findByText('沒有修改課表，因為：')).toBeInTheDocument();
    expect(screen.queryByText(/我幫你加了/)).toBeNull();
    await user.click(screen.getByRole('button', { name: '試試一次補 2 門' }));
    expect(screen.queryByText(/一次幫你補了/)).toBeNull();
  });
});

describe('no-key demo experience cards', () => {
  const NOTES = {
    '看示範': '依空堂與偏好自動排一門通識，可一鍵復原',
    '試試衝堂攔截': '模擬 AI 排了衝堂的課，看它照固定規則先被擋下',
    '試試一次補 2 門': '一次排入兩門不衝堂課，體驗多門修改與復原',
  } as const;

  test('shows 3 experience cards before the conversation starts, each explaining what the demo does', () => {
    setup();
    const group = screen.getByRole('group', { name: '免金鑰示範' });
    const cards = within(group).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    Object.entries(NOTES).forEach(([name, note], index) => {
      const card = within(cards[index]!);
      expect(card.getByText(note)).toBeInTheDocument();
      // WCAG 2.5.3：可見文字就是無障礙名稱；觸控目標至少 44px（min-h-11）。
      const button = card.getByRole('button', { name });
      expect(button).toHaveTextContent(name);
      expect(button.className).toContain('min-h-11');
    });
  });

  test('collapses into a light one-line shortcut row once the conversation has started, keeping all 3 buttons', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: '看示範' }));
    await screen.findByText('示範');
    const group = screen.getByRole('group', { name: '免金鑰示範' });
    expect(within(group).queryAllByRole('listitem')).toHaveLength(0);
    for (const note of Object.values(NOTES)) expect(screen.queryByText(note)).toBeNull();
    for (const name of Object.keys(NOTES)) expect(within(group).getByRole('button', { name })).toBeInTheDocument();
    await user.click(within(group).getByRole('button', { name: '試試衝堂攔截' }));
    expect(await screen.findByText('沒有修改課表，因為：')).toBeInTheDocument();
  });

  test('keeps the mode switch a labelled group of pressed-state buttons', () => {
    setup([], { features: { orb: true, demo: true, qa: true, career: true, screenshot: true, graduation: true, liveCheck: true }, term: '1151' });
    const modes = screen.getByRole('group', { name: '小山能幫的事' });
    expect(within(modes).getAllByRole('button').map((button) => button.textContent)).toEqual(['排課', '問課綱', '職涯', '截圖']);
    expect(within(modes).getByRole('button', { name: '排課' })).toHaveAttribute('aria-pressed', 'true');
  });
});

// 2026-12-13 UX 審查：小山面板的用詞、沒金鑰時的建議、回覆卡上的復原。
describe('2026-12-13 review of the 小山 panel', () => {
  test('#3 says what the demo is in plain words, without 確定性', async () => {
    const { user } = setup();
    const group = screen.getByRole('group', { name: '免金鑰示範' });
    expect(group).toHaveTextContent('示範（不用金鑰、不連網）');
    expect(document.body.textContent).not.toContain('確定性');
    await user.click(screen.getByRole('button', { name: '試試衝堂攔截' }));
    expect(await screen.findByText(/照固定規則先擋下/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('確定性');
  });

  const briefing = {
    lines: ['課表還是空的。'],
    suggestions: [
      { text: '幫我找週三下午的通識', local: { kind: 'slot' as const, label: '幫我找週三下午的通識', day: 3, daypart: 'afternoon' as const } },
      { text: '週五不要有課，想修一門行銷相關的通識' },
    ],
    mood: 'idle' as const,
  };

  test('#9 without a key, a suggestion a plain search can answer runs that search instead of asking for a key', async () => {
    const onLocalAsk = vi.fn();
    const { user, fetchImpl } = setup([], { briefing, onLocalAsk });
    await user.click(within(screen.getByRole('group', { name: '可以這樣問' })).getByRole('button', { name: '幫我找週三下午的通識' }));
    expect(onLocalAsk).toHaveBeenCalledWith(briefing.suggestions[0]!.local);
    expect(screen.queryByRole('checkbox', { name: /我已年滿 18 歲/ })).toBeNull();
    expect(screen.getByLabelText('想怎麼排')).toHaveValue('');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('#9 without a key, suggestions that need AI come after the demo and say they need a key', async () => {
    const { user } = setup([], { briefing, onLocalAsk: vi.fn() });
    const quick = screen.getByRole('group', { name: '可以這樣問' });
    expect(within(quick).queryByRole('button', { name: /行銷/ })).toBeNull();
    const demo = screen.getByRole('group', { name: '免金鑰示範' });
    const needsKey = screen.getByRole('group', { name: '設定金鑰後可以問' });
    expect(demo.compareDocumentPosition(needsKey) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(within(needsKey).getByRole('button', { name: '週五不要有課，想修一門行銷相關的通識' }));
    expect(screen.getByLabelText('想怎麼排')).toHaveValue('週五不要有課，想修一門行銷相關的通識');
  });

  test('#9 with a key, every suggestion still goes into the message box as before', async () => {
    const onLocalAsk = vi.fn();
    const { user } = setup([], { briefing, onLocalAsk });
    await unlock(user);
    expect(screen.queryByRole('group', { name: '設定金鑰後可以問' })).toBeNull();
    const quick = screen.getByRole('group', { name: '可以這樣問' });
    expect(within(quick).getAllByRole('button').map((button) => button.textContent)).toEqual(['幫我找週三下午的通識', '週五不要有課，想修一門行銷相關的通識']);
    await user.click(within(quick).getByRole('button', { name: '幫我找週三下午的通識' }));
    expect(screen.getByLabelText('想怎麼排')).toHaveValue('幫我找週三下午的通識');
    expect(onLocalAsk).not.toHaveBeenCalled();
  });

  test('#24 tells the app which change the reply card can undo, so the bottom toast does not repeat 復原', async () => {
    const onCardUndo = vi.fn();
    const onUndo = vi.fn();
    const { user } = setup([], { onUndo, undoLabel: '示範：AI 已修改課表', onCardUndo });
    expect(onCardUndo).toHaveBeenLastCalledWith(null);
    await user.click(screen.getByRole('button', { name: '看示範' }));
    await screen.findByText(/我幫你加了/);
    expect(onCardUndo).toHaveBeenLastCalledWith('示範：AI 已修改課表');
    await user.click(screen.getByRole('button', { name: '復原' }));
    expect(onCardUndo).toHaveBeenLastCalledWith(null);
  });

  test('#24 the card stops claiming the undo while it is out of sight', async () => {
    const onCardUndo = vi.fn();
    const features = { orb: true, demo: true, qa: false, career: true, screenshot: false, graduation: true, liveCheck: true };
    const { user } = setup([], { onUndo: vi.fn(), undoLabel: '示範：AI 已修改課表', onCardUndo, features });
    await user.click(screen.getByRole('button', { name: '看示範' }));
    await screen.findByText(/我幫你加了/);
    expect(onCardUndo).toHaveBeenLastCalledWith('示範：AI 已修改課表');
    await user.click(screen.getByRole('button', { name: '職涯' }));
    expect(onCardUndo).toHaveBeenLastCalledWith(null);
    await user.click(screen.getByRole('button', { name: '排課' }));
    expect(onCardUndo).toHaveBeenLastCalledWith('示範：AI 已修改課表');
  });

  // 2026-12-15 組員回饋 #1：結果區（被規則擋下、已套用變更）有語意底色區塊，和說明文字一眼區隔。
  test('highlights rejected and applied outcomes inside tinted result callouts', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: '試試衝堂攔截' }));
    const rejectedHeading = await screen.findByText('沒有修改課表，因為：');
    const rejectedCallout = rejectedHeading.closest('[data-ai-outcome="rejected"]');
    expect(rejectedCallout).not.toBeNull();
    expect(rejectedCallout).toHaveClass('ai-result-blocked');

    await user.click(screen.getByRole('button', { name: '看示範' }));
    const appliedHeading = await screen.findByText(/已幫你加入/);
    const appliedCallout = appliedHeading.closest('[data-ai-outcome="applied"]');
    expect(appliedCallout).not.toBeNull();
    expect(appliedCallout).toHaveClass('ai-result-applied');
  });

  test('wishlist preview lists the courses it would remove and warns before a class-required course is dropped (2026-12-15 real-key test)', async () => {
    const rules = parseEnrollmentRules(enrollmentRules);
    const intro = rowToCourse(officialRow({ subNum: '306005001', subNam: '計算機概論', subTime: '五23', subGde: '資管一甲資管一乙', subKind: '必修' }), { year: 115, semester: 1 }).course!;
    const local = [...courses, intro];
    const localCatalog = new Map(local.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
    const introKey = toScheduleCourse(intro).key;
    const planner = createPlannerState();
    planner.plans[0]!.items = [{ key: introKey, attendance: 'sync', status: 'planned', locked: false }];
    const profile = { level: 'undergrad', year: 1, className: '資管一' } as const;
    const context = { profile, mode: 'wishlist', rules, termLabel: '115-1' } as const;
    const onPreview = vi.fn((changes: Change[]) => applyAiChangeSet(planner, changes, localCatalog, context));
    const onApply = vi.fn((changes: Change[]) => applyAiChangeSet(planner, changes, localCatalog, context));
    const fetchImpl = vi.fn(async () => reply([{ type: 'removeFromSchedule', course: '306005001' }, { type: 'answer', text: '已將週五的計算機概論移出。' }]));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    render(<AiPanel client={client} termLabel="115-1" planner={planner} catalog={localCatalog} courses={local} ready wishlistMode profile={profile} rules={rules} onApply={onApply} onPreview={onPreview} />);
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '我週五不想有課');

    const preview = await screen.findByRole('region', { name: '小山建議預覽' });
    expect(within(preview).getByText('移出：計算機概論')).toBeInTheDocument();
    expect(within(preview).getByRole('list', { name: '會移出的課' })).toHaveTextContent('計算機概論');
    expect(within(preview).getByRole('list', { name: '套用前要注意' })).toHaveTextContent('計算機概論 是資管一本學期必修');
    expect(onApply).not.toHaveBeenCalled();
    expect(within(preview).getByRole('button', { name: '套用' })).toBeInTheDocument();
  });

  test('wishlist preview that the rules would reject shows why and offers no 套用 button', async () => {
    const rules = parseEnrollmentRules(enrollmentRules);
    const planner = createPlannerState();
    const blocked = { status: 'rejected' as const, violations: [{ code: 'blocked-course' as const, message: '統計學：限統計系', courseKeys: [] }] };
    const onPreview = vi.fn(() => blocked);
    const fetchImpl = vi.fn(async () => reply([{ type: 'addToSchedule', course: '900001001' }]));
    const client = createAiClient({ fetchImpl, session: memoryStorage() });
    render(<AiPanel client={client} termLabel="115-1" planner={planner} catalog={catalog} courses={courses} ready wishlistMode rules={rules} onApply={vi.fn()} onPreview={onPreview} />);
    const user = userEvent.setup();
    await unlock(user);
    await ask(user, '加統計學');
    const preview = await screen.findByRole('region', { name: '小山建議預覽' });
    expect(within(preview).getByRole('list', { name: '不能套用的原因' })).toHaveTextContent('統計學：限統計系');
    expect(within(preview).queryByRole('button', { name: '套用' })).not.toBeInTheDocument();
  });
});

describe('志願表模式沒有金鑰的小山', () => {
  const thursday = [
    courseOf('090121001', '風土、生活與產業', '四78', '人文通識'),
    courseOf('090106001', '健康與生活', '四78', '自然通識'),
    courseOf('090107001', '電影藝術', '三78', '人文通識'),
  ];
  const wishCatalog = new Map(thursday.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
  const rules = parseEnrollmentRules(enrollmentRules);
  const wishlist = (codes: string[], overrides: Partial<AiPanelProps> = {}) => {
    const planner = createPlannerState();
    planner.plans[0]!.items = thursday.filter(({ code }) => codes.includes(code)).map((course) => ({ key: toScheduleCourse(course).key, attendance: 'sync' as const, status: 'planned' as const, locked: false }));
    return setup([], { wishlistMode: true, planner, catalog: wishCatalog, courses: thursday, rules, profile: { level: 'undergrad', year: 2, className: '資管二甲' }, ...overrides });
  };

  test('看不懂就直說並給例子，不拿別的課充數，也不連網', async () => {
    const { user, fetchImpl, onApply } = wishlist([]);
    await ask(user, '我想修量子烘焙');
    expect(screen.getByText(/我看不懂，換個說法，例如/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '小山建議預覽' })).not.toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('輸入框的例句照打就做得到', async () => {
    const { user } = wishlist([]);
    const box = screen.getByLabelText('想怎麼排');
    const example = box.getAttribute('placeholder')!.split('例如：')[1]!;
    await ask(user, example);
    expect(screen.getByRole('region', { name: '小山建議預覽' })).toHaveTextContent('電影藝術');
  });

  test('建議的句子按一下就直接做', async () => {
    const briefing = { lines: ['課表還是空的。'], suggestions: [{ text: '幫我找週三下午的通識' }, { text: '週五不要有課，想修一門行銷相關的通識' }], mood: 'idle' as const };
    const { user } = wishlist([], { briefing });
    const asks = screen.getByRole('group', { name: '可以這樣問' });
    // 這份課程資料裡沒有行銷的通識，這句就不放。
    expect(within(asks).queryByRole('button', { name: /行銷/ })).not.toBeInTheDocument();
    await user.click(within(asks).getByRole('button', { name: '幫我找週三下午的通識' }));
    expect(screen.getByRole('region', { name: '小山建議預覽' })).toHaveTextContent('電影藝術');
  });

  test('檢查志願表時，撞時間的兩門課會列出來', async () => {
    const { user } = wishlist(['090121001', '090106001']);
    await ask(user, '檢查志願表');
    expect(screen.getByText(/「風土、生活與產業」和「健康與生活」撞時間/)).toBeInTheDocument();
  });

  test('找課只給和志願表不撞的；套用後才會改', async () => {
    const { user, onApply } = wishlist(['090121001']);
    await ask(user, '找一門通識');
    const preview = screen.getByRole('region', { name: '小山建議預覽' });
    expect(within(preview).getByRole('list')).toHaveTextContent('電影藝術');
    expect(within(preview).getByRole('list')).not.toHaveTextContent('健康與生活');
    expect(onApply).not.toHaveBeenCalled();
    await user.click(within(preview).getByRole('button', { name: '套用' }));
    expect(onApply).toHaveBeenCalledWith([{ type: 'addToSchedule', key: toScheduleCourse(thursday[2]!).key }], '加入「電影藝術」');
  });
});
