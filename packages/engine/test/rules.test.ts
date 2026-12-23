import { describe, expect, test } from 'vitest';
import enrollment11407 from '../../../data/rules/enrollment-11407.json' with { type: 'json' };
import type { OfficialFields } from '../src/official/course.ts';
import { checkEnrollmentRules, creditLimits, creditMinimumNote, parseEnrollmentRules, registrationStage, type RuleReminder } from '../src/rules.ts';
import type { PlanItem, ScheduleCourse, ScheduleEntry } from '../src/schedule/selection.ts';

// 新增（計畫 1.9）：選課規則只提醒、不阻擋；每則附選課須知出處。
const rules = parseEnrollmentRules(enrollment11407);

const OFFICIAL: OfficialFields = {
  semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup: '合成系', requirementKind: '選修',
  generalEducation: '', language: '中文', enrollmentType: '一般', remoteMode: '', core: false, emi: false,
};

let sequence = 0;
function entry(options: {
  code?: string; title?: string; credits?: number; official?: Partial<OfficialFields>; restrictionText?: string; status?: PlanItem['status'];
} = {}): ScheduleEntry {
  sequence += 1;
  const code = options.code ?? `9${String(sequence).padStart(5, '0')}001`;
  const course: ScheduleCourse = {
    key: `1151:${code}`, code, title: options.title ?? `合成課程${sequence}`, credits: options.credits ?? 3, itemType: 'course',
    meetings: [], events: [], delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' }, eligibility: {},
    source: 'official', official: { ...OFFICIAL, ...options.official }, restrictionText: options.restrictionText ?? '',
  };
  return { course, item: { key: course.key, attendance: 'sync', status: options.status ?? 'planned', locked: false } };
}
const credits = (total: number) => Array.from({ length: total / 3 }, () => entry());
const ids = (reminders: RuleReminder[]) => reminders.map(({ id }) => id);
const undergrad = (year: number, additionalMajor: 'none' | 'minor' | 'double' = 'none') => ({ level: 'undergrad' as const, year, additionalMajor });

describe('credit limits', () => {
  test.each([
    [1, 9, true], [3, 9, true], [3, 12, false], [4, 9, true], [4, 12, false],
  ])('year %i with %i credits → below minimum: %s', (year, total, warns) => {
    const reminders = checkEnrollmentRules(credits(total), undergrad(year), rules);
    expect(ids(reminders).includes('credit-minimum')).toBe(warns);
  });

  test('year four minimum is 10 credits', () => {
    const tenCredits = [entry({ credits: 4 }), entry({ credits: 3 }), entry({ credits: 3 })];
    expect(ids(checkEnrollmentRules(tenCredits, undergrad(4), rules))).not.toContain('credit-minimum');
    expect(ids(checkEnrollmentRules(tenCredits, undergrad(3), rules))).toContain('credit-minimum');
  });

  test.each([
    ['none', 27, true], ['none', 24, false], ['minor', 27, false], ['minor', 30, true], ['double', 30, false], ['double', 33, true],
  ] as const)('%s with %i credits → above maximum: %s', (major, total, warns) => {
    const reminders = checkEnrollmentRules(credits(total), undergrad(2, major), rules);
    expect(ids(reminders).includes('credit-maximum')).toBe(warns);
  });

  test('explains the overload application and cites the source', () => {
    const [reminder] = checkEnrollmentRules(credits(27), undergrad(2), rules).filter(({ id }) => id === 'credit-maximum');
    expect(reminder).toMatchObject({ severity: 'warn' });
    expect(reminder?.message).toContain('25');
    expect(reminder?.message).toContain('超減修習學分數');
    expect(reminder?.source).toBe('選課須知 114.07 版 8-1 二、(一)2；8-2 (四)4');
  });

  test('does not apply undergraduate credit limits to graduate students', () => {
    expect(ids(checkEnrollmentRules(credits(3), { level: 'graduate', year: 1 }, rules))).toEqual([]);
  });

  test('delayed graduates only need one course: year four says so, later years are not held to 10 credits', () => {
    const yearFour = checkEnrollmentRules(credits(3), undergrad(4), rules).find(({ id }) => id === 'credit-minimum');
    expect(yearFour?.message).toMatch(/延畢生至少一門課就好。$/);
    expect(checkEnrollmentRules(credits(3), undergrad(3), rules).find(({ id }) => id === 'credit-minimum')?.message).not.toContain('延畢');
    expect(ids(checkEnrollmentRules(credits(3), undergrad(5), rules))).toEqual([]);
    expect(creditLimits(undergrad(5), rules)).toEqual({ minimum: 1, maximum: 25 });
    expect(creditMinimumNote(undergrad(4))).toBe('延畢生至少一門課就好。');
    expect(creditMinimumNote(undergrad(2))).toBeNull();
    expect(creditMinimumNote({ level: 'graduate', year: 4 })).toBeNull();
  });

  test('skips credit limits until the student sets their year', () => {
    expect(ids(checkEnrollmentRules(credits(3), { level: 'undergrad' }, rules))).not.toContain('credit-minimum');
  });
});

