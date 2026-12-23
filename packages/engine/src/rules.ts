// 選課規則提醒：只提醒、不阻擋，也不改變選取。規則數字與出處來自 data/rules（選課須知），換版只換資料。

import { z } from 'zod';
import { normalizeSearchText, parseClassUnits } from './catalog.ts';
import type { IdentityProfile } from './eligibility.ts';
import { classUnitMatch, isClassAutoEnrolled, parseClassName, type ClassName } from './schedule/classPlan.ts';
import type { ScheduleCourse, ScheduleEntry } from './schedule/selection.ts';
import { totalCredits } from './schedule/selection.ts';

const RULE_IDS = [
  'credit-minimum', 'credit-maximum', 'distribution-cap', 'stage1-professional-only', 'stage1-no-waitlist',
  'same-course', 'restricted', 'graduate-course', 'fee', 'full-year', 'auto-enrolled',
] as const;

export type RuleId = (typeof RULE_IDS)[number];

const RulesSchema = z.object({
  document: z.string(),
  version: z.string().min(1),
  url: z.string(),
  verifiedAt: z.string(),
  credits: z.object({
    minimum: z.object({ year1to3: z.number(), year4plus: z.number() }).strict(),
    maximum: z.object({ none: z.number(), minor: z.number(), double: z.number() }).strict(),
  }).strict(),
  distributionCaps: z.object({
    chinese: z.number(), foreign: z.number(), generalAndCollege: z.number(), college: z.number(), pe: z.number(),
  }).strict(),
  registrationLimits: z.object({
    initial: z.number().int().positive(),
    addDrop: z.number().int().positive(),
  }).strict().optional(),
  codePrefixes: z.object({
    pe: z.string().length(3),
    chinese: z.string().length(3),
    foreign: z.string().length(3),
    college: z.string().length(3),
    stage2: z.array(z.string().length(3)).optional(),
    singlePerTerm: z.array(z.string().length(3)).optional(),
  }).strict(),
  sources: z.object(Object.fromEntries(RULE_IDS.map((id) => [id, z.string().min(1)])) as Record<RuleId, z.ZodString>).strict(),
}).strict();

export type EnrollmentRules = z.infer<typeof RulesSchema>;

export function parseEnrollmentRules(json: unknown): EnrollmentRules {
  return RulesSchema.parse(json);
}

export interface RuleReminder {
  id: RuleId;
  severity: 'info' | 'warn';
  message: string;
  /** 出處，例如「選課須知 114.07 版 8-2 (四)4」。 */
  source: string;
  courseKeys?: string[];
}

export interface RuleOptions {
  /** 目前所在的初選階段；未提供時不顯示階段相關提醒。 */
  phase?: 'stage1' | 'stage2' | 'add-drop';
}

export type CourseCategory = 'pe' | 'chinese' | 'foreign' | 'college' | 'general' | 'professional';
type Category = CourseCategory;

/** 初選分發的科目類別（體育、中文／外文／書院／一般通識、專業科目），依課號字首與官方通識類別。 */
export function courseCategory(course: ScheduleCourse, rules: EnrollmentRules): CourseCategory {
  return categorize(course, rules);
}

export interface StageClassification {
  stage: 1 | 2;
  /** 通識類別但字首不在官方二階清單（例 993），請在官方系統確認。 */
  needsConfirm: boolean;
  reason?: string;
}

const DEFAULT_STAGE2_PREFIXES = ['002', '003', '031', '032', '041', '042', '043', '044', '045', '046', '090'];

/**
 * 判斷這門課屬於一階還是二階登記（規格 4.4）：
 * 1. 備註寫明「第二階段」→ 二階；
 * 2. 代碼前 3 碼落在官方二階字首（002、003 軍訓、031、032、041–046、090）→ 二階；
 * 3. 有官方通識類別但字首不在表上（例 993）→ 二階並標 needsConfirm；
 * 4. 其餘專業科目 → 一階。
 */
export function registrationStage(course: ScheduleCourse, rules: EnrollmentRules): StageClassification {
  if (/第二階段/.test(course.restrictionText ?? '')) {
    return { stage: 2, needsConfirm: false, reason: '備註寫明於第二階段開放登記' };
  }
  const code = course.code ?? '';
  const stage2Prefixes = rules.codePrefixes.stage2 ?? DEFAULT_STAGE2_PREFIXES;
  if (code.length >= 3 && stage2Prefixes.includes(code.slice(0, 3))) {
    return { stage: 2, needsConfirm: false };
  }
  if (course.official?.generalEducation) {
    return { stage: 2, needsConfirm: true, reason: '有官方通識類別，請在選課系統確認開放階段' };
  }
  return { stage: 1, needsConfirm: false };
}

