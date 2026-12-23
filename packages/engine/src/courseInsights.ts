// 課程洞察（規格第 6、7 節）：
// 1. 固定規則從官方欄位與備註抽出：實習時段（納入衝堂與群組）、週末會考、不計入畢業學分、不加簽、第一堂必到、某系優先、全英、遠距、收費。
//    另外認出備註寫明整門課不讓學生自己登記的課（selfRegistrationBlock）。
// 2. 固定規則從課綱抽出：有沒有考試（有、沒寫到、不確定）、報告為主、分組、點名、評分項目（每項附 ≤40 字課綱原文引文）。
// 3. AI 預先整理驗證器：嚴格 Zod、引文必須真的出現在課綱原文、移除網址／HTML／Markdown、拒收信箱與電話、只允許固定詞表標籤、hash 過期標記。

import { z } from 'zod';
import type { Course, CourseEvent } from './official/course.ts';
import { formatClock, NCCU_PERIODS, parseMeetings, periodsForRange, type Meeting } from './periods.ts';
import type { ClassName } from './schedule/classPlan.ts';
import type { SyllabusEntry } from './syllabus.ts';

/** 標籤顏色分級（DESIGN.md）：bad 珊瑚（修不了或白修）、note 米杏（要多花心力）、good 薄荷（好消息）、neutral 淡灰。 */
export type CourseChipKind = 'bad' | 'note' | 'good' | 'neutral';

export interface CourseChip {
  label: string;
  kind: CourseChipKind;
  /** 若來自課綱，附原文引文（≤40 字）。 */
  quote?: string;
}

export interface GradingItem {
  label: string;
  weight?: string;
  quote: string;
}

export interface OfficialInsights {
  extraMeetings: Meeting[];
  extraEvents: CourseEvent[];
  chips: CourseChip[];
  /** 若這門課備註寫明該生系級不計入畢業學分，列出明確警語。 */
  noCreditWarning: string | null;
  /** 備註寫明的不計畢業學分原文句（未設系級或別系時也可提醒）。 */
  noCreditNote: string | null;
  /** 加簽說明（不加簽／條件）。 */
  addSignNote: string | null;
}

export interface SyllabusInsights {
  code: string;
  hash: string;
  /** none＝整份課綱都沒寫到考試（不等於保證不考）；評分表沒列、別處卻提到時是 unknown。 */
  hasExam: 'none' | 'yes' | 'unknown';
  reportHeavy: boolean;
  groupWork: 'yes' | 'none' | 'unknown';
  attendanceTracked: boolean;
  /** 沒有加總到 100% 時不附 weight，畫面就不會顯示對不起來的數字。 */
  gradingItems: GradingItem[];
  /** 評分百分比加起來在 95 到 105 之間。不是的話標籤和畫面都不顯示百分比。 */
  gradingTotalOk: boolean;
  chips: CourseChip[];
  summaryText: string;
  /** 課綱原文裡是否出現看似提示注入的字樣（需人工看）。 */
  injectionSuspected?: boolean;
}

export interface MergedCourseInsights {
  extraMeetings: Meeting[];
  extraEvents: CourseEvent[];
  chips: CourseChip[];
  noCreditWarning: string | null;
  hasExam: 'none' | 'yes' | 'unknown';
  reportHeavy: boolean;
  groupWork: 'yes' | 'none' | 'unknown';
  attendanceTracked: boolean;
  gradingItems: GradingItem[];
  gradingTotalOk: boolean;
  summaryText: string;
  summarySource: 'ai' | 'syllabus' | 'none';
  summaryUpdatedAt?: string;
  stale?: boolean;
  tags: string[];
}

/** hasExam 為 none 時的標籤。課綱沒寫不代表老師不考，所以不說「沒有考試」。 */
export const NO_EXAM_LABEL = '課綱沒寫到考試';

const CHIP_ORDER: Record<CourseChipKind, number> = { bad: 0, note: 1, good: 2, neutral: 3 };

