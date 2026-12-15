// 志願表核心引擎（規格 2026-12-13 第 4、5、9 節）：
// - 存順序（Plan.items 陣列順序＝整表志願順序），不另開序號欄位；
// - 時段群組＝同階段重疊連通分量（含從備註解析的實習時段）；
// - 預設分層排法（所有第一志願先於備案，同層保留原序）；
// - 「假如每門都有位子」官方規則分發模擬（一階先於二階、灌檔分派優先保留、衝堂與同課異班、分發門數上限、學分上限；明說不是機率）；
// - 一階／二階登記清單與動態序號間距（含一階結果標記後的二階重算）；
// - 志願表感知的衝堂檢查與加退選保留／不保留引導。

import type { SeasonPhaseId } from './calendar.ts';
import { normalizeSearchText } from './catalog.ts';
import { extractExtraExamEvents, extractPracticeMeetings } from './courseInsights.ts';
import { evaluateEligibility, type IdentityProfile } from './eligibility.ts';
import type { CourseEvent } from './official/course.ts';
import type { Meeting } from './periods.ts';
import {
  courseCategory,
  creditLimits,
  registrationStage,
  type CourseCategory,
  type EnrollmentRules,
} from './rules.ts';
import {
  autoEnrollReason,
  parseClassName,
  type ClassName,
} from './schedule/classPlan.ts';
import {
  addCourse,
  occupiedMeetings,
  totalCredits,
  type Conflict,
  type PlanItem,
  type ScheduleCourse,
  type ScheduleEntry,
} from './schedule/selection.ts';

export interface WishlistContext {
  profile: IdentityProfile;
  termLabel?: string;
}

const overlapsRange = (first: { start: number; end: number }, second: { start: number; end: number }) => (
  first.start < second.end && second.start < first.end
);

/** 課程實際佔用的每週時段：上課時間加上備註解析出的實習時段（非同步修課不佔每週時段）。 */
export function entryAllMeetings(entry: ScheduleEntry): Meeting[] {
  const base = occupiedMeetings(entry);
  if (entry.item.attendance === 'async') return base;
  const practice = entry.course.restrictionText ? extractPracticeMeetings(entry.course.restrictionText).meetings : [];
  return practice.length ? [...base, ...practice] : base;
}

/** 課程所有一次性考試或活動：官方 events 加上備註解析出的會考。 */
export function entryAllEvents(entry: ScheduleEntry): CourseEvent[] {
  const extra = entry.course.restrictionText ? extractExtraExamEvents(entry.course.restrictionText) : [];
  return extra.length ? [...entry.course.events, ...extra] : entry.course.events;
}

export function entriesOverlap(first: ScheduleEntry, second: ScheduleEntry): boolean {
  const meetingsA = entryAllMeetings(first);
  const meetingsB = entryAllMeetings(second);
  return meetingsA.some((a) => meetingsB.some((b) => a.day === b.day && overlapsRange(a, b)));
}

/** 官方 Q&A 衝堂 Q1：科目名稱相同「且」科目代碼前六碼相同，只會分到一班。 */
export function isSameSubject(first: ScheduleCourse, second: ScheduleCourse): boolean {
  if (first.key === second.key) return false;
  if (!first.code || !second.code || first.code.length < 6 || second.code.length < 6) return false;
  return normalizeSearchText(first.title) === normalizeSearchText(second.title)
    && first.code.slice(0, 6) === second.code.slice(0, 6);
}

/** 名稱相同但前六碼不同：當學期重複修習，兩門都選上會在加簽退課後被刪除（須知 五.1）。 */
export function isDuplicateTitleDifferentCode(first: ScheduleCourse, second: ScheduleCourse): boolean {
  if (first.key === second.key) return false;
  if (normalizeSearchText(first.title) !== normalizeSearchText(second.title)) return false;
  if (!first.code || !second.code) return false;
  return first.code.slice(0, 6) !== second.code.slice(0, 6);
}

/** 這門課對學生是否為不用自己登記（灌檔／分派／轉檔／大一英文，或學生已標成 registered／enrolled）。 */
export function entryAutoEnrollInfo(entry: ScheduleEntry, profile: IdentityProfile): { isFixed: boolean; reason: string | null } {
  if (entry.item.status === 'enrolled') return { isFixed: true, reason: '已選上' };
  if (entry.item.status === 'registered') return { isFixed: true, reason: '已灌檔，不用登記' };
  const className: ClassName | null = profile.className ? parseClassName(profile.className) : null;
  const reason = autoEnrollReason(entry.course, className, profile);
  return reason ? { isFixed: true, reason } : { isFixed: false, reason: null };
}

export interface SlotGroup {
  id: string;
  stage: 1 | 2;
  /** 依 items 陣列先後排好：index 0 是這格第一志願，其餘為備案。 */
  entries: ScheduleEntry[];
}

export interface SameSubjectGroup {
  subjectPrefix: string;
  title: string;
  entries: ScheduleEntry[];
}

export interface SinglePerTermGroup {
  prefix: string;
  label: string;
  entries: ScheduleEntry[];
}

