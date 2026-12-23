import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEmptyData, createPlannerState, exportTransfer, parseEnrollmentRules, type Course, type ScheduleEntry, type StoredData } from '@campusward/engine';
import { describe, expect, test, vi } from 'vitest';
import rulesJson from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { DataPanel, registrationCodes, type DataPanelProps } from './DataPanel.tsx';

const entry = (code: string, status: ScheduleEntry['item']['status'] = 'planned', manual = false): ScheduleEntry => {
  const key = manual ? `manual-${code}` : `1151:${code}`;
  return {
    course: { key, ...(manual ? {} : { code }), title: `課${code}`, credits: 3, itemType: 'course', meetings: [], events: [], eligibility: {}, delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' }, source: manual ? 'manual' : 'official' },
    item: { key, attendance: 'sync', status, locked: false },
  };
};
const entries = [entry('900002001'), entry('900001001', 'registered'), entry('1', 'planned', true), entry('900003001')];

function setup(overrides: Partial<DataPanelProps> = {}) {
  const props: DataPanelProps = {
    entries,
    data: createEmptyData(),
    term: '1151',
    onReplace: vi.fn(),
    onClear: vi.fn(),
    onWallpaper: vi.fn(),
    canRestoreImport: false,
    onRestoreImport: vi.fn(),
    planName: '主方案',
    limits: null,
    onBackToTimetable: vi.fn(),
    now: () => new Date('2026-10-28T08:00:00Z'),
    ...overrides,
  };
  render(<DataPanel {...props} />);
  return props;
}

function setupWithRerender(overrides: Partial<DataPanelProps> = {}) {
  const props: DataPanelProps = { entries, data: createEmptyData(), term: '1151', onReplace: vi.fn(), onClear: vi.fn(), onWallpaper: vi.fn(), canRestoreImport: false, onRestoreImport: vi.fn(), planName: '主方案', limits: null, onBackToTimetable: vi.fn(), now: () => new Date('2026-10-28T08:00:00Z'), ...overrides };
  const view = render(<DataPanel {...props} />);
  return { props, rerender: (next: DataPanelProps) => view.rerender(<DataPanel {...next} />) };
}

test('lists course codes to register in timetable order, skipping registered and manual courses', () => {
  expect(registrationCodes(entries)).toEqual(['900002001', '900003001']);
});

describe('DataPanel', () => {
  test('copies the registration codes with term confirmation', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    setup();
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    // 稽核 #9：先看預覽再複製（原本按下就直接複製）。
    await user.click(within(screen.getByRole('region', { name: /115-1 複製課號清單/ })).getByRole('button', { name: '複製 2 個課號' }));
    expect(writeText).toHaveBeenCalledWith('900002001,900003001');
    const status = await screen.findByRole('status', { name: '資料操作結果' });
    expect(status).toHaveTextContent('115-1');
    expect(status).toHaveTextContent('已複製 2 個課號（主方案）');
  });

  test('shows the current catalog term and update date, reminding the student to check before registering', () => {
    setup({ termLabel: '115-1', fetchedAt: '2026-11-01T04:51:58.668Z' });
    const info = screen.getByText(/目前課程資料/);
    expect(info).toHaveTextContent('115-1 學期');
    expect(info).toHaveTextContent('2026-11-01');
    expect(info).toHaveTextContent('確認');
  });

  test('downloads the stored data without an API key', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => 'blob:fake');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    setup();
    await user.click(screen.getByRole('button', { name: '匯出資料' }));
    const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
    expect(await blob.text()).toContain('"format": "campusward-export"');
  });

  test('previews an import before replacing data', async () => {
    const user = userEvent.setup();
    const props = setup();
    const imported: StoredData = { ...createEmptyData(), profile: { year: 2 } };
    const file = new File([exportTransfer(imported, '2026-10-28T00:00:00.000Z')], 'campusward.json', { type: 'application/json' });
    await user.upload(screen.getByLabelText('匯入資料'), file);
    const preview = await screen.findByRole('region', { name: '匯入預覽' });
    expect(preview).toHaveTextContent('會取代這台裝置上的課表與設定');
    expect(preview).toHaveTextContent('還原匯入前的資料');
    await user.click(within(preview).getByRole('button', { name: '確認匯入' }));
    expect(props.onReplace).toHaveBeenCalledWith(expect.objectContaining({ profile: { year: 2 } }));
  });

  test('explains why a file cannot be imported', async () => {
    const user = userEvent.setup();
    setup();
    await user.upload(screen.getByLabelText('匯入資料'), new File(['{bad'], 'bad.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('匯入檔不是有效的 JSON。');
  });

  test('asks before clearing local data', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole('button', { name: '清除本機資料' }));
    expect(props.onClear).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '確認清除' }));
    expect(props.onClear).toHaveBeenCalled();
  });

  test('links to the privacy page', () => {
    setup();
    expect(screen.getByRole('link', { name: '隱私說明' })).toHaveAttribute('href', '/privacy');
  });
});