describe('initial distribution caps', () => {
  const ge = (generalEducation: string, code?: string) => entry({ official: { generalEducation }, ...(code ? { code } : {}) });

  test.each([
    ['Chinese', [ge('中文通識'), ge('中文通識')]],
    ['foreign-language', [ge('外文通識'), ge('外文通識')]],
    ['PE (by code prefix)', [entry({ code: '002001001' }), entry({ code: '002002001' })]],
    ['college (by code prefix)', [entry({ code: '045001001' }), entry({ code: '045002001' })]],
    ['general plus college', [ge('社會通識'), ge('人文通識'), ge('自然通識'), ge('社會通識')]],
    // 官方通識類別「跨領域(人文、社會)」沒有「通識」兩個字，也是一般通識（115-1 快照有 15 門）。
    ['general including 跨領域', [ge('社會通識'), ge('人文通識'), ge('自然通識'), ge('跨領域(人文、社會)')]],
  ])('warns when %s courses exceed the cap', (_, entries) => {
    expect(ids(checkEnrollmentRules(entries, undergrad(2), rules))).toContain('distribution-cap');
  });

  test('allows one Chinese, one foreign, three general and one PE course', () => {
    const entries = [ge('中文通識'), ge('外文通識'), ge('社會通識'), ge('人文通識'), entry({ code: '045001001' }), entry({ code: '002001001' })];
    expect(ids(checkEnrollmentRules(entries, undergrad(2), rules))).not.toContain('distribution-cap');
  });

  test('ignores courses that are already registered or enrolled', () => {
    const entries = [ge('中文通識'), entry({ official: { generalEducation: '中文通識' }, status: 'registered' })];
    expect(ids(checkEnrollmentRules(entries, undergrad(2), rules))).not.toContain('distribution-cap');
  });
});

describe('initial selection stages', () => {
  test('stage one accepts only professional courses', () => {
    const entries = [entry({ official: { generalEducation: '社會通識' } }), entry()];
    const reminders = checkEnrollmentRules(entries, undergrad(2), rules, { phase: 'stage1' });
    const reminder = reminders.find(({ id }) => id === 'stage1-professional-only');
    expect(reminder?.courseKeys).toEqual([entries[0]?.course.key]);
  });

  test('stage one losers are not waitlisted', () => {
    expect(ids(checkEnrollmentRules([entry()], undergrad(2), rules, { phase: 'stage1' }))).toContain('stage1-no-waitlist');
    expect(ids(checkEnrollmentRules([entry()], undergrad(2), rules, { phase: 'stage2' }))).not.toContain('stage1-no-waitlist');
  });
});

describe('same course', () => {
  test('warns when two courses share the first six code digits', () => {
    const entries = [entry({ code: '900777001' }), entry({ code: '900777002' })];
    const reminder = checkEnrollmentRules(entries, undergrad(2), rules).find(({ id }) => id === 'same-course');
    expect(reminder?.courseKeys).toEqual(['1151:900777001', '1151:900777002']);
    expect(reminder?.message).toContain('只會選上一門');
  });

  test('warns when two courses share a title', () => {
    expect(ids(checkEnrollmentRules([entry({ title: '統計學' }), entry({ title: '統計學' })], undergrad(2), rules))).toContain('same-course');
  });
});

