// 本班必修與空堂：依官方開課班級（subGde）與修別（subKind）列出某個系級本學期的必修，
// 用有上限的窮舉挑一組不衝堂的班；另有空堂延伸與「換到不衝堂的班」。全部是確定性的本機計算，不經過 AI。
// 設計：只依官方欄位，不從課名猜必修；開課班級只寫系、看不出年級的必修列為「可能要修」，不自動排入。

import { offeringDepartments, parseClassUnits } from '../catalog.ts';
import type { Course } from '../official/course.ts';
import { NCCU_PERIODS, periodsForRange } from '../periods.ts';
import { addCourse, findClashes, findConflicts, findOtherSections, occupiedMeetings, type ScheduleCourse, type ScheduleEntry } from './selection.ts';

const YEARS = '一二三四五六七';
const isUndergradGrade = (grade: string) => /^[^碩博]*[一二三四五六七]$/.test(grade);
const SECTIONS = ['甲', '乙', '丙', '丁', '戊', '己'];
// 地政系二年級起分土管、土資、土測三組，各組必修不同（官方開課班級寫「地二土管」）。
const TRACKS = ['土管', '土資', '土測'];
const SECTION_ORDER = [...SECTIONS, ...TRACKS];
const isSection = (section: string) => SECTION_ORDER.includes(section);
const isTrack = (section: string) => TRACKS.includes(section);
// 研究所、碩專、EMBA 不是大學部系級（「法律碩士一年級」不能變成「法律碩士」這個系）。
const GRADUATE = /碩|博|專|EMBA/i;
// 長寫法：「資訊科學系二年級」「會計學系二年級甲班」「地政系二年級土管組」「資訊大一」，也收帶「系」短寫（「外交系一」「企管系一甲」「歐文系法二」）。
const LONG_FORM = /^(.{2,}?)(?:(?:科學系|學系|系)([法德西越泰印])?(?:([一二三四五六七])(?:年級)?|大([一二三四]))|(?:([一二三四五六七])年級|大([一二三四])))([甲乙丙丁戊己]|土[管資測])?[班組]?$/;

// 學生平常的叫法、系所全名 → 官方開課班級用的簡稱（選單與課程資料都用簡稱）。全名已先去掉「科學系／學系／系」。
const DEPARTMENT_ALIASES: Readonly<Record<string, string>> = {
  資科: '資訊',
  企業管理: '企管', 財務管理: '財管', 國際經營與貿易: '國貿', 國際貿易: '國貿', 風險管理與保險: '風管', 資訊管理: '資管',
  公共行政: '公行', 應用數: '應數', 應用數學: '應數', 中國文: '中文', 中國文學: '中文',
  阿語: '阿文', 阿拉伯語: '阿文', 阿拉伯語文: '阿文', 日語: '日文', 日本語文: '日文', 韓語: '韓文', 韓國語文: '韓文',
  土語: '土文', 土耳其語文: '土文', 英語: '英文', 英國語文: '英文', 斯拉夫: '斯語', 斯拉夫語文: '斯語',
  傳播學院: '傳院', 傳播: '傳院', 創國: '創國學', 創新國際學院: '創國學',
};
const canonicalDepartment = (department: string) => DEPARTMENT_ALIASES[department] ?? department;
// 傳播學院大一大二不分系（開課班級寫傳院一、傳院二），三年級才分新聞、廣告、廣電；其餘學系都是四個年級。
const DEPARTMENT_YEARS: Readonly<Record<string, readonly string[]>> = { 傳院: ['一', '二'], 新聞: ['三', '四'], 廣告: ['三', '四'], 廣電: ['三', '四'] };
// 有年級但不是學生的系級（師資培育課程）：照資料列出，不補年級。
const NOT_A_HOME_CLASS = new Set(['師資培']);
const FOUR_YEARS = ['一', '二', '三', '四'];

/** 學生的系級，例 資訊／二／''、會計／二／甲、地政／二／土管、歐文學／法二／''。只收大學部年級。 */
export interface ClassName {
  department: string;
  grade: string;
  section: string;
}

/**
 * 「資訊二」「會計二甲」「地政二土管」「歐文學法二」（也收官方簡寫「歐文法二」）「資訊系 二年級」「會計系二年級甲班」→ 系級；
 * 研究所或看不出年級時回傳 null。classOptions 的每個值讀回來都是同一個系級。
 */