// 獨立審查修正（2026-11-01，G2）
test('offers to restore the data from before an import', async () => {
  const user = userEvent.setup();
  const onRestoreImport = vi.fn();
  setup({ canRestoreImport: true, onRestoreImport });
  await user.click(screen.getByRole('button', { name: '還原匯入前的資料' }));
  expect(onRestoreImport).toHaveBeenCalled();
});

test('hides the restore button when there is nothing to restore', () => {
  setup();
  expect(screen.queryByRole('button', { name: '還原匯入前的資料' })).toBeNull();
});

// 稽核 #9（2026-11-01）：複製前先預覽方案、每門課與勾選；有衝堂或學分超出範圍先警告。
describe('copy preview', () => {
  const timed = (code: string, title: string, start: number, end: number): ScheduleEntry => {
    const base = entry(code);
    return { ...base, course: { ...base.course, title, meetings: [{ day: 1, start, end, label: '' }] } };
  };

  test('shows the plan name and each row with code, title, time and credits; registered rows start unticked', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: '115-1 複製課號清單：主方案' });
    const rows = within(dialog).getAllByRole('checkbox');
    expect(rows.map((box) => box.closest('label')?.textContent)).toEqual([
      '900002001・課900002001・時間未定・3 學分',
      '900001001・課900001001・時間未定・3 學分已灌檔',
      '900003001・課900003001・時間未定・3 學分',
    ]);
    expect(rows.map((box) => (box as HTMLInputElement).checked)).toEqual([true, false, true]);
    expect(dialog).toHaveTextContent('1 門手動加入的課沒有課號，不會複製');
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  test('copies only the ticked rows', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    setup();
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    await user.click(within(dialog).getByRole('checkbox', { name: /^900002001/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^900001001/ }));
    await user.click(within(dialog).getByRole('button', { name: '複製 2 個課號' }));
    expect(writeText).toHaveBeenLastCalledWith('900001001,900003001');
    expect(screen.queryByRole('region', { name: /複製課號清單/ })).toBeNull();
    expect(screen.getByRole('status', { name: '資料操作結果' })).toHaveTextContent('115-1 已複製 2 個課號（主方案）');
  });

  // 易用性審查第 7 名：最上面寫明、也能切換是哪個方案。
  // UX 審查 #2（2026-12-13）改為預設「正在看的方案」：另存備案後畫面會切到備案、之後的修改都在備案裡，
  // 預設主方案反而會複製到舊的那份（學生在備案 1 修好衝堂，按複製卻拿到有兩個衝堂的主方案）。不是主方案時多說一行。
  test('shows and switches the plan at the top, defaulting to the plan being viewed and saying so when it is not the main plan', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const main = [entry('900002001'), entry('900003001')];
    const backup = [entry('900002001'), entry('900003001'), entry('900004001')];
    setup({
      entries: backup,
      planName: '備案 1',
      plans: [{ id: 'plan-1', name: '主方案', entries: main }, { id: 'plan-2', name: '備案 1', entries: backup }],
      mainPlanId: 'plan-1',
      activePlanId: 'plan-2',
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: '115-1 複製課號清單：備案 1' });
    const choice = within(dialog).getByRole('radiogroup', { name: '要複製的方案' });
    expect(within(choice).getByRole('radio', { name: '備案 1・3 門' })).toBeChecked();
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(3);
    expect(dialog).toHaveTextContent('你正在看「備案 1」，不是主方案。');
    await user.click(within(choice).getByRole('radio', { name: '主方案・2 門' }));
    const switched = screen.getByRole('region', { name: '115-1 複製課號清單：主方案' });
    expect(within(switched).getAllByRole('checkbox')).toHaveLength(2);
    expect(switched).not.toHaveTextContent('不是主方案');
    await user.click(within(switched).getByRole('button', { name: '複製 2 個課號' }));
    expect(writeText).toHaveBeenLastCalledWith('900002001,900003001');
    expect(screen.getByRole('status', { name: '資料操作結果' })).toHaveTextContent('115-1 已複製 2 個課號（主方案）');
  });

  test('viewing the main plan: defaults to it with no extra line', async () => {
    const user = userEvent.setup();
    const main = [entry('900002001'), entry('900003001')];
    setup({
      entries: main,
      plans: [{ id: 'plan-1', name: '主方案', entries: main }, { id: 'plan-2', name: '備案 1', entries: [entry('900004001')] }],
      mainPlanId: 'plan-1',
      activePlanId: 'plan-1',
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: '115-1 複製課號清單：主方案' });
    expect(within(dialog).getByRole('radio', { name: '主方案・2 門' })).toBeChecked();
    expect(dialog).not.toHaveTextContent('你正在看');
  });

  test('a course the department auto-enrolls for the student own class starts unticked, with the reason', async () => {
    const user = userEvent.setup();
    const official = (targetGroup: string) => ({
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind: '必修', generalEducation: '',
      language: '中文', enrollmentType: '必修灌檔', remoteMode: '', core: false, emi: false,
    });
    const own = entry('703007001');
    const other = entry('703016001');
    setup({
      entries: [{ ...own, course: { ...own.course, official: official('資訊二') } }, { ...other, course: { ...other.course, official: official('資訊三') } }],
      className: '資訊二',
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(within(dialog).getByRole('checkbox', { name: /^703007001/ })).not.toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /^703016001/ })).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /^703007001/ }).closest('label')).toHaveTextContent('系上會直接幫你選上，不用登記');
    expect(dialog).toHaveTextContent('依官方「必修灌檔」與開課班級「資訊二」');
    expect(within(dialog).getByRole('button', { name: '複製 1 個課號' })).toBeEnabled();
  });

  test('with no plan list (only the current timetable), never claims it is not the main plan', async () => {
    const user = userEvent.setup();
    setup({ mainPlanId: 'plan-1', activePlanId: 'plan-1' });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    expect(screen.getByRole('region', { name: '115-1 複製課號清單：主方案' })).not.toHaveTextContent('不是主方案');
  });

  // UX 審查 #12：預設不勾的灌檔課要在複製按鈕旁說一聲，學生才不會以為少複製了。
  test('next to the copy button, says how many auto-enrolled courses are left out, and updates when one is ticked', async () => {
    const user = userEvent.setup();
    const official = (targetGroup: string) => ({
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind: '必修', generalEducation: '',
      language: '中文', enrollmentType: '必修灌檔', remoteMode: '', core: false, emi: false,
    });
    const withOfficial = (base: ScheduleEntry, targetGroup: string): ScheduleEntry => ({ ...base, course: { ...base.course, official: official(targetGroup) } });
    setup({
      entries: [withOfficial(entry('703007001'), '資訊二'), withOfficial(entry('703008001'), '資訊二'), withOfficial(entry('703016001'), '資訊三'), entry('900002001')],
      className: '資訊二',
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(within(dialog).getByRole('button', { name: '複製 2 個課號' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('另 2 門不用登記');
    await user.click(within(dialog).getByRole('checkbox', { name: /^703007001/ }));
    expect(within(dialog).getByRole('button', { name: '複製 3 個課號' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('另 1 門不用登記');
    await user.click(within(dialog).getByRole('checkbox', { name: /^703008001/ }));
    expect(dialog).not.toHaveTextContent('不用登記：');
    expect(dialog).not.toHaveTextContent(/另 \d+ 門不用登記/);
  });

  // 審查 f1-b（2026-12-13）：「另 M 門不用登記」是說給複製按鈕聽的；有警告、「複製 N 個課號」收起來時不在底下單獨出現。
  // 審查（2026-12-13）S6：這時正是學生納悶課號怎麼變少的時候，改放在「仍要複製」旁邊。
  test('moves the left-out note next to 仍要複製 while warnings hide the copy button', async () => {
    const user = userEvent.setup();
    const official = (targetGroup: string) => ({
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind: '必修', generalEducation: '',
      language: '中文', enrollmentType: '必修灌檔', remoteMode: '', core: false, emi: false,
    });
    const withOfficial = (base: ScheduleEntry, targetGroup: string): ScheduleEntry => ({ ...base, course: { ...base.course, official: official(targetGroup) } });
    setup({
      entries: [withOfficial(entry('703007001'), '資訊二'), withOfficial(entry('703008001'), '資訊二'), entry('900002001')],
      className: '資訊二',
      limits: { minimum: 1, maximum: 6 },
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent('超過學分上限');
    expect(within(dialog).queryByRole('button', { name: /^複製 \d+ 個課號$/ })).toBeNull();
    const note = within(dialog).getByText('另 2 門不用登記');
    expect(alert).toContainElement(note);
    expect(note.parentElement).toContainElement(within(alert).getByRole('button', { name: '仍要複製' }));
    // 只說一次，不在底下另外再說。
    expect(within(dialog).getAllByText(/另 \d+ 門不用登記/)).toHaveLength(1);
  });

  test('a clash also keeps the left-out note, next to 仍要複製', async () => {
    const user = userEvent.setup();
    const official = (targetGroup: string) => ({
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind: '必修', generalEducation: '',
      language: '中文', enrollmentType: '必修灌檔', remoteMode: '', core: false, emi: false,
    });
    const withOfficial = (base: ScheduleEntry, targetGroup: string): ScheduleEntry => ({ ...base, course: { ...base.course, official: official(targetGroup) } });
    setup({
      entries: [withOfficial(entry('703007001'), '資訊二'), timed('042112001', '臺灣政治', 960, 1140), timed('000603001', '民法概要', 960, 1080)],
      className: '資訊二',
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent('「臺灣政治」與「民法概要」衝堂');
    const note = within(alert).getByText('另 1 門不用登記');
    expect(note.parentElement).toContainElement(within(alert).getByRole('button', { name: '仍要複製' }));
    expect(within(dialog).getAllByText(/另 \d+ 門不用登記/)).toHaveLength(1);
  });

  test('says nothing about left-out courses next to 仍要複製 when none are left out', async () => {
    const user = userEvent.setup();
    setup({ entries: [timed('042112001', '臺灣政治', 960, 1140), timed('000603001', '民法概要', 960, 1080)] });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    expect(within(screen.getByRole('region', { name: /複製課號清單/ })).getByRole('alert')).not.toHaveTextContent(/不用登記/);
  });

  test('says nothing extra when no course is left out for being auto-enrolled', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    expect(screen.getByRole('region', { name: /複製課號清單/ })).not.toHaveTextContent(/另 \d+ 門不用登記/);
  });

  test('explains plainly when every course is auto-enrolled instead of showing a disabled 複製 0 個課號 button, and still allows ticking one to copy', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    const official = {
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup: '會計一', requirementKind: '必修', generalEducation: '',
      language: '中文', enrollmentType: '必修灌檔', remoteMode: '', core: false, emi: false,
    };
    const auto = entry('703007001');
    setup({
      entries: [{ ...auto, course: { ...auto.course, official } }],
      className: '會計一',
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: '115-1 複製課號清單：主方案' });
    expect(dialog).toHaveTextContent('這份課表的課系上都會直接幫你選上，目前沒有需要手動登記的課號');
    expect(within(dialog).queryByRole('button', { name: '複製 0 個課號' })).toBeNull();
    await user.click(within(dialog).getByRole('checkbox', { name: /^703007001/ }));
    const copyButton = within(dialog).getByRole('button', { name: '複製 1 個課號' });
    expect(copyButton).toBeEnabled();
    await user.click(copyButton);
    expect(writeText).toHaveBeenLastCalledWith('703007001');
  });

  test('explains plainly when every course is already enrolled instead of showing a disabled 複製 0 個課號 button', async () => {
    const user = userEvent.setup();
    const base = entry('703007001');
    setup({
      entries: [{ ...base, item: { ...base.item, status: 'enrolled' } }],
    });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: '115-1 複製課號清單：主方案' });
    expect(dialog).toHaveTextContent('這份課表的課都已選上，目前沒有需要手動登記的課號');
    expect(within(dialog).queryByRole('button', { name: '複製 0 個課號' })).toBeNull();
  });

  test('cannot copy when nothing is ticked', async () => {
    const user = userEvent.setup();
    setup({ entries: [entry('900002001')] });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    await user.click(within(dialog).getByRole('checkbox'));
    expect(within(dialog).getByRole('button', { name: '複製 0 個課號' })).toBeDisabled();
  });

  test('warns about clashes first, and can go back to the timetable without copying', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    writeText.mockClear();
    const props = setup({ entries: [timed('042112001', '臺灣政治', 960, 1140), timed('000603001', '民法概要', 960, 1080)] });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('「臺灣政治」與「民法概要」衝堂');
    await user.click(within(dialog).getByRole('button', { name: '回課表處理' }));
    expect(props.onBackToTimetable).toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: /複製課號清單/ })).toBeNull();
  });

  test('can still copy after a clash warning', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    setup({ entries: [timed('042112001', '臺灣政治', 960, 1140), timed('000603001', '民法概要', 960, 1080)] });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    await user.click(within(screen.getByRole('region', { name: /複製課號清單/ })).getByRole('button', { name: '仍要複製' }));
    expect(writeText).toHaveBeenLastCalledWith('042112001,000603001');
  });

  // 2026-11-18 使用者決定：還沒到學分下限不再用紅框擋一次（系上會直接選上的課沒排進來的人一定會撞到），改成一行說明加出處；主要按鈕仍是複製。
  test('under the minimum: one plain line with the source, and copying stays the main button', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    setup({ limits: { minimum: 15, maximum: 25 }, minimumSource: '選課須知 114.07 版 8-1' });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const preview = screen.getByRole('region', { name: /複製課號清單/ });
    expect(within(preview).queryByRole('alert')).toBeNull();
    expect(within(preview).queryByRole('button', { name: '回課表處理' })).toBeNull();
    const note = within(preview).getByRole('note');
    expect(note).toHaveTextContent('目前 12 學分，還不到下限 15');
    expect(note).toHaveTextContent('超減修習學分數');
    expect(note).toHaveTextContent('出處：選課須知 114.07 版 8-1');
    await user.click(within(preview).getByRole('button', { name: /^複製 \d+ 個課號$/ }));
    expect(writeText).toHaveBeenCalled();
  });

  test('over the maximum is still a red warning', async () => {
    const user = userEvent.setup();
    setup({ limits: { minimum: 1, maximum: 6 } });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    expect(within(screen.getByRole('region', { name: /複製課號清單/ })).getByRole('alert')).toHaveTextContent('共 12 學分，超過學分上限 6 學分');
  });

  test('the preview opens when the timetable asks for it (the 複製課號 button under the timetable)', () => {
    const { rerender, props } = setupWithRerender({ copyRequest: 0 });
    expect(screen.queryByRole('region', { name: /複製課號清單/ })).toBeNull();
    rerender({ ...props, copyRequest: 1 });
    expect(screen.getByRole('region', { name: /複製課號清單/ })).toBeInTheDocument();
  });

  test('moves focus to the preview, closes with 取消 or Escape, and returns focus to the copy button', async () => {
    const user = userEvent.setup();
    setup();
    const trigger = screen.getByRole('button', { name: '複製課號清單' });
    await user.click(trigger);
    expect(screen.getByRole('region', { name: /複製課號清單/ })).toContainElement(document.activeElement as HTMLElement);
    await user.click(within(screen.getByRole('region', { name: /複製課號清單/ })).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('region', { name: /複製課號清單/ })).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: /複製課號清單/ })).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});