describe('course labels', () => {
  test.each([
    ['graduate-course', { official: { degreeLevel: '碩士班' } }],
    ['fee', { official: { fee: '收費' } }],
    ['restricted', { restrictionText: '限本系學生' }],
    ['restricted', { restrictionText: '限三年級以上' }],
    ['full-year', { official: { semesterSpan: '全學年科目' } }],
    ['auto-enrolled', { official: { enrollmentType: '必修灌檔' } }],
  ] as const)('labels %s', (id, options) => {
    const reminder = checkEnrollmentRules([entry(options)], undergrad(2), rules).find((candidate) => candidate.id === id);
    expect(reminder?.severity).toBe('info');
    expect(reminder?.courseKeys).toHaveLength(1);
  });

  test('does not label a graduate course for a graduate student', () => {
    expect(ids(checkEnrollmentRules([entry({ official: { degreeLevel: '碩士班' } })], { level: 'graduate' }, rules))).not.toContain('graduate-course');
  });

  test('does not label a course open to undergraduates and graduates', () => {
    expect(ids(checkEnrollmentRules([entry({ official: { degreeLevel: '學士班、碩士班' } })], undergrad(2), rules))).not.toContain('graduate-course');
  });
});

test('every reminder cites the enrollment rules', () => {
  const entries = [...credits(30), entry({ code: '002001001' }), entry({ code: '002002001' }), entry({ official: { fee: '收費' } })];
  for (const reminder of checkEnrollmentRules(entries, undergrad(2), rules, { phase: 'stage1' })) {
    expect(reminder.source).toMatch(/^選課須知 114\.07 版 8-\d/);
  }
});

test('only reminds and never changes the selection', () => {
  const entries = Object.freeze([entry({ official: { fee: '收費' } }), ...credits(30)].map((value) => Object.freeze(value)));
  const before = JSON.stringify(entries);
  checkEnrollmentRules(entries, undergrad(2), rules);
  expect(JSON.stringify(entries)).toBe(before);
});

test('rejects malformed rules data', () => {
  expect(() => parseEnrollmentRules({ ...enrollment11407, credits: { minimum: {} } })).toThrow();
});

// 稽核 #11（2026-11-01）：課表旁顯示學分上下限，沒設定年級時提示去設定。
describe('creditLimits', () => {
  test('gives the minimum and maximum for an undergraduate year and additional major', () => {
    expect(creditLimits({ level: 'undergrad', year: 2 }, rules)).toEqual({ minimum: 12, maximum: 25 });
    expect(creditLimits({ year: 4, additionalMajor: 'double' }, rules)).toEqual({ minimum: 10, maximum: 31 });
    expect(creditLimits({ year: 1, additionalMajor: 'minor' }, rules)).toEqual({ minimum: 12, maximum: 28 });
  });

  test('has no limits without a year, and none for graduate students', () => {
    expect(creditLimits({}, rules)).toBeNull();
    expect(creditLimits({ level: 'undergrad' }, rules)).toBeNull();
    expect(creditLimits({ level: 'graduate', year: 1 }, rules)).toBeNull();
  });
});

