import { parseEnrollmentRules, parseSeasonCalendar, toScheduleCourse, type Course, type ScheduleEntry } from '@campusward/engine';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import calendarFixture from '../../../../data/calendar/1152.json' with { type: 'json' };
import rulesJson from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { NowPanel } from './NowPanel.tsx';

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
