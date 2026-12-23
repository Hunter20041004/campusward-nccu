import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { rowToCourse, toScheduleCourse, type Course, type SyllabusInsights } from '@campusward/engine';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { groupCoursesByTitle, SearchPanel } from './SearchPanel.tsx';

const make = (code: string, overrides: Record<string, unknown> = {}): Course =>
  rowToCourse(officialRow({ subNum: code, ...overrides }), { year: 115, semester: 1 }).course!;

const courses = [
  make('900001001', { subNam: '統計學', teaNam: '王合成', subTime: '一234' }),
  make('900002001', { subNam: '英文（一）', teaNam: '林範例', subTime: '二D56', lmtKind: '外文通識', emiType: '是' }),
  make('900003001', { subNam: '統計專題', teaNam: '陳虛構', subTime: '五EF', pay: '收費', gdeType: '碩士班', note: '＠備註:限本系學生' }),
  ...Array.from({ length: 60 }, (_, index) => make(`9100${String(index).padStart(2, '0')}001`, { subNam: `合成選修${index}`, subTime: '三78' })),
];

function setup(query = '', extra: Partial<Parameters<typeof SearchPanel>[0]> = {}) {
  const props = {
    courses,
    query,
    scheduledKeys: new Set<string>(),
    candidateKeys: new Set<string>(),
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onCandidate: vi.fn(),
    ...extra,
  };
  render(<SearchPanel {...props} />);
  return props;
}