// UX 審查 #1、#12（2026-12-13）：灌檔提醒和複製課號清單用同一套判斷（isClassAutoEnrolled）；同一種提醒合成一則。
describe('灌檔 reminders follow the student class', () => {
  const auto = (title: string, targetGroup: string, options: { status?: PlanItem['status']; restrictionText?: string; enrollmentType?: string } = {}) => entry({
    title,
    official: { enrollmentType: options.enrollmentType ?? '必修灌檔', targetGroup, requirementKind: '必修' },
    ...(options.status ? { status: options.status } : {}),
    ...(options.restrictionText ? { restrictionText: options.restrictionText } : {}),
  });
  const withClass = (className?: string) => ({ ...undergrad(2), ...(className ? { className } : {}) });
  const autoReminders = (entries: ScheduleEntry[], className?: string) => checkEnrollmentRules(entries, withClass(className), rules).filter(({ id }) => id === 'auto-enrolled');

  test('own class: the department enrolls the student', () => {
    const [reminder, ...rest] = autoReminders([auto('離散數學', '資訊二')], '資訊二');
    expect(rest).toEqual([]);
    expect(reminder?.message).toContain('離散數學');
    expect(reminder?.message).toContain('系上會直接幫你選上');
    expect(reminder?.message).not.toContain('要自己登記');
  });

  test('another class: never claims auto-enrolment and tells the student to register', () => {
    const [reminder, ...rest] = autoReminders([auto('微積分', '資訊一')], '經濟二');
    expect(rest).toEqual([]);
    expect(reminder?.message).not.toContain('系上會直接幫你選上');
    expect(reminder?.message).toContain('資訊一');
    expect(reminder?.message).toContain('要自己登記');
  });

  test('another section of the same year is another class', () => {
    const [reminder] = autoReminders([auto('稅務法規', '會計二甲')], '會計二乙');
    expect(reminder?.message).not.toContain('系上會直接幫你選上');
    expect(reminder?.message).toContain('要自己登記');
  });

  test('no class set: conditional wording with the real class, and a nudge to set the class', () => {
    const [reminder] = autoReminders([auto('微積分', '資訊一')]);
    expect(reminder?.message).toContain('「資訊一」');
    expect(reminder?.message).toMatch(/若你是這班，系上會直接幫你選上；不是的話要自己登記/);
    expect(reminder?.message).toContain('設好系級');
  });

  test('class set but the official class names no year (外文中、經濟系): conditional, not a firm “not your class”', () => {
    const [english] = autoReminders([auto('大學英文（一）', '外文中')], '資訊一');
    expect(english?.message).toMatch(/若你是這班，系上會直接幫你選上；不是的話要自己登記/);
    expect(english?.message).not.toContain('設好系級');
    const [economics] = autoReminders([auto('個體經濟學', '經濟系')], '經濟二');
    expect(economics?.message).toMatch(/若你是這班/);
  });

  test('a class named in the official note as 灌檔 counts as own class, like the copy list', () => {
    const statistics = auto('統計學（一）', '統計系', { enrollmentType: '一般', restrictionText: '統計系一年級學生灌檔' });
    const [reminder] = autoReminders([statistics], '統計一');
    expect(reminder?.message).toContain('系上會直接幫你選上');
    expect(autoReminders([statistics], '統計二')).toEqual([]);
  });

  test('courses already registered or enrolled get no “register yourself” reminder', () => {
    expect(autoReminders([auto('經濟學', '經濟一', { status: 'enrolled' })], '會計二')).toEqual([]);
    for (const reminder of autoReminders([auto('經濟學', '經濟一', { status: 'enrolled' })])) {
      expect(reminder.message).not.toContain('要自己登記');
    }
  });

  // 審查 f1-d（2026-12-13）：已選上的必修灌檔課，沒設系級或看不出是不是本班時，衝堂提醒照留（看不出來，提醒比較保險）；
  // 設了系級、明確是別班才不提醒。
  test('an enrolled 灌檔 course keeps the clash note unless the class is set and clearly another class', () => {
    const [noClass, ...rest] = autoReminders([auto('經濟學', '經濟一', { status: 'enrolled' })]);
    expect(rest).toEqual([]);
    expect(noClass?.message).toContain('灌檔不檢查衝堂');
    expect(noClass?.message).not.toContain('設好系級');
    const [unsure] = autoReminders([auto('大學英文（一）', '外文中', { status: 'enrolled' })], '資訊一');
    expect(unsure?.message).toContain('灌檔不檢查衝堂');
    expect(autoReminders([auto('經濟學', '經濟一', { status: 'enrolled' })], '會計二')).toEqual([]);
  });

  // 灌檔不檢查衝堂：已灌檔（或本班灌檔已選上）的課仍要提醒衝堂要自己退選。
  test('a course already marked 已灌檔, or own-class 灌檔 already enrolled, keeps the clash note', () => {
    const [registered] = autoReminders([auto('微積分', '資訊一', { status: 'registered' })], '會計二');
    expect(registered?.message).toContain('灌檔不檢查衝堂');
    expect(registered?.message).not.toContain('要自己登記');
    const [enrolled] = autoReminders([auto('離散數學', '資訊二', { status: 'enrolled' })], '資訊二');
    expect(enrolled?.message).toContain('灌檔不檢查衝堂');
  });

  // 審查（2026-12-13）：已選上卻看不出是不是本班（沒設系級、開課班級沒寫或看不出年級）時，不說「系上會直接幫你選上」，只留衝堂提醒。
  test('an enrolled 灌檔 course whose class cannot be told only gets the clash note, without claiming enrolment', () => {
    const [noClass] = autoReminders([auto('經濟學', '經濟一', { status: 'enrolled' })]);
    expect(noClass?.message).toBe('經濟學 標示灌檔：灌檔不檢查衝堂，衝堂的話要自己退選。');
    const [unsure] = autoReminders([auto('大學英文（一）', '外文中', { status: 'enrolled' })], '資訊一');
    expect(unsure?.message).not.toContain('系上會直接幫你選上');
    expect(unsure?.message).toContain('灌檔不檢查衝堂');
    const [blank] = autoReminders([auto('微積分', '', { status: 'enrolled' })], '資訊一');
    expect(blank?.message).not.toContain('系上會直接幫你選上');
    expect(blank?.message).toContain('灌檔不檢查衝堂');
    const [both, ...rest] = autoReminders([auto('經濟學', '經濟一', { status: 'enrolled' }), auto('微積分', '', { status: 'enrolled' })]);
    expect(rest).toEqual([]);
    expect(both?.message).toBe('這 2 門標示灌檔：經濟學、微積分；灌檔不檢查衝堂，衝堂的話要自己退選。');
    expect(both?.courseKeys).toHaveLength(2);
  });

  test('firm wording stays for an enrolled course in the student class, and for courses marked 已灌檔', () => {
    const [enrolled] = autoReminders([auto('離散數學', '資訊二', { status: 'enrolled' })], '資訊二');
    expect(enrolled?.message).toContain('系上會直接幫你選上');
    const [registered] = autoReminders([auto('微積分', '', { status: 'registered' })]);
    expect(registered?.message).toContain('系上會直接幫你選上');
  });

  test('no track chosen and the course is for one track only: conditional, not “not your class”', () => {
    const [reminder] = autoReminders([auto('土地資源概論', '地二土資')], '地政二');
    expect(reminder?.message).toMatch(/若你是這班/);
    expect(reminder?.message).not.toContain('你不在這班');
  });

  test('no official class at all: plain wording without empty quotes', () => {
    const [reminder] = autoReminders([auto('微積分', '')], '資訊二');
    expect(reminder?.message).not.toMatch(/「」|（）/);
    expect(reminder?.message).toContain('要自己登記');
  });

  test('merges the same kind into one reminder that lists the courses', () => {
    const own = [auto('微積分', '資訊二'), auto('經濟學', '資訊二'), auto('會計學', '資訊二')];
    const [reminder, ...rest] = autoReminders(own, '資訊二');
    expect(rest).toEqual([]);
    expect(reminder?.message).toContain('3 門課系上會直接幫你選上');
    expect(reminder?.message).toContain('微積分、經濟學、會計學');
    expect(reminder?.courseKeys).toEqual(own.map(({ course }) => course.key));
  });

  test('different kinds stay separate; each lists its courses with the official class', () => {
    const entries = [auto('離散數學', '資訊二'), auto('微積分', '數學一'), auto('會計學', '會計一甲'), auto('大學英文（一）', '外文中')];
    const reminders = autoReminders(entries, '資訊二');
    expect(reminders).toHaveLength(3);
    const other = reminders.find(({ message }) => message.includes('會計學'));
    expect(other?.message).toContain('2 門');
    expect(other?.message).toContain('「數學一」：微積分；「會計一甲」：會計學');
    expect(other?.courseKeys).toHaveLength(2);
    expect(reminders.every(({ severity }) => severity === 'info')).toBe(true);
  });
});

