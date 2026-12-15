// 課程洞察（規格第 6、7 節）：
// 1. 固定規則從官方欄位與備註抽出：實習時段（納入衝堂與群組）、週末會考、不計入畢業學分、不加簽、第一堂必到、某系優先、全英、遠距、收費。
// 2. 固定規則從課綱評分抽出：有沒有考試、報告為主、分組、點名、評分項目（每項附 ≤40 字課綱原文引文）。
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
  hasExam: 'none' | 'yes' | 'unknown';
  reportHeavy: boolean;
  groupWork: 'yes' | 'none' | 'unknown';
  attendanceTracked: boolean;
  gradingItems: GradingItem[];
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
  summaryText: string;
  summarySource: 'ai' | 'syllabus' | 'none';
  summaryUpdatedAt?: string;
  stale?: boolean;
  tags: string[];
}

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

  // 2. 節次式（前綴「實習…」）：支援四7、8 與多日一C、三D（排除 16:10 這類鐘點）
  const afterPractice = /(?:實習(?:課|時間)?(?:時間)?(?:暫定|為|[:：])?\s*|實習[^。；\n]{0,24}?(?:上課)?時間[:：為]?\s*)((?:(?:星期|週)?[一二三四五六日天][、,\s]*[A-H1-8](?:[、,]?[A-H1-8]){0,3}(?!\s*[:：點]|\d)(?:[、,/\s]+)?){1,3})/g;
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

  // 8. 某系優先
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

// 避開「扣考」「參考」「思考」「考量」「考查」等非考試用語；納入筆試、口試、申論題、期中／期末評量。
const EXAM_WORD = /(?:期中|期末|隨堂|上機|統一|會)考|筆試|口試|申論題|(?:期中|期末)評量|考試|小考|測驗|midterm|final\s*exam|exam(?:ination)?s?|quiz(?:zes)?|\btests?\b/i;
// 全面無考試（排除 "No exam grades are dropped" / "no exam makeup" 這類其實有考試的規定）。
const FULL_NO_EXAM_PHRASE = /無(?:期中(?:與|及|或|、)?期末)?考試|沒有(?:期中(?:與|及|或|、)?期末)?考試|無考試|沒有考試|不考試|免考試?|無期中(?:與|及|或|、)?期末考|\bno\s+(?:written\s+)?exams?\b(?![\s-]+(?:grades?|scores?|questions?|papers?|make-?ups?|retakes?|reschedul|are\s+dropped|will\s+be\s+dropped|policy|dates?))/i;
// 單場否定（如「無期中考」「無期末考」「no midterm exam」）：不能單獨推論完全沒考試，但須先剝除以免誤觸 EXAM_WORD。
const PARTIAL_NO_EXAM_PHRASE = /(?:無|沒有|不考|免)(?:期中|期末)考|\bno\s+(?:midterm|final)\s+exams?\b/gi;
// 每週進度裡明確寫出考試（排除學校行事曆慣用的「期中考週／期末考週」）。
const WEEKLY_EXAM_WORD = /(?:期中|期末)考(?![週周])|\b(?:midterm(?:\s+exam(?:ination)?)?|final\s+exam(?:ination)?|exam\s*[1-9一二三])\b/i;
const PLACEHOLDER_GRADING = /see\s+(?:the\s+)?attached|attached\s+syllabus|詳見附件|見附件|第一週公布|開學後公布|另行公布|\bTBA\b|\bTBD\b/i;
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

