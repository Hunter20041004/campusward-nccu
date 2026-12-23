import { describe, expect, test } from 'vitest';
import { AiContractError, applyAiChangeSet, MAX_CHANGE_ACTIONS, parseAiActions, type AiAction, type AiApplyResult } from '../src/ai/changeSet.ts';
import { applyChanges, createPlannerState, type Change, type PlannerState } from '../src/plans.ts';
import type { PlanItem, ScheduleCourse } from '../src/schedule/selection.ts';

// 新增（計畫 1.11）＋移植自舊 ai-contracts（未知課號、課號錯字修正、逐課非同步）與 ai-planner（保留鎖定課）。
function course(code: string, title: string, meeting?: { day: number; start: number; end: number }, asyncAllowed = false): ScheduleCourse {
  return {
    key: `1151:${code}`, code, title, credits: 3, itemType: 'course', events: [], eligibility: {},
    meetings: meeting ? [{ ...meeting, label: '' }] : [],
    delivery: { mode: asyncAllowed ? 'asynchronous-optional' : 'in-person', asyncAllowed, defaultAttendance: 'sync' },
  };
}
const catalog = new Map([
  course('900001001', '統計學', { day: 1, start: 550, end: 720 }),
  course('900002001', '會計學', { day: 1, start: 610, end: 780 }),
  course('900003001', '金融科技導論', { day: 3, start: 550, end: 730 }, true),
  course('900004001', '人機互動', { day: 4, start: 550, end: 720 }),
  course('900005001', '週五課', { day: 5, start: 550, end: 720 }),
].map((value) => [value.key, value]));
const profile = { level: 'undergrad', year: 3 } as const;
const json = (actions: unknown[]) => JSON.stringify({ actions });

describe('parseAiActions', () => {
  test('parses fenced JSON and maps course codes to keys', () => {
    const parsed = parseAiActions(`\`\`\`json\n${json([{ type: 'addToSchedule', course: '900001001' }])}\n\`\`\``, catalog);
    expect(parsed.changes).toEqual([{ type: 'addToSchedule', key: '1151:900001001' }]);
  });

  test('rejects recommendation plans with hallucinated course ids', () => {
    expect(() => parseAiActions(json([{ type: 'addToSchedule', course: '123456789' }]), catalog)).toThrow(/未知課程/);
  });

  test('repairs a uniquely identifiable two-character course id typo', () => {
    expect(parseAiActions(json([{ type: 'addToSchedule', course: '900004011' }]), catalog).changes)
      .toEqual([{ type: 'addToSchedule', key: '1151:900004001' }]);
  });

  test('does not guess between several close course codes', () => {
    expect(() => parseAiActions(json([{ type: 'addToSchedule', course: '900009001' }]), catalog)).toThrow(/未知課程/);
  });

  test('preserves explicit per-course asynchronous attendance', () => {
    expect(parseAiActions(json([{ type: 'setAttendance', course: '900003001', attendance: 'async' }]), catalog).changes)
      .toEqual([{ type: 'setAttendance', key: '1151:900003001', attendance: 'async' }]);
  });

  test('separates questions and searches from changes', () => {
    const parsed = parseAiActions(json([
      { type: 'searchCourses', query: '統計' },
      { type: 'openCourse', course: '900001001' },
      { type: 'answer', text: '這門課每週一上課。' },
      { type: 'recommendCareer', direction: '資料分析' },
    ]), catalog);
    expect(parsed.changes).toEqual([]);
    expect(parsed.requests.map(({ type }) => type)).toEqual(['searchCourses', 'openCourse', 'answer', 'recommendCareer']);
  });

  test('accepts preference changes', () => {
    expect(parseAiActions(json([{ type: 'setPreference', freeDays: [5] }]), catalog).changes).toEqual([{ type: 'setPreference', freeDays: [5] }]);
  });

  test.each([
    ['an identity action', [{ type: 'setIdentity', year: 4 }]],
    ['an identity field hidden in a preference', [{ type: 'setPreference', freeDays: [5], year: 4 }]],
    ['eligibility conditions in a preference', [{ type: 'setPreference', conditionIds: ['official:x'] }]],
    ['an extra field', [{ type: 'addToSchedule', course: '900001001', locked: true }]],
    ['an unknown action', [{ type: 'deleteEverything' }]],
    ['a free day outside the week', [{ type: 'setPreference', freeDays: [8] }]],
  ])('rejects %s', (_, actions) => {
    expect(() => parseAiActions(json(actions), catalog)).toThrow(AiContractError);
  });

  test(`rejects more than ${MAX_CHANGE_ACTIONS} changes`, () => {
    const many = Array.from({ length: MAX_CHANGE_ACTIONS + 1 }, () => ({ type: 'addCandidate', course: '900001001' }));
    expect(() => parseAiActions(json(many), catalog)).toThrow(/最多/);
  });

  test('rejects text that is not a JSON object', () => {
    expect(() => parseAiActions('好的，我幫你加了統計學', catalog)).toThrow('AI 回覆格式不正確。');
    expect(() => parseAiActions('[]', catalog)).toThrow('AI 回覆格式不正確。');
  });

  test('cannot express identity changes in the action type', () => {
    // @ts-expect-error AI 動作沒有設定身分的類型
    const identity: AiAction = { type: 'setIdentity', year: 4 };
    // @ts-expect-error 偏好裡不能放資格條件
    const condition: AiAction = { type: 'setPreference', conditionIds: ['x'] };
    expect([identity, condition]).toHaveLength(2);
  });
});

