// 沒有金鑰時的小山：在本機讀懂一句話，照條件找課、檢查志願表、挑備案，或回答某一門課的事。
// 不連網、不呼叫 AI。讀不懂就直說，不拿別的課充數；推薦的課不和志願表裡任何一門撞時間。
import {
  asksForGraduate,
  autoEnrollInfo,
  buildSlotGroups,
  candidateScheduleSummary,
  courseKey,
  entriesOverlap,
  evaluateEligibility,
  extractOfficialInsights,
  isClassRequiredCourse,
  mergeCourseInsights,
  normalizeSearchText,
  parseClassName,
  parseClassUnits,
  registrationStage,
  rolloverHint,
  searchCourses,
  selfRegistrationBlock,
  simulateWishlist,
  syllabusNotUploaded,
  toScheduleCourse,
  type Change,
  type Course,
  type EnrollmentRules,
  type IdentityProfile,
  type Meeting,
  type ScheduleCourse,
  type ScheduleEntry,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';
import { DAY_LABELS, formatCredits } from '../components/labels.ts';

export interface AskContext {
  courses: readonly Course[];
  catalog: ReadonlyMap<string, ScheduleCourse>;
  /** 志願表裡的每一門課（含不用登記的課與備案）。 */
  entries: readonly ScheduleEntry[];
  /** 候選清單（課程 key）。 */
  candidates?: readonly string[];
  profile: IdentityProfile;
  rules?: EnrollmentRules | undefined;
  termLabel: string;
  insightsMap?: ReadonlyMap<string, SyllabusInsights> | undefined;
  aiInsightsMap?: ReadonlyMap<string, VerifiedAiCourseSummary> | undefined;
  freeDays?: readonly number[];
  noEarly?: boolean;
  /** 用套用時的同一套規則試算；會被擋下的課不推薦。 */
  accepts?: ((changes: Change[]) => boolean) | undefined;
}

export type LocalReply =
  | { kind: 'answer'; text: string }
  /** 讀不懂：附上真的做得到的例子。 */
  | { kind: 'unknown'; text: string; examples: string[] }
  | { kind: 'suggest'; text: string; changes: Change[]; keys: string[]; reasons: Record<string, string>; label: string };

type Part = 'early' | 'morning' | 'noon' | 'afternoon' | 'evening';
interface Slot { day?: number; part?: Part }

interface Ask {
  include: Slot[];
  exclude: Slot[];
  /** 最早可以開始、最晚要下課（分鐘）。 */
  minStart?: number;
  maxEnd?: number;
  noEarly?: boolean;
  earlyOk?: boolean;
  periods: string[];
  excludePeriods: string[];
  generalEducation?: 'any' | string;
  core?: boolean;
  noGeneralEducation?: boolean;
  pe?: boolean;
  noPe?: boolean;
  gender?: '男' | '女' | '男女合班';
  noExam?: boolean;
  reportHeavy?: boolean;
  emi?: boolean;
  noEmi?: boolean;
  remote?: boolean;
  degree?: 'undergrad' | 'graduate';
  requirement?: string;
  credits?: number;
  ownDepartment?: boolean;
  /** 每一組至少中一個。 */
  keywords: string[][];
  excludeWords: string[];
  count: number;
  /** 講給學生聽的條件。 */
  labels: string[];
  /** 聽得懂、但手上的資料判斷不了的條件。 */
  unsupported: string[];
  leftover: string[];
  /** 說明原因的話（「我要打工」「通勤好累」），不影響找課，回覆時說一聲沒算進去。 */
  ignored: string[];
  grade?: string;
}

const EARLY_END = 9 * 60;
const EVENING_START = 18 * 60 + 10;
const NOON_START = 12 * 60 + 10;
const PART_LABEL: Readonly<Record<Part, string>> = { early: '早八', morning: '早上', noon: '中午', afternoon: '下午', evening: '晚上' };
const inPart = (meeting: Meeting, part: Part) => (
  part === 'early' ? meeting.start < EARLY_END : part === 'morning' ? meeting.start < NOON_START
    : part === 'noon' ? meeting.start < 13 * 60 && meeting.end > NOON_START
      : part === 'afternoon' ? meeting.start < 18 * 60 && meeting.end > 13 * 60 + 10
        : meeting.end > EVENING_START
);
/** 只要某個時段：看幾點開始。核心通識多半是 16:10 上到 19:00，學生也叫它下午的課。 */
const startsIn = (meeting: Meeting, part: Part) => (
  part === 'early' ? meeting.start < EARLY_END : part === 'morning' ? meeting.start < NOON_START
    : part === 'noon' ? meeting.start >= NOON_START && meeting.start < 14 * 60
      : part === 'afternoon' ? meeting.start >= 13 * 60 && meeting.start < EVENING_START
        : meeting.start >= EVENING_START
);

const DIGITS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function toNumber(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const [tens, ones] = text.includes('十') ? text.split('十') : ['', text];
  return (text.includes('十') ? (DIGITS[tens!] ?? 1) * 10 : 0) + (DIGITS[ones!] ?? 0);
}
const NUMBER = '(?:\\d{1,2}|[一二兩三四五六七八九十]{1,3})';
/** 八點以前的數字當成下午（「五點前下課」是 17:00）。 */
const clockMinutes = (hour: string, half: string | undefined, evening: boolean) => {
  const value = toNumber(hour);
  return (value < 8 || (evening && value < 12) ? value + 12 : value) * 60 + (half ? 30 : 0);
};
const clockText = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;

const NEGATIVE = '(?:不想要|不要有|不想|不要|不排|不上|不修|不選|不行|不能|不可以|不碰|沒空|沒辦法|別排|別|避開|排除|除了)';
const BUSY = '(?:不想要|不要有|不想|不要|不排|不上|不行|不能|不可以|沒空|沒辦法|沒有課|沒課|空下來|空出來|空著|留白|要空|想空|放空|休息|放假|要打工|打工|要上班|上班|有班|要實習|實習|要家教|有家教|有社團|社團|要練習|練習|有事|要回家|回家|避開|放長?週末|淨空|保留(?:空堂|空檔|空白|不排|給[^|]{0,8})?|去公司|去打工|要去|要回)(?:(?:去|回|來|接|練)[^|]{0,8}|(?<=要去|要回)[^|]{0,8})?';
const BETWEEN = '(?:的課|的|我|想要|想|能|可以|都|整天|整個|完全|固定|通常|都在|在|要|那天|通通|全部|真的|就|也|絕對|一定|時段|那兩個|這兩個)*?';
const WEEK = '(?:週|周|星期|禮拜)';
const DAY = `(?:假日|${WEEK}(?:末|日|天|[一二三四五六]{1,6}(?!(?:門|點|學分|堂|個))))`;
const DAY_LIST = `${DAY}(?:[、和跟或與及]?${DAY}|[、和跟或與及][一二三四五六日](?!(?:門|點|學分|堂|個)))*`;
const PART = '(?:早八|白天|早上|上午|中午|下午|晚上|晚間|夜間)';
const SLOT = `(?:${DAY_LIST}(?:的)?(?:${PART}|整天|全天)?|${PART})`;
const SLOTS = `${SLOT}(?:[、和跟或與及]?${SLOT})*`;

const partOf = (text: string): Part | undefined => (
  /早八/.test(text) ? 'early' : /早上|上午/.test(text) ? 'morning' : /中午/.test(text) ? 'noon' : /下午/.test(text) ? 'afternoon' : /晚|夜/.test(text) ? 'evening' : undefined
);
function readSlots(text: string): Slot[] {
  return [...text.matchAll(new RegExp(SLOT, 'g'))].flatMap(([slot]): Slot[] => {
    if (slot === '白天') return [{ part: 'morning' }, { part: 'noon' }, { part: 'afternoon' }];
    const part = partOf(slot);
    const names = slot.replace(new RegExp(`${PART}|整天|全天|${WEEK}|[、和跟或與及的]`, 'g'), '');
    const days = /末|假日/.test(names) ? [6, 7] : [...names].map((name) => (name === '天' ? 7 : '一二三四五六日'.indexOf(name) + 1)).filter((day) => day > 0);
    return days.length ? days.map((day) => ({ day, ...(part ? { part } : {}) })) : part ? [{ part }] : [];
  });
}
const slotLabel = ({ day, part }: Slot) => `${day ? DAY_LABELS[day] : ''}${part ? PART_LABEL[part] : ''}`;

/** 課綱和課程資料裡查不到的事：說清楚查不到，不假裝挑過。 */
const DEGREE_WORD = '(?:老師|教授|課)?(?:不想要|不要有|不要|不想|不用|不必|不會|沒有|不|免)?(?:給我|會|比較|很|超|最|太|蠻|滿|非常|容易|要|是|被)*';
const DEGREE_TAIL = '(?:一點點|一點|一些|少|多|率|太多|太重|太低|太高|高|低|的那種|那種|的|點|了|掉)*';
const UNSUPPORTED: readonly [RegExp, string][] = ([
  ['甜涼|甜|涼|輕鬆|好過|硬|給分|高分|營養(?:學分)?|當人|當掉|被當|好拿|難不難|難嗎|難|機車|嚴格', '好不好過'],
  ['點名', '點不點名'],
  ['(?:期末|期中)?(?:分組|小組)(?:報告|作業|討論)?', '要不要分組'],
  ['作業', '作業多不多'],
  ['上台(?:報告)?|口頭(?:報告)?', '要不要上台'],
  ['好玩|有趣', '有不有趣'],
  ['小班(?:制|課)?|大班(?:制|課)?', '班級大小'],
  ['零基礎|沒基礎|新手|初學者?', '適不適合初學'],
  ['名額|額滿|容易選上|好選上|選得到|搶', '選不選得上'],
] as const).map(([words, name]): [RegExp, string] => [new RegExp(`${DEGREE_WORD}(?:${words})${DEGREE_TAIL}`, 'g'), name]).concat([
  [/[^|]*(?:不用|不要|不想|不必|沒有?|免)[^|]{0,3}報告[^|]*/g, '要不要交報告'],
  [/[^|]*(?:集中在|塞在|塞進|空堂|排緊|一天最多|連續上|分兩天)[^|]*/g, '整週怎麼排'],
]);

const FILLERS = '也行|OK|ok|湊|求|塞|學|一定|老師|教授|欸|阿|囉|齁|耶|請|麻煩|拜託|可不可以|能不能|能否|幫忙|幫我|幫|給我|我們|我|想要|想|需要|要|推薦|介紹|建議|看看|看|試試看|試試|試|尋找|找到|找|加上|加入|加|補上|補|安排|排得進去|排進去|排在|排進|排|挑|選修|選|修|上|一下|有沒有|有什麼|有哪些|有|哪些|哪|什麼|可以|嗎|呢|吧|啊|喔|耶|啦|的|課程|課表|志願表|課|堂|相關|有關|方面|類型|類|領域|這學期|下學期|本學期|學期|時間|時段|符合|條件|目前|班級|只剩|只有|只要|只|剩下|剩|就好|就行|都行|都好|都|隨便|隨意|任何|任意|還差|還|差|缺|再|也|跟|和|與|或|及|是|在|到|那種|這種|比較|最好|希望|適合|好|了|進|裡|一些|些|幾|門|開始|之後|以後|才|另外|然後|而且|但是|但|可是|不過|因為|所以|謝謝|小山|嗨|哈囉|你|空|放|讓|多|個';
const ONLY_FILLERS = new RegExp(`^(?:${FILLERS})+$`);
const LEADING = new RegExp(`^(?:${FILLERS})`);
const TRAILING = new RegExp(`(?:${FILLERS})$`);

const QUESTION = /(?:這門課|這門|這堂課|這堂)?(?:是)?(?:要做什麼|在做什麼|做什麼|教什麼|學什麼|上什麼|值不值得(?:排進志願表|選|修|上)?|怎麼樣|如何|好不好|好嗎|誰教的?|老師是誰|哪個老師|是哪位老師教|幾點(?:上課)?|什麼時候(?:上課?)?|何時上課|星期幾|禮拜幾|週幾|在哪(?:裡|邊)?(?:上課?)?|哪一?間教室|教室在哪裡?|幾學分|多少學分|考不考試|要不要考試|(?:會|要|有)考試嗎|有沒有(?:期中|期末)?考試?|可不可以(?:選|修)|能不能(?:選|修)|(?:可以|能|能夠)(?:選|修)嗎|會不會(?:撞|衝)堂?|(?:會|有)?(?:撞|衝)(?:到|堂)嗎|撞不撞|衝不衝堂|怎麼(?:評分|算分|打分數)|評分(?:方式)?|課綱(?:有)?寫(?:了)?什麼|內容是什麼|有哪些班|有幾班)/g;

const REASON = /打工|上班|有班|吃飯|睡覺|午睡|回家|回宿舍|回[台高桃新花]|累|通勤|住(?:很)?遠|住[台高桃新花基]|趕|搭車|火車|高鐵|家教|補習|紓壓|會死|聽不懂|練球|練團|健身|打球|送貨|起床/;

const byLength = (first: Course, second: Course) => second.title.length - first.title.length;
const plain = (value: string) => normalizeSearchText(value).replace(/\s+/g, '');

/** 課名、老師、開課系所有沒有出現這個詞。 */
function wordIndex(courses: readonly Course[]) {
  const cache = new Map<string, boolean>();
  return (word: string): boolean => {
    if (word.length < 2) return false;
    let known = cache.get(word);
    if (known === undefined) {
      known = searchCourses(courses, { text: word, matchDetails: true }).length > 0;
      cache.set(word, known);
    }
    return known;
  };
}
const indexes = new WeakMap<readonly Course[], ReturnType<typeof wordIndex>>();
function knownWord(courses: readonly Course[]) {
  let index = indexes.get(courses);
  if (!index) indexes.set(courses, index = wordIndex(courses));
  return index;
}

/** 把一句話拆成條件；拆不出意思的部分留在 leftover。 */
export function parseAsk(text: string, courses: readonly Course[]): Ask {
  const known = knownWord(courses);
  const ask: Ask = { include: [], exclude: [], periods: [], excludePeriods: [], keywords: [], excludeWords: [], count: 1, labels: [], unsupported: [], leftover: [], ignored: [] };
  // 空白、標點和轉折當成斷點；中文字之間的星期清單先接起來再斷。
  let rest = text.normalize('NFKC')
    .replace(new RegExp(`(${DAY})\\s*、\\s*(?=${DAY})`, 'g'), '$1和')
    .replace(/[,。;!?~\n、:「」『』()[\]]+|但是|但|可是|不過|而且|還有/g, '|')
    .replace(/晚課|夜課/g, '晚上')
    // 中文字中間的空白也是斷句（「不要體育 我已經修過了」）。
    .replace(/(?<=[一-龥])\s+(?=[一-龥])/g, '|')
    .replace(/\s+/g, ' ');
  const take = (pattern: string | RegExp, use: (match: RegExpMatchArray) => void, mark = '|') => {
    rest = rest.replace(typeof pattern === 'string' ? new RegExp(pattern, 'g') : pattern, (...match) => {
      use(match as unknown as RegExpMatchArray);
      return mark;
    });
  };
  const label = (value: string) => { if (!ask.labels.includes(value)) ask.labels.push(value); };

  // 早八與鐘點
  take(/早八(?:也)?(?:可以|沒關係|OK|ok)/g, () => { ask.earlyOk = true; });
  take(`(?:早上)?(?:8|八)點(?:的課|的|課)*(?:打死|絕對|都|就)*(?:${NEGATIVE})(?:排|上|有|課)*`, () => { ask.noEarly = true; label('不要早八'); });
  take(/早八(?:我|真的|都|就|也|根本)*(?:爬不起來|起不來)/g, () => { ask.noEarly = true; label('不要早八'); });
  // 「除了禮拜二以外都不要排早上」是兩層條件，照單句讀會反過來。
  take(/除了[^|]*?(?:不要|不想|不行|不排)[^|]*/g, ([part]) => { ask.leftover.push(part!); });
  // 「星期一下午三點後有事」只管那一天，拆不開就老實說看不懂，不套到整週。
  take(`${DAY}(?:${PART})?${NUMBER}點[^|]*`, ([part]) => { ask.leftover.push(part!); });
  // 不影響找課的話：其他時間都可以、學分還不夠、系上的課排好了。
  take(/其[他餘](?:的)?(?:時間|時段)?(?:都|也)*(?:可以|行|好|沒差|OK|ok)|學分(?:還)?不夠|[^|]*(?:排好|修完|修好|修過)了?(?=\||$)/g, () => undefined);
  take(`那(?:兩|幾)?個?時段(?:都)?(?:${BUSY})(?:排|有|上)*(?:課)?`, () => undefined);
  take(`(晚上|晚間)?(${NUMBER})點(半)?(?:以前|之前|前)(?:的課|的|都|課)*(?:${NEGATIVE})(?:排|上|有|課)*`, ([, evening, hour, half]) => {
    ask.minStart = clockMinutes(hour!, half, Boolean(evening)); label(`${clockText(ask.minStart)} 以後開始`);
  });
  take(`(?:${NEGATIVE})(?:超過|晚於)(晚上|晚間|下午)?(${NUMBER})點(半)?|(晚上|晚間|下午)?(${NUMBER})點(半)?(?:以前|之前|前)(?:就)?(?:要)?(?:結束|下課|離開|走)`, (match) => {
    const hour = match[2] ?? match[5]!;
    // 「不要超過九點」講的是晚上九點。
    ask.maxEnd = clockMinutes(hour, match[3] ?? match[6], Boolean(match[1] ?? match[4]) || [8, 9].includes(toNumber(hour))); label(`${clockText(ask.maxEnd)} 前下課`);
  });
  take(`(晚上|晚間|下午|早上|上午)?(${NUMBER})點(半)?(?:以後|之後|過後|後)(?:的課|的|都|再|才)*(${NEGATIVE}|要去|要接|有事)?(?:開始|上課|有空|可以|能到|能來|能|排|上|課)*`, ([, part, hour, half, busy]) => {
    const minutes = clockMinutes(hour!, half, Boolean(part && /晚|下/.test(part)));
    if (busy) { ask.maxEnd = minutes; label(`${clockText(minutes)} 前下課`); } else { ask.minStart = minutes; label(`${clockText(minutes)} 以後開始`); }
  });
  take(/(?:中午|下午)(?:過後|以後|之後)(?:的課|的|都|再|才|開始|上課|有空)*/g, () => { ask.minStart = NOON_START; label('中午以後'); });

  // 星期與時段：先收不要的，再收要的
  const addSlots = (source: string, target: 'include' | 'exclude') => {
    const slots = readSlots(source);
    slots.forEach((slot) => {
      if (target === 'exclude' && slot.part === 'early' && !slot.day) { ask.noEarly = true; label('不要早八'); return; }
      ask[target].push(slot);
      label(target === 'include' ? slotLabel(slot) : `${slotLabel(slot)}沒課`);
    });
  };
  // 「禮拜五不要下午」：只有那一天的那個時段不要。
  take(`(${DAY_LIST})(?:就|都|也|我)*${NEGATIVE}(?:給我|排|上|有|選|修|是|在)*(${PART})(?:的課|的|課)*`, ([, days, part]) => {
    readSlots(days!).forEach(({ day }) => readSlots(part!).forEach((slot) => {
      ask.exclude.push({ ...(day ? { day } : {}), ...slot }); label(`${slotLabel({ ...(day ? { day } : {}), ...slot })}沒課`);
    }));
  });
  // 「不要下午以外的」是只要下午；「除了下午以外」才是不要下午。
  take(`(?:不想要|不要有|不想|不要|不排|不上)(?:給我|排|上|有|選|修|安排|是)*(?:在|到)?(${SLOTS})(?:以外|之外)(?:的課|的|課)*`, ([, slots]) => addSlots(slots!, 'include'));
  take(`保留(?:給自己|一下)?(${SLOTS})(?:的)?(?:時間|時段|空堂)?`, ([, slots]) => addSlots(slots!, 'exclude'));
  take(`${NEGATIVE}(?:給我|排|上|有|選|修|安排|是)*(?:在|到)?(${SLOTS})(?:以外|之外)?(?:的課|的|課)*`, ([, slots]) => addSlots(slots!, 'exclude'));
  take(`(${SLOTS})${BETWEEN}${BUSY}(?:排|上|有|給我)*(?:課)?`, ([, slots]) => addSlots(slots!, 'exclude'));
  take(`(?:^|\\|)([一二三四五六]{1,4})(?:都)?${BUSY}`, ([, days]) => addSlots(`週${days}`, 'exclude'));
  take(`(${NEGATIVE})?(?:排|上)*(?:第([1-8一二三四五六七八]{1,4})|([1-8一二三四五六七八]{2,4}))節(?:的課|的|課|有空|都|可以)*(${NEGATIVE})?`, ([, before, one, several, after]) => {
    const negative = before ?? after;
    const codes = one ?? several;
    const periods = [...codes!].map((code) => String(DIGITS[code] ?? code));
    (negative ? ask.excludePeriods : ask.periods).push(...periods); label(`${negative ? '不排' : ''}第 ${periods.join('')} 節`);
  });
  take(`${WEEK}([一二三四五六日])\\s*([1-8A-H]{1,6})\\s*節?`, ([, day, codes]) => {
    ask.include.push({ day: '一二三四五六日'.indexOf(day!) + 1 }); ask.periods.push(...codes!); label(`${DAY_LABELS['一二三四五六日'.indexOf(day!) + 1]} ${codes} 節`);
  });
  // 留個記號：時段後面緊接著講不懂的事（「晚上要帶家教」），就不能當成想上課的時間。
  take(`(${SLOTS})`, ([, slots]) => addSlots(slots!, 'include'), '|§');

  // 考試、報告、授課語言
  take(/(?<!不)(?:很|超|最|就|真的)*怕考(?:試)?|課綱沒寫到考試|(?:不想要|不想|不要有|不要|不用|不必|不需要|免|沒有|沒|無|不)(?:有)?(?:期中|期末|大)*考(?:試)?(?!卷)/g, () => { ask.noExam = true; label('課綱沒寫到考試'); });
  UNSUPPORTED.forEach(([pattern, name]) => {
    take(pattern, () => { if (!ask.unsupported.includes(name)) ask.unsupported.push(name); });
  });
  take(/(?:純|只|以)?(?:要)?(?:期末)?(?:交|寫)?報告(?:為主|評分|就好)?/g, () => { ask.reportHeavy = true; label('報告為主'); });
  take(`${NEGATIVE}(?:全)?(?:英文|英語|EMI|emi)(?:授課|上課|教學)?`, () => { ask.noEmi = true; label('不是英語授課'); });
  take(/(?:全)?(?:英文|英語)(?:授課|上課|教學)|EMI/gi, () => { ask.emi = true; label('英語授課'); });
  take(/(?:線上|遠距|非同步)(?:上課|授課|課程|課)?/g, () => { ask.remote = true; label('遠距'); });

  // 類別
  take(`${NEGATIVE}(?:排|上|有|修|選)*(?:通識)(?:課)?(?:以外|之外)?(?:都可以|都行|都好)?`, () => { ask.noGeneralEducation = true; label('不含通識'); });
  take(/核心通識/g, () => { ask.core = true; ask.generalEducation ??= 'any'; label('核心通識'); });
  take(/(人文|社會|自然|資訊|跨領域|書院|中文|外文)(?:類|領域|學)?的?通識(?:課)?/g, ([, field]) => { ask.generalEducation = field!; label(`${field}通識`); });
  take(/(?:大一)?國文(?!教|化)(?:通識|課)?/g, () => { ask.generalEducation = '中文'; label('國文'); });
  take(/(?:所有)?通識(?:課程|課)?/g, () => { ask.generalEducation ??= 'any'; if (ask.generalEducation === 'any' && !ask.core) label('通識'); });
  take(`${NEGATIVE}(?:排|上|有|修|選)*體育(?:課)?(?:以外|之外)?`, () => { ask.noPe = true; label('不含體育'); });
  take(/男女合班/g, () => { ask.pe = true; ask.gender = '男女合班'; label('男女合班'); });
  take(/([男女])(?:生|子)?(?:專班|班|體育|的體育)|限([男女])生?/g, (match) => { ask.pe = true; ask.gender = (match[1] ?? match[2]) as '男' | '女'; label(`${ask.gender}生班體育`); });
  take(/體育(?:課)?/g, () => { ask.pe = true; if (!ask.gender) label('體育'); });
  take(/學士班|大學部/g, () => { ask.degree = 'undergrad'; label('學士班'); });
  take(/碩博士班|碩士班的|研究所的/g, () => { ask.degree = 'graduate'; label('碩博士班'); });
  take(/本系|系上|我們系|自己系|我系/g, () => { ask.ownDepartment = true; label('本系'); });
  take(/([一二三四])年級/g, ([, grade]) => { ask.grade = grade!; label(`${grade}年級`); });
  take(/必修(?:課)?|群修(?:課)?/g, ([kind]) => { ask.requirement = kind!.slice(0, 2); label(ask.requirement); });
  take(new RegExp(`(${NUMBER})個?學分(左右|上下|以上|以內)?`, 'g'), ([, value, loose]) => {
    if (loose || toNumber(value!) > 6) { if (!ask.unsupported.includes('湊滿學分')) ask.unsupported.push('湊滿學分'); return; }
    ask.credits = toNumber(value!); label(`${ask.credits} 學分`);
  });
  take(new RegExp(`(${NUMBER}|幾)(?:門|堂)(?:課)?`, 'g'), ([, value]) => { ask.count = value === '幾' ? 3 : Math.min(5, Math.max(1, toNumber(value!))); });
  if (/選修/.test(rest) && !ask.generalEducation && !ask.pe) take(/選修(?=$|\||課|的)/g, () => { ask.requirement = '選修'; label('選修'); });

  // 剩下的字：去掉口語，能對到課名、老師、系所的當關鍵字，對不到的就是看不懂。
  const trim = (raw: string): string => {
    let part = raw.trim();
    while (part && !known(part)) {
      if (ONLY_FILLERS.test(part)) return '';
      const next = part.replace(LEADING, '').trim();
      const shorter = next !== part ? next : part.replace(TRAILING, '').trim();
      if (shorter === part) break;
      part = shorter;
    }
    return ONLY_FILLERS.test(part) ? '' : part;
  };
  const read = (piece: string): void => {
    const afterSlot = piece.startsWith('§');
    const raw = piece.replace('§', '');
    const negated = new RegExp(`^\\s*(?:我)?${NEGATIVE}(?:再|想|修|上|選|碰|排|有|要)*(.+?)(?:以外|之外)?$`).exec(raw);
    if (negated) {
      const word = trim(negated[1]!);
      if (word && known(word)) { ask.excludeWords.push(word); label(`不含${word}`); } else ask.leftover.push(raw.trim());
      return;
    }
    const word = trim(raw);
    if (!word) return;
    if (known(word)) { ask.keywords.push([word]); label(word); return; }
    const pieces = word.split(/的|相關|有關|\s+/).filter(Boolean);
    if (pieces.length > 1) { pieces.forEach(read); return; }
    const options = word.split(/[和跟與或及]/).map(trim).filter(Boolean);
    if (options.length > 1 && options.every(known)) { ask.keywords.push(options); label(options.join('或')); return; }
    if (REASON.test(raw) && !afterSlot && !/\d|點/.test(raw)) ask.ignored.push(raw.trim()); else ask.leftover.push(word);
  };
  rest.split('|').forEach(read);
  if (ask.earlyOk) ask.noEarly = false;
  return ask;
}

const hasConditions = (ask: Ask) => ask.labels.length > 0;

// ── 哪些課不能亂推 ──

/** 國文等課的備註會寫哪些學院修；系級 → 學院。查不到的系回傳 null，寧可不推。 */
const COLLEGES: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:中文|歷史|哲學|文院)/, /文(?=[、,]|學?院)/],
  [/^(?:政治|社會|財政|公行|地政|經濟|民族|社科)/, /社科|社會科學/],
  [/^(?:國貿|金融|會計|統計|企管|資管|財管|風管|商院)/, /商/],
  [/^(?:傳院|傳播|新聞|廣告|廣電)/, /傳播/],
  [/^(?:英文|阿文|斯語|日文|韓文|土文|歐文|東南亞)/, /外語/],
  [/^法/, /法/],
  [/^(?:應數|心理|電物)/, /理(?=[、,]|學?院)/],
  [/^(?:資訊|人智)/, /資訊/],
  [/^教育/, /教育/],
  [/^(?:外交|國務)/, /國務|國際事務/],
  [/^創國/, /創國|創新國際/],
];
function collegeAllows(note: string, className: string | undefined): boolean {
  const department = className ? parseClassName(className)?.department : undefined;
  const college = department ? COLLEGES.find(([name]) => name.test(department)) : undefined;
  return college ? college[1].test(note) : false;
}

