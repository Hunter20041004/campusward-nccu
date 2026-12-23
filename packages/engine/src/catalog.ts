// 搜課：候選清單篩選（移植自舊 catalog-filters）與全校課程快照搜尋（新增）。

import { departmentFullName } from './departmentNames.ts';
import type { Course } from './official/course.ts';
import { NCCU_PERIODS, periodsForRange, type Meeting } from './periods.ts';
import type { Attendance, ScheduleCourse } from './schedule/selection.ts';

export const CATALOG_DAYPARTS = Object.freeze({
  morning: Object.freeze({ start: 370, end: 720 }),
  afternoon: Object.freeze({ start: 730, end: 1080 }),
  evening: Object.freeze({ start: 1090, end: 1320 }),
});

type Daypart = keyof typeof CATALOG_DAYPARTS;

export interface CandidateFilters {
  query?: string;
  statuses?: readonly ('selected' | 'remote' | 'review')[];
  selectedKeys?: readonly string[];
  eligibilityStatuses?: Readonly<Record<string, string>>;
  attendanceByCourse?: Readonly<Record<string, Attendance>>;
  weekdays?: readonly number[];
  dayparts?: readonly (Daypart | 'flexible')[];
}

/** 全形轉半形、去空白、轉小寫，讓「ｐｙｔｈｏｎ」「英文（一）」等寫法都能比對。 */
export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

export function countActiveCatalogFilters(filters: CandidateFilters = {}): number {
  return (['statuses', 'weekdays', 'dayparts'] as const)
    .reduce((total, key) => total + new Set<unknown>(filters[key] ?? []).size, 0);
}

function overlapsDaypart(meeting: Meeting, daypart: string): boolean {
  const window = CATALOG_DAYPARTS[daypart as Daypart];
  // 「晚上」是 18:10 以後才開始的課；下午上到晚上的課（例：78E）算下午。
  if (daypart === 'evening') return meeting.start >= window.start;
  return Boolean(window) && meeting.start < window.end && window.start < meeting.end;
}

export function filterCandidateCourses(courses: readonly ScheduleCourse[], filters: CandidateFilters = {}): ScheduleCourse[] {
  const query = normalizeSearchText(filters.query ?? '');
  const statuses = new Set(filters.statuses ?? []);
  const selectedKeys = new Set(filters.selectedKeys ?? []);
  const eligibilityStatuses = filters.eligibilityStatuses ?? {};
  const attendanceByCourse = filters.attendanceByCourse ?? {};
  const weekdays = new Set((filters.weekdays ?? []).map(Number).filter(Number.isFinite));
  const requestedDayparts = new Set<string>(filters.dayparts ?? []);
  const dayparts = [...requestedDayparts].filter((value) => value in CATALOG_DAYPARTS);
  const includesFlexible = requestedDayparts.has('flexible');
  return courses.filter((course) => {
    const haystack = normalizeSearchText(`${course.title} ${course.teacher ?? ''} ${course.code ?? ''}`);
    if (query && !haystack.includes(query)) return false;
    const attendance = attendanceByCourse[course.key];
    const statusMatches = !statuses.size
      || (statuses.has('selected') && selectedKeys.has(course.key))
      || (statuses.has('remote') && (course.delivery.asyncAllowed || attendance === 'async'))
      || (statuses.has('review') && eligibilityStatuses[course.key] === 'review');
    if (!statusMatches) return false;
    if (!weekdays.size && !dayparts.length && !includesFlexible) return true;
    const meetings = attendance === 'async' ? [] : course.meetings;
    if (!weekdays.size && includesFlexible && !meetings.length) return true;
    return meetings.some((meeting) => {
      const weekdayMatches = !weekdays.size || weekdays.has(meeting.day);
      const daypartMatches = !requestedDayparts.size || dayparts.some((daypart) => overlapsDaypart(meeting, daypart));
      return weekdayMatches && daypartMatches;
    });
  });
}

// ── 開課班級（官方 subGde，例「經濟二甲經濟二乙」「法律碩一法律博一」「經濟系」）──

