import { describe, expect, test } from 'vitest';
import enrollment11407 from '../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { parseEnrollmentRules } from '../src/rules.ts';
import type { OfficialFields } from '../src/official/course.ts';
import type { PlanItem, ScheduleCourse, ScheduleEntry } from '../src/schedule/selection.ts';
import {
  addToWishlistLayered,
  buildAddDropGuidance,
  buildRegistrationList,
  buildSlotGroups,
  findWishlistConflicts,
  formatRegistrationShareText,
  layerWishlistOrder,
  moveWishlistItem,
  promoteInSlot,
  simulateWishlist,
} from '../src/wishlist.ts';

const rules = parseEnrollmentRules(enrollment11407);

const OFFICIAL: OfficialFields = {
  semesterSpan: '單學期科目', degreeLevel: '學士班', fee: '免費', targetGroup: '資管一', requirementKind: '必修',
  generalEducation: '', language: '中文', enrollmentType: '一般', remoteMode: '', core: false, emi: false,
};

function makeCourse(opts: {
  code: string;
  title: string;
  credits?: number;
  meetings?: ScheduleCourse['meetings'];
  events?: ScheduleCourse['events'];
  official?: Partial<OfficialFields>;
  restrictionText?: string;
  eligibility?: ScheduleCourse['eligibility'];
}): ScheduleCourse {
  return {
    key: `1151:${opts.code}`,
    code: opts.code,
    title: opts.title,
    teacher: '教師',
    credits: opts.credits ?? 2,
    itemType: 'course',
    meetings: opts.meetings ?? [],
    events: opts.events ?? [],
    delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
    eligibility: opts.eligibility ?? {},
    source: 'official',
    official: { ...OFFICIAL, ...opts.official },
    restrictionText: opts.restrictionText ?? '',
  };
}

function entry(course: ScheduleCourse, item: Partial<PlanItem> = {}): ScheduleEntry {
  return {
    course,
    item: { key: course.key, attendance: 'sync', status: 'planned', locked: false, ...item },
  };
}

const mis1bProfile = { level: 'undergrad' as const, year: 1, className: '資管一乙' };