test('several unsure 灌檔 courses: one reminder listing each with its class', () => {
  const unsure = [
    entry({ title: '微積分', official: { enrollmentType: '必修灌檔', targetGroup: '資訊一' } }),
    entry({ title: '大學英文（一）', official: { enrollmentType: '必修灌檔', targetGroup: '外文中' } }),
  ];
  const reminders = checkEnrollmentRules(unsure, undergrad(1), rules).filter(({ id }) => id === 'auto-enrolled');
  expect(reminders).toHaveLength(1);
  expect(reminders[0]?.message).toBe('這 2 門只幫特定的班灌檔，若你是那班，系上會直接幫你選上；不是的話要自己登記。「資訊一」：微積分；「外文中」：大學英文（一）。設好系級就能幫你判斷。');
});

// 審查（2026-12-13）S4：研究生不能用系級列設大學部的班（改了會變成大學部、學分上下限也跟著變），系級寫了卻看不懂也一樣：不叫他們去設系級。
describe('the 設好系級 nudge on unsure 灌檔 courses', () => {
  const unsure = [entry({ title: '微積分', official: { enrollmentType: '必修灌檔', targetGroup: '資訊一' } })];
  const message = (profile: Parameters<typeof checkEnrollmentRules>[1]) => checkEnrollmentRules(unsure, profile, rules).find(({ id }) => id === 'auto-enrolled')?.message ?? '';

  test('is offered to an undergraduate without a class', () => {
    expect(message(undergrad(1))).toContain('設好系級就能幫你判斷。');
  });

  test('is not offered to a graduate student', () => {
    const text = message({ level: 'graduate', year: 1 });
    expect(text).toContain('微積分 是給「資訊一」灌檔的');
    expect(text).not.toContain('設好系級');
  });

  test('is not offered when a class is set but cannot be read', () => {
    const text = message({ ...undergrad(2), className: '某某學程' });
    expect(text).toContain('微積分 是給「資訊一」灌檔的');
    expect(text).not.toContain('設好系級');
  });
});