export interface OfferingUnit {
  /** 系所簡稱，例「經濟」「法律」；拆不開的整段原文（例「教務處通識教育中心」）。 */
  department: string;
  /** 年級，例「二」「碩一」「博一」「碩專一」「學士」；不分年級為空字串。班別（甲乙、土管）不保留。 */
  grade: string;
}

// 系所簡稱 + 學制（碩專／碩／博）+ 年級 + 班別（甲乙丙、A/B、地政系的土管／土資／土測組）。
const UNIT_PATTERN = /(.+?)(?:(碩專|碩|博)?([一二三四五六七1-7])([甲乙丙丁戊己]|[A-Z]|土[管資測])?|(學士|碩士|博士))/y;
// 官方用很短的簡稱，少數要對回系名才找得到。
const DEPARTMENT_ALIASES: Readonly<Record<string, string>> = { 地: '地政', 外文中: '外文中心' };
// 同一個系分語別開課（歐文法二、東南越三）：系名合併成一項，語別放進年級標籤（法二、越三），仍可依語別篩選。
// 合併後的寫法（歐文學法二、東南亞語越一）是系級選單存進身分的值，也要讀得回同一個系級。
const LANGUAGE_UNITS: Readonly<Record<string, readonly [string, string]>> = Object.fromEntries(([
  ['歐文', '歐文學', ['法', '德', '西']],
  ['東南', '東南亞語', ['越', '泰', '印']],
] as const).flatMap(([short, merged, languages]) => languages.flatMap((language) => [
  [`${short}${language}`, [merged, language]],
  [`${merged}${language}`, [merged, language]],
] as const)));
const UNDERGRAD_GRADE = /^[一二三四五六七1-7]$/;

const canonicalDepartment = (name: string) => DEPARTMENT_ALIASES[name] ?? name;

/**
 * 官方偶爾把同一個單位的幾種寫法直接黏在一起、中間沒有年級可切（「生科學程」「生科程碩」「生科程學」→
 * 「生科學程生科程碩生科程學」）。整段拆不開、而開頭兩個字在後面又出現時，從每次重複的地方切開；
 * 每段都至少三個字才算，回傳第一段（就是單位名稱），否則 null。
 */
function gluedDepartment(value: string): string | null {
  const head = value.slice(0, 2);
  if (head.length < 2) return null;
  const starts = [0];
  for (let index = value.indexOf(head, 2); index > 0; index = value.indexOf(head, index + 2)) starts.push(index);
  if (starts.length < 2) return null;
  const pieces = starts.map((start, index) => value.slice(start, starts[index + 1]));
  return pieces.every((piece) => piece.length >= 3) ? pieces[0]! : null;
}

// 全校約 600 種開課班級寫法，搜尋每打一個字都要比對，記下解析結果。
const parsedGroups = new Map<string, readonly OfferingUnit[]>();

/** 開課班級的一個單位，保留班別（甲乙、A/B、土管）；本班必修要分得出甲班乙班。 */
export interface ClassUnit extends OfferingUnit {
  /** 班別，例「甲」；沒有分班為空字串。 */
  section: string;
}

const parsedClassUnits = new Map<string, readonly ClassUnit[]>();

function classUnitsOf(text: string): readonly ClassUnit[] {
  const value = text.trim();
  const cached = parsedClassUnits.get(value);
  if (cached) return cached;
  const units = Object.freeze(splitTargetGroup(value).map((unit) => Object.freeze(unit)));
  if (parsedClassUnits.size < 5000) parsedClassUnits.set(value, units);
  return units;
}

function unitsOf(text: string): readonly OfferingUnit[] {
  const value = text.trim();
  const cached = parsedGroups.get(value);
  if (cached) return cached;
  const units = Object.freeze(classUnitsOf(value).map(({ department, grade }) => Object.freeze({ department, grade })));
  if (parsedGroups.size < 5000) parsedGroups.set(value, units);
  return units;
}

export function parseTargetGroup(text: string): OfferingUnit[] {
  return unitsOf(text).map((unit) => ({ ...unit }));
}

