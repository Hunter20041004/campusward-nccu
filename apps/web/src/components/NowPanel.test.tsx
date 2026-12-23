import { SELECTION_SYSTEM_URL, parseEnrollmentRules, parseSeasonCalendar, pickSeasonCalendar, toScheduleCourse, type Course, type ScheduleEntry } from '@campusward/engine';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import calendarFixture from '../../../../data/calendar/1152.json' with { type: 'json' };
import rulesJson from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { NowPanel, type NowPanelProps } from './NowPanel.tsx';

const CALENDAR = parseSeasonCalendar(calendarFixture);
const RULES = parseEnrollmentRules(rulesJson);

function makeCourse(overrides: Partial<Course> & { code: string; title: string }): Course {
  return {
    term: '1151',
    teacher: '教師甲',
    credits: 3,
    scheduleText: '四78',
    classroom: '資訊大樓',
    meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }],
    restrictionText: '',
    notes: { eligibilityRules: [], scheduleNotes: [], deliveryNotes: [], examEvents: [], programTags: [], informationNotes: [] },
    official: {
      semesterSpan: '單學期科目',
      degreeLevel: '學士班',
      fee: '免費',
      targetGroup: '通識',
      requirementKind: '群修',
      generalEducation: '自然通識',
      language: '中文',
      enrollmentType: '一般',
      remoteMode: '',
      core: false,
      emi: false,
    },
    links: { remaining: 'https://selectcourse.nccu.edu.tw/remain/test' },
    syllabus: { status: 'available', url: '', checkedAt: null },
    delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
    events: [],
    ...overrides,
  };
}

function entryOf(course: Course, itemOverrides: Partial<ScheduleEntry['item']> = {}): ScheduleEntry {
  const sc = toScheduleCourse(course);
  return { course: sc, item: { key: sc.key, locked: false, status: 'planned', attendance: 'sync', ...itemOverrides } };
}

const noopCallbacks = {
  onOpenOrder: vi.fn(),
  onOpenSearch: vi.fn(),
  onRelayer: vi.fn(),
  onAskAi: vi.fn(),
  onChangePhase: vi.fn(),
  onMarkStage1: vi.fn(),
  onMarkFinal: vi.fn(),
  onCopyList: vi.fn(),
  onShareList: vi.fn(),
  onFindSlotForCourse: vi.fn(),
  onOpenCourse: vi.fn(),
  onOpenSlot: vi.fn(),
};

