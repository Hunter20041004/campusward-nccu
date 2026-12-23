// AI 變更方案：模型只能從有限動作清單選擇（設計 6.2），引擎解析、驗證後一次套用，成為單一復原單位。
// 身分與資格條件不在動作清單裡，型別與結構驗證都無法表達。

import { z } from 'zod';
import { evaluateEligibility, type IdentityProfile } from '../eligibility.ts';
import { validateInternshipSettings } from '../internship.ts';
import { applyChanges, lockedRemovals, type ApplyResult, type Change, type PlannerState, type Preferences } from '../plans.ts';
import type { EnrollmentRules } from '../rules.ts';
import { autoEnrollInfo, formatClassName, isAutoEnrolledForStudent, isClassRequiredCourse, parseClassName } from '../schedule/classPlan.ts';
import type { PlanItem, ScheduleCourse } from '../schedule/selection.ts';
import { simulateWishlist } from '../wishlist.ts';
import { validateSchedule, type ScheduleValidation, type Violation } from './validate.ts';

export const MAX_CHANGE_ACTIONS = 20;
export const MAX_WISHLIST_COURSES = 60;

export class AiContractError extends Error {
  constructor(message = 'AI 回覆格式不正確。') {
    super(message);
    this.name = 'AiContractError';
  }
}

const CourseRef = z.string().trim().min(1).max(40);
const InternshipSchema = z.object({
  targetDays: z.number(),
  start: z.string().max(5),
  end: z.string().max(5),
  mode: z.enum(['auto', 'fixed']),
  fixedDays: z.record(z.string().regex(/^[1-5]$/), z.enum(['full', 'morning', 'afternoon', 'none'])),
}).strict();

const ActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('addCandidate'), course: CourseRef }).strict(),
  z.object({ type: z.literal('removeCandidate'), course: CourseRef }).strict(),
  z.object({ type: z.literal('addToSchedule'), course: CourseRef }).strict(),
  z.object({ type: z.literal('removeFromSchedule'), course: CourseRef }).strict(),
  z.object({ type: z.literal('setAttendance'), course: CourseRef, attendance: z.enum(['sync', 'async']) }).strict(),
  z.object({ type: z.literal('createPlan'), name: z.string().trim().min(1).max(40) }).strict(),
  z.object({ type: z.literal('switchPlan'), planId: z.string().regex(/^plan-\d{1,4}$/) }).strict(),
  z.object({
    type: z.literal('setPreference'),
    freeDays: z.array(z.number().int().min(1).max(7)).max(7).optional(),
    internship: InternshipSchema.optional(),
  }).strict(),
  z.object({ type: z.literal('searchCourses'), query: z.string().max(200) }).strict(),
  z.object({ type: z.literal('openCourse'), course: CourseRef }).strict(),
  z.object({ type: z.literal('answer'), text: z.string().max(4000) }).strict(),
  z.object({ type: z.literal('recommendCareer'), direction: z.string().max(1000) }).strict(),
  z.object({
    type: z.literal('setWishlist'),
    courses: z.array(z.object({
      course: CourseRef,
      reason: z.string().max(240).optional(),
    }).strict()).min(1).max(MAX_WISHLIST_COURSES),
  }).strict(),
  z.object({
    type: z.literal('moveInWishlist'),
    course: CourseRef,
    position: z.number().int().min(1).max(MAX_WISHLIST_COURSES),
  }).strict(),
  z.object({
    type: z.literal('markResult'),
    course: CourseRef,
    stage: z.enum(['stage1', 'final']),
    result: z.enum(['got', 'wait', 'lost', 'dropped']),
  }).strict(),
]);

const ResponseSchema = z.object({ actions: z.array(ActionSchema).max(60) }).strict();

export type AiAction = z.infer<typeof ActionSchema>;
export type AiRequest = Extract<AiAction, { type: 'searchCourses' | 'openCourse' | 'answer' | 'recommendCareer' }>;

const CHANGE_TYPES = new Set([
  'addCandidate', 'removeCandidate', 'addToSchedule', 'removeFromSchedule',
  'setAttendance', 'createPlan', 'switchPlan', 'setPreference',
  'setWishlist', 'moveInWishlist', 'markResult',
]);