// 審查 f1-c（2026-12-13）：合併的灌檔提醒不用「課名（班級）」：課名本身常有括號（大學英文（一）），同名同班的幾個班也不重複列。
describe('merged 灌檔 reminders list courses by class', () => {
  const auto = (title: string, targetGroup: string, code?: string) => entry({ title, ...(code ? { code } : {}), official: { enrollmentType: '必修灌檔', targetGroup } });
  const autoReminders = (entries: ScheduleEntry[], className?: string) => checkEnrollmentRules(entries, { ...undergrad(1), ...(className ? { className } : {}) }, rules).filter(({ id }) => id === 'auto-enrolled');

  test('groups courses under each class, so title brackets never collide with the class', () => {
    const [reminder] = autoReminders([auto('大學英文（一）', '外文中'), auto('英文寫作（一）', '外文中'), auto('個體經濟學', '經濟系')]);
    expect(reminder?.message).toContain('「外文中」：大學英文（一）、英文寫作（一）；「經濟系」：個體經濟學');
    expect(reminder?.message).not.toContain('（一）（');
    expect(reminder?.message).toContain('這 3 門');
  });

  test('several sections with the same title and class are listed once; one left reads like a single course', () => {
    const sections = [auto('經濟學', '經濟系', '000301001'), auto('經濟學', '經濟系', '000301002')];
    const [reminder, ...rest] = autoReminders(sections);
    expect(rest).toEqual([]);
    expect(reminder?.message).not.toContain('經濟學、經濟學');
    expect(reminder?.message).toContain('經濟學 是給「經濟系」灌檔的');
    expect(reminder?.courseKeys).toEqual(sections.map(({ course }) => course.key));
    const [withOther] = autoReminders([...sections, auto('會計學', '會計系')]);
    expect(withOther?.message).toContain('這 2 門');
    expect(withOther?.message).toContain('「經濟系」：經濟學；「會計系」：會計學');
    expect(withOther?.courseKeys).toHaveLength(3);
  });

  test('courses with no official class get their own wording, never “括號裡的班” without brackets', () => {
    const reminders = autoReminders([auto('微積分', ''), auto('普通物理', ''), auto('大學英文（一）', '外文中'), auto('經濟學', '經濟系')]);
    expect(reminders).toHaveLength(2);
    const blank = reminders.find(({ message }) => message.includes('微積分'));
    expect(blank?.message).toBe('這 2 門標示「必修灌檔」，但沒寫是哪一班：微積分、普通物理。系上沒幫你選上的話要自己登記。');
    expect(blank?.courseKeys).toHaveLength(2);
    const named = reminders.find(({ message }) => message.includes('外文中'));
    expect(named?.message).not.toContain('微積分');
    expect(named?.message).not.toMatch(/「」|括號/);
  });

  // 審查（2026-12-13）：本班灌檔那則只列課名，同名不同班（經濟一甲、經濟一乙）也只算一門，不會變成「經濟學、經濟學」。
  test('own class: the same title in two classes is listed and counted once', () => {
    const registered = (title: string, targetGroup: string) => entry({ title, status: 'registered', official: { enrollmentType: '必修灌檔', targetGroup } });
    const sections = [registered('經濟學', '經濟一甲'), registered('經濟學', '經濟一乙')];
    const [reminder, ...rest] = autoReminders(sections);
    expect(rest).toEqual([]);
    expect(reminder?.message).not.toContain('經濟學、經濟學');
    expect(reminder?.message).toBe('經濟學 系上會直接幫你選上（灌檔）；灌檔不檢查衝堂，衝堂的話要自己退選。');
    expect(reminder?.courseKeys).toHaveLength(2);
    const [withOther] = autoReminders([...sections, registered('會計學', '經濟一甲')]);
    expect(withOther?.message).toContain('2 門課系上會直接幫你選上（灌檔）：經濟學、會計學');
  });

  test('another class: same grouping, each pair listed once', () => {
    const [reminder] = autoReminders([auto('微積分（一）', '數學一', '000101001'), auto('微積分（一）', '數學一', '000101002'), auto('會計學（一）', '會計一甲')], '資訊一');
    expect(reminder?.message).toBe('這 2 門是給別班灌檔的，你要自己登記。「數學一」：微積分（一）；「會計一甲」：會計學（一）。');
    expect(reminder?.courseKeys).toHaveLength(3);
  });
});