export interface SlotAnalysis {
  /** 不用登記（灌檔／分派／已選上）的課。 */
  fixedEntries: ScheduleEntry[];
  /** 需要登記的志願課（保持原 items 順序）。 */
  wishlistEntries: ScheduleEntry[];
  /** 同階段重疊連通群組（含實習時段）。 */
  slotGroups: SlotGroup[];
  /** 同課不同班（名稱相同且前六碼相同）。 */
  sameSubjectGroups: SameSubjectGroup[];
  /** 每學期限修 1 門的類別（002 體育、031 中文、032 外文、045 書院）。 */
  singlePerTermGroups: SinglePerTermGroup[];
  /** 僅名稱相同但前六碼不同（重複修習警語）。 */
  duplicateTitleWarnings: { title: string; entries: ScheduleEntry[] }[];
  /** 跨階段重疊：二階課在 items 順序排在一階課之前（J3 必出提醒）。 */
  stage2BeforeStage1: { stage2: ScheduleEntry; stage1: ScheduleEntry }[];
}

const SINGLE_PREFIX_LABELS: Readonly<Record<string, string>> = {
  '002': '體育（002）',
  '031': '中文通識（031）',
  '032': '外文通識（032）',
  '045': '書院通識（045）',
};
const DEFAULT_SINGLE_PREFIXES = ['002', '031', '032', '045'];

export function buildSlotGroups(
  entries: readonly ScheduleEntry[],
  rules: EnrollmentRules,
  context: WishlistContext,
): SlotAnalysis {
  const fixedEntries: ScheduleEntry[] = [];
  const wishlistEntries: ScheduleEntry[] = [];
  const stageOf = new Map<string, 1 | 2>();

  entries.forEach((entry) => {
    const { isFixed } = entryAutoEnrollInfo(entry, context.profile);
    if (isFixed) fixedEntries.push(entry);
    else wishlistEntries.push(entry);
    stageOf.set(entry.course.key, registrationStage(entry.course, rules).stage);
  });

  // 1. 同階段時段重疊連通分量（BFS）
  const orderIndex = new Map(wishlistEntries.map((entry, index) => [entry.course.key, index]));
  const visited = new Set<string>();
  const slotGroups: SlotGroup[] = [];

  for (const seed of wishlistEntries) {
    if (visited.has(seed.course.key)) continue;
    const stage = stageOf.get(seed.course.key)!;
    const component: ScheduleEntry[] = [seed];
    visited.add(seed.course.key);
    for (let cursor = 0; cursor < component.length; cursor += 1) {
      const current = component[cursor]!;
      for (const candidate of wishlistEntries) {
        if (visited.has(candidate.course.key)) continue;
        if (stageOf.get(candidate.course.key) !== stage) continue;
        if (entriesOverlap(current, candidate)) {
          visited.add(candidate.course.key);
          component.push(candidate);
        }
      }
    }
    component.sort((a, b) => (orderIndex.get(a.course.key) ?? 0) - (orderIndex.get(b.course.key) ?? 0));
    slotGroups.push({ id: `slot-${stage}-${component[0]!.course.key}`, stage, entries: component });
  }

  // 2. 同課不同班（名稱相同且前六碼相同）
  const bySubject = new Map<string, ScheduleEntry[]>();
  entries.forEach((entry) => {
    const prefix = entry.course.code?.slice(0, 6);
    if (!prefix || prefix.length < 6) return;
    const id = `${prefix}|${normalizeSearchText(entry.course.title)}`;
    bySubject.set(id, [...(bySubject.get(id) ?? []), entry]);
  });
  const sameSubjectGroups: SameSubjectGroup[] = [...bySubject.values()]
    .filter((group) => group.length >= 2)
    .map((group) => ({ subjectPrefix: group[0]!.course.code!.slice(0, 6), title: group[0]!.course.title, entries: group }));

  // 3. 每學期限修 1 門類別（002/031/032/045）
  const singlePrefixes = rules.codePrefixes.singlePerTerm ?? DEFAULT_SINGLE_PREFIXES;
  const singlePerTermGroups: SinglePerTermGroup[] = singlePrefixes
    .map((prefix) => ({
      prefix,
      label: SINGLE_PREFIX_LABELS[prefix] ?? prefix,
      entries: wishlistEntries.filter((entry) => (entry.course.code ?? '').startsWith(prefix)),
    }))
    .filter((group) => group.entries.length >= 2);

  // 4. 僅名稱相同但前六碼不同（當學期重複修習）
  const byTitle = new Map<string, ScheduleEntry[]>();
  entries.forEach((entry) => {
    if (!entry.course.code) return;
    const norm = normalizeSearchText(entry.course.title);
    byTitle.set(norm, [...(byTitle.get(norm) ?? []), entry]);
  });
  const duplicateTitleWarnings: { title: string; entries: ScheduleEntry[] }[] = [];
  byTitle.forEach((group) => {
    const distinctPrefixes = new Set(group.map((e) => e.course.code?.slice(0, 6)));
    if (distinctPrefixes.size >= 2) {
      duplicateTitleWarnings.push({ title: group[0]!.course.title, entries: group });
    }
  });

  // 5. 跨階段重疊：學生把二階課排在同一時段一階課前面（J3）
  const stage2BeforeStage1: { stage2: ScheduleEntry; stage1: ScheduleEntry }[] = [];
  wishlistEntries.forEach((first, firstIndex) => {
    if (stageOf.get(first.course.key) !== 2) return;
    for (let secondIndex = firstIndex + 1; secondIndex < wishlistEntries.length; secondIndex += 1) {
      const second = wishlistEntries[secondIndex]!;
      if (stageOf.get(second.course.key) !== 1) continue;
      if (entriesOverlap(first, second)) {
        stage2BeforeStage1.push({ stage2: first, stage1: second });
      }
    }
  });

  return {
    fixedEntries,
    wishlistEntries,
    slotGroups,
    sameSubjectGroups,
    singlePerTermGroups,
    duplicateTitleWarnings,
    stage2BeforeStage1,
  };
}