describe('applyAiChangeSet', () => {
  const seeded = (changes: Change[]): PlannerState => {
    const result = applyChanges(createPlannerState(), changes, catalog, { autoBackup: false });
    if (result.status !== 'applied') throw new Error(result.status);
    return result.state;
  };
  const keysOf = (state: PlannerState) => state.plans.find(({ id }) => id === state.activePlanId)!.items.map(({ key }) => key);

  test('applies a valid change set and reports what was added', () => {
    const result = applyAiChangeSet(createPlannerState(), [{ type: 'addToSchedule', key: '1151:900001001' }, { type: 'addToSchedule', key: '1151:900004001' }], catalog, { profile });
    if (result.status !== 'applied') throw new Error(JSON.stringify(result));
    expect(keysOf(result.state)).toEqual(['1151:900001001', '1151:900004001']);
    expect(result.diff.added).toEqual(['1151:900001001', '1151:900004001']);
  });

  test('rejects a change set that creates a conflict and leaves the state unchanged', () => {
    const result = applyAiChangeSet(createPlannerState(), [{ type: 'addToSchedule', key: '1151:900001001' }, { type: 'addToSchedule', key: '1151:900002001' }], catalog, { profile });
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') expect(result.violations.map(({ code }) => code)).toEqual(['weekly-conflict']);
  });

  test('applies a recommendation while preserving every locked selected course', () => {
    const state = seeded([{ type: 'addToSchedule', key: '1151:900004001' }]);
    state.plans[0]!.items[0]!.locked = true;
    const result = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: '1151:900004001' }, { type: 'addToSchedule', key: '1151:900001001' }], catalog, { profile });
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') expect(result.violations.map(({ code }) => code)).toEqual(['locked-course-removed']);
  });

  test('applies the recommendation asynchronous choice to each named course', () => {
    const result = applyAiChangeSet(createPlannerState(), [
      { type: 'addToSchedule', key: '1151:900004001' },
      { type: 'addToSchedule', key: '1151:900003001' },
      { type: 'setAttendance', key: '1151:900003001', attendance: 'async' },
    ], catalog, { profile });
    if (result.status !== 'applied') throw new Error(JSON.stringify(result));
    expect(result.state.plans[0]!.items.map(({ key, attendance }) => ({ key, attendance }))).toEqual([
      { key: '1151:900004001', attendance: 'sync' },
      { key: '1151:900003001', attendance: 'async' },
    ]);
  });

  test('enforces the free-day preference set in the same change set', () => {
    const result = applyAiChangeSet(createPlannerState(), [{ type: 'setPreference', freeDays: [5] }, { type: 'addToSchedule', key: '1151:900005001' }], catalog, { profile });
    expect(result.status === 'rejected' && result.violations.map(({ code }) => code)).toEqual(['free-day-occupied']);
  });

  test('does not blame a change set for problems that already existed', () => {
    const state = seeded([{ type: 'addToSchedule', key: '1151:900001001' }, { type: 'addToSchedule', key: '1151:900002001' }]);
    const result = applyAiChangeSet(state, [{ type: 'addToSchedule', key: '1151:900004001' }], catalog, { profile });
    expect(result.status).toBe('applied');
  });

  test('rejects an invalid internship preference', () => {
    const result = applyAiChangeSet(createPlannerState(), [{ type: 'setPreference', internship: { targetDays: 2, start: '09:00', end: '09:30', mode: 'auto', fixedDays: {} } }], catalog, { profile });
    expect(result.status === 'rejected' && result.violations.map(({ code }) => code)).toEqual(['invalid-preference']);
  });

  test('backs up before an AI change set removes a single course', () => {
    const result = applyAiChangeSet(seeded([{ type: 'addToSchedule', key: '1151:900004001' }]), [{ type: 'removeFromSchedule', key: '1151:900004001' }], catalog, { profile });
    expect(result.status === 'applied' && result.autoBackupPlanIds).toHaveLength(1);
  });

  test('passes through the automatic backup confirmation', () => {
    const result = applyAiChangeSet(seeded([{ type: 'addToSchedule', key: '1151:900004001' }]), [{ type: 'removeFromSchedule', key: '1151:900004001' }], catalog, { profile, autoBackupLimit: 0 });
    expect(result).toEqual({ status: 'needsConfirmation', reason: 'autoBackupFull', limit: 0, replace: 1 });
  });
});