/** 和 parseTargetGroup 相同，但保留班別（「會計二甲」→ 會計／二／甲）。 */
export function parseClassUnits(text: string): ClassUnit[] {
  return classUnitsOf(text).map((unit) => ({ ...unit }));
}

function splitTargetGroup(value: string): ClassUnit[] {
  if (!value) return [];
  const units: ClassUnit[] = [];
  UNIT_PATTERN.lastIndex = 0;
  while (UNIT_PATTERN.lastIndex < value.length) {
    const match = UNIT_PATTERN.exec(value);
    if (!match) break;
    const [, department = '', level = '', year = '', section = '', degree = ''] = match;
    const grade = degree || `${level}${year}`;
    const language = LANGUAGE_UNITS[department];
    units.push(language
      ? { department: language[0], grade: `${language[1]}${grade}`, section }
      : { department: canonicalDepartment(department), grade, section });
  }
  if (UNIT_PATTERN.lastIndex === value.length && units.length) return units;
  // 整段是系所名（「經濟系」「台史所」）或拆不開：去掉結尾的「系」「所」當系所，不分年級。
  const name = gluedDepartment(value) ?? value;
  return [{ department: canonicalDepartment(name.replace(/(?<=..)[系所]$/, '')), grade: '', section: '' }];
}

/** 搜尋結果列用的簡短開課班級，例「經濟二、三」「法律碩一、博一」；整段系所名照原文。 */
export function formatTargetGroup(text: string): string {
  const units = unitsOf(text);
  if (units.every(({ grade }) => !grade)) return gluedDepartment(text.trim()) ?? text.trim();
  const byDepartment = new Map<string, string[]>();
  units.forEach(({ department, grade }) => {
    const grades = byDepartment.get(department) ?? [];
    if (grade && !grades.includes(grade)) grades.push(grade);
    byDepartment.set(department, grades);
  });
  return [...byDepartment].map(([department, grades]) => `${department}${grades.join('、')}`).join('・');
}

export interface OfferingDepartment {
  department: string;
  /** 顯示名稱：資料裡有「經濟系」「台史所」這種寫法就用它，否則用簡稱。 */
  label: string;
  grades: string[];
  /** 開課數。 */
  count: number;
}

const YEARS = '一二三四五六七';
const DEGREE_GRADES = ['學士', '碩士', '博士'];
/** 年級排序：大學部、碩、碩專、博，各自依年級；「學士」「碩士」這類整段的放最後。 */
const gradeRank = (grade: string) => {
  const degree = DEGREE_GRADES.indexOf(grade);
  if (degree >= 0) return 100 + degree;
  const level = /^(碩專|碩|博)/.exec(grade)?.[1] ?? '';
  const year = grade.slice(level.length);
  return ['', '碩', '碩專', '博'].indexOf(level) * 10 + (/^\d$/.test(year) ? Number(year) : YEARS.indexOf(year) + 1);
};

/** 從課程快照整理出開課系所與年級，給「開課系級」選單用。 */
export function offeringDepartments(courses: readonly Course[]): OfferingDepartment[] {
  const found = new Map<string, { label: string; grades: Set<string>; count: number }>();
  courses.forEach((course) => {
    const text = course.official.targetGroup.trim();
    const units = unitsOf(text);
    new Set(units.map(({ department }) => department)).forEach((department) => {
      const entry = found.get(department) ?? { label: department, grades: new Set<string>(), count: 0 };
      entry.count += 1;
      units.filter((unit) => unit.department === department && unit.grade).forEach(({ grade }) => entry.grades.add(grade));
      // 「經濟系」「台史所」這種寫法當顯示名稱；黏在一起的長串（生科學程生科程碩生科程學）不當名稱。
      if (units.length === 1 && !units[0]!.grade && text !== department && text.length <= department.length + 1) entry.label = text;
      found.set(department, entry);
    });
  });
  return [...found].map(([department, { label, grades, count }]) => ({
    department,
    label,
    grades: [...grades].sort((first, second) => gradeRank(first) - gradeRank(second)),
    count,
  }));
}

export { DEPARTMENT_FULL_NAMES, departmentFullName } from './departmentNames.ts';