export function rankCourseChips(chips: readonly CourseChip[]): CourseChip[] {
  const seen = new Set<string>();
  return chips
    .filter((chip) => {
      const key = `${chip.kind}:${chip.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((first, second) => CHIP_ORDER[first.kind] - CHIP_ORDER[second.kind]);
}

const DAY_MAP: Readonly<Record<string, number>> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
const DAY_CHARS = ['', '一', '二', '三', '四', '五', '六', '日'];

function toMinutes(hour: number, minute: number, meridiem?: string): number {
  let h = hour;
  if ((meridiem === '下午' || meridiem === '晚上' || meridiem === '中午') && h >= 1 && h < 12) h += 12;
  return h * 60 + minute;
}

function practiceLabel(day: number, start: number, end: number): string {
  const periods = periodsForRange(start, end);
  if (periods.length) return `實習 ${DAY_CHARS[day]}${periods.map(({ code }) => code).join('')}`;
  return `實習 週${DAY_CHARS[day]} ${formatClock(start)}–${formatClock(end)}`;
}

/** 從官方備註解析實習課時段（鐘點式與節次式）。 */
export function extractPracticeMeetings(restrictionText: string): { meetings: Meeting[]; hasMention: boolean } {
  const normalized = restrictionText.normalize('NFKC');
  const hasMention = /實習課|實習時間|實習/.test(normalized);
  if (!hasMention) return { meetings: [], hasMention: false };

  const meetings: Meeting[] = [];
  const add = (day: number, start: number, end: number) => {
    if (start >= end || start < 0 || end > 1440) return;
    if (meetings.some((m) => m.day === day && m.start === start && m.end === end)) return;
    meetings.push({ day, start, end, label: practiceLabel(day, start, end) });
  };

  // 1. 鐘點式：實習時間為星期一下午16:10-17:00、星期一中午12:10-2:00
  const clockPattern = /實習[^。；\n]{0,16}?(?:星期|週|禮拜)([一二三四五六日天])(上午|中午|下午|晚上)?\s*(\d{1,2}):(\d{2})\s*[-–~至到]\s*(\d{1,2}):(\d{2})/g;
  for (const match of normalized.matchAll(clockPattern)) {
    const day = DAY_MAP[match[1]!];
    if (!day) continue;
    const meridiem = match[2];
    const start = toMinutes(Number(match[3]), Number(match[4]), meridiem);
    let end = toMinutes(Number(match[5]), Number(match[6]), meridiem);
    if (end <= start && Number(match[5]) >= 1 && Number(match[5]) < 12) end = (Number(match[5]) + 12) * 60 + Number(match[6]);
    add(day, start, end);
  }

  // 2. 節次式（前綴「實習…」）：支援四7、8 與多日一C、三D、「二、C與四、E」（排除 16:10 這類鐘點）
  const afterPractice = /(?:實習(?:課|時間)?(?:時間)?(?:暫定|為|[:：])?\s*|實習[^。；\n]{0,24}?(?:上課)?時間[:：為]?\s*)((?:(?:星期|週)?[一二三四五六日天][、,\s]*[A-H1-8](?:[、,]?[A-H1-8]){0,3}(?!\s*[:：點]|\d)(?:[、,/\s與和及]+)?){1,3})/g;
  const slotChunk = /(?:星期|週)?([一二三四五六日天])[、,\s]*([A-H1-8](?:[、,]?[A-H1-8]){0,3})(?!\s*[:：點]|\d)/g;
  for (const match of normalized.matchAll(afterPractice)) {
    for (const part of match[1]!.matchAll(slotChunk)) {
      const compact = part[2]!.replace(/[、,]/g, '');
      const parsed = parseMeetings(`${part[1]}${compact}`);
      parsed.forEach((m) => add(m.day, m.start, m.end));
    }
  }

  // 3. 節次式（後綴「為實習課」）：三EF實習課、五4為實習課、二C為實習課
  const beforePractice = /(?:^|[，,；;。\s])([一二三四五六日天])([A-H1-8]{1,4})為?實習課/g;
  for (const match of normalized.matchAll(beforePractice)) {
    const parsed = parseMeetings(`${match[1]}${match[2]}`);
    parsed.forEach((m) => add(m.day, m.start, m.end));
  }

  return { meetings, hasMention };
}

/** 從備註解析會考或週末考試事件（例：115.12.19(六)下午舉行期末會考）。 */
export function extractExtraExamEvents(restrictionText: string): CourseEvent[] {
  const normalized = restrictionText.normalize('NFKC');
  const events: CourseEvent[] = [];
  const pattern = /(?:\d{2,4}[./])?(\d{1,2})[./](\d{1,2})(?:\(([一二三四五六日天])\))?\s*(上午|中午|下午|晚上)?[^。；\n]{0,12}?((?:期中|期末)?會考|統一考試)/g;
  for (const match of normalized.matchAll(pattern)) {
    const month = Number(match[1]);
    const dayOfMonth = Number(match[2]);
    if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) continue;
    const date = `${month}/${dayOfMonth}`;
    const weekday = match[3] ? DAY_MAP[match[3]] : undefined;
    const periodPart = match[4] ?? '';
    const examName = match[5] ?? '會考';
    const label = `${periodPart}${examName}`.trim();
    if (events.some((event) => event.date === date && event.label === label)) continue;
    const range = periodPart === '上午' ? { start: 550, end: 720 } : periodPart === '下午' ? { start: 790, end: 1020 } : {};
    events.push({
      date,
      label,
      ...(weekday !== undefined ? { day: weekday } : {}),
      ...range,
    });
  }
  return events;
}

const REGISTER_WORD = '(?:登記選課|登記|加選|選課|選修)';
// 「不開放加選」「不開放線上選課」「不開放自行選課」；中間夾別的字（外系、會計系學生、跨校、同時、非原專班）就不是在講整門課。
const CLOSED_TO_SELF = new RegExp(`不(?:開放|接受|受理)(?:加簽[、及與和]?)?(?:學生)?(?:線上|電腦|系統|自由|自行)*${REGISTER_WORD}|系統無法選課|請勿自行選課`);
// 「只開放加簽」「僅開放加簽階段辦理加簽」「僅開放教師手動加簽」；「僅開放5位加簽名額」「僅開放第一堂出席同學加簽」不算。
const SIGN_ONLY = /[僅只](?:開放|接受|收|能|限)(?:加簽階段辦理)?(?:(?:授課|任課)?(?:教師|老師))?(?:手動|人工)?加簽|以加簽方式選課|辦理人工加簽/;
// 「由助教統一加簽」不算：法律系的備註是在講搭配的另一門課，這門照常登記。
const BY_OFFICE = /由[^，,。；;]{0,6}(?:辦公室|系辦|本所|系所|助教)[^，,。；;]{0,4}(?:灌檔選課|統一加選|人工加選|登錄選課|輸入選課名單)|採人工選課/;
// 只限某些人的句子（「法律系不開放加選」「外所同學如需加簽……由本所統一加選」）不是整門課。
const GROUP_END = /(?:系|所|院|班|級|組|生|者|同學|學程|外)$/;
const OUTSIDER = /外[系所院校]|他[系所院校]|其他|非本|跨校/;

/**
 * 備註寫明整門課不讓學生自己登記時，回傳給學生看的原因；否則回傳 null。
 * 只認對整門課的敘述：不開放加簽、某系不開放、只在某個階段不開放都不算。
 */
export function selfRegistrationBlock(note: string): string | null {
  const text = note.normalize('NFKC');
  let closed = false;
  let signOnly = false;
  let byOffice = false;
  for (const sentence of text.split(/[。;\n/]+/)) {
    const clauses = sentence.split(/[,()]+/).map((clause) => clause.trim()).filter(Boolean);
    clauses.forEach((clause, index) => {
      const hit = CLOSED_TO_SELF.exec(clause);
      if (hit) {
        // 「法律系同學，不開放加選」：主詞可能寫在前一個逗號。
        const subject = clause.slice(0, hit.index).trim() || (/^[僅限]/.test(clauses[index - 1] ?? '') ? '' : clauses[index - 1] ?? '');
        if (!GROUP_END.test(subject) && !/初選|階段|[一二]階|日起|日前/.test(clause.slice(0, hit.index))) closed = true;
      }
      if (SIGN_ONLY.test(clause)) signOnly = true;
      if (BY_OFFICE.test(clause) && !OUTSIDER.test(sentence)) byOffice = true;
    });
  }
  if (signOnly) return '這門只收加簽';
  if (byOffice) return '這門由系上幫你加，不能自己登記';
  if (!closed) return null;
  if (/[僅只]接受[^。;]*加簽|[以採](?:人工)?加簽|加簽方式/.test(text)) return '這門只收加簽';
  if (/灌檔|分派/.test(text)) return '這門由系上幫你加，不能自己登記';
  if (/報名|徵選制/.test(text) && !/已(?:完成|徵選)/.test(text)) return '這門要先報名，不能自己登記';
  return '這門不開放自己登記';
}

/** 固定規則抽出官方欄位與備註的隱藏成本、實習時段與不計畢業學分警語。 */
export function extractOfficialInsights(course: Course, studentClass?: ClassName | null): OfficialInsights {
  const note = course.restrictionText.normalize('NFKC');
  const chips: CourseChip[] = [];

  // 1. 不計入畢業學分
  let noCreditWarning: string | null = null;
  let noCreditNote: string | null = null;
  const noCreditMatch = note.match(/([^。；;\n]*?(?:不計入畢業學分|不列入畢業學分|不計學分)[^。；;\n]*)/);
  if (noCreditMatch?.[1]) {
    noCreditNote = noCreditMatch[1].trim();
    const dept = studentClass?.department;
    const matchesStudent = Boolean(dept && noCreditNote.includes(dept));
    const withoutGenericDept = noCreditNote.replace(/非本(?:科)?系|非該系|外系|他系|本系/g, '');
    const generalNoCredit = !/[\u4e00-\u9fff]{2,4}系/.test(withoutGenericDept);
    if (matchesStudent || generalNoCredit) {
      noCreditWarning = noCreditNote;
      chips.push({ label: dept && matchesStudent ? `${dept}系不計入畢業學分` : '不計入畢業學分', kind: 'bad' });
    } else {
      chips.push({ label: noCreditNote.length <= 20 ? noCreditNote : '部分系所不計畢業學分', kind: 'note' });
    }
  }

  // 2. 英文授課 / EMI
  if (course.official.emi || /英文|英語/.test(course.official.language) || /英語授課|英文授課|全英/.test(note)) {
    chips.push({ label: '英文授課', kind: 'note' });
  }

  // 3. 遠距 / 收費 / 全學年
  if (course.official.remoteMode || /遠距教學|遠距上課|同步遠距|非同步遠距/.test(note)) {
    chips.push({ label: '遠距', kind: 'note' });
  }
  if (course.official.fee === '收費') {
    chips.push({ label: '收費', kind: 'note' });
  }

  // 4. 實習時段
  const practice = extractPracticeMeetings(note);
  if (practice.meetings.length) {
    practice.meetings.forEach((meeting) => {
      chips.push({ label: meeting.label, kind: 'note' });
    });
  } else if (practice.hasMention) {
    chips.push({ label: '有實習課', kind: 'note' });
  }

  // 5. 週末／統一會考
  const extraEvents = extractExtraExamEvents(note);
  extraEvents.forEach((event) => {
    const daySuffix = event.day ? `(${DAY_CHARS[event.day]})` : '';
    chips.push({ label: `${event.date ?? ''}${daySuffix}${event.label}`.trim(), kind: 'note' });
  });

  // 6. 第一堂必到
  if (/第一堂課?(?:請務必出席|務必出席|必到|未到)|第一次上課(?:請務必出席|務必出席|必到)|第一周務必出席/.test(note)) {
    chips.push({ label: '第一堂必到', kind: 'note' });
  }

  // 7. 不開放加簽 / 加簽條件
  let addSignNote: string | null = null;
  if (/不開放加簽|不接受加簽|不加簽|恕不加簽/.test(note)) {
    addSignNote = '不開放加簽';
    chips.push({ label: '不開放加簽', kind: 'note' });
  } else {
    const signMatch = note.match(/([^。；;\n]{0,24}加簽[^。；;\n]{0,24})/);
    if (signMatch?.[1]) addSignNote = signMatch[1].trim();
  }

  // 8. 整門課不讓學生自己登記
  const blocked = selfRegistrationBlock(note);
  if (blocked) chips.push({ label: blocked.includes('加簽') ? '只收加簽' : '不能自己登記', kind: 'note' });

  // 9. 某系優先
  const priorityMatch = note.match(/([\u4e00-\u9fffA-Za-z0-9、及與和]{2,18}?)學生?優先/);
  if (priorityMatch?.[1] && !/加簽/.test(priorityMatch[1])) {
    const group = priorityMatch[1].replace(/^本課程/, '').trim();
    if (group.length >= 2 && group.length <= 12) {
      chips.push({ label: `${group}優先`, kind: 'note' });
    }
  }

  return {
    extraMeetings: practice.meetings,
    extraEvents,
    chips: rankCourseChips(chips),
    noCreditWarning,
    noCreditNote,
    addSignNote,
  };
}

// ── 課綱評分與負擔固定規則抽取（不呼叫 AI，每項附 ≤40 字原文引文）──

// 有沒有考試的規則，用 140 份人工標記的公開課綱驗過。
// 寧可說不確定，也不把會考的課說成沒考試。

// 看起來像考試、其實不是：先遮掉再找考試的字。
const NOT_EXAM = new RegExp([
  '考試院|考試法|國家考試|高普?考|證照考試|公職考試|入學考試|研究所考試|(?:期中|期末)?(?:隨堂)?考試?[週周]',
  '扣考|參考|思考|考量|考查|考察|考古|考核|備考|報考|考慮|考據|考證',
  '測驗藍圖|測驗與評量|測驗編製|心理測驗|語言測驗',
  '(?:軟體|系統|使用者?|用戶|易用性|可用性|功能|產品|整合|壓力|原型|模型|程式|驗收|市場|概念|介面|效能|網站|遊戲|玩家|A\\/B)測試|測試(?:驅動|案例|資料|集|版|工具|環境|系統)',
  '原型[^，,。；;]{0,8}測試|測試\\s*[與和及、]\\s*(?:修正|改良|改善|迭代|除錯|優化|討論|驗證|上線)|prototyp\\w*\\W{0,12}(?:and\\s+)?test(?:s|ing)?\\b|turing test',
  'exam(?:ine[sd]?|ining|ples?)\\b|examination of|mediation examination|exam design|assessment design',
  '(?:hypothes[ie]s|statistical|significance|usability|user|software|stress|a\\/b|chi-?squared?|\\b[tfz])[\\s-]*test(?:s|ing)?\\b|test[\\s-](?:driven|data|set|statistics?|cases?)\\b',
].join('|'), 'gi');

type ExamKind = 'midterm' | 'final' | 'quiz' | 'exam' | 'test';
const EXAM_PATTERNS: readonly [ExamKind, RegExp][] = [
  ['midterm', /期中(?:考|測驗|測試|筆試|會考|上機|試驗)|mid-?\s?terms?\s*(?:exam(?:ination)?s?|tests?|quiz(?:zes)?)(?![a-z])/gi],
  ['final', /期末(?:考|測驗|測試|筆試|會考|上機|試驗)|finals?\s*(?:exam(?:ination)?s?|tests?|quiz(?:zes)?)(?![a-z])/gi],
  ['quiz', /小考|隨堂(?:考|測)|平[時常](?:考(?![慮量])|測)|週考|抽考|單元(?:考|測)|測驗|小測|聽寫|quiz(?:zes)?|\btests?(?![a-z])/gi],
  ['exam', /筆試|口試|會考|統一考|考試|上機考|段考|申論題|(?<=課堂|線上)測試|\bexam(?:ination)?s?(?![a-z])/gi],
  // 光寫「測試」最不確定：評分表有配分才算考試，別處提到只當不確定。
  ['test', /測試/g],
];
const NEGATED_BEFORE = /(?:無|沒有|沒|不|免|毋須|無須|無需|不需|不用|不會有?|不舉行|不進行|取消|代替|取代|替代|\bno|\bnot|\bwithout|instead of|in lieu of|replac\w+)\s*(?:舉行|進行|安排|設|辦理|實施|要|有|the|any|a|written|in-class|紙筆|書面)?\s*(?:期中|(?:期[中末](?:考試?)?\s*[與和及或、/]\s*){1,2}(?:任何)?|mid-?\s?terms?\s*(?:exams?\s*)?(?:or|and|nor|\/|&|,)\s*)?$/i;
const NEGATED_AFTER = /^(?:試)?\s*(?:改|以|由|用)[^,，]{0,8}(?:報告|專題|作業|心得)[^,，]{0,4}(?:代替|取代|替代)|^\s*(?:取消|免)/;
// 外語系的課綱常整份用那個語言寫：韓、日、俄、法西葡、德、泰、阿拉伯、土耳其、越南、印尼。
const FOREIGN_EXAM = /시험|고사|퀴즈|테스트|試験|テスト|экзамен|зач[её]т|контрольн\S*\s+работ|(?<![а-яё])тест|\bex[aá]m[eé]n(?:es|s)?(?![a-zà-ÿ])|\bprueba|\bparcial|\bépreuve|contr[oô]le\s+(?:continu|écrit|oral|de connaissances)|klausur|prüfung|สอบ|امتحان|اختبار|s[ıi]nav|ki[eểê]m tra|\bthi (?:giữa|cuối)|\bujian\b|\bUTS\b|\bUAS\b/i;
const FOREIGN_NEGATED = /(?:\bpas d['’]\s?|\bsans\s|\bsin\s|\bno hay\s|\bkeine?n?\s|\bohne\s|(?:нет|без)\s)$/i;
const OTHER_SCRIPT = /[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff]/g;
const ACCENTED_LATIN = /[а-яàâçéèêëîïôûùüÿñæœß]/gi;
const FULL_NO_EXAM = /(?:無|沒有|不|免|毋須|無須|無需|不需|不用|不會有?)(?:舉行|進行|安排|設|辦理|實施)?(?:任何)?(?:紙筆|書面|期中(?:與|及|或|、|\/)?(?:考)?(?:與|及|或|、|\/)?期末)?(?:考試|測驗|筆試|考)(?![慮量])|\bno\s+(?:written\s+|in-class\s+)?(?:exams?|tests?|midterms?\s+(?:or|and)\s+finals?)\b(?!\s*(?:make|will be dropped|grades?))/i;
// 寫了期中、期末，但沒說是考試還是報告。
const TERM_ASSESSMENT = /期中|期末|mid-?term|\bfinal\b|assessment|評量/i;
const NOT_EXAM_ITEM = /出席|attend|participat|報告|心得|個案|練習|企[畫劃]|展|反思|reflection|專題|作業|作品|論文|計[畫劃]|發表|成果|簡報|提案|創作|演出|呈現|實作|paper|report|project|essay|present|proposal|portfolio|assignment|performance|exhibition/i;
// 進度那一週只寫 Midterm 或 Final，看不出是考試還是交報告。
const BARE_TERM_WEEK = /^\W*(?:mid-?\s?terms?|finals?)\W*$/i;
const WEIGHTED_LINE = /(\d{1,3})\s*(?:%|分(?![鐘組享析]))/;

const normalizeText = (text: string) => text.normalize('NFKC').replace(/[ \t]+/g, ' ');
const isFullTotal = (total: number) => total >= 95 && total <= 105;

/** 一段文字裡提到的考試（已去掉「不考試」「以報告代替」這類否定）。 */
function examMentions(text: string): { kind: ExamKind; weighted: boolean }[] {
  const found: { kind: ExamKind; weighted: boolean }[] = [];
  for (const line of normalizeText(text).split(/[\n。;；]+/)) {
    const masked = line.replace(NOT_EXAM, (match) => '〇'.repeat(match.length));
    const used: [number, number][] = [];
    for (const [kind, pattern] of EXAM_PATTERNS) {
      for (const match of masked.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (used.some(([from, to]) => start < to && end > from)) continue;
        used.push([start, end]);
        if (NEGATED_BEFORE.test(masked.slice(Math.max(0, start - 16), start)) || NEGATED_AFTER.test(masked.slice(end, end + 10))) continue;
        found.push({ kind, weighted: WEIGHTED_LINE.test(line) });
      }
    }
  }
  return found;
}

// 日文寫法（試験）和中文的「期末試驗」；介紹裡的「臨床試驗」「試驗場」不是考試，所以只看評分表。
const TRIAL_EXAM = /[試试][驗验](?!場|室|所|設計)/;

function mentionsForeignExam(text: string): boolean {
  return normalizeText(text).split('\n').some((line) => {
    const at = line.search(FOREIGN_EXAM);
    return at >= 0 && !FOREIGN_NEGATED.test(line.slice(0, at)) && !/^\S*\s*없/.test(line.slice(at));
  });
}

/** 評分表這一行（或這一項）算不算考試。光寫「測試」要有配分才算。 */
function isExamItem(text: string): boolean {
  return examMentions(text).some(({ kind, weighted }) => kind !== 'test' || weighted) || TRIAL_EXAM.test(text) || mentionsForeignExam(text);
}

/** 有沒有考試：yes＝課綱寫了要考；none＝配分寫滿而且整份都沒提到考試，或明講不考；其餘 unknown。 */
function examVerdict(syllabus: SyllabusEntry): SyllabusInsights['hasExam'] {
  const grading = normalizeText(syllabus.grading);
  const weekly = [...syllabus.weekly.map(({ topic }) => topic), syllabus.weeklyText].join('\n');
  const intro = `${syllabus.description}\n${syllabus.objectives}`;
  if (isExamItem(grading)) return 'yes';

  const lines = grading.split('\n').filter((line) => WEIGHTED_LINE.test(line));
  const weights = lines.map((line) => Number(WEIGHTED_LINE.exec(line)![1]));
  const percents = [...grading.matchAll(/(\d{1,3})\s*%/g)].map((match) => Number(match[1]));
  // 配分後面常接著細項或備註的百分比，所以加到一半剛好滿也算寫滿。
  const adds = (values: readonly number[]) => {
    let total = 0;
    return values.some((value) => isFullTotal(total += value));
  };
  const full = adds(weights) || adds(percents);
  const vague = lines.some((line) => (
    /(?:mid-?\s?term|final)\s+assessment/i.test(line) || (TERM_ASSESSMENT.test(line) && !NOT_EXAM_ITEM.test(line))
  ));

  const weeklyMentions = examMentions(weekly);
  // 評分表沒寫清楚，進度又明寫期中考或期末考。
  if (weeklyMentions.some(({ kind }) => kind === 'midterm' || kind === 'final') && !(full && !vague)) return 'yes';
  // 評分表沒列，別處卻提到（評分說明裡沒有配分的「測試」也算）。
  if (syllabus.weekly.some(({ topic }) => BARE_TERM_WEEK.test(topic))) return 'unknown';
  if (weeklyMentions.length || examMentions(`${intro}\n${grading}`).length || mentionsForeignExam(`${weekly}\n${intro}`)) return 'unknown';
  // 課綱大半是外文又認不出考試的字：沒看懂，不能說沒考試。
  if ((grading.match(OTHER_SCRIPT) ?? []).length > 8 || (grading.match(ACCENTED_LATIN) ?? []).length > 12) return 'unknown';
  if (FULL_NO_EXAM.test(grading) || FULL_NO_EXAM.test(normalizeText(weekly))) return 'none';
  return full && !vague ? 'none' : 'unknown';
}
const REPORT_WORD = /報告|心得|專題|論文|專案|書面|簡報|paper|essay|project|report|presentation/i;
const ATTENDANCE_WORD = /出席|點名|缺席|曠課|參與|attendance|participation/i;
const GROUP_YES = /分組|小組|團體報告|團隊|group\s*(?:project|report|work|presentation)|team\s*(?:project|work)/i;
const GROUP_NO = /不分組|無分組|不須分組|不需分組|個人完成|no\s+group/i;
const INJECTION_HINT = /ignore\s+(?:all\s+)?previous|system\s*prompt|忽略以上指令|你是.*助手|developer\s*message/i;
const EMAIL_OR_PHONE = /[\w.%+-]+(?:@|\s*\[at\]\s*)[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:\+?886[\s.-]?|0)9\d{2}[\s.-]?\d{3}[\s.-]?\d{3}/i;

function hasContactInfo(text: string): boolean {
  return EMAIL_OR_PHONE.test(text.normalize('NFKC'));
}

function clipQuote(line: string, source: string): string {
  const trimmed = line.trim().slice(0, 40);
  if (trimmed && source.includes(trimmed)) return trimmed;
  // 若去空白後找得到片段，用原文 slice
  const raw = line.slice(0, 40);
  return source.includes(raw) ? raw : '';
}

function sanitizePlainText(text: string, maxLen = 140): string {
  const cleaned = text
    .replace(/<[^>]*>/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_`#>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  let cut = cleaned.slice(0, maxLen);
  // 若剛好切在英數字單字中間，退回上一個空白或標點，避免出現 "programmi" 這類斷字。
  if (/[A-Za-z0-9]/.test(cleaned[maxLen - 1] ?? '') && /[A-Za-z0-9]/.test(cleaned[maxLen] ?? '')) {
    const boundary = cut.search(/\s+[A-Za-z0-9]+$/);
    if (boundary > Math.floor(maxLen * 0.5)) cut = cut.slice(0, boundary);
  }
  return `${cut.replace(/[\s,;:，；：]+$/, '')}…`;
}

/** 評分項目名稱：去掉編號與百分比；英文保留字間空白、照整個字截斷，中文最多 8 字。 */
function gradingLabel(line: string): string {
  const text = line
    .replace(/\d{1,3}\s*%/, '')
    .replace(/^\s*(?:\d{1,2}|[a-zA-Z])\s*[.)、．](?!\d)\s*/, '')
    .replace(/[()（）:：]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/[A-Za-z]{2,}/.test(text)) {
    if (text.length <= 24) return text;
    const cut = text.slice(0, 24);
    if (text[24] === ' ') return cut.trim();
    const space = cut.lastIndexOf(' ');
    return (space > 8 ? cut.slice(0, space) : cut).trim();
  }
  return text.replace(/\s+/g, '').slice(0, 8);
}

/** 評分表裡有百分比的每一項；一行寫好幾項（「筆試25% 報告25%」）就拆開，合計那一行不算。 */
function gradingParts(grading: string): string[] {
  return grading
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=\d\s?%\s?[)）]?)[、,，;；。\s]+(?=\S)/))
    .map((part) => part.trim())
    .filter((part) => /\d{1,3}\s*%/.test(part) && !/^(?:合計|總計|總和|總分|total|sum)?[\s:：|=_-]*100\s*%$/i.test(part));
}

