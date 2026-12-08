import { applyAiChangeSet, createPlannerState, rowToCourse, toScheduleCourse, type Course } from '@campusward/engine';
import { describe, expect, test } from 'vitest';
import snapshot from '../../../../data/snapshots/1151/courses.json' with { type: 'json' };
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { pickDemoBatch, pickDemoClash, pickDemoCourse } from './demo.ts';

const courseOf = (code: string, title: string, subTime: string, lmtKind = '', subPoint = '3.0'): Course => {
  const { course } = rowToCourse(officialRow({ subNum: code, subNam: title, subTime, lmtKind, subPoint }), { year: 115, semester: 1 });
  if (!course) throw new Error('rejected');
  return course;
};
const catalogOf = (courses: readonly Course[]) => new Map(courses.map((course) => [toScheduleCourse(course).key, toScheduleCourse(course)]));
const entriesOf = (keys: string[], catalog: ReturnType<typeof catalogOf>) => keys.map((key) => ({ course: catalog.get(key)!, item: { key, locked: false, status: 'planned' as const, attendance: 'sync' as const } }));

describe('pickDemoCourse', () => {
  test('picks a course by its general-education field, not by the word 通識 in the title', () => {
    const courses = [courseOf('900001001', '通識講座導論', '一234'), courseOf('900002001', '哲學與人生', '三D56', '人文通識')];
    expect(pickDemoCourse(courses, catalogOf(courses), [])).toBe('1151:900002001');
  });

  test('skips general-education courses that would clash or are already scheduled', () => {
    const courses = [
      courseOf('900001001', '統計學', '三D56'),
      courseOf('900002001', '哲學與人生', '三D5', '人文通識'),
      courseOf('900003001', '藝術欣賞', '四34', '人文通識'),
      courseOf('900004001', '生命科學', '五34', '自然通識'),
    ];
    const catalog = catalogOf(courses);
    expect(pickDemoCourse(courses, catalog, entriesOf(['1151:900001001', '1151:900003001'], catalog))).toBe('1151:900004001');
  });

  test('respects freeDays, noEarly, and maximumCredits', () => {
    const courses = [
      courseOf('900001001', '週五通識', '五34', '人文通識', '2.0'),
      courseOf('900002001', '早八通識', '二12', '人文通識', '2.0'),
      courseOf('900003001', '三學分通識', '三34', '人文通識', '3.0'),
      courseOf('900004001', '剛剛好通識', '四34', '自然通識', '2.0'),
      courseOf('900005001', '已排必修', '一234', '', '3.0'),
    ];
    const catalog = catalogOf(courses);
    const entries = entriesOf(['1151:900005001'], catalog);
    expect(pickDemoCourse(courses, catalog, entries, { freeDays: [5], noEarly: true, maximumCredits: 5 })).toBe('1151:900004001');
  });

  test('returns nothing when no general-education course fits', () => {
    const courses = [courseOf('900001001', '統計學', '一234')];
    expect(pickDemoCourse(courses, catalogOf(courses), [])).toBeUndefined();
  });

  test('on the real 115-1 snapshot, the demo respects freeDays and noEarly and is accepted by the engine', () => {
    const courses = snapshot as unknown as Course[];
    const catalog = catalogOf(courses);
    const pick = pickDemoCourse(courses, catalog, [], { freeDays: [5], noEarly: true, maximumCredits: 25 });
    expect(pick).toBeDefined();
    const picked = catalog.get(pick!)!;
    expect(picked.official?.generalEducation).toBeTruthy();
    expect(picked.meetings.every(({ day }) => day !== 5)).toBe(true);
    const base = createPlannerState();
    const state = { ...base, preferences: { ...base.preferences, freeDays: [5], noEarly: true } };
    const result = applyAiChangeSet(state, [{ type: 'addToSchedule', key: pick! }], catalog, { profile: {}, maximumCredits: 25 });
    expect(result.status).toBe('applied');
  });
});

