import { entriesOverlap, isClassRequiredCourse, parseClassName, parseEnrollmentRules, toScheduleCourse, type Course, type ScheduleEntry, type SyllabusInsights } from '@campusward/engine';
import { describe, expect, test } from 'vitest';
import enrollmentRules from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import snapshot from '../../../../data/snapshots/1152/courses.json' with { type: 'json' };
import { answerLocally, workingExamples, type AskContext, type LocalReply } from './localAsk.ts';

// 用公開的官方開課快照測：學生在沒有金鑰時講的話，要嘛照做，要嘛老實說看不懂。
const courses = snapshot as unknown as Course[];
const catalog = new Map(courses.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
const byKey = new Map(courses.map((course) => [toScheduleCourse(course).key, course]));
const rules = parseEnrollmentRules(enrollmentRules);
const find = (test_: (course: Course) => boolean) => {
  const course = courses.find(test_);
  if (!course) throw new Error('快照裡沒有這種課');
  return course;
};
const entry = (course: Course): ScheduleEntry => ({ course: toScheduleCourse(course), item: { key: toScheduleCourse(course).key, locked: false, status: 'planned', attendance: 'sync' } });
const context = (overrides: Partial<AskContext> = {}): AskContext => ({
  courses, catalog, entries: [], profile: { level: 'undergrad', year: 2, className: '資管二甲' }, rules, termLabel: '115-2', ...overrides,
});
const picked = (reply: LocalReply): Course[] => {
  if (reply.kind !== 'suggest') throw new Error(`沒有推薦課：${reply.text}`);
  return reply.keys.map((key) => byKey.get(key)!);
};
const insight = (code: string, hasExam: SyllabusInsights['hasExam']): SyllabusInsights => ({
  code, hash: code, hasExam, reportHeavy: false, groupWork: 'unknown', attendanceTracked: false, gradingItems: [], gradingTotalOk: true, chips: [], summaryText: '',
});
const general = (course: Course) => /^(?:人文|社會|自然|資訊|跨領域)/.test(course.official.generalEducation);

describe('讀得懂就照條件找', () => {
  test.each([
    ['加一門週三下午的通識，不要早八', (course: Course) => general(course) && course.meetings.every(({ day, start }) => day === 3 && start >= 780)],
    ['幫我找週三下午的通識', (course: Course) => general(course) && course.meetings.every(({ day }) => day === 3)],
    ['週五不要有課，想修一門行銷相關的通識', (course: Course) => general(course) && course.title.includes('行銷') && course.meetings.every(({ day }) => day !== 5)],
    ['週二週四下午要打工，那兩個時段不要排課', (course: Course) => course.meetings.every(({ day, end }) => ![2, 4].includes(day) || end <= 790)],
    ['我只剩星期四有空', (course: Course) => course.meetings.every(({ day }) => day === 4)],
    ['我不要早八', (course: Course) => course.meetings.every(({ start }) => start >= 540)],
    ['自然通識還缺一門，給我星期三的', (course: Course) => course.official.generalEducation.includes('自然') && course.meetings.every(({ day }) => day === 3)],
    ['找資管的選修', (course: Course) => /資管/.test(course.official.targetGroup) && course.official.requirementKind === '選修'],
    ['找一門英語授課的課', (course: Course) => course.official.emi],
    ['我想修日文，但不要排在星期一', (course: Course) => /日文|日本/.test(course.title + course.official.targetGroup) && course.meetings.every(({ day }) => day !== 1)],
    // 否定要跟對時段，不能讀反。
    ['我想要英文課但不要是早上的', (course: Course) => course.meetings.every(({ start }) => start >= 730)],
    ['不想上早八和晚課 通識', (course: Course) => general(course) && course.meetings.every(({ start, end }) => start >= 540 && end <= 1090)],
    ['禮拜五不要下午 找通識', (course: Course) => general(course) && course.meetings.every(({ day, end }) => day !== 5 || end <= 790)],
    ['只有晚上有空 白天在上班', (course: Course) => course.meetings.every(({ start }) => start >= 1090)],
    ['幫我找符合所有通識、行銷的課', (course: Course) => course.title.includes('行銷')],
    ['第一二節不要，找通識', (course: Course) => general(course) && course.meetings.every(({ start }) => start >= 610)],
    ['不要體育 我已經修過了', (course: Course) => !course.title.startsWith('體育')],
    ['除了通識以外都可以', (course: Course) => !course.official.generalEducation],
    ['幫我找符合英語授課、學士班的課', (course: Course) => course.official.emi && course.official.degreeLevel.includes('學士')],
  ])('%s', (text, matches) => {
    const [course] = picked(answerLocally(text, context()));
    expect(matches(course!)).toBe(true);
  });

  test('要兩門就給兩門，彼此不撞時間', () => {
    const [first, second] = picked(answerLocally('幫我排兩門通識', context()));
    expect(entriesOverlap(entry(first!), entry(second!))).toBe(false);
  });

  test('條件查不到的部分會說沒有算進去', () => {
    expect(answerLocally('幫我找甜一點的通識', context()).text).toContain('好不好過查不到，這項沒有算進去');
  });

  test.each(['星期一下午三點後有事', '不要晚上的 我晚上要帶家教學生', '下午四點到九點固定有班', '除了禮拜二以外都不要排早上'])('時間讀不準就說看不懂，不讀反：%s', (text) => {
    expect(answerLocally(text, context()).kind).toBe('unknown');
  });

  test('順口說的原因不擋找課，會說沒有算進去', () => {
    const reply = answerLocally('中午不要排課 我要吃飯', context());
    expect(picked(reply)[0]!.meetings.every(({ start, end }) => end <= 730 || start >= 780)).toBe(true);
    expect(reply.text).toContain('「我要吃飯」沒有算進去');
  });

  test('設定裡要空下來的星期照樣遵守', () => {
    const [course] = picked(answerLocally('找一門通識', context({ freeDays: [1, 2, 4, 5] })));
    expect(course!.meetings.every(({ day }) => day === 3)).toBe(true);
  });
});

describe('讀不懂就直說', () => {
  test.each(['asdf', '你好', '今天天氣如何', '我想修一門量子烘焙的通識', '什麼時候開始選課', '有沒有不點名的課'])('%s', (text) => {
    const reply = answerLocally(text, context());
    expect(reply.kind).toBe('unknown');
    expect(reply.text).toContain('換個說法，例如');
  });

  test('附的例子至少兩個，而且每一個都真的找得到課', () => {
    const reply = answerLocally('asdf', context());
    if (reply.kind !== 'unknown') throw new Error(reply.kind);
    expect(reply.examples.length).toBeGreaterThanOrEqual(2);
    reply.examples.forEach((example) => {
      expect(reply.text).toContain(example);
      expect(answerLocally(example, context()).kind).toBe('suggest');
    });
  });

  test('有排課時，例子會包含檢查志願表', () => {
    expect(workingExamples(context({ entries: [entry(find(general))] }))).toContain('幫我檢查志願表');
  });
});

describe('不該推的課不推', () => {
  test('體育沒說要男生班或女生班，就只推男女合班', () => {
    expect(picked(answerLocally('找五門體育', context())).every(({ title }) => /男女合班/.test(title))).toBe(true);
    expect(picked(answerLocally('加一門女生的體育課', context()))[0]!.title).toMatch(/^體育\[女\]/);
  });

  test('國文只推自己學院的班；不知道系級就先請學生填', () => {
    expect(picked(answerLocally('找一門中文通識', context()))[0]!.restrictionText).toMatch(/商/);
    expect(picked(answerLocally('找一門中文通識', context({ profile: { level: 'undergrad', year: 1, className: '歷史一' } })))[0]!.restrictionText).toMatch(/文、理/);
    const unknown = answerLocally('找一門中文通識', context({ profile: {} }));
    expect(unknown.kind).toBe('answer');
    expect(unknown.text).toContain('我的條件');
  });

  test('一般找課不推限定對象、要先修過或學校代排的課', () => {
    for (const text of ['找五門通識', '找五門課', '找五門週四的課', '找五門選修']) {
      picked(answerLocally(text, context())).forEach((course) => {
        expect(course.official.enrollmentType).toBe('一般');
        expect(course.official.degreeLevel).toContain('學士');
        expect(course.restrictionText).not.toMatch(/先修|擋修|限[^制]*學院|不得選修|學程學生|專班/);
      });
    }
  });
});

describe('問某一門課就回答那一門', () => {
  const marketing = find(({ title }) => title === '野生動物保育行銷');

  test.each(['野生動物保育行銷有考試嗎', '「野生動物保育行銷」（未定）這門課要做什麼？值不值得排進志願表？', '野生動物保育行銷是誰教的', marketing.code])('%s', (text) => {
    const reply = answerLocally(text, context({ insightsMap: new Map([[marketing.code, insight(marketing.code, 'none')]]) }));
    expect(reply.kind).toBe('answer');
    expect(reply.text).toContain('野生動物保育行銷');
    expect(reply.text).toContain(marketing.teacher);
    expect(reply.text).toContain('課綱沒寫到考試');
  });

  test('說要加，就預覽那一門', () => {
    expect(picked(answerLocally('幫我加野生動物保育行銷', context()))).toEqual([marketing]);
  });

  test('還沒上傳課綱的課，不會說成沒有考試', () => {
    const missing = find((course) => general(course) && /emptyforqry/.test(course.links.syllabus ?? ''));
    const reply = answerLocally(`${missing.code} 有考試嗎`, context());
    expect(reply.text).toContain('還沒上傳課綱');
    expect(reply.text).not.toContain('課綱沒寫到考試');
  });

  test('撞到志願表裡的課會講出來', () => {
    const other = find((course) => general(course) && course.code !== marketing.code && entriesOverlap(entry(course), entry(marketing)));
    const reply = answerLocally('幫我加野生動物保育行銷', context({ entries: [entry(other)] }));
    expect(reply.kind).toBe('answer');
    expect(reply.text).toContain(`和志願表裡的「${other.title}」撞時間`);
  });
});

describe('撞時間要連志願表裡的課一起算', () => {
  const thursday = courses.filter((course) => general(course) && course.scheduleText === '四78');

  test('推薦的課不和志願表裡任何一門撞，備案也算', () => {
    const entries = thursday.slice(0, 2).map(entry);
    picked(answerLocally('找五門通識', context({ entries }))).forEach((course) => {
      expect(entries.some((existing) => entriesOverlap(existing, entry(course)))).toBe(false);
    });
  });

  test('全部都撞時間就說撞時間，不硬推', () => {
    const reply = answerLocally('週四下午的通識', context({ entries: [entry(thursday[0]!)] }));
    expect(reply.kind).toBe('answer');
    expect(reply.text).toContain('撞時間');
  });

  test('檢查時有撞時間就一定講出來', () => {
    const [first, second] = thursday;
    const reply = answerLocally('送出前幫我檢查第一階段登記清單', context({ entries: [entry(first!), entry(second!)] }));
    expect(reply.text).toContain(`「${first!.title}」和「${second!.title}」撞時間`);
    expect(reply.text).not.toContain('沒有撞時間');
  });

  test('備案和指定的那格同時段，而且不撞別的課', () => {
    const target = thursday[0]!;
    const wednesday = find((course) => general(course) && course.scheduleText === '三78');
    const entries = [entry(target), entry(wednesday)];
    const [backup] = picked(answerLocally('幫 週四 78 這格挑備案', context({ entries })));
    expect(general(backup!)).toBe(true);
    expect(entriesOverlap(entry(backup!), entries[0]!)).toBe(true);
    expect(entriesOverlap(entry(backup!), entries[1]!)).toBe(false);
  });
});

describe('考試條件看課綱', () => {
  const uploaded = courses.filter((course) => general(course) && !/emptyforqry/.test(course.links.syllabus ?? '') && course.meetings.length > 0);

  test('只推課綱沒寫到考試的課，還沒上傳課綱的另外說', () => {
    const insightsMap = new Map(uploaded.map(({ code }, index) => [code, insight(code, index % 2 ? 'none' : 'unknown')]));
    const reply = answerLocally('週五不要課、通識不想考試', context({ insightsMap }));
    expect(insightsMap.get(picked(reply)[0]!.code)!.hasExam).toBe('none');
    expect(reply.text).toMatch(/另外 \d+ 門還沒上傳課綱/);
  });

  test('課綱還沒整理好時，直接說這項沒有算進去', () => {
    expect(answerLocally('通識不想考試', context()).text).toContain('考試和報告這項沒有算進去');
  });
});

test('沒說條件又挑不出課時，請他說想要哪種課，不叫他減條件', () => {
  const reply = answerLocally('幫我挑一門課試試看', context({ courses: [], catalog: new Map() }));
  expect(reply.text).toContain('說一下想要哪種課');
  expect(reply.text).not.toContain('少一個條件');
});

// 2026-12-23 獨立審查：意思讀反的幾種說法。
describe('不能把意思讀反', () => {
  test.each([
    ['週一到週三沒空 找通識', [1, 2, 3]],
    ['週一到週三不要課，找一門通識', [1, 2, 3]],
    ['週一~週三不行，找通識', [1, 2, 3]],
    ['週三到週五要打工，找通識', [3, 4, 5]],
    ['禮拜二至四不要排課，找通識', [2, 3, 4]],
    ['週五保留空堂，找一門通識', [5]],
  ])('%s：那幾天都不排', (text, busy) => {
    const [course] = picked(answerLocally(text, context()));
    expect(course!.meetings.every(({ day }) => !busy.includes(day))).toBe(true);
  });

  test('週一到週三的晚上：每一天都算進去', () => {
    const [course] = picked(answerLocally('找週一到週三晚上的課', context()));
    expect(course!.meetings.every(({ day, start }) => day <= 3 && start >= 1050)).toBe(true);
  });

  test.each(['不要加入「政治學」', '退選「政治學」', '不想修「政治學」', '「政治學」排太多了，拿掉', '不要加政治學', '把政治學刪掉'])('%s：不會拿出加入按鈕', (text) => {
    const empty = answerLocally(text, context());
    expect(empty.kind).toBe('answer');
    expect(empty.text).toContain('不在志願表裡');
    const politics = find(({ title }) => title === '政治學');
    const planned = answerLocally(text, context({ entries: [entry(politics)] }));
    expect(planned.kind).toBe('answer');
    expect(planned.text).toContain('再按「移出」');
  });

  test('不想修這門、但想找別的：照樣找', () => {
    const [course] = picked(answerLocally('不想修「政治學」，幫我找一門通識', context()));
    expect(general(course!)).toBe(true);
  });

  test('排必修只看自己班的必修，沒設系級先問', () => {
    const className = parseClassName('資管二甲')!;
    const reply = answerLocally('幫我排必修', context());
    expect(reply.kind).toBe('suggest');
    picked(reply).forEach((course) => expect(isClassRequiredCourse(toScheduleCourse(course), className)).toBe(true));
    const own = courses.filter((course) => isClassRequiredCourse(toScheduleCourse(course), className));
    const done = answerLocally('幫我排必修', context({ entries: own.map(entry) }));
    expect(done.kind).toBe('answer');
    expect(done.text).toContain('資管二甲');
    expect(answerLocally('幫我排必修', context({ profile: {} })).text).toContain('系級');
  });

  test('大一、大二問研究所的課，直接說不能選', () => {
    expect(answerLocally('找碩士班的課', context()).text).toContain('大一、大二不能選');
    expect(answerLocally('找碩士班的課', context({ profile: { level: 'undergrad', year: 3, className: '資管三甲' } })).text).not.toContain('大一、大二不能選');
  });
});

// 2026-12-23 第二輪獨立審查。
describe('第二輪找到的讀反', () => {
  const economics = find(({ title }) => title === '經濟學');
  const planned = context({ entries: [entry(economics)] });

  test.each(['不要退經濟學', '我不想退掉經濟學', '別幫我刪掉經濟學', '先別退經濟學', '可以不要退經濟學嗎', '不要退「經濟學」', '我不想要「經濟學」被刪掉'])('%s：不教他退掉', (text) => {
    const reply = answerLocally(text, planned);
    expect(reply.kind).toBe('answer');
    expect(reply.text).toContain('「經濟學」不動');
    expect(reply.text).not.toContain('移出');
  });

  test.each(['不要經濟學了', '不要經濟學', '經濟學不要了', '經濟學不修了', '怎麼退經濟學'])('%s：教他怎麼拿掉，不推別的課', (text) => {
    const reply = answerLocally(text, planned);
    expect(reply.kind).toBe('answer');
    expect(reply.text).toContain('再按「移出」');
  });

  test.each([
    ['週五保留不排課，找通識', (course: Course) => course.meetings.every(({ day }) => day !== 5)],
    ['保留週五下午，找通識', (course: Course) => course.meetings.every(({ day, end }) => day !== 5 || end <= 790)],
    ['週三下午保留給社團，找通識', (course: Course) => course.meetings.every(({ day, end }) => day !== 3 || end <= 790)],
    ['我想保留週三，找通識', (course: Course) => course.meetings.every(({ day }) => day !== 3)],
  ])('%s：講的是空出時間，不是學校的「保留」設定', (text, matches) => {
    const [course] = picked(answerLocally(text, context()));
    expect(general(course!)).toBe(true);
    expect(matches(course!)).toBe(true);
  });

  test.each(['不保留是什麼意思', '保留要怎麼設', '保留和不保留差在哪', '要設保留嗎', '保留'])('%s：講學校的設定', (text) => {
    expect(answerLocally(text, context()).text).toContain('舊的設「不保留」');
  });

  test('「不小心退掉經濟學」不教他再退一次', () => {
    expect(answerLocally('不小心退掉經濟學', planned).text).not.toContain('移出');
  });

  test('「不要下午以外的通識」是只要下午', () => {
    const reply = answerLocally('不要下午以外的通識', context());
    if (reply.kind === 'suggest') picked(reply).forEach((course) => expect(course.meetings.every(({ start }) => start >= 780)).toBe(true));
    else expect(reply.kind).toBe('unknown');
  });

  test('大一、大二用課號加研究所的課：說不能選，不給加入', () => {
    const graduate = find(({ official, meetings }) => official.degreeLevel === '碩士班' && meetings.length > 0);
    const reply = answerLocally(`幫我加 ${graduate.code}`, context());
    expect(reply.kind).toBe('answer');
    expect(reply.text).toContain('大一、大二不能選研究所的課');
  });
});