describe('SearchPanel', () => {
  test('asks for a query before showing the whole catalog', () => {
    setup();
    // 2026-11-18：空狀態只留一句。
    expect(screen.getByText('打課名、老師、課號或系所，例如「經濟系」。')).toBeInTheDocument();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
  });

  test('finds courses by title or teacher and reports the count', () => {
    setup('統計');
    expect(screen.getByText('找到 2 門')).toBeInTheDocument();
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['統計學', '統計專題']);
  });

  test('shows the official time, code, teacher and credits', () => {
    setup('統計學');
    const item = screen.getByRole('article');
    expect(item).toHaveTextContent('900001001');
    expect(item).toHaveTextContent('王合成');
    expect(item).toHaveTextContent('週一 234');
    expect(item).toHaveTextContent('3 學分');
  });

  test('labels English-taught, general education, fee and graduate courses', () => {
    setup('英文');
    expect(screen.getByRole('article')).toHaveTextContent('外文通識');
    expect(screen.getByRole('article')).toHaveTextContent('英語授課');
    setup('統計專題');
    const item = screen.getAllByRole('article').at(-1)!;
    expect(item).toHaveTextContent('收費');
    expect(item).toHaveTextContent('碩士班');
  });

  test('filters by weekday', async () => {
    const user = userEvent.setup();
    setup('統計');
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(screen.getByRole('button', { name: '週五' }));
    expect(screen.getByRole('button', { name: '週五' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['統計專題']);
  });

  test('filters by time of day', async () => {
    const user = userEvent.setup();
    setup('統計');
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(screen.getByRole('button', { name: '晚上' }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  test('filters by general education category without a keyword', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.selectOptions(screen.getByRole('combobox', { name: '通識類別' }), '外文通識');
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['英文（一）']);
  });

  test('shows 25 results per page and pages through the rest', async () => {
    const user = userEvent.setup();
    setup('合成選修');
    expect(screen.getAllByRole('article')).toHaveLength(25);
    expect(screen.getByText('1–25 / 60')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一頁' }));
    await user.click(screen.getByRole('button', { name: '下一頁' }));
    expect(screen.getAllByRole('article')).toHaveLength(10);
    expect(screen.getByText('51–60 / 60')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下一頁' })).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: '每頁筆數' }), '100');
    expect(screen.getAllByRole('article')).toHaveLength(60);
  });

  test('suggests loosening filters when nothing matches', () => {
    setup('不存在的課');
    expect(screen.getByText('沒有符合的課。試試別的關鍵字，或放寬星期與時段。')).toBeInTheDocument();
  });

  test('adds a course to the timetable or the candidate list', async () => {
    const user = userEvent.setup();
    const props = setup('統計學');
    await user.click(screen.getByRole('button', { name: '加入課表：統計學' }));
    expect(props.onAdd).toHaveBeenCalledWith(courses[0]);
    await user.click(screen.getByRole('button', { name: '加入候選：統計學' }));
    expect(props.onCandidate).toHaveBeenCalledWith(courses[0]);
  });

  test('offers removal for a course already in the timetable', async () => {
    const user = userEvent.setup();
    const props = setup('統計學', { scheduledKeys: new Set(['1151:900001001']) });
    await user.click(screen.getByRole('button', { name: '移出課表：統計學' }));
    expect(props.onRemove).toHaveBeenCalledWith(courses[0]);
  });

  test('expands official details with safe links', async () => {
    const user = userEvent.setup();
    setup('統計專題');
    await user.click(screen.getByRole('button', { name: /統計專題/, expanded: false }));
    const details = screen.getByRole('region', { name: '統計專題 詳細資料' });
    expect(details).toHaveTextContent('限本系學生');
    expect(details).toHaveTextContent('綜合900101');
    const syllabus = within(details).getByRole('link', { name: /課綱/ });
    expect(syllabus).toHaveAttribute('target', '_blank');
    expect(syllabus).toHaveAttribute('rel', 'noopener noreferrer');
    expect(syllabus.getAttribute('href')).toMatch(/^https:\/\/newdoc\.nccu\.edu\.tw\//);
  });
});

test('marks courses the student already passed, according to the imported record', () => {
  setup('統計', { passedAs: (course: Course) => (course.title === '統計學' ? '統計學' : null) });
  const [first, second] = screen.getAllByRole('article');
  expect(within(first!).getByText('已修過')).toBeInTheDocument();
  expect(within(second!).queryByText('已修過')).not.toBeInTheDocument();
});

describe('finding the right section', () => {
  const sections = [
    make('900201001', { subNam: '個體經濟學', subGde: '經濟二甲經濟二乙', subTime: '一D56', note: '＠備註:經濟系、地政系學生優先。其餘學生第二階段加選。' }),
    make('900202001', { subNam: '經濟學', subGde: '經濟系', subKind: '必修', subTime: '二34', emiType: '是' }),
    make('900203001', { subNam: '計量經濟', subGde: '經濟碩一', subKind: '選修', subTime: '三12', gdeType: '碩士班' }),
    make('900204001', { subNam: '線性代數', subGde: '應數一', subTime: '四B12' }),
    make('900205001', { subNam: '人際溝通', subGde: '教務處通識教育中心', subKind: '', subTime: '五78', lmtKind: '社會通識' }),
    make('900206001', { subNam: '初級會計學（一）初級會計學（一）初級會計學（一）', subGde: '會計系', subTime: '五34', lmtKind: '自然通識' }),
  ];
  const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);
  const panel = (query = '', extra: Partial<Parameters<typeof SearchPanel>[0]> = {}) => setup(query, { courses: sections, ...extra });
  const openFilters = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: /多條件搜尋/ }));

  test('shows the offering group and the first restriction sentence under the title', () => {
    panel('個體經濟學');
    expect(screen.getByRole('article')).toHaveTextContent('經濟二・經濟系、地政系學生優先');
    expect(screen.getByRole('article')).not.toHaveTextContent('其餘學生');
  });

  test('says whose requirement it is instead of a bare 必修', () => {
    panel('經濟學');
    const [item] = screen.getAllByRole('article');
    expect(item).toHaveTextContent('經濟系 必修');
  });

  // 2026-12-13 使用者核可：桌機搜課卡不重複系名，例如「經濟系 必修」後面不再接一次「經濟系」。
  test('does not repeat the department when the offering group is just the department that requires it', () => {
    panel('經濟學');
    const item = screen.getAllByRole('article').find((article) => within(article).getByRole('heading').textContent === '經濟學')!;
    expect(item).toHaveTextContent('經濟系 必修');
    expect(item.textContent!.split('經濟系').length - 1).toBe(1);
  });

  test('keeps the offering group when it adds a grade or a restriction the requirement label does not say', () => {
    panel('個體經濟學');
    expect(screen.getByRole('article')).toHaveTextContent('經濟二・經濟系、地政系學生優先');
  });

  // 2026-12-13：搜課卡裡的屬性標籤不加陰影，減少一頁同時凸起的東西（手機搜課列原本就不加）。
  test('attribute chips inside a desktop result card are flat', () => {
    panel('經濟學');
    const item = screen.getAllByRole('article').find((article) => within(article).getByRole('heading').textContent === '經濟學')!;
    const chip = within(item).getByText('英語授課');
    expect(chip.className).toMatch(/(^| )chip( |$)/);
    expect(chip.className).toMatch(/(^| )shadow-none( |$)/);
  });

  test('shows clock times next to the NCCU periods', () => {
    panel('個體經濟學');
    expect(screen.getByRole('article')).toHaveTextContent('週一 D56（13:10–16:00）');
  });

  test('does not cut long titles and keeps the full name as a tooltip', () => {
    panel('初級會計學');
    const heading = within(screen.getByRole('article')).getByRole('heading');
    expect(heading).not.toHaveClass('truncate');
    expect(heading).toHaveAttribute('title', '初級會計學（一）初級會計學（一）初級會計學（一）');
  });

  test('keywords also match the offering group, general education and tags', () => {
    panel('經濟系');
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
  });

  test('filters by department and grade', async () => {
    const user = userEvent.setup();
    panel();
    await openFilters(user);
    await user.selectOptions(screen.getByRole('combobox', { name: '開課系所' }), '經濟');
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
    await user.selectOptions(screen.getByRole('combobox', { name: '年級' }), '碩一');
    expect(titles()).toEqual(['計量經濟']);
  });

  // 2026-12-13 #14：開課系所選單寫全名（查證過的），值還是官方簡稱，篩選照舊。
  test('the department menu reads full names while filtering by the same value', async () => {
    const user = userEvent.setup();
    panel();
    await openFilters(user);
    const menu = screen.getByRole('combobox', { name: '開課系所' });
    const option = (value: string) => within(menu).getAllByRole('option').find((item) => (item as HTMLOptionElement).value === value)!;
    expect(option('經濟')).toHaveTextContent('經濟學系');
    expect(option('應數')).toHaveTextContent('應用數學系');
    // 查不到全名的照原文。
    expect(option('教務處通識教育中心')).toHaveTextContent('教務處通識教育中心');
    await user.selectOptions(menu, '經濟學系');
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
    // 收起後的已選條件小標籤也寫全名。
    fireEvent.scroll(screen.getByRole('list', { name: '搜尋結果' }), { target: { scrollTop: 120 } });
    expect(within(screen.getByRole('group', { name: '已選條件' })).getByRole('button', { name: '經濟學系，取消條件' })).toBeInTheDocument();
  });

  test('offers 所有通識 in the general education selector', async () => {
    const user = userEvent.setup();
    panel();
    await openFilters(user);
    await user.selectOptions(screen.getByRole('combobox', { name: '通識類別' }), '所有通識');
    expect(titles()).toEqual(['人際溝通', '初級會計學（一）初級會計學（一）初級會計學（一）']);
  });

  test('filters by degree level, defaulting to the student\'s level', async () => {
    const user = userEvent.setup();
    panel('經濟', { defaultDegree: 'undergrad' });
    expect(titles()).toEqual(['個體經濟學', '經濟學']);
    await openFilters(user);
    await user.selectOptions(screen.getByRole('combobox', { name: '學制' }), '全部');
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
  });

  test('switches for English-taught courses', async () => {
    const user = userEvent.setup();
    panel();
    await openFilters(user);
    await user.click(screen.getByRole('button', { name: '英語授課' }));
    expect(titles()).toEqual(['經濟學']);
    await user.click(screen.getByRole('button', { name: '英語授課' }));
    await user.click(screen.getByRole('button', { name: '週四' }));
    expect(titles()).toEqual(['線性代數']);
  });

  // 易用性審查第 2 名（2026-11-01）：偏好只設一次，每次搜課自動套用；暫時的「排除早八」「隱藏衝堂」開關收成一個入口。
  test('applies the saved free days and no-early preference to every search, and can show everything', async () => {
    const user = userEvent.setup();
    panel('經濟', { preferences: { freeDays: [2], noEarly: true } });
    expect(titles()).toEqual(['個體經濟學']);
    expect(screen.queryByRole('button', { name: /排除早八/ })).toBeNull();
    expect(screen.getByText(/依偏好隱藏 2 門/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '顯示全部' }));
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
    await user.click(screen.getByRole('button', { name: '套用偏好' }));
    expect(titles()).toEqual(['個體經濟學']);
  });

  // 2026-12-13 #8：「不要早八」和空堂日也放進多條件搜尋，和「條件」裡的是同一份設定（改這裡，條件那邊也跟著變）。
  test('多條件搜尋 offers 不要早八 and free days bound to the same saved preferences', async () => {
    const user = userEvent.setup();
    const onPreferences = vi.fn();
    panel('經濟', { preferences: { freeDays: [2], noEarly: false }, onPreferences });
    await openFilters(user);
    const group = screen.getByRole('group', { name: '偏好' });
    expect(within(group).getByRole('button', { name: '週二空下來' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: /不要早八/ })).toHaveAttribute('aria-pressed', 'false');
    await user.click(within(group).getByRole('button', { name: /不要早八/ }));
    expect(onPreferences).toHaveBeenLastCalledWith({ noEarly: true });
    await user.click(within(group).getByRole('button', { name: '週四空下來' }));
    expect(onPreferences).toHaveBeenLastCalledWith({ freeDays: [2, 4] });
    await user.click(within(group).getByRole('button', { name: '週二空下來' }));
    expect(onPreferences).toHaveBeenLastCalledWith({ freeDays: [] });
  });

  // 審查（2026-12-13）M1：上排「只找這天」和下排「空堂日」長得一樣、意思相反，兩排都要有看得到、不一樣的說明；
  // 一到日七顆不拆行（「日」不會單獨掉到下一行），「不要早八」自己一行。
  test('the two weekday rows in 多條件搜尋 have visible, different labels and keep their seven days together', async () => {
    const user = userEvent.setup();
    panel('經濟', { preferences: { freeDays: [], noEarly: false }, onPreferences: vi.fn() });
    await openFilters(user);
    const only = screen.getByRole('group', { name: '星期' });
    const keepFree = screen.getByRole('group', { name: '偏好' });
    expect(within(only).getByText('只找這天')).toBeVisible();
    expect(within(keepFree).getByText('想整天空著的日子（這天不排課）')).toBeVisible();
    expect(within(only).queryByText('想整天空著的日子（這天不排課）')).toBeNull();
    expect(within(keepFree).queryByText('只找這天')).toBeNull();
    expect(within(keepFree).queryByText('空堂日')).toBeNull();
    // 七顆星期鈕各自包在不換行的一組裡。
    const days = (group: HTMLElement, name: RegExp) => within(group).getAllByRole('button', { name });
    for (const buttons of [days(only, /^週[一二三四五六日]$/), days(keepFree, /^週[一二三四五六日]空下來$/)]) {
      expect(buttons).toHaveLength(7);
      const row = buttons[0]!.parentElement!;
      expect(buttons.every((button) => button.parentElement === row)).toBe(true);
      expect(row).toHaveClass('flex-nowrap');
      expect(row.children).toHaveLength(7);
    }
    // 不要早八不和空堂日的七顆擠在同一行。
    const noEarly = within(keepFree).getByRole('button', { name: /不要早八/ });
    expect(noEarly.parentElement).not.toBe(days(keepFree, /空下來$/)[0]!.parentElement);
    expect(noEarly.parentElement).not.toBe(days(keepFree, /空下來$/)[0]!.parentElement!.parentElement);
  });

  test('the preference toggles in search change the results the same way as 條件 does', async () => {
    const user = userEvent.setup();
    // 模擬 App：同一份偏好，兩邊都讀它。
    function Harness() {
      const [preferences, setPreferences] = useState<{ freeDays: number[]; noEarly?: boolean }>({ freeDays: [] });
      return (
        <SearchPanel
          courses={sections}
          query="經濟"
          scheduledKeys={new Set()}
          candidateKeys={new Set()}
          onAdd={vi.fn()}
          onRemove={vi.fn()}
          onCandidate={vi.fn()}
          preferences={preferences}
          onPreferences={(change) => setPreferences((current) => ({ ...current, ...change }))}
        />
      );
    }
    render(<Harness />);
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
    await openFilters(user);
    const group = screen.getByRole('group', { name: '偏好' });
    await user.click(within(group).getByRole('button', { name: '週二空下來' }));
    await user.click(within(group).getByRole('button', { name: /不要早八/ }));
    expect(titles()).toEqual(['個體經濟學']);
    expect(screen.getByText(/依偏好隱藏 2 門/)).toHaveTextContent('週二空下來、不要早八');
  });

  test('turning a preference on after 顯示全部 applies the preferences again', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [preferences, setPreferences] = useState<{ freeDays: number[]; noEarly?: boolean }>({ freeDays: [2] });
      return (
        <SearchPanel courses={sections} query="經濟" scheduledKeys={new Set()} candidateKeys={new Set()} onAdd={vi.fn()} onRemove={vi.fn()} onCandidate={vi.fn()}
          preferences={preferences} onPreferences={(change) => setPreferences((current) => ({ ...current, ...change }))} />
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: '顯示全部' }));
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
    await openFilters(user);
    await user.click(within(screen.getByRole('group', { name: '偏好' })).getByRole('button', { name: /不要早八/ }));
    expect(titles()).toEqual(['個體經濟學']);
  });

  // 審查 f3-b：偏好開著時，收起的已選條件和「多條件搜尋」的數字也要看得到，不然手機上看不出有偏好在藏課。
  test('active preferences count as chosen conditions and fold into removable chips', async () => {
    const user = userEvent.setup();
    const onPreferences = vi.fn();
    panel('經濟', { preferences: { freeDays: [2], noEarly: true }, onPreferences });
    expect(screen.getByRole('button', { name: /多條件搜尋/ })).toHaveTextContent('2');
    await openFilters(user);
    fireEvent.scroll(screen.getByRole('list', { name: '搜尋結果' }), { target: { scrollTop: 120 } });
    const row = screen.getByRole('group', { name: '已選條件' });
    await user.click(within(row).getByRole('button', { name: '週二空下來，取消條件' }));
    expect(onPreferences).toHaveBeenLastCalledWith({ freeDays: [] });
    await user.click(within(screen.getByRole('group', { name: '已選條件' })).getByRole('button', { name: '不要早八，取消條件' }));
    expect(onPreferences).toHaveBeenLastCalledWith({ noEarly: false });
  });

  test('多條件搜尋 says which periods 不要早八 skips, like 條件 does', async () => {
    const user = userEvent.setup();
    panel('經濟', { preferences: { freeDays: [] }, onPreferences: vi.fn() });
    await openFilters(user);
    expect(within(screen.getByRole('group', { name: '偏好' })).getByRole('button', { name: /不要早八/ })).toHaveTextContent('A、B、1 節');
  });

  // 審查 f3-d：手機上系所選單只有 13rem 寬，長的全名會被切掉；選好後把全名放在 title，收起的小標籤也寫全名。
  test('the department menu keeps the chosen full name readable', async () => {
    const user = userEvent.setup();
    panel();
    await openFilters(user);
    const menu = screen.getByRole('combobox', { name: '開課系所' });
    expect(menu).not.toHaveAttribute('title');
    await user.selectOptions(menu, '經濟學系');
    expect(menu).toHaveAttribute('title', '經濟學系');
    // 審查（2026-12-13）S5：長全名不壓到右邊的下拉箭頭：字切在內容框（右邊留給箭頭的空間不放字）。
    expect(menu).toHaveClass('overflow-clip');
    expect(menu).toHaveClass('[overflow-clip-margin:content-box]');
  });

  test('without a way to save preferences the search shows no preference toggles', async () => {
    const user = userEvent.setup();
    panel('經濟');
    await openFilters(user);
    expect(screen.queryByRole('group', { name: '偏好' })).toBeNull();
  });

  test('without preferences nothing is hidden and no note is shown', () => {
    panel('經濟');
    expect(titles()).toEqual(['個體經濟學', '經濟學', '計量經濟']);
    expect(screen.queryByText(/依偏好隱藏/)).toBeNull();
  });

  test('when every match clashes, shows them right away instead of an empty list', () => {
    panel('個體經濟學', { clashesOf: () => ['臺灣政治'] });
    expect(titles()).toEqual(['個體經濟學']);
    expect(screen.getByRole('article')).toHaveTextContent('與「臺灣政治」衝堂');
    expect(screen.queryByRole('button', { name: /會衝堂（展開）/ })).toBeNull();
  });

  test('collapses courses that clash with the timetable to the end, still marked', async () => {
    const user = userEvent.setup();
    panel('經濟', { clashesOf: (course: Course) => (course.code === '900201001' ? ['臺灣政治'] : []) });
    expect(titles()).toEqual(['經濟學', '計量經濟']);
    expect(screen.queryByRole('button', { name: '隱藏會衝堂的課' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '另有 1 門會衝堂（展開）' }));
    expect(titles()).toEqual(['經濟學', '計量經濟', '個體經濟學']);
    const clashing = screen.getAllByRole('article')[2]!;
    expect(clashing).toHaveTextContent('與「臺灣政治」衝堂');
    expect(clashing).toHaveAttribute('data-clash', 'true');
    await user.click(screen.getByRole('button', { name: '收起會衝堂的 1 門' }));
    expect(titles()).toEqual(['經濟學', '計量經濟']);
  });

  test('the heart reflects whether the course is already a candidate', () => {
    panel('經濟學', { candidateKeys: new Set(['1151:900202001']) });
    const heart = screen.getByRole('button', { name: '加入候選：經濟學' });
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    expect(heart).toHaveAttribute('title', '已在候選，再按一次移出');
  });
});