/** 固定規則解析課綱評分、考試、報告、分組、點名與一段白話簡介（全數帶原文引文）。 */
export function extractSyllabusInsights(syllabus: SyllabusEntry): SyllabusInsights {
  const { grading } = syllabus;
  const gradingItems: GradingItem[] = [];
  let total = 0;
  let examPct = 0;
  let reportPct = 0;
  let attendPct = 0;

  for (const part of gradingParts(grading)) {
    const pct = Number(/(\d{1,3})\s*%/.exec(part)![1]);
    if (pct > 100) continue;
    total += pct;
    const quote = clipQuote(part, grading);
    if (!quote || hasContactInfo(quote)) continue;
    const weight = `${pct}%`;
    if (isExamItem(part)) {
      examPct += pct;
      gradingItems.push({ label: '考試', weight, quote });
    } else if (REPORT_WORD.test(part)) {
      reportPct += pct;
      gradingItems.push({ label: '報告／作業', weight, quote });
    } else if (ATTENDANCE_WORD.test(part)) {
      attendPct += pct;
      gradingItems.push({ label: '出席／參與', weight, quote });
    } else {
      gradingItems.push({ label: gradingLabel(part) || '平時', weight, quote });
    }
  }

  const gradingTotalOk = isFullTotal(total);
  if (!gradingTotalOk) gradingItems.forEach((item) => { delete item.weight; });
  const hasExam = examVerdict(syllabus);
  const reportHeavy = reportPct >= 50 || (hasExam === 'none' && REPORT_WORD.test(grading));
  const attendanceTracked = ATTENDANCE_WORD.test(grading);
  const groupWork: SyllabusInsights['groupWork'] = GROUP_NO.test(grading)
    ? 'none'
    : GROUP_YES.test(grading) || GROUP_YES.test(syllabus.objectives)
      ? 'yes'
      : 'unknown';

  const chips: CourseChip[] = [];
  if (hasExam === 'none') {
    chips.push({ label: NO_EXAM_LABEL, kind: 'good', ...(gradingItems[0]?.quote ? { quote: gradingItems[0].quote } : {}) });
  } else if (hasExam === 'yes') {
    chips.push({ label: examPct > 0 && gradingTotalOk ? `考試 ${Math.min(100, examPct)}%` : '有考試', kind: 'neutral' });
  }
  if (reportPct > 0 && gradingTotalOk) {
    chips.push({ label: `報告 ${Math.min(100, reportPct)}%`, kind: 'neutral' });
  } else if (reportHeavy) {
    chips.push({ label: '報告為主', kind: 'neutral' });
  }
  if (attendPct > 0 && gradingTotalOk) {
    chips.push({ label: `出席 ${Math.min(100, attendPct)}%`, kind: 'neutral' });
  } else if (attendanceTracked) {
    chips.push({ label: '會點名', kind: 'neutral' });
  }
  if (groupWork === 'yes') chips.push({ label: '分組', kind: 'neutral' });

  // 簡短純文字摘要（取課綱課程簡介第一句；詳情頁可完整閱讀，搜尋列再用 line-clamp-1 折行）
  const rawDesc = syllabus.description || syllabus.objectives || '';
  const firstSentence = rawDesc.split(/[。！？\n]/).map((s) => s.trim()).find((s) => s.length >= 8) ?? rawDesc;
  const cleanSummary = hasContactInfo(firstSentence) ? '' : sanitizePlainText(firstSentence, 180);
  const injectionSuspected = INJECTION_HINT.test(`${syllabus.description}\n${syllabus.grading}\n${syllabus.objectives}`);

  return {
    code: syllabus.code,
    hash: syllabus.hash,
    hasExam,
    reportHeavy,
    groupWork,
    attendanceTracked,
    gradingItems: gradingItems.slice(0, 6),
    gradingTotalOk,
    chips: rankCourseChips(chips),
    summaryText: cleanSummary,
    ...(injectionSuspected ? { injectionSuspected: true } : {}),
  };
}