/** 固定規則解析課綱評分、考試、報告、分組、點名與一段白話簡介（全數帶原文引文）。 */
export function extractSyllabusInsights(syllabus: SyllabusEntry): SyllabusInsights {
  const grading = syllabus.grading ?? '';
  const lines = grading.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const gradingItems: GradingItem[] = [];
  let examPct = 0;
  let reportPct = 0;
  let attendPct = 0;
  let sawPercent = false;

  for (const line of lines) {
    const pctMatch = line.match(/(\d{1,3})\s*%/);
    const pct = pctMatch ? Number(pctMatch[1]) : undefined;
    if (pct !== undefined && pct <= 100) sawPercent = true;
    const quote = clipQuote(line, grading);
    if (!quote || hasContactInfo(quote)) continue;
    const lineWithoutPartialNo = line.replace(PARTIAL_NO_EXAM_PHRASE, '');
    if (pct !== undefined && pct <= 100) {
      if (EXAM_WORD.test(lineWithoutPartialNo) && !FULL_NO_EXAM_PHRASE.test(line)) {
        examPct += pct;
        gradingItems.push({ label: '考試', weight: `${pct}%`, quote });
      } else if (REPORT_WORD.test(line)) {
        reportPct += pct;
        gradingItems.push({ label: '報告／作業', weight: `${pct}%`, quote });
      } else if (ATTENDANCE_WORD.test(line)) {
        attendPct += pct;
        gradingItems.push({ label: '出席／參與', weight: `${pct}%`, quote });
      } else {
        gradingItems.push({ label: gradingLabel(line) || '平時', weight: `${pct}%`, quote });
      }
    }
  }

  const weeklyTopics = `${(syllabus.weekly ?? []).map((w) => w.topic).join('\n')}\n${syllabus.weeklyText ?? ''}`;
  const gradingStripped = grading.replace(PARTIAL_NO_EXAM_PHRASE, '');
  const hasFullNoExam = FULL_NO_EXAM_PHRASE.test(grading);
  const hasOtherExam = examPct > 0 || EXAM_WORD.test(gradingStripped.replace(FULL_NO_EXAM_PHRASE, '')) || WEEKLY_EXAM_WORD.test(weeklyTopics);
  const isPlaceholder = PLACEHOLDER_GRADING.test(grading);
  const hasExam: SyllabusInsights['hasExam'] = !grading.trim() || isPlaceholder
    ? (WEEKLY_EXAM_WORD.test(weeklyTopics) ? 'yes' : 'unknown')
    : hasOtherExam
      ? 'yes'
      : hasFullNoExam
        ? 'none'
        : sawPercent && gradingItems.length >= 1
          ? 'none'
          : 'unknown';

  const reportHeavy = reportPct >= 50 || (hasExam === 'none' && REPORT_WORD.test(grading));
  const attendanceTracked = ATTENDANCE_WORD.test(grading);
  const groupWork: SyllabusInsights['groupWork'] = GROUP_NO.test(grading)
    ? 'none'
    : GROUP_YES.test(grading) || GROUP_YES.test(syllabus.objectives)
      ? 'yes'
      : 'unknown';

  const chips: CourseChip[] = [];
  if (hasExam === 'none') {
    chips.push({ label: '沒有考試', kind: 'good', ...(gradingItems[0]?.quote ? { quote: gradingItems[0].quote } : {}) });
  } else if (hasExam === 'yes') {
    chips.push({ label: examPct > 0 ? `考試 ${Math.min(100, examPct)}%` : '有考試', kind: 'neutral' });
  }
  if (reportPct > 0) {
    chips.push({ label: `報告 ${Math.min(100, reportPct)}%`, kind: 'neutral' });
  } else if (reportHeavy) {
    chips.push({ label: '報告為主', kind: 'neutral' });
  }
  if (attendPct > 0) {
    chips.push({ label: `出席 ${Math.min(100, attendPct)}%`, kind: 'neutral' });
  } else if (attendanceTracked) {
    chips.push({ label: '會點名', kind: 'neutral' });
  }
  if (groupWork === 'yes') chips.push({ label: '分組', kind: 'neutral' });
  if (groupWork === 'none') chips.push({ label: '不分組', kind: 'good' });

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
    ? rawSyllabusChips.filter((chip) => chip.label !== '沒有考試')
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
    summaryText: hasFreshAiSummary ? ai!.summary!.value : (syllabus?.summaryText ?? ''),
    summarySource: hasFreshAiSummary ? 'ai' : syllabus?.summaryText ? 'syllabus' : 'none',
    ...(ai?.updatedAt ? { summaryUpdatedAt: ai.updatedAt } : {}),
    ...(ai?.stale ? { stale: true } : {}),
    tags: ai && !ai.stale ? ai.tags : [],
  };
}

/** 用 NCCU_PERIODS 確認模組引用不遺漏。 */
export const INSIGHT_PERIOD_COUNT = NCCU_PERIODS.length;