// 易用性審查第 3 名（2026-11-01）：點空堂直接列出填得進去的課，預設通識，可切本系／全部；有畢業缺口的通識類別排前面。
describe('finding courses for a free stretch', () => {
  const free = [
    make('900301001', { subNam: '通識早上', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '人文通識' }),
    make('900302001', { subNam: '本系課', subGde: '會計二', subTime: '五34' }),
    make('900303001', { subNam: '別系課', subGde: '經濟二', subTime: '五4' }),
    make('900304001', { subNam: '中文通識課', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '中文通識' }),
    make('900305001', { subNam: '超出空堂', subGde: '教務處通識教育中心', subKind: '', subTime: '五45', lmtKind: '人文通識' }),
    make('900306001', { subNam: '沒碰到那一節', subGde: '教務處通識教育中心', subKind: '', subTime: '五12', lmtKind: '人文通識' }),
  ];
  const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);
  const slot = { day: 5, period: '4', start: 490, end: 720, codes: ['1', '2', '3', '4'], nonce: 1 };

  test('lists only courses that fit the stretch and touch the clicked period, 通識 first by default', () => {
    setup('', { courses: free, slot });
    // 2026-11-18：標題講學生的話（原本是「週五 1–4 節空堂（08:10–12:00）・要上到第 4 節」）。
    expect(screen.getByText('週五第 4 節排得進去的課')).toBeInTheDocument();
    const scope = screen.getByRole('group', { name: '空堂找課範圍' });
    expect(within(scope).getByRole('button', { name: '通識' })).toHaveAttribute('aria-pressed', 'true');
    expect(titles()).toEqual(['通識早上', '中文通識課']);
  });

  test('本系 uses the student\'s department and 全部 drops the category', async () => {
    const user = userEvent.setup();
    setup('', { courses: free, slot, identityDepartment: '會計' });
    const scope = screen.getByRole('group', { name: '空堂找課範圍' });
    await user.click(within(scope).getByRole('button', { name: '本系' }));
    expect(titles()).toEqual(['本系課']);
    await user.click(within(scope).getByRole('button', { name: '全部' }));
    expect(titles()).toEqual(['通識早上', '本系課', '別系課', '中文通識課']);
  });

  test('without a class there is no 本系 tab', () => {
    setup('', { courses: free, slot });
    expect(within(screen.getByRole('group', { name: '空堂找課範圍' })).queryByRole('button', { name: '本系' })).toBeNull();
  });

  test('categories the graduation audit says are missing come first', () => {
    setup('', { courses: free, slot, priorityCategories: ['中文通識'] });
    expect(titles()).toEqual(['中文通識課', '通識早上']);
  });

  // 易用性審查第 8 名：手機行程檢視的「找課」帶整段空檔過來，不是某一節，所以整段裡排得進去的都算。
  test('a whole stretch from the agenda lists everything inside it, without a clicked period', () => {
    setup('', { courses: free, slot: { ...slot, anyPeriod: true } });
    expect(titles()).toEqual(['通識早上', '中文通識課', '沒碰到那一節']);
  });

  // 「沒選上」的課按「找這段時間的課」：那門課本身（和同一門課的別班）不該又列出來。
  test('courses the slot excludes (the lost course and its other sections) are left out', () => {
    const lost = make('900307001', { subNam: '沒選上的通識', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '人文通識' });
    const lostOther = make('900307011', { subNam: '沒選上的通識', subGde: '教務處通識教育中心', subKind: '', subTime: '五4', lmtKind: '人文通識', teaNam: '李範例' });
    setup('', { courses: [...free, lost, lostOther], slot: { ...slot, exclude: ['1151:900307001', '1151:900307011'] } });
    expect(titles()).toEqual(['通識早上', '中文通識課']);
  });

  test('the slot chip says which period the courses have to cover when the free stretch is longer, and its accessible name contains its visible text', () => {
    setup('', { courses: free, slot });
    const chip = screen.getByRole('button', { name: '清除空堂：週五第 4 節排得進去的課' });
    expect(chip).toHaveTextContent('週五第 4 節排得進去的課');
    expect(chip.getAttribute('aria-label')).toContain(chip.textContent?.trim() ?? '');
    expect(chip).not.toHaveTextContent('空堂（');
  });

  test('a whole stretch from the agenda has no clicked period in the chip, and its accessible name contains its visible text', () => {
    setup('', { courses: free, slot: { ...slot, anyPeriod: true } });
    const chip = screen.getByRole('button', { name: '清除空堂：週五 1–4 節排得進去的課' });
    expect(chip).toHaveTextContent('週五 1–4 節排得進去的課');
    expect(chip.getAttribute('aria-label')).toContain(chip.textContent?.trim() ?? '');
  });

  test('the hidden note names only the preferences that actually hid something', () => {
    const monday = [
      make('900311001', { subNam: '週一早八通識', subGde: '教務處通識教育中心', subKind: '', subTime: '一12', lmtKind: '人文通識' }),
      make('900312001', { subNam: '週一第二節通識', subGde: '教務處通識教育中心', subKind: '', subTime: '一2', lmtKind: '人文通識' }),
    ];
    setup('', { courses: monday, slot: { day: 1, period: '2', start: 490, end: 720, codes: ['1', '2', '3', '4'], nonce: 1 }, preferences: { freeDays: [5], noEarly: true } });
    expect(screen.getByText(/依偏好隱藏 1 門/)).toHaveTextContent('依偏好隱藏 1 門（不要早八）');
    expect(screen.getByText(/依偏好隱藏 1 門/)).not.toHaveTextContent('週五');
  });

  test('clearing the stretch goes back to a normal search', async () => {
    const user = userEvent.setup();
    setup('', { courses: free, slot });
    await user.click(screen.getByRole('button', { name: '清除空堂：週五第 4 節排得進去的課' }));
    expect(screen.queryByRole('group', { name: '空堂找課範圍' })).toBeNull();
  });
});