describe('NowPanel across all 6 phases', () => {
  test('prep phase shows warnings first, freshman info, simulation disclaimer, and relayer button when unlayered', async () => {
    const user = userEvent.setup();
    const onRelayer = vi.fn();
    const c1 = makeCourse({
      code: '000358021',
      title: '資料分析與程式設計入門',
      restrictionText: '資管系學生修習本課程不計入畢業學分。',
      meetings: [{ day: 3, start: 610, end: 720, label: '三34' }],
      official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '' },
    });
    const c2 = makeCourse({ code: '090121001', title: '風土、生活與產業' });

    render(
      <NowPanel
        {...noopCallbacks}
        onRelayer={onRelayer}
        phase="prep"
        calendar={CALENDAR}
        entries={[entryOf(c1), entryOf(c2)]}
        courses={[c1, c2]}
        profile={{ className: '資管一乙', level: 'undergrad', year: 1 }}
        rules={RULES}
        termLabel="測試學期"
        differsFromLayered
      />,
    );

    expect(screen.getByRole('heading', { name: '排好志願順序' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: '需要注意的事' });
    expect(list).toHaveTextContent('不計入畢業學分');
    expect(list).toHaveTextContent('大一提醒');
    expect(screen.getByText(/這不是機率/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '依預設排法重排' }));
    expect(onRelayer).toHaveBeenCalledTimes(1);
  });

  test('reminds about a required course another department opens for this class, until it is added', async () => {
    const user = userEvent.setup();
    const onOpenCourse = vi.fn();
    const official = { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修' };
    const own = makeCourse({ code: '306050001', title: '程式設計二', official: { ...official, targetGroup: '資管一甲資管一乙' } });
    const accounting = makeCourse({ code: '000318091', title: '初級會計學（二）', restrictionText: '金融一、資管一甲，課堂與選課注意事項請參照教學大綱。', official: { ...official, targetGroup: '會計系' } });
    const show = (entries: ScheduleEntry[]) => (
      <NowPanel {...noopCallbacks} onOpenCourse={onOpenCourse} phase="prep" calendar={CALENDAR} entries={entries} courses={[own, accounting]}
        profile={{ className: '資管一甲', level: 'undergrad', year: 1 }} rules={RULES} termLabel="測試學期" differsFromLayered={false} />
    );
    const { rerender } = render(show([entryOf(own)]));
    const list = screen.getByRole('list', { name: '需要注意的事' });
    expect(list).toHaveTextContent('會計系開給你們班的「初級會計學（二）」還沒加，要修就放進來。');
    await user.click(within(list).getByRole('button', { name: '看這門課' }));
    expect(onOpenCourse).toHaveBeenCalledWith(toScheduleCourse(accounting).key);

    rerender(show([entryOf(own), entryOf(accounting)]));
    expect(screen.queryByText(/初級會計學（二）」還沒加/)).toBeNull();
  });

  test('s1res marks Stage 1 results and s2 recalculates Stage 2 list accordingly', async () => {
    const user = userEvent.setup();
    const onMarkStage1 = vi.fn();
    const s1Won = makeCourse({
      code: '306049001',
      title: '程式設計一',
      meetings: [{ day: 1, start: 850, end: 960, label: '一56' }],
      official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修' },
    });
    const s1Lost = makeCourse({
      code: '306005001',
      title: '計算機概論',
      meetings: [{ day: 5, start: 550, end: 660, label: '五23' }],
      official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修' },
    });
    const s2Clash = makeCourse({
      code: '090101001',
      title: '西洋建築史',
      meetings: [{ day: 1, start: 850, end: 960, label: '一56' }],
    });
    const s2Free = makeCourse({ code: '090121001', title: '風土、生活與產業' });

    const { rerender } = render(
      <NowPanel
        {...noopCallbacks}
        onMarkStage1={onMarkStage1}
        phase="s1res"
        calendar={CALENDAR}
        entries={[entryOf(s1Won), entryOf(s1Lost), entryOf(s2Clash), entryOf(s2Free)]}
        courses={[s1Won, s1Lost, s2Clash, s2Free]}
        profile={{}}
        rules={RULES}
        termLabel="測試學期"
        differsFromLayered={false}
      />,
    );

    const group = screen.getByRole('group', { name: '程式設計一 的一階結果' });
    await user.click(within(group).getByRole('button', { name: '選上' }));
    expect(onMarkStage1).toHaveBeenCalledWith(toScheduleCourse(s1Won).key, 'got');

    // Rerender in s2 with s1Won=got and s1Lost=lost
    rerender(
      <NowPanel
        {...noopCallbacks}
        phase="s2"
        calendar={CALENDAR}
        entries={[
          entryOf(s1Won, { stage1Result: 'got' }),
          entryOf(s1Lost, { stage1Result: 'lost' }),
          entryOf(s2Clash),
          entryOf(s2Free),
        ]}
        courses={[s1Won, s1Lost, s2Clash, s2Free]}
        profile={{}}
        rules={RULES}
        termLabel="測試學期"
        differsFromLayered={false}
      />,
    );

    expect(screen.getByText(/一階沒上的 「計算機概論」 已自動放進這份清單/)).toBeInTheDocument();
    const regList = screen.getByRole('list', { name: '二階登記清單' });
    expect(regList).toHaveTextContent('計算機概論');
    expect(regList).toHaveTextContent('風土、生活與產業');
    expect(regList).not.toHaveTextContent('西洋建築史');
    expect(screen.getByText(/已略過 1 門/)).toBeInTheDocument();
  });

  test('add phase displays retention/non-retention guidance when backup won and first is waitlisted', () => {
    const first = makeCourse({ code: '090121001', title: '風土、生活與產業' });
    const backup = makeCourse({ code: '090106001', title: '健康與生活' });

    render(
      <NowPanel
        {...noopCallbacks}
        phase="add"
        calendar={CALENDAR}
        entries={[entryOf(first, { result: 'wait' }), entryOf(backup, { result: 'got' })]}
        courses={[first, backup]}
        profile={{}}
        rules={RULES}
        termLabel="測試學期"
        differsFromLayered={false}
      />,
    );

    const cards = screen.getByRole('list', { name: '加退選時段引導' });
    expect(cards).toHaveTextContent('不保留');
    expect(cards).toHaveTextContent('風土、生活與產業');
    expect(cards).toHaveTextContent('健康與生活');
  });
});

const major = (code: string, title: string, day: number, overrides: Partial<Course> = {}): Course => makeCourse({
  code,
  title,
  meetings: [{ day, start: 550, end: 660, label: '' }],
  ...overrides,
  official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修', ...overrides.official },
});