export function parseClassName(text: string): ClassName | null {
  const value = text.normalize('NFKC').replace(/\s+/g, '');
  if (!value || GRADUATE.test(value)) return null;
  const long = LONG_FORM.exec(value);
  // 長寫法換成短寫再走同一條路，語別（歐文法語）與簡稱（地）才會對回選單的寫法。
  const short = long
    ? `${canonicalDepartment(long[1]!)}${long[2] ?? ''}${long[3] ?? long[4] ?? long[5] ?? long[6]}${long[7] ?? ''}`
    : value;
  const units = parseClassUnits(short);
  if (units.length !== 1) return null;
  const [unit] = units as [ReturnType<typeof parseClassUnits>[number]];
  if (!isUndergradGrade(unit.grade)) return null;
  if (unit.section && !isSection(unit.section)) return null;
  return { department: canonicalDepartment(unit.department), grade: unit.grade, section: unit.section };
}

export function formatClassName({ department, grade, section }: ClassName): string {
  return `${department}${grade}${section}`;
}

/** 系級對應的年級數字（大一＝1）；語別年級（法二）取最後一個字。 */
export function classYear({ grade }: ClassName): number {
  return YEARS.indexOf(grade.slice(-1)) + 1;
}

export interface ClassOption extends ClassName {
  /** 短寫，例「會計二甲」；也是存進身分的值。 */
  value: string;
  /** 給人看的寫法，例「會計 二年級甲班」。 */
  label: string;
}

/**
 * 從課程快照的開課班級整理出可選的大學部系級（有分班的系也列出不分班的寫法）。
 * 這學期沒有課明寫給某個年級時（例：經濟系大一必修的開課班級只寫「經濟系」），那個年級照樣列出，學生才選得到自己的系級。
 */
export function classOptions(courses: readonly Course[]): ClassOption[] {
  const labels = new Map(offeringDepartments(courses).map(({ department, label }) => [department, label]));
  const found = new Map<string, ClassOption>();
  const add = (department: string, grade: string, section: string) => {
    const value = `${department}${grade}${section}`;
    if (found.has(value)) return;
    const name = labels.get(department) ?? department;
    const year = `${grade.slice(0, -1)}${grade.slice(-1)}年級`;
    found.set(value, { department, grade, section, value, label: `${name} ${year}${section ? `${section}${isTrack(section) ? '組' : '班'}` : ''}` });
  };
  courses.forEach((course) => {
    if (course.official.degreeLevel && !course.official.degreeLevel.includes('學士')) return;
    parseClassUnits(course.official.targetGroup).forEach(({ department, grade, section }) => {
      if (!isUndergradGrade(grade)) return;
      add(department, grade, '');
      if (section && isSection(section)) add(department, grade, section);
    });
  });
  // 補齊年級：同一個系（語別系是同一個語別）有任何一個年級，就列出這個系該有的每個年級；班別只照資料。
  const tracks = new Map<string, { department: string; prefix: string }>();
  found.forEach(({ department, grade }) => tracks.set(`${department}|${grade.slice(0, -1)}`, { department, prefix: grade.slice(0, -1) }));
  tracks.forEach(({ department, prefix }) => {
    if (NOT_A_HOME_CLASS.has(department)) return;
    (DEPARTMENT_YEARS[department] ?? FOUR_YEARS).forEach((year) => add(department, `${prefix}${year}`, ''));
  });
  const rank = (grade: string) => YEARS.indexOf(grade.slice(-1));
  return [...found.values()].sort((first, second) => (
    (labels.get(first.department) ?? first.department).localeCompare(labels.get(second.department) ?? second.department, 'zh-Hant-TW')
    || first.grade.slice(0, -1).localeCompare(second.grade.slice(0, -1), 'zh-Hant-TW')
    || rank(first.grade) - rank(second.grade)
    || SECTION_ORDER.indexOf(first.section) - SECTION_ORDER.indexOf(second.section)
  ));
}

/**
 * 存過的系級對到這學期選單（options：classOptions 的 value）的哪一個：一樣的就用它；這學期不分班就退回同系同年級不分班的
 * （會計一甲 → 會計一）。只剩別班、別的年級、研究所或看不懂的文字回傳 null，不替學生猜班別。
 */