describe('slot groups & layering (wishlist §4.2–4.3)', () => {
  const geA = makeCourse({ code: '090101001', title: '西歐歷史建築', meetings: [{ day: 3, start: 970, end: 1080, label: '三78' }], official: { requirementKind: '', generalEducation: '人文通識' } });
  const geB = makeCourse({ code: '041089001', title: '近代台灣人物', meetings: [{ day: 3, start: 1030, end: 1140, label: '三8E' }], official: { requirementKind: '', generalEducation: '人文通識' } });
  const geC = makeCourse({ code: '042200001', title: '勞動權益', meetings: [{ day: 3, start: 1090, end: 1140, label: '三E' }], official: { requirementKind: '', generalEducation: '社會通識' } });
  const geThu = makeCourse({ code: '090121001', title: '風土生活', meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }], official: { requirementKind: '', generalEducation: '社會通識' } });

  test('chains transitively overlapping same-stage courses into one slot group (A~B, B~C => {A,B,C})', () => {
    const entries = [entry(geA), entry(geB), entry(geC), entry(geThu)];
    const analysis = buildSlotGroups(entries, rules, { profile: mis1bProfile });
    expect(analysis.slotGroups).toHaveLength(2);
    expect(analysis.slotGroups[0]!.entries.map((e) => e.course.code)).toEqual(['090101001', '041089001', '042200001']);
    expect(analysis.slotGroups[1]!.entries.map((e) => e.course.code)).toEqual(['090121001']);
  });

  test('includes extra practice meetings from restriction notes in slot overlap grouping', () => {
    const prog1 = makeCourse({
      code: '306049001',
      title: '程式設計一',
      meetings: [{ day: 1, start: 850, end: 960, label: '一56' }],
      restrictionText: '實習時間為星期一下午16:10-17:00',
    });
    const mon7 = makeCourse({
      code: '306099001',
      title: '資管選修',
      meetings: [{ day: 1, start: 970, end: 1020, label: '一7' }],
    });
    const analysis = buildSlotGroups([entry(prog1), entry(mon7)], rules, { profile: mis1bProfile });
    expect(analysis.slotGroups).toHaveLength(1);
    expect(analysis.slotGroups[0]!.entries.map((e) => e.course.code)).toEqual(['306049001', '306099001']);
  });

  test('default layering puts all first choices (layer 0) before all backups (layer 1), preserving within-layer order', () => {
    // Current order: geA (Wed #1), geB (Wed #2), geThu (Thu #1), geC (Wed #3)
    const catalog = new Map([geA, geB, geC, geThu].map((c) => [c.key, c]));
    const items = [geA, geB, geThu, geC].map((c) => entry(c).item);
    const layered = layerWishlistOrder(items, catalog, rules, { profile: mis1bProfile });
    expect(layered.map((i) => i.key)).toEqual([geA.key, geThu.key, geB.key, geC.key]);
  });

  test('promoteInSlot promotes a backup to first choice of its slot group', () => {
    const catalog = new Map([geA, geB, geThu].map((c) => [c.key, c]));
    const items = [geA, geThu, geB].map((c) => entry(c).item);
    const promoted = promoteInSlot(items, geB.key, catalog, rules, { profile: mis1bProfile });
    expect(promoted.map((i) => i.key)).toEqual([geB.key, geA.key, geThu.key]);
  });

  test('moveWishlistItem reorders cleanly and addToWishlistLayered places backup in layer 1', () => {
    const catalog = new Map([geA, geB, geThu].map((c) => [c.key, c]));
    const base = [geA, geThu].map((c) => entry(c).item);
    const moved = moveWishlistItem(base, geThu.key, 0);
    expect(moved.map((i) => i.key)).toEqual([geThu.key, geA.key]);

    const added = addToWishlistLayered(base, geB, catalog, rules, { profile: mis1bProfile });
    expect(added.map((i) => i.key)).toEqual([geA.key, geThu.key, geB.key]);
  });

  test('distinguishes same-subject (same title AND same 6-digit prefix) from duplicate-title repeat course', () => {
    const progA = makeCourse({ code: '306049001', title: '程式設計一', meetings: [{ day: 1, start: 850, end: 960, label: '一56' }] });
    const progB = makeCourse({ code: '306049011', title: '程式設計一', meetings: [{ day: 2, start: 550, end: 660, label: '二23' }], official: { language: '英文' } });
    const dupDiffCode = makeCourse({ code: '703049001', title: '程式設計一', meetings: [{ day: 4, start: 550, end: 660, label: '四23' }] });
    const analysis = buildSlotGroups([entry(progA), entry(progB), entry(dupDiffCode)], rules, { profile: mis1bProfile });
    expect(analysis.sameSubjectGroups).toHaveLength(1);
    expect(analysis.sameSubjectGroups[0]!.entries.map((e) => e.course.code)).toEqual(['306049001', '306049011']);
    expect(analysis.duplicateTitleWarnings).toHaveLength(1);
  });
});