// 2026-11-01 易用性審查第 9 名：選好條件、開始捲結果時，篩選區收成一行可以取消的小標籤，點這一行再展開。
describe('collapsing the filters', () => {
  const results = () => screen.getByRole('list', { name: '搜尋結果' });
  async function chooseFilters() {
    const user = userEvent.setup();
    setup('');
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(screen.getByRole('button', { name: '週三' }));
    await user.click(screen.getByRole('button', { name: '下午' }));
    return user;
  }

  test('scrolling the results folds the chosen filters into one row of removable chips', async () => {
    const user = await chooseFilters();
    expect(screen.getByRole('group', { name: '星期' })).toBeVisible();
    fireEvent.scroll(results(), { target: { scrollTop: 120 } });
    expect(screen.queryByRole('group', { name: '星期' })).toBeNull();
    const row = screen.getByRole('group', { name: '已選條件' });
    expect(within(row).getByRole('button', { name: '週三，取消條件' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: '下午，取消條件' })).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: '下午，取消條件' }));
    expect(within(screen.getByRole('group', { name: '已選條件' })).queryByRole('button', { name: '下午，取消條件' })).toBeNull();
    await user.click(within(screen.getByRole('group', { name: '已選條件' })).getByRole('button', { name: '展開條件' }));
    expect(screen.getByRole('button', { name: '週三' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '下午' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('on a phone the page itself scrolls: scrolling past the top of the results also folds them', async () => {
    await chooseFilters();
    fireEvent.scroll(window);
    expect(screen.queryByRole('group', { name: '星期' })).toBeNull();
    expect(screen.getByRole('group', { name: '已選條件' })).toBeInTheDocument();
  });

  test('adding a course folds the filters, so the undo toast never covers the first result', async () => {
    const user = await chooseFilters();
    await user.click(screen.getAllByRole('button', { name: /^加入課表/ })[0]!);
    expect(screen.queryByRole('group', { name: '星期' })).toBeNull();
  });

  test('stays open while nothing is chosen, and removing the last chip hides the row', async () => {
    const user = userEvent.setup();
    setup('統計');
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    fireEvent.scroll(results(), { target: { scrollTop: 120 } });
    expect(screen.getByRole('group', { name: '星期' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: '週五' }));
    fireEvent.scroll(results(), { target: { scrollTop: 240 } });
    const row = screen.getByRole('group', { name: '已選條件' });
    await user.click(within(row).getByRole('button', { name: '週五，取消條件' }));
    expect(screen.queryByRole('group', { name: '已選條件' })).toBeNull();
  });
});

// 2026-11-18：只有一頁時不顯示「每頁筆數」和翻頁，只說幾門課。
test('a short result list shows the count without a page-size picker or pager', () => {
  setup('統計');
  expect(screen.getByText('2 門課')).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: '每頁筆數' })).toBeNull();
  expect(screen.queryByRole('button', { name: '下一頁' })).toBeNull();
});