export function resolveClassName(className: string, options: readonly string[]): string | null {
  if (options.includes(className)) return className;
  const parsed = parseClassName(className);
  if (!parsed) return null;
  return [formatClassName(parsed), formatClassName({ ...parsed, section: '' })].find((value) => options.includes(value)) ?? null;
}

/** 外來的系級文字（全人系統匯出檔）對到系級選單的值，規則同 resolveClassName；對不到回傳 undefined，不存一個對不到任何課的系級。 */
export function offeredClassName(text: string, options: readonly ClassOption[]): string | undefined {
  return resolveClassName(text, options.map(({ value }) => value)) ?? undefined;
}

/** 同一門課的各班：科目代碼（課號前六碼）＋課名相同。 */
export interface CourseGroup {
  id: string;
  title: string;
  courses: Course[];
}

const groupId = (course: Course) => `${course.code.slice(0, 6)}|${course.title.normalize('NFKC').replace(/\s+/g, '')}`;

function groupCourses(courses: readonly Course[]): CourseGroup[] {
  const groups = new Map<string, CourseGroup>();
  courses.forEach((course) => {
    const id = groupId(course);
    const group = groups.get(id) ?? { id, title: course.title, courses: [] };
    group.courses.push(course);
    groups.set(id, group);
  });
  return [...groups.values()];
}

/**
 * 開課班級和學生系級的關係：class＝寫了這個系級（有分班時班別也要對上；任一邊沒分班都算）；
 * department＝只寫系、看不出年級，或學生沒選組而這門課只開給部分組（地二土資）；其他（別系、別的年級）回傳 null。
 */
export function classUnitMatch(targetGroup: string, className: ClassName): 'class' | 'department' | null {
  const units = parseClassUnits(targetGroup).filter(({ department }) => department === className.department);
  const sameGrade = units.filter(({ grade }) => grade === className.grade);
  if (sameGrade.some(({ section }) => !section || !className.section || section === className.section)) {
    // 沒選組：三組都要修的才算本班必修；只開給部分組的課不知道學生要不要修，不自動排入。
    const covered = new Set(sameGrade.map(({ section }) => section));
    const partialTracks = !className.section && sameGrade.every(({ section }) => isTrack(section)) && !TRACKS.every((track) => covered.has(track));
    return partialTracks ? 'department' : 'class';
  }
  return units.some(({ grade }) => !grade) ? 'department' : null;
}

const NOTE_SECTION = '[甲乙丙丁戊己]';
// 商院備註常用單字簡稱（「會一甲」「企一乙」「貿二甲」）；只收不歧義、且左界不能黏在別的中文字後面（避開「初會一學年」「企業」「貿易」）。
const SINGLE_CHAR_ALIASES: Readonly<Record<string, string>> = { 會計: '會', 企管: '企', 國貿: '貿' };
// 其餘不歧義的單字系名：僅在後面緊接甲～己班別時才認（避開「統一」「其中一」「心二樓」等一般詞彙）。
const SECTIONED_SINGLE_CHAR_ALIASES: Readonly<Record<string, string>> = {
  金融: '金', 統計: '統', 風管: '風', 經濟: '經', 法律: '法', 外交: '外', 公行: '公',
  地政: '地', 心理: '心', 中文: '中', 英文: '英', 歷史: '史', 哲學: '哲', 社會: '社',
  政治: '政', 阿文: '阿', 韓文: '韓', 日文: '日', 土文: '土', 斯語: '斯', 應數: '應',
  教育: '教', 民族: '民', 傳院: '傳', 新聞: '新',
};
const SINGLE_CHAR_LEFT = '(?<=^|[^\\u4e00-\\u9fff]|(?:年級|[一二三四五六七甲乙丙丁戊己系])[及與和])';
const NOTE_AFTER = '(?:(?![\\u4e00-\\u9fff])|(?=[、，,。；;及與和優灌學必選]))';
// 「不得選修」「請勿選課」這類句子提到班級是在排除，不是指定。
const NOTE_EXCLUDES = /不得|請勿|勿選|不開放|不接受|除外|以外/;
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 官方備註有沒有寫明這個系級。外系開的必修常只在備註寫班級（開課班級只寫開課的系），例：
 * 「財政一甲、企管一乙，實習課:一C」「會計系一年級及財政系一年級優先」「企管系二年級乙班優先」「貿一甲、會一甲優先」→ named；
 * 「統計系一年級學生灌檔」→ enrolled（系上會直接幫這個年級選上）。
 * 只認寫了年級的；「國貿系優先」看不出年級，不算。班別照開課班級的規則：任一邊沒寫班別都算。
 */