describe('simulateWishlist (official rules, NOT probability, §4.5)', () => {
  const autoAcc = makeCourse({
    code: '000314071', title: '初級會計學（一）', credits: 3,
    meetings: [{ day: 3, start: 550, end: 720, label: '三234' }],
    official: { enrollmentType: '分派', targetGroup: '會計系' },
    restrictionText: '資管一乙，第一堂課請務必出席。',
  });
  const stage1ClashAuto = makeCourse({
    code: '306088001', title: '系統分析', credits: 3,
    meetings: [{ day: 3, start: 610, end: 720, label: '三34' }],
  });
  const stage2First = makeCourse({
    code: '090101001', title: '西歐歷史建築', credits: 2,
    meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }],
    official: { requirementKind: '', generalEducation: '人文通識' },
  });
  const stage1BackupSameSlot = makeCourse({
    code: '306077001', title: '電子商務', credits: 3,
    meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }],
  });

  test('Stage 1 always distributes before Stage 2 (J3) and auto-enrolled is reserved first (J4)', () => {
    // Student put Stage 2 GE ahead of Stage 1 professional course in same slot!
    const entries = [entry(autoAcc), entry(stage1ClashAuto), entry(stage2First), entry(stage1BackupSameSlot)];
    const sim = simulateWishlist(entries, mis1bProfile, rules, { phase: 'prep' });
    // autoAcc gets in; stage1ClashAuto fails against autoAcc; stage1BackupSameSlot distributes BEFORE stage2First!
    expect(sim.got.map((e) => e.course.code)).toEqual(['000314071', '306077001']);
    expect(sim.rejected[stage1ClashAuto.key]?.reason).toContain('初級會計學');
    expect(sim.rejected[stage2First.key]?.reason).toContain('電子商務');
    expect(sim.warnings.some((w) => w.kind === 'auto-clash')).toBe(true);
    expect(sim.warnings.some((w) => w.kind === 'stage2-before-stage1')).toBe(true);
  });

  test('enforces official general-education distribution cap (3 max for general+college) and PE cap (1)', () => {
    const ges = [1, 2, 3, 4].map((n) => makeCourse({
      code: `04100${n}001`, title: `通識${n}`, credits: 2,
      meetings: [{ day: n, start: 970, end: 1080, label: `週${n}78` }],
      official: { requirementKind: '', generalEducation: '人文通識' },
    }));
    const sim = simulateWishlist(ges.map((c) => entry(c)), mis1bProfile, rules, { phase: 'prep' });
    expect(sim.got).toHaveLength(3);
    expect(sim.rejected[ges[3]!.key]?.reason).toContain('最多分發 3 門');
  });

  test('in res/add phase, unmarked courses are 待確認 and do NOT count toward actual credits', () => {
    const c1 = makeCourse({ code: '306049001', title: '程式設計一', credits: 2, meetings: [{ day: 1, start: 850, end: 960, label: '一56' }] });
    const c2 = makeCourse({ code: '306005001', title: '計算機概論', credits: 2, meetings: [{ day: 5, start: 550, end: 660, label: '五23' }] });
    const sim = simulateWishlist(
      [entry(autoAcc), entry(c1, { result: 'got' }), entry(c2)],
      mis1bProfile,
      rules,
      { phase: 'res' },
    );
    expect(sim.credits).toBe(5); // autoAcc (3) + c1 got (2); c2 unmarked excluded
    expect(sim.rejected[c2.key]?.reason).toBe('待確認');
  });
});