// 2026-12-07 P0-A2：桌機 1280×800 搜課底部免責與分頁分層排列，不擠成直條，展開多條件時結果區保留舒適最小高度。
test('keeps the pager and disclaimer on separate stacked rows and preserves minimum height for results on desktop', () => {
  setup('合成選修');
  const pager = screen.getByRole('navigation', { name: '搜尋結果分頁' });
  const disclaimer = screen.getByText(/本工具僅供排課使用/);
  expect(pager.parentElement).not.toBe(disclaimer.parentElement);
  expect(disclaimer.parentElement?.parentElement).toBe(pager.parentElement);
  const resultsBox = screen.getByRole('list', { name: '搜尋結果' }).parentElement;
  expect(resultsBox?.className).toMatch(/md:min-h-/);
});

// 2026-11-18 手機改版（使用者看過對照圖核可）：手機的搜尋結果是一列一門課的清單——課名、一行重點、右邊一顆圓的「＋」。
// 原本一張卡 221px 高、9 種字級粗細，一屏只看得到一門課；課號、教室、愛心收藏點開才看。
describe('search results on a phone', () => {
  let restore = () => {};
  afterEach(() => restore());
  const phone = async (query: string, extra: Partial<Parameters<typeof SearchPanel>[0]> = {}) => {
    const { phoneScreen } = await import('../test/phoneScreen.ts');
    restore = phoneScreen();
    return setup(query, extra);
  };

  test('a row shows the title and one line of teacher, time and credits; the code and classroom wait in the details', async () => {
    await phone('統計學');
    const row = screen.getByRole('article');
    expect(row).toHaveAttribute('data-row', 'compact');
    expect(within(row).getByRole('heading', { name: '統計學' })).toBeInTheDocument();
    expect(row).toHaveTextContent('王合成・週一 234・3 學分');
    expect(row).not.toHaveTextContent('900001001');
    expect(row).not.toHaveTextContent('綜合900101');
    await userEvent.setup().click(within(row).getByRole('button', { name: /統計學.*看詳細資料/ }));
    const details = within(row).getByRole('region', { name: '統計學 詳細資料' });
    expect(details).toHaveTextContent('900001001');
    expect(details).toHaveTextContent('綜合900101');
    // 列上沒寫的上課時刻點開才看；老師、學分列上已經有，不重複。
    expect(details).toHaveTextContent('週一 234（09:10–12:00）');
    for (const label of ['教師', '學分']) expect(within(details).queryByText(label)).toBeNull();
  });

  test('adding is one round button on the right; the heart is offered once the row is opened', async () => {
    const props = await phone('統計學');
    const user = userEvent.setup();
    const row = screen.getByRole('article');
    expect(within(row).queryByRole('button', { name: '加入候選：統計學' })).toBeNull();
    await user.click(within(row).getByRole('button', { name: '加入課表：統計學' }));
    expect(props.onAdd).toHaveBeenCalledTimes(1);
    await user.click(within(row).getByRole('button', { name: /統計學.*看詳細資料/ }));
    await user.click(within(row).getByRole('button', { name: '加入候選：統計學' }));
    expect(props.onCandidate).toHaveBeenCalledTimes(1);
  });

  test('keeps the tags, marks a course that has restrictions, and says who it is offered to', async () => {
    await phone('統計專題');
    const row = screen.getByRole('article');
    expect(row).toHaveTextContent('有限制');
    expect(row).toHaveTextContent('收費');
  });

  test('a clash is said on the row, and a course on the timetable gets 移出 instead', async () => {
    await phone('統計學', { clashesOf: () => ['會計學'], scheduledKeys: new Set<string>() });
    expect(screen.getByRole('article')).toHaveTextContent('與「會計學」衝堂');
  });

  // 2026-12-13 #13a：圓的加入鈕是一般凸起圓鈕（不是主色）；衝堂的那顆不會換主色，＋號用珊瑚色。
  test('the round add button is a plain raised circle; a clashing one has a coral plus and never turns primary', async () => {
    await phone('統計學');
    const fits = screen.getByRole('button', { name: '加入課表：統計學' });
    expect(fits).toHaveClass('btn', 'btn-circle', 'size-11', 'min-h-11', 'btn-add');
    expect(fits).not.toHaveClass('btn-primary');
    cleanup();
    restore();
    await phone('統計學', { clashesOf: () => ['會計學'], scheduledKeys: new Set<string>() });
    const clashing = screen.getByRole('button', { name: '加入課表：統計學' });
    expect(clashing).toHaveClass('btn', 'btn-circle', 'size-11');
    expect(clashing).not.toHaveClass('btn-primary');
    expect(clashing).not.toHaveClass('btn-add');
    expect(clashing.querySelector('svg')).toHaveClass('text-coral-ink');
  });

  // 獨立審查後對齊核可的對照圖：一列只有兩行（課名、一行重點加標籤），開課對象那行點開才看；搜課列不放左邊色條
  //（課表上的藍條是「你的課」，搜課整排藍條會被誤會）。
  test('a row is two lines: who it is offered to waits in the details, and there is no colour bar', async () => {
    await phone('統計專題');
    const row = screen.getByRole('article');
    expect(row).not.toHaveTextContent('限本系學生');
    expect(row.className).not.toMatch(/border-l-4/);
    expect(within(row).getByRole('button', { name: /統計專題.*看詳細資料/ })).toHaveTextContent('有限制');
    await userEvent.setup().click(within(row).getByRole('button', { name: /統計專題.*看詳細資料/ }));
    expect(within(row).getByRole('region', { name: '統計專題 詳細資料' })).toHaveTextContent('限本系學生');
  });

  // 對照圖：常用條件是搜尋框下面一排可以直接點的標籤，不用先點進「多條件搜尋」。
  test('common filters are one tap under the search box: a weekday finds courses without typing', async () => {
    await phone('');
    const user = userEvent.setup();
    const quick = screen.getByRole('group', { name: '常用條件' });
    expect(within(quick).getAllByRole('button').map((button) => button.textContent)).toEqual(['通識', '週一', '週二', '週三', '週四', '週五', '早上', '下午', '晚上']);
    await user.click(within(quick).getByRole('button', { name: '週五' }));
    expect(within(quick).getByRole('button', { name: '週五' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['統計專題']);
    await user.click(within(quick).getByRole('button', { name: '週五' }));
    await user.click(within(quick).getByRole('button', { name: '通識' }));
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['英文（一）']);
  });

  test('不衝堂 is on by default and one tap shows the clashing courses too; the count says how many', async () => {
    await phone('統計', { clashesOf: (course) => (course.title === '統計學' ? ['會計學'] : []) });
    const user = userEvent.setup();
    const chip = within(screen.getByRole('group', { name: '常用條件' })).getByRole('button', { name: '不衝堂' });
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByTestId('result-count')).toHaveTextContent('1 門・另有 1 門會衝堂');
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByTestId('result-count')).toHaveTextContent('2 門');
  });

  // 2026-12-13 #11：手機上條件展開時第一筆結果在很下面；條件區最後一顆「看 N 門結果」收起條件並捲到結果。
  test('with the filters open, 看 N 門結果 folds them and scrolls to the results', async () => {
    await phone('');
    const user = userEvent.setup();
    const scrollBy = vi.fn();
    const original = window.scrollBy;
    window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
    try {
      await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
      await user.click(within(screen.getByRole('group', { name: '星期' })).getByRole('button', { name: '週三' }));
      const jump = screen.getByRole('button', { name: '看 60 門結果' });
      await user.click(jump);
      expect(screen.queryByRole('group', { name: '星期' })).toBeNull();
      expect(screen.getByRole('group', { name: '已選條件' })).toBeInTheDocument();
      expect(scrollBy).toHaveBeenCalled();
      // 審查 f3-a：按鈕跟著條件區藏起來，焦點不能掉到 body；移到結果清單，鍵盤和報讀從結果接著走。
      expect(screen.getByRole('list', { name: '搜尋結果' })).toHaveFocus();
    } finally {
      window.scrollBy = original;
    }
  });

  test('on a phone a saved preference shows in the folded chips once the filters were used', async () => {
    await phone('統計', { preferences: { freeDays: [], noEarly: true }, onPreferences: vi.fn() });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    expect(within(screen.getByRole('group', { name: '已選條件' })).getByRole('button', { name: '不要早八，取消條件' })).toBeInTheDocument();
  });

  // 審查（2026-12-13）：偏好（不要早八、空堂日）只算進已選條件，不能讓手機唯一有「不衝堂」的常用條件那排消失。
  test('on a phone a saved preference alone never hides the quick row with 不衝堂', async () => {
    await phone('統計', { preferences: { freeDays: [], noEarly: true }, onPreferences: vi.fn(), clashesOf: () => [] });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    const quick = screen.getByRole('group', { name: '常用條件' });
    expect(within(quick).getByRole('button', { name: '不衝堂' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '已選條件' })).getByRole('button', { name: '不要早八，取消條件' })).toBeInTheDocument();
    // 真的搜尋條件照舊：收起後列在已選條件那行，常用條件那排讓開。
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(within(screen.getByRole('group', { name: '星期' })).getByRole('button', { name: '週三' }));
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    expect(screen.queryByRole('group', { name: '常用條件' })).toBeNull();
  });

  // 審查（2026-12-13）：按「看 N 門結果」後焦點移到結果清單是程式移過去的，整個清單不要出現一圈外框。
  test('the results list moved to by 看 N 門結果 shows no outline around the whole list', async () => {
    await phone('統計');
    expect(screen.getByRole('list', { name: '搜尋結果' })).toHaveClass('focus:outline-none');
  });

  test('看 N 門結果 waits until there is something to show', async () => {
    await phone('');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    expect(screen.queryByRole('button', { name: /門結果$/ })).toBeNull();
  });

  test('多條件搜尋 stays one tap away, and the quick row steps aside while it is open', async () => {
    await phone('');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    expect(screen.queryByRole('group', { name: '常用條件' })).toBeNull();
    expect(screen.getByRole('group', { name: '星期' })).toBeVisible();
  });

  test('on a computer the filters have no 看 N 門結果 button (the results sit right beside them)', async () => {
    setup('');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
    await user.click(screen.getByRole('button', { name: '週三' }));
    expect(screen.queryByRole('button', { name: /門結果$/ })).toBeNull();
  });

  test('on a computer the row is unchanged: code on the row, heart next to 加入', () => {
    setup('統計學');
    const row = screen.getByRole('article');
    expect(row).not.toHaveAttribute('data-row');
    expect(row).toHaveTextContent('900001001');
    expect(within(row).getByRole('button', { name: '加入候選：統計學' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '常用條件' })).toBeNull();
  });

  test('results list is positioned relative so sr-only labels stay clipped inside its scroll container', () => {
    setup('統計學');
    expect(screen.getByRole('list', { name: '搜尋結果' })).toHaveClass('relative');
  });
});