export interface DepartmentChoice extends OfferingDepartment {
  /** 選單上給人看的名稱：查證過的官方全名，否則同 label；兩項撞名時在後面加簡稱。 */
  name: string;
}

/** 「開課系所」選單：全名（查不到就用原文），依名稱排序。值（department）不變，篩選照舊。 */
export function departmentChoices(courses: readonly Course[]): DepartmentChoice[] {
  const named = offeringDepartments(courses).map((entry) => ({ ...entry, name: departmentFullName(entry.department) ?? entry.label }));
  const counts = new Map<string, number>();
  named.forEach(({ name }) => counts.set(name, (counts.get(name) ?? 0) + 1));
  return named
    .map((entry) => ((counts.get(entry.name) ?? 0) > 1 && entry.name !== entry.label ? { ...entry, name: `${entry.name}（${entry.label}）` } : entry))
    .sort((first, second) => first.name.localeCompare(second.name, 'zh-Hant-TW'));
}

function matchesUnit(units: readonly OfferingUnit[], department: string, grade: string): boolean {
  return units.some((unit) => unit.department === department && (
    !grade || unit.grade === grade || (!unit.grade && UNDERGRAD_GRADE.test(grade))
  ));
}

/** 關鍵字的延伸比對：開課班級（含「經濟系」這種寫法）、通識類別與標籤文字。 */
/**
 * 關鍵字比對的額外文字：通識類別與標籤。開課班級不放原文（「教務處通識教育中心」會讓「教育」「中心」命中整個中心的課），
 * 系所改由 departmentWords 做整詞比對。
 */
function detailText(course: Course): string {
  const { official } = course;
  return [
    official.generalEducation,
    official.generalEducation ? '通識' : '',
    official.emi ? '英語授課 EMI' : '',
    official.degreeLevel,
    official.fee === '收費' ? '收費' : '',
    official.semesterSpan === '全學年科目' ? '全學年' : '',
    course.delivery.asyncAllowed ? '可非同步' : '',
  ].filter(Boolean).map(normalizeSearchText).join('|');
}

// 官方把同一個系的碩博士班另外取簡稱（資訊科學系碩士班寫「資碩工」「資碩計」）；三碼單位代碼相同或相鄰，查證過才列。
const DEPARTMENT_FAMILY: Readonly<Record<string, string>> = {
  資科: '資訊', 資碩工: '資訊', 資碩計: '資訊', 企研: '企管', 企博學: '企管', 企博產: '企管', 資博學: '資管', 資博產: '資管',
  科博學: '科智', 科博產: '科智', 科管智財: '科智', 俄研: '俄羅', 人智應: '人智學程', 創國: '創國學', 創國學院: '創國學', 傳播院學: '傳院', 傳播學: '傳院',
};
// 學生平常的叫法和官方簡稱不同的系；只搭配「系」「所」比對，單打「日語」仍是找課名。
const DEPARTMENT_NICKNAMES: Readonly<Record<string, readonly string[]>> = {
  資訊: ['資科'], 英文: ['英語'], 日文: ['日語'], 韓文: ['韓語'], 阿文: ['阿語', '阿拉伯文', '阿拉伯語'], 土文: ['土語', '土耳其文', '土耳其語'],
  斯語: ['斯文', '斯拉夫', '俄文', '俄語'], 歐文學: ['歐文', '歐語'], 東南亞語: ['東南亞'], 創國學: ['創國'], 傳院: ['傳播'],
};
// 分語別的系另外認「法文組」「西班牙文組」。
const LANGUAGE_NAMES: Readonly<Record<string, readonly string[]>> = {
  法: ['法文', '法語'], 德: ['德文', '德語'], 西: ['西文', '西語', '西班牙文', '西班牙語'], 越: ['越文', '越語', '越南文', '越南語'], 泰: ['泰文', '泰語'], 印: ['印尼文', '印尼語'],
};
/** 搜尋時臺、台視為同一個字。 */
const foldTai = (value: string) => value.replaceAll('臺', '台');
const departmentWordCache = new Map<string, ReadonlySet<string>>();

