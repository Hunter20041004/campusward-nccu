import { parseEnrollmentRules, toScheduleCourse, type Course, type ScheduleEntry } from '@campusward/engine';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import rulesJson from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { CourseCardPanel } from './CourseCardPanel.tsx';
import { OrderPanel } from './OrderPanel.tsx';
import { SlotPanel } from './SlotPanel.tsx';

const RULES = parseEnrollmentRules(rulesJson);

function makeCourse(overrides: Partial<Course> & { code: string; title: string }): Course {
  return {
    term: '1151',
    teacher: '林老師',
    credits: 3,
    scheduleText: '四78',
    classroom: '綜合270101',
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
    links: {
      syllabus: 'https://newdoc.nccu.edu.tw/teaschm/test.html',
      remaining: 'https://selectcourse.nccu.edu.tw/remain/test',
    },
    syllabus: { status: 'available', url: '', checkedAt: null },
    delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
    events: [],
    ...overrides,
  };
}

function entryOf(course: Course): ScheduleEntry {
  const sc = toScheduleCourse(course);
  return { course: sc, item: { key: sc.key, locked: false, status: 'planned', attendance: 'sync' } };
}

test('OrderPanel moves items with 44px up/down buttons and triggers relayer', async () => {
  const user = userEvent.setup();
  const onMove = vi.fn();
  const onRelayer = vi.fn();
  const c1 = makeCourse({ code: '090121001', title: '風土、生活與產業' });
  const c2 = makeCourse({ code: '090106001', title: '健康與生活' });

  render(
    <OrderPanel
      entries={[entryOf(c1), entryOf(c2)]}
      profile={{}}
      rules={RULES}
      termLabel="測試學期"
      onBack={vi.fn()}
      onMove={onMove}
      onRelayer={onRelayer}
      onOpenCourse={vi.fn()}
    />,
  );

  expect(screen.getByRole('button', { name: '風土、生活與產業往前' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: '健康與生活往前' }));
  expect(onMove).toHaveBeenCalledWith(toScheduleCourse(c2).key, 0);

  await user.click(screen.getByRole('button', { name: '依預設排法重排' }));
  expect(onRelayer).toHaveBeenCalledTimes(1);
});

test('SlotPanel promotes backups, removes courses, and lists real same-slot candidates', async () => {
  const user = userEvent.setup();
  const onPromote = vi.fn();
  const onAddBackup = vi.fn();
  const c1 = makeCourse({ code: '090121001', title: '風土、生活與產業' });
  const c2 = makeCourse({ code: '090106001', title: '健康與生活' });
  const c3 = makeCourse({ code: '090101001', title: '西洋建築史' });

  render(
    <SlotPanel
      selectedKey={toScheduleCourse(c1).key}
      entries={[entryOf(c1), entryOf(c2)]}
      courses={[c1, c2, c3]}
      profile={{}}
      rules={RULES}
      termLabel="測試學期"
      insightsMap={new Map()}
      onBack={vi.fn()}
      onPromote={onPromote}
      onRemove={vi.fn()}
      onAddBackup={onAddBackup}
      onOpenCourse={vi.fn()}
      onAskAi={vi.fn()}
      onSearchMore={vi.fn()}
    />,
  );

  await user.click(screen.getByRole('button', { name: '設為第一' }));
  expect(onPromote).toHaveBeenCalledWith(toScheduleCourse(c2).key);

  expect(screen.getByRole('list', { name: '同時段可當備案的課' })).toHaveTextContent('西洋建築史');
  await user.click(screen.getByRole('button', { name: '當備案' }));
  expect(onAddBackup).toHaveBeenCalledWith(c3);
});