function parseJsonObject(content: string): unknown {
  try {
    const source = String(content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const value: unknown = JSON.parse(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw new AiContractError();
  }
}

function editDistance(first: string, second: string): number {
  let previous = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (let i = 1; i <= first.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= second.length; j += 1) {
      current[j] = first[i - 1] === second[j - 1]
        ? previous[j - 1]!
        : Math.min(previous[j - 1]!, previous[j]!, current[j - 1]!) + 1;
    }
    previous = current;
  }
  return previous[second.length]!;
}

/**
 * 課程參照：完整 key、官方課號，或差 1–2 字且「最接近者唯一」的課號（AI 打錯字）。其餘一律視為未知課程。
 * 移除類動作不猜（fuzzy 為 false）：猜錯會拿掉學生沒要拿掉的課。
 */
function resolveCourse(reference: string, catalog: ReadonlyMap<string, ScheduleCourse>, byCode: ReadonlyMap<string, string>, fuzzy: boolean): string {
  if (catalog.has(reference)) return reference;
  const exact = byCode.get(reference);
  if (exact) return exact;
  if (!fuzzy) throw new AiContractError(`AI 回覆包含未知課程：${reference}`);
  let best = 3;
  let matches: string[] = [];
  byCode.forEach((key, code) => {
    const distance = editDistance(reference, code);
    if (distance < best) {
      best = distance;
      matches = [key];
    } else if (distance === best) {
      matches.push(key);
    }
  });
  if (matches.length === 1 && matches[0]) return matches[0];
  throw new AiContractError(`AI 回覆包含未知課程：${reference}`);
}

/** AI 寫錯、由引擎修正的課號；畫面要標示「已修正課號」。 */
export interface CourseCorrection {
  from: string;
  key: string;
}

export interface ParsedAiActions {
  changes: Change[];
  requests: AiRequest[];
  corrections: CourseCorrection[];
  /** setWishlist 每門課附上的白話理由（key → reason）。 */
  reasons?: Record<string, string>;
}

export function parseAiActions(content: string, catalog: ReadonlyMap<string, ScheduleCourse>): ParsedAiActions {
  const parsed = ResponseSchema.safeParse(parseJsonObject(content));
  if (!parsed.success) throw new AiContractError();
  const actions = parsed.data.actions;
  const changeCount = actions.filter(({ type }) => CHANGE_TYPES.has(type)).length;
  if (changeCount > MAX_CHANGE_ACTIONS) throw new AiContractError(`一次最多 ${MAX_CHANGE_ACTIONS} 個變更。`);
  const changes: Change[] = [];
  const requests: AiRequest[] = [];
  const corrections: CourseCorrection[] = [];
  const reasons: Record<string, string> = {};
  const byCode = new Map([...catalog.values()].filter((course) => course.code).map((course) => [course.code!, course.key]));
  const resolve = (reference: string, fuzzy = true) => {
    const key = resolveCourse(reference, catalog, byCode, fuzzy);
    const corrected = key !== reference && catalog.get(key)?.code !== reference;
    if (corrected && !corrections.some((entry) => entry.from === reference && entry.key === key)) corrections.push({ from: reference, key });
    return key;
  };
  actions.forEach((action) => {
    switch (action.type) {
      case 'addCandidate':
      case 'addToSchedule':
        changes.push({ type: action.type, key: resolve(action.course) });
        break;
      case 'removeCandidate':
      case 'removeFromSchedule':
        changes.push({ type: action.type, key: resolve(action.course, false) });
        break;
      case 'setAttendance':
        changes.push({ type: 'setAttendance', key: resolve(action.course), attendance: action.attendance });
        break;
      case 'createPlan':
      case 'switchPlan':
        changes.push(action);
        break;
      case 'setPreference':
        changes.push({
          type: 'setPreference',
          ...(action.freeDays ? { freeDays: action.freeDays } : {}),
          ...(action.internship ? { internship: action.internship } : {}),
        });
        break;
      case 'setWishlist': {
        const orderedKeys: string[] = [];
        for (const item of action.courses) {
          const key = resolve(item.course);
          if (!orderedKeys.includes(key)) {
            orderedKeys.push(key);
            changes.push({ type: 'addToSchedule', key });
          }
          if (item.reason?.trim()) reasons[key] = item.reason.trim();
        }
        if (orderedKeys.length) changes.push({ type: 'reorderItems', keys: orderedKeys });
        break;
      }
      case 'moveInWishlist':
        changes.push({ type: 'moveItem', key: resolve(action.course), toIndex: action.position - 1 });
        break;
      case 'markResult': {
        const key = resolve(action.course, false);
        if (action.stage === 'stage1') {
          if (action.result !== 'got' && action.result !== 'lost') throw new AiContractError('一階結果只能標記選上或沒上。');
          changes.push({ type: 'setResult', key, stage: 'stage1', result: action.result });
        } else {
          changes.push({ type: 'setResult', key, stage: 'final', result: action.result });
        }
        break;
      }
      case 'openCourse':
        requests.push({ type: 'openCourse', course: resolve(action.course) });
        break;
      default:
        requests.push(action);
    }
  });
  return {
    changes,
    requests,
    corrections,
    ...(Object.keys(reasons).length ? { reasons } : {}),
  };
}

export interface AiApplyContext {
  profile: IdentityProfile;
  termLabel?: string;
  maximumCredits?: number;
  minimumInternshipDays?: number;
  autoBackupLimit?: number;
  replaceOldestAutoBackup?: boolean;
  /** 志願表模式（規格 8 節）：同時段重疊當成備案只警示不擋，每階段超過 30 門／資格被擋／移走灌檔課直接拒絕。 */
  mode?: 'schedule' | 'wishlist';
  rules?: EnrollmentRules;
}

/** 檢查 AI 給的推薦理由是否與預先整理欄位矛盾；矛盾時標成「小山的看法」（規格第 8 節、裁判 §3.8）。 */
export function verifyAiReason(
  reason: string,
  insights?: { hasExam: 'none' | 'yes' | 'unknown'; groupWork: 'yes' | 'none' | 'unknown'; attendanceTracked: boolean } | null,
): { text: string; unverifiedOpinion: boolean } {
  const text = reason.trim();
  if (!insights || !text) return { text, unverifiedOpinion: false };
  const claimsNoExam = /沒有考試|不用考試|無考試|不考試|沒考試|免考試/.test(text);
  // 先剝除否定片語（如「沒有期中考」「無期末考」），再檢查剩餘文字是否正向宣稱有考試。
  const withoutNegatedExam = text.replace(/(?:沒有|沒|無|不用|不須|不需|免)(?:任何)?(?:期中|期末|隨堂|小)?考(?:試)?/g, '');
  const claimsExam = /有考試|期中考|期末考|有小考|要考試/.test(withoutNegatedExam);
  const claimsNoGroup = /不分組|不用分組|無分組/.test(text);
  const claimsNoRollCall = /不點名|不用點名|沒點名/.test(text);
  const contradicts = (claimsNoExam && insights.hasExam === 'yes')
    || (claimsExam && insights.hasExam === 'none')
    || (claimsNoGroup && insights.groupWork === 'yes')
    || (claimsNoRollCall && insights.attendanceTracked);
  return { text, unverifiedOpinion: contradicts };
}

export type AiApplyResult =
  | (Extract<ApplyResult, { status: 'applied' }> & { warnings: Violation[] })
  | Extract<ApplyResult, { status: 'needsConfirmation' }>
  | { status: 'rejected'; violations: Violation[] };

const violationSignature = (violation: Violation) => `${violation.code}|${[...violation.courseKeys].sort().join(',')}`;

function validatePlan(items: readonly PlanItem[], preferences: Preferences, catalog: ReadonlyMap<string, ScheduleCourse>, context: AiApplyContext) {
  return validateSchedule({
    items,
    catalog,
    profile: context.profile,
    ...(context.termLabel ? { termLabel: context.termLabel } : {}),
    ...(context.maximumCredits !== undefined ? { maximumCredits: context.maximumCredits } : {}),
    internshipSettings: preferences.internship,
    minimumInternshipDays: context.minimumInternshipDays ?? 0,
    freeDays: preferences.freeDays,
  });
}

/** 這次變更新造成或變嚴重的問題：學分與實習天數看數值有沒有變差；空堂日只算新排進去的課；其餘依涉及的課比對。 */
function newProblems(before: ScheduleValidation, after: ScheduleValidation, catalog: ReadonlyMap<string, ScheduleCourse>): Violation[] {
  const earlier = (code: Violation['code']) => before.violations.find((violation) => violation.code === code);
  const seen = new Set(before.violations.map(violationSignature));
  return after.violations.flatMap((violation): Violation[] => {
    switch (violation.code) {
      case 'maximum-credits':
        return !earlier(violation.code) || after.credits > before.credits ? [violation] : [];
      case 'minimum-credits':
        return !earlier(violation.code) || after.credits < before.credits ? [violation] : [];
      case 'minimum-internship-days':
        return !earlier(violation.code) || (after.internship?.confirmedDays ?? 0) < (before.internship?.confirmedDays ?? 0) ? [violation] : [];
      case 'free-day-occupied': {
        const occupied = new Set(earlier(violation.code)?.courseKeys ?? []);
        const added = violation.courseKeys.filter((key) => !occupied.has(key));
        const titles = added.map((key) => catalog.get(key)?.title ?? key).join('、');
        return added.length ? [{ ...violation, message: `${titles} 排在你想空下來的日子。`, courseKeys: added }] : [];
      }
      default:
        return seen.has(violationSignature(violation)) ? [] : [violation];
    }
  });
}

const sameSubject = (course: ScheduleCourse) => `${(course.code ?? course.key).slice(0, 6)}|${course.title.normalize('NFKC').replace(/\s+/g, '')}`;

/**
 * 志願表模式：AI 移出本班必修時只在預覽提醒、不擋（學生可能想延後修），但不能悄悄移掉（2026-12-15 真金鑰實測：
 * 「週五不想有課」被模型直接移出資管一必修計算機概論）。依每個方案「實際少掉」的課判斷（含切換方案前改的那份；
 * 不在志願表的課移出是空操作，不提醒）；同一方案還有同一科別班（改排別班）不算移出。自動備案不算。
 * 上下轉檔的課（不確定學校會不會放）可以移，但要講學校那邊可能還在；本班必修已經有上面那一則，不重複。
 */
function requiredRemovalWarnings(
  applied: Extract<ApplyResult, { status: 'applied' }>,
  catalog: ReadonlyMap<string, ScheduleCourse>,
  context: AiApplyContext,
): Violation[] {
  const className = context.profile.className ? parseClassName(context.profile.className) : null;
  if (!className) return [];
  const warned = new Set<string>();
  return applied.changedPlans.flatMap(({ planId, diff }): Violation[] => {
    const plan = applied.state.plans.find(({ id }) => id === planId);
    if (!plan || plan.auto) return [];
    const remaining = new Set(plan.items.flatMap((item) => {
      const course = catalog.get(item.key);
      return course ? [sameSubject(course)] : [];
    }));
    return diff.removed.flatMap((key): Violation[] => {
      const course = catalog.get(key);
      if (!course || warned.has(key) || remaining.has(sameSubject(course))) return [];
      if (!isClassRequiredCourse(course, className)) {
        const auto = autoEnrollInfo(course, className, context.profile);
        if (!auto?.conditional) return [];
        warned.add(key);
        return [{ code: 'eligibility-review', message: `${course.title} 只是從課表拿掉。${auto.reason}，不要就去學校系統退選。`, courseKeys: [key] }];
      }
      warned.add(key);
      return [{
        code: 'required-course-removed',
        message: `${course.title} 是${formatClassName(className)}本學期必修，移出後要另外安排或延後修。`,
        courseKeys: [key],
      }];
    });
  });
}

/** 志願表模式對一份志願表的檢查：hard＝直接拒絕；warnings＝只在預覽提醒。 */
function wishlistChecks(
  items: readonly PlanItem[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  context: AiApplyContext,
  rules: EnrollmentRules,
): { hard: Violation[]; warnings: Violation[] } {
  const hard: Violation[] = [];
  const warnings: Violation[] = [];
  const entries = items.flatMap((item) => {
    const course = catalog.get(item.key);
    return course ? [{ course, item }] : [];
  });
  const regLimit = rules.registrationLimits?.initial ?? 30;
  for (const { course, item } of entries) {
    if (item.attendance === 'async' && !course.delivery.asyncAllowed) {
      hard.push({ code: 'invalid-async-course', message: `${course.title} 不支援非同步上課。`, courseKeys: [course.key] });
    }
    const elig = evaluateEligibility(course.eligibility, context.profile, context.termLabel ? { termLabel: context.termLabel } : {});
    if (elig.status === 'blocked' || elig.status === 'unavailable') {
      hard.push({
        code: elig.status === 'unavailable' ? 'unavailable-course' : 'blocked-course',
        message: `${course.title}：${elig.reasons.join('、')}`,
        courseKeys: [course.key],
      });
    } else if (elig.status === 'review') {
      warnings.push({ code: 'eligibility-review', message: `${course.title}：${elig.reasons.join('、')}`, courseKeys: [course.key] });
    }
  }
  // 30 科上限只計算真正需要登記的志願課，排除不用登記（灌檔／分派／已選上）與手動行程。
  const sim = simulateWishlist(entries, context.profile, rules, { ...(context.termLabel ? { termLabel: context.termLabel } : {}) });
  if (sim.stage1Count > regLimit) {
    hard.push({ code: 'maximum-credits', message: `一階志願共 ${sim.stage1Count} 門，超過上限 ${regLimit} 門。`, courseKeys: [] });
  }
  if (sim.stage2Count > regLimit) {
    hard.push({ code: 'maximum-credits', message: `二階志願共 ${sim.stage2Count} 門，超過上限 ${regLimit} 門。`, courseKeys: [] });
  }
  sim.warnings.forEach((w) => {
    warnings.push({ code: 'eligibility-review', message: w.message, courseKeys: w.courseKeys });
  });
  return { hard, warnings };
}

/** 套用前一律通過確定性檢查；只擋下這次變更「新造成」的問題，不合格就不套用並說明原因。 */
export function applyAiChangeSet(
  state: PlannerState,
  changes: readonly Change[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  context: AiApplyContext,
): AiApplyResult {
  // 鎖定依每一步當下所在的方案判斷；移出候選清單會從所有方案移除，所以任一方案鎖定都不能移。
  const violations: Violation[] = lockedRemovals(state, changes, catalog).map((key) => ({
    code: 'locked-course-removed',
    message: `${catalog.get(key)?.title ?? key} 已鎖定，不能移除。`,
    courseKeys: [key],
  }));
  if (context.mode === 'wishlist') {
    const studentClass = context.profile.className ? parseClassName(context.profile.className) : null;
    let currentPlanId = state.activePlanId;
    const isProtectedItem = (key: string, items: readonly PlanItem[]) => {
      const existing = items.find((it) => it.key === key);
      const course = catalog.get(key);
      return existing?.status === 'registered'
        || existing?.status === 'enrolled'
        // 只擋確定會放好的（灌檔、分派、大一英文）；上下轉檔不確定，移出時改用提醒（requiredRemovalWarnings）。
        || Boolean(course && isAutoEnrolledForStudent(course, studentClass, context.profile));
    };
    for (const change of changes) {
      if (change.type === 'switchPlan') {
        currentPlanId = change.planId;
        continue;
      }
      if (change.type === 'removeFromSchedule') {
        const planItems = state.plans.find(({ id }) => id === currentPlanId)?.items ?? [];
        if (isProtectedItem(change.key, planItems) && !violations.some((v) => v.courseKeys.includes(change.key))) {
          const course = catalog.get(change.key);
          violations.push({
            code: 'locked-course-removed',
            message: `${course?.title ?? change.key} 是不用登記或已選上的課，不能由 AI 移除。`,
            courseKeys: [change.key],
          });
        }
      } else if (change.type === 'removeCandidate') {
        const protectedAnywhere = state.plans
          .filter((plan) => !plan.auto)
          .some((plan) => isProtectedItem(change.key, plan.items));
        if (protectedAnywhere && !violations.some((v) => v.courseKeys.includes(change.key))) {
          const course = catalog.get(change.key);
          violations.push({
            code: 'locked-course-removed',
            message: `${course?.title ?? change.key} 是不用登記或已選上的課，不能由 AI 移除。`,
            courseKeys: [change.key],
          });
        }
      }
    }
  }
  changes.forEach((change) => {
    if (change.type === 'setPreference' && change.internship) {
      const problem = validateInternshipSettings(change.internship);
      if (problem) violations.push({ code: 'invalid-preference', message: problem.message, courseKeys: [] });
    }
  });
  if (violations.length) return { status: 'rejected', violations };

  const applied = applyChanges(state, changes, catalog, {
    source: 'ai',
    ...(context.autoBackupLimit !== undefined ? { autoBackupLimit: context.autoBackupLimit } : {}),
    ...(context.replaceOldestAutoBackup ? { replaceOldestAutoBackup: true } : {}),
  });
  if (applied.status === 'rejected') {
    return { status: 'rejected', violations: applied.errors.map((message) => ({ code: 'unknown-course', message, courseKeys: [] })) };
  }
  if (applied.status === 'needsConfirmation') return applied;

  // 志願表模式（規格第 8 節）：只直接拒絕資格被擋、不支援非同步、每階段超過 30 門；重疊、模擬超修與門數上限改放 warnings 供預覽。
  if (context.mode === 'wishlist' && context.rules) {
    const rules = context.rules;
    const finalPlan = applied.state.plans.find(({ id }) => id === applied.state.activePlanId);
    if (finalPlan) {
      const checked = wishlistChecks(finalPlan.items, catalog, context, rules);
      if (checked.hard.length) return { status: 'rejected', violations: checked.hard };
      // 改動前就有、內容沒變的提醒不重複列（不然每次預覽都重講一次，蓋過這次真正造成的提醒）。
      const before = new Set(wishlistChecks(state.plans.find(({ id }) => id === finalPlan.id)?.items ?? [], catalog, context, rules).warnings.map(({ message }) => message));
      const fresh = checked.warnings.filter(({ message }) => !before.has(message));
      return { ...applied, warnings: [...requiredRemovalWarnings(applied, catalog, context), ...fresh] };
    }
    return { ...applied, warnings: requiredRemovalWarnings(applied, catalog, context) };
  }

  // 每個被改到的方案都和改動前比較；最後所在的方案即使沒改課也要比較，因為偏好（空堂日、實習）可能改了。
  const finalPlanId = applied.state.activePlanId;
  const checks = applied.changedPlans.some(({ planId }) => planId === finalPlanId)
    ? applied.changedPlans
    : [...applied.changedPlans, { planId: finalPlanId, baseline: state.plans.find(({ id }) => id === finalPlanId)?.items ?? [] }];
  const seen = new Set<string>();
  let warnings: Violation[] = [];
  const introduced = checks.flatMap(({ planId, baseline }) => {
    const plan = applied.state.plans.find(({ id }) => id === planId);
    if (!plan) return [];
    const before = validatePlan(baseline, state.preferences, catalog, context);
    const after = validatePlan(plan.items, applied.state.preferences, catalog, context);
    if (planId === finalPlanId) warnings = after.warnings;
    return newProblems(before, after, catalog).flatMap((violation) => {
      const signature = violationSignature(violation);
      if (seen.has(signature)) return [];
      seen.add(signature);
      return [planId === finalPlanId ? violation : { ...violation, message: `「${plan.name}」：${violation.message}` }];
    });
  });
  if (introduced.length) return { status: 'rejected', violations: introduced };
  return { ...applied, warnings };
}