export function classNoteMatch(text: string | undefined, className: ClassName): 'enrolled' | 'named' | null {
  return classNoteMatcher(className)(text);
}

/** 同一個系級要比很多門課時用：比對規則只組一次，備註裡沒有這個系的名字就直接跳過。 */
export function classNoteMatcher(className: ClassName): (text: string | undefined) => 'enrolled' | 'named' | null {
  // 語別年級（法二）官方都寫在開課班級，備註不另外解析。
  if (className.grade.length !== 1) return () => null;
  const names = [className.department, ...Object.entries(DEPARTMENT_ALIASES).filter(([, key]) => key === className.department).map(([alias]) => alias)]
    .sort((first, second) => second.length - first.length);
  const single = SINGLE_CHAR_ALIASES[className.department];
  const sectionedSingle = SECTIONED_SINGLE_CHAR_ALIASES[className.department];
  const quickTokens = single ? [...names, single] : sectionedSingle ? [...names, sectionedSingle] : names;
  // 短寫「財政一甲」後面不能接別的字變成另一個詞（「資訊一般課程」）；長寫「財政系一年級甲班」；單字簡稱須在左界之後。
  const branches = [
    `(?:${names.map(escapeRegExp).join('|')})(?:學系|系)?(?:${className.grade}年級(${NOTE_SECTION})?班?|${className.grade}(${NOTE_SECTION})?${NOTE_AFTER})`,
    ...(single ? [`${SINGLE_CHAR_LEFT}${single}${className.grade}(${NOTE_SECTION})?${NOTE_AFTER}`] : []),
    ...(sectionedSingle ? [`${SINGLE_CHAR_LEFT}${sectionedSingle}${className.grade}(${NOTE_SECTION})${NOTE_AFTER}`] : []),
  ];
  const pattern = new RegExp(branches.join('|'), 'g');
  return (text) => {
    if (!text || !quickTokens.some((token) => text.includes(token))) return null;
    let found: 'enrolled' | 'named' | null = null;
    for (const sentence of text.normalize('NFKC').split(/[。；;]/)) {
      const enrolled = sentence.includes('灌檔');
      for (const clause of sentence.split(/[，,]/)) {
        if (NOTE_EXCLUDES.test(clause)) continue;
        for (const match of clause.matchAll(pattern)) {
          const section = match.slice(1).find(Boolean) ?? '';
          if (section && className.section && section !== className.section) continue;
          if (enrolled) return 'enrolled';
          found = 'named';
        }
      }
    }
    return found;
  };
}

/**
 * 系上會不會直接幫這個系級選上（灌檔）：官方「必修灌檔」而且開課班級是這個系級；或外系開的班、官方備註寫明「這個年級灌檔」。
 * 複製課號預覽（預設不勾）與選課規則的灌檔提醒都用它，兩邊說法才一致。
 */
export function isClassAutoEnrolled(course: ScheduleCourse, className: ClassName): boolean {
  if (course.official?.enrollmentType === '必修灌檔' && classUnitMatch(course.official.targetGroup, className) === 'class') return true;
  return classNoteMatch(course.restrictionText, className) === 'enrolled';
}

const isRollover = (course: ScheduleCourse) => (course.official?.enrollmentType ?? '').includes('轉檔');

export interface AutoEnrollInfo {
  /** 給學生看的白話原因。 */
  reason: string;
  /** true＝不是人人都有（上下轉檔要上學期及格、分派的選修要系上挑）；網站不知道，學生要自己去選課清單確認。 */
  conditional: boolean;
}

/**
 * 學校會不會幫這個學生放好這門課（規格 4.3、10；須知 8-1(三)1、8-2(三)2）：
 * 1. 必修灌檔（本班或備註明寫本班灌檔）；
 * 2. 系所分派（enrollmentType 為「分派」，開課班級或備註對到本班）；選修和群修只有系上挑的人才有，所以 conditional；
 * 3. 大一大學英文由外文中心灌檔（大一＋032／外文中＋課名含大學英文＋必修灌檔）；
 * 4. 上下轉檔（全學年課的下學期），而且開課班級連年級都對上本班：上學期有修的人才會有，所以 conditional。
 * 沒設系級、開課班級只寫系或寫別的年級的轉檔課一律當作要自己登記：寧可多登記，不能讓他以為學校會放好。
 */