// 2026-12-08 點 3a：桌機搜課卡收成 2–3 行（右欄 440px 也不再退化成 6 行直堆）。
describe('compact desktop card', () => {
  test('keeps title and actions together, then time and tags in two compact rows', () => {
    setup('英文');
    const card = screen.getByRole('article');
    const heading = within(card).getByRole('heading');
    expect(heading).toHaveClass('text-base', 'font-bold', 'leading-snug');
    const top = heading.closest('div.flex')!.parentElement!;
    expect(top).toContainElement(within(card).getByRole('button', { name: '加入候選：英文（一）' }));
    expect(top).toContainElement(within(card).getByRole('button', { name: '加入課表：英文（一）' }));
    expect(card).toHaveTextContent('外文通識');
    expect(card).toHaveTextContent('英語授課');
    // 2026-12-13 #13a：「加入」平常是一般凸起按鈕，滑過或鍵盤聚焦才換主色（btn-add），一屏不再有六到八顆主色鈕。
    expect(within(card).getByRole('button', { name: '加入課表：英文（一）' })).toHaveClass('min-h-11', 'btn-add');
    expect(within(card).getByRole('button', { name: '加入課表：英文（一）' })).not.toHaveClass('btn-primary');
    expect(within(card).getByRole('button', { name: '加入候選：英文（一）' })).toHaveClass('min-h-11', 'min-w-11');
    expect(card.innerHTML).not.toMatch(/grid-cols/);
  });

  test('the summary line reads teacher・time with clock・credits・code', () => {
    setup('統計學');
    const summary = screen.getByTestId('card-summary');
    expect(summary).toHaveClass('tabular');
    expect(summary.textContent).toMatch(/^王合成・週一 234（09:10–12:00）・3 學分・.*900001001$/);
  });

  // 2026-12-13 #13a：加入鈕都不是主色；衝堂的那顆不換主色，＋號用珊瑚色，和排得進去的分得出來。
  test('the add button is a plain raised button that takes the primary colour on hover; a clashing one stays apart', () => {
    setup('統計學');
    const fits = screen.getByRole('button', { name: '加入課表：統計學' });
    expect(fits).toHaveClass('btn', 'btn-sm', 'btn-add');
    expect(fits).not.toHaveClass('btn-primary');
    expect(fits.querySelector('svg')).not.toHaveClass('text-coral-ink');
    cleanup();
    setup('統計學', { clashesOf: () => ['會計學'] });
    const clashing = screen.getByRole('button', { name: '加入課表：統計學' });
    expect(clashing).toHaveClass('btn', 'btn-sm');
    expect(clashing).not.toHaveClass('btn-primary');
    expect(clashing).not.toHaveClass('btn-add');
    expect(clashing.querySelector('svg')).toHaveClass('text-coral-ink');
  });

  test('a clash is one coral line, and the offering group is clamped to one line with the full text as a tooltip', () => {
    setup('統計專題', { clashesOf: () => ['會計學'] });
    const card = screen.getByRole('article');
    expect(card).toHaveTextContent('與「會計學」衝堂');
    const offering = card.querySelector('.line-clamp-1')!;
    expect(offering).toHaveTextContent('限本系學生');
    expect(offering.getAttribute('title')).toContain('限本系學生');
  });

  test('details still open under the card', async () => {
    setup('統計專題');
    await userEvent.setup().click(screen.getByRole('button', { name: /統計專題.*看詳細資料/ }));
    expect(screen.getByRole('region', { name: '統計專題 詳細資料' })).toBeInTheDocument();
  });
});