const LIMITED = /限(?!制\d|額)|僅供|僅開放|僅接受|僅收|專班|外籍|外國學生|國際生|僑生|擋修|先修|須先|須修|需修|應修|修過|修畢|修習及格|始得|不得選|不得修|不能選|不開放|灌檔|分派|徵選|甄選|學程學生|同學請勿|請勿選|具備|程度/;
/** 備註寫了限定對象、先修或不開放：不主動推薦（學生指名要那門課時照樣回答）。 */
export function limitedNote(course: Course, profile: IdentityProfile): boolean {
  const note = course.restrictionText.normalize('NFKC');
  if (!note.trim()) return false;
  const kept = note.split(/[。;\n/]+/).filter((sentence) => (
    // 講加簽、人數、出席的句子不是限定誰能登記。
    !/加簽|遞補|人數|名額|\d+人|出席|不限/.test(sentence)
  )).map((sentence) => sentence.replace(/限?(?:大學部|學士班)?大?([一二三四])(?:年級)?以上(?:學生|同學)?(?:修習|選修|修讀)?/g, (whole, grade: string) => (
    profile.year !== undefined && profile.year >= DIGITS[grade]! ? '' : whole
  )));
  return kept.some((sentence) => LIMITED.test(sentence));
}

const isPe = (course: Course) => course.code.startsWith('002');
/** 沒指名就不拿來推薦的課：體育、軍訓、語文和書院通識。 */
const needsNaming = (course: Course) => /^(?:體育|全民國防)/.test(course.title) || isPe(course) || /^(?:中文|外文|書院)/.test(course.official.generalEducation);
const peGender = (course: Course) => /^體育\[?\(?(男女合班|男|女)/.exec(course.title.normalize('NFKC'))?.[1];

/** 誰都能自己登記的課：沒有限定對象、不是學校代排、體育不分男女班。給不知道學生身分的示範挑課用。 */
export function openToEveryone(course: Course): boolean {
  const gender = peGender(course);
  return (!course.official.enrollmentType || course.official.enrollmentType === '一般')
    && !selfRegistrationBlock(course.restrictionText) && !limitedNote(course, {})
    && gender !== '男' && gender !== '女'
    && !(course.official.generalEducation === '中文通識' && /學院/.test(course.restrictionText));
}

/** 不該主動推給這位學生的課。 */
function notForStudent(course: Course, ask: Ask, context: AskContext): boolean {
  const { profile } = context;
  const { official } = course;
  if (official.enrollmentType && official.enrollmentType !== '一般') return true;
  if (selfRegistrationBlock(course.restrictionText)) return true;
  const { status } = evaluateEligibility(toScheduleCourse(course).eligibility, profile, { termLabel: context.termLabel });
  if (status !== 'eligible') return true;
  if (official.generalEducation === '中文通識' && /學院/.test(course.restrictionText)) return !collegeAllows(course.restrictionText, profile.className);
  if (limitedNote(course, profile)) return true;
  if (isPe(course)) {
    if (/適應體育/.test(course.title)) return true;
    const gender = peGender(course);
    if (ask.gender ? gender !== ask.gender : gender === '男' || gender === '女') return true;
  }
  return false;
}

// ── 找課 ──

const entryOf = (course: ScheduleCourse): ScheduleEntry => ({ course, item: { key: course.key, locked: false, status: 'planned', attendance: 'sync' } });

function matchesTime(course: Course, ask: Ask, context: AskContext): boolean {
  const { meetings } = course;
  const timed = ask.include.length || ask.exclude.length || ask.periods.length || ask.excludePeriods.length || ask.minStart !== undefined || ask.maxEnd !== undefined;
  if (!meetings.length) return !timed;
  const freeDays = (context.freeDays ?? []).filter((day) => !ask.include.some((slot) => slot.day === day));
  const noEarly = ask.earlyOk ? false : ask.noEarly || context.noEarly;
  if (meetings.some((meeting) => freeDays.includes(meeting.day) || (noEarly && meeting.start < EARLY_END))) return false;
  if (meetings.some((meeting) => ask.exclude.some(({ day, part }) => (day === undefined || day === meeting.day) && (!part || inPart(meeting, part))))) return false;
  if (ask.minStart !== undefined && meetings.some((meeting) => meeting.start < ask.minStart!)) return false;
  if (ask.maxEnd !== undefined && meetings.some((meeting) => meeting.end > ask.maxEnd!)) return false;
  if (ask.excludePeriods.length && !searchCourses([course], { excludePeriods: ask.excludePeriods }).length) return false;
  if (ask.periods.length && !searchCourses([course], { weekdays: ask.include.flatMap(({ day }) => (day ? [day] : [])), periods: ask.periods }).length) return false;
  if (!ask.include.length) return true;
  // 「週三下午」是一組；分開講的星期和時段（「週三、下午」）兩個都要符合。
  const paired = ask.include.filter(({ day, part }) => day && part);
  const days = ask.include.filter(({ day, part }) => day && !part).map(({ day }) => day!);
  const parts = ask.include.filter(({ day, part }) => !day && part).map(({ part }) => part!);
  return meetings.every((meeting) => (
    paired.some(({ day, part }) => day === meeting.day && startsIn(meeting, part!))
    || ((days.length > 0 || parts.length > 0)
      && (!days.length || days.includes(meeting.day))
      && (!parts.length || parts.some((part) => startsIn(meeting, part))))
  ));
}

function matchesKind(course: Course, ask: Ask, context: AskContext): boolean {
  const { official } = course;
  const category = official.generalEducation;
  if (ask.generalEducation === 'any') {
    if (!category || /^(?:中文|外文|書院)/.test(category)) return false;
  } else if (ask.generalEducation && !category.includes(ask.generalEducation)) return false;
  if (ask.core && !official.core) return false;
  if (ask.noGeneralEducation && category) return false;
  if (ask.noPe && isPe(course)) return false;
  if (ask.pe && !isPe(course)) return false;
  if (ask.emi && !official.emi) return false;
  if (ask.noEmi && (official.emi || /英/.test(official.language))) return false;
  if (ask.remote && !official.remoteMode && !course.delivery.asyncAllowed) return false;
  if (ask.requirement && official.requirementKind !== ask.requirement) return false;
  if (asksOwnRequired(ask)) {
    const own = parseClassName(context.profile.className ?? '');
    if (!own) return false;
    if (ask.requirement === '必修' ? !isClassRequiredCourse(toScheduleCourse(course), own) : !searchCourses([course], { department: own.department }).length) return false;
  }
  if (ask.grade && !parseClassUnits(official.targetGroup).some(({ grade }) => grade === ask.grade)) return false;
  if (ask.credits !== undefined && course.credits !== ask.credits) return false;
  const wantsGraduate = asksGraduate(ask);
  if (wantsGraduate ? !/[碩博]士/.test(official.degreeLevel) : (ask.degree === 'undergrad' || context.profile.level !== 'graduate') && official.degreeLevel && !official.degreeLevel.includes('學士')) return false;
  // 研究生沒講要找什麼時，先看碩博士班的課。
  if (context.profile.level === 'graduate' && !ask.degree && !ask.generalEducation && !ask.pe && !ask.keywords.length && !/[碩博]士/.test(official.degreeLevel)) return false;
  const title = plain(course.title);
  if (ask.excludeWords.some((word) => title.includes(plain(word)))) return false;
  if (ask.ownDepartment) {
    const department = parseClassName(context.profile.className ?? '')?.department;
    if (!department || !searchCourses([course], { department }).length) return false;
  }
  if (!ask.keywords.every((options) => options.some((word) => searchCourses([course], { text: word, matchDetails: true }).length > 0))) return false;
  // 沒講要找什麼時，別的系的必修、體育和語文通識不拿來湊數。
  if (!ask.keywords.length && !ask.ownDepartment && !ask.pe && !ask.generalEducation && !ask.core) {
    if (needsNaming(course)) return false;
    if (!ask.requirement && !category && /必修|群修/.test(official.requirementKind)) return false;
  }
  return true;
}

function rank(course: Course, ask: Ask, ownDepartment: string | undefined): number {
  const title = plain(course.title);
  const words = ask.keywords.flat().map(plain);
  const byTitle = !words.length ? 0 : words.includes(title) ? 0 : words.some((word) => title.startsWith(word)) ? 1 : words.some((word) => title.includes(word)) ? 2 : 3;
  const general = course.official.generalEducation ? 0 : 1;
  const priority = /優先/.test(course.restrictionText) ? 1 : 0;
  const required = general && /必修|群修/.test(course.official.requirementKind) ? 1 : 0;
  const elsewhere = ownDepartment && searchCourses([course], { department: ownDepartment }).length ? 0 : 1;
  return byTitle * 16 + required * 8 + priority * 4 + (words.length ? 0 : general * 2) + elsewhere;
}

interface Found {
  picks: Course[];
  /** 符合、而且排得進去的門數。 */
  total: number;
  others: Course[];
  clashing: Course[];
  limited: number;
  /** 因為還沒上傳課綱，考試條件看不出來的門數。 */
  noSyllabus: number;
  /** 課綱資料還沒整理好，考試條件這次沒有用上。 */
  examSkipped: boolean;
}

function findCourses(ask: Ask, context: AskContext, options: { near?: readonly ScheduleEntry[]; stage?: 1 | 2; count?: number } = {}): Found {
  const { courses, catalog, entries, insightsMap, rules } = context;
  const near = options.near ?? [];
  const nearKeys = new Set(near.map(({ course }) => course.key));
  const taken = new Set(entries.map(({ course }) => course.key));
  const takenTitles = new Set(entries.map(({ course }) => plain(course.title)));
  const hasInsights = Boolean(insightsMap?.size);
  const bySyllabus = ask.noExam || ask.reportHeavy;
  const found: Found = { picks: [], total: 0, others: [], clashing: [], limited: 0, noSyllabus: 0, examSkipped: Boolean(bySyllabus && !hasInsights) };
  const open: Course[] = [];
  for (const course of courses) {
    const key = courseKey(course);
    if (taken.has(key) || takenTitles.has(plain(course.title))) continue;
    if (!matchesKind(course, ask, context) || !matchesTime(course, ask, context)) continue;
    const scheduled = catalog.get(key) ?? toScheduleCourse(course);
    if (!scheduled.meetings.length) continue;
    const entry = entryOf(scheduled);
    if (near.length && !near.some((target) => entriesOverlap(target, entry))) continue;
    if (options.stage && rules && registrationStage(scheduled, rules).stage !== options.stage) continue;
    if (notForStudent(course, ask, context)) { found.limited += 1; continue; }
    if (bySyllabus && hasInsights) {
      const insights = insightsMap?.get(course.code);
      if (syllabusNotUploaded(course) || !insights) { found.noSyllabus += 1; continue; }
      if (ask.noExam && insights.hasExam !== 'none') continue;
      if (ask.reportHeavy && !insights.reportHeavy) continue;
    }
    if (entries.some((existing) => !nearKeys.has(existing.course.key) && entriesOverlap(existing, entry))) { found.clashing.push(course); continue; }
    open.push(course);
  }
  const ownDepartment = parseClassName(context.profile.className ?? '')?.department;
  const ranks = new Map(open.map((course) => [course, rank(course, ask, ownDepartment)]));
  open.sort((first, second) => ranks.get(first)! - ranks.get(second)!);
  found.total = new Set(open.map(({ title }) => plain(title))).size;
  const wanted = options.count ?? ask.count;
  const picked: ScheduleEntry[] = [];
  let tried = 0;
  for (const course of open) {
    if (found.picks.length >= wanted || tried > 40) break;
    const entry = entryOf(catalog.get(courseKey(course)) ?? toScheduleCourse(course));
    if (picked.some((other) => entriesOverlap(other, entry) || plain(other.course.title) === plain(course.title))) continue;
    tried += 1;
    const changes: Change[] = [...picked, entry].map(({ course: { key } }) => ({ type: 'addToSchedule', key }));
    if (context.accepts && !context.accepts(changes)) continue;
    picked.push(entry);
    found.picks.push(course);
  }
  const shown = new Set(found.picks.map(({ title }) => plain(title)));
  for (const course of open) {
    if (found.others.length >= 2) break;
    if (shown.has(plain(course.title))) continue;
    shown.add(plain(course.title));
    found.others.push(course);
  }
  return found;
}

const quote = (title: string) => `「${title}」`;
const list = (courses: readonly { title: string }[]) => courses.map(({ title }) => quote(title)).join('、');
const timeOf = (course: Course | ScheduleCourse) => ('key' in course ? course : toScheduleCourse(course)).meetings.length
  ? candidateScheduleSummary('key' in course ? course : toScheduleCourse(course), DAY_LABELS)
  : '沒有固定上課時間';

function examText(course: Course, context: AskContext): string {
  if (syllabusNotUploaded(course)) return '老師還沒上傳課綱，看不到有沒有考試。';
  const insights = context.insightsMap?.get(course.code);
  if (!insights) return '課綱內容還沒整理好，請先看課程卡上的課綱。';
  if (insights.hasExam === 'none') return '課綱沒寫到考試。';
  return insights.hasExam === 'yes' ? '課綱有寫考試。' : '有沒有考試，課綱沒寫清楚。';
}

function reasonOf(course: Course, ask: Ask, context: AskContext): string {
  const parts = [timeOf(course), course.teacher, formatCredits(course.credits), course.official.generalEducation].filter(Boolean);
  if (ask.noExam && !syllabusNotUploaded(course) && context.insightsMap?.get(course.code)?.hasExam === 'none') parts.push('課綱沒寫到考試');
  else if (syllabusNotUploaded(course)) parts.push('還沒上傳課綱');
  return parts.join('・');
}

function suggestion(picks: readonly Course[], text: string, ask: Ask, context: AskContext, extra: Change[] = []): LocalReply {
  const keys = picks.map(courseKey);
  return {
    kind: 'suggest',
    text,
    keys,
    changes: [...extra, ...keys.map((key): Change => ({ type: 'addToSchedule', key }))],
    reasons: Object.fromEntries(picks.map((course) => [courseKey(course), reasonOf(course, ask, context)])),
    label: picks.length === 1 ? `加入${quote(picks[0]!.title)}` : `加入 ${picks.length} 門課`,
  };
}

function sideNotes(ask: Ask, found: Found, context: AskContext): string[] {
  return [
    ...(ask.unsupported.length ? [`${ask.unsupported.join('、')}查不到，這項沒有算進去。`] : []),
    ...(ask.ignored.length ? [`「${ask.ignored.join('、')}」沒有算進去。`] : []),
    ...(found.examSkipped ? ['課綱內容還沒整理好，考試和報告這項沒有算進去。'] : []),
    ...(context.profile.level !== 'graduate' && found.picks.some(({ official }) => official.degreeLevel && !official.degreeLevel.includes('學士')) ? ['這是碩博士班的課，大學部能不能選要先問系上。'] : []),
    ...(found.noSyllabus ? [`另外 ${found.noSyllabus} 門還沒上傳課綱，看不出來，沒列進來。`] : []),
  ];
}

/** 只說「排必修」，沒講哪一科、哪一系：指的是自己班的必修，不能拿別系的來推。 */
const asksOwnRequired = (ask: Ask) => (ask.requirement === '必修' || ask.requirement === '群修')
  && !ask.keywords.length && !ask.generalEducation && !ask.core && !ask.pe && !asksGraduate(ask);

const asksGraduate = (ask: Ask) => ask.degree === 'graduate' || ask.keywords.flat().some(asksForGraduate);

function answerFind(ask: Ask, context: AskContext): LocalReply {
  if (ask.generalEducation && ask.pe) return { kind: 'answer', text: '一次先找一種。先跟我說要通識還是體育，找完再找另一種。' };
  if (ask.ownDepartment && !parseClassName(context.profile.className ?? '')) return { kind: 'answer', text: '我還不知道你是哪個系。先到「我的條件」選系級，再問我一次。' };
  // 選課須知 8-7：學士班一、二年級不得選修研究所開設之科目代號。
  if (asksGraduate(ask) && context.profile.level === 'undergrad' && (context.profile.year ?? 9) <= 2) return { kind: 'answer', text: '大一、大二不能選研究所的課。大三以後可以再問系上。' };
  const own = asksOwnRequired(ask) && context.profile.level !== 'graduate';
  if (own && !parseClassName(context.profile.className ?? '')) return { kind: 'answer', text: '我還不知道你是哪個系。先到「我的條件」選系級，再問我一次。' };
  const found = findCourses(ask, context);
  if (own && !found.picks.length && !found.clashing.length) {
    return { kind: 'answer', text: `${context.profile.className} 這學期能自己登記的${ask.requirement}都在志願表裡了。學校會直接放好的，看課表上面的系級。` };
  }
  const wanted = ask.labels.length ? `照「${ask.labels.join('、')}」找，` : '';
  if (!found.picks.length) {
    const lines = [found.clashing.length
      ? `${wanted}符合的課都和你志願表裡的課撞時間，例如${list(found.clashing.slice(0, 2))}。`
      : found.limited
        ? `${wanted}只剩限定對象、要先修過或不能自己登記的課，我先不推薦。`
        : wanted
          ? `${wanted}找不到符合的課。少一個條件再試試看。`
          : '我挑不出來。說一下想要哪種課，例如「週三下午的通識」。'];
    if (ask.generalEducation === '中文' && !context.profile.className) lines.push('國文分學院開課，先到「我的條件」選系級。');
    return { kind: 'answer', text: [...lines, ...sideNotes(ask, found, context)].join('\n') };
  }
  const first = found.picks.length === 1 ? `先挑${list(found.picks)}` : `先挑這 ${found.picks.length} 門`;
  const lines = [
    `${wanted}有 ${found.total} 門不撞時間。${first}${found.others.length ? `，也可以看${list(found.others)}` : ''}。`,
    ...(found.picks.length < ask.count ? [`你要 ${ask.count} 門，彼此不撞的只湊得到 ${found.picks.length} 門。`] : []),
    ...sideNotes(ask, found, context),
  ];
  return suggestion(found.picks, lines.join('\n'), ask, context);
}

// ── 問某一門課 ──

function clashTitles(course: Course, context: AskContext): string[] {
  const entry = entryOf(context.catalog.get(courseKey(course)) ?? toScheduleCourse(course));
  return context.entries.filter((existing) => existing.course.key !== entry.course.key && entriesOverlap(existing, entry)).map((existing) => existing.course.title);
}

function describeCourse(course: Course, context: AskContext): string {
  const { profile } = context;
  const scheduled = toScheduleCourse(course);
  const parsedClass = profile.className ? parseClassName(profile.className) : null;
  const merged = mergeCourseInsights(extractOfficialInsights(course, parsedClass), context.insightsMap?.get(course.code), context.aiInsightsMap?.get(course.code));
  const { status, reasons } = evaluateEligibility(scheduled.eligibility, profile, { termLabel: context.termLabel });
  const block = selfRegistrationBlock(course.restrictionText);
  const auto = autoEnrollInfo(scheduled, parsedClass, profile);
  const clashes = clashTitles(course, context);
  const added = context.entries.some((entry) => entry.course.key === scheduled.key);
  const note = course.restrictionText.trim().replace(/\s+/g, ' ');
  return [
    `${quote(course.title)}：${[course.teacher || '老師未定', timeOf(course), formatCredits(course.credits)].join('，')}。`,
    ...(merged.summaryText ? [merged.summaryText] : []),
    examText(course, context),
    ...(block ? [`${block}。`] : []),
    ...(status === 'blocked' || status === 'unavailable' || status === 'review' ? [`${reasons.join('、')}。`] : []),
    ...(auto && !auto.conditional ? [`${auto.reason}。`] : rolloverHint(scheduled) ? [`${rolloverHint(scheduled)}。`] : []),
    ...(note ? [`備註：${note.length > 90 ? `${note.slice(0, 90)}…` : note}`] : []),
    ...(clashes.length ? [`和志願表裡的${clashes.slice(0, 3).map(quote).join('、')}撞時間。`] : added ? ['已經在你的志願表裡。'] : context.entries.length && course.meetings.length ? ['和志願表裡的課不撞時間。'] : []),
  ].join('\n');
}

function describeSections(sections: readonly Course[], context: AskContext, closed = false): string {
  const { title } = sections[0]!;
  const lines = sections.slice(0, 5).map((course) => {
    const [clash] = clashTitles(course, context);
    return `・${course.code} ${course.teacher || '老師未定'} ${timeOf(course)}${clash ? `（撞${quote(clash)}）` : ''}`;
  });
  return [
    `${quote(title)}有 ${sections.length} 班${sections.length > 5 ? '，先列 5 班' : ''}：`,
    ...lines,
    ...(closed ? ['這幾班都撞時間，或有限定對象、要先修過、由學校排好。'] : []),
    '想看哪一班，把課號貼給我。',
  ].join('\n');
}

/** 這句話指名的課：課號、「」裡的課名，或整句就是在講一個課名。 */
function namedCourses(text: string, ask: Ask | null, courses: readonly Course[]): Course[] {
  const normalized = text.normalize('NFKC');
  const code = /(?<![0-9A-Z])[0-9A-Z]{9}(?![0-9A-Z])/i.exec(normalized)?.[0].toUpperCase();
  if (code) return courses.filter((course) => course.code === code);
  const quoted = /[「『]([^」』]+)[」』]\s*(?:\(([^)]+)\))?/.exec(normalized);
  if (quoted) {
    const same = courses.filter((course) => plain(course.title) === plain(quoted[1]!));
    const byTeacher = quoted[2] ? same.filter((course) => plain(course.teacher) === plain(quoted[2]!)) : [];
    if (byTeacher.length || same.length) return byTeacher.length ? byTeacher : same;
  }
  if (ask) {
    if (ask.keywords.length !== 1 || ask.keywords[0]!.length !== 1 || ask.generalEducation || ask.pe) return [];
    return courses.filter((course) => plain(course.title) === plain(ask.keywords[0]![0]!));
  }
  const whole = plain(normalized);
  const [longest] = courses.filter((course) => course.title.length >= 2 && whole.includes(plain(course.title))).sort(byLength);
  return longest ? courses.filter((course) => plain(course.title) === plain(longest.title)) : [];
}

function answerNamed(sections: readonly Course[], ask: Ask, context: AskContext): LocalReply {
  const fits = sections.filter((course) => matchesTime(course, ask, { ...context, freeDays: [], noEarly: false }));
  if (!fits.length) return { kind: 'answer', text: `${quote(sections[0]!.title)}沒有符合「${ask.labels.slice(0, -1).join('、') || '這個時間'}」的班。\n${describeSections(sections, context)}` };
  const free = fits.filter((course) => (
    !context.entries.some((entry) => entry.course.key === courseKey(course)) && course.meetings.length > 0
    && !notForStudent(course, ask, context) && !clashTitles(course, context).length
    && (!context.accepts || context.accepts([{ type: 'addToSchedule', key: courseKey(course) }]))
  ));
  const [pick] = free;
  if (!pick) return { kind: 'answer', text: fits.length === 1 ? describeCourse(fits[0]!, context) : describeSections(fits, context, true) };
  const text = `${fits.length > 1 ? `${quote(pick.title)}有 ${fits.length} 班，先挑不撞時間的這班。\n` : ''}${describeCourse(pick, context)}`;
  return suggestion([pick], text, ask, context);
}

// ── 檢查、備案、衝堂 ──

function overlapPairs(entries: readonly ScheduleEntry[]): [ScheduleEntry, ScheduleEntry][] {
  return entries.flatMap((first, index) => entries.slice(index + 1).filter((second) => entriesOverlap(first, second)).map((second): [ScheduleEntry, ScheduleEntry] => [first, second]));
}

/** 志願表檢查：撞時間的課一定講出來，不能說沒有。 */
export function checkWishlist(context: AskContext): string {
  const { entries, profile, rules, termLabel } = context;
  if (!entries.length) return '志願表還是空的，先加幾門課再檢查。';
  const pairs = overlapPairs(entries);
  const sim = rules ? simulateWishlist(entries, profile, rules, { termLabel }) : null;
  const warned = new Set(sim?.warnings.filter(({ kind }) => kind === 'auto-clash').map(({ courseKeys }) => [...courseKeys].sort().join('|')) ?? []);
  const lines = pairs
    .filter(([first, second]) => !warned.has([first.course.key, second.course.key].sort().join('|')))
    .map(([first, second]) => `・${quote(first.course.title)}和${quote(second.course.title)}撞時間，只會上其中一門。`);
  const shown = [...lines.slice(0, 4), ...(lines.length > 4 ? [`・還有 ${lines.length - 4} 組撞時間。`] : []), ...(sim?.warnings.map(({ message }) => `・${message}`) ?? [])];
  if (shown.length) return ['檢查好了，這幾件要看一下：', ...shown].join('\n');
  return `沒有撞時間的課，也沒碰到選課規則。${sim ? `每門都選上的話是 ${formatCredits(sim.credits)}。` : ''}`;
}

function answerBackup(text: string, ask: Ask, context: AskContext, before: string): LocalReply {
  const { entries, profile, rules, termLabel } = context;
  const intro = before ? `${before}\n` : '';
  if (!entries.length) return { kind: 'answer', text: '志願表還是空的。先加一門想上的課，我再幫你挑同時段的備案。' };
  const groups = rules
    ? buildSlotGroups(entries, rules, { profile, termLabel }).slotGroups.map(({ stage, entries: members }) => ({ stage, members }))
    : entries.map((entry) => ({ stage: 2 as const, members: [entry] }));
  const said = plain(text);
  const pointed = groups.find(({ members }) => members.some(({ course }) => (
    said.includes(plain(course.title)) || (course.meetings.length > 0 && said.includes(plain(candidateScheduleSummary(course, DAY_LABELS))))
  ))) ?? (ask.include.length ? groups.find(({ members }) => members.some(({ course }) => course.meetings.some((meeting) => (
    ask.include.some(({ day, part }) => (day === undefined || day === meeting.day) && (!part || inPart(meeting, part)))
  )))) : undefined);
  if (ask.include.length && !pointed) return { kind: 'answer', text: `${intro}那個時段在志願表裡還沒有課，不用備案。要找課的話，跟我說要哪一種。` };
  const alone = groups.filter(({ members }) => members.length === 1 && members[0]!.course.meetings.length > 0);
  const targets = pointed ? [pointed] : [...alone].sort((first, second) => second.stage - first.stage);
  if (!targets.length) return { kind: 'answer', text: `${intro}每個時段都有備案了。` };
  // 時段已經由目標決定，條件只留考試、類別這些。
  const conditions: Ask = { ...ask, include: [], periods: [], keywords: ask.keywords.filter((options) => !options.some((word) => said.includes(plain(word)) && pointed?.members.some(({ course }) => plain(course.title).includes(plain(word))))) };
  let last: Found | null = null;
  for (const target of targets) {
    const [main] = target.members;
    // 沒說要哪一種時，通識的備案先找通識，體育的備案先找體育，找不到再放寬。
    const chosen = conditions.generalEducation || conditions.pe || conditions.keywords.length > 0;
    const alike: Ask | null = chosen ? null
      : main!.course.code?.startsWith('002') ? { ...conditions, pe: true }
        : main!.course.official?.generalEducation ? { ...conditions, generalEducation: 'any' } : null;
    const search = (wanted: Ask) => findCourses(wanted, context, { near: target.members, stage: target.stage, count: 1 });
    let found = search(alike ?? conditions);
    if (alike && !found.picks.length) found = search(conditions);
    last ??= found;
    if (!found.picks.length) continue;
    const lines = [
      `${intro}${quote(main!.course.title)}沒選上時，可以改上${list(found.picks)}。${found.others.length ? `也可以看${list(found.others)}。` : ''}`,
      ...sideNotes(ask, found, context),
    ];
    return suggestion(found.picks, lines.join('\n'), ask, context);
  }
  return { kind: 'answer', text: [`${intro}同時段找不到適合當備案、又不撞到其他課的課。`, ...(last ? sideNotes(ask, last, context) : [])].join('\n') };
}

function answerClash(text: string, context: AskContext): LocalReply {
  const pairs = overlapPairs(context.entries);
  if (!pairs.length) return { kind: 'answer', text: '志願表裡沒有撞時間的課。' };
  const said = plain(text);
  const [first, second] = pairs.find((pair) => pair.every(({ course }) => said.includes(plain(course.title)))) ?? pairs[0]!;
  const ask = parseAsk('', context.courses);
  for (const [moving, staying] of [[second, first], [first, second]] as const) {
    if (moving.item.locked) continue;
    const others = context.entries.filter(({ course }) => course.key !== moving.course.key);
    const option = context.courses.find((course) => (
      courseKey(course) !== moving.course.key && plain(course.title) === plain(moving.course.title)
      && course.code.slice(0, 6) === moving.course.code?.slice(0, 6) && course.meetings.length > 0
      && !notForStudent(course, ask, context) && !clashTitles(course, { ...context, entries: others }).length
    ));
    if (!option) continue;
    const removal: Change = { type: 'removeFromSchedule', key: moving.course.key };
    if (context.accepts && !context.accepts([removal, { type: 'addToSchedule', key: courseKey(option) }])) continue;
    const reply = suggestion([option], `${quote(moving.course.title)}換到${timeOf(option)}這班，就不會和${quote(staying.course.title)}撞時間。`, ask, context, [removal]);
    return reply.kind === 'suggest' ? { ...reply, label: `${quote(moving.course.title)}換班` } : reply;
  }
  return { kind: 'answer', text: `${quote(first.course.title)}和${quote(second.course.title)}撞時間，兩門都沒有別班可以換。只會上其中一門，把比較想上的排前面。` };
}

function answerCandidates(context: AskContext): LocalReply {
  const taken = new Set(context.entries.map(({ course }) => course.key));
  const waiting = (context.candidates ?? []).filter((key) => !taken.has(key));
  if (!waiting.length) return { kind: 'answer', text: '候選清單裡沒有還沒排的課。' };
  const ask = parseAsk('', context.courses);
  const picked: ScheduleEntry[] = [];
  const picks: Course[] = [];
  for (const key of waiting) {
    const course = context.courses.find((item) => courseKey(item) === key);
    if (!course || selfRegistrationBlock(course.restrictionText)) continue;
    const entry = entryOf(context.catalog.get(key) ?? toScheduleCourse(course));
    if ([...context.entries, ...picked].some((other) => entriesOverlap(other, entry))) continue;
    if (context.accepts && !context.accepts([...picked, entry].map(({ course: item }) => ({ type: 'addToSchedule', key: item.key })))) continue;
    picked.push(entry);
    picks.push(course);
  }
  if (!picks.length) return { kind: 'answer', text: `候選清單剩下的 ${waiting.length} 門都和志願表撞時間，或不能自己登記。` };
  const left = waiting.length - picks.length;
  return suggestion(picks, `候選清單裡有 ${picks.length} 門排得進去。${left ? `另外 ${left} 門會撞時間或不能自己登記。` : ''}`, ask, context);
}

// ── 對外 ──

const KEEP = '想換課：舊的設「不保留」，想要的那門設「保留」。沒補上的話，舊的還在。不要的課要自己退，設「不保留」不會幫你退。';
const EXAMPLES = ['找一門週三下午的通識，不要早八', '週五不要課，找一門通識', '找一門週四的體育', '找一門英語授課的課', '找一門通識'];

/** 真的做得到的例句：每一句都先照目前的課程和志願表試過，找得到課才列。 */
export function workingExamples(context: AskContext, limit = 3): string[] {
  const examples: string[] = [];
  const quick: AskContext = { ...context, accepts: undefined };
  for (const text of EXAMPLES) {
    if (examples.length >= (context.entries.length ? limit - 1 : limit)) break;
    if (examples.length && text === '找一門通識') break;
    if (answerFind(parseAsk(text, context.courses), quick).kind === 'suggest') examples.push(text);
  }
  if (context.entries.length) examples.push('幫我檢查志願表');
  return examples;
}

function unknown(context: AskContext, lead: string): LocalReply {
  const examples = workingExamples(context);
  return { kind: 'unknown', examples, text: [examples.length ? `${lead}，換個說法，例如：` : `${lead}。`, ...examples.map((example) => `・${example}`)].join('\n') };
}

/** 「週一到週三」「禮拜二至四」展開成每一天；「週三到五點」講的是鐘點，不動。 */
function expandDayRanges(text: string): string {
  const order = '一二三四五六日';
  const indexOf = (day: string) => order.indexOf(day === '天' ? '日' : day);
  return text.replace(new RegExp(`${WEEK}([${order}天])\\s*(?:到|至|~|-|–|—)\\s*(?:${WEEK})?([${order}天])(?!點|節|門|堂|學分)`, 'g'), (whole, from: string, to: string) => {
    const [start, end] = [indexOf(from), indexOf(to)];
    if (start < 0 || end < 0) return whole;
    const length = (end - start + 7) % 7 + 1;
    return Array.from({ length }, (_, step) => `週${order[(start + step) % 7]}`).join('和');
  });
}

const REMOVE = '(?:退選|退掉|退|刪掉|刪除|刪|拿掉|拿走|移除|移出|移掉|取消)';
const REFUSE = '(?:不要|不想要|不想|不用|別)(?:再)?(?:加入|加|選|修|排|上)|不修|不選';
/** 「不要退經濟學」「別幫我刪掉」「不想要被刪掉」：想留著，不能教他退。 */
const KEEP_COURSE = new RegExp(`(?:不要|不想要?|別|不用|不能|不必|不可以)(?:再|先|幫我|把|讓)*${REMOVE}|(?:不要|不想要?|別)[^,，。;；]*被${REMOVE}`);

/** 句子裡提到的課：引號裡的，或課名最長的那一門（志願表裡的優先）。 */
function mentionedCourse(text: string, context: AskContext): string | null {
  const whole = plain(text);
  const inText = (list: readonly { title: string }[]) => list.map(({ title }) => title).filter((title) => title.length >= 2 && whole.includes(plain(title))).sort((first, second) => second.length - first.length)[0];
  return inText(context.entries.map(({ course }) => course)) ?? inText(context.courses) ?? null;
}

/** 說要拿掉或不要某一門課時，回傳那門課；後面還接著要找別的課，放在 then。 */
function unwantedCourse(text: string, courses: readonly Course[]): { sections: Course[]; then?: string } {
  const titled = (value: string, side: 'start' | 'end') => {
    const words = plain(value);
    const [longest] = courses.filter(({ title }) => title.length >= 2 && (side === 'start' ? words.startsWith(plain(title)) : words.endsWith(plain(title)))).sort(byLength);
    return longest ? courses.filter(({ title }) => plain(title) === plain(longest.title)) : [];
  };
  const quotedTitle = /[「『]([^」』]+)[」』]/.exec(text)?.[1];
  // 引號裡是課名：前面或後面緊接著說不要，而且沒有另外要找課。
  if (quotedTitle) {
    const rest = text.replace(/[「『][^」』]+[」』]/, '§');
    if (!new RegExp(`(?:${REMOVE}|${REFUSE}|不要|不想要)\\s*§|§.*(?:${REMOVE}|不要了|不想[要修上]|不修)`).test(rest)) return { sections: [] };
    const sections = courses.filter(({ title }) => plain(title) === plain(quotedTitle));
    const then = rest.replace(/^.*?§/, '').replace(/^[^,，。;；|]*[,，。;；]?/, '');
    return /找|挑|推薦|想要?(?:修|選|上)/.test(then) ? { sections, then } : { sections };
  }
  if (/[,，。;；\s]/.test(text)) return { sections: [] };
  const before = new RegExp(`(?:${REMOVE}|${REFUSE})(.{2,})$`).exec(text)?.[1];
  const after = new RegExp(`^(?:請|幫我|我想|我要|想|要)*(?:把|將)?(.{2,}?)(?:${REMOVE}|不要了|不修了|不上了|不選了)(?:吧|了)?$`).exec(text)?.[1];
  // 「不要經濟學了」：整句就是一門課名才算，「不要體育課」照找課處理。
  const only = /^我?(?:不要|不想要)(.{2,}?)(?:這門課|這門|這堂課?)?(?:了|吧)*$/.exec(text)?.[1];
  const exact = only ? courses.filter(({ title }) => plain(title) === plain(only)) : [];
  if (exact.length) return { sections: exact };
  return { sections: before ? titled(before, 'start') : after ? titled(after, 'end') : [] };
}

function answerUnwanted(sections: readonly Course[], context: AskContext): LocalReply {
  const planned = context.entries.find(({ course }) => sections.some((section) => courseKey(section) === course.key));
  return { kind: 'answer', text: planned
    ? `要拿掉${quote(planned.course.title)}：在課表點那門課，再按「移出」。學校系統已經選上的話，還要自己去退選。`
    : `${quote(sections[0]!.title)}不在志願表裡，不用動。` };
}

export function answerLocally(rawText: string, context: AskContext): LocalReply {
  const text = expandDayRanges(rawText.normalize('NFKC').trim());
  // 學校系統的「保留／不保留」設定；「保留週五下午」「保留空堂」講的是空出時間，照找課處理。
  if (/不保留|設[^,，。|]{0,6}保留|保留(?:是|跟|和|與|設定|的意思|要?怎|嗎|呢|$)/.test(text)) return { kind: 'answer', text: KEEP };
  if (/截圖/.test(text)) return { kind: 'answer', text: '讀截圖要先接上 Gemini 金鑰。按下面的「設定 AI」。' };
  if (/候選/.test(text)) return answerCandidates(context);

  const quoted = /[「『]/.test(text);
  const questions = [...text.matchAll(QUESTION)];
  const wantsBackup = /備案|備選|備胎/.test(text);
  if (!quoted && /檢查|(?:志願表|登記清單|課表)(?:.*)(?:看看|有沒有問題|對不對|排好順序)|(?:看看|看一下).*(?:志願表|清單|課表)|有沒有(?:撞|衝)堂?$/.test(text)) {
    const checked = checkWishlist(context);
    return wantsBackup ? answerBackup('', parseAsk('', context.courses), context, checked) : { kind: 'answer', text: checked };
  }
  if (wantsBackup) {
    const ask = parseAsk(text.replace(/(?:同一?時段的?|同一?格的?|這格|這個時段)?(?:挑|找|補|排)?(?:一門|一個|幾門)?(?:還沒有|沒有)?(?:的)?(?:備案|備選|備胎)(?:的時段)?/g, '|'), context.courses);
    return answerBackup(text, ask, context, '');
  }
  if (/(?:解決|處理|排開|換掉?).*(?:衝堂|撞堂|撞時間)|(?:衝堂|撞堂|撞時間).*(?:怎麼辦|解決|處理)/.test(text)) return answerClash(text, context);

  if (KEEP_COURSE.test(text)) {
    const title = mentionedCourse(text, context);
    if (title) return { kind: 'answer', text: `好，${quote(title)}不動。` };
  }
  // 「不小心退掉」是出事了，不是想退；教他移出會更糟，照看不懂回。
  const unwanted = questions.length || /不小心|誤(?:退|刪|按)/.test(text) ? { sections: [] } : unwantedCourse(text, context.courses);
  if (unwanted.sections.length) return unwanted.then ? answerLocally(unwanted.then, context) : answerUnwanted(unwanted.sections, context);

  // 指名某一門課：有問句就只回答，不順便推別的。
  if (questions.length || quoted || /(?<![0-9A-Z])[0-9A-Z]{9}(?![0-9A-Z])/i.test(text)) {
    const named = namedCourses(text, null, context.courses);
    if (named.length) {
      if (questions.length || !/加|排|選|修|想上/.test(text.replace(/[「『][^」』]*[」』]/g, ''))) {
        return { kind: 'answer', text: named.length === 1 ? describeCourse(named[0]!, context) : describeSections(named, context) };
      }
      return answerNamed(named, parseAsk('', context.courses), context);
    }
    if (quoted) return unknown(context, `${context.termLabel} 找不到${/[「『][^」』]+[」』]/.exec(text)?.[0] ?? '這門課'}`);
  }

  const ask = parseAsk(text.replace(/(?:和|跟)?(?:我的?)?(?:志願表|課表|必修|其他課)?(?:裡的課)?(?:不要|不會|不)(?:跟|和)?(?:我的?)?(?:志願表|課表|必修|其他課)?(?:衝堂|撞堂|撞時間|撞到|衝到|撞|衝)的?/g, '|'), context.courses);
  if (ask.leftover.length) {
    return unknown(context, hasConditions(ask) ? `「${ask.leftover.join('、')}」我看不懂` : '這句我看不懂');
  }
  if (!hasConditions(ask)) {
    if (ask.unsupported.length) return unknown(context, `${ask.unsupported.join('、')}查不到，我沒辦法幫你挑`);
    // 「幫我挑一門課」：沒有條件也算聽得懂；只有招呼或「好」不算。
    if (!/課|門|堂/.test(text) || !/找|挑|加|補|排|推薦|選|修|有沒有|有什麼/.test(text)) return unknown(context, '這句我看不懂');
    return answerFind(ask, context);
  }
  const named = namedCourses(text, ask, context.courses);
  if (named.length) return answerNamed(named, ask, context);
  return answerFind(ask, context);
}