export function autoEnrollInfo(
  course: ScheduleCourse,
  className: ClassName | null,
  profile?: { level?: 'undergrad' | 'graduate'; year?: number; className?: string },
): AutoEnrollInfo | null {
  const enrollment = course.official?.enrollmentType ?? '';
  const certain = (reason: string): AutoEnrollInfo => ({ reason, conditional: false });
  if (className && isClassAutoEnrolled(course, className)) {
    return certain(`灌檔給${formatClassName(className)}，不用登記`);
  }
  if (className && enrollment.includes('分派')) {
    const byTarget = classUnitMatch(course.official?.targetGroup ?? '', className) === 'class';
    const byNote = classNoteMatch(course.restrictionText, className) !== null;
    // 分派的選修、群修只有系上挑的人才有，不是全班都有。
    if ((byTarget || byNote) && /選修|群修/.test(course.official?.requirementKind ?? '')) return { reason: '系上可能會先幫你選上', conditional: true };
    if (byTarget || byNote) return certain(`系所分派給${formatClassName(className)}，不用登記`);
  }
  const year = profile?.year ?? (className ? classYear(className) : undefined);
  const isFreshman = profile?.level !== 'graduate' && year === 1;
  if (
    isFreshman
    && enrollment === '必修灌檔'
    && course.title.includes('大學英文')
    && ((course.code ?? '').startsWith('032') || (course.official?.targetGroup ?? '').includes('外文中'))
  ) {
    return certain('大一大學英文由外文中心灌檔，不用登記');
  }
  if (className && isRollover(course) && classUnitMatch(course.official?.targetGroup ?? '', className) === 'class') {
    return { reason: '上學期及格的話，學校會自動放好', conditional: true };
  }
  return null;
}

/** autoEnrollInfo 的原因文字；要分辨「一定」和「上學期有修過才會」的地方請直接用 autoEnrollInfo。 */
export function autoEnrollReason(
  course: ScheduleCourse,
  className: ClassName | null,
  profile?: { level?: 'undergrad' | 'graduate'; year?: number; className?: string },
): string | null {
  return autoEnrollInfo(course, className, profile)?.reason ?? null;
}

/** 上下轉檔的課不論對誰都要講的一句話；其他選課方式回傳 null。 */
export function rolloverHint(course: ScheduleCourse): string | null {
  return isRollover(course) ? '上學期及格的話，學校會先放好；沒修過或沒過要自己登記，可能要先申請' : null;
}

/** 這門課對該學生來說是否「確定」不用自己登記（灌檔、分派、大一英文）；上下轉檔要看上學期，不算確定。 */
export function isAutoEnrolledForStudent(
  course: ScheduleCourse,
  className: ClassName | null,
  profile?: { level?: 'undergrad' | 'graduate'; year?: number; className?: string },
): boolean {
  return autoEnrollInfo(course, className, profile)?.conditional === false;
}

/** 這門課是不是這個系級本學期的必修；判斷與 classRequiredCourses 的 required 相同（開課班級寫了這個系級，或備註寫這個年級灌檔）。 */
export function isClassRequiredCourse(course: ScheduleCourse, className: ClassName): boolean {
  const official = course.official;
  if (!official || (official.degreeLevel && !official.degreeLevel.includes('學士'))) return false;
  if (official.requirementKind === '必修' && classUnitMatch(official.targetGroup, className) === 'class') return true;
  return classNoteMatch(course.restrictionText, className) === 'enrolled';
}

/**
 * 某系級本學期的必修（官方修別「必修」）。
 * required：開課班級寫了這個系級（有分班時班別也要對上；開課班級沒分班的都算）。
 * maybe：開課班級只寫系、不分年級（例「經濟系」）；不會自動排入，讓學生一門一門決定。
 * noted：外系開的課，官方備註寫明給這個系級（classNoteMatch 的 named）；不論修別，也不會自動排入。
 * 備註寫「這個年級灌檔」的班（enrolled）算進 required：系上會直接幫學生選上。
 * 同一科只列一次：required 優先，其次 noted，再來 maybe。
 */