function resolveEntries(items: readonly PlanItem[], catalog: ReadonlyMap<string, ScheduleCourse>): ScheduleEntry[] {
  return items.flatMap((item) => {
    const course = catalog.get(item.key);
    return course ? [{ course, item }] : [];
  });
}

/**
 * 預設分層排法（規格 4.2、裁判 §3.1）：
 * 每個時段群組的第一志願在第 0 層、第一個備案在第 1 層……
 * 先排完所有第 0 層，再排第 1 層，同層保留學生原本的先後；固定（不用登記）的課維持原相對位置或放最前。
 */
export function layerWishlistOrder(
  items: readonly PlanItem[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  rules: EnrollmentRules,
  context: WishlistContext,
): PlanItem[] {
  const entries = resolveEntries(items, catalog);
  const { slotGroups } = buildSlotGroups(entries, rules, context);
  const layer = new Map<string, number>();
  slotGroups.forEach((group) => {
    group.entries.forEach((entry, rankInSlot) => {
      layer.set(entry.course.key, rankInSlot);
    });
  });
  const indexOf = new Map(items.map((item, index) => [item.key, index]));
  return [...items].sort((first, second) => {
    const l1 = layer.get(first.key) ?? -1;
    const l2 = layer.get(second.key) ?? -1;
    return l1 - l2 || (indexOf.get(first.key) ?? 0) - (indexOf.get(second.key) ?? 0);
  });
}

/** 檢查目前順序是否與預設分層排法不同（舊資料第一次打開時提示「依預設排法重排」）。 */
export function differsFromLayeredOrder(
  items: readonly PlanItem[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  rules: EnrollmentRules,
  context: WishlistContext,
): boolean {
  const layered = layerWishlistOrder(items, catalog, rules, context);
  return layered.some((item, index) => item.key !== items[index]?.key);
}

/** 把同格備案設為「這格第一」：移到該群組目前第一志願的位置。 */
export function promoteInSlot(
  items: readonly PlanItem[],
  key: string,
  catalog: ReadonlyMap<string, ScheduleCourse>,
  rules: EnrollmentRules,
  context: WishlistContext,
): PlanItem[] {
  const entries = resolveEntries(items, catalog);
  const { slotGroups } = buildSlotGroups(entries, rules, context);
  const group = slotGroups.find((g) => g.entries.some((e) => e.course.key === key));
  if (!group || group.entries[0]!.course.key === key) return [...items];
  const targetIndex = items.findIndex((item) => item.key === group.entries[0]!.course.key);
  const currentIndex = items.findIndex((item) => item.key === key);
  if (targetIndex < 0 || currentIndex < 0) return [...items];
  const next = items.filter((item) => item.key !== key);
  next.splice(targetIndex, 0, items[currentIndex]!);
  return next;
}

/** 移動單門課在整表志願順序中的位置。 */
export function moveWishlistItem(items: readonly PlanItem[], key: string, toIndex: number): PlanItem[] {
  const from = items.findIndex((item) => item.key === key);
  if (from < 0) return [...items];
  const clamped = Math.max(0, Math.min(items.length - 1, toIndex));
  if (from === clamped) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(clamped, 0, moved!);
  return next;
}

/** 新加一門課進志願表：放到它所屬層的最後（沒重疊就放第 0 層最後，有重疊就放備案層最後）。 */
export function addToWishlistLayered(
  items: readonly PlanItem[],
  course: ScheduleCourse,
  catalog: ReadonlyMap<string, ScheduleCourse>,
  rules: EnrollmentRules,
  context: WishlistContext,
): PlanItem[] {
  if (items.some((item) => item.key === course.key)) return [...items];
  const appended = addCourse(items, course);
  const extendedCatalog = new Map(catalog);
  extendedCatalog.set(course.key, course);
  return layerWishlistOrder(appended, extendedCatalog, rules, context);
}

// ── 「假如每門都有位子」官方規則模擬（規格 4.5、裁判 §3.3；明說不是機率）──

export interface SimulationWarning {
  kind:
    | 'auto-clash'
    | 'stage2-before-stage1'
    | 'credit-minimum'
    | 'credit-maximum'
    | 'stage-limit-30'
    | 'no-backup'
    | 'duplicate-title'
    | 'distribution-cap';
  severity: 'warn' | 'info';
  message: string;
  courseKeys: string[];
}

export interface SimulationResult {
  got: ScheduleEntry[];
  rejected: Record<string, { reason: string; blockerKey?: string }>;
  credits: number;
  stage1Count: number;
  stage2Count: number;
  warnings: SimulationWarning[];
}

const CAP_LABELS: Readonly<Record<Exclude<CourseCategory, 'professional' | 'general'>, string>> = {
  chinese: '中文通識',
  foreign: '外文通識',
  college: '書院通識',
  pe: '體育',
};

export function simulateWishlist(
  entries: readonly ScheduleEntry[],
  profile: IdentityProfile,
  rules: EnrollmentRules,
  options: { phase?: SeasonPhaseId; termLabel?: string } = {},
): SimulationResult {
  const phase = options.phase ?? 'prep';
  const analysis = buildSlotGroups(entries, rules, { profile, ...(options.termLabel ? { termLabel: options.termLabel } : {}) });
  const limits = creditLimits(profile, rules);
  const maxCredits = limits?.maximum ?? Infinity;
  const regLimit = rules.registrationLimits?.initial ?? 30;
  const caps = rules.distributionCaps;

  const got: ScheduleEntry[] = [...analysis.fixedEntries];
  const rejected: Record<string, { reason: string; blockerKey?: string }> = {};
  const warnings: SimulationWarning[] = [];

  const stageOf = (entry: ScheduleEntry) => registrationStage(entry.course, rules).stage;
  const stage1Wishlist = analysis.wishlistEntries.filter((entry) => stageOf(entry) === 1);
  const stage2Wishlist = analysis.wishlistEntries.filter((entry) => stageOf(entry) === 2);

  const effectiveResult = (entry: ScheduleEntry) => {
    if (phase === 'res' || phase === 'add') return entry.item.result;
    if ((phase === 's1res' || phase === 's2') && stageOf(entry) === 1) return entry.item.stage1Result;
    return undefined;
  };

  const tryDistribute = (entry: ScheduleEntry, distributionStage: 1 | 2) => {
    const res = effectiveResult(entry);
    if (res === 'got') {
      delete rejected[entry.course.key];
      if (!got.some((g) => g.course.key === entry.course.key)) got.push(entry);
      return;
    }
    if (res === 'lost' || res === 'wait' || res === 'dropped') {
      const label = res === 'wait' ? '遞補中' : res === 'dropped' ? '不要了' : '沒上';
      rejected[entry.course.key] = { reason: label };
      return;
    }
    // 結果期／加退選：未標記的不算進實際學分
    if (phase === 'res' || phase === 'add') {
      rejected[entry.course.key] = { reason: '待確認' };
      return;
    }

    const eligibility = evaluateEligibility(entry.course.eligibility, profile, options.termLabel ? { termLabel: options.termLabel } : {});
    if (eligibility.status === 'blocked' || eligibility.status === 'unavailable') {
      rejected[entry.course.key] = { reason: `登記不到（${eligibility.reasons[0] ?? '資格限制'}）` };
      return;
    }

    const sameSubHit = got.find((g) => isSameSubject(g.course, entry.course));
    if (sameSubHit) {
      rejected[entry.course.key] = { reason: '已分到另一班', blockerKey: sameSubHit.course.key };
      return;
    }

    const timeHit = got.find((g) => entriesOverlap(g, entry));
    if (timeHit) {
      rejected[entry.course.key] = { reason: `和「${timeHit.course.title}」衝堂`, blockerKey: timeHit.course.key };
      return;
    }

    if (distributionStage === 2) {
      const category = courseCategory(entry.course, rules);
      const countOf = (cat: CourseCategory) => got.filter((g) => courseCategory(g.course, rules) === cat).length;
      if (category === 'chinese' || category === 'foreign' || category === 'college' || category === 'pe') {
        const cap = caps[category];
        if (countOf(category) >= cap) {
          rejected[entry.course.key] = { reason: `${CAP_LABELS[category]}初選最多分發 ${cap} 門` };
          return;
        }
      }
      if (category === 'general' || category === 'college') {
        const genTotal = countOf('general') + countOf('college');
        if (genTotal >= caps.generalAndCollege) {
          rejected[entry.course.key] = { reason: `一般＋書院通識初選最多分發 ${caps.generalAndCollege} 門` };
          return;
        }
      }
    }

    if (totalCredits(got) + entry.course.credits > maxCredits) {
      rejected[entry.course.key] = { reason: `超過學分上限 ${maxCredits}` };
      return;
    }

    delete rejected[entry.course.key];
    got.push(entry);
  };

  // 先分發一階，再分發二階（一階永遠先於二階！）
  stage1Wishlist.forEach((entry) => tryDistribute(entry, 1));
  // 二階：如果在一階結果已標「沒上」，依原本志願交錯順序在二階重試（對齊 buildRegistrationList）
  const lostStage1Keys = new Set(stage1Wishlist.filter((e) => e.item.stage1Result === 'lost').map((e) => e.course.key));
  const stage2Queue = phase === 's2'
    ? analysis.wishlistEntries.filter((entry) => stageOf(entry) === 2 || lostStage1Keys.has(entry.course.key))
    : stage2Wishlist;
  stage2Queue.forEach((entry) => {
    if (phase === 's2' && lostStage1Keys.has(entry.course.key)) {
      delete rejected[entry.course.key];
      const copy: ScheduleEntry = { ...entry, item: { ...entry.item } };
      delete copy.item.stage1Result;
      tryDistribute(copy, 2);
    } else {
      tryDistribute(entry, 2);
    }
  });

  const credits = totalCredits(got);

  // 必出提醒（裁判 §3.3）
  // 1. 登記課跟灌檔／分派課衝堂（J4）
  analysis.wishlistEntries.forEach((wish) => {
    const fixedHit = analysis.fixedEntries.find((fixed) => entriesOverlap(fixed, wish));
    if (fixedHit) {
      warnings.push({
        kind: 'auto-clash',
        severity: 'warn',
        message: `「${wish.course.title}」跟不用登記的「${fixedHit.course.title}」衝堂，這門會落選，除非把「${fixedHit.course.title}」設不保留或退選。`,
        courseKeys: [wish.course.key, fixedHit.course.key],
      });
    }
  });

  // 2. 第一志願是二階、備案是一階（J3）
  analysis.stage2BeforeStage1.forEach(({ stage2, stage1 }) => {
    warnings.push({
      kind: 'stage2-before-stage1',
      severity: 'warn',
      message: `「${stage2.course.title}」（二階）排在「${stage1.course.title}」（一階）前面，但一階會先把「${stage1.course.title}」分給你；想讓二階優先，要在二階前把一階那門設「不保留」（沒上仍保有它）。`,
      courseKeys: [stage2.course.key, stage1.course.key],
    });
  });

  // 3. 學分下限與上限
  if (limits && entries.length > 0) {
    if (credits < limits.minimum) {
      warnings.push({
        kind: 'credit-minimum',
        severity: 'warn',
        message: `如果每門都有位子，目前拿到 ${credits} 學分，低於下限 ${limits.minimum} 學分；學分不足，該學期的學分與成績都不計（需於期限內申請減修）。`,
        courseKeys: [],
      });
    }
    if (credits > limits.maximum) {
      warnings.push({
        kind: 'credit-maximum',
        severity: 'warn',
        message: `目前模擬拿到 ${credits} 學分，超過學分上限 ${limits.maximum} 學分。`,
        courseKeys: [],
      });
    }
  }

  // 4. 每階段超過 30 科提醒
  if (stage1Wishlist.length > regLimit) {
    warnings.push({
      kind: 'stage-limit-30',
      severity: 'warn',
      message: `一階清單目前有 ${stage1Wishlist.length} 門，超過官方登記上限 ${regLimit} 科。`,
      courseKeys: stage1Wishlist.map((e) => e.course.key),
    });
  }
  if (stage2Queue.length > regLimit) {
    warnings.push({
      kind: 'stage-limit-30',
      severity: 'warn',
      message: `二階清單目前有 ${stage2Queue.length} 門，超過官方登記上限 ${regLimit} 科。`,
      courseKeys: stage2Queue.map((e) => e.course.key),
    });
  }

  // 5. 同名不同代碼重複修習
  analysis.duplicateTitleWarnings.forEach(({ title, entries: dupes }) => {
    warnings.push({
      kind: 'duplicate-title',
      severity: 'warn',
      message: `「${title}」有兩門代碼前六碼不同的課，若兩門都選上會在加簽退課後被當成重複修習刪除。`,
      courseKeys: dupes.map((e) => e.course.key),
    });
  });

  // 6. 二階單門沒有備案提醒
  analysis.slotGroups
    .filter((group) => group.stage === 2 && group.entries.length === 1)
    .forEach((group) => {
      const only = group.entries[0]!;
      warnings.push({
        kind: 'no-backup',
        severity: 'info',
        message: `「${only.course.title}」這個時段還沒有備案，可以再挑一門放後面。`,
        courseKeys: [only.course.key],
      });
    });

  // 7. 因分發門數上限被擋下的課（資訊／警示）
  Object.entries(rejected).forEach(([key, info]) => {
    if (!info.reason.includes('最多分發')) return;
    const entry = analysis.wishlistEntries.find((e) => e.course.key === key);
    if (!entry) return;
    const rankPos = analysis.wishlistEntries.findIndex((e) => e.course.key === key) + 1;
    warnings.push({
      kind: 'distribution-cap',
      severity: 'info',
      message: `排第 ${rankPos} 順位的「${entry.course.title}」會被擋（${info.reason}）；多登記不算違規，前面的沒上仍會輪到它。`,
      courseKeys: [key],
    });
  });

  return {
    got,
    rejected,
    credits,
    stage1Count: stage1Wishlist.length,
    stage2Count: stage2Queue.length,
    warnings,
  };
}

// ── 一階／二階登記清單與動態序號（規格 4.6、5；裁判 §3.1、§3.4）──

export interface RegistrationItem {
  entry: ScheduleEntry;
  rank: number;
  needsStageConfirm: boolean;
  /** 一階結果還沒標記時，若與一階課重疊或同科，附條件說明。 */
  conditionalNote?: string;
}

export interface OmittedRegistrationItem {
  entry: ScheduleEntry;
  reason: string;
}

export interface RegistrationList {
  stage: 1 | 2;
  items: RegistrationItem[];
  omitted: OmittedRegistrationItem[];
  /** 一階落選並自動帶入二階重新登記的專業課。 */
  readdedFromStage1: ScheduleEntry[];
  exceedsLimit: boolean;
  limit: number;
}

export function buildRegistrationList(
  entries: readonly ScheduleEntry[],
  stage: 1 | 2,
  profile: IdentityProfile,
  rules: EnrollmentRules,
  options: { phase?: SeasonPhaseId; termLabel?: string } = {},
): RegistrationList {
  const analysis = buildSlotGroups(entries, rules, { profile, ...(options.termLabel ? { termLabel: options.termLabel } : {}) });
  const limit = rules.registrationLimits?.initial ?? 30;
  const isBlocked = (entry: ScheduleEntry) => {
    const status = evaluateEligibility(entry.course.eligibility, profile, options.termLabel ? { termLabel: options.termLabel } : {}).status;
    return status === 'blocked' || status === 'unavailable';
  };

  const eligibleWishlist = analysis.wishlistEntries.filter((entry) => Boolean(entry.course.code) && !isBlocked(entry));
  const stageInfo = (entry: ScheduleEntry) => registrationStage(entry.course, rules);

  const stage1All = eligibleWishlist.filter((entry) => stageInfo(entry).stage === 1);

  let rawEntries: ScheduleEntry[] = [];
  const omitted: OmittedRegistrationItem[] = [];
  let readdedFromStage1: ScheduleEntry[] = [];
  const conditionalNotes = new Map<string, string>();

  if (stage === 1) {
    rawEntries = stage1All;
  } else {
    const anyStage1Marked = stage1All.some((entry) => entry.item.stage1Result !== undefined);
    const stage1Won = stage1All.filter((entry) => entry.item.stage1Result === 'got');
    const stage1Lost = stage1All.filter((entry) => entry.item.stage1Result === 'lost');

    // 依原本 items 順序交錯排入（保留一階落選課原本的優先序）
    const lostKeys = new Set(stage1Lost.map((e) => e.course.key));
    const candidates = eligibleWishlist.filter((entry) => stageInfo(entry).stage === 2 || lostKeys.has(entry.course.key));

    for (const candidate of candidates) {
      const wonBlocker = stage1Won.find((won) => entriesOverlap(won, candidate) || isSameSubject(won.course, candidate.course));
      if (wonBlocker) {
        omitted.push({
          entry: candidate,
          reason: isSameSubject(wonBlocker.course, candidate.course)
            ? `一階已選上「${wonBlocker.course.title}」另一班，不用再登記`
            : `一階已選上同時段的「${wonBlocker.course.title}」，不用再登記`,
        });
        continue;
      }
      if (!anyStage1Marked) {
        const unmarkedBlocker = stage1All.find((s1) => entriesOverlap(s1, candidate) || isSameSubject(s1.course, candidate.course));
        if (unmarkedBlocker) {
          conditionalNotes.set(candidate.course.key, `如果一階已選上「${unmarkedBlocker.course.title}」，這門就不用登記`);
        }
      }
      rawEntries.push(candidate);
    }
    // 只算真的放進二階清單的一階落選課；跟一階已選上的課衝堂而被略過的，列在 omitted，不算「已自動放進」。
    const placed = new Set(rawEntries.map((e) => e.course.key));
    readdedFromStage1 = stage1Lost.filter((e) => placed.has(e.course.key));
  }

  const count = rawEntries.length;
  const gap = count <= 9 ? 10 : Math.max(1, Math.floor(99 / count));
  const items: RegistrationItem[] = rawEntries.map((entry, index) => {
    const note = conditionalNotes.get(entry.course.key);
    return {
      entry,
      rank: (index + 1) * gap,
      needsStageConfirm: stageInfo(entry).needsConfirm,
      ...(note ? { conditionalNote: note } : {}),
    };
  });

  return {
    stage,
    items,
    omitted,
    readdedFromStage1,
    exceedsLimit: items.length > limit,
    limit,
  };
}

/** 產出給剪貼簿或手機「傳給自己（系統分享）」的純文字清單（網址裡不放清單）。 */
export function formatRegistrationShareText(list: RegistrationList, stage: 1 | 2, termLabel: string): string {
  const header = `Campusward ${termLabel} 第${stage === 1 ? '一' : '二'}階段登記清單（共 ${list.items.length} 門）`;
  const rows = list.items.map(({ rank, entry }) => `${String(rank).padStart(2, '0')}  ${entry.course.code ?? ''}  ${entry.course.title}`);
  return [header, ...rows, '提醒：每一門都要填志願序號，按「儲存並執行目前設定」看到「作業完成」才算成功。'].join('\n');
}

// ── 志願表感知的衝堂檢查（規格 4.7、裁判 §3.7）──

export function findWishlistConflicts(
  entries: readonly ScheduleEntry[],
  profile: IdentityProfile,
  rules: EnrollmentRules,
  options: { phase?: SeasonPhaseId; termLabel?: string } = {},
): Conflict[] {
  const analysis = buildSlotGroups(entries, rules, { profile, ...(options.termLabel ? { termLabel: options.termLabel } : {}) });
  const conflicts: Conflict[] = [];
  const seen = new Set<string>();
  const push = (conflict: Conflict) => {
    const sig = `${conflict.type}:${[...conflict.courseKeys].sort().join('|')}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    conflicts.push(conflict);
  };

  // 1. 灌檔／分派／已選上彼此衝堂（灌檔不檢查衝堂，要自己退選）
  analysis.fixedEntries.forEach((first, index) => {
    analysis.fixedEntries.slice(index + 1).forEach((second) => {
      if (entriesOverlap(first, second)) {
        push({
          type: 'weekly',
          courseKeys: [first.course.key, second.course.key],
          message: `不用登記的「${first.course.title}」與「${second.course.title}」時段重疊，灌檔不檢查衝堂，請自行退選其中一門`,
        });
      }
    });
  });

  // 2. 志願課與灌檔／分派／已選上衝堂（會落選）
  analysis.wishlistEntries.forEach((wish) => {
    analysis.fixedEntries.forEach((fixed) => {
      if (entriesOverlap(fixed, wish)) {
        push({
          type: 'weekly',
          courseKeys: [fixed.course.key, wish.course.key],
          message: `「${wish.course.title}」與不用登記的「${fixed.course.title}」時段重疊（會落選）`,
        });
      }
    });
  });

  // 3. 模擬結果裡的考試或活動衝堂
  const sim = simulateWishlist(entries, profile, rules, options);
  const timedEvents = sim.got.flatMap((entry) => entryAllEvents(entry)
    .filter((event) => event.day !== undefined && event.start !== undefined && event.end !== undefined)
    .map((event) => ({ entry, event })));
  timedEvents.forEach((first, index) => {
    // 考試 vs 每週課
    sim.got.forEach((other) => {
      if (other.course.key === first.entry.course.key) return;
      if (entryAllMeetings(other).some((m) => m.day === first.event.day && overlapsRange({ start: first.event.start!, end: first.event.end! }, m))) {
        push({
          type: 'event',
          courseKeys: [first.entry.course.key, other.course.key],
          message: `${first.entry.course.title}的${first.event.label}與 ${other.course.title} 時段重疊`,
        });
      }
    });
    // 考試 vs 考試
    timedEvents.slice(index + 1).forEach((second) => {
      if (first.entry.course.key === second.entry.course.key) return;
      const a = first.event;
      const b = second.event;
      if (a.date && b.date && a.date !== b.date) return;
      if (a.week !== undefined && b.week !== undefined && a.week !== b.week) return;
      if (a.day === b.day && overlapsRange({ start: a.start!, end: a.end! }, { start: b.start!, end: b.end! })) {
        push({
          type: 'event',
          courseKeys: [first.entry.course.key, second.entry.course.key],
          message: `${first.entry.course.title}的${a.label}與 ${second.entry.course.title}的${b.label} 時段重疊`,
        });
      }
    });
  });

  return conflicts;
}

// ── 加退選保留／不保留與補洞引導（規格第 9 節、裁判 §3.5）──

export type AddDropSituation =
  | 'first-won'
  | 'backup-won'
  | 'all-lost'
  | 'stage1-lost-not-reregistered'
  | 'unconflicted-wait';

export interface AddDropCard {
  id: string;
  situation: AddDropSituation;
  title: string;
  entries: ScheduleEntry[];
  advice: string;
  /** 可讓畫面開「找同時段的課」的參考課 key。 */
  fillSlotKey?: string;
}

export interface AddDropGuidance {
  cards: AddDropCard[];
  unmarkedCount: number;
  commonReminders: string[];
}

export function buildAddDropGuidance(
  entries: readonly ScheduleEntry[],
  profile: IdentityProfile,
  rules: EnrollmentRules,
): AddDropGuidance {
  const analysis = buildSlotGroups(entries, rules, { profile });
  const cards: AddDropCard[] = [];
  const addDropLimit = rules.registrationLimits?.addDrop ?? 50;

  // 已選上（含不用登記）的課，用來判斷單門遞補課是否不與任何已選上課衝堂
  const gotEntries = [
    ...analysis.fixedEntries,
    ...analysis.wishlistEntries.filter((e) => e.item.result === 'got'),
  ];

  // 加退選階段不再區分一／二階：依跨階段實際時段重疊建立連通群組（維持原本志願順序）
  const wishlist = analysis.wishlistEntries;
  const visited = new Set<number>();
  const crossStageGroups: ScheduleEntry[][] = [];
  for (let i = 0; i < wishlist.length; i += 1) {
    if (visited.has(i)) continue;
    const componentIdx: number[] = [];
    const queue = [i];
    visited.add(i);
    while (queue.length) {
      const curr = queue.shift()!;
      componentIdx.push(curr);
      const currEntry = wishlist[curr]!;
      for (let j = 0; j < wishlist.length; j += 1) {
        if (visited.has(j)) continue;
        if (entriesOverlap(currEntry, wishlist[j]!)) {
          visited.add(j);
          queue.push(j);
        }
      }
    }
    componentIdx.sort((a, b) => a - b);
    crossStageGroups.push(componentIdx.map((idx) => wishlist[idx]!));
  }

  for (const groupEntries of crossStageGroups) {
    const hasAnyState = groupEntries.some((e) => e.item.result !== undefined || e.item.stage1Result === 'lost');
    if (!hasAnyState) continue;

    const first = groupEntries[0]!;
    const won = groupEntries.find((e) => e.item.result === 'got');
    const waits = groupEntries.filter((e) => e.item.result === 'wait');
    const lost = groupEntries.filter((e) => e.item.result === 'lost' || (e.item.stage1Result === 'lost' && e.item.result === undefined));
    const activeEntries = groupEntries.filter((e) => e.item.result !== 'dropped');

    // 全組只剩「不要了」就不主動提醒補課
    if (activeEntries.length === 0) continue;

    // 單門遞補且不跟任何已選上／不用登記的課衝堂
    if (groupEntries.length === 1 && waits.length === 1) {
      const w = waits[0]!;
      const clashesGot = gotEntries.some((g) => g.course.key !== w.course.key && entriesOverlap(g, w));
      if (!clashesGot) {
        cards.push({
          id: `add-${w.course.key}`,
          situation: 'unconflicted-wait',
          title: w.course.title,
          entries: [w],
          advice: `「${w.course.title}」目前在遞補中，且不與任何已選上課程衝堂：有缺額就會自動補上，不想要的話請自行刪除。`,
        });
        continue;
      }
    }

    const groupId = `addgrp-${first.course.key}`;
    if (won) {
      const wonIndex = groupEntries.indexOf(won);
      const waitsBeforeWon = waits.filter((w) => groupEntries.indexOf(w) < wonIndex);
      if (waitsBeforeWon.length > 0) {
        const target = waitsBeforeWon[0]!;
        cards.push({
          id: groupId,
          situation: 'backup-won',
          title: `${target.course.title}／${won.course.title}`,
          entries: groupEntries,
          advice: `你選上備案「${won.course.title}」，志願排在前面的「${target.course.title}」還在遞補。想繼續等它：在選課清單把「${won.course.title}」設「不保留」、在遞補清單把「${target.course.title}」設「保留」，並先刪除同格其他不要的遞補課。滿意備案就維持「保留」並刪掉遞補。`,
        });
      } else {
        cards.push({
          id: groupId,
          situation: 'first-won',
          title: won.course.title,
          entries: groupEntries,
          advice: waits.length
            ? `「${won.course.title}」已選上。同格還在遞補中的「${waits.map((w) => w.course.title).join('、')}」建議刪除（會佔加退選 ${addDropLimit} 科上限）；不刪也不會擠掉已保留的課。`
            : `「${won.course.title}」已選上，這格不用動。`,
        });
      }
    } else if (groupEntries.length === 1 && first.item.stage1Result === 'lost' && first.item.result === undefined) {
      cards.push({
        id: `s1lost-${first.course.key}`,
        situation: 'stage1-lost-not-reregistered',
        title: first.course.title,
        entries: [first],
        advice: `「${first.course.title}」一階落選後未被列入遞補，加退選期間可以直接重新登記。`,
        fillSlotKey: first.course.key,
      });
    } else if (waits.length > 0 || lost.length > 0) {
      const waitText = waits.length ? `還在遞補中：${waits.map((w) => w.course.title).join('、')}。` : '';
      const lostText = lost.length ? `未列入遞補：${lost.map((l) => l.course.title).join('、')}（加退選可直接重新登記）。` : '';
      cards.push({
        id: groupId,
        situation: 'all-lost',
        title: (waits[0] ?? lost[0] ?? first).course.title,
        entries: groupEntries,
        advice: `這格目前都沒選上。${waitText}${lostText}可以查看剩餘名額，或找同時段還能加選的課。`,
        fillSlotKey: (waits[0] ?? lost[0] ?? first).course.key,
      });
    }
  }

  const unmarkedCount = analysis.wishlistEntries.filter((e) => e.item.result === undefined).length;

  return {
    cards,
    unmarkedCount,
    commonReminders: [
      '「不保留」不等於退選，確定不要的課請自行刪除。',
      '加退選最後一天 17:00 會先排除衝堂，再做最後一次遞補。',
      `遞補加登記上限為 ${addDropLimit} 科。`,
    ],
  };
}