describe('buildRegistrationList & Stage 1 → Stage 2 recalculation (§4.6, §5)', () => {
  const s1a = makeCourse({ code: '306049001', title: '程式設計一', meetings: [{ day: 1, start: 850, end: 960, label: '一56' }] });
  const s1b = makeCourse({ code: '306005001', title: '計算機概論', meetings: [{ day: 5, start: 550, end: 660, label: '五23' }] });
  const s2ClashS1a = makeCourse({ code: '090101001', title: '週一下午通識', meetings: [{ day: 1, start: 850, end: 960, label: '一56' }], official: { requirementKind: '', generalEducation: '人文通識' } });
  const s2Free = makeCourse({ code: '090121001', title: '風土生活', meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }], official: { requirementKind: '', generalEducation: '社會通識' } });

  test('computes non-duplicate dynamic rank gaps (10 for ≤9 courses, floor(99/N) for >9)', () => {
    const many = Array.from({ length: 15 }, (_, i) => entry(makeCourse({
      code: `306${String(i + 1).padStart(3, '0')}001`,
      title: `專業課${i + 1}`,
      meetings: [{ day: (i % 5) + 1, start: 490, end: 540, label: '1' }],
    })));
    const list = buildRegistrationList(many, 1, mis1bProfile, rules, { phase: 's1' });
    const ranks = list.items.map((item) => item.rank);
    expect(new Set(ranks).size).toBe(15);
    expect(ranks[0]).toBe(6); // floor(99/15) = 6
    expect(ranks[14]).toBe(90);
    expect(Math.max(...ranks)).toBeLessThanOrEqual(99);
  });

  test('after marking Stage 1 results: lost s1 course moves into Stage 2 list, and s2 backup for won s1 slot is omitted with reason', () => {
    const entries = [
      entry(s1a, { stage1Result: 'got' }),
      entry(s1b, { stage1Result: 'lost' }),
      entry(s2ClashS1a),
      entry(s2Free),
    ];
    const list2 = buildRegistrationList(entries, 2, mis1bProfile, rules, { phase: 's2' });
    expect(list2.items.map((i) => i.entry.course.code)).toEqual(['306005001', '090121001']);
    expect(list2.readdedFromStage1.map((e) => e.course.code)).toEqual(['306005001']);
    expect(list2.omitted).toHaveLength(1);
    expect(list2.omitted[0]!.reason).toContain('程式設計一');
  });

  test('a lost Stage 1 course that clashes with a won Stage 1 course is omitted and NOT reported as re-added', () => {
    const backupOfWon = makeCourse({ code: '000218001', title: '總體經濟學', meetings: [{ day: 5, start: 550, end: 720, label: '五234' }] });
    const entries = [
      entry(s1b, { stage1Result: 'got' }),
      entry(backupOfWon, { stage1Result: 'lost' }),
      entry(s2Free),
    ];
    const list2 = buildRegistrationList(entries, 2, mis1bProfile, rules, { phase: 's2' });
    expect(list2.items.map((i) => i.entry.course.code)).toEqual(['090121001']);
    expect(list2.omitted.map((o) => o.entry.course.code)).toEqual(['000218001']);
    expect(list2.readdedFromStage1).toEqual([]);
  });

  test('mixed: one lost Stage 1 course is omitted (clash), another lost one is re-added', () => {
    const backupOfWon = makeCourse({ code: '000218001', title: '總體經濟學', meetings: [{ day: 5, start: 550, end: 720, label: '五234' }] });
    const freeLost = makeCourse({ code: '000348001', title: '管理學', meetings: [{ day: 2, start: 550, end: 720, label: '二234' }] });
    const entries = [
      entry(s1b, { stage1Result: 'got' }),
      entry(backupOfWon, { stage1Result: 'lost' }),
      entry(freeLost, { stage1Result: 'lost' }),
    ];
    const list2 = buildRegistrationList(entries, 2, mis1bProfile, rules, { phase: 's2' });
    expect(list2.readdedFromStage1.map((e) => e.course.code)).toEqual(['000348001']);
    expect(list2.omitted.map((o) => o.entry.course.code)).toEqual(['000218001']);
  });

  test('when Stage 1 results are NOT marked, Stage 2 keeps course with conditional note', () => {
    const entries = [entry(s1a), entry(s2ClashS1a), entry(s2Free)];
    const list2 = buildRegistrationList(entries, 2, mis1bProfile, rules, { phase: 's2' });
    expect(list2.items.map((i) => i.entry.course.code)).toEqual(['090101001', '090121001']);
    expect(list2.items[0]!.conditionalNote).toContain('程式設計一');
    const text = formatRegistrationShareText(list2, 2, '115-2');
    expect(text).toContain('090101001');
    expect(text).toContain('10');
  });
});