test('the copy preview closes when the student leaves the data page, so it never copies an outdated list', async () => {
  const props = { entries, data: createEmptyData(), term: '1151', onReplace: vi.fn(), onClear: vi.fn(), onWallpaper: vi.fn(), canRestoreImport: false, onRestoreImport: vi.fn(), planName: '主方案', limits: null, onBackToTimetable: vi.fn(), now: () => new Date('2026-10-28T08:00:00Z') };
  const { rerender } = render(<DataPanel {...props} visible />);
  await userEvent.setup().click(screen.getByRole('button', { name: '複製課號清單' }));
  expect(screen.getByRole('region', { name: /複製課號清單/ })).toBeInTheDocument();
  rerender(<DataPanel {...props} visible={false} />);
  expect(screen.queryByRole('region', { name: /複製課號清單/ })).not.toBeInTheDocument();
});

describe('copying in the format the school batch box accepts', () => {
  const RULES = parseEnrollmentRules(rulesJson);
  const at = (code: string, title: string, day: number, extra: Partial<ScheduleEntry['course']> = {}): ScheduleEntry => {
    const base = entry(code);
    return { ...base, course: { ...base.course, title, meetings: [{ day, start: 550, end: 660, label: '' }], ...extra } };
  };
  const registration = (phase: 'prep' | 's2' | 'add') => ({ phase, profile: {}, rules: RULES });

  test('warns that pasting replaces the list at the school, before and after copying', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(dialog).toHaveTextContent('貼上會蓋掉學校那邊原本的登記清單');
    await user.click(within(dialog).getByRole('button', { name: '複製 2 個課號' }));
    expect(screen.getByRole('status', { name: '資料操作結果' })).toHaveTextContent('貼上會蓋掉學校那邊原本的登記清單');
  });

  test('codes are grouped by three on screen but stay nine unbroken digits as text', async () => {
    const user = userEvent.setup();
    setup({ entries: [entry('900002001')] });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const row = within(screen.getByRole('list', { name: '要複製的課' })).getByRole('listitem');
    expect(within(row).getByText('900')).toBeInTheDocument();
    expect(row).toHaveTextContent('900002001');
  });

  test('before stage 1: only courses open in stage 1 can be copied, the general one waits', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    setup({ entries: [at('041002001', '通識課', 1), at('900002001', '專業課', 2)], registration: registration('prep') });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(dialog).toHaveTextContent('這次是一階登記');
    const general = within(dialog).getByRole('checkbox', { name: /通識課/ });
    expect(general).toBeDisabled();
    expect(general).not.toBeChecked();
    expect(general.closest('label')).toHaveTextContent('二階才開放登記');
    await user.click(within(dialog).getByRole('button', { name: '複製 1 個課號' }));
    expect(writeText).toHaveBeenLastCalledWith('900002001');
  });

  test('says so when this stage has nothing to register, instead of a dead copy button', async () => {
    const user = userEvent.setup();
    setup({ entries: [at('041002001', '通識課', 1)], registration: registration('prep') });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(dialog).toHaveTextContent('一階沒有要登記的課。');
    expect(within(dialog).queryByRole('button', { name: /^複製 \d+ 個課號$/ })).toBeNull();
  });

  test('Stage 2: a Stage 1 course with no result yet can still be ticked, and says why it is not', async () => {
    const user = userEvent.setup();
    const won = at('900003001', '選上的課', 2);
    setup({ entries: [at('900002001', '沒標結果的課', 1), { ...won, item: { ...won.item, stage1Result: 'got' } }], registration: registration('s2') });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const row = (title: string) => screen.getByRole('checkbox', { name: new RegExp(title) });
    expect(row('沒標結果的課')).not.toBeChecked();
    expect(row('沒標結果的課')).toBeEnabled();
    expect(screen.getByText(/一階沒上就勾起來/)).toBeInTheDocument();
    expect(screen.queryByText('二階沒有要登記的課。')).toBeNull();
    expect(row('選上的課')).toBeDisabled();
  });

  test('after the results: courses already won or given up start unticked', async () => {
    const user = userEvent.setup();
    const marked = (code: string, title: string, day: number, result: 'got' | 'wait' | 'lost' | 'dropped') => { const base = at(code, title, day); return { ...base, item: { ...base.item, result } }; };
    setup({ entries: [marked('900002001', '選上', 1, 'got'), marked('900003001', '沒上', 2, 'lost'), marked('900004001', '不要了', 3, 'dropped'), marked('900005001', '遞補', 4, 'wait')], registration: registration('add') });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    expect(screen.getAllByRole('checkbox').map((box) => (box as HTMLInputElement).checked)).toEqual([false, true, false, false]);
    expect(screen.getByText('遞補中，不用再加')).toBeInTheDocument();
    expect(screen.getByText(/不要貼到「批量登記」/)).toBeInTheDocument();
  });

  test('once add-drop has ended there is nothing to copy', async () => {
    const user = userEvent.setup();
    setup({ entries: [at('900002001', '專業課', 1)], registration: { ...registration('add'), closed: true } });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    expect(screen.queryByRole('region', { name: /複製課號清單/ })).toBeNull();
    expect(screen.getByRole('status', { name: '資料操作結果' })).toHaveTextContent('加退選已經結束');
  });

  test('a backup in the same slot is not reported as a clash and its credits are not counted twice', async () => {
    const user = userEvent.setup();
    setup({ entries: [at('900002001', '第一志願', 1), at('900003001', '備案', 1)], registration: registration('prep'), limits: { minimum: 1, maximum: 3 } });
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: /複製課號清單/ });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('button', { name: '複製 2 個課號' })).toBeEnabled();
  });
});