describe('registrationStage (wishlist §4.4)', () => {
  test('note mentioning 第二階段 overrides code prefix and puts course in stage 2', () => {
    const { course } = entry({ code: '000211011', title: '政治學', restrictionText: '政治系優先。本課程於第二階段初選登記開放選課。' });
    expect(registrationStage(course, rules)).toMatchObject({ stage: 2, needsConfirm: false });
  });

  test('official stage2 prefixes including 003 military training belong to stage 2', () => {
    for (const code of ['002001001', '003826101', '031004061', '032001011', '041089001', '045001001', '046001001', '090101001']) {
      const { course } = entry({ code });
      expect(registrationStage(course, rules), code).toMatchObject({ stage: 2, needsConfirm: false });
    }
  });

  test('general education course outside official stage2 prefixes (e.g. 993) goes to stage 2 with needsConfirm', () => {
    const { course } = entry({ code: '993015001', title: '衛生保健', official: { generalEducation: '自然通識' } });
    expect(registrationStage(course, rules)).toMatchObject({ stage: 2, needsConfirm: true });
  });

  test('regular professional courses belong to stage 1', () => {
    const { course } = entry({ code: '306049001', title: '程式設計一' });
    expect(registrationStage(course, rules)).toMatchObject({ stage: 1, needsConfirm: false });
  });
});