function show(courses: readonly Course[], overrides: Partial<NowPanelProps> = {}) {
  const props: NowPanelProps = {
    ...noopCallbacks,
    phase: 's1',
    calendar: CALENDAR,
    entries: courses.map((course) => entryOf(course)),
    courses,
    profile: {},
    rules: RULES,
    termLabel: '測試學期',
    differsFromLayered: false,
    ...overrides,
  };
  return render(<NowPanel {...props} />);
}

describe('registration page', () => {
  const a = major('306049001', '程式設計一', 1);
  const b = major('306005001', '計算機概論', 5);

  test('copies nine-digit codes joined by commas and warns it replaces the list at the school', async () => {
    const user = userEvent.setup();
    const onCopyList = vi.fn();
    show([a, b], { onCopyList });
    await user.click(screen.getByRole('button', { name: '複製 2 個課號' }));
    expect(onCopyList).toHaveBeenCalledWith(1, '306049001,306005001', 2);
    expect(screen.getByText('貼上會蓋掉學校那邊原本的登記清單。')).toBeInTheDocument();
  });

  test('the main button opens the school system, and copying is secondary', () => {
    show([a]);
    const link = screen.getByRole('link', { name: '打開學校選課系統' });
    expect(link).toHaveAttribute('href', SELECTION_SYSTEM_URL);
    expect(link).toHaveClass('btn-primary');
    expect(screen.getByRole('button', { name: '複製 1 個課號' })).not.toHaveClass('btn-primary');
  });

  test('ranks are 1, 2, 3 and codes read in groups of three', () => {
    show([a, b]);
    const rows = within(screen.getByRole('list', { name: '一階登記清單' })).getAllByRole('listitem');
    expect(rows.map((row) => row.firstElementChild?.textContent)).toEqual(['1', '2']);
    expect(within(rows[0]!).getByText('049')).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('306049001');
  });

  test('steps cover signing in, where the list is, adding, saving twice and checking back; and say this site does not count', () => {
    show([a]);
    const steps = screen.getByRole('region', { name: '怎麼登記' });
    ['學號', '「遞補＆登記清單」', '「加入我的登記清單」', '「作業完成」', '「儲存並執行目前設定」', '「確定儲存並執行以上設定」', '每一門都在'].forEach((text) => expect(steps).toHaveTextContent(text));
    expect(within(steps).getByRole('link', { name: '學校選課系統' })).toHaveAttribute('href', SELECTION_SYSTEM_URL);
    expect(screen.getByText('在這裡加不算，要用電腦到學校系統登記。')).toBeInTheDocument();
  });

  test('a rollover course for this class asks to check the enrolled list first', () => {
    const rollover = major('306100001', '會計學（二）', 2, { official: { ...a.official, generalEducation: '', enrollmentType: '上下轉檔', targetGroup: '資管一乙' } });
    show([rollover, a], { profile: { className: '資管一乙', level: 'undergrad', year: 1 } });
    const section = screen.getByRole('region', { name: '先去選課清單看一眼' });
    expect(section).toHaveTextContent('有了就不用登記，沒有才照課號登記。');
    expect(section).toHaveTextContent('會計學（二）');
    expect(section).toHaveTextContent('306100001');
    expect(screen.getByRole('list', { name: '一階登記清單' })).not.toHaveTextContent('會計學（二）');
  });

  test('a course closed to self-registration is listed with the reason and who to ask', () => {
    const closed = major('364788001', '專題', 2, { restrictionText: '本課程不開放加選。' });
    show([closed, a]);
    const section = screen.getByRole('region', { name: '這幾門不能自己登記' });
    expect(section).toHaveTextContent('專題');
    expect(section).toHaveTextContent('系辦');
    expect(screen.getByRole('list', { name: '一階登記清單' })).not.toHaveTextContent('專題');
  });

  test('neither section appears when no course needs it, and an empty stage never shows a dead copy button', () => {
    const { unmount } = show([a]);
    expect(screen.queryByRole('region', { name: '先去選課清單看一眼' })).toBeNull();
    expect(screen.queryByRole('region', { name: '這幾門不能自己登記' })).toBeNull();
    unmount();
    show([]);
    expect(screen.queryByRole('button', { name: /複製/ })).toBeNull();
    expect(screen.getByRole('button', { name: '找課' })).toHaveClass('btn-primary');
  });

  test('an old term shows only why it cannot be used and the way back', async () => {
    const user = userEvent.setup();
    const onBackToLatest = vi.fn();
    show([a], { readOnlyTerm: '115-1', onBackToLatest });
    expect(screen.getByText('這是 115-1 的課表，不能拿來登記下學期。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /複製/ })).toBeNull();
    expect(screen.queryByRole('region', { name: '怎麼登記' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '回到最新學期' }));
    expect(onBackToLatest).toHaveBeenCalledTimes(1);
  });
});

describe('the main button in the prep phase never leads to an empty page', () => {
  test('class set but nothing planned: put the required courses in', async () => {
    const user = userEvent.setup();
    const onAddRequired = vi.fn();
    show([], { phase: 'prep', profile: { className: '資管一乙', level: 'undergrad', year: 1 }, onAddRequired });
    expect(screen.queryByRole('button', { name: '整份志願順序' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '把必修放進來' }));
    expect(onAddRequired).toHaveBeenCalledTimes(1);
  });

  test('no class yet: the main button goes to the class field', async () => {
    const user = userEvent.setup();
    show([], { phase: 'prep', startCard: <input aria-label="系級" />, onAddRequired: vi.fn() });
    expect(screen.queryByRole('button', { name: '把必修放進來' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '先填系級' }));
    expect(screen.getByLabelText('系級')).toHaveFocus();
  });

  test('with courses to rank: the order page is the main button', () => {
    show([major('306049001', '程式設計一', 1)], { phase: 'prep' });
    expect(screen.getByRole('button', { name: '整份志願順序' })).toHaveClass('btn-primary');
  });

  test('too few credits: a button next to the warning says how many are missing and opens the search', async () => {
    const user = userEvent.setup();
    const onOpenSearch = vi.fn();
    show([major('306049001', '程式設計一', 1)], { phase: 'prep', profile: { level: 'undergrad', year: 2 }, onOpenSearch });
    await user.click(screen.getByRole('button', { name: '還差 9 學分，去挑' }));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });
});

test('add-drop page explains 加簽, lists the dates from the calendar and says this site does not count', () => {
  show([], { phase: 'add' });
  expect(screen.getByText('在這裡加不算，要用電腦到學校系統加。')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: '加簽是什麼' })).toHaveTextContent('不用印單子');
  const add = CALENDAR.phases.find(({ id }) => id === 'add')!;
  add.officialTasks.forEach((task) => expect(screen.getByText(task)).toBeVisible());
  expect(screen.getByRole('link', { name: '打開學校選課系統' })).toHaveAttribute('href', SELECTION_SYSTEM_URL);
});