test('an old term cannot be copied: says why and offers the latest term', async () => {
  const user = userEvent.setup();
  const onBackToLatest = vi.fn();
  setup({ readOnlyTerm: '115-1', onBackToLatest, copyRequest: 1 });
  expect(screen.queryByRole('button', { name: '複製課號清單' })).toBeNull();
  expect(screen.getByText('這是 115-1 的課表，不能拿來登記下學期。')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '回到最新學期' }));
  expect(onBackToLatest).toHaveBeenCalledTimes(1);
});

describe('importing an old backup', () => {
  const legacy = () => new File([JSON.stringify({
    format: 'sunbreak-planner',
    version: 1,
    state: { selectedIds: ['ai-900055001'], addedCourses: [{ id: 'ai-900055001', title: '人機互動', sectionCode: '900055001', source: 'nccu-verified-import' }] },
  })], 'old.json', { type: 'application/json' });
  const planned = (...terms: string[]): StoredData => ({
    ...createEmptyData(),
    terms: Object.fromEntries(terms.map((term) => {
      const state = createPlannerState();
      const [first, ...rest] = state.plans;
      return [term, { planner: { ...state, plans: [{ ...first!, items: [{ key: `${term}:900001001`, attendance: 'sync', status: 'planned', locked: false }] }, ...rest] }, manualCourses: [], deletedKeys: [] }];
    })),
  });

  test('when the semester is unknown: says where it goes, and the student can pick another one', async () => {
    const user = userEvent.setup();
    const props = setup({ term: '1152', terms: ['1152', '1151'], termCourses: { 1152: [] } });
    await user.upload(screen.getByLabelText('匯入資料'), legacy());
    const preview = await screen.findByRole('region', { name: '匯入預覽' });
    expect(preview).toHaveTextContent('看不出是哪個學期，先放在');
    const choice = within(preview).getByRole('combobox', { name: '這份存檔是哪個學期的' });
    expect(choice).toHaveValue('1152');
    await user.selectOptions(choice, '115-1');
    expect(within(screen.getByRole('region', { name: '匯入預覽' })).getByRole('combobox')).toHaveValue('1151');
    await user.click(screen.getByRole('button', { name: '確認匯入' }));
    expect(Object.keys(vi.mocked(props.onReplace).mock.calls[0]![0].terms)).toEqual(['1151']);
  });

  test('without a term list, last semester can still be picked', async () => {
    const user = userEvent.setup();
    setup({ term: '1152' });
    await user.upload(screen.getByLabelText('匯入資料'), legacy());
    const choice = await screen.findByRole('combobox', { name: '這份存檔是哪個學期的' });
    expect(within(choice).getAllByRole('option').map((option) => option.textContent)).toEqual(['115-2', '115-1']);
  });

  test('does not ask when the courses show which semester it is', async () => {
    const user = userEvent.setup();
    setup({ term: '1152', termCourses: { 1151: [{ code: '900055001', title: '人機互動' } as Course], 1152: [] } });
    await user.upload(screen.getByLabelText('匯入資料'), legacy());
    const preview = await screen.findByRole('region', { name: '匯入預覽' });
    expect(preview).not.toHaveTextContent('看不出是哪個學期');
  });

  test('says which timetables will disappear before confirming, and nothing when none will', async () => {
    const user = userEvent.setup();
    setup({ data: planned('1151', '1152') });
    const upload = (terms: string[]) => user.upload(screen.getByLabelText('匯入資料'), new File([exportTransfer(planned(...terms), '2026-12-23T00:00:00.000Z')], 'c.json', { type: 'application/json' }));
    await upload(['1152']);
    expect(await screen.findByText('匯入後，115-1 的課表會不見（可以還原）。')).toBeInTheDocument();
    await upload(['1151', '1152']);
    await waitFor(() => expect(screen.getByRole('region', { name: '匯入預覽' })).toHaveTextContent('含 2 個學期'));
    expect(screen.queryByText(/的課表會不見/)).toBeNull();
  });
});
