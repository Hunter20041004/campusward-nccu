import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addCourse, rowToCourse, toScheduleCourse, type Course, type IdentityProfile, type ScheduleEntry } from '@campusward/engine';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { ClassBar } from './ClassBar.tsx';

const make = (code: string, overrides: Record<string, unknown> = {}): Course =>
  rowToCourse(officialRow({ subNum: code, ...overrides }), { year: 115, semester: 1 }).course!;

// 形狀照 115-1 快照（課名、開課班級、節次），老師是虛構的。
const courses = [
  make('703007001', { subNam: '離散數學', subGde: '資訊二', subTime: '二234' }),
  make('703008001', { subNam: '資料結構', subGde: '資訊二', subTime: '四234' }),
  make('703017001', { subNam: '機率論', subGde: '資訊二', subTime: '三D56' }),
  make('703056001', { subNam: '程式能力檢定', subGde: '資訊二', subTime: '未定或彈性' }),
  make('703813001', { subNam: '人工智慧導論', subGde: '資訊二', subKind: '選修', subTime: '一D56' }),
  make('306047001', { subNam: '資訊管理', subGde: '資管二甲資管二乙', subTime: '二234' }),
  make('306047011', { subNam: '資訊管理', subGde: '資管二甲資管二乙', subTime: '三234' }),
  make('000356001', { subNam: '個體經濟學', subGde: '經濟系', subTime: '一234' }),
  make('000358001', { subNam: '經濟數學（一）', subGde: '經濟二', subTime: '五234' }),
];
const keyOf = (code: string) => `1151:${code}`;
const entry = (course: Course): ScheduleEntry => {
  const scheduled = toScheduleCourse(course);
  return { course: scheduled, item: addCourse([], scheduled)[0]! };
};

function setup(profile: IdentityProfile = {}, extra: Partial<Parameters<typeof ClassBar>[0]> = {}) {
  const props = {
    courses,
    profile,
    onProfile: vi.fn(),
    entries: [] as ScheduleEntry[],
    preferences: { freeDays: [] as number[] },
    onAddCourses: vi.fn(),
    onSearch: vi.fn(),
    ...extra,
  };
  render(<ClassBar {...props} />);
  return props;
}