// 加簽登記、確認都在學校系統做：那幾天換成當天的說明，主按鈕也換成打開學校系統。
test('add-drop page follows the day: on confirmation days the main button opens the school system', () => {
  const on = (today: string) => pickSeasonCalendar([CALENDAR], CALENDAR.term, today)!.calendar;
  const step = CALENDAR.phases.find(({ id }) => id === 'add')!.steps!.find(({ starts }) => starts === '2027-02-27')!;
  const { unmount } = show([], { phase: 'add', calendar: on('2027-02-27') });
  expect(screen.getByRole('heading', { name: step.headline })).toBeInTheDocument();
  step.officialTasks.forEach((task) => expect(screen.getByText(task)).toBeVisible());
  expect(screen.getByRole('link', { name: '打開學校選課系統' })).toHaveClass('btn-primary');
  // 這時什麼都加不了：找課、標記結果都收掉。
  expect(screen.queryByRole('button', { name: /找課補洞|去標記結果|修改結果標記/ })).toBeNull();
  unmount();

  const { unmount: closeRegister } = show([], { phase: 'add', calendar: on('2027-02-18') });
  expect(screen.getByRole('link', { name: '打開學校選課系統' })).toHaveClass('btn-primary');
  expect(screen.getByRole('button', { name: '找課補洞' })).not.toHaveClass('btn-primary');
  closeRegister();

  show([], { phase: 'add', calendar: on('2027-02-15') });
  expect(screen.getByRole('heading', { name: '加退選' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '找課補洞' })).toHaveClass('btn-primary');
});

// 2026-12-23 獨立審查：懶得標一階結果的人，到二階看到「沒有要登記的課」就不登記了。
test('Stage 2 asks for the missing Stage 1 results instead of saying there is nothing to register', async () => {
  const user = userEvent.setup();
  const onChangePhase = vi.fn();
  const course = makeCourse({ code: '306048001', title: '管理科學', official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修' } });
  show([course], { phase: 's2', onChangePhase });
  expect(screen.queryByText('二階沒有要登記的課。')).toBeNull();
  const notice = screen.getByRole('region', { name: '先標一階結果' });
  expect(notice).toHaveTextContent('「管理科學」一階沒上的話，現在要重新登記。');
  await user.click(within(notice).getByRole('button', { name: '去標一階結果' }));
  expect(onChangePhase).toHaveBeenCalledWith('s1res');
});
