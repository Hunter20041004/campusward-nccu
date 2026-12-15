// 小山的 AI 排課（設計 6.1、6.2；計畫 4.3）：一次需求最多 2 次模型呼叫。
// 第一次可以請 Campusward 搜課；搜課由引擎在本機完成，第二次只能從搜尋結果挑課。
// 這裡只產生變更方案，套用與檢查交給 usePlanner.applyAi（引擎 applyAiChangeSet）。

import {
  AiContractError,
  buildAiPrompt,
  isClassRequiredCourse,
  parseAiActions,
  parseClassName,
  searchCourses,
  toScheduleCourse,
  type Change,
  type Course,
  type CourseCorrection,
  type EnrollmentRules,
  type PlannerState,
  type PromptCourseInsight,
  type ScheduleCourse,
} from '@campusward/engine';
import { GeminiError, type GeminiClient, type GeminiErrorKind } from './gemini.ts';
import { MODELS } from './models.ts';

export const MAX_CALLS = 2;
const RESULTS_PER_QUERY = 20;
const MAX_QUERIES = 4;
const WEEKDAYS = '一二三四五六日';
/** 主模型最多等多久就改用輕量模型（比一般上限短：還有別的模型可以問）。 */
export const PRIMARY_PATIENCE_MS = 20_000;
/** 換一個模型可能就好的失敗：太久沒回、Google 那邊暫時不能用、這個模型的額度用完。金鑰無效、被擋、斷線換模型也沒用。 */
const BUSY: ReadonlySet<GeminiErrorKind> = new Set(['timeout', 'server', 'unavailable', 'quota']);

export interface OrbInput {
  client: Pick<GeminiClient, 'generate'>;
  request: string;
  termLabel: string;
  planner: PlannerState;
  catalog: ReadonlyMap<string, ScheduleCourse>;
  courses: readonly Course[];
  missingCourseNames?: readonly string[];
  model?: string;
  wishlistMode?: boolean;
  insightsByCode?: ReadonlyMap<string, PromptCourseInsight>;
  rules?: EnrollmentRules;
  /** 學生的系級；只用來在本機標出哪些課是本班必修，不會送給模型。 */
  className?: string;
}

export type OrbPlan =
  | {
    status: 'planned';
    changes: Change[];
    answer: string;
    corrections: CourseCorrection[];
    calls: number;
    /** 主模型沒回，這次是輕量模型的回覆。 */
    fellBack: boolean;
    reasons?: Record<string, string>;
  }
  | { status: 'failed'; message: string };

const NOON = 12 * 60 + 10;
const EVENING = 18 * 60 + 10;
/** 一天的哪一段：課的每一次上課都要在這段時間開始。 */
const PARTS: Record<string, readonly [number, number]> = { 上午: [0, NOON], 早上: [0, NOON], 下午: [NOON, EVENING], 晚上: [EVENING, 24 * 60], 晚間: [EVENING, 24 * 60] };
const EARLY_PERIODS = ['A', 'B', '1'];

interface SearchConditions {
  words: string[];
  weekdays: number[];
  parts: (readonly [number, number])[];
  /** null：不限；空字串：任何通識；其餘是領域（人文、社會、自然…）。 */
  generalEducation: string | null;
  credits: number | null;
  noEarly: boolean;
}

/** 把 AI 的搜課關鍵字拆成條件。課名、教師、課號以外，還認得星期、上午／下午／晚上、通識與領域、學分、不要早八；可以寫在一起（「週三下午的通識2學分」），也可以用空白、逗號、頓號、分號、斜線分開。 */
function readQuery(query: string): SearchConditions {
  const found: SearchConditions = { words: [], weekdays: [], parts: [], generalEducation: null, credits: null, noEarly: false };
  for (const token of query.normalize('NFKC').split(/[\s,、;/|]+/).filter(Boolean)) {
    let rest = token;
    while (rest) {
      const day = /^(?:週|星期|禮拜)([一二三四五六日天])/.exec(rest);
      const part = /^(上午|早上|下午|晚上|晚間)/.exec(rest);
      const general = /^(中文|外文|人文|社會|自然|資訊|書院|跨領域)?通識(?:課程|課)?/.exec(rest);
      const credits = /^(\d+)學分/.exec(rest);
      const noEarly = /^(?:不要|避開|不含|排除)早八/.exec(rest);
      if (day) {
        found.weekdays.push(day[1] === '天' ? 7 : WEEKDAYS.indexOf(day[1]!) + 1);
        rest = rest.slice(day[0].length);
      } else if (part) {
        found.parts.push(PARTS[part[1]!]!);
        rest = rest.slice(part[0].length);
      } else if (rest !== token && rest.startsWith('的')) {
        rest = rest.slice(1);
      } else if (general) {
        found.generalEducation = general[1] ?? '';
        rest = rest.slice(general[0].length);
      } else if (credits) {
        found.credits = Number(credits[1]);
        rest = rest.slice(credits[0].length);
      } else if (noEarly) {
        found.noEarly = true;
        rest = rest.slice(noEarly[0].length);
      } else {
        found.words.push(rest);
        rest = '';
      }
    }
  }
  return found;
}