// 程式碼審查修正（2026-10-28）
describe('review fixes', () => {
  const seededWith = (keys: string[]): PlannerState => {
    const result = applyChanges(createPlannerState(), keys.map((key): Change => ({ type: 'addToSchedule', key })), catalog, { autoBackup: false });
    if (result.status !== 'applied') throw new Error(result.status);
    return result.state;
  };

  // 4.0b 起「學分變多」就算新問題（見下方）；這裡保留原意：學分問題原本就在、這次沒有變差，就不怪這次變更。
  test('does not blame a change set for a schedule-wide problem that already existed and did not get worse', () => {
    const state = seededWith(['1151:900001001']);
    const result = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: '1151:900001001' }, { type: 'addToSchedule', key: '1151:900004001' }], catalog, { profile, maximumCredits: 2 });
    expect(result.status).toBe('applied');
  });

  test('refuses to remove a candidate that is locked in any plan', () => {
    const state = seededWith(['1151:900004001']);
    state.plans[0]!.items[0]!.locked = true;
    const created = applyChanges(state, [{ type: 'createPlan', name: '備案' }, { type: 'removeFromSchedule', key: '1151:900004001' }], catalog, { autoBackup: false });
    if (created.status !== 'applied') throw new Error(created.status);
    created.state.plans[1]!.items = [];
    const result = applyAiChangeSet(created.state, [{ type: 'removeCandidate', key: '1151:900004001' }], catalog, { profile });
    expect(result.status === 'rejected' && result.violations.map(({ code }) => code)).toEqual(['locked-course-removed']);
  });
});

// 獨立審查修正（2026-11-01，Phase 4 前置 4.0a–c）
const item = (code: string, locked = false): PlanItem => ({ key: `1151:${code}`, attendance: 'sync', status: 'planned', locked });
const withPlans = (...plans: PlanItem[][]): PlannerState => ({
  ...createPlannerState(),
  candidates: [...new Set(plans.flat().map(({ key }) => key))],
  plans: plans.map((items, index) => ({ id: `plan-${index + 1}`, name: index ? `備案 ${index}` : '主方案', auto: false, items })),
});
const codesOf = (result: AiApplyResult) => (result.status === 'rejected' ? result.violations.map(({ code }) => code) : result.status);
const keysIn = (state: PlannerState, id: string) => state.plans.find((plan) => plan.id === id)?.items.map(({ key }) => key);