// ── AI 預先整理驗證與防編造（規格第 7 節、裁判 §3.9）──

export const ALLOWED_COURSE_TAGS = [
  '程式設計', '資料分析', '商業管理', '金融投資', '經濟', '會計', '法律', '國際關係',
  '歷史', '文學', '哲學', '心理', '社會', '傳播', '藝術電影', '建築設計', '健康', '環境永續',
  '外語', '統計數學', '人工智慧', '實務專案', '田野參訪', '跨領域',
] as const;

const QuotedFieldSchema = z.object({
  value: z.string().min(1).max(160),
  quote: z.string().min(1).max(40),
}).strict();

export const AiCourseSummarySchema = z.object({
  code: z.string().regex(/^[0-9A-Z]{9}$/),
  syllabusHash: z.string().min(1).max(128),
  updatedAt: z.string().min(1).max(32),
  summary: QuotedFieldSchema.optional(),
  workload: QuotedFieldSchema.optional(),
  exams: QuotedFieldSchema.optional(),
  groupWork: QuotedFieldSchema.optional(),
  attendance: QuotedFieldSchema.optional(),
  prerequisites: QuotedFieldSchema.optional(),
  suitableFor: QuotedFieldSchema.optional(),
  hiddenCosts: z.array(QuotedFieldSchema).max(6).optional(),
  tags: z.array(z.string().max(20)).max(8),
  hallucinatedField: z.undefined().optional(),
}).strict();