/** AI 的搜課：全部條件都要符合；關鍵字全部都符合找不到時，改成符合任一個（其他條件不放寬）。 */
export function aiSearch(courses: readonly Course[], query: string): Course[] {
  const { words, weekdays, parts, generalEducation, credits, noEarly } = readQuery(query);
  if (!words.length && !weekdays.length && !parts.length && generalEducation === null && credits === null && !noEarly) return [];
  const find = (text: string) => searchCourses(courses, { text, weekdays, ...(noEarly ? { excludePeriods: EARLY_PERIODS } : {}) }).filter((course) => {
    const category = course.official.generalEducation;
    if (generalEducation !== null && (!category || !category.includes(generalEducation))) return false;
    if (credits !== null && course.credits !== credits) return false;
    if (parts.length && !(course.meetings.length && course.meetings.every(({ start }) => parts.some(([from, to]) => start >= from && start < to)))) return false;
    return true;
  });
  const all = find(words.join(' '));
  if (all.length || words.length < 2) return all;
  const seen = new Set<string>();
  return words.flatMap(find).filter((course) => {
    if (seen.has(course.code)) return false;
    seen.add(course.code);
    return true;
  });
}

/** 給模型看的搜尋結果有上限：先讓每門不同的課都有一班，再用同一門課的其他班補滿，順序照原本的。 */
function capResults(found: readonly Course[], limit: number): Course[] {
  if (found.length <= limit) return [...found];
  const titles = new Set<string>();
  const first = new Set<Course>();
  for (const course of found) {
    if (first.size >= limit) break;
    if (titles.has(course.title)) continue;
    titles.add(course.title);
    first.add(course);
  }
  let room = limit - first.size;
  return found.filter((course) => first.has(course) || room-- > 0);
}

const answerOf = (requests: ReturnType<typeof parseAiActions>['requests']) => requests
  .flatMap((request) => (request.type === 'answer' ? [request.text.trim()] : []))
  .filter(Boolean)
  .join('\n');

export async function planWithAi(input: OrbInput): Promise<OrbPlan> {
  // 呼叫端指定模型時照用；否則先問主模型，太久沒回或暫時不能用就改用輕量模型，這個需求剩下的呼叫也留在輕量模型。
  let model = input.model ?? MODELS.orb;
  let fellBack = false;
  const ask = async (prompt: ReturnType<typeof buildAiPrompt>) => {
    if (input.model || fellBack) return input.client.generate({ model, ...prompt });
    try {
      return await input.client.generate({ model, ...prompt, timeoutMs: PRIMARY_PATIENCE_MS });
    } catch (error) {
      if (!(error instanceof GeminiError) || !BUSY.has(error.kind)) throw error;
      model = MODELS.light;
      fellBack = true;
      return input.client.generate({ model, ...prompt });
    }
  };
  const studentClass = input.className ? parseClassName(input.className) : null;
  const activeItems = input.planner.plans.find(({ id }) => id === input.planner.activePlanId)?.items ?? [];
  const classRequiredKeys = new Set(studentClass ? activeItems.flatMap(({ key }) => {
    const course = input.catalog.get(key);
    return course && isClassRequiredCourse(course, studentClass) ? [key] : [];
  }) : []);
  const base = {
    request: input.request,
    termLabel: input.termLabel,
    planner: input.planner,
    catalog: input.catalog,
    ...(input.missingCourseNames?.length ? { missingCourseNames: input.missingCourseNames } : {}),
    ...(input.wishlistMode ? { wishlistMode: true } : {}),
    ...(input.insightsByCode ? { insightsByCode: input.insightsByCode } : {}),
    ...(input.rules ? { rules: input.rules } : {}),
    ...(classRequiredKeys.size ? { classRequiredKeys } : {}),
  };
  try {
    const first = parseAiActions(await ask(buildAiPrompt(base)), input.catalog);
    const queries = first.requests.flatMap((request) => (request.type === 'searchCourses' ? [request.query] : [])).slice(0, MAX_QUERIES);
    // 要搜課就先搜：第一輪順便給的變更不採用（不然回覆寫「搜尋中」卻沒有下文），最後一輪會看著搜尋結果重新給完整的變更。
    if (!queries.length) {
      return {
        status: 'planned',
        changes: first.changes,
        answer: answerOf(first.requests),
        corrections: first.corrections,
        calls: 1,
        fellBack,
        ...(first.reasons ? { reasons: first.reasons } : {}),
      };
    }
    const searchResults = queries.map((query) => ({
      query,
      courseKeys: capResults(aiSearch(input.courses, query), RESULTS_PER_QUERY).map((course) => toScheduleCourse(course).key),
    }));
    // 第二次是最後一次：再要求搜課也不會照做。
    const second = parseAiActions(await ask(buildAiPrompt({ ...base, searchResults })), input.catalog);
    return {
      status: 'planned',
      changes: second.changes,
      answer: answerOf(second.requests),
      corrections: second.corrections,
      calls: MAX_CALLS,
      fellBack,
      ...(second.reasons ? { reasons: second.reasons } : {}),
    };
  } catch (error) {
    if (error instanceof GeminiError || error instanceof AiContractError) return { status: 'failed', message: error.message };
    return { status: 'failed', message: 'AI 處理時發生錯誤，沒有修改課表。' };
  }
}