describe('wishlist-aware conflicts & add-drop guidance (§4.7, §9)', () => {
  const autoAcc = makeCourse({
    code: '000314071', title: '初級會計學（一）',
    meetings: [{ day: 3, start: 550, end: 720, label: '三234' }],
    official: { enrollmentType: '分派', targetGroup: '會計系' },
    restrictionText: '資管一乙',
  });
  const ge1 = makeCourse({ code: '090101001', title: '西歐歷史建築', meetings: [{ day: 3, start: 970, end: 1080, label: '三78' }], official: { requirementKind: '', generalEducation: '人文通識' } });
  const ge2 = makeCourse({ code: '041089001', title: '近代台灣人物', meetings: [{ day: 3, start: 970, end: 1080, label: '三78' }], official: { requirementKind: '', generalEducation: '人文通識' } });
  const clashAuto = makeCourse({ code: '306088001', title: '系統分析', meetings: [{ day: 3, start: 610, end: 720, label: '三34' }] });

  test('does NOT report same-stage wishlist backups as conflicts, ONLY reports clash with auto-enrolled', () => {
    const onlyBackups = findWishlistConflicts([entry(ge1), entry(ge2)], mis1bProfile, rules);
    expect(onlyBackups).toEqual([]);

    const withAutoClash = findWishlistConflicts([entry(autoAcc), entry(clashAuto)], mis1bProfile, rules);
    expect(withAutoClash).toHaveLength(1);
    expect(withAutoClash[0]!.message).toContain('初級會計學');
  });

  test('buildAddDropGuidance gives retention/non-retention instructions for backup-won + first-choice-waitlisted', () => {
    const guidance = buildAddDropGuidance(
      [entry(ge1, { result: 'wait' }), entry(ge2, { result: 'got' })],
      mis1bProfile,
      rules,
    );
    expect(guidance.cards).toHaveLength(1);
    expect(guidance.cards[0]!.situation).toBe('backup-won');
    expect(guidance.cards[0]!.advice).toContain('不保留');
    expect(guidance.cards[0]!.advice).toContain('保留');
    expect(guidance.commonReminders.some((r) => r.includes('不保留'))).toBe(true);
  });

  test('buildAddDropGuidance recommends deleting waitlisted backup when first choice won, and flags non-overlapping waitlisted course', () => {
    const soloWait = makeCourse({ code: '090121001', title: '風土生活', meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }], official: { requirementKind: '', generalEducation: '社會通識' } });
    const guidance = buildAddDropGuidance(
      [entry(ge1, { result: 'got' }), entry(ge2, { result: 'wait' }), entry(soloWait, { result: 'wait' })],
      mis1bProfile,
      rules,
    );
    const wonCard = guidance.cards.find((c) => c.situation === 'first-won');
    expect(wonCard?.advice).toContain('50 科');
    const freeWait = guidance.cards.find((c) => c.situation === 'unconflicted-wait');
    expect(freeWait?.advice).toContain('自動補上');
  });

  test('simulateWishlist in s2 clears rejected for retried Stage 1 lost course and respects interleaved priority', () => {
    const s1Lost = makeCourse({ code: '306049001', title: '程式設計一', meetings: [{ day: 3, start: 970, end: 1080, label: '三78' }] });
    // ge1 (Stage 2) placed BEFORE s1Lost (Stage 1 lost) -> ge1 must win over s1Lost in Stage 2!
    const simInterleaved = simulateWishlist(
      [entry(ge1), entry(s1Lost, { stage1Result: 'lost' })],
      mis1bProfile,
      rules,
      { phase: 's2' },
    );
    expect(simInterleaved.got.map((e) => e.course.code)).toContain('090101001');
    expect(simInterleaved.rejected[s1Lost.key]).toBeDefined();

    // When s1Lost succeeds in Stage 2 (no conflict), it must NOT remain in sim.rejected!
    const soloLost = makeCourse({ code: '306049001', title: '程式設計一', meetings: [{ day: 1, start: 850, end: 960, label: '一56' }] });
    const simRetried = simulateWishlist(
      [entry(soloLost, { stage1Result: 'lost' })],
      mis1bProfile,
      rules,
      { phase: 's2' },
    );
    expect(simRetried.got.map((e) => e.course.code)).toContain('306049001');
    expect(simRetried.rejected[soloLost.key]).toBeUndefined();
  });

  test('buildAddDropGuidance handles cross-stage same-slot backup-won, dropped-only slots, and first-lost backup-won', () => {
    const s1Backup = makeCourse({ code: '306099001', title: '資料結構', meetings: [{ day: 3, start: 970, end: 1080, label: '三78' }] });
    // Stage 2 GE (wait) ranked BEFORE Stage 1 backup (got) in same slot
    const crossStage = buildAddDropGuidance(
      [entry(ge1, { result: 'wait' }), entry(s1Backup, { result: 'got' })],
      mis1bProfile,
      rules,
    );
    expect(crossStage.cards).toHaveLength(1);
    expect(crossStage.cards[0]!.situation).toBe('backup-won');
    expect(crossStage.cards[0]!.advice).toContain('資料結構');
    expect(crossStage.cards[0]!.advice).toContain('不保留');

    // First choice lost, backup won -> still produces a card (first-won / backup-won settled) instead of vanishing
    const firstLostBackupWon = buildAddDropGuidance(
      [entry(ge1, { result: 'lost' }), entry(ge2, { result: 'got' })],
      mis1bProfile,
      rules,
    );
    expect(firstLostBackupWon.cards).toHaveLength(1);
    expect(firstLostBackupWon.cards[0]!.situation).toBe('first-won');

    // Single course marked dropped -> should NOT produce all-lost prompt
    const onlyDropped = buildAddDropGuidance([entry(ge1, { result: 'dropped' })], mis1bProfile, rules);
    expect(onlyDropped.cards).toHaveLength(0);
  });
});