/**
 * 開課班級裡可以整詞比對的寫法：經濟、經濟系、經濟學系（官方全名）、經濟所、經濟二、經濟碩一；拆不開的整段單位名只認全名。
 * 「資訊管理研究所」「資管碩」這種指明研究所的寫法只對碩博士班的課。
 */
function departmentWords(targetGroup: string): ReadonlySet<string> {
  const cached = departmentWordCache.get(targetGroup);
  if (cached) return cached;
  const words = new Set<string>();
  const add = (...values: string[]) => values.forEach((value) => words.add(foldTai(normalizeSearchText(value))));
  for (const { department, grade } of unitsOf(targetGroup)) {
    const level = /^[碩博]/.exec(grade)?.[0] ?? /^.博(?=[學產])/.exec(department)?.[0].slice(-1) ?? (/^資碩/.test(department) ? '碩' : '');
    add(department, `${department}系`, `${department}所`);
    if (grade) add(`${department}${grade}`);
    for (const key of new Set([department, DEPARTMENT_FAMILY[department] ?? department])) {
      const fullName = departmentFullName(key);
      const stem = fullName?.endsWith('學系') ? fullName.slice(0, -2) : '';
      if (fullName) add(fullName);
      if (stem) add(`${stem}系`);
      const names = [key, ...(DEPARTMENT_NICKNAMES[key] ?? [])];
      names.forEach((name) => add(`${name}系`, `${name}所`));
      if (!level) continue;
      [...names, ...(stem ? [stem, `${stem}學`] : [])].forEach((name) => add(`${name}研究所`, `${name}${level}`, `${name}${level}士`, `${name}${level}班`, `${name}${level}士班`));
      if (stem) add(`${stem}所`);
    }
    if (department === '創國學' || department === '創國學院') add('創新國際學院');
    (LANGUAGE_NAMES[grade.slice(0, 1)] ?? []).forEach((name) => add(`${name}系`, `${name}組`));
  }
  if (departmentWordCache.size < 5000) departmentWordCache.set(targetGroup, words);
  return words;
}

const GRADUATE_WORD = /^.{2,}(?:所|[碩博]士?班?)$/;

/** 關鍵字是不是在找某個研究所（「資管所」「經濟碩士班」）：碩博士班的課要排前面，也不該被「只看學士班」擋掉。 */
export function asksForGraduate(text: string): boolean {
  return text.normalize('NFKC').split(/\s+/).some((word) => word !== '研究所' && GRADUATE_WORD.test(word));
}

/** 老師還沒上傳課綱：學校沒給網址，或給的是那張共用的空白頁（emptyforqry）。和「課綱沒寫到考試」是兩回事。 */
export function syllabusNotUploaded(course: Pick<Course, 'links' | 'syllabus'>): boolean {
  return course.syllabus.status === 'not_uploaded' || /\/emptyforqry\b/i.test(course.links.syllabus ?? course.syllabus.url);
}

const degreeMatches = (degreeLevel: string, degree: 'undergrad' | 'graduate') => (
  !degreeLevel || (degree === 'undergrad' ? degreeLevel.includes('學士') : /碩|博/.test(degreeLevel))
);

export interface CourseSearch {
  /** 以空白分隔的關鍵字，每個都要出現在課名、教師或課號中。 */
  text?: string;
  /** 關鍵字也比對開課班級、通識類別與標籤（「經濟系」「通識」「英語授課」「EMI」）。 */
  matchDetails?: boolean;
  /** 開課班級（官方 subGde），部分比對。 */
  unit?: string;
  /** 開課系所（parseTargetGroup 的 department）。 */
  department?: string;
  /** 搭配 department 的年級；大學部年級也包含該系不分年級的課。 */
  grade?: string;
  generalEducation?: readonly string[];
  /** 任一類通識。 */
  anyGeneralEducation?: boolean;
  /** 學制：學士班或碩博士班（兩者皆開的課都列入）。 */
  degree?: 'undergrad' | 'graduate';
  /** 只要英語授課（EMI）。 */
  emi?: boolean;
  weekdays?: readonly number[];
  /** 政大節次代碼（例 'D'、'5'）；與星期需落在同一段上課時間。 */
  periods?: readonly string[];
  /** 晚上：有一段在 18:10 以後才開始；和 periods 一起選時，符合其中一種就列入。 */
  evening?: boolean;
  /** 任一段上課時間碰到這些節次就排除（例早八：A、B、1）。 */
  excludePeriods?: readonly string[];
  /** 沒有固定時間的課也列入（即使有星期／節次條件）。 */
  includeUnscheduled?: boolean;
  /** 任一段上課時間在這些星期就排除（偏好的空堂日）。 */
  excludeDays?: readonly number[];
  /**
   * 空堂找課：那一天的上課時間碰到 period 那一節，而且全部落在 start–end（分鐘）之內。
   * 其他天的時間不在這裡判斷（衝堂另外算）。
   */
  within?: { day: number; start: number; end: number; period?: string };
}

