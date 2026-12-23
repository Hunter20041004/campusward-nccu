import { cleanup, render, screen, within } from '@testing-library/react';
import {
  autoEnrollInfo, parseClassName, parseEnrollmentRules, parseSeasonCalendar, pickSeasonCalendar, rolloverHint, rowToCourse, selfRegistrationBlock, toScheduleCourse, type Course, type SyllabusInsights,
} from '@campusward/engine';
import { describe, expect, test, vi } from 'vitest';
import calendarJson from '../../../../data/calendar/1152.json';
import enrollmentRules from '../../../../data/rules/enrollment-11407.json';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { addSignDates, addSignRules, CourseCardPanel } from './CourseCardPanel.tsx';

const RULES = parseEnrollmentRules(enrollmentRules);
const make = (overrides: Record<string, unknown> = {}): Course =>
  rowToCourse(officialRow({ subNum: '900501001', subNam: '合成課', subGde: '會計一甲', ...overrides }), { year: 115, semester: 2 }).course!;

function show(course: Course, props: Partial<Parameters<typeof CourseCardPanel>[0]> = {}) {
  render(
    <CourseCardPanel
      course={course}
      allCourses={[course]}
      entries={[]}
      candidateKeys={new Set()}
      profile={{}}
      rules={RULES}
      termLabel="測試學期"
      onBack={vi.fn()}
      onAdd={vi.fn()}
      onRemove={vi.fn()}
      onToggleCandidate={vi.fn()}
      onAskAi={vi.fn()}
      {...props}
    />,
  );
}

