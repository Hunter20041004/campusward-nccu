import { createPlannerState, rowToCourse, toScheduleCourse, type Course } from '@campusward/engine';
import { describe, expect, test, vi } from 'vitest';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { GEMINI_TIMEOUT_MS, GeminiError } from './gemini.ts';
import { MODELS } from './models.ts';
import { aiSearch, planWithAi, PRIMARY_PATIENCE_MS, type OrbInput } from './orb.ts';

const courseOf = (code: string, title: string, subTime: string): Course => {
  const { course } = rowToCourse(officialRow({ subNum: code, subNam: title, subTime }), { year: 115, semester: 1 });
  if (!course) throw new Error('rejected');
  return course;
};
const courses = [courseOf('900001001', '統計學', '一234'), courseOf('900002001', '金融科技導論', '三D56'), courseOf('900003001', '金融市場', '五234')];
const catalog = new Map(courses.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
const reply = (actions: unknown[]) => JSON.stringify({ actions });

function input(replies: (string | Error)[], overrides: Partial<OrbInput> = {}) {
  const generate = vi.fn(async () => {
    const next = replies.shift();
    if (next === undefined) throw new Error('called too many times');
    if (next instanceof Error) throw next;
    return next;
  });
  return { generate, value: { client: { generate }, request: '幫我加一門金融的課', termLabel: '115-1', planner: createPlannerState(), catalog, courses, ...overrides } as OrbInput };
}

describe('planWithAi', () => {
  test('makes one call when the model answers with changes directly', async () => {
    const { generate, value } = input([reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }])]);
    expect(await planWithAi(value)).toEqual({ status: 'planned', changes: [{ type: 'addToSchedule', key: '1151:900001001' }], answer: '加了統計學。', corrections: [], calls: 1, fellBack: false });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test('searches locally and makes at most two calls', async () => {
    const { generate, value } = input([
      reply([{ type: 'searchCourses', query: '金融 週三' }]),
      reply([{ type: 'addToSchedule', course: '900002001' }, { type: 'searchCourses', query: '再找' }, { type: 'answer', text: '加了金融科技導論。' }]),
    ]);
    const outcome = await planWithAi(value);
    expect(outcome).toMatchObject({ status: 'planned', changes: [{ type: 'addToSchedule', key: '1151:900002001' }], calls: 2 });
    expect(generate).toHaveBeenCalledTimes(2);
    const second = JSON.parse((generate.mock.calls[1] as unknown as [{ user: string }])[0].user) as { searchResults: { courses: { code: string }[] }[] };
    expect(second.searchResults[0]!.courses.map(({ code }) => code)).toEqual(['900002001']);
  });

  test('reports a reply that is not a valid action list without changing anything', async () => {
    const { value } = input(['好的我幫你加了']);
    expect(await planWithAi(value)).toEqual({ status: 'failed', message: 'AI 回覆格式不正確。' });
  });

  test('reports an unknown course code instead of guessing', async () => {
    const { value } = input([reply([{ type: 'addToSchedule', course: '123456789' }])]);
    expect(await planWithAi(value)).toEqual({ status: 'failed', message: 'AI 回覆包含未知課程：123456789' });
  });

  test('passes the client error message through', async () => {
    // 額度用完現在會先改用輕量模型（見下方 falling back 一組）；這裡用換模型也沒用的錯誤。
    const { value } = input([new GeminiError('invalid-key')]);
    expect(await planWithAi(value)).toEqual({ status: 'failed', message: new GeminiError('invalid-key').message });
  });

  test('reports corrected course codes', async () => {
    const { value } = input([reply([{ type: 'addToSchedule', course: '900001011' }])]);
    expect(await planWithAi(value)).toMatchObject({ corrections: [{ from: '900001011', key: '1151:900001001' }] });
  });
});