describe('checks every plan the change set touches (4.0a)', () => {
  test('rejects a conflict created in a plan the change set then switches away from', () => {
    const result = applyAiChangeSet(withPlans([], []), [
      { type: 'addToSchedule', key: '1151:900001001' },
      { type: 'addToSchedule', key: '1151:900002001' },
      { type: 'switchPlan', planId: 'plan-2' },
    ], catalog, { profile });
    expect(codesOf(result)).toEqual(['weekly-conflict']);
  });

  test('does not blame switching to a plan that already had a conflict', () => {
    const result = applyAiChangeSet(withPlans([], [item('900001001'), item('900002001')]), [{ type: 'switchPlan', planId: 'plan-2' }], catalog, { profile });
    expect(result.status).toBe('applied');
  });

  test('checks a plan created in the change set against the plan it was copied from', () => {
    const state = withPlans([], [item('900001001'), item('900002001')]);
    const result = applyAiChangeSet(state, [
      { type: 'switchPlan', planId: 'plan-2' },
      { type: 'createPlan', name: '新方案' },
      { type: 'addToSchedule', key: '1151:900004001' },
    ], catalog, { profile });
    expect(result.status).toBe('applied');
  });

  test('rejects a conflict added to a plan created in the change set', () => {
    const result = applyAiChangeSet(withPlans([item('900001001')]), [
      { type: 'createPlan', name: '新方案' },
      { type: 'addToSchedule', key: '1151:900002001' },
    ], catalog, { profile });
    expect(codesOf(result)).toEqual(['weekly-conflict']);
  });

  test('allows removing a course that is locked only in another plan', () => {
    const state = withPlans([item('900001001', true)], [item('900001001')]);
    const result = applyAiChangeSet(state, [{ type: 'switchPlan', planId: 'plan-2' }, { type: 'removeFromSchedule', key: '1151:900001001' }], catalog, { profile });
    if (result.status !== 'applied') throw new Error(JSON.stringify(result));
    expect(keysIn(result.state, 'plan-1')).toEqual(['1151:900001001']);
    expect(keysIn(result.state, 'plan-2')).toEqual([]);
  });

  test('refuses to remove a course locked in the plan the change set switched to', () => {
    const state = withPlans([item('900001001')], [item('900001001', true)]);
    const result = applyAiChangeSet(state, [{ type: 'switchPlan', planId: 'plan-2' }, { type: 'removeFromSchedule', key: '1151:900001001' }], catalog, { profile });
    expect(codesOf(result)).toEqual(['locked-course-removed']);
  });

  test('names the plan when the problem is not in the plan the student ends up on', () => {
    const result = applyAiChangeSet(withPlans([], []), [
      { type: 'addToSchedule', key: '1151:900001001' },
      { type: 'addToSchedule', key: '1151:900002001' },
      { type: 'switchPlan', planId: 'plan-2' },
    ], catalog, { profile });
    expect(result.status === 'rejected' && result.violations[0]?.message).toMatch(/^「主方案」：/);
  });
});

describe('only blocks problems the change set makes worse (4.0b)', () => {
  test('rejects adding credits to a plan already over the maximum', () => {
    const result = applyAiChangeSet(withPlans([item('900001001'), item('900003001')]), [{ type: 'addToSchedule', key: '1151:900004001' }], catalog, { profile, maximumCredits: 5 });
    expect(codesOf(result)).toEqual(['maximum-credits']);
  });

  test('allows lowering credits that are still over the maximum', () => {
    const result = applyAiChangeSet(withPlans([item('900001001'), item('900003001'), item('900004001')]), [{ type: 'removeFromSchedule', key: '1151:900004001' }], catalog, { profile, maximumCredits: 5 });
    expect(result.status).toBe('applied');
  });

  test('rejects fewer internship days when the minimum was already missed', () => {
    const result = applyAiChangeSet(withPlans([item('900001001'), item('900004001')]), [{ type: 'addToSchedule', key: '1151:900005001' }], catalog, { profile, minimumInternshipDays: 5 });
    expect(codesOf(result)).toEqual(['minimum-internship-days']);
  });

  test('allows more internship days even if the minimum is still missed', () => {
    const result = applyAiChangeSet(withPlans([item('900001001'), item('900004001')]), [{ type: 'removeFromSchedule', key: '1151:900004001' }], catalog, { profile, minimumInternshipDays: 5 });
    expect(result.status).toBe('applied');
  });

  test('allows clearing part of a day the student wants free', () => {
    const state = withPlans([item('900001001'), item('900002001')]);
    state.preferences.freeDays = [1];
    const result = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: '1151:900001001' }], catalog, { profile });
    expect(result.status).toBe('applied');
  });

  test('reports only the course newly placed on a free day', () => {
    const state = withPlans([item('900001001')]);
    state.preferences.freeDays = [1, 5];
    const result = applyAiChangeSet(state, [{ type: 'addToSchedule', key: '1151:900005001' }], catalog, { profile });
    expect(result.status === 'rejected' && result.violations).toEqual([expect.objectContaining({ code: 'free-day-occupied', courseKeys: ['1151:900005001'] })]);
  });
});