describe('rollover courses', () => {
  const enrolledBy = (enrollmentType: string, targetGroup: string): Course => {
    const course = make();
    return { ...course, official: { ...course.official, enrollmentType, targetGroup } };
  };

  test('anyone else sees that it still has to be registered', () => {
    const course = enrolledBy('上下轉檔', '會計一甲');
    show(course);
    const hint = rolloverHint(toScheduleCourse(course))!;
    expect(screen.getByText(`${hint}。`)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('不用登記');
  });

  test('the student\'s own class is told to check the list first, never that it needs no registration', () => {
    const course = enrolledBy('上下轉檔', '會計一甲');
    show(course, { profile: { className: '會計一甲' } });
    const info = autoEnrollInfo(toScheduleCourse(course), parseClassName('會計一甲'))!;
    expect(info.conditional).toBe(true);
    expect(screen.getByText(`${info.reason}。先去選課清單看有沒有。`)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('不用登記');
  });

  test('a course the department enrols the class into says 不用登記 only once', () => {
    const course = enrolledBy('必修灌檔', '會計一甲');
    show(course, { profile: { className: '會計一甲' } });
    expect(document.body.textContent!.match(/不用登記/g)).toHaveLength(1);
    expect(screen.queryByText('沒選上，想加簽？')).toBeNull();
  });
});

test('a course that students cannot register for warns with the reason', () => {
  const note = '本課程不開放選課，僅接受人工加簽。';
  expect(selfRegistrationBlock(note)).not.toBeNull();
  show(make({ note: `＠備註:${note}` }));
  expect(screen.getByRole('alert')).toHaveTextContent(selfRegistrationBlock(note)!);
  expect(document.body).not.toHaveTextContent(/[一二]階登記/);
});

describe('add-sign help', () => {
  test('is online: the list on the school system, reviewed there, some need a second confirm', () => {
    show(make());
    const help = screen.getByText('沒選上，想加簽？').closest('details')!;
    expect(help.open).toBe(false);
    expect(help).toHaveTextContent('到學校選課系統的「加簽清單」登記，老師在系統上審，不收紙本。');
    expect(help).toHaveTextContent('要你確認的課就按「確認」，沒按就加不到。');
    expect(help).not.toHaveTextContent(/\d+\/\d+/);
    expect(document.body).not.toHaveTextContent(/簽名|列印|加簽單/);
  });

  test('dates come from the season calendar', () => {
    const calendar = parseSeasonCalendar(calendarJson);
    const { register, confirm } = addSignDates(calendar);
    expect(register).toMatch(/^2\/18.*2\/21$/);
    expect(confirm).toMatch(/^2\/27.*2\/28$/);
    show(make(), { calendar });
    const help = screen.getByText('沒選上，想加簽？').closest('details')!;
    expect(help).toHaveTextContent(`${register}：到學校選課系統的「加簽清單」登記`);
    expect(help).toHaveTextContent(`${confirm}：回系統看結果`);
    expect(addSignDates(null)).toEqual({ register: null, confirm: null });
  });

  test('after the registration days it says so instead of sending students to the list', () => {
    const on = (today: string) => pickSeasonCalendar([parseSeasonCalendar(calendarJson)], '1152', today)!.calendar;
    const help = (today: string) => {
      show(make(), { calendar: on(today) });
      const text = screen.getByText('沒選上，想加簽？').closest('details')!.textContent!;
      cleanup();
      return text;
    };
    expect(help('2027-02-21')).toContain('2/18 09:00–2/21：到學校選課系統的「加簽清單」登記');
    expect(help('2027-02-24')).toContain('加簽登記已經截止');
    expect(help('2027-02-24')).toContain('2/27 09:00–2/28：回系統看結果');
    expect(help('2027-02-27')).toContain('2/27 09:00–2/28：回系統看結果');
    expect(help('2027-03-05')).not.toMatch(/加簽清單|3\/3/);
  });

  test('the teacher\'s own rules are quoted as written and shown right away', () => {
    show(make({ note: '＠備註:欲加簽者，第一次上課務必到課。人數上限40人。' }));
    const help = screen.getByText('沒選上，想加簽？').closest('details')!;
    expect(help.open).toBe(true);
    expect(within(help).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['欲加簽者，第一次上課務必到課']);
  });

  test('a course that takes no add-signs says so instead of teaching how', () => {
    show(make({ note: '＠備註:教師為合成人物。不加簽。' }));
    const help = screen.getByText('這門課不收加簽').closest('details')!;
    expect(help).not.toHaveTextContent('加簽清單');
    expect(within(help).getByRole('listitem')).toHaveTextContent('不加簽');
  });

  test('only a note about the whole course counts as closed', () => {
    expect(addSignRules('不開放遞補，也不開放加簽').closed).toBe(true);
    expect(addSignRules('本課程不開放人工加簽，請依選課系統選課').closed).toBe(true);
    expect(addSignRules('不開放遞補，開放加簽').closed).toBe(false);
    expect(addSignRules('人數上限40人，達上限後不加簽').closed).toBe(false);
    expect(addSignRules('1.選課一律透過系統。2.欲加簽者請到課').sentences).toEqual(['欲加簽者請到課']);
  });
});

describe('syllabus', () => {
  const insights = (extra: Partial<SyllabusInsights>): SyllabusInsights => ({
    code: '900501001', hash: 'h', hasExam: 'yes', reportHeavy: false, groupWork: 'unknown', attendanceTracked: false,
    gradingItems: [{ label: '考試', weight: '60%', quote: '期末考 60%' }], gradingTotalOk: true, chips: [], summaryText: '', ...extra,
  });

  test('a course without a syllabus says so and gives no link to the blank page', () => {
    show(make({ teaSchmUrl: 'https://newdoc.nccu.edu.tw/teaschm/emptyforqry.htm' }));
    expect(screen.getByText('還沒上傳課綱')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '課綱' })).toBeNull();
  });

  test('percentages are shown only when they add up', () => {
    show(make(), { syllabusInsights: insights({}) });
    expect(screen.getByRole('region', { name: '評分拆解' })).toHaveTextContent('60%');
  });

  test('when they do not add up, the card sends the student to the syllabus instead of showing numbers', () => {
    show(make(), { syllabusInsights: insights({ gradingTotalOk: false }) });
    expect(document.body).not.toHaveTextContent('60%');
    expect(screen.getByText('課綱的配分加起來不是 100%，請直接看課綱。')).toBeInTheDocument();
  });

  test('says when the syllabus is unclear about exams', () => {
    show(make(), { syllabusInsights: insights({ hasExam: 'unknown' }) });
    expect(screen.getByText('考試沒寫清楚')).toBeInTheDocument();
  });
});