// 2026-12-08 點 6c：同名課程自動折疊，通識不再被同一課名洗版。
describe('grouping sections of the same course', () => {
  const sections = [
    make('900401001', { subNam: '國文－古典詩選讀', teaNam: '甲老師', subTime: '一34' }),
    make('900401011', { subNam: '國文－古典詩選讀', teaNam: '乙老師', subTime: '二34' }),
    make('900401021', { subNam: '國文－古典詩選讀', teaNam: '丙老師', subTime: '三34' }),
    make('900402001', { subNam: '哲學概論', teaNam: '丁老師', subTime: '四34' }),
  ];
  const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);

  describe('groupCoursesByTitle', () => {
    test('keeps first-appearance order and puts the other sections under the first one', () => {
      const groups = groupCoursesByTitle(sections);
      expect(groups.map(({ primary, others }) => [primary.code, others.map((course) => course.code)])).toEqual([
        ['900401001', ['900401011', '900401021']],
        ['900402001', []],
      ]);
    });

    test('prefers a section that is not avoided (clash or already on the timetable) as the representative', () => {
      const groups = groupCoursesByTitle(sections, { avoid: (course) => course.code === '900401001' });
      expect(groups[0]!.primary.code).toBe('900401011');
      expect(groups[0]!.others.map((course) => course.code)).toEqual(['900401001', '900401021']);
    });

    test('keeps the first section when every one is avoided', () => {
      expect(groupCoursesByTitle(sections, { avoid: () => true })[0]!.primary.code).toBe('900401001');
    });

    test('folds nothing when asked not to', () => {
      expect(groupCoursesByTitle(sections, { fold: false })).toHaveLength(4);
    });
  });

  test('shows one representative with a toggle for the other sections', async () => {
    const user = userEvent.setup();
    setup('國文', { courses: sections });
    expect(titles()).toEqual(['國文－古典詩選讀']);
    const toggle = screen.getByRole('button', { name: '還有 2 個班別' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveClass('min-h-11');
    await user.click(toggle);
    expect(screen.getByRole('button', { name: '收起其餘 2 班' })).toHaveAttribute('aria-expanded', 'true');
    expect(titles()).toEqual(['國文－古典詩選讀', '國文－古典詩選讀', '國文－古典詩選讀']);
    expect(screen.getAllByRole('article').map((item) => item.textContent).join('|')).toMatch(/甲老師.*乙老師.*丙老師/);
    await user.click(screen.getByRole('button', { name: '收起其餘 2 班' }));
    expect(titles()).toEqual(['國文－古典詩選讀']);
  });

  test('every expanded section can still be added, hearted or opened', async () => {
    const user = userEvent.setup();
    const props = setup('國文', { courses: sections });
    await user.click(screen.getByRole('button', { name: '還有 2 個班別' }));
    const [, second] = screen.getAllByRole('article');
    await user.click(within(second!).getByRole('button', { name: '加入課表：國文－古典詩選讀' }));
    expect(props.onAdd).toHaveBeenCalledWith(sections[1]);
    await user.click(within(second!).getByRole('button', { name: '加入候選：國文－古典詩選讀' }));
    expect(props.onCandidate).toHaveBeenCalledWith(sections[1]);
  });

  test('a section that does not clash represents the group', () => {
    setup('國文', { courses: sections, clashesOf: (course) => (course.code === '900401001' ? ['會計學'] : []) });
    const [first] = screen.getAllByRole('article');
    expect(first).toHaveTextContent('乙老師');
    expect(screen.getByRole('button', { name: '還有 1 個班別' })).toBeInTheDocument();
  });

  test('a pure course-number search lists the exact section without folding', () => {
    setup('900401011', { courses: sections });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /個班別/ })).toBeNull();
  });

  test('a title with only one section shows no toggle', () => {
    setup('哲學', { courses: sections });
    expect(screen.queryByRole('button', { name: /個班別/ })).toBeNull();
  });

  test('pages by distinct titles, 25 per page, and the pager counts titles', async () => {
    const user = userEvent.setup();
    const many = [
      ...Array.from({ length: 5 }, (_, index) => make(`9005${index}1001`, { subNam: '通識甲', teaNam: `師${index}`, subTime: '一34', lmtKind: '人文通識', subGde: '教務處通識教育中心', subKind: '' })),
      ...Array.from({ length: 30 }, (_, index) => make(`9006${String(index).padStart(2, '0')}001`, { subNam: `通識課${index}`, lmtKind: '人文通識', subGde: '教務處通識教育中心', subKind: '' })),
    ];
    setup('通識', { courses: many });
    expect(screen.getAllByRole('article')).toHaveLength(25);
    expect(screen.getByText('1–25 / 31')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一頁' }));
    expect(screen.getAllByRole('article')).toHaveLength(6);
  });

  test('on a phone every section remains directly available without desktop grouping', async () => {
    const { phoneScreen } = await import('../test/phoneScreen.ts');
    const restore = phoneScreen();
    try {
      setup('國文', { courses: sections });
      expect(screen.queryByRole('button', { name: /個班別/ })).toBeNull();
      expect(screen.getAllByRole('article')).toHaveLength(3);
      expect(screen.getAllByRole('button', { name: '加入課表：國文－古典詩選讀' })).toHaveLength(3);
      expect(screen.getByTestId('result-count')).toHaveTextContent(/^3 門$/);
    } finally { restore(); }
  });

  test('adding the representative keeps that section visible, its details open and the action focused', async () => {
    const user = userEvent.setup();
    const props = { courses: sections, query: '國文', scheduledKeys: new Set<string>(), candidateKeys: new Set<string>(), onAdd: vi.fn(), onRemove: vi.fn(), onCandidate: vi.fn() };
    const view = render(<SearchPanel {...props} />);
    await user.click(screen.getByRole('button', { name: /國文－古典詩選讀.*看詳細資料/ }));
    const add = screen.getByRole('button', { name: '加入課表：國文－古典詩選讀' });
    add.focus();
    await user.keyboard('{Enter}');
    view.rerender(<SearchPanel {...props} scheduledKeys={new Set([toScheduleCourse(sections[0]!).key])} />);
    expect(screen.getByRole('article')).toHaveTextContent('甲老師');
    expect(screen.getByRole('region', { name: '國文－古典詩選讀 詳細資料' })).toBeVisible();
    expect(screen.getByRole('button', { name: '移出課表：國文－古典詩選讀' })).toHaveFocus();
  });

  test('adding a clashing section keeps focus and details when it moves to the fit group', async () => {
    const user = userEvent.setup();
    const props = { courses: sections, query: '國文', scheduledKeys: new Set<string>(), candidateKeys: new Set<string>(), onAdd: vi.fn(), onRemove: vi.fn(), onCandidate: vi.fn(), clashesOf: () => ['已排課'] };
    const view = render(<SearchPanel {...props} />);
    await user.click(screen.getByRole('button', { name: /國文－古典詩選讀.*看詳細資料/ }));
    screen.getByRole('button', { name: '加入課表：國文－古典詩選讀' }).focus();
    await user.keyboard('{Enter}');
    view.rerender(<SearchPanel {...props} scheduledKeys={new Set([toScheduleCourse(sections[0]!).key])} clashesOf={(course) => course === sections[0] ? [] : ['已排課']} />);
    expect(screen.getByRole('button', { name: '移出課表：國文－古典詩選讀' })).toHaveFocus();
    expect(screen.getByRole('region', { name: '國文－古典詩選讀 詳細資料' })).toBeVisible();
  });

  test('the details expose the complete course number and time even when the compact summary truncates', async () => {
    setup('國文', { courses: sections });
    await userEvent.setup().click(screen.getByRole('button', { name: /國文－古典詩選讀.*看詳細資料/ }));
    const details = screen.getByRole('region', { name: '國文－古典詩選讀 詳細資料' });
    expect(details).toHaveTextContent('課號900401001');
    expect(details).toHaveTextContent('時間週一 34（10:10–12:00）');
  });

  test('clashing courses are grouped on their own, after the ones that fit', async () => {
    const user = userEvent.setup();
    setup('國文', { courses: sections, clashesOf: (course) => (course.code === '900401011' ? ['會計學'] : []) });
    expect(screen.getByRole('button', { name: '還有 1 個班別' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '另有 1 門會衝堂（展開）' }));
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getAllByRole('article')[1]).toHaveAttribute('data-clash', 'true');
    expect(screen.getByText('3 門（1 種課名）')).toBeInTheDocument();
  });

  // 2026-12-15 組員回饋 #2：手機版搜課自適應——七天按鈕不爆框、快捷條件單排橫滑不把課程壓下去。
  test('on a phone weekday rows shrink to fit 375px and 快捷條件 stays a single scrollable row', async () => {
    const { phoneScreen } = await import('../test/phoneScreen.ts');
    const restore = phoneScreen();
    try {
      const user = userEvent.setup();
      const geCourses = [
        ...sections,
        { ...sections[0]!, code: '900499001', title: '通識示範課', official: { ...sections[0]!.official, generalEducation: '人文通識' } },
      ];
      setup('', {
        courses: geCourses,
        onOpenCourse: vi.fn(),
        preferences: { freeDays: [], noEarly: false },
        onPreferences: vi.fn(),
      });
      const shortcuts = screen.getByRole('group', { name: '快捷條件' });
      expect(shortcuts).toHaveClass('flex-nowrap', 'overflow-x-auto');

      await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
      const only = screen.getByRole('group', { name: '星期' });
      const keepFree = screen.getByRole('group', { name: '偏好' });
      for (const buttons of [
        within(only).getAllByRole('button', { name: /^週[一二三四五六日]$/ }),
        within(keepFree).getAllByRole('button', { name: /^週[一二三四五六日]空下來$/ }),
      ]) {
        const row = buttons[0]!.parentElement!;
        expect(row).toHaveClass('w-full', 'flex-nowrap');
        for (const btn of buttons) {
          expect(btn).toHaveClass('min-w-0', 'flex-1', 'px-0');
        }
      }
    } finally { restore(); }
  });
});