export function classRequiredCourses(courses: readonly Course[], className: ClassName): { required: CourseGroup[]; maybe: CourseGroup[]; noted: CourseGroup[] } {
  const required: Course[] = [];
  const maybe: Course[] = [];
  const noted: Course[] = [];
  const noteOf = classNoteMatcher(className);
  courses.forEach((course) => {
    if (course.official.degreeLevel && !course.official.degreeLevel.includes('學士')) return;
    const match = course.official.requirementKind === '必修' ? classUnitMatch(course.official.targetGroup, className) : null;
    if (match === 'class') {
      required.push(course);
      return;
    }
    const note = noteOf(course.restrictionText);
    if (note === 'enrolled') required.push(course);
    else if (note === 'named') noted.push(course);
    else if (match === 'department') maybe.push(course);
  });
  const requiredGroups = groupCourses(required);
  const taken = new Set(requiredGroups.map(({ id }) => id));
  const notedGroups = groupCourses(noted).filter(({ id }) => !taken.has(id));
  notedGroups.forEach(({ id }) => taken.add(id));
  return { required: requiredGroups, maybe: groupCourses(maybe).filter(({ id }) => !taken.has(id)), noted: notedGroups };
}

export interface SectionPreferences {
  freeDays?: readonly number[];
  noEarly?: boolean;
}

export interface SectionChoice {
  /** 依傳入的科目順序。 */
  picks: { groupId: string; key: string }[];
  /** 排不進去的科目：每一班都和這些課衝堂（已排的課或這次挑的班）。 */
  unplaced: { groupId: string; clashesWith: string[] }[];
  /** 搜尋到上限就停下，回傳目前最好的結果。 */
  truncated: boolean;
  /** 走過的組合數（≤ limit）。 */
  explored: number;
}

const EARLY = new Set(['A', 'B', '1']);
const SKIP_COST = 1000;
export const DEFAULT_SECTION_SEARCH_LIMIT = 5000;

const asEntry = (course: ScheduleCourse): ScheduleEntry => ({ course, item: addCourse([], course)[0]! });
const firstMeeting = (course: ScheduleCourse) => Math.min(Infinity, ...course.meetings.map(({ day, start }) => day * 1440 + start));

/** 偏好的代價：每占掉一個空堂日 10（同一天有兩段只算一次）、每段碰到早八 3。 */
function preferenceCost(course: ScheduleCourse, { freeDays = [], noEarly = false }: SectionPreferences): number {
  const usedDays = new Set(course.meetings.map(({ day }) => day));
  const freeDayCost = [...new Set(freeDays)].filter((day) => usedDays.has(day)).length * 10;
  return course.meetings.reduce((cost, meeting) => cost
    + (noEarly && periodsForRange(meeting.start, meeting.end).some(({ code }) => EARLY.has(code)) ? 3 : 0), freeDayCost);
}

/**
 * 每個科目挑一班：彼此不衝堂、也不和 fixed（課表上已有的課）衝堂，盡量避開空堂日與早八。
 * 分枝界限的窮舉：選項少的科目先排、每科依代價排序，第一條路就是貪婪解；走過 limit 個組合就停。
 * 排不進去的科目寫進 unplaced（不硬塞衝堂的班）。結果只取決於輸入，相同輸入相同輸出。
 */
