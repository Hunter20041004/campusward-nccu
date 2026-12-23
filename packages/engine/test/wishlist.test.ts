import { describe, expect, test } from 'vitest';
import enrollment11407 from '../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { parseEnrollmentRules } from '../src/rules.ts';
import type { OfficialFields } from '../src/official/course.ts';
import { rolloverHint } from '../src/schedule/classPlan.ts';
import type { PlanItem, ScheduleCourse, ScheduleEntry } from '../src/schedule/selection.ts';
import {
  addToWishlistLayered,
  buildAddDropGuidance,
  buildRegistrationList,
  buildSlotGroups,
  entryAutoEnrollInfo,
  findWishlistConflicts,
  formatBatchCodes,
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

  test('ranks are simply 1, 2, 3… in wishlist order', () => {
    const many = Array.from({ length: 15 }, (_, i) => entry(makeCourse({
      code: `306${String(i + 1).padStart(3, '0')}001`,
      title: `專業課${i + 1}`,
      meetings: [{ day: (i % 5) + 1, start: 490, end: 540, label: '1' }],
    })));
    const list = buildRegistrationList(many, 1, mis1bProfile, rules, { phase: 's1' });
    expect(list.items.map((item) => item.rank)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(list.items.map((item) => item.entry.course.title)).toEqual(many.map((e) => e.course.title));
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

  test('a course the student is not eligible for is listed with the reason, not dropped silently', () => {
    const graduate = { ...makeCourse({ code: '363950001', title: '會計學' }), eligibility: { graduateOnly: true } };
    const list = buildRegistrationList([entry(graduate), entry(s1a)], 1, mis1bProfile, rules, { phase: 's1' });
    expect(list.items.map((i) => i.entry.course.code)).toEqual([s1a.code]);
    expect(list.notSelfRegister.map(({ entry: e, reason }) => [e.course.title, reason])).toEqual([['會計學', '大一、大二不能選研究所的課']]);
  });

  // 2026-12-23 獨立審查：沒標一階結果的課在二階整批消失，學生會以為不用再登記。
  test('Stage 1 courses with no result yet are listed separately on Stage 2, never dropped silently', () => {
    const entries = [entry(s1a), entry(s1b, { stage1Result: 'lost' }), entry(s2Free)];
    const list2 = buildRegistrationList(entries, 2, mis1bProfile, rules, { phase: 's2' });
    expect(list2.unmarkedStage1.map((e) => e.course.code)).toEqual([s1a.code]);
    expect(formatRegistrationShareText(list2, 2, '115-2')).toContain(`這幾門一階沒上才要登記：\n${s1a.code}`);
    expect(buildRegistrationList(entries, 1, mis1bProfile, rules, { phase: 's1' }).unmarkedStage1).toEqual([]);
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

describe('Stage 2 list keeps a preferred course that clashes with a Stage 1 win', () => {
  const at = (day: number) => [{ day, start: 970, end: 1080, label: '78' }];
  const won = makeCourse({ code: '306077001', title: '電子商務', meetings: at(3) });
  const dream = makeCourse({ code: '046008001', title: '夢幻通識', meetings: at(3), official: { requirementKind: '', generalEducation: '自然通識' } });
  const spare = makeCourse({ code: '041089001', title: '備案通識', meetings: at(3), official: { requirementKind: '', generalEducation: '人文通識' } });
  const lostDream = makeCourse({ code: '306088001', title: '系統分析', meetings: at(3) });
  const stage2 = (entries: ScheduleEntry[]) => buildRegistrationList(entries, 2, mis1bProfile, rules, { phase: 's2' });

  test('ranked ahead of the win: stays, and says how to switch; ranked behind: omitted', () => {
    const list = stage2([entry(dream), entry(won, { stage1Result: 'got' }), entry(spare)]);
    expect(list.items.map((i) => i.entry.course.title)).toEqual(['夢幻通識']);
    expect(list.items[0]!.conditionalNote).toBe('想換成這門：先把「電子商務」設「不保留」，這門設「保留」。沒換到，「電子商務」還在。');
    expect(list.omitted.map((o) => o.entry.course.title)).toEqual(['備案通識']);
    expect(list.omitted[0]!.reason).toContain('電子商務');
  });

  test('a lost Stage 1 first choice ranked ahead of the won backup is re-added with the same note', () => {
    const list = stage2([entry(lostDream, { stage1Result: 'lost' }), entry(won, { stage1Result: 'got' })]);
    expect(list.items.map((i) => i.entry.course.title)).toEqual(['系統分析']);
    expect(list.items[0]!.conditionalNote).toContain('先把「電子商務」設「不保留」');
    expect(list.readdedFromStage1.map((e) => e.course.title)).toEqual(['系統分析']);
  });

  test('another section of the won subject follows the same rule even at a different time', () => {
    const wed = makeCourse({ code: '306049001', title: '程式設計一', meetings: at(3) });
    const fri = makeCourse({ code: '306049011', title: '程式設計一', meetings: at(5) });
    const ahead = stage2([entry(fri, { stage1Result: 'lost' }), entry(wed, { stage1Result: 'got' })]);
    expect(ahead.items.map((i) => i.entry.course.code)).toEqual(['306049011']);
    const behind = stage2([entry(wed, { stage1Result: 'got' }), entry(fri, { stage1Result: 'lost' })]);
    expect(behind.items).toEqual([]);
    expect(behind.omitted[0]!.reason).toContain('另一班');
  });

  test('clashing with one win ahead of it and one behind it is still omitted', () => {
    const long = makeCourse({ code: '042200001', title: '長課', meetings: [{ day: 3, start: 850, end: 1080, label: '5678' }], official: { requirementKind: '', generalEducation: '社會通識' } });
    const early = makeCourse({ code: '306011001', title: '統計學', meetings: [{ day: 3, start: 850, end: 960, label: '56' }] });
    const list = stage2([entry(early, { stage1Result: 'got' }), entry(long), entry(won, { stage1Result: 'got' })]);
    expect(list.items).toEqual([]);
    expect(list.omitted[0]!.reason).toContain('統計學');
  });

  test('results not marked yet: the note depends on which one the student wants more', () => {
    const list = stage2([entry(dream), entry(won), entry(spare)]);
    const note = (title: string) => list.items.find((i) => i.entry.course.title === title)!.conditionalNote;
    expect(note('夢幻通識')).toBe('如果一階選上「電子商務」又想換成這門：先把「電子商務」設「不保留」，這門設「保留」。');
    expect(note('備案通識')).toBe('如果一階已選上「電子商務」，這門就不用登記');
  });

  test('one unmarked Stage 1 course still gets a note after the others are marked', () => {
    const other = makeCourse({ code: '306055001', title: '作業管理', meetings: at(1) });
    const list = stage2([entry(other, { stage1Result: 'got' }), entry(won), entry(spare)]);
    expect(list.items[0]!.conditionalNote).toContain('如果一階已選上「電子商務」');
  });
});

describe('courses the school may or may not place for the student', () => {
  const profile = { level: 'undergrad' as const, year: 1, className: '會計一甲' };
  const meetings = [{ day: 2, start: 550, end: 660, label: '二23' }];
  const rollover = makeCourse({ code: '000314072', title: '初級會計學（二）', meetings, official: { enrollmentType: '上下轉檔', targetGroup: '會計一甲' } });
  const otherClass = makeCourse({ code: '000219022', title: '經濟學（二）', meetings: [{ day: 4, start: 550, end: 660, label: '四23' }], official: { enrollmentType: '上下轉檔', targetGroup: '金融一' } });
  const plain = makeCourse({ code: '306005001', title: '計算機概論', meetings: [{ day: 5, start: 550, end: 660, label: '五23' }] });

  test('a rollover course of the own class is conditional: listed under confirmFirst, not in items', () => {
    expect(entryAutoEnrollInfo(entry(rollover), profile)).toEqual({ isFixed: true, reason: '上學期及格的話，學校會自動放好', conditional: true });
    for (const stage of [1, 2] as const) {
      const list = buildRegistrationList([entry(rollover), entry(plain)], stage, profile, rules);
      expect(list.confirmFirst.map(({ entry: e, reason }) => [e.course.title, reason])).toEqual([['初級會計學（二）', '上學期及格的話，學校會自動放好']]);
      expect(list.items.map((i) => i.entry.course.title)).toEqual(stage === 1 ? ['計算機概論'] : []);
    }
    expect(buildSlotGroups([entry(rollover)], rules, { profile }).fixedEntries).toHaveLength(1);
  });

  test('once seen in the enrolled list there is nothing left to confirm', () => {
    expect(entryAutoEnrollInfo(entry(rollover, { status: 'enrolled' }), profile)).toEqual({ isFixed: true, reason: '已選上', conditional: false });
    expect(buildRegistrationList([entry(rollover, { status: 'enrolled' })], 1, profile, rules).confirmFirst).toEqual([]);
  });

  test('a rollover course of another class must be registered, with the hint attached', () => {
    const list = buildRegistrationList([entry(otherClass), entry(plain)], 1, profile, rules);
    expect(rolloverHint(otherClass)).toBeTruthy();
    expect(list.items.map((i) => [i.rank, i.entry.course.title, i.rolloverHint])).toEqual([
      [1, '經濟學（二）', rolloverHint(otherClass)],
      [2, '計算機概論', undefined],
    ]);
  });

  test('the clash warning does not claim a conditional course is certain', () => {
    const clash = makeCourse({ code: '306088001', title: '系統分析', meetings });
    const warning = simulateWishlist([entry(rollover), entry(clash)], profile, rules).warnings.find((w) => w.kind === 'auto-clash')!;
    expect(warning.message).toContain('如果學校有幫你放好「初級會計學（二）」');
  });
});

describe('courses that cannot be self-registered', () => {
  const meetings = [{ day: 2, start: 550, end: 660, label: '二23' }];
  const signOnly = makeCourse({ code: '070457001', title: '歐盟專題', meetings, restrictionText: '僅限歐盟學程學生修課，不開放登記選課，只開放加簽。' });
  const plain = makeCourse({ code: '306005001', title: '計算機概論', meetings: [{ day: 5, start: 550, end: 660, label: '五23' }] });

  test('they leave the list with a reason in both stages', () => {
    for (const stage of [1, 2] as const) {
      const list = buildRegistrationList([entry(signOnly), entry(plain)], stage, mis1bProfile, rules);
      expect(list.notSelfRegister.map(({ entry: e, reason }) => [e.course.title, reason])).toEqual([['歐盟專題', '這門只收加簽']]);
      expect(list.items.map((i) => i.entry.course.title)).not.toContain('歐盟專題');
      expect(list.omitted).toEqual([]);
    }
  });

  test('the simulation does not hand them out, count them or ask for a backup, but says so once', () => {
    const sim = simulateWishlist([entry(signOnly), entry(plain)], mis1bProfile, rules);
    expect(sim.got.map((e) => e.course.title)).toEqual(['計算機概論']);
    expect(sim.rejected[signOnly.key]?.reason).toBe('登記不到（這門只收加簽）');
    expect(sim.stage1Count).toBe(1);
    const mine = sim.warnings.filter((w) => w.courseKeys.includes(signOnly.key));
    expect(mine.map((w) => [w.kind, w.severity])).toEqual([['not-self-register', 'warn']]);
    expect(mine[0]!.message).toBe('「歐盟專題」不會放進登記清單：這門只收加簽。');
  });

  test('a course marked as won stays won', () => {
    const sim = simulateWishlist([entry(signOnly, { result: 'got' })], mis1bProfile, rules, { phase: 'add' });
    expect(sim.got).toHaveLength(1);
    expect(sim.warnings.some((w) => w.kind === 'not-self-register')).toBe(false);
  });

  test('assigned-by-application courses are not promised to the whole class, but an own-class required course is', () => {
    const profile = { level: 'undergrad' as const, year: 2, className: '資訊二' };
    const applied = makeCourse({ code: '703056001', title: '程式能力檢定', restrictionText: '考過後之次學期由系辦登錄選課。', official: { enrollmentType: '分派', targetGroup: '資訊二資訊三', requirementKind: '必修' } });
    expect(entryAutoEnrollInfo(entry(applied), profile)).toEqual({ isFixed: false, reason: null, conditional: false });
    const required = makeCourse({ code: '000348001', title: '管理學', restrictionText: '企管系專班（系統無法選課）', official: { enrollmentType: '必修灌檔', targetGroup: '企管一', requirementKind: '必修' } });
    expect(entryAutoEnrollInfo(entry(required), { level: 'undergrad', year: 1, className: '企管一' }).isFixed).toBe(true);
  });
});

describe('text to copy or share', () => {
  const a = makeCourse({ code: '306049001', title: '程式設計一', meetings: [{ day: 1, start: 850, end: 960, label: '一56' }] });
  const b = makeCourse({ code: '306005001', title: '計算機概論', meetings: [{ day: 5, start: 550, end: 660, label: '五23' }] });

  test('formatBatchCodes gives nine-digit codes joined by half-width commas in wishlist order', () => {
    const list = buildRegistrationList([entry(b), entry(a)], 1, mis1bProfile, rules);
    expect(formatBatchCodes(list)).toBe('306005001,306049001');
    expect(formatBatchCodes(buildRegistrationList([], 1, mis1bProfile, rules))).toBe('');
  });

  test('the shared text uses the same 1, 2, 3 and one short reminder', () => {
    const list = buildRegistrationList([entry(b), entry(a)], 1, mis1bProfile, rules);
    expect(formatRegistrationShareText(list, 1, '115-2').split('\n')).toEqual([
      'Campusward 115-2 第一階段登記清單（共 2 門）',
      '1  306005001  計算機概論',
      '2  306049001  程式設計一',
      '存檔後看到「作業完成」才算登記好。',
    ]);
  });

  test('courses to check first are carried along, since the reader may not have the site open', () => {
    const rollover = makeCourse({ code: '000314072', title: '初級會計學（二）', official: { enrollmentType: '上下轉檔', targetGroup: '會計一甲' } });
    const list = buildRegistrationList([entry(rollover), entry(b)], 1, { level: 'undergrad', year: 1, className: '會計一甲' }, rules);
    const lines = formatRegistrationShareText(list, 1, '115-2').split('\n');
    expect(lines).toContain('先看選課清單，沒有這幾門才登記：');
    expect(lines).toContain('000314072  初級會計學（二）');
  });
});

describe('add/drop: a waitlisted course that a won course blocks', () => {
  const ge = (code: string, title: string, day: number) => makeCourse({
    code, title, meetings: [{ day, start: 970, end: 1080, label: '78' }], official: { requirementKind: '', generalEducation: '人文通識' },
  });
  const guide = (entries: ScheduleEntry[]) => buildAddDropGuidance(entries, mis1bProfile, rules);
  const socMon = makeCourse({ code: '000216001', title: '社會學', meetings: [{ day: 1, start: 850, end: 960, label: '一56' }] });
  const socTue = makeCourse({ code: '000216011', title: '社會學', meetings: [{ day: 2, start: 850, end: 960, label: '二56' }] });

  test.each([
    ['same subject', socMon, socTue, '同一科'],
    ['PE (002)', ge('002100001', '羽球', 1), ge('002200001', '桌球', 2), '一學期只能一門'],
    ['Chinese (031)', ge('031001001', '國文甲', 1), ge('031002001', '國文乙', 2), '一學期只能一門'],
    ['foreign (032)', ge('032001001', '英文甲', 1), ge('032002001', '英文乙', 2), '一學期只能一門'],
    ['college (045)', ge('045001001', '書院甲', 1), ge('045002001', '書院乙', 2), '一學期只能一門'],
  ])('%s at another time is not filled automatically until the won one is set 不保留', (_name, won, wait, why) => {
    const { cards } = guide([entry(won, { result: 'got' }), entry(wait, { result: 'wait' })]);
    const card = cards.find((c) => c.entries.some((e) => e.course.key === wait.key))!;
    expect(card.situation).toBe('backup-won');
    expect(card.advice).toContain(why);
    expect(card.advice).toContain('不會自動補上');
    expect(card.advice).toContain(`把「${won.title}」設「不保留」`);
    expect(card.advice).toContain('會被換掉');
    expect(cards.some((c) => c.situation === 'unconflicted-wait')).toBe(false);
  });

  test('blocked by a course the school placed', () => {
    const auto = makeCourse({ code: '306001001', title: '微積分', meetings: [{ day: 4, start: 970, end: 1080, label: '四78' }], official: { enrollmentType: '必修灌檔', targetGroup: '資管一乙' } });
    const { cards } = guide([entry(auto), entry(ge('041001001', '通識甲', 4), { result: 'wait' })]);
    expect(cards.map((c) => c.situation)).toEqual(['backup-won']);
    expect(cards[0]!.advice).toContain('微積分');
  });

  test('general education in two different categories does not block', () => {
    const { cards } = guide([entry(ge('041001001', '通識甲', 1), { result: 'got' }), entry(ge('042001001', '通識乙', 2), { result: 'wait' })]);
    expect(cards.find((c) => c.situation === 'unconflicted-wait')!.advice).toContain('自動補上');
  });

  test('preferred course waiting in the same slot: two switches, what happens, and which leftovers to delete', () => {
    const { cards } = guide([
      entry(ge('041001001', '第一志願', 3), { result: 'wait' }),
      entry(ge('042001001', '備案', 3), { result: 'got' }),
      entry(ge('043001001', '第三志願', 3), { result: 'wait' }),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.advice).toBe('「第一志願」和已選上的「備案」衝堂，有缺額也不會自動補上。想換：把「備案」設「不保留」，把「第一志願」設「保留」，補上後「備案」會被換掉。不想換：把「第一志願」從遞補清單刪掉。「第三志願」排在後面，也可以刪掉。');
  });

  test('a waitlisted course linked to the slot only through another one is still free', () => {
    const early = makeCourse({ code: '306011001', title: '早', meetings: [{ day: 3, start: 550, end: 660, label: '三23' }] });
    const middle = makeCourse({ code: '306012001', title: '中', meetings: [{ day: 3, start: 610, end: 780, label: '三34' }] });
    const late = makeCourse({ code: '306013001', title: '晚', meetings: [{ day: 3, start: 730, end: 840, label: '三CD' }] });
    const { cards } = guide([entry(early, { result: 'got' }), entry(middle, { result: 'lost' }), entry(late, { result: 'wait' })]);
    expect(cards.find((c) => c.situation === 'unconflicted-wait')?.title).toBe('晚');
    expect(cards.find((c) => c.situation === 'first-won')?.advice).not.toContain('晚');
  });
});

describe('credit reminder for students who may be delayed graduates', () => {
  const small = makeCourse({ code: '306005001', title: '計算機概論', credits: 3 });
  const message = (year: number) => simulateWishlist([entry(small)], { level: 'undergrad', year }, rules).warnings.find((w) => w.kind === 'credit-minimum')?.message;

  test('year four mentions the delayed-graduate rule, year one does not, year five is not warned with one course', () => {
    expect(message(4)).toContain('延畢生至少一門課就好');
    expect(message(1)).not.toContain('延畢');
    expect(message(5)).toBeUndefined();
  });
});