export function searchCourses(courses: readonly Course[], search: CourseSearch): Course[] {
  const words = (search.text ?? '').normalize('NFKC').split(/\s+/).map((word) => foldTai(normalizeSearchText(word))).filter(Boolean);
  const unit = normalizeSearchText(search.unit ?? '');
  const department = (search.department ?? '').trim();
  const grade = (search.grade ?? '').trim();
  const generalEducation = new Set(search.generalEducation ?? []);
  const weekdays = new Set(search.weekdays ?? []);
  const periods = new Set(search.periods ?? []);
  const excluded = new Set(search.excludePeriods ?? []);
  const excludedDays = new Set(search.excludeDays ?? []);
  const within = search.within;
  const touched = within?.period ? NCCU_PERIODS.find(({ code }) => code === within.period) : undefined;
  const partFiltered = periods.size > 0 || Boolean(search.evening);
  const timeFiltered = weekdays.size > 0 || partFiltered;
  const found = courses.filter((course) => {
    if (words.length) {
      const basic = normalizeSearchText(`${course.title} ${course.teacher} ${course.code}`);
      const haystack = foldTai(search.matchDetails ? `${basic}|${detailText(course)}` : basic);
      const departments = search.matchDetails ? departmentWords(course.official.targetGroup) : null;
      if (!words.every((word) => haystack.includes(word) || departments?.has(word))) return false;
    }
    if (unit && !normalizeSearchText(course.official.targetGroup).includes(unit)) return false;
    if (department && !matchesUnit(unitsOf(course.official.targetGroup), department, grade)) return false;
    if (generalEducation.size && !generalEducation.has(course.official.generalEducation)) return false;
    if (search.anyGeneralEducation && !course.official.generalEducation) return false;
    if (search.degree && !degreeMatches(course.official.degreeLevel, search.degree)) return false;
    if (search.emi && !course.official.emi) return false;
    if (excluded.size && course.meetings.some((meeting) => periodsForRange(meeting.start, meeting.end).some(({ code }) => excluded.has(code)))) return false;
    if (excludedDays.size && course.meetings.some(({ day }) => excludedDays.has(day))) return false;
    if (within) {
      // 同一天拆成兩段的課（例「五45」中間隔著中午），兩段都要落在空堂裡才排得進去。
      const sameDay = course.meetings.filter(({ day }) => day === within.day);
      if (!sameDay.length || !sameDay.every((meeting) => meeting.start >= within.start && meeting.end <= within.end)) return false;
      if (touched && !sameDay.some((meeting) => meeting.start < touched.end && touched.start < meeting.end)) return false;
    }
    if (!timeFiltered) return true;
    if (!course.meetings.length) return Boolean(search.includeUnscheduled);
    return course.meetings.some((meeting) => (
      (!weekdays.size || weekdays.has(meeting.day))
      && (!partFiltered
        || (search.evening && meeting.start >= CATALOG_DAYPARTS.evening.start)
        || (periods.size > 0 && periodsForRange(meeting.start, meeting.end).some(({ code }) => periods.has(code))))
    ));
  });
  if (!search.matchDetails || !asksForGraduate(search.text ?? '')) return found;
  const isGraduate = (course: Course) => /碩|博/.test(course.official.degreeLevel);
  return [...found.filter(isGraduate), ...found.filter((course) => !isGraduate(course))];
}