// 下學期約四成的課還沒上傳課綱：「還沒上傳」和「課綱沒寫到考試」不能混在一起。
describe('filtering by what the syllabus says about exams', () => {
  const NO_SYLLABUS = 'https://newdoc.nccu.edu.tw/teaschm/emptyforqry.htm';
  const list = [
    make('920001001', { subNam: '合成甲', subTime: '一56' }),
    make('920002001', { subNam: '合成乙', subTime: '二56' }),
    make('920003001', { subNam: '合成丙', subTime: '三56' }),
    make('920004001', { subNam: '合成丁', subTime: '四56', teaSchmUrl: NO_SYLLABUS }),
  ];
  const insight = (code: string, hasExam: SyllabusInsights['hasExam']): [string, SyllabusInsights] => [code, {
    code, hash: 'h', hasExam, reportHeavy: false, groupWork: 'none', attendanceTracked: false, gradingItems: [], gradingTotalOk: true,
    chips: hasExam === 'none' ? [{ label: '課綱沒寫到考試', kind: 'good' }] : [], summaryText: '',
  }];
  const insightsMap = new Map([insight('920001001', 'none'), insight('920002001', 'yes'), insight('920003001', 'unknown')]);
  const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);

  test('the filter says 課綱沒寫到考試, and the results say how many courses could not be judged', async () => {
    setup('合成', { courses: list, insightsMap });
    expect(titles()).toHaveLength(4);
    await userEvent.setup().click(within(screen.getByRole('group', { name: '快捷條件' })).getByRole('button', { name: '課綱沒寫到考試' }));
    expect(titles()).toEqual(['合成甲']);
    expect(screen.getByText('還有 1 門還沒上傳課綱、1 門沒寫清楚，沒列進來。')).toBeInTheDocument();
  });

  test('typing 不用考試 behaves like the filter, and the note is still there when nothing is left', () => {
    setup('合成丁 不用考試', { courses: list, insightsMap });
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.getByText('還有 1 門還沒上傳課綱，沒列進來。')).toBeInTheDocument();
  });

  test('without an exam filter there is no note', () => {
    setup('合成', { courses: list, insightsMap });
    expect(screen.queryByText(/沒列進來/)).toBeNull();
  });

  test('each course says whether the syllabus is missing or just unclear', () => {
    setup('合成', { courses: list, insightsMap });
    const [clear, exam, unclear, missing] = screen.getAllByRole('article');
    expect(clear).toHaveTextContent('課綱沒寫到考試');
    expect(exam).not.toHaveTextContent(/還沒上傳課綱|考試沒寫清楚/);
    expect(unclear).toHaveTextContent('考試沒寫清楚');
    expect(missing).toHaveTextContent('還沒上傳課綱');
    expect(missing).not.toHaveTextContent('考試沒寫清楚');
  });

  test('there is no 不分組 filter any more', async () => {
    setup('合成', { courses: list, insightsMap });
    expect(screen.queryByRole('button', { name: '不分組' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: '多條件搜尋' }));
    expect(screen.queryByRole('button', { name: '不分組' })).toBeNull();
    expect(within(screen.getByRole('group', { name: '其他條件' })).getByRole('button', { name: '課綱沒寫到考試' })).toBeInTheDocument();
  });
});

test('晚上 leaves out afternoon classes that only run into the evening', async () => {
  const list = [make('930001001', { subNam: '合成傍晚', subTime: '二78E' }), make('930002001', { subNam: '合成夜間', subTime: '二EFG' })];
  setup('合成', { courses: list });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
  await user.click(screen.getByRole('button', { name: '晚上' }));
  expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['合成夜間']);
  await user.click(screen.getByRole('button', { name: '下午' }));
  expect(screen.getAllByRole('article')).toHaveLength(2);
});

test('清除條件 keeps the typed words, and is only offered when there is a condition to clear', async () => {
  const user = userEvent.setup();
  const onQuery = vi.fn();
  setup('統計學', { onQuery, onAskAi: vi.fn() });
  await user.click(screen.getByRole('button', { name: '多條件搜尋' }));
  await user.click(screen.getByRole('button', { name: '週五' }));
  expect(screen.queryAllByRole('article')).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: '清除條件' }));
  expect(onQuery).not.toHaveBeenCalled();
  expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['統計學']);
  cleanup();
  setup('查無此課', { onQuery, onAskAi: vi.fn() });
  expect(screen.queryByRole('button', { name: '清除條件' })).toBeNull();
  expect(screen.getByRole('button', { name: '讓小山幫我找' })).toBeInTheDocument();
});

test('資管所 shows graduate courses first even when the page defaults to undergraduate courses', async () => {
  const list = [
    make('940001001', { subNam: '合成大學部', subGde: '資管三甲', gdeType: '學士班' }),
    make('940002001', { subNam: '合成碩士班', subGde: '資管碩一', gdeType: '碩士班' }),
  ];
  const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);
  setup('資管所', { courses: list, defaultDegree: 'undergrad' });
  expect(titles()).toEqual(['合成碩士班', '合成大學部']);
  cleanup();
  setup('資訊管理學系', { courses: list, defaultDegree: 'undergrad' });
  expect(titles()).toEqual(['合成大學部']);
});