describe('planWithAi class-required marking', () => {
  test('marks the student\'s class-required courses for the model without sending the class name (2026-12-15 real-key test)', async () => {
    const { course: intro } = rowToCourse(officialRow({ subNum: '306005001', subNam: '計算機概論', subTime: '五23', subGde: '資管一甲資管一乙', subKind: '必修' }), { year: 115, semester: 1 });
    const local = new Map([...catalog, [toScheduleCourse(intro!).key, toScheduleCourse(intro!)]]);
    const planner = createPlannerState();
    planner.plans[0]!.items = [toScheduleCourse(intro!).key, '1151:900001001'].map((key) => ({ key, attendance: 'sync' as const, status: 'planned' as const, locked: false }));
    const { generate, value } = input([reply([{ type: 'answer', text: '計算機概論只開在週五。' }])], { planner, catalog: local, wishlistMode: true, className: '資管一' });
    await planWithAi(value);
    const prompt = (generate.mock.calls[0] as unknown as [{ user: string; system: string }])[0];
    const data = JSON.parse(prompt.user) as { activePlan: { courses: { code: string; classRequired?: boolean }[] } };
    expect(data.activePlan.courses.find(({ code }) => code === '306005001')?.classRequired).toBe(true);
    expect(data.activePlan.courses.find(({ code }) => code === '900001001')?.classRequired).toBeUndefined();
    expect(prompt.user).not.toContain('資管一');
    expect(prompt.system).toContain('classRequired');
  });
});

describe('aiSearch', () => {
  test('reads weekdays from the query and matches the remaining words', () => {
    expect(aiSearch(courses, '金融 週三').map(({ code }) => code)).toEqual(['900002001']);
    expect(aiSearch(courses, '星期五').map(({ code }) => code)).toEqual(['900003001']);
    expect(aiSearch(courses, '金融').map(({ code }) => code)).toEqual(['900002001', '900003001']);
  });

  test('falls back to any word when no course has all of them', () => {
    expect(aiSearch(courses, '統計 不存在').map(({ code }) => code)).toEqual(['900001001']);
  });
});

// 2026-11-18 真模型實測：小山搜「通識」0 筆（實際 217 門），面板自己建議的「幫我找週三下午的通識」不可能成功。
describe('aiSearch conditions beyond the course name', () => {
  const row = (code: string, title: string, subTime: string, extra: Record<string, unknown> = {}): Course => {
    const { course } = rowToCourse(officialRow({ subNum: code, subNam: title, subTime, ...extra }), { year: 115, semester: 1 });
    if (!course) throw new Error('rejected');
    return course;
  };
  const list = [
    row('900011001', '哲學概論', '三D56', { lmtKind: '人文通識' }),
    row('900012001', '科技與社會', '三234', { lmtKind: '跨領域(人文、社會)' }),
    row('900013001', '生活中的物理', '三56', { lmtKind: '自然通識', subPoint: '2.0' }),
    row('900014001', '電影欣賞', '二FG', { lmtKind: '人文通識', subPoint: '2.0' }),
    row('900015001', '統計學', '三D56'),
    row('900016001', '會計學', '一12'),
  ];
  const titles = (query: string) => aiSearch(list, query).map(({ title }) => title);

  test('「通識」 finds general education courses even though no course is named 通識', () => {
    expect(titles('通識')).toEqual(['哲學概論', '科技與社會', '生活中的物理', '電影欣賞']);
  });

  test('a category such as 人文通識 also counts cross-field courses that include it', () => {
    expect(titles('人文通識')).toEqual(['哲學概論', '科技與社會', '電影欣賞']);
    expect(titles('自然通識課')).toEqual(['生活中的物理']);
  });

  test('上午／下午／晚上 keep courses whose every class starts in that part of the day', () => {
    expect(titles('週三 下午 通識')).toEqual(['哲學概論', '生活中的物理']);
    expect(titles('週三 上午')).toEqual(['科技與社會']);
    expect(titles('晚上 通識')).toEqual(['電影欣賞']);
  });

  test('reads a weekday and a part of the day written together', () => {
    expect(titles('週三下午 通識')).toEqual(['哲學概論', '生活中的物理']);
    expect(titles('星期三下午的通識')).toEqual(['哲學概論', '生活中的物理']);
  });

  test('reads credits and 不要早八', () => {
    expect(titles('通識 2學分')).toEqual(['生活中的物理', '電影欣賞']);
    expect(titles('不要早八 會計學')).toEqual([]);
    expect(titles('不要早八 統計學')).toEqual(['統計學']);
  });

  test('a course name still works together with the new conditions', () => {
    expect(titles('統計學 週三 下午')).toEqual(['統計學']);
    expect(titles('統計學 上午')).toEqual([]);
  });
});