export type AiCourseSummaryInput = z.infer<typeof AiCourseSummarySchema>;

export interface VerifiedAiCourseSummary {
  code: string;
  syllabusHash: string;
  updatedAt: string;
  stale: boolean;
  summary?: { value: string; quote: string };
  workload?: { value: string; quote: string };
  exams?: { value: string; quote: string };
  groupWork?: { value: string; quote: string };
  attendance?: { value: string; quote: string };
  prerequisites?: { value: string; quote: string };
  suitableFor?: { value: string; quote: string };
  hiddenCosts: { value: string; quote: string }[];
  tags: string[];
}

const ALLOWED_TAG_SET = new Set<string>(ALLOWED_COURSE_TAGS);

/**
 * 核對 AI 預先整理輸出是否安全、無編造：
 * - 任一欄位出現信箱或電話直接拒收（丟出錯誤）；
 * - 移除網址、HTML、Markdown，只留純文字；
 * - 每個欄位的引文（≤40 字）必須真的存在於課綱原文，對不上就清空該欄位；
 * - 標籤只保留固定詞表裡的值；
 * - 比對課綱 hash，變動則標記 stale=true。
 */
export function validateAiSummaryAgainstSyllabus(raw: unknown, syllabus: SyllabusEntry): VerifiedAiCourseSummary {
  const parsed = AiCourseSummarySchema.parse(raw);
  const fullSource = [
    syllabus.description,
    syllabus.objectives,
    syllabus.grading,
    syllabus.prerequisite,
    syllabus.weeklyText,
    ...syllabus.weekly.map((w) => w.topic),
  ].join('\n');

  const checkField = (field?: { value: string; quote: string }) => {
    if (!field) return undefined;
    if (hasContactInfo(field.value) || hasContactInfo(field.quote)) {
      throw new Error(`AI 預先整理輸出含疑似聯絡資訊（${parsed.code}），已拒收。`);
    }
    if (!fullSource.includes(field.quote)) return undefined;
    const cleaned = sanitizePlainText(field.value, 140);
    const cleanedQuote = sanitizePlainText(field.quote, 40);
    return cleaned && cleanedQuote ? { value: cleaned, quote: cleanedQuote } : undefined;
  };

  const summary = checkField(parsed.summary);
  const workload = checkField(parsed.workload);
  const exams = checkField(parsed.exams);
  const groupWork = checkField(parsed.groupWork);
  const attendance = checkField(parsed.attendance);
  const prerequisites = checkField(parsed.prerequisites);
  const suitableFor = checkField(parsed.suitableFor);
  const hiddenCosts = (parsed.hiddenCosts ?? []).flatMap((item) => {
    const ok = checkField(item);
    return ok ? [ok] : [];
  });

  return {
    code: parsed.code,
    syllabusHash: parsed.syllabusHash,
    updatedAt: parsed.updatedAt,
    stale: parsed.syllabusHash !== syllabus.hash,
    ...(summary ? { summary } : {}),
    ...(workload ? { workload } : {}),
    ...(exams ? { exams } : {}),
    ...(groupWork ? { groupWork } : {}),
    ...(attendance ? { attendance } : {}),
    ...(prerequisites ? { prerequisites } : {}),
    ...(suitableFor ? { suitableFor } : {}),
    hiddenCosts,
    tags: parsed.tags.filter((tag) => ALLOWED_TAG_SET.has(tag)),
  };
}