describe('pickDemoClash', () => {
  test('picks one clashing course against an existing timetable and the engine rejects it', () => {
    const courses = [
      courseOf('900001001', '統計學', '一234'),
      courseOf('900002001', '會計學', '一34'),
      courseOf('900003001', '哲學與人生', '三D56', '人文通識'),
    ];
    const catalog = catalogOf(courses);
    const entries = entriesOf(['1151:900001001'], catalog);
    const clash = pickDemoClash(courses, catalog, entries);
    expect(clash).toEqual({ keys: ['1151:900002001'], clashWith: '1151:900001001' });
    const state = createPlannerState();
    state.plans[0]!.items.push({ key: '1151:900001001', locked: false, status: 'planned', attendance: 'sync' });
    const result = applyAiChangeSet(state, clash!.keys.map((key) => ({ type: 'addToSchedule', key })), catalog, { profile: {} });
    expect(result.status).toBe('rejected');
  });

  test('picks two mutually clashing courses on an empty timetable and the engine rejects them', () => {
    const courses = [
      courseOf('900001001', '統計學', '一234'),
      courseOf('900002001', '會計學', '一34'),
      courseOf('900003001', '哲學與人生', '三D56', '人文通識'),
    ];
    const catalog = catalogOf(courses);
    const clash = pickDemoClash(courses, catalog, []);
    expect(clash?.keys).toHaveLength(2);
    const result = applyAiChangeSet(createPlannerState(), clash!.keys.map((key) => ({ type: 'addToSchedule', key })), catalog, { profile: {} });
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') {
      expect(result.violations.some((v) => v.code === 'weekly-conflict')).toBe(true);
    }
  });

  test('works dynamically on the real 115-1 snapshot', () => {
    const courses = snapshot as unknown as Course[];
    const catalog = catalogOf(courses);
    const clash = pickDemoClash(courses, catalog, []);
    expect(clash?.keys).toHaveLength(2);
    const result = applyAiChangeSet(createPlannerState(), clash!.keys.map((key) => ({ type: 'addToSchedule', key })), catalog, { profile: {} });
    expect(result.status).toBe('rejected');
    if (result.status === 'rejected') {
      expect(result.violations.some((v) => v.code === 'weekly-conflict')).toBe(true);
    }
  });
});

describe('pickDemoBatch', () => {
  test('picks 2 non-clashing courses respecting freeDays, noEarly, maximumCredits and distinct titles', () => {
    const courses = [
      courseOf('900001001', '週五通識', '五34', '人文通識', '2.0'),
      courseOf('900002001', '早八通識', '一12', '人文通識', '2.0'),
      courseOf('900003001', '哲學與人生', '二34', '人文通識', '2.0'),
      courseOf('900003011', '哲學與人生', '三34', '人文通識', '2.0'),
      courseOf('900004001', '衝突通識', '二34', '社會通識', '2.0'),
      courseOf('900005001', '自然探索', '四D5', '自然通識', '2.0'),
    ];
    const catalog = catalogOf(courses);
    const picks = pickDemoBatch(courses, catalog, [], 2, { freeDays: [5], noEarly: true, maximumCredits: 4 });
    expect(picks).toEqual(['1151:900003001', '1151:900005001']);
  });

  test('on the real 115-1 snapshot, picks 2 non-clashing courses accepted in one batch', () => {
    const courses = snapshot as unknown as Course[];
    const catalog = catalogOf(courses);
    const picks = pickDemoBatch(courses, catalog, [], 2, { freeDays: [5], noEarly: true, maximumCredits: 25 });
    expect(picks).toHaveLength(2);
    const base = createPlannerState();
    const state = { ...base, preferences: { ...base.preferences, freeDays: [5], noEarly: true } };
    const result = applyAiChangeSet(state, picks.map((key) => ({ type: 'addToSchedule', key })), catalog, { profile: {}, maximumCredits: 25 });
    expect(result.status).toBe('applied');
  });
});

test('pickDemoCourse skips another section of a course title already in the timetable', () => {
  const courses = [
    courseOf('900001001', '哲學與人生', '二34', '人文通識'),
    courseOf('900001011', '哲學與人生', '三34', '人文通識'),
    courseOf('900002001', '自然探索', '四34', '自然通識'),
  ];
  const catalog = catalogOf(courses);
  const existing = [{ course: catalog.get('1151:900001001')!, item: { key: '1151:900001001', locked: false, status: 'planned' as const, attendance: 'sync' as const } }];
  expect(pickDemoCourse(courses, catalog, existing)).toBe('1151:900002001');
});