export function chooseSections(
  groups: readonly { id: string; options: readonly ScheduleCourse[] }[],
  fixed: readonly ScheduleEntry[],
  preferences: SectionPreferences,
  { limit = DEFAULT_SECTION_SEARCH_LIMIT }: { limit?: number } = {},
): SectionChoice {
  // 每科可用的班：和已排的課不衝堂；依代價、上課時間、課號排序。
  const prepared = groups.map((group, index) => {
    const options = group.options
      .filter((option) => findClashes(fixed, option).length === 0)
      .map((option) => ({ option, cost: preferenceCost(option, preferences) }))
      .sort((first, second) => first.cost - second.cost || firstMeeting(first.option) - firstMeeting(second.option) || first.option.key.localeCompare(second.option.key));
    return { index, id: group.id, options };
  });
  const order = [...prepared].sort((first, second) => first.options.length - second.options.length || first.index - second.index);
  const clashCache = new Map<string, boolean>();
  const clash = (first: ScheduleCourse, second: ScheduleCourse) => {
    const id = first.key < second.key ? `${first.key}|${second.key}` : `${second.key}|${first.key}`;
    let value = clashCache.get(id);
    if (value === undefined) {
      value = findConflicts([asEntry(first), asEntry(second)]).length > 0;
      clashCache.set(id, value);
    }
    return value;
  };

  let explored = 0;
  let truncated = false;
  let best: { cost: number; picks: (ScheduleCourse | null)[] } | null = null;
  const chosen: (ScheduleCourse | null)[] = [];
  const search = (depth: number, cost: number) => {
    if (best && cost >= best.cost) return;
    if (depth === order.length) {
      best = { cost, picks: [...chosen] };
      return;
    }
    const { options } = order[depth]!;
    for (const { option, cost: optionCost } of options) {
      if (explored >= limit) { truncated = true; return; }
      if (chosen.some((other) => other && clash(other, option))) continue;
      explored += 1;
      chosen.push(option);
      search(depth + 1, cost + optionCost);
      chosen.pop();
    }
    if (explored >= limit) { truncated = true; return; }
    explored += 1;
    chosen.push(null);
    search(depth + 1, cost + SKIP_COST);
    chosen.pop();
  };
  search(0, 0);

  const result = best as { cost: number; picks: (ScheduleCourse | null)[] } | null;
  const byGroup = new Map<string, ScheduleCourse | null>();
  order.forEach(({ id }, depth) => byGroup.set(id, result?.picks[depth] ?? null));
  const picked = [...byGroup.values()].filter((course): course is ScheduleCourse => course !== null);
  const picks: SectionChoice['picks'] = [];
  const unplaced: SectionChoice['unplaced'] = [];
  groups.forEach((group) => {
    const course = byGroup.get(group.id);
    if (course) {
      picks.push({ groupId: group.id, key: course.key });
      return;
    }
    const blockers = new Set<string>();
    group.options.forEach((option) => {
      findClashes(fixed, option).forEach((key) => blockers.add(key));
      picked.filter((other) => clash(other, option)).forEach(({ key }) => blockers.add(key));
    });
    unplaced.push({ groupId: group.id, clashesWith: [...blockers].sort() });
  });
  return { picks, unplaced, truncated, explored };
}

export interface FreeStretch {
  day: number;
  /** 點的那一節。 */
  period: string;
  start: number;
  end: number;
  codes: string[];
}

/** 點到的空堂往前後延伸成整段連續空堂（政大節次）；那一節已經有課就回傳 null。 */
export function freeStretch(entries: readonly ScheduleEntry[], day: number, period: string): FreeStretch | null {
  const busy = new Set(entries.flatMap((entry) => occupiedMeetings(entry)
    .filter((meeting) => meeting.day === day)
    .flatMap((meeting) => periodsForRange(meeting.start, meeting.end).map(({ code }) => code))));
  const index = NCCU_PERIODS.findIndex(({ code }) => code === period);
  if (index < 0 || busy.has(period)) return null;
  let first = index;
  let last = index;
  while (first > 0 && !busy.has(NCCU_PERIODS[first - 1]!.code)) first -= 1;
  while (last < NCCU_PERIODS.length - 1 && !busy.has(NCCU_PERIODS[last + 1]!.code)) last += 1;
  const slots = NCCU_PERIODS.slice(first, last + 1);
  return { day, period, start: slots[0]!.start, end: slots.at(-1)!.end, codes: slots.map(({ code }) => code) };
}

/**
 * 衝堂時的換班建議：依 keys 的順序，找第一門沒鎖定、而且有別班換了不會衝堂的課（findOtherSections 同一套規則）。
 * 都換不了回傳 null。
 */
export function suggestSectionSwap(
  entries: readonly ScheduleEntry[],
  keys: readonly string[],
  catalog: Iterable<ScheduleCourse>,
): { key: string; sections: ScheduleCourse[] } | null {
  const courses = [...catalog];
  for (const key of keys) {
    const entry = entries.find(({ course }) => course.key === key);
    if (!entry || entry.item.locked) continue;
    const sections = findOtherSections(entries, key, courses);
    if (sections.length) return { key, sections };
  }
  return null;
}