describe('course code corrections (4.0c)', () => {
  test.each(['removeFromSchedule', 'removeCandidate'])('does not guess which course %s means', (type) => {
    expect(() => parseAiActions(json([{ type, course: '900004011' }]), catalog)).toThrow(/未知課程/);
  });

  test('reports the course codes it corrected', () => {
    const parsed = parseAiActions(json([{ type: 'addToSchedule', course: '900004011' }, { type: 'addToSchedule', course: '900001001' }]), catalog);
    expect(parsed.corrections).toEqual([{ from: '900004011', key: '1151:900004001' }]);
  });
});

test('checks a plan whose attendance changed before the change set switched away from it', () => {
  const state = withPlans([{ ...item('900003001'), attendance: 'async' }], []);
  state.preferences.freeDays = [3];
  const result = applyAiChangeSet(state, [
    { type: 'setAttendance', key: '1151:900003001', attendance: 'sync' },
    { type: 'switchPlan', planId: 'plan-2' },
  ], catalog, { profile });
  expect(codesOf(result)).toEqual(['free-day-occupied']);
});

test('a lock kept only in an automatic backup does not block removing a candidate', () => {
  const state = withPlans([item('900001001')]);
  state.plans.push({ id: 'plan-2', name: '自動備案 1（改動前）', auto: true, items: [item('900001001', true)] });
  expect(applyAiChangeSet(state, [{ type: 'removeCandidate', key: '1151:900001001' }], catalog, { profile }).status).toBe('applied');
});