function categorize(course: ScheduleCourse, rules: EnrollmentRules): Category {
  const code = course.code ?? '';
  const prefixes = rules.codePrefixes;
  if (code.startsWith(prefixes.pe)) return 'pe';
  if (code.startsWith(prefixes.chinese)) return 'chinese';
  if (code.startsWith(prefixes.foreign)) return 'foreign';
  if (code.startsWith(prefixes.college)) return 'college';
  const generalEducation = course.official?.generalEducation ?? '';
  if (generalEducation === '中文通識') return 'chinese';
  if (generalEducation === '外文通識') return 'foreign';
  if (generalEducation.includes('書院')) return 'college';
  // 其餘官方通識類別都是一般通識，包括沒有「通識」兩個字的「跨領域(人文、社會)」。
  if (generalEducation) return 'general';
  return 'professional';
}

const CATEGORY_LABELS: Record<Exclude<Category, 'professional'>, string> = {
  pe: '體育必修',
  chinese: '中文通識',
  foreign: '外文通識',
  college: '書院通識',
  general: '一般通識',
};

const MAJOR_LABELS = { none: '無加修學系', minor: '輔系', double: '雙主修' } as const;

/** 依身分的學分上下限；大學部且填了年級才有（研究所與未設定年級不檢查）。大五以上是延畢生，只要求至少一門課。 */
export function creditLimits(profile: IdentityProfile, rules: EnrollmentRules): { minimum: number; maximum: number } | null {
  if (profile.level === 'graduate' || !profile.year) return null;
  return {
    minimum: profile.year > 4 ? 1 : profile.year === 4 ? rules.credits.minimum.year4plus : rules.credits.minimum.year1to3,
    maximum: rules.credits.maximum[profile.additionalMajor ?? 'none'],
  };
}

/** 學分下限提醒要補的一句：年級只能選到大四，延畢生會選大四，但下限是至少一門課（學則第 34 條、教務處 Q&A）。 */
export function creditMinimumNote(profile: IdentityProfile): string | null {
  return profile.level !== 'graduate' && (profile.year ?? 0) >= 4 ? '延畢生至少一門課就好。' : null;
}