test('CourseCardPanel shows sibling diff table, grading quotes, and safe external links', () => {
  const c1 = makeCourse({
    code: '306049001',
    title: '程式設計一',
    teacher: '林老師',
    meetings: [{ day: 1, start: 850, end: 960, label: '一56' }],
    official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修', language: '中文' },
  });
  const c2 = makeCourse({
    code: '306049011',
    title: '程式設計一',
    teacher: '林老師',
    meetings: [{ day: 2, start: 550, end: 660, label: '二23' }],
    official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修', language: '英文' },
  });

  render(
    <CourseCardPanel
      course={c1}
      allCourses={[c1, c2]}
      entries={[]}
      candidateKeys={new Set()}
      profile={{}}
      rules={RULES}
      termLabel="測試學期"
      syllabusInsights={{
        code: '306049001',
        hash: 'abc',
        hasExam: 'none',
        reportHeavy: true,
        groupWork: 'none',
        attendanceTracked: false,
        gradingItems: [{ label: '期中期末報告', weight: '100%', quote: '期中報告 50%、期末報告 50%' }],
        gradingTotalOk: true,
        chips: [{ label: '沒有考試', kind: 'good' }],
        summaryText: '課綱以兩份書面報告為主，沒有考試。',
      }}
      onBack={vi.fn()}
      onAdd={vi.fn()}
      onRemove={vi.fn()}
      onToggleCandidate={vi.fn()}
      onAskAi={vi.fn()}
    />,
  );

  expect(screen.getByRole('heading', { name: '程式設計一' })).toBeInTheDocument();
  expect(screen.getByText('沒有考試')).toBeInTheDocument();
  expect(screen.getByText('「期中報告 50%、期末報告 50%」')).toBeInTheDocument();
  // Sibling diff table shows differing fields (時間, 授課語言) and omits identical fields (老師, 教室)
  const table = screen.getByRole('table');
  expect(table).toHaveTextContent('授課語言');
  expect(table).toHaveTextContent('中文');
  expect(table).toHaveTextContent('英文');
  expect(table).not.toHaveTextContent('老師');

  expect(screen.getByRole('link', { name: '課綱' })).toHaveAttribute('href', 'https://newdoc.nccu.edu.tw/teaschm/test.html');
  expect(screen.getByRole('link', { name: '剩餘名額' })).toHaveAttribute('href', 'https://selectcourse.nccu.edu.tw/remain/test');
  expect(screen.getByRole('link', { name: 'Dcard 心得' })).toHaveAttribute('href', expect.stringContaining('dcard.tw/search'));
});

test('SlotPanel renders back button fallback instead of blank panel when selected slot is removed', async () => {
  const user = userEvent.setup();
  const onBack = vi.fn();
  render(
    <SlotPanel
      selectedKey="1151:missing"
      entries={[]}
      courses={[]}
      profile={{}}
      rules={RULES}
      termLabel="測試學期"
      insightsMap={new Map()}
      onBack={onBack}
      onPromote={vi.fn()}
      onRemove={vi.fn()}
      onAddBackup={vi.fn()}
      onOpenCourse={vi.fn()}
      onAskAi={vi.fn()}
      onSearchMore={vi.fn()}
    />,
  );
  expect(screen.getByText(/這個時段目前已經沒有待登記的課/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '現在該做' }));
  expect(onBack).toHaveBeenCalled();
});

test('OrderPanel lists rollover courses as "check first", not as "no need to register", and links to a live school page', () => {
  const rollover = makeCourse({
    code: '306100001',
    title: '會計學（二）',
    meetings: [{ day: 2, start: 550, end: 660, label: '二23' }],
    official: { ...makeCourse({ code: 'x', title: 'x' }).official, generalEducation: '', requirementKind: '必修', enrollmentType: '上下轉檔', targetGroup: '資管一乙' },
  });
  render(
    <OrderPanel
      entries={[entryOf(rollover)]}
      profile={{ className: '資管一乙', level: 'undergrad', year: 1 }}
      rules={RULES}
      termLabel="測試學期"
      onBack={vi.fn()}
      onMove={vi.fn()}
      onRelayer={vi.fn()}
      onOpenCourse={vi.fn()}
    />,
  );
  expect(screen.getByText('登記那天先看選課清單，沒有才登記：').parentElement).toHaveTextContent('會計學（二）');
  expect(screen.queryByText(/不用登記（固定保留）/)).toBeNull();
  // 舊網址 /zh/course/course-selection 是 404。
  expect(decodeURI(screen.getByRole('link', { name: '看學校的分發規則' }).getAttribute('href')!)).toBe('https://aca.nccu.edu.tw/zh/服務項目/選課/本校選課-整合');
});