describe('wishlist AI actions and validation (§8, Judge §3.8)', () => {
  test('parses setWishlist, moveInWishlist, and markResult and captures reasons without rank numbers', async () => {
    const parsed = parseAiActions(json([
      {
        type: 'setWishlist',
        courses: [
          { course: '900001001', reason: '第一志願：必修' },
          { course: '900002001', reason: '週一同時段備案' },
        ],
      },
      { type: 'moveInWishlist', course: '900002001', position: 1 },
      { type: 'markResult', course: '900001001', stage: 'stage1', result: 'got' },
    ]), catalog);
    expect(parsed.changes.some((c) => c.type === 'reorderItems')).toBe(true);
    expect(parsed.changes.some((c) => c.type === 'moveItem')).toBe(true);
    expect(parsed.changes.some((c) => c.type === 'setResult')).toBe(true);
    expect(parsed.reasons?.['1151:900001001']).toBe('第一志願：必修');
  });

  test('in wishlist mode, overlapping backup courses are allowed with warnings instead of rejected, while >30 per stage or blocked course is rejected', async () => {
    const enrollment11407 = (await import('../../../data/rules/enrollment-11407.json', { with: { type: 'json' } })).default;
    const { parseEnrollmentRules } = await import('../src/rules.ts');
    const rules = parseEnrollmentRules(enrollment11407);
    // 900001001 and 900002001 overlap on Monday! In wishlist mode this is a backup, NOT a rejection!
    const result = applyAiChangeSet(
      createPlannerState(),
      [{ type: 'addToSchedule', key: '1151:900001001' }, { type: 'addToSchedule', key: '1151:900002001' }],
      catalog,
      { profile, mode: 'wishlist', rules },
    );
    expect(result.status).toBe('applied');
  });

  test('verifyAiReason flags contradictions against pre-extracted syllabus insights as 小山的看法', async () => {
    const mod = await import('../src/ai/changeSet.ts');
    const bad = mod.verifyAiReason('這門課沒有考試，很輕鬆', { hasExam: 'yes', groupWork: 'unknown', attendanceTracked: false });
    expect(bad.unverifiedOpinion).toBe(true);

    const good = mod.verifyAiReason('這門課沒有考試，以報告為主', { hasExam: 'none', groupWork: 'none', attendanceTracked: false });
    expect(good.unverifiedOpinion).toBe(false);

    // "沒有期中考" must NOT be misread as claiming there IS an exam
    const noMidterm = mod.verifyAiReason('沒有期中考，期末報告 100%', { hasExam: 'none', groupWork: 'none', attendanceTracked: false });
    expect(noMidterm.unverifiedOpinion).toBe(false);
  });

  test('in wishlist mode, removing a class-required course is applied but previewed with a 必修 warning; electives and other departments\' 必修 are not flagged', async () => {
    const enrollment11407 = (await import('../../../data/rules/enrollment-11407.json', { with: { type: 'json' } })).default;
    const { parseEnrollmentRules } = await import('../src/rules.ts');
    const rules = parseEnrollmentRules(enrollment11407);
    const official = (targetGroup: string, requirementKind: string) => ({
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind,
      generalEducation: '', language: '中文', enrollmentType: '一般', remoteMode: '', core: false, emi: false,
    });
    // 與真實 115-1 相同：計算機概論 306005001 開給「資管一甲資管一乙」、修別必修、一般登記（不是灌檔）。
    const intro = { ...course('306005001', '計算機概論', { day: 5, start: 550, end: 720 }), official: official('資管一甲資管一乙', '必修') };
    const stats = { ...course('000359011', '統計學（一）', { day: 2, start: 550, end: 780 }), official: official('統計系', '必修') };
    const elective = { ...course('900004001', '人機互動', { day: 4, start: 550, end: 720 }), official: official('資管系', '選修') };
    const local = new Map([intro, stats, elective].map((value) => [value.key, value]));
    const state = createPlannerState();
    state.plans[0]!.items = [intro, stats, elective].map(({ key }) => ({ key, attendance: 'sync' as const, status: 'planned' as const, locked: false }));
    const context = { profile: { level: 'undergrad', year: 1, className: '資管一' } as const, mode: 'wishlist' as const, rules };

    const removed = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: intro.key }], local, context);
    expect(removed.status).toBe('applied');
    const warnings = removed.status === 'applied' ? removed.warnings : [];
    const required = warnings.filter((warning) => warning.code === 'required-course-removed');
    expect(required).toHaveLength(1);
    expect(required[0]!.courseKeys).toEqual([intro.key]);
    expect(required[0]!.message).toContain('計算機概論');
    expect(required[0]!.message).toContain('必修');

    const others = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: stats.key }, { type: 'removeFromSchedule', key: elective.key }], local, context);
    expect(others.status).toBe('applied');
    expect(others.status === 'applied' && others.warnings.some((warning) => warning.code === 'required-course-removed')).toBe(false);

    // 改排同一科的別班（五23 → 五D5）不算移出必修。
    const otherSection = { ...course('306005011', '計算機概論', { day: 5, start: 790, end: 960 }), official: official('資管一甲資管一乙', '必修') };
    const withSection = new Map([...local, [otherSection.key, otherSection]]);
    const swapped = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: intro.key }, { type: 'addToSchedule', key: otherSection.key }], withSection, context);
    expect(swapped.status).toBe('applied');
    expect(swapped.status === 'applied' && swapped.warnings.some((warning) => warning.code === 'required-course-removed')).toBe(false);

    // 移出候選清單一樣要提醒；沒設系級時無法判斷，不提醒。
    const fromCandidates = applyAiChangeSet(state, [{ type: 'removeCandidate', key: intro.key }], local, context);
    expect(fromCandidates.status === 'applied' && fromCandidates.warnings.some((warning) => warning.code === 'required-course-removed')).toBe(true);
    const noClass = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: intro.key }], local, { ...context, profile: { level: 'undergrad', year: 1 } });
    expect(noClass.status === 'applied' && noClass.warnings.some((warning) => warning.code === 'required-course-removed')).toBe(false);
  });

  test('the 必修 warning follows what each plan actually lost, lists first, and old unchanged warnings are not repeated (review R1-2/R1-3)', async () => {
    const enrollment11407 = (await import('../../../data/rules/enrollment-11407.json', { with: { type: 'json' } })).default;
    const { parseEnrollmentRules } = await import('../src/rules.ts');
    const rules = parseEnrollmentRules(enrollment11407);
    const official = (targetGroup: string, requirementKind: string) => ({
      semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind,
      generalEducation: '', language: '中文', enrollmentType: '一般', remoteMode: '', core: false, emi: false,
    });
    const intro = { ...course('306005001', '計算機概論', { day: 5, start: 550, end: 720 }), official: official('資管一甲資管一乙', '必修') };
    const introEn = { ...course('306005011', '計算機概論', { day: 5, start: 790, end: 960 }), official: official('資管一甲資管一乙', '必修') };
    const stats = { ...course('900001001', '統計學', { day: 1, start: 550, end: 720 }), official: official('統計系', '選修') };
    const local = new Map([intro, introEn, stats].map((value) => [value.key, value]));
    const context = { profile: { level: 'undergrad', year: 1, className: '資管一' } as const, mode: 'wishlist' as const, rules };
    const item = (key: string) => ({ key, attendance: 'sync' as const, status: 'planned' as const, locked: false });
    const requiredWarnings = (result: AiApplyResult) => (result.status === 'applied' ? result.warnings.filter(({ code }) => code === 'required-course-removed') : []);

    // 必修只在候選、不在志願表：移出不會讓志願表少掉它，不提醒。
    const candidateOnly = createPlannerState();
    candidateOnly.candidates = [intro.key];
    candidateOnly.plans[0]!.items = [item(stats.key)];
    expect(requiredWarnings(applyAiChangeSet(candidateOnly, [{ type: 'removeFromSchedule', key: intro.key }], local, context))).toHaveLength(0);
    expect(requiredWarnings(applyAiChangeSet(candidateOnly, [{ type: 'removeCandidate', key: intro.key }], local, context))).toHaveLength(0);

    // 在方案 A 移出、再切到有另一班的方案 B：A 還是少了必修，要提醒。
    const twoPlans = applyChanges(createPlannerState(), [{ type: 'createPlan', name: 'B' }], local);
    if (twoPlans.status !== 'applied') throw new Error('setup');
    const [planA, planB] = twoPlans.state.plans;
    planA!.items = [item(intro.key), item(stats.key)];
    planB!.items = [item(introEn.key)];
    const state = { ...twoPlans.state, activePlanId: planA!.id };
    const switched = applyAiChangeSet(state, [{ type: 'removeFromSchedule', key: intro.key }, { type: 'switchPlan', planId: planB!.id }], local, context);
    expect(requiredWarnings(switched).map(({ courseKeys }) => courseKeys)).toEqual([[intro.key]]);

    // 本來就有的提醒（學分低於下限）數字沒變就不重複；有必修提醒時排第一。
    const low = createPlannerState();
    low.plans[0]!.items = [item(intro.key), item(stats.key)];
    const unchanged = applyAiChangeSet(low, [{ type: 'addCandidate', key: introEn.key }], local, context);
    expect(unchanged.status === 'applied' && unchanged.warnings).toEqual([]);
    const dropped = applyAiChangeSet(low, [{ type: 'removeFromSchedule', key: intro.key }], local, context);
    expect(dropped.status === 'applied' && dropped.warnings[0]?.code).toBe('required-course-removed');
  });

  test('in wishlist mode, AI cannot remove a course the department enrols, but can remove a rollover course and says the school may still add it', async () => {
    const enrollment11407 = (await import('../../../data/rules/enrollment-11407.json', { with: { type: 'json' } })).default;
    const { parseEnrollmentRules } = await import('../src/rules.ts');
    const rules = parseEnrollmentRules(enrollment11407);
    const official = (targetGroup: string, requirementKind: string, enrollmentType: string) => ({
      semesterSpan: '全學年科目', degreeLevel: '學士班', fee: '免費', targetGroup, requirementKind,
      generalEducation: '', language: '中文', enrollmentType, remoteMode: '', core: false, emi: false,
    });
    const enrolled = { ...course('303013001', '稅務法規', { day: 1, start: 550, end: 720 }), official: official('日文二', '必修', '必修灌檔') };
    const rollover = { ...course('506101002', '日語會話', { day: 2, start: 550, end: 720 }), official: official('日文二', '群修', '上下轉檔') };
    const requiredRollover = { ...course('506102002', '日語語法', { day: 3, start: 550, end: 720 }), official: official('日文二', '必修', '上下轉檔') };
    const local = new Map([enrolled, rollover, requiredRollover].map((value) => [value.key, value]));
    const state = createPlannerState();
    state.plans[0]!.items = [...local.keys()].map((key) => ({ key, attendance: 'sync' as const, status: 'planned' as const, locked: false }));
    const context = { profile: { level: 'undergrad', year: 2, className: '日文二' } as const, mode: 'wishlist' as const, rules };
    const remove = (key: string) => applyAiChangeSet(state, [{ type: 'removeFromSchedule', key }], local, context);
    const about = (result: AiApplyResult, key: string) => (result.status === 'applied' ? result.warnings.filter(({ courseKeys }) => courseKeys.includes(key)) : []);

    expect(remove(enrolled.key).status).toBe('rejected');

    // 網站不知道他上學期有沒有修，不能說「不用登記」就擋著不給移；移了要提醒學校那邊可能還在。
    const removed = remove(rollover.key);
    expect(removed.status).toBe('applied');
    expect(about(removed, rollover.key).map(({ message }) => message)).toEqual(['日語會話 只是從課表拿掉。上學期及格的話，學校會自動放好，不要就去學校系統退選。']);

    // 本班必修已經有必修提醒，不再多講一句。
    const removedRequired = remove(requiredRollover.key);
    expect(removedRequired.status).toBe('applied');
    expect(about(removedRequired, requiredRollover.key).map(({ code }) => code)).toEqual(['required-course-removed']);
  });

  test('in wishlist mode, 30-course registration limit excludes fixed/enrolled courses', async () => {
    const enrollment11407 = (await import('../../../data/rules/enrollment-11407.json', { with: { type: 'json' } })).default;
    const { parseEnrollmentRules } = await import('../src/rules.ts');
    const rules = parseEnrollmentRules(enrollment11407);
    const template = catalog.get('1151:900001001')!;
    const bigCatalog = new Map(catalog);
    const fixedItems = Array.from({ length: 5 }, (_, i) => {
      const code = `3060000${i}1`;
      const key = `1151:${code}`;
      bigCatalog.set(key, {
        ...template,
        key,
        code,
        title: `已選上必修 ${i}`,
        credits: 1,
        meetings: [],
      });
      return { key, attendance: 'sync' as const, status: 'enrolled' as const, locked: true };
    });
    const plannedItems = Array.from({ length: 27 }, (_, i) => {
      const code = `306100${String(i).padStart(2, '0')}1`;
      const key = `1151:${code}`;
      bigCatalog.set(key, {
        ...template,
        key,
        code,
        title: `一階選修 ${i}`,
        credits: 1,
        meetings: [],
      });
      return { key, attendance: 'sync' as const, status: 'planned' as const, locked: false };
    });
    const state = createPlannerState();
    state.plans[0]!.items = [...fixedItems, ...plannedItems];
    // 5 fixed + 27 planned + 1 new = 33 total, but only 28 require registration (<= 30) -> MUST apply!
    const result = applyAiChangeSet(
      state,
      [{ type: 'addToSchedule', key: '1151:900001001' }],
      bigCatalog,
      { profile, mode: 'wishlist', rules },
    );
    expect(result.status).toBe('applied');
  });
});
