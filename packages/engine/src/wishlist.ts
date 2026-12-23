// 志願表核心引擎（規格 2026-12-13 第 4、5、9 節）：
// - 存順序（Plan.items 陣列順序＝整表志願順序），不另開序號欄位；
// - 時段群組＝同階段重疊連通分量（含從備註解析的實習時段）；
// - 預設分層排法（所有第一志願先於備案，同層保留原序）；
// - 「假如每門都有位子」官方規則分發模擬（一階先於二階、灌檔分派優先保留、衝堂與同課異班、分發門數上限、學分上限；明說不是機率）；
// - 一階／二階登記清單，志願序 1、2、3…（含一階結果標記後的二階重算、要先確認的課、不能自己登記的課）；
// - 志願表感知的衝堂檢查與加退選保留／不保留引導。

import type { SeasonPhaseId } from './calendar.ts';
import { normalizeSearchText } from './catalog.ts';
import { extractExtraExamEvents, extractPracticeMeetings, selfRegistrationBlock } from './courseInsights.ts';
import { evaluateEligibility, type IdentityProfile } from './eligibility.ts';
import type { CourseEvent } from './official/course.ts';
import type { Meeting } from './periods.ts';
import {
  courseCategory,
  creditLimits,
  creditMinimumNote,
  registrationStage,
  type CourseCategory,
  type EnrollmentRules,
} from './rules.ts';
import {
  autoEnrollInfo,
  isClassAutoEnrolled,
  parseClassName,
  rolloverHint,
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

/** 備註寫明整門課不讓學生自己登記時的原因；自己登記不到，所以不進登記清單。 */
const selfBlockReason = (entry: ScheduleEntry) => selfRegistrationBlock(entry.course.restrictionText ?? '');

/**
 * 這門課對學生是否為不用自己登記（灌檔／分派／轉檔／大一英文，或學生已標成 registered／enrolled）。
 * conditional＝要看上學期有沒有修過（上下轉檔），學生得先去選課清單確認。
 */
export function entryAutoEnrollInfo(entry: ScheduleEntry, profile: IdentityProfile): { isFixed: boolean; reason: string | null; conditional: boolean } {
  if (entry.item.status === 'enrolled') return { isFixed: true, reason: '已選上', conditional: false };
  if (entry.item.status === 'registered') return { isFixed: true, reason: '已灌檔，不用登記', conditional: false };
  const className: ClassName | null = profile.className ? parseClassName(profile.className) : null;
  // 要申請或報名才由系上加的課（移地教學、程式檢定），開課班級寫了全系也不會每個人都有；本班的必修灌檔才算。
  const ownRequired = className !== null && entry.course.official?.requirementKind === '必修' && isClassAutoEnrolled(entry.course, className);
  const info = !ownRequired && selfBlockReason(entry) ? null : autoEnrollInfo(entry.course, className, profile);
  return info ? { isFixed: true, ...info } : { isFixed: false, reason: null, conditional: false };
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
  /** 不用登記（灌檔／分派／已選上）的課；上下轉檔（conditional）也算在這裡。 */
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
    | 'distribution-cap'
    | 'not-self-register';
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

    const selfBlock = selfBlockReason(entry);
    if (selfBlock) {
      rejected[entry.course.key] = { reason: `登記不到（${selfBlock}）` };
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

  // 備註寫明不能自己登記的課：不算進兩階段的登記門數，也不提醒它的順序和備案。
  const registrable = (entry: ScheduleEntry) => !selfBlockReason(entry);
  const stage1Register = stage1Wishlist.filter(registrable);
  const stage2Register = stage2Queue.filter(registrable);

  // 必出提醒（裁判 §3.3）
  // 0. 不能自己登記的課（已標選上的不用再說）
  analysis.wishlistEntries.forEach((entry) => {
    const reason = selfBlockReason(entry);
    if (!reason || got.some((g) => g.course.key === entry.course.key)) return;
    warnings.push({
      kind: 'not-self-register',
      severity: 'warn',
      message: `「${entry.course.title}」不會放進登記清單：${reason}。`,
      courseKeys: [entry.course.key],
    });
  });

  // 1. 登記課跟灌檔／分派課衝堂（J4）
  analysis.wishlistEntries.filter(registrable).forEach((wish) => {
    const fixedHit = analysis.fixedEntries.find((fixed) => entriesOverlap(fixed, wish));
    if (fixedHit) {
      const fixedTitle = fixedHit.course.title;
      warnings.push({
        kind: 'auto-clash',
        severity: 'warn',
        message: entryAutoEnrollInfo(fixedHit, profile).conditional
          ? `「${wish.course.title}」跟「${fixedTitle}」衝堂。如果學校有幫你放好「${fixedTitle}」，這門會落選，除非把「${fixedTitle}」設不保留或退選。`
          : `「${wish.course.title}」跟不用登記的「${fixedTitle}」衝堂，這門會落選，除非把「${fixedTitle}」設不保留或退選。`,
        courseKeys: [wish.course.key, fixedHit.course.key],
      });
    }
  });

  // 2. 第一志願是二階、備案是一階（J3）
  analysis.stage2BeforeStage1.forEach(({ stage2, stage1 }) => {
    if (!registrable(stage2) || !registrable(stage1)) return;
    warnings.push({
      kind: 'stage2-before-stage1',
      severity: 'warn',
      message: `「${stage2.course.title}」（二階）排在「${stage1.course.title}」（一階）前面，但一階會先分發「${stage1.course.title}」。選上後想換成「${stage2.course.title}」：二階登記它，並把「${stage1.course.title}」設「不保留」。沒換到，「${stage1.course.title}」還在。`,
      courseKeys: [stage2.course.key, stage1.course.key],
    });
  });

  // 3. 學分下限與上限
  if (limits && entries.length > 0) {
    if (credits < limits.minimum) {
      warnings.push({
        kind: 'credit-minimum',
        severity: 'warn',
        message: `如果每門都有位子，目前拿到 ${credits} 學分，低於下限 ${limits.minimum} 學分；學分不足，該學期的學分與成績都不計（需於期限內申請減修）。${creditMinimumNote(profile) ?? ''}`,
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
  if (stage1Register.length > regLimit) {
    warnings.push({
      kind: 'stage-limit-30',
      severity: 'warn',
      message: `一階清單目前有 ${stage1Register.length} 門，超過官方登記上限 ${regLimit} 科。`,
      courseKeys: stage1Register.map((e) => e.course.key),
    });
  }
  if (stage2Register.length > regLimit) {
    warnings.push({
      kind: 'stage-limit-30',
      severity: 'warn',
      message: `二階清單目前有 ${stage2Register.length} 門，超過官方登記上限 ${regLimit} 科。`,
      courseKeys: stage2Register.map((e) => e.course.key),
    });
  }

  // 5. 同名不同代碼重複修習
  analysis.duplicateTitleWarnings.forEach(({ title, entries: dupes }) => {
    warnings.push({
      kind: 'duplicate-title',
      severity: 'warn',
      message: `「${title}」排了兩門不同課號的課，只能留一門。兩門都選上的話，加簽退課結束後會被當成重複修習刪掉。`,
      courseKeys: dupes.map((e) => e.course.key),
    });
  });

  // 6. 二階單門沒有備案提醒
  analysis.slotGroups
    .filter((group) => group.stage === 2 && group.entries.length === 1 && registrable(group.entries[0]!))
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
    stage1Count: stage1Register.length,
    stage2Count: stage2Register.length,
    warnings,
  };
}

// ── 一階／二階登記清單（規格 4.6、5；裁判 §3.1、§3.4）──

export interface RegistrationItem {
  entry: ScheduleEntry;
  /** 志願序 1、2、3…：學校只要求 01 到 99、不重複，越小越優先。 */
  rank: number;
  needsStageConfirm: boolean;
  /** 跟一階課重疊或同科時，說明要先做什麼（換課要設「不保留」），或什麼情況就不用登記。 */
  conditionalNote?: string;
  /** 上下轉檔的課：及格才會自動放好，沒修過要自己登記。 */
  rolloverHint?: string;
}

export interface OmittedRegistrationItem {
  entry: ScheduleEntry;
  reason: string;
}

export interface ReasonedEntry {
  entry: ScheduleEntry;
  reason: string;
}

export interface RegistrationList {
  stage: 1 | 2;
  /** 這個階段要自己登記的課，順序就是志願順序。 */
  items: RegistrationItem[];
  omitted: OmittedRegistrationItem[];
  /** 學校可能已經放好的課（上下轉檔）：先去選課清單看，沒有才登記。 */
  confirmFirst: ReasonedEntry[];
  /** 備註寫明不能自己登記的課：不在 items 裡，要告訴學生為什麼。 */
  notSelfRegister: ReasonedEntry[];
  /** 一階落選並自動帶入二階重新登記的專業課。 */
  readdedFromStage1: ScheduleEntry[];
  /** 二階時還沒標一階結果的一階課：沒上就要重新登記，所以一定要列給學生看。 */
  unmarkedStage1: ScheduleEntry[];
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
  const blockedReason = (entry: ScheduleEntry): string | null => {
    const { status, reasons } = evaluateEligibility(entry.course.eligibility, profile, options.termLabel ? { termLabel: options.termLabel } : {});
    return status === 'blocked' || status === 'unavailable' ? reasons[0]?.replace(/。$/, '') ?? '你的資格登記不到' : null;
  };
  const isBlocked = (entry: ScheduleEntry) => blockedReason(entry) !== null;

  const stageInfo = (entry: ScheduleEntry) => registrationStage(entry.course, rules);
  // 一階清單只放一階的課；二階全部科目都開放，一階沒處理到的也還要處理。
  const inThisStage = (entry: ScheduleEntry) => (stage === 1 ? stageInfo(entry).stage === 1 : entry.item.stage1Result !== 'got');

  const eligibleWishlist = analysis.wishlistEntries.filter((entry) => Boolean(entry.course.code) && !isBlocked(entry) && !selfBlockReason(entry));
  const notSelfRegister: ReasonedEntry[] = analysis.wishlistEntries.flatMap((entry) => {
    const reason = selfBlockReason(entry) ?? (entry.course.code ? blockedReason(entry) : null);
    return reason && inThisStage(entry) ? [{ entry, reason }] : [];
  });
  const confirmFirst: ReasonedEntry[] = analysis.fixedEntries.flatMap((entry) => {
    const { conditional, reason } = entryAutoEnrollInfo(entry, profile);
    return conditional && reason && entry.course.code && !isBlocked(entry) && inThisStage(entry) ? [{ entry, reason }] : [];
  });

  const stage1All = eligibleWishlist.filter((entry) => stageInfo(entry).stage === 1);

  let rawEntries: ScheduleEntry[] = [];
  const omitted: OmittedRegistrationItem[] = [];
  let readdedFromStage1: ScheduleEntry[] = [];
  const conditionalNotes = new Map<string, string>();

  if (stage === 1) {
    rawEntries = stage1All;
  } else {
    const stage1Won = stage1All.filter((entry) => entry.item.stage1Result === 'got');
    const stage1Lost = stage1All.filter((entry) => entry.item.stage1Result === 'lost');
    const stage1Unmarked = stage1All.filter((entry) => entry.item.stage1Result === undefined);
    const order = new Map(analysis.wishlistEntries.map((entry, index) => [entry.course.key, index]));
    const isAhead = (first: ScheduleEntry, second: ScheduleEntry) => order.get(first.course.key)! < order.get(second.course.key)!;
    const clashes = (first: ScheduleEntry, second: ScheduleEntry) => entriesOverlap(first, second) || isSameSubject(first.course, second.course);
    const titles = (list: readonly ScheduleEntry[]) => list.map(({ course }) => `「${course.title}」`).join('');

    // 依原本 items 順序交錯排入（保留一階落選課原本的優先序）
    const lostKeys = new Set(stage1Lost.map((e) => e.course.key));
    const candidates = eligibleWishlist.filter((entry) => stageInfo(entry).stage === 2 || lostKeys.has(entry.course.key));

    for (const candidate of candidates) {
      const blockers = stage1Won.filter((won) => clashes(won, candidate));
      const preferred = blockers.find((won) => isAhead(won, candidate));
      if (preferred) {
        omitted.push({
          entry: candidate,
          reason: isSameSubject(preferred.course, candidate.course)
            ? `一階已選上「${preferred.course.title}」另一班，不用再登記`
            : `一階已選上同時段的「${preferred.course.title}」，不用再登記`,
        });
        continue;
      }
      // 排得比已選上的還前面，就是更想要這門：留著，講怎麼換（須知 8-2(四)5、選課說明「換課、換班」）。
      const unmarked = stage1Unmarked.filter((entry) => clashes(entry, candidate));
      const unmarkedPreferred = unmarked.find((entry) => isAhead(entry, candidate));
      if (blockers.length) {
        conditionalNotes.set(candidate.course.key, `想換成這門：先把${titles(blockers)}設「不保留」，這門設「保留」。沒換到，${titles(blockers)}還在。`);
      } else if (unmarkedPreferred) {
        conditionalNotes.set(candidate.course.key, `如果一階已選上「${unmarkedPreferred.course.title}」，這門就不用登記`);
      } else if (unmarked.length) {
        conditionalNotes.set(candidate.course.key, `如果一階選上${titles(unmarked)}又想換成這門：先把${titles(unmarked)}設「不保留」，這門設「保留」。`);
      }
      rawEntries.push(candidate);
    }
    // 只算真的放進二階清單的一階落選課；跟一階已選上的課衝堂而被略過的，列在 omitted，不算「已自動放進」。
    const placed = new Set(rawEntries.map((e) => e.course.key));
    readdedFromStage1 = stage1Lost.filter((e) => placed.has(e.course.key));
  }

  const items: RegistrationItem[] = rawEntries.map((entry, index) => {
    const note = conditionalNotes.get(entry.course.key);
    const hint = rolloverHint(entry.course);
    return {
      entry,
      rank: index + 1,
      needsStageConfirm: stageInfo(entry).needsConfirm,
      ...(note ? { conditionalNote: note } : {}),
      ...(hint ? { rolloverHint: hint } : {}),
    };
  });

  return {
    stage,
    items,
    omitted,
    confirmFirst,
    notSelfRegister,
    readdedFromStage1,
    unmarkedStage1: stage === 2 ? stage1All.filter((entry) => entry.item.stage1Result === undefined) : [],
    exceedsLimit: items.length > limit,
    limit,
  };
}

/** 產出給剪貼簿或手機「傳給自己（系統分享）」的純文字清單（網址裡不放清單）。 */
export function formatRegistrationShareText(list: RegistrationList, stage: 1 | 2, termLabel: string): string {
  const header = `Campusward ${termLabel} 第${stage === 1 ? '一' : '二'}階段登記清單（共 ${list.items.length} 門）`;
  const line = (entry: ScheduleEntry) => `${entry.course.code ?? ''}  ${entry.course.title}`;
  const rows = list.items.map(({ rank, entry }) => `${rank}  ${line(entry)}`);
  const checkFirst = list.confirmFirst.length
    ? ['先看選課清單，沒有這幾門才登記：', ...list.confirmFirst.map(({ entry }) => line(entry))]
    : [];
  const unmarked = list.unmarkedStage1.length ? ['這幾門一階沒上才要登記：', ...list.unmarkedStage1.map(line)] : [];
  return [header, ...rows, ...checkFirst, ...unmarked, '存檔後看到「作業完成」才算登記好。'].join('\n');
}

/** 學校「批量登記」吃的格式：九碼課號用半形逗號隔開，沒有空格和換行，順序就是志願順序。 */
export function formatBatchCodes(list: RegistrationList): string {
  return list.items.flatMap(({ entry }) => entry.course.code ?? []).join(',');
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

/**
 * 加退選遞補時，已選上的課會不會擋住這門（須知 8-2(五)3、8-5 3.C）：
 * 時間重疊、科目名稱相同，或同屬每學期限 1 門的類別（002、031、032、045）。回傳給學生看的說法，不擋回 null。
 */
function addDropClash(won: ScheduleCourse, wait: ScheduleCourse, overlap: boolean, singlePrefixes: readonly string[]): string | null {
  if (isSameSubject(won, wait) || isDuplicateTitleDifferentCode(won, wait)) return '是同一科';
  if (overlap) return '衝堂';
  const prefix = singlePrefixes.find((code) => won.code?.startsWith(code) && wait.code?.startsWith(code));
  return prefix ? `都是${SINGLE_PREFIX_LABELS[prefix] ?? '同一類'}，一學期只能一門` : null;
}

export function buildAddDropGuidance(
  entries: readonly ScheduleEntry[],
  profile: IdentityProfile,
  rules: EnrollmentRules,
): AddDropGuidance {
  const analysis = buildSlotGroups(entries, rules, { profile });
  const cards: AddDropCard[] = [];
  const addDropLimit = rules.registrationLimits?.addDrop ?? 50;

  // 已選上（含不用登記）的課：擋得住遞補的課
  const gotEntries = [
    ...analysis.fixedEntries.filter((e) => e.item.result !== 'dropped' && e.item.result !== 'lost'),
    ...analysis.wishlistEntries.filter((e) => e.item.result === 'got'),
  ];
  const singlePrefixes = rules.codePrefixes.singlePerTerm ?? DEFAULT_SINGLE_PREFIXES;
  const blockersOf = (wait: ScheduleEntry) => gotEntries.flatMap((won) => {
    const why = addDropClash(won.course, wait.course, entriesOverlap(won, wait), singlePrefixes);
    return why && won.course.key !== wait.course.key ? [{ won, why }] : [];
  });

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

    // 遞補中的課分三種：想換過去（排在擋住它的課前面，或被別格的課擋住）、排在已選上的後面、沒有課擋著。
    const blocked = waits.map((wait) => ({ wait, blockers: blockersOf(wait) })).filter(({ blockers }) => blockers.length);
    const behind = blocked.filter(({ wait, blockers }) => blockers.every(({ won: other }) => {
      const position = groupEntries.indexOf(other);
      return position >= 0 && position < groupEntries.indexOf(wait);
    })).map(({ wait }) => wait);
    const swaps = blocked.filter(({ wait }) => !behind.includes(wait));
    const free = waits.filter((wait) => !blocked.some((item) => item.wait === wait));

    const groupId = `addgrp-${first.course.key}`;
    swaps.forEach(({ wait, blockers }, index) => {
      const title = wait.course.title;
      const wonTitles = blockers.map(({ won: other }) => `「${other.course.title}」`).join('');
      const clashText = blockers.map(({ won: other, why }) => `和已選上的「${other.course.title}」${why}`).join('，');
      const leftover = index === swaps.length - 1 && behind.length
        ? `${behind.map(({ course }) => `「${course.title}」`).join('')}排在後面，也可以刪掉。`
        : '';
      cards.push({
        id: index === 0 ? groupId : `${groupId}-${wait.course.key}`,
        situation: 'backup-won',
        title: `${title}／${blockers[0]!.won.course.title}`,
        entries: groupEntries,
        advice: `「${title}」${clashText}，有缺額也不會自動補上。想換：把${wonTitles}設「不保留」，把「${title}」設「保留」，補上後${wonTitles}會被換掉。不想換：把「${title}」從遞補清單刪掉。${leftover}`,
      });
    });
    // 沒被擋住的遞補課：自己一格，或同格已經有課選上，都直接等。
    if (groupEntries.length === 1 || won) {
      free.forEach((wait) => cards.push({
        id: `add-${wait.course.key}`,
        situation: 'unconflicted-wait',
        title: wait.course.title,
        entries: [wait],
        advice: `「${wait.course.title}」在遞補中，沒有課擋著：有缺額就會自動補上。不想要就自己刪除。`,
      }));
      if (groupEntries.length === 1 && waits.length) continue;
    }

    if (won) {
      if (!swaps.some(({ blockers }) => blockers.some(({ won: other }) => other === won))) {
        cards.push({
          id: swaps.length ? `${groupId}-won` : groupId,
          situation: 'first-won',
          title: won.course.title,
          entries: groupEntries,
          advice: behind.length
            ? `「${won.course.title}」已選上。同格還在遞補中的「${behind.map((w) => w.course.title).join('、')}」建議刪除（會佔加退選 ${addDropLimit} 科上限）；不刪也不會擠掉已保留的課。`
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
    } else if (free.length > 0 || lost.length > 0) {
      const waitText = free.length ? `還在遞補中：${free.map((w) => w.course.title).join('、')}。` : '';
      const lostText = lost.length ? `未列入遞補：${lost.map((l) => l.course.title).join('、')}（加退選可直接重新登記）。` : '';
      cards.push({
        id: swaps.length ? `${groupId}-lost` : groupId,
        situation: 'all-lost',
        title: (free[0] ?? lost[0] ?? first).course.title,
        entries: groupEntries,
        advice: `這格目前都沒選上。${waitText}${lostText}可以查看剩餘名額，或找同時段還能加選的課。`,
        fillSlotKey: (free[0] ?? lost[0] ?? first).course.key,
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