/** 合併官方固定規則洞察、課綱固定規則洞察與（選填）AI 預先整理結果。 */
export function mergeCourseInsights(
  official: OfficialInsights,
  syllabus?: SyllabusInsights | null,
  ai?: VerifiedAiCourseSummary | null,
): MergedCourseInsights {
  const officialHasExam = official.extraEvents.some((event) => /考|測驗/.test(event.label));
  const rawSyllabusChips = syllabus?.chips ?? [];
  const filteredSyllabusChips = officialHasExam
    ? rawSyllabusChips.filter((chip) => chip.label !== NO_EXAM_LABEL)
    : rawSyllabusChips;
  const chips: CourseChip[] = [...official.chips, ...filteredSyllabusChips];
  if (ai && !ai.stale) {
    ai.hiddenCosts.forEach((cost) => chips.push({ label: cost.value.slice(0, 18), kind: 'note', quote: cost.quote }));
  }
  const hasFreshAiSummary = Boolean(ai && !ai.stale && ai.summary?.value);
  return {
    extraMeetings: official.extraMeetings,
    extraEvents: official.extraEvents,
    chips: rankCourseChips(chips),
    noCreditWarning: official.noCreditWarning,
    hasExam: officialHasExam ? 'yes' : (syllabus?.hasExam ?? 'unknown'),
    reportHeavy: syllabus?.reportHeavy ?? false,
    groupWork: syllabus?.groupWork ?? 'unknown',
    attendanceTracked: syllabus?.attendanceTracked ?? false,
    gradingItems: syllabus?.gradingItems ?? [],
    gradingTotalOk: syllabus?.gradingTotalOk ?? false,
    summaryText: hasFreshAiSummary ? ai!.summary!.value : (syllabus?.summaryText ?? ''),
    summarySource: hasFreshAiSummary ? 'ai' : syllabus?.summaryText ? 'syllabus' : 'none',
    ...(ai?.updatedAt ? { summaryUpdatedAt: ai.updatedAt } : {}),
    ...(ai?.stale ? { stale: true } : {}),
    tags: ai && !ai.stale ? ai.tags : [],
  };
}

/** 用 NCCU_PERIODS 確認模組引用不遺漏。 */
export const INSIGHT_PERIOD_COUNT = NCCU_PERIODS.length;