describe('planWithAi searching before changing', () => {
  // 真模型實測：第一輪同時回「設定偏好」與「搜課」，舊程式看到有變更就結束，回覆寫「搜尋中請稍候」卻沒有下文。
  test('still searches when the first reply mixes a change with a search, and uses the final reply', async () => {
    const { generate, value } = input([
      reply([{ type: 'setPreference', freeDays: [1] }, { type: 'searchCourses', query: '金融' }, { type: 'answer', text: '搜尋中，請稍候。' }]),
      reply([{ type: 'setPreference', freeDays: [1] }, { type: 'addToSchedule', course: '900002001' }, { type: 'answer', text: '週一空下來，加了金融科技導論。' }]),
    ]);
    const outcome = await planWithAi(value);
    expect(outcome).toMatchObject({ status: 'planned', calls: 2, answer: '週一空下來，加了金融科技導論。', changes: [{ type: 'setPreference', freeDays: [1] }, { type: 'addToSchedule', key: '1151:900002001' }] });
    expect(generate).toHaveBeenCalledTimes(2);
  });
});

// 2026-11-18 真金鑰實測：主模型四十分鐘內不是 100 秒不回就是 503，輕量模型 1–6 秒就回。
describe('planWithAi falling back to the light model', () => {
  const models = (generate: ReturnType<typeof input>['generate']) => (generate.mock.calls as unknown as [{ model: string; timeoutMs?: number }][]).map(([request]) => request.model);
  const add = reply([{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }]);

  test.each(['timeout', 'server', 'unavailable', 'quota'] as const)('uses the light model when the main one fails with %s, and says so', async (kind) => {
    const { generate, value } = input([new GeminiError(kind), add]);
    expect(await planWithAi(value)).toMatchObject({ status: 'planned', changes: [{ type: 'addToSchedule', key: '1151:900001001' }], fellBack: true });
    expect(models(generate)).toEqual([MODELS.orb, MODELS.light]);
  });

  test('does not say it fell back when the main model answered', async () => {
    const { value } = input([add]);
    expect(await planWithAi(value)).toMatchObject({ status: 'planned', fellBack: false });
  });

  test('waits less for the main model than the general limit, because there is somewhere else to go', async () => {
    const { generate, value } = input([add]);
    await planWithAi(value);
    const [request] = generate.mock.calls[0] as unknown as [{ timeoutMs?: number }];
    expect(request.timeoutMs).toBe(PRIMARY_PATIENCE_MS);
    expect(PRIMARY_PATIENCE_MS).toBeLessThan(GEMINI_TIMEOUT_MS);
  });

  test('stays on the light model for the second call instead of waiting for the main one again', async () => {
    const { generate, value } = input([new GeminiError('timeout'), reply([{ type: 'searchCourses', query: '金融' }]), reply([{ type: 'addToSchedule', course: '900002001' }, { type: 'answer', text: '加了。' }])]);
    expect(await planWithAi(value)).toMatchObject({ status: 'planned', calls: 2, fellBack: true });
    expect(models(generate)).toEqual([MODELS.orb, MODELS.light, MODELS.light]);
  });

  test.each(['invalid-key', 'permission', 'network', 'blocked', 'bad-request'] as const)('does not retry on %s: another model would not help', async (kind) => {
    const { generate, value } = input([new GeminiError(kind)]);
    expect(await planWithAi(value)).toEqual({ status: 'failed', message: new GeminiError(kind).message });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test('reports the light model failure when both fail', async () => {
    const { generate, value } = input([new GeminiError('timeout'), new GeminiError('quota')]);
    expect(await planWithAi(value)).toEqual({ status: 'failed', message: new GeminiError('quota').message });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  test('a model chosen by the caller is used as is, without a fallback', async () => {
    const { generate, value } = input([new GeminiError('timeout')], { model: MODELS.light });
    expect(await planWithAi(value)).toMatchObject({ status: 'failed' });
    expect(models(generate)).toEqual([MODELS.light]);
  });
});

// 2026-11-18 獨立審查＋裁判成立的項目。
describe('aiSearch tolerates how a model actually writes the query', () => {
  const row = (code: string, title: string, subTime: string, extra: Record<string, unknown> = {}): Course => {
    const { course } = rowToCourse(officialRow({ subNum: code, subNam: title, subTime, ...extra }), { year: 115, semester: 1 });
    if (!course) throw new Error('rejected');
    return course;
  };
  const list = [
    row('900021001', '哲學概論', '三D56', { lmtKind: '人文通識' }),
    row('900022001', '生活中的物理', '三56', { lmtKind: '自然通識', subPoint: '2.0' }),
    row('900023001', '晨間瑜珈', '一12', { lmtKind: '人文通識', subPoint: '2.0' }),
    row('900024001', '統計學', '三D56'),
  ];
  const titles = (query: string) => aiSearch(list, query).map(({ title }) => title);

  // 實際資料：「通識2學分」0 筆，「通識 2學分」44 筆。
  test.each([
    ['通識2學分', '通識 2學分'],
    ['週三下午通識2學分', '週三 下午 通識 2學分'],
    ['不要早八的通識', '不要早八 通識'],
    ['2學分的通識', '2學分 通識'],
  ])('conditions written together (%s) mean the same as spaced (%s)', (glued, spaced) => {
    expect(titles(spaced).length).toBeGreaterThan(0);
    expect(titles(glued)).toEqual(titles(spaced));
  });

  // 實際資料：「週三,下午,通識」0 筆，空白分開 29 筆。
  test.each(['週三,下午,通識', '通識，週三　下午', '週三、下午 通識', '週三/下午/通識', '週三；下午；通識'])('punctuation separates conditions like a space does (%s)', (query) => {
    expect(titles(query)).toEqual(titles('週三 下午 通識'));
    expect(titles(query)).toEqual(['哲學概論', '生活中的物理']);
  });
});

describe('planWithAi search results sent to the model', () => {
  const section = (index: number, title: string) => {
    const { course } = rowToCourse(officialRow({ subNum: `9001${String(index).padStart(2, '0')}001`, subNam: title, subTime: '一234' }), { year: 115, semester: 1 });
    if (!course) throw new Error('rejected');
    return course;
  };
  // 實際資料：「週三下午 通識」29 筆，前 20 筆被大學英文 10 個班、國文 3 個班佔掉，9 門課模型根本看不到。
  test('gives every different course a place before extra sections of the same course', async () => {
    const many = [...Array.from({ length: 25 }, (_, index) => section(index, '大學英文（一）')), section(30, '哲學概論'), section(31, '科技與社會'), section(32, '電影欣賞')];
    const manyCatalog = new Map(many.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
    const { generate, value } = input([reply([{ type: 'searchCourses', query: '週一' }]), reply([{ type: 'answer', text: '好。' }])], { courses: many, catalog: manyCatalog });
    await planWithAi(value);
    const [second] = generate.mock.calls[1] as unknown as [{ user: string }];
    const sent = (JSON.parse(second.user) as { searchResults: { courses: { title: string }[] }[] }).searchResults[0]!.courses.map(({ title }) => title);
    expect(sent).toHaveLength(20);
    expect(sent.filter((title) => title !== '大學英文（一）')).toEqual(['哲學概論', '科技與社會', '電影欣賞']);
    // 原本的先後順序不變：同一門課的班排在前面，其他課在後面。
    expect(sent.slice(0, 17).every((title) => title === '大學英文（一）')).toBe(true);
  });

  test('keeps every result when there are 20 or fewer', async () => {
    const few = Array.from({ length: 12 }, (_, index) => section(index, '大學英文（一）'));
    const fewCatalog = new Map(few.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
    const { generate, value } = input([reply([{ type: 'searchCourses', query: '週一' }]), reply([{ type: 'answer', text: '好。' }])], { courses: few, catalog: fewCatalog });
    await planWithAi(value);
    const [second] = generate.mock.calls[1] as unknown as [{ user: string }];
    expect((JSON.parse(second.user) as { searchResults: { courses: unknown[] }[] }).searchResults[0]!.courses).toHaveLength(12);
  });
});

describe('planWithAi fallback details', () => {
  const requests = (generate: ReturnType<typeof input>['generate']) => (generate.mock.calls as unknown as [{ model: string; timeoutMs?: number }][]).map(([request]) => request);

  test('the light model gets the general waiting limit, not the short one', async () => {
    const { generate, value } = input([new GeminiError('timeout'), reply([{ type: 'answer', text: '好。' }])]);
    await planWithAi(value);
    expect(requests(generate)[1]).toMatchObject({ model: MODELS.light });
    expect(requests(generate)[1]!.timeoutMs).toBeUndefined();
  });

  test('falls back in the middle when the main model answers first and is busy for the second call', async () => {
    const { generate, value } = input([reply([{ type: 'searchCourses', query: '金融' }]), new GeminiError('server'), reply([{ type: 'addToSchedule', course: '900002001' }, { type: 'answer', text: '加了。' }])]);
    expect(await planWithAi(value)).toMatchObject({ status: 'planned', calls: 2, fellBack: true, changes: [{ type: 'addToSchedule', key: '1151:900002001' }] });
    expect(requests(generate).map(({ model }) => model)).toEqual([MODELS.orb, MODELS.orb, MODELS.light]);
  });
});