export function checkEnrollmentRules(
  entries: readonly ScheduleEntry[],
  profile: IdentityProfile,
  rules: EnrollmentRules,
  options: RuleOptions = {},
): RuleReminder[] {
  const reminders: RuleReminder[] = [];
  const cite = (id: RuleId) => `選課須知 ${rules.version} 版 ${rules.sources[id]}`;
  const remind = (id: RuleId, severity: RuleReminder['severity'], message: string, courseKeys?: string[]) => {
    reminders.push({ id, severity, message, source: cite(id), ...(courseKeys ? { courseKeys } : {}) });
  };
  const courses = entries.filter(({ course }) => course.itemType === 'course');

  const limits = creditLimits(profile, rules);
  if (limits && profile.year) {
    const total = totalCredits(courses);
    const { minimum, maximum } = limits;
    const major = profile.additionalMajor ?? 'none';
    if (total < minimum) {
      remind('credit-minimum', 'warn', `目前 ${total} 學分，低於大${'一二三四五六七'[profile.year - 1] ?? profile.year}學分下限 ${minimum} 學分；如確定要少修，請於規定期限上網申請「超減修習學分數」。${creditMinimumNote(profile) ?? ''}`);
    }
    if (total > maximum) {
      remind('credit-maximum', 'warn', `目前 ${total} 學分，超過${MAJOR_LABELS[major]}學分上限 ${maximum} 學分，初選選上學分不得超過上限；如需多修，請於規定期限上網申請「超減修習學分數」。`);
    }
  }

  const planned = courses.filter(({ item }) => item.status === 'planned');
  const byCategory = new Map<Category, string[]>();
  planned.forEach(({ course }) => {
    const category = categorize(course, rules);
    byCategory.set(category, [...(byCategory.get(category) ?? []), course.key]);
  });
  const caps = rules.distributionCaps;
  const capChecks: [Exclude<Category, 'professional' | 'general'>, number][] = [
    ['chinese', caps.chinese], ['foreign', caps.foreign], ['college', caps.college], ['pe', caps.pe],
  ];
  capChecks.forEach(([category, cap]) => {
    const keys = byCategory.get(category) ?? [];
    if (keys.length > cap) {
      remind('distribution-cap', 'warn', `排了 ${keys.length} 門${CATEGORY_LABELS[category]}，初選最多只會分發 ${cap} 科。`, keys);
    }
  });
  const generalKeys = [...(byCategory.get('general') ?? []), ...(byCategory.get('college') ?? [])];
  if (generalKeys.length > caps.generalAndCollege) {
    remind('distribution-cap', 'warn', `排了 ${generalKeys.length} 門一般與書院通識，初選合計最多只會分發 ${caps.generalAndCollege} 科。`, generalKeys);
  }

  if (options.phase === 'stage1') {
    const nonProfessional = planned.filter(({ course }) => categorize(course, rules) !== 'professional').map(({ course }) => course.key);
    if (nonProfessional.length) {
      remind('stage1-professional-only', 'warn', '第 1 階段只接受專業科目登記；通識與體育請在第 2 階段登記。', nonProfessional);
    }
    if (planned.length) {
      remind('stage1-no-waitlist', 'info', '第 1 階段落選的課不會遞補，須在第 2 階段重新登記。');
    }
  }

  const groups = new Map<string, string[]>();
  courses.forEach(({ course }) => {
    const groupKeys = [`title:${normalizeSearchText(course.title)}`, ...(course.code ? [`code:${course.code.slice(0, 6)}`] : [])];
    groupKeys.forEach((groupKey) => groups.set(groupKey, [...(groups.get(groupKey) ?? []), course.key]));
  });
  const reported = new Set<string>();
  groups.forEach((keys) => {
    const unique = [...new Set(keys)];
    const signature = unique.join('|');
    if (unique.length < 2 || reported.has(signature)) return;
    reported.add(signature);
    remind('same-course', 'warn', '這幾門課名稱相同或課號前六碼相同，只會選上一門。', unique);
  });

  courses.forEach(({ course }) => {
    const official = course.official;
    const keys = [course.key];
    const degree = official?.degreeLevel ?? '';
    if (profile.level !== 'graduate' && /碩士|博士/.test(degree) && !degree.includes('學士')) {
      remind('graduate-course', 'info', `${course.title} 是${degree}課程，學士生選修請先確認系所規定與學分認列。`, keys);
    }
    if (official?.fee === '收費') remind('fee', 'info', `${course.title} 是收費課程。`, keys);
    if (/限本系|限.{0,8}年級|僅限/.test(course.restrictionText ?? '')) {
      remind('restricted', 'info', `${course.title} 有修課限制：${course.restrictionText}`, keys);
    }
    if (official?.semesterSpan === '全學年科目') {
      remind('full-year', 'info', `${course.title} 是全學年課程，上學期未修或不及格，下學期會被擋修。`, keys);
    }
  });

  autoEnrolledReminders(courses, profile.className ? parseClassName(profile.className) : null, profile)
    .forEach(({ message, courseKeys }) => remind('auto-enrolled', 'info', message, courseKeys));

  return reminders;
}

type AutoEnrolledKind = 'own' | 'clash' | 'other' | 'unsure' | 'blank';

/**
 * 灌檔提醒（UX 審查 #1、#12）：和複製課號清單同一套判斷（isClassAutoEnrolled），同一種合成一則。
 * own＝系上會幫這個系級選上（已標「已灌檔」的課也算，仍要提醒衝堂要自己退選）；
 * clash＝已選上、但看不出是不是本班（沒設系級、開課班級沒寫或看不出年級）：不說「系上會直接幫你選上」，只留衝堂提醒；
 * other＝開課班級寫明別的班（每個班都有年級、也對不上學生的系級），要自己登記；
 * unsure＝還沒設系級、開課班級看不出年級（「外文中」「經濟系」），或學生沒選組而這門只開給部分組，只能說「若你是這班」；
 * blank＝標了必修灌檔卻沒寫開課班級，只能說「系上沒幫你選上的話要自己登記」。
 * 已選上的課不用再提醒登記；已選上的必修灌檔課除非設了系級、明確是別班，否則留衝堂提醒（看不出來時提醒比較保險，審查 f1-d）。
 * 合併時依班級分組列課名（「外文中」：大學英文（一）），不用「課名（班級）」：課名常有括號；同名同班的幾個班只列一次（審查 f1-c）。
 * own、clash 兩則只列課名，所以同名不同班也只算一門（不會出現「經濟學、經濟學」）。
 */