describe('ClassBar', () => {
  test('typing a class sets the class, level and year in one go', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    expect(props.onProfile).toHaveBeenLastCalledWith({ className: '資訊二', level: 'undergrad', year: 2 });
  });

  test('lists this term\'s required courses of the class from the official 開課班級, and adds them all in one change', async () => {
    const user = userEvent.setup();
    const props = setup({ className: '資訊二', level: 'undergrad', year: 2 });
    const region = screen.getByRole('region', { name: '資訊二，我們找到的必修' });
    expect(region).toHaveTextContent('我們找到的必修 4 門');
    expect(region).toHaveTextContent('再對一次系上的必修科目表');
    expect(region).not.toHaveTextContent('人工智慧導論');
    await user.click(within(region).getByRole('button', { name: '全部排入' }));
    expect(props.onAddCourses).toHaveBeenCalledWith(
      [keyOf('703007001'), keyOf('703008001'), keyOf('703017001'), keyOf('703056001')],
      '已排入資訊二必修 4 門',
    );
  });

  test('chooses a section that does not clash with what is already on the timetable', async () => {
    const user = userEvent.setup();
    const busy = make('900001001', { subNam: '已排的課', subTime: '二234' });
    const props = setup({ className: '資管二' }, { entries: [entry(busy)] });
    const region = screen.getByRole('region', { name: '資管二，我們找到的必修' });
    expect(region).toHaveTextContent('週三 234');
    await user.click(within(region).getByRole('button', { name: '全部排入' }));
    expect(props.onAddCourses).toHaveBeenCalledWith([keyOf('306047011')], '已排入資管二必修 1 門');
  });

  test('unticked courses are left out', async () => {
    const user = userEvent.setup();
    const props = setup({ className: '資訊二' });
    const region = screen.getByRole('region', { name: '資訊二，我們找到的必修' });
    await user.click(within(region).getByRole('checkbox', { name: /機率論/ }));
    await user.click(within(region).getByRole('button', { name: '排入勾選的 3 門' }));
    expect(vi.mocked(props.onAddCourses).mock.calls[0]![0]).not.toContain(keyOf('703017001'));
  });

  test('courses already on the timetable are marked and not added again; all done collapses to one line', () => {
    setup({ className: '資訊二' }, { entries: ['703007001', '703008001', '703017001', '703056001'].map((code) => entry(courses.find((course) => course.code === code)!)) });
    const region = screen.getByRole('region', { name: '資訊二，我們找到的必修' });
    expect(region).toHaveTextContent('4 門都在課表上');
    expect(within(region).queryByRole('button', { name: '全部排入' })).toBeNull();
  });

  test('a required course whose every section clashes is reported with what blocks it, and can be searched', async () => {
    const user = userEvent.setup();
    const busy = make('900001001', { subNam: '社團課', subTime: '三D56' });
    const props = setup({ className: '資訊二' }, { entries: [entry(busy)] });
    const region = screen.getByRole('region', { name: '資訊二，我們找到的必修' });
    expect(region).toHaveTextContent('機率論：每一班都和「社團課」衝堂');
    await user.click(within(region).getByRole('button', { name: '搜尋機率論' }));
    expect(props.onSearch).toHaveBeenCalledWith('機率論');
  });

  test('department-wide required courses are only listed as "maybe", one click each', async () => {
    const user = userEvent.setup();
    const props = setup({ className: '經濟二' });
    const region = screen.getByRole('region', { name: '經濟二，我們找到的必修' });
    expect(region).toHaveTextContent('我們找到的必修 1 門');
    // 2026-11-18 起不用先點開：收起來時學生會以為必修只有上面那一門。
    await user.click(within(region).getByRole('button', { name: /加入個體經濟學/ }));
    expect(props.onAddCourses).toHaveBeenCalledWith([keyOf('000356001')], '已加入「個體經濟學」');
    await user.click(within(region).getByRole('button', { name: '全部排入' }));
    expect(props.onAddCourses).toHaveBeenLastCalledWith([keyOf('000358001')], '已排入經濟二必修 1 門');
  });

  // 2026-11-18 審查：253 個系級裡 42 個顯示「沒有找到必修」，但收起來的清單裡有課（會計一 5 門）；統計一只列 1 門，統計學（一）在收起來的那一份。
  describe('department courses with no year on them', () => {
    test('are shown without a click, and the heading says the count above is not the whole list', () => {
      setup({ className: '經濟二' });
      const region = screen.getByRole('region', { name: '經濟二，我們找到的必修' });
      expect(region).toHaveTextContent('我們找到的必修 1 門，另有 1 門系上必修沒標年級');
      expect(within(region).getByRole('group', { name: '沒標年級的系上必修' })).toHaveTextContent('個體經濟學');
      expect(within(region).getByRole('button', { name: /加入個體經濟學/ })).toBeVisible();
    });

    test('a class with none named for it is told to check the department list, not that nothing was found', () => {
      setup({ className: '經濟一' });
      const region = screen.getByRole('region', { name: '經濟一，我們找到的必修' });
      expect(region).not.toHaveTextContent('沒有找到');
      expect(region).toHaveTextContent('學校沒標明哪些是經濟一的必修');
      expect(within(region).getByRole('button', { name: /加入個體經濟學/ })).toBeVisible();
    });

    test('they are still never added by 全部排入', async () => {
      const user = userEvent.setup();
      const props = setup({ className: '經濟二' });
      await user.click(within(screen.getByRole('region', { name: '經濟二，我們找到的必修' })).getByRole('button', { name: '全部排入' }));
      expect(props.onAddCourses).toHaveBeenLastCalledWith([keyOf('000358001')], '已排入經濟二必修 1 門');
    });

    test('says what the source is in plain words and sends them to the department list', () => {
      setup({ className: '資訊二' });
      const region = screen.getByRole('region', { name: '資訊二，我們找到的必修' });
      expect(region).toHaveTextContent('再對一次系上的必修科目表');
      expect(region).not.toHaveTextContent('依官方開課班級');
      expect(region).not.toHaveTextContent('沒標年級');
    });
  });

  test('a common nickname is accepted and stored as the official short form', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資科二');
    expect(props.onProfile).toHaveBeenLastCalledWith({ className: '資訊二', level: 'undergrad', year: 2 });
  });

  // 2026-11-18：外系開、班級寫在官方備註裡的課（例：會計系開的初級會計學，備註「財政一甲、企管一乙」）。
  describe('courses another department opens for the class', () => {
    const outside = [
      ...courses,
      make('000314021', { subNam: '初級會計學（一）', subGde: '會計系', subTime: '二234', note: '＠備註:財政一甲、企管一乙，實習課:一C' }),
      make('205001001', { subNam: '財政學', subGde: '財政一甲財政一乙', subTime: '一234' }),
      make('000359011', { subNam: '統計學（一）', subGde: '統計系', subTime: '四234', note: '＠備註:財政系一年級學生灌檔' }),
    ];

    test('are listed in their own group with one-click add, and counted in the heading', async () => {
      const user = userEvent.setup();
      const props = setup({ className: '財政一甲' }, { courses: outside });
      const region = screen.getByRole('region', { name: '財政一甲，我們找到的必修' });
      expect(region).toHaveTextContent('我們找到的必修 2 門，另有 1 門別系開給你們班的課');
      const group = within(region).getByRole('group', { name: '別系開給你們班的課' });
      expect(group).toHaveTextContent('初級會計學（一）');
      await user.click(within(group).getByRole('button', { name: /加入初級會計學（一）/ }));
      expect(props.onAddCourses).toHaveBeenCalledWith([keyOf('000314021')], '已加入「初級會計學（一）」');
    });

    test('a section the note says is enrolled for the class is part of the required list', () => {
      setup({ className: '財政一甲' }, { courses: outside });
      const region = screen.getByRole('region', { name: '財政一甲，我們找到的必修' });
      expect(within(region).getByRole('checkbox', { name: /統計學（一）/ })).toBeChecked();
      expect(within(region).getByRole('checkbox', { name: /財政學/ })).toBeChecked();
    });

    test('another class of the same year does not get them', () => {
      setup({ className: '財政一乙' }, { courses: outside });
      const region = screen.getByRole('region', { name: '財政一乙，我們找到的必修' });
      expect(region).not.toHaveTextContent('初級會計學');
      expect(within(region).queryByRole('group', { name: '別系開給你們班的課' })).toBeNull();
    });
  });

  test('the year buttons set the year, and change the class year when a class is set', async () => {
    const user = userEvent.setup();
    const props = setup({ className: '資訊二', level: 'undergrad', year: 2 });
    const years = screen.getByRole('radiogroup', { name: '年級' });
    expect(within(years).getByRole('radio', { name: '大二' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(years).getByRole('radio', { name: '大三' }));
    expect(props.onProfile).toHaveBeenLastCalledWith({ className: '資訊三', level: 'undergrad', year: 3 });
    await user.click(within(years).getByRole('radio', { name: '研究所' }));
    expect(props.onProfile).toHaveBeenLastCalledWith({ level: 'graduate' });
  });

  test('the year choice is one tab stop and the arrow keys move along it', async () => {
    const user = userEvent.setup();
    const props = setup({ level: 'undergrad', year: 2 });
    const years = screen.getByRole('radiogroup', { name: '年級' });
    expect(within(years).getAllByRole('radio').filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
    within(years).getByRole('radio', { name: '大二' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(props.onProfile).toHaveBeenLastCalledWith({ level: 'undergrad', year: 3 });
    expect(within(years).getByRole('radio', { name: '大三' })).toHaveFocus();
  });

  test('an imported 全人系統 record pre-fills the class with one confirm', async () => {
    const user = userEvent.setup();
    const props = setup({}, { suggested: { className: '資管二乙', profile: { level: 'undergrad', year: 2, additionalMajor: 'none' } } });
    expect(screen.getByText(/全人系統資料是「資管二乙」/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '用這個系級' }));
    expect(props.onProfile).toHaveBeenCalledWith({ className: '資管二乙', level: 'undergrad', year: 2, additionalMajor: 'none' });
  });

  test('no suggestion once the class matches the record', () => {
    setup({ className: '資管二乙' }, { suggested: { className: '資管二乙', profile: { level: 'undergrad', year: 2 } } });
    expect(screen.queryByRole('button', { name: '用這個系級' })).toBeNull();
  });

  // 會更新的外層：系級與課表照真實畫面一樣跟著改。
  function Live({ initial, compact = false, applies = true }: { initial: IdentityProfile; compact?: boolean; /** false：像修改被拒絕，課表沒變。 */ applies?: boolean }) {
    const [profile, setProfile] = useState(initial);
    const [entries, setEntries] = useState<ScheduleEntry[]>([]);
    return (
      <ClassBar
        compact={compact}
        courses={courses}
        profile={profile}
        onProfile={setProfile}
        entries={entries}
        preferences={{ freeDays: [] }}
        onAddCourses={(keys) => { if (applies) setEntries((previous) => [...previous, ...keys.map((key) => entry(courses.find((course) => keyOf(course.code) === key)!))]); }}
        onSearch={() => {}}
      />
    );
  }

  test('a class name that is not in the list never leaves the old class\'s required courses showing', async () => {
    const user = userEvent.setup();
    render(<Live initial={{ className: '資訊二', level: 'undergrad', year: 2 }} />);
    const box = screen.getByRole('combobox', { name: '系級' });
    await user.tripleClick(box);
    // 「資科三」從 2026-11-18 起會認成資訊三，改用真的不存在的名字。
    await user.keyboard('星象三');
    expect(box).toHaveValue('星象三');
    // 框裡和下面講的要是同一個系級：認不出來的時候不列資訊二的必修、不能一鍵排入。
    expect(screen.queryByRole('region', { name: '資訊二，我們找到的必修' })).toBeNull();
    expect(screen.queryByRole('button', { name: '全部排入' })).toBeNull();
    expect(screen.getByText(/找不到「星象三」這個系級/)).toBeInTheDocument();
    // 離開輸入框：文字改回已存的系級，並說明。
    await user.tab();
    expect(box).toHaveValue('資訊二');
    expect(screen.getByRole('region', { name: '資訊二，我們找到的必修' })).toBeInTheDocument();
    expect(screen.getByText(/找不到「星象三」這個系級，系級維持「資訊二」/)).toBeInTheDocument();
  });

  test('typing a partial class name (資訊 on the way to 資訊二) shows no error', async () => {
    const user = userEvent.setup();
    render(<Live initial={{}} />);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊');
    expect(screen.queryByText(/找不到/)).toBeNull();
  });

  // 2026-12-22 模擬新手：先按「大一」，填系級的框整個消失，什麼都沒排。
  test('picking only a year asks for the class next and lists that year', async () => {
    const user = userEvent.setup();
    render(<Live initial={{}} />);
    await user.click(screen.getByRole('radio', { name: '大二' }));
    const select = screen.getByRole('combobox', { name: /再選你的班/ });
    const listed = within(select).getAllByRole('option').map((option) => (option as HTMLOptionElement).value).filter(Boolean);
    expect(listed).toEqual(expect.arrayContaining(['資訊二', '資管二甲', '資管二乙', '經濟二']));
    expect(listed).not.toContain('資管二');
    expect(listed.every((value) => value.includes('二'))).toBe(true);
    await user.selectOptions(select, '資管二甲');
    expect(screen.getByRole('region', { name: '資管二甲，我們找到的必修' })).toBeInTheDocument();
  });

  test('typing only the department offers its classes as buttons, and leaving the box keeps them', async () => {
    const user = userEvent.setup();
    render(<Live initial={{}} />);
    const box = screen.getByRole('combobox', { name: '系級' });
    await user.type(box, '資管');
    await user.tab();
    expect(box).toHaveValue('資管');
    await user.click(within(screen.getByRole('group', { name: '選你的班' })).getByRole('button', { name: '資管二甲' }));
    expect(screen.getByRole('region', { name: '資管二甲，我們找到的必修' })).toBeInTheDocument();
  });

  test('a class that is not split this term is not reported as unknown', async () => {
    const user = userEvent.setup();
    render(<Live initial={{}} />);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二甲');
    expect(screen.queryByText(/找不到/)).toBeNull();
    expect(screen.getByRole('region', { name: '資訊二甲，我們找到的必修' })).toHaveTextContent('離散數學');
  });

  test('after 全部排入 the focus moves to the "all on the timetable" line instead of dropping to the page', async () => {
    const user = userEvent.setup();
    render(<Live initial={{ className: '資訊二', level: 'undergrad', year: 2 }} />);
    await user.click(screen.getByRole('button', { name: '全部排入' }));
    expect(document.activeElement).toBe(screen.getByText(/我們找到的必修 4 門都在課表上/).closest('p'));
  });

  // 易用性審查 #5：桌機的系級面板按「全部排入」後還開著，蓋住剛排進去的 1–2 節。排進去就收起來，焦點回到系級鈕。
  test('on a computer the class panel closes once 全部排入 has gone in, and focus returns to the class button', async () => {
    const user = userEvent.setup();
    render(<Live compact initial={{ className: '資訊二', level: 'undergrad', year: 2 }} />);
    const trigger = screen.getByRole('button', { name: '系級設定：資訊二' });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '全部排入' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('combobox', { name: '系級' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test('if 全部排入 did not go in, the class panel stays open', async () => {
    const user = userEvent.setup();
    render(<Live compact applies={false} initial={{ className: '資訊二', level: 'undergrad', year: 2 }} />);
    const trigger = screen.getByRole('button', { name: '系級設定：資訊二' });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '全部排入' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '全部排入' })).toBeInTheDocument();
  });

  // 全部排入沒成功、面板被 Escape 或點外面收起後，之後別的地方改了課表，焦點不能被搶回系級鈕。
  test.each(['Escape', 'outside click'])('a failed 全部排入 closed by %s does not steal focus on a later, unrelated timetable change', async (how) => {
    const user = userEvent.setup();
    const props = {
      compact: true,
      courses,
      profile: { className: '資訊二', level: 'undergrad', year: 2 } as IdentityProfile,
      onProfile: vi.fn(),
      preferences: { freeDays: [] as number[] },
      onAddCourses: vi.fn(),
      onSearch: vi.fn(),
    };
    const { rerender } = render(<><ClassBar {...props} entries={[]} /><button type="button">別的按鈕</button></>);
    const trigger = screen.getByRole('button', { name: '系級設定：資訊二' });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '全部排入' }));
    if (how === 'Escape') await user.keyboard('{Escape}');
    else await user.click(screen.getByRole('button', { name: '別的按鈕' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    const other = screen.getByRole('button', { name: '別的按鈕' });
    other.focus();
    rerender(<><ClassBar {...props} entries={[entry(courses[4]!)]} /><button type="button">別的按鈕</button></>);
    expect(document.activeElement).toBe(other);
  });
});

test('desktop class settings stay behind a compact summary and remain available when opened', async () => {
  setup({ className: '資訊二', level: 'undergrad', year: 2 }, { compact: true });
  expect(screen.queryByRole('combobox', { name: '系級' })).toBeNull();
  const summary = screen.getByRole('button', { name: '系級設定：資訊二' });
  await userEvent.setup().click(summary);
  expect(screen.getByRole('combobox', { name: '系級' })).toHaveValue('資訊二');
  expect(screen.getByRole('region', { name: '資訊二，我們找到的必修' })).toHaveTextContent('我們找到的必修');
  await userEvent.setup().click(summary);
  expect(screen.queryByRole('combobox', { name: '系級' })).toBeNull();
});