function autoEnrolledReminders(courses: readonly ScheduleEntry[], className: ClassName | null, profile: IdentityProfile): { message: string; courseKeys: string[] }[] {
  const targetOf = (course: ScheduleCourse) => course.official?.targetGroup.trim() ?? '';
  const registerKind = (course: ScheduleCourse): Exclude<AutoEnrolledKind, 'own'> => {
    const targetGroup = targetOf(course);
    if (!targetGroup) return 'blank';
    const units = parseClassUnits(targetGroup);
    const namesClasses = units.length > 0 && units.every(({ grade }) => grade);
    return className && namesClasses && classUnitMatch(targetGroup, className) === null ? 'other' : 'unsure';
  };
  const groups: Record<AutoEnrolledKind, ScheduleCourse[]> = { own: [], clash: [], other: [], unsure: [], blank: [] };
  courses.forEach(({ course, item }) => {
    const officialAuto = course.official?.enrollmentType === '必修灌檔';
    const kind = officialAuto ? registerKind(course) : null;
    if ((className && isClassAutoEnrolled(course, className)) || (officialAuto && item.status === 'registered')) {
      groups.own.push(course);
      return;
    }
    if (officialAuto && item.status === 'enrolled') {
      if (kind !== 'other') groups.clash.push(course);
      return;
    }
    if (item.status === 'planned' && kind) groups[kind].push(course);
  });
  const result: { message: string; courseKeys: string[] }[] = [];
  /** 同名同班只算一門（byTitle：只列課名的那幾則，同名就算一門）；剩一組時用單門的說法。 */
  const add = (list: ScheduleCourse[], one: (course: ScheduleCourse) => string, many: (unique: ScheduleCourse[]) => string, byTitle = false) => {
    if (!list.length) return;
    const seen = new Set<string>();
    const unique = list.filter((course) => {
      const signature = byTitle ? course.title : `${course.title}\u0000${targetOf(course)}`;
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    });
    result.push({ message: unique.length === 1 ? one(unique[0]!) : many(unique), courseKeys: list.map(({ key }) => key) });
  };
  const titles = (list: ScheduleCourse[]) => list.map(({ title }) => title).join('、');
  /** 「外文中」：大學英文（一）、英文寫作；「經濟系」：個體經濟學（依第一次出現的順序）。 */
  const byClass = (list: ScheduleCourse[]) => {
    const classes = new Map<string, ScheduleCourse[]>();
    list.forEach((course) => classes.set(targetOf(course), [...(classes.get(targetOf(course)) ?? []), course]));
    return [...classes].map(([target, members]) => `「${target}」：${titles(members)}`).join('；');
  };
  const clash = '灌檔不檢查衝堂，衝堂的話要自己退選。';
  add(groups.own,
    (course) => `${course.title} 系上會直接幫你選上（灌檔）；${clash}`,
    (unique) => `${unique.length} 門課系上會直接幫你選上（灌檔）：${titles(unique)}；${clash}`,
    true);
  add(groups.clash,
    (course) => `${course.title} 標示灌檔：${clash}`,
    (unique) => `這 ${unique.length} 門標示灌檔：${titles(unique)}；${clash}`,
    true);
  add(groups.other,
    (course) => `${course.title} 是給「${targetOf(course)}」灌檔的，你不在這班，要自己登記。`,
    (unique) => `這 ${unique.length} 門是給別班灌檔的，你要自己登記。${byClass(unique)}。`);
  // 只在大學部還沒設系級時提：研究生在系級列只能設大學部的班（改了會變成大學部、學分上下限也跟著變），
  // 系級寫了卻看不懂也不叫他再設一次（審查 2026-12-13 S4）。
  const setClass = className || profile.level === 'graduate' || profile.className ? '' : '設好系級就能幫你判斷。';
  add(groups.unsure,
    (course) => `${course.title} 是給「${targetOf(course)}」灌檔的：若你是這班，系上會直接幫你選上；不是的話要自己登記。${setClass}`,
    (unique) => `這 ${unique.length} 門只幫特定的班灌檔，若你是那班，系上會直接幫你選上；不是的話要自己登記。${byClass(unique)}。${setClass}`);
  add(groups.blank,
    (course) => `${course.title} 標示「必修灌檔」，但沒寫是哪一班：系上沒幫你選上的話要自己登記。`,
    (unique) => `這 ${unique.length} 門標示「必修灌檔」，但沒寫是哪一班：${titles(unique)}。系上沒幫你選上的話要自己登記。`);
  return result;
}
