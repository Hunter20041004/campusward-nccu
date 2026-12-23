import { offeringLine } from './offering.ts';
import {
  asksForGraduate,
  candidateScheduleSummary,
  departmentChoices,
  extractOfficialInsights,
  mergeCourseInsights,
  NCCU_PERIODS,
  NO_EXAM_LABEL,
  parseClassName,
  parseTargetGroup,
  searchCourses,
  syllabusNotUploaded,
  toScheduleCourse,
  type Course,
  type IdentityProfile,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';
import { ChevronDown, ChevronLeft, ChevronRight, Heart, Info, Minus, Plus, Search, SlidersHorizontal, Sparkles, TriangleAlert, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { CourseChips, courseChips } from './CourseChips.tsx';
import { CourseDetails } from './CourseDetails.tsx';
import { courseTags } from './CourseTags.tsx';
import { usePhone } from '../hooks/usePhone.ts';
import { DAY_LABELS, DAYPARTS, formatCredits } from './labels.ts';

const PAGE_SIZES = [25, 50, 100];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
// 早八：清晨 A、B 與第 1 節（08:10）。
const EARLY_PERIODS = ['A', 'B', '1'];
const ALL_GENERAL_EDUCATION = '*';
const DEGREES = [
  { value: '', label: '全部' },
  { value: 'undergrad', label: '學士班' },
  { value: 'graduate', label: '碩博士班' },
] as const;
type Degree = '' | 'undergrad' | 'graduate';

const gradeLabel = (grade: string) => (/^[一二三四五六七1-7]$/.test(grade) ? `${grade}年級` : grade);
/** 修課限制的第一句（例「經濟系、地政系學生優先」）。 */
const quoteTitles = (titles: readonly string[]) => titles.map((title) => `「${title}」`).join('、');

/**
 * 課表空格帶過來的時段；nonce 每點一次就換，同一格再點也會重新帶入。
 * start／end／codes 是點到的那一格延伸出的整段連續空堂（引擎 freeStretch）；沒給就只看那一節。
 */
export interface SearchSlot {
  day: number;
  period: string;
  nonce: number;
  start?: number;
  end?: number;
  codes?: readonly string[];
  /** 整段空檔都算（手機行程檢視的「找課」）：不要求碰到 period 那一節。 */
  anyPeriod?: boolean;
  /** 點志願表空格時列出該節所有可登記的課（含跨多節、作為備案的課）。 */
  touchOnly?: boolean;
  /** 預設空堂找課範圍：未指定時為 'ge'，志願表點空格可設為 'all'。 */
  defaultScope?: SlotScope;
  /** 不列這些課（課的 key）：例如「沒選上」的那門課和它的別班，找替補時不該又列出來。 */
  exclude?: readonly string[];
}

/** 偏好（條件裡設一次）：每次搜課與空堂找課都自動套用。 */
export interface SearchPreferences {
  freeDays: readonly number[];
  noEarly?: boolean;
}

/** 改偏好：和「條件」裡的同一份設定（App 存在方案的偏好裡）。 */
export type PreferenceChange = { freeDays?: number[]; noEarly?: boolean };

// 手機頂列加迷你週條約 140px：捲到結果時把結果頂端停在它下面。
const PHONE_TOP_BAR = 140;

type SlotScope = 'ge' | 'department' | 'all';
const SLOT_SCOPES: readonly { id: SlotScope; label: string }[] = [
  { id: 'ge', label: '通識' },
  { id: 'department', label: '本系' },
  { id: 'all', label: '全部' },
];

export interface SearchPanelProps {
  courses: readonly Course[];
  query: string;
  onQuery?: (query: string) => void;
  searchRef?: RefObject<HTMLInputElement | null>;
  scheduledKeys: ReadonlySet<string>;
  candidateKeys: ReadonlySet<string>;
  onAdd: (course: Course) => void;
  onRemove: (course: Course) => void;
  onCandidate: (course: Course) => void;
  /** 依全人系統資料：已通過同名或課號前六碼相同的課，回傳已通過的課名。 */
  passedAs?: (course: Course) => string | null;
  /** 這門課加進目前方案會和哪些已排的課衝堂（課名）；由 App 用引擎的衝堂判斷算。 */
  clashesOf?: (course: Course) => readonly string[];
  /** 學制預設值（條件裡填了學制就帶入）。 */
  defaultDegree?: 'undergrad' | 'graduate';
  /** 點課表空格帶入的星期與節次。 */
  slot?: SearchSlot | null;
  /** 偏好的空堂日與不要早八：自動套用，結果上方寫藏了幾門，可以一鍵顯示全部。 */
  preferences?: SearchPreferences;
  /** 有給才在多條件搜尋裡放「不要早八」和空堂日（改的是同一份偏好，條件那邊也會跟著變）。 */
  onPreferences?: (change: PreferenceChange) => void;
  /** 學生系級的系所（例「資訊」）：空堂找課的「本系」。 */
  identityDepartment?: string;
  /** 畢業缺口還缺的通識類別：排在前面。 */
  priorityCategories?: readonly string[];
  /** 預先整理的課綱洞察（不含金鑰）：啟用「課綱沒寫到考試」「報告為主」與彩色分級標籤。 */
  insightsMap?: ReadonlyMap<string, SyllabusInsights>;
  /** 預先整理的 AI 課程摘要（選填）。 */
  aiInsightsMap?: ReadonlyMap<string, VerifiedAiCourseSummary>;
  /** 學生身分：判斷不計畢業學分與資格標籤。 */
  profile?: IdentityProfile;
  /** 開啟完整課程卡面板（評分引文、同課各班比較、外部連結）。 */
  onOpenCourse?: (course: Course) => void;
  /** 空狀態出口「讓小山幫我找」。 */
  onAskAi?: (prompt: string) => void;
}

function Chip({ pressed, onClick, children, label, className = '', compact = false }: { pressed: boolean; onClick: () => void; children: React.ReactNode; label?: string; className?: string; compact?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      onClick={onClick}
      className={`btn btn-sm min-h-11 ${compact ? 'min-w-0 flex-1 px-0 sm:flex-none sm:min-w-11 sm:px-3' : 'min-w-11 px-3'} ${pressed ? 'tab-selected text-mist-ink' : ''} ${className}`}
    >
      {children}
    </button>
  );
}

const toggle = <T,>(values: T[], value: T) => (values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);

export interface CourseGroup {
  primary: Course;
  others: Course[];
}

/** 依課名將多班同名課折疊成一組，保留各組第一次出現的順序；優先挑未避開（不衝堂且未排入課表）的班當代表。 */
export function groupCoursesByTitle(
  courses: readonly Course[],
  options?: { avoid?: (course: Course) => boolean; fold?: boolean },
): CourseGroup[] {
  if (options?.fold === false) {
    return courses.map((course) => ({ primary: course, others: [] }));
  }
  const buckets = new Map<string, Course[]>();
  for (const course of courses) {
    const bucket = buckets.get(course.title);
    if (bucket) bucket.push(course);
    else buckets.set(course.title, [course]);
  }
  const avoid = options?.avoid;
  return [...buckets.values()].map((list) => {
    const primaryIndex = avoid ? Math.max(0, list.findIndex((course) => !avoid(course))) : 0;
    const primary = list[primaryIndex]!;
    const others = list.filter((_, index) => index !== primaryIndex);
    return { primary, others };
  });
}

const CODE_QUERY = /^\d{5,9}$/;
const NO_EXAM_SYNONYM = /(?:課綱)?沒寫到考試|不[用要想]?考試|[無免]考試|沒有?考試/;

export function SearchPanel({ courses, query, onQuery, searchRef, scheduledKeys, candidateKeys, onAdd, onRemove, onCandidate, passedAs, clashesOf, defaultDegree, slot, preferences, onPreferences, identityDepartment, priorityCategories, insightsMap, aiInsightsMap, profile, onOpenCourse, onAskAi }: SearchPanelProps) {
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [dayparts, setDayparts] = useState<string[]>([]);
  const [within, setWithin] = useState<SearchSlot | null>(null);
  const [scope, setScope] = useState<SlotScope>('ge');
  const [generalEducation, setGeneralEducation] = useState('');
  const [department, setDepartment] = useState('');
  const [grade, setGrade] = useState('');
  const [chosenDegree, setChosenDegree] = useState<Degree>(defaultDegree ?? '');
  // 學制是照身分帶入的（還沒自己選過）：打「資管所」這種字時不套用，不然碩士班的課全被擋掉。
  const [degreeTouched, setDegreeTouched] = useState(false);
  const degree: Degree = !degreeTouched && asksForGraduate(query) ? '' : chosenDegree;
  const setDegree = (value: Degree) => { setChosenDegree(value); setDegreeTouched(true); };
  const [emi, setEmi] = useState(false);
  const [noExam, setNoExam] = useState(false);
  const [reportHeavy, setReportHeavy] = useState(false);
  const [coreOnly, setCoreOnly] = useState(false);
  const parsedClass = useMemo(() => (profile?.className ? parseClassName(profile.className) : null), [profile?.className]);
  // 偏好藏起來的課與會衝堂的課：預設收起，學生想看再展開（只在這次搜尋有效，不改偏好）。
  const [ignorePreferences, setIgnorePreferences] = useState(false);
  const [showClashes, setShowClashes] = useState(false);
  const [filtersOpen, setFiltersOpenState] = useState(false);
  // 打開過多條件搜尋之後，收起來時才用一行小標籤列出選了什麼（易用性審查第 9 名）。
  const [filtersUsed, setFiltersUsed] = useState(false);
  const setFiltersOpen = (open: boolean) => {
    setFiltersOpenState(open);
    if (open) setFiltersUsed(true);
  };
  const listRef = useRef<HTMLUListElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const chosenRef = useRef<HTMLDivElement>(null);
  // 手機上是整頁在捲：收起篩選區時把結果留在原本的位置，不會整片往上跳。
  const anchor = useRef<number | null>(null);
  // 手機按「看 N 門結果」：收起篩選區後捲到結果。
  const jumpToResults = useRef(false);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]!);
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const phone = usePhone();
  const actionFocus = useRef<{ key: string; scheduled: boolean } | null>(null);
  const changeSchedule = (course: Course, scheduled: boolean) => {
    actionFocus.current = { key: toScheduleCourse(course).key, scheduled: !scheduled };
    if (scheduled) onRemove(course);
    else { onAdd(course); fold(false); }
  };

  // 條件裡改了學制就跟著換預設。
  useEffect(() => {
    setChosenDegree(defaultDegree ?? '');
    setDegreeTouched(false);
  }, [defaultDegree]);
  // 點課表空格：列出整段空堂裡排得進去的課，預設先看通識（最常用來補空堂）。
  useEffect(() => {
    if (!slot) return;
    // 從空格找課是一次新的搜尋：清掉關鍵字與其他條件，不然常會因為殘留的課號直接變成「沒有符合的課」。
    onQuery?.('');
    const nextScope: SlotScope = slot.defaultScope ?? 'ge';
    setDepartment(nextScope === 'department' ? identityDepartment ?? '' : '');
    setGrade('');
    setGeneralEducation(nextScope === 'ge' ? ALL_GENERAL_EDUCATION : '');
    setScope(nextScope);
    setEmi(false);
    setNoExam(false);
    setReportHeavy(false);
    setCoreOnly(false);
    setWeekdays([]);
    setWithin(slot);
    setDayparts([]);
    setShowClashes(Boolean(slot.touchOnly));
    setPage(0);
    setExpandedGroups(new Set());
  }, [slot]);
  const chooseScope = (next: SlotScope) => {
    setScope(next);
    setGeneralEducation(next === 'ge' ? ALL_GENERAL_EDUCATION : '');
    setDepartment(next === 'department' ? identityDepartment ?? '' : '');
    setGrade('');
    setPage(0);
    setExpandedGroups(new Set());
  };
  const clearWithin = () => {
    setWithin(null);
    setGeneralEducation('');
    setDepartment('');
    setPage(0);
    setExpandedGroups(new Set());
  };
  const stretch = useMemo(() => {
    if (!within) return null;
    const clicked = NCCU_PERIODS.find(({ code }) => code === within.period);
    const codes = within.codes?.length ? within.codes : [within.period];
    const start = within.start ?? clicked?.start ?? 0;
    const end = within.end ?? clicked?.end ?? 0;
    const span = codes.length > 1 ? `${codes[0]}–${codes.at(-1)}` : codes[0];
    // 空堂比點到的那一節長時，標籤寫明課要上到哪一節（不然「A–H 節空堂」看起來像整段都算）。
    const touches = !within.anyPeriod && codes.length > 1 ? within.period : null;
    return { day: within.day, period: within.anyPeriod ? undefined : within.period, start, end, label: `${DAY_LABELS[within.day]} ${span} 節`, touches };
  }, [within]);

  const categories = useMemo(
    () => [...new Set(courses.map(({ official }) => official.generalEducation).filter(Boolean))].sort(),
    [courses],
  );
  // 選單寫全名（查證過的才換，引擎 departmentChoices）；課卡上的「經濟系 必修」維持簡稱。
  const departments = useMemo(() => departmentChoices(courses), [courses]);
  const departmentLabels = useMemo(() => new Map(departments.map(({ department: key, label }) => [key, label])), [departments]);
  const departmentNames = useMemo(() => new Map(departments.map(({ department: key, name }) => [key, name])), [departments]);
  const grades = departments.find(({ department: key }) => key === department)?.grades ?? [];
  const freeDays = preferences?.freeDays ?? [];
  const noEarly = Boolean(preferences?.noEarly);
  const hasPreferences = freeDays.length > 0 || noEarly;
  // 在搜尋裡改偏好：照新的偏好重新藏課（剛才按過「顯示全部」也一樣），回到第一頁。
  const changePreference = (change: PreferenceChange) => {
    onPreferences?.(change);
    setIgnorePreferences(false);
    resetPaging();
  };
  // 多條件搜尋裡改得到的偏好也算已選條件：收起來時看得到、取消得掉（改的是同一份偏好）。
  const preferenceChips = onPreferences ? [
    ...freeDays.map((day) => ({ id: `free-${day}`, label: `${DAY_LABELS[day]}空下來`, remove: () => changePreference({ freeDays: freeDays.filter((value) => value !== day) }) })),
    ...(noEarly ? [{ id: 'no-early', label: '不要早八', remove: () => changePreference({ noEarly: false }) }] : []),
  ] : [];
  const filterCount = weekdays.length + dayparts.length + (stretch ? 1 : 0)
    + [generalEducation, department, degree, emi, noExam, reportHeavy, coreOnly].filter(Boolean).length + preferenceChips.length;
  const departmentLabel = department ? `${departmentNames.get(department) ?? department}${grade ? ` ${gradeLabel(grade)}` : ''}` : '';
  const searchChosen: { id: string; label: string; remove: () => void }[] = [
    ...weekdays.map((day) => ({ id: `day-${day}`, label: DAY_LABELS[day]!, remove: () => setWeekdays(weekdays.filter((value) => value !== day)) })),
    ...DAYPARTS.filter(({ id }) => dayparts.includes(id)).map(({ id, label }) => ({ id: `part-${id}`, label, remove: () => setDayparts(dayparts.filter((value) => value !== id)) })),
    ...(generalEducation ? [{ id: 'ge', label: generalEducation === ALL_GENERAL_EDUCATION ? '所有通識' : generalEducation, remove: () => setGeneralEducation('') }] : []),
    ...(coreOnly ? [{ id: 'core', label: '核心通識', remove: () => setCoreOnly(false) }] : []),
    ...(noExam ? [{ id: 'no-exam', label: NO_EXAM_LABEL, remove: () => setNoExam(false) }] : []),
    ...(reportHeavy ? [{ id: 'report-heavy', label: '報告為主', remove: () => setReportHeavy(false) }] : []),
    ...(degree ? [{ id: 'degree', label: DEGREES.find(({ value }) => value === degree)!.label, remove: () => setDegree('') }] : []),
    ...(department ? [{ id: 'department', label: departmentLabel, remove: () => { setDepartment(''); setGrade(''); } }] : []),
    ...(emi ? [{ id: 'emi', label: '英語授課', remove: () => setEmi(false) }] : []),
  ];
  const chosen = [...searchChosen, ...preferenceChips];
  const canFold = filtersOpen && chosen.length > 0;
  const fold = (keepPlace: boolean) => {
    if (!canFold) return;
    anchor.current = keepPlace ? listRef.current?.getBoundingClientRect().top ?? null : null;
    setFiltersOpen(false);
  };
  useLayoutEffect(() => {
    if (filtersOpen) return;
    if (jumpToResults.current) {
      jumpToResults.current = false;
      // 收起後那一行已選條件也留在畫面上（看得到、改得到），結果緊接在下面。
      const top = (chosenRef.current ?? resultsRef.current)?.getBoundingClientRect().top;
      if (top !== undefined) window.scrollBy?.(0, top - PHONE_TOP_BAR);
      // 按鈕跟著條件區藏起來了：焦點移到結果清單，不掉到 body（鍵盤、報讀從結果接著走）。
      listRef.current?.focus({ preventScroll: true });
      return;
    }
    if (anchor.current === null) return;
    const before = anchor.current;
    anchor.current = null;
    const after = listRef.current?.getBoundingClientRect().top;
    if (after !== undefined && after !== before) window.scrollBy?.(0, after - before);
  }, [filtersOpen]);
  // 手機：結果不是自己捲、是整頁在捲。結果的頂端捲到頂列下面時就收起來（頂列加週條約 140px）。
  useEffect(() => {
    if (!canFold) return;
    const onScroll = () => {
      const list = listRef.current;
      if (!list || list.scrollHeight > list.clientHeight + 1) return;
      if (list.getBoundingClientRect().top < PHONE_TOP_BAR) fold(true);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });
  // 學制只是縮小範圍，單獨開著不列出全校的課。
  const filtering = Boolean(query.trim() || weekdays.length || dayparts.length || stretch || generalEducation || department || emi || noExam || reportHeavy || coreOnly);
  const excluded = useMemo(() => new Set(within?.exclude ?? []), [within]);
  const hasSyllabusInsights = Boolean(insightsMap && insightsMap.size > 0);
  const insightsFor = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof mergeCourseInsights>>();
    return (course: Course) => {
      let cached = cache.get(course.code);
      if (!cached) {
        cached = mergeCourseInsights(extractOfficialInsights(course, parsedClass), insightsMap?.get(course.code), aiInsightsMap?.get(course.code));
        cache.set(course.code, cached);
      }
      return cached;
    };
  }, [aiInsightsMap, insightsMap, parsedClass]);
  const { fits, clashing, allClash, results, hiddenCount, hiddenReasons, clashCount, leftOut } = useMemo(() => {
    if (!filtering) return { fits: [], clashing: [], allClash: false, results: [], hiddenCount: 0, hiddenReasons: [], clashCount: 0, leftOut: '' };
    const trimmed = query.trim();
    const synonymNoExam = NO_EXAM_SYNONYM.test(trimmed);
    const cleanedQuery = synonymNoExam ? trimmed.replace(NO_EXAM_SYNONYM, '').trim() : trimmed;
    const baseOptions = {
      weekdays,
      // 「晚上」是 18:10 以後才開始的課，不算下午上到晚上的；其他時段照節次。
      periods: DAYPARTS.filter(({ id }) => id !== 'evening' && dayparts.includes(id)).flatMap(({ periods }) => periods),
      evening: dayparts.includes('evening'),
      ...(generalEducation === ALL_GENERAL_EDUCATION ? { anyGeneralEducation: true } : generalEducation ? { generalEducation: [generalEducation] } : {}),
      ...(department ? { department, grade } : {}),
      ...(degree ? { degree } : {}),
      ...(emi ? { emi } : {}),
      ...(stretch && !within?.touchOnly ? { within: { day: stretch.day, start: stretch.start, end: stretch.end, ...(stretch.period ? { period: stretch.period } : {}) } } : {}),
    };
    const structural = searchCourses(courses, baseOptions);
    const touchMatched = stretch && within?.touchOnly
      ? structural.filter((course) => {
        const clicked = NCCU_PERIODS.find(({ code }) => code === within.period);
        if (!clicked) return true;
        return course.meetings.some((m) => m.day === within.day && m.start < clicked.end && clicked.start < m.end);
      })
      : structural;
    const textMatched = cleanedQuery
      ? (() => {
        const matches = searchCourses(touchMatched, { text: cleanedQuery, matchDetails: true });
        const direct = new Set(matches.map((c) => c.code));
        const lower = cleanedQuery.toLowerCase();
        // 找研究所時引擎已把碩博士班排前面，照它的順序；其他照課程資料原本的順序。
        const ordered = asksForGraduate(cleanedQuery) ? [...matches, ...touchMatched.filter(({ code }) => !direct.has(code))] : touchMatched;
        return ordered.filter((course) => {
          if (direct.has(course.code)) return true;
          if (!insightsMap) return false;
          const ins = insightsFor(course);
          return ins.summaryText.toLowerCase().includes(lower)
            || ins.chips.some((chip) => chip.label.toLowerCase().includes(lower))
            || ins.tags.some((tag) => tag.toLowerCase().includes(lower));
        });
      })()
      : touchMatched;
    const wantsNoExam = noExam || synonymNoExam;
    const inScope = textMatched.filter((course) => (!coreOnly || course.official.core) && !excluded.has(toScheduleCourse(course).key));
    const found = inScope.filter((course) => (
      (!wantsNoExam || insightsFor(course).hasExam === 'none') && (!reportHeavy || insightsFor(course).reportHeavy)
    ));
    const preferenceSearch = { ...(freeDays.length ? { excludeDays: freeDays } : {}), ...(noEarly ? { excludePeriods: EARLY_PERIODS } : {}) };
    const applyPreferences = (list: Course[]) => (hasPreferences ? searchCourses(list, preferenceSearch) : list);
    // 用課綱內容篩選時，還沒上傳課綱的課無從判斷：說出有幾門沒列，學生才不會以為只有這些。
    const leftOut = wantsNoExam || reportHeavy ? (() => {
      const scope = ignorePreferences ? inScope : applyPreferences(inScope);
      const missing = scope.filter(syllabusNotUploaded).length;
      const unclear = wantsNoExam ? scope.filter((course) => !syllabusNotUploaded(course) && insightsFor(course).hasExam === 'unknown').length : 0;
      const parts = [missing ? `${missing} 門還沒上傳課綱` : '', unclear ? `${unclear} 門沒寫清楚` : ''].filter(Boolean);
      return parts.length ? `還有 ${parts.join('、')}，沒列進來。` : '';
    })() : '';
    const preferred = applyPreferences(found);
    const visible = ignorePreferences ? found : preferred;
    // 畢業缺口的通識類別排前面（同一組內維持原本順序）。
    const priority = new Set(priorityCategories ?? []);
    const ranked = priority.size
      ? [...visible].sort((first, second) => Number(priority.has(second.official.generalEducation)) - Number(priority.has(first.official.generalEducation)))
      : visible;
    const fits = clashesOf ? ranked.filter((course) => !clashesOf(course).length) : ranked;
    const clashing = clashesOf ? ranked.filter((course) => clashesOf(course).length > 0) : [];
    // 全部都會衝堂（例如用課號找一門課）時直接列出來，不收成一個空清單。
    const allClash = fits.length === 0;
    // 「依偏好隱藏」只列真的藏掉課的那幾項（週一的空堂不會因為「週五空下來」少了課）。
    const hiddenBy = (options: Parameters<typeof searchCourses>[1]) => found.length - searchCourses(found, options).length;
    const hiddenReasons = hasPreferences ? [
      freeDays.length && hiddenBy({ excludeDays: freeDays }) ? `週${freeDays.map((day) => DAY_LABELS[day]!.slice(1)).join('、')}空下來` : '',
      noEarly && hiddenBy({ excludePeriods: EARLY_PERIODS }) ? '不要早八' : '',
    ].filter(Boolean) : [];
    return {
      fits,
      clashing,
      allClash,
      results: showClashes || allClash ? [...fits, ...clashing] : fits,
      hiddenReasons,
      hiddenCount: found.length - preferred.length,
      clashCount: allClash ? 0 : clashing.length,
      leftOut,
    };
  }, [clashesOf, coreOnly, courses, dayparts, degree, department, emi, excluded, filtering, freeDays, generalEducation, grade, hasPreferences, ignorePreferences, insightsFor, insightsMap, noEarly, noExam, priorityCategories, query, reportHeavy, showClashes, stretch, weekdays, within]);
  const isCodeQuery = CODE_QUERY.test(query.trim());
  const groups = useMemo(() => {
    // 保留代表班：加課後仍可在原位置看詳情、移出或復原，不把正在操作的班收走。
    const avoid = (course: Course) => Boolean(clashesOf?.(course).length);
    const options = { fold: !phone && !isCodeQuery, avoid };
    const fitGroups = groupCoursesByTitle(fits, options).map((group) => ({ ...group, groupKey: `fit:${group.primary.title}` }));
    const clashGroups = groupCoursesByTitle(clashing, options).map((group) => ({ ...group, groupKey: `clash:${group.primary.title}` }));
    return showClashes || allClash ? [...fitGroups, ...clashGroups] : fitGroups;
  }, [allClash, clashesOf, clashing, fits, isCodeQuery, phone, showClashes]);
  // 加課可能把同班從「衝堂」搬到「可排」，或讓別班變衝堂；把焦點留在同一門課的新動作上。
  useLayoutEffect(() => {
    const pending = actionFocus.current;
    if (!pending || scheduledKeys.has(pending.key) !== pending.scheduled) return;
    const group = groups.find(({ primary, others }) => [primary, ...others].some((course) => toScheduleCourse(course).key === pending.key));
    if (!group) { actionFocus.current = null; return; }
    if (toScheduleCourse(group.primary).key !== pending.key && !expandedGroups.has(group.groupKey)) {
      setExpandedGroups(new Set([...expandedGroups, group.groupKey]));
      return;
    }
    const article = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-course-key]') ?? [])].find((element) => element.dataset.courseKey === pending.key);
    article?.querySelector<HTMLElement>('[data-schedule-action]')?.focus({ preventScroll: true });
    actionFocus.current = null;
  }, [groups, scheduledKeys, expandedGroups]);
  const titleCount = new Set(results.map((course) => course.title)).size;
  const pages = Math.max(1, Math.ceil(groups.length / pageSize));
  const current = Math.min(page, pages - 1);
  const shown = groups.slice(current * pageSize, (current + 1) * pageSize);

  /** 類型欄：「必修」寫出是哪個系的必修；開課班級不明就不寫。 */
  const requirementLabel = (course: Course) => {
    const kind = course.official.requirementKind;
    if (kind !== '必修') return kind;
    const owners = [...new Set(parseTargetGroup(course.official.targetGroup).map(({ department: key }) => departmentLabels.get(key) ?? key))];
    if (!owners.length) return '';
    return `${owners.slice(0, 2).join('・')}${owners.length > 2 ? '等' : ''} 必修`;
  };

  const resetPaging = () => {
    setPage(0);
    setExpandedGroups(new Set());
  };
  const toggleGroup = (groupKey: string) => setExpandedGroups((prev) => {
    const next = new Set(prev);
    if (next.has(groupKey)) next.delete(groupKey);
    else next.add(groupKey);
    return next;
  });

  const renderCourseCard = (course: Course, nested = false, groupControl?: React.ReactNode) => {
    const key = toScheduleCourse(course).key;
    const scheduled = scheduledKeys.has(key);
    const candidate = candidateKeys.has(key);
    const open = expanded === key;
    const detailsId = `details-${key.replace(':', '-')}`;
    const clashes = scheduled ? [] : clashesOf?.(course) ?? [];
    const clashing = clashes.length > 0;
    const requirement = requirementLabel(course);
    // 開課班級只是「誰的必修」那幾個系時不再寫一次（2026-12-13），有年級或限制說明才保留。
    const offering = offeringLine(course, requirement);
    const passed = passedAs?.(course);
    const bar = clashing ? 'border-dashed border-coral-ink/50' : course.official.requirementKind === '必修' ? 'border-primary' : 'border-secondary';

    // 手機：一列一門課、兩行（核可的對照圖）。課名、一行重點（老師・時間・學分＋標籤）、右邊一顆圓的加入鈕；
    // 開課對象、課號、教室、收藏點開才看。不放左邊色條：課表上的藍條是「你的課」，這裡整排藍條會被誤會。
    if (phone) {
      return (
        <article
          data-course-key={key}
          data-row="compact"
          data-clash={clashing ? 'true' : undefined}
          className={`bg-base-100 px-4 py-1 ${nested ? 'rounded-xl border border-base-300' : ''}`}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailsId}
              onClick={() => setExpanded(open ? null : key)}
              className="flex min-h-11 min-w-0 flex-1 flex-col justify-center py-1 text-left"
            >
              <h3 className={`break-words text-base font-bold leading-snug ${clashing ? 'text-base-content/75' : ''}`}>{course.title}</h3>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-snug text-base-content/75">
                {scheduled && <span className="font-bold text-mist-ink">已在課表</span>}
                <span className="tabular">{[course.teacher || '教師未定', candidateScheduleSummary(toScheduleCourse(course), DAY_LABELS), formatCredits(course.credits)].filter(Boolean).join('・')}</span>
                {requirement && <span className="whitespace-nowrap">{requirement}</span>}
                {passed && <span className="chip shadow-none" title={`你已通過「${passed}」`}>已修過</span>}
                {course.restrictionText && <span className="chip shadow-none">有限制</span>}
                {courseTags(course).map((tag) => <span key={tag} className="chip shadow-none">{tag}</span>)}
              </span>
              <span className="sr-only">{open ? '，收起詳細資料' : '，看詳細資料'}</span>
            </button>
            {scheduled ? (
              <button type="button" className="btn btn-circle size-11 min-h-11 shrink-0" data-schedule-action aria-label={`移出課表：${course.title}`} onClick={() => changeSchedule(course, true)}>
                <Minus className="size-5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                // 一般凸起圓鈕（2026-12-13）；衝堂的不換主色，＋號用珊瑚色。
                className={`btn btn-circle size-11 min-h-11 shrink-0 ${clashing ? '' : 'btn-add'}`}
                data-schedule-action aria-label={`加入課表：${course.title}`}
                onClick={() => changeSchedule(course, false)}
              >
                <Plus className={`size-5 ${clashing ? 'text-coral-ink' : ''}`} aria-hidden="true" />
              </button>
            )}
          </div>
          {insightsMap && <CourseChips chips={courseChips(course, insightsFor(course), insightsMap.has(course.code))} max={3} className="pb-1" />}
          {clashing && (
            <p className="flex items-start gap-1 pb-1 text-xs font-bold text-coral-ink">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              與{quoteTitles(clashes)}衝堂
            </p>
          )}
          {open && (
            <div className="pb-2">
              <div className="flex flex-wrap items-center gap-2">
              {!scheduled && (
                // 名稱由看得到的字開頭（WCAG 2.5.3）；收藏了沒有，看愛心有沒有填滿（aria-pressed）。
                <button
                  type="button"
                  className={`btn btn-sm min-h-11 gap-1.5 px-3 ${candidate ? 'tab-selected text-mist-ink' : 'btn-ghost -ml-3'}`}
                  aria-label={`加入候選：${course.title}`}
                  aria-pressed={candidate}
                  onClick={() => onCandidate(course)}
                >
                  <Heart className={`size-5 ${candidate ? 'fill-coral-ink text-coral-ink' : 'text-base-content/60'}`} aria-hidden="true" />
                  加入候選
                </button>
              )}
              {onOpenCourse && (
                <button
                  type="button"
                  className="btn btn-sm min-h-11 px-3 text-xs text-mist-ink"
                  aria-label={`課程卡：${course.title}`}
                  onClick={() => onOpenCourse(course)}
                >
                  完整課程卡
                </button>
              )}
              </div>
              <CourseDetails course={course} id={detailsId} withBasics omit={['教師', '學分']} />
            </div>
          )}
        </article>
      );
    }

    const summary = [
      course.teacher || '教師未定',
      candidateScheduleSummary(toScheduleCourse(course), DAY_LABELS, undefined, { clock: true }),
      formatCredits(course.credits),
      course.classroom,
      course.code,
    ].filter(Boolean).join('・');

    // 桌機：專為右側工作欄設計的 2–3 行緊湊卡片，左側色條區分必修霧藍／其他米杏／衝堂珊瑚虛線。
    return (
      <article
          data-course-key={key}
        data-clash={clashing ? 'true' : undefined}
        className={`my-1.5 border-l-4 py-0.5 pr-1 pl-3 ${bar}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-x-1.5 gap-y-1">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailsId}
              onClick={() => setExpanded(open ? null : key)}
              className="flex min-h-11 min-w-0 flex-1 items-center text-left"
            >
              <h3 title={course.title} className={`line-clamp-2 break-words text-base font-bold leading-snug ${clashing ? 'text-base-content/75' : ''}`}>{course.title}</h3>
              <span className="sr-only">{open ? '，收起詳細資料' : '，看詳細資料'}</span>
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {groupControl}
            {!scheduled && (
              <button
                type="button"
                className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2"
                aria-label={`加入候選：${course.title}`}
                aria-pressed={candidate}
                title={candidate ? '已在候選，再按一次移出' : '收藏到候選'}
                onClick={() => onCandidate(course)}
              >
                <Heart className={`size-5 ${candidate ? 'fill-coral-ink text-coral-ink' : 'text-base-content/60'}`} aria-hidden="true" />
              </button>
            )}
            {scheduled ? (
              <button type="button" className="btn btn-sm min-h-11 gap-1 px-3" data-schedule-action aria-label={`移出課表：${course.title}`} onClick={() => changeSchedule(course, true)}>
                <Minus className="size-4" aria-hidden="true" />
                移出
              </button>
            ) : (
              <button
                type="button"
                // 一般凸起按鈕，滑過或鍵盤聚焦才換主色（2026-12-13）；衝堂的不換主色，＋號用珊瑚色。
                className={`btn btn-sm min-h-11 gap-1 px-3 ${clashing ? '' : 'btn-add'}`}
                data-schedule-action aria-label={`加入課表：${course.title}`}
                title={clashing ? `會與${quoteTitles(clashes)}衝堂` : undefined}
                onClick={() => changeSchedule(course, false)}
              >
                <Plus className={`size-4 ${clashing ? 'text-coral-ink' : ''}`} aria-hidden="true" />
                加入
              </button>
            )}
          </div>
        </div>
        <p data-testid="card-summary" title={summary} className="tabular mt-0.5 truncate text-xs leading-snug text-base-content/75">
          {summary}
        </p>
        <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs leading-snug">
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {requirement && <span className="shrink-0 whitespace-nowrap text-base-content/75">{requirement}</span>}
          {passed && <span className="chip shrink-0 shadow-none" title={`你已通過「${passed}」`}>已修過</span>}
          {courseTags(course).map((tag) => <span key={tag} className="chip shrink-0 shadow-none">{tag}</span>)}
          {clashing ? (
            <p title={`與${quoteTitles(clashes)}衝堂`} className="flex min-w-0 items-center gap-1 font-bold text-coral-ink">
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" /><span className="truncate">與{quoteTitles(clashes)}衝堂</span>
            </p>
          ) : null}
          {offering && <p title={offering} className="line-clamp-1 min-w-0 truncate text-base-content/75">{offering}</p>}
          </div>
          {onOpenCourse && (
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-11 shrink-0 px-2 text-xs text-mist-ink"
              aria-label={`課程卡：${course.title}`}
              onClick={() => onOpenCourse(course)}
            >
              詳情
            </button>
          )}
        </div>
        {insightsMap && (() => {
          const ins = insightsFor(course);
          return (
            <>
              <CourseChips chips={courseChips(course, ins, insightsMap.has(course.code))} max={3} className="mt-1" />
              {ins.summaryText && (
                <p className="mt-0.5 line-clamp-1 text-xs text-base-content/75">{ins.summaryText}</p>
              )}
            </>
          );
        })()}
        {open && <CourseDetails course={course} id={detailsId} withBasics />}
      </article>
    );
  };

  return (
    // 桌機採用專為右側工作欄設計的緊湊卡片，手機則維持核可的兩行精簡列。
    <div className="@container flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-center gap-3 py-0.5 @4xl:py-4">
        {onQuery && (
          <label className="input flex h-12 min-w-0 flex-1 items-center gap-2 px-4 sm:max-w-md">
            <Search className="size-4 shrink-0 text-mist-ink" aria-hidden="true" />
            <span className="sr-only">搜課</span>
            <input
              ref={searchRef}
              type="search"
              className="min-w-0 grow"
              placeholder="課名、教師或課號"
              value={query}
              onChange={(event) => { onQuery(event.target.value); resetPaging(); }}
            />
          </label>
        )}
        {phone ? (
          // 手機：常用條件在下面那一排直接點；完整的多條件搜尋收成一顆圖示鈕，搜尋框才夠寬。
          <button
            type="button"
            aria-label="多條件搜尋"
            aria-expanded={filtersOpen}
            aria-controls="search-filters"
            className={`btn btn-circle relative size-12 min-h-12 shrink-0 ${filtersOpen ? 'tab-selected text-mist-ink' : ''}`}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal className="size-5" aria-hidden="true" />
            {/* 有選條件時亮一個點（不寫數字：圖示鈕上的字要和名稱一致）。 */}
            {filterCount > 0 && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-primary" />}
          </button>
        ) : (
        <button
          type="button"
          aria-expanded={filtersOpen}
          aria-controls="search-filters"
          className={`btn min-h-12 gap-1.5 px-5 ${filtersOpen ? 'tab-selected text-mist-ink' : ''}`}
          onClick={() => setFiltersOpen(!filtersOpen)}
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          多條件搜尋{filterCount > 0 && <span className="chip ml-1">{filterCount}</span>}
        </button>
        )}
      </div>

      {/* 志願表快速篩選：有課綱洞察時顯示「課綱沒寫到考試」「報告為主」；核心與三大通識領域不依賴課綱檔也能用。手機採單排橫滑不擠壓課程列表。 */}
      {(hasSyllabusInsights || categories.some((c) => c === '人文通識' || c === '社會通識' || c === '自然通識')) && !filtersOpen && (hasSyllabusInsights || Boolean(onOpenCourse)) && (
        <div
          role="group"
          aria-label="快捷條件"
          className={phone ? '-mx-3 flex flex-nowrap items-center gap-1.5 overflow-x-auto px-3 py-1 [scrollbar-width:none]' : 'flex flex-wrap items-center gap-1'}
        >
          {hasSyllabusInsights && (
            <>
              <Chip className={`${phone ? 'shrink-0 whitespace-nowrap ' : ''}px-2.5 text-xs`} pressed={noExam} onClick={() => { setNoExam(!noExam); resetPaging(); }}>{NO_EXAM_LABEL}</Chip>
              <Chip className={`${phone ? 'shrink-0 whitespace-nowrap ' : ''}px-2.5 text-xs`} pressed={reportHeavy} onClick={() => { setReportHeavy(!reportHeavy); resetPaging(); }}>報告為主</Chip>
            </>
          )}
          <Chip className={`${phone ? 'shrink-0 whitespace-nowrap ' : ''}px-2.5 text-xs`} pressed={coreOnly} onClick={() => { setCoreOnly(!coreOnly); resetPaging(); }}>核心通識</Chip>
          {(['人文通識', '社會通識', '自然通識'] as const).filter((cat) => categories.includes(cat)).map((cat) => (
            <Chip
              key={cat}
              className={`${phone ? 'shrink-0 whitespace-nowrap ' : ''}px-2.5 text-xs`}
              pressed={generalEducation === cat}
              onClick={() => { setGeneralEducation(generalEducation === cat ? '' : cat); resetPaging(); }}
            >
              {cat.slice(0, 2)}
            </Chip>
          ))}
        </div>
      )}
      {(coreOnly || Boolean(generalEducation)) && (
        <p className="text-xs text-base-content/75">
          核心通識提醒：人文、社會、自然三領域至少修兩門不同領域。
        </p>
      )}

      {/* 偏好只列在已選條件裡，不讓這排讓開：手機只有這裡有「不衝堂」（審查 2026-12-13）。 */}
      {phone && !filtersOpen && !(filtersUsed && searchChosen.length > 0) && (
        // 手機常用條件（核可的對照圖）：不用打字、不用點進多條件搜尋，點一下就篩。左右可以滑。
        <div role="group" aria-label="常用條件" className="-mx-3 -mt-2 flex gap-1.5 overflow-x-auto px-3 py-1 [scrollbar-width:none]">
          {clashesOf && <Chip className="shrink-0 whitespace-nowrap" pressed={!showClashes} onClick={() => { setShowClashes(!showClashes); resetPaging(); }}>不衝堂</Chip>}
          <Chip className="shrink-0 whitespace-nowrap" pressed={Boolean(generalEducation)} onClick={() => { setGeneralEducation(generalEducation ? '' : ALL_GENERAL_EDUCATION); resetPaging(); }}>通識</Chip>
          {WEEKDAYS.slice(0, 5).map((day) => (
            <Chip key={day} className="shrink-0 whitespace-nowrap" pressed={weekdays.includes(day)} onClick={() => { setWeekdays(toggle(weekdays, day)); resetPaging(); }}>{DAY_LABELS[day]}</Chip>
          ))}
          {DAYPARTS.filter(({ id }) => id !== 'noon').map(({ id, label }) => (
            <Chip key={id} className="shrink-0 whitespace-nowrap" pressed={dayparts.includes(id)} onClick={() => { setDayparts(toggle(dayparts, id)); resetPaging(); }}>{label}</Chip>
          ))}
        </div>
      )}

      <fieldset id="search-filters" hidden={!filtersOpen} className="well min-w-0 max-w-full space-y-1.5 rounded-2xl p-2 sm:p-2.5">
        <legend className="sr-only">篩選</legend>
        {/* 兩排星期意思相反，各自寫清楚（審查 2026-12-13）：這排只找那天的課；下面偏好那排是「這天不排課」。七顆不拆行且手機等寬自適應，不會爆出卡片。 */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1" role="group" aria-label="星期">
          <span className="text-sm font-bold">只找這天</span>
          <div className="flex w-full flex-nowrap gap-1 sm:w-auto sm:gap-1.5">
            {WEEKDAYS.map((day) => (
              <Chip key={day} compact label={DAY_LABELS[day]} pressed={weekdays.includes(day)} onClick={() => { setWeekdays(toggle(weekdays, day)); resetPaging(); }}>
                {DAY_LABELS[day]!.slice(1)}
              </Chip>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="時段">
            {DAYPARTS.map(({ id, label }) => (
              <Chip key={id} pressed={dayparts.includes(id)} onClick={() => { setDayparts(toggle(dayparts, id)); resetPaging(); }}>{label}</Chip>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="其他條件">
            <Chip pressed={emi} onClick={() => { setEmi(!emi); resetPaging(); }}>英語授課</Chip>
            <Chip pressed={coreOnly} onClick={() => { setCoreOnly(!coreOnly); resetPaging(); }}>核心通識</Chip>
            {hasSyllabusInsights && (
              <>
                <Chip pressed={noExam} onClick={() => { setNoExam(!noExam); resetPaging(); }}>{NO_EXAM_LABEL}</Chip>
                <Chip pressed={reportHeavy} onClick={() => { setReportHeavy(!reportHeavy); resetPaging(); }}>報告為主</Chip>
              </>
            )}
          </div>
        </div>
        {onPreferences && (
          // 偏好（和「條件」同一份）：這裡改，條件那邊也會變，之後每次找課都套用。
          <div className="space-y-1.5" role="group" aria-label="偏好">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-bold">想整天空著的日子（這天不排課）</span>
              <div className="flex w-full flex-nowrap gap-1 sm:w-auto sm:gap-1.5">
                {WEEKDAYS.map((day) => {
                  const free = freeDays.includes(day);
                  return (
                    <Chip
                      key={day}
                      compact
                      label={`${DAY_LABELS[day]}空下來`}
                      pressed={free}
                      onClick={() => changePreference({ freeDays: free ? freeDays.filter((value) => value !== day) : [...freeDays, day].sort() })}
                    >
                      {DAY_LABELS[day]!.slice(1)}
                    </Chip>
                  );
                })}
              </div>
            </div>
            <div className="flex">
              <Chip pressed={noEarly} onClick={() => changePreference({ noEarly: !noEarly })}>不要早八（A、B、1 節）</Chip>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <label className="flex items-center gap-2 text-sm font-bold">
            <span>通識類別</span>
            <select
              className="select select-sm min-h-11 w-auto"
              value={generalEducation}
              onChange={(event) => { setGeneralEducation(event.target.value); resetPaging(); }}
            >
              <option value="">全部</option>
              <option value={ALL_GENERAL_EDUCATION}>所有通識</option>
              {categories.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm font-bold">
            <span>學制</span>
            <select
              className="select select-sm min-h-11 w-auto"
              value={degree}
              onChange={(event) => { setDegree(event.target.value as Degree); resetPaging(); }}
            >
              {DEGREES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="開課系級">
            <span className="text-sm font-bold">開課系級</span>
            <label className="min-w-0">
              <span className="sr-only">開課系所</span>
              <select
                className="select select-sm min-h-11 w-auto max-w-[13rem] overflow-clip [overflow-clip-margin:content-box]"
                // 手機上長的全名會被切掉：選好後滑過看得到全名（收起後的已選條件也寫全名）。
                // 放不下時字切在內容框，不壓到右邊的下拉箭頭（審查 2026-12-13 S5）：Chrome 的新式選單（base-select）不吃 text-overflow，
                // 字會一路排到框邊；其他瀏覽器照 daisyUI 顯示刪節號。右邊留給箭頭的 2.25rem 在 styles.css。
                title={department ? departmentNames.get(department) ?? department : undefined}
                value={department}
                onChange={(event) => { setDepartment(event.target.value); setGrade(''); resetPaging(); }}
              >
                <option value="">全部系所</option>
                {departments.map(({ department: key, name }) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
            {department && grades.length > 0 && (
              <label>
                <span className="sr-only">年級</span>
                <select
                  className="select select-sm min-h-11 w-auto"
                  value={grade}
                  onChange={(event) => { setGrade(event.target.value); resetPaging(); }}
                >
                  <option value="">全部年級</option>
                  {grades.map((value) => <option key={value} value={value}>{gradeLabel(value)}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
        {phone && filtering && results.length > 0 && (
          // 手機：條件展開時結果被推到很下面；按這顆收起條件、直接看結果。
          <button
            type="button"
            className="btn btn-primary btn-sm min-h-11 w-full"
            onClick={() => {
              jumpToResults.current = true;
              setFiltersOpen(false);
            }}
          >
            看 {results.length} 門結果
          </button>
        )}
      </fieldset>

      {!filtersOpen && filtersUsed && chosen.length > 0 && (
        // 整行都可以點來展開（滑鼠、觸控）；鍵盤用最後的「展開條件」。
        <div
          ref={chosenRef}
          role="group"
          aria-label="已選條件"
          className="well flex cursor-pointer flex-wrap items-center gap-1.5 rounded-2xl px-2 py-1"
          onClick={(event) => { if (event.target === event.currentTarget) setFiltersOpen(true); }}
        >
          {chosen.map(({ id, label, remove }) => (
            <button
              key={id}
              type="button"
              aria-label={`${label}，取消條件`}
              className="btn btn-sm tab-selected min-h-11 gap-1 px-3 text-mist-ink"
              onClick={() => { remove(); resetPaging(); }}
            >
              {label}
              <X className="size-4" aria-hidden="true" />
            </button>
          ))}
          <button type="button" className="btn btn-ghost btn-sm ml-auto min-h-11 gap-1 px-2 text-xs" aria-expanded={false} aria-controls="search-filters" onClick={() => setFiltersOpen(true)}>
            展開條件
            <ChevronDown className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {stretch && (() => {
        // 講學生的話：點了哪一節就說那一節；從行程點整段空檔時說那一段。aria-label 完整包含可見文字（WCAG 2.5.3）。
        const slotText = stretch.touches ? `${stretch.label.split(' ')[0]}第 ${stretch.touches} 節排得進去的課` : `${stretch.label}排得進去的課`;
        return (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label={`清除空堂：${slotText}`}
              className="btn btn-sm tab-selected min-h-11 gap-1 px-3 text-mist-ink"
              onClick={clearWithin}
            >
              <span className="tabular">{slotText}</span>
              <X className="size-4" aria-hidden="true" />
            </button>
            <div role="group" aria-label="空堂找課範圍" className="well flex rounded-full p-1">
              {SLOT_SCOPES.filter(({ id }) => id !== 'department' || identityDepartment).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={scope === id}
                  onClick={() => chooseScope(id)}
                  className={`flex min-h-11 min-w-11 items-center rounded-full px-3 text-sm font-bold ${scope === id ? 'tab-selected text-mist-ink' : 'text-base-content/80'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      <div ref={resultsRef} className={`well flex min-h-48 flex-1 flex-col overflow-hidden rounded-2xl max-md:-mx-3 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none ${results.length > 0 ? 'md:min-h-[21rem]' : ''}`}>
        {!filtering ? (
          <p className="p-4 text-sm text-base-content/80">打課名、老師、課號或系所，例如「經濟系」。</p>
        ) : (
          <>
            {phone && (results.length > 0 || clashCount > 0) && (
              // 手機：一行細的計數（對照圖）；會衝堂的課用上面的「不衝堂」標籤開關，這裡只講有幾門。
              <p data-testid="result-count" className="tabular px-4 py-1 text-xs text-base-content/75">
                {results.length} 門{!phone && titleCount < results.length && `（${titleCount} 種課名）`}{clashCount > 0 && !showClashes && <>・另有 <span className="font-bold text-coral-ink">{clashCount}</span> 門會衝堂</>}
              </p>
            )}
            {(hiddenCount > 0 || (!phone && clashCount > 0) || (ignorePreferences && hasPreferences)) && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-base-300 px-4 py-0.5 text-xs text-base-content/80">
                {hasPreferences && !ignorePreferences && hiddenCount > 0 && (
                  <span className="flex items-center gap-1">
                    依偏好隱藏 {hiddenCount} 門（{hiddenReasons.join('、')}）
                    <button type="button" className="btn btn-ghost btn-xs min-h-11 px-2 text-mist-ink underline" onClick={() => { setIgnorePreferences(true); resetPaging(); }}>顯示全部</button>
                  </span>
                )}
                {hasPreferences && ignorePreferences && (
                  <span className="flex items-center gap-1">
                    已顯示全部（含偏好會藏起來的課）
                    <button type="button" className="btn btn-ghost btn-xs min-h-11 px-2 text-mist-ink underline" onClick={() => { setIgnorePreferences(false); resetPaging(); }}>套用偏好</button>
                  </span>
                )}
                {!phone && clashCount > 0 && (
                  <button type="button" aria-expanded={showClashes} className="btn btn-ghost btn-xs min-h-11 px-2 text-coral-ink" onClick={() => setShowClashes(!showClashes)}>
                    {showClashes ? `收起會衝堂的 ${clashCount} 門` : `另有 ${clashCount} 門會衝堂（展開）`}
                  </button>
                )}
              </p>
            )}
            {leftOut && <p className="border-b border-base-300 px-4 py-1.5 text-xs text-base-content/80">{leftOut}</p>}
            {results.length === 0 ? (
              onAskAi && hiddenCount === 0 && clashCount === 0 ? (
                <div className="space-y-2 p-4 text-sm text-base-content/80">
                  <p>
                    {(() => {
                      const activeLabels = [
                        ...searchChosen.map((c) => c.label),
                        ...(stretch ? [stretch.label] : []),
                        ...(query.trim() ? [query.trim()] : []),
                      ];
                      return activeLabels.length
                        ? `沒有同時符合${activeLabels.map((l) => `「${l}」`).join('、')}的課。`
                        : '沒有符合的課。試試別的關鍵字，或放寬條件。';
                    })()}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {/* 只清條件，打的字留著；沒選條件時沒東西可清，不放這顆。 */}
                    {(searchChosen.length > 0 || stretch) && <button
                      type="button"
                      className="btn btn-sm min-h-11 text-sm"
                      onClick={() => {
                        setWeekdays([]);
                        setDayparts([]);
                        setGeneralEducation('');
                        setDepartment('');
                        setGrade('');
                        setDegree('');
                        setEmi(false);
                        setNoExam(false);
                        setReportHeavy(false);
                        setCoreOnly(false);
                        setWithin(null);
                        resetPaging();
                      }}
                    >
                      清除條件
                    </button>}
                    <button
                      type="button"
                      className="btn btn-sm min-h-11 gap-1 text-sm"
                      onClick={() => {
                        const summaryText = [
                          ...searchChosen.map((c) => c.label),
                          ...(stretch ? [stretch.label] : []),
                          ...(query.trim() ? [query.trim()] : []),
                        ].join('、');
                        onAskAi(`幫我找符合${summaryText || '目前條件'}的課`);
                      }}
                    >
                      <Sparkles className="size-4 text-mist-ink" aria-hidden="true" />讓小山幫我找
                    </button>
                  </div>
                </div>
              ) : (
                <p className="p-4 text-sm text-base-content/80">
                  {hiddenCount > 0 || clashCount > 0 ? '符合的課都被偏好藏起來或會衝堂，可以用上面的按鈕看看。' : stretch ? '這段空堂沒有排得進去的課，試試「全部」或別的時段。' : '沒有符合的課。試試別的關鍵字，或放寬星期與時段。'}
                </p>
              )
            ) : (
            <>
            <p className="sr-only" aria-live="polite">找到 {results.length} 門</p>
            <ul
              ref={listRef}
              aria-label="搜尋結果"
              tabIndex={-1}
              className={`relative min-h-0 focus:outline-none flex-1 overflow-y-auto ${phone ? 'divide-y divide-base-300 px-0' : 'divide-y divide-base-300 px-2'}`}
              onScroll={(event) => { if (event.currentTarget.scrollTop > 16) fold(false); }}
            >
              {shown.map(({ primary, others, groupKey }) => {
                const primaryKey = toScheduleCourse(primary).key;
                const groupOpen = expandedGroups.has(groupKey);
                const othersId = `group-others-${primaryKey.replace(':', '-')}`;
                return (
                  <li key={phone || isCodeQuery ? primaryKey : groupKey}>
                    {renderCourseCard(primary, false, others.length > 0 ? (
                        <button
                          type="button"
                          aria-expanded={groupOpen}
                          aria-controls={groupOpen ? othersId : undefined}
                          onClick={() => toggleGroup(groupKey)}
                          className="btn btn-ghost btn-sm min-h-11 shrink-0 gap-1 px-1 text-xs font-bold text-mist-ink"
                        >
                          <ChevronDown className={`size-4 transition-transform ${groupOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                          {groupOpen ? `收起其餘 ${others.length} 班` : `還有 ${others.length} 個班別`}
                        </button>
                    ) : undefined)}
                    {others.length > 0 && (
                      <div>
                        {groupOpen && (
                          <ul
                            id={othersId}
                            aria-label={`${primary.title} 其餘班別`}
                            className={phone ? 'mt-1 space-y-1 border-l-2 border-primary/40 pl-2' : 'mt-1 space-y-1.5 border-l-2 border-primary/35 pl-3'}
                          >
                            {others.map((other) => (
                              <li key={toScheduleCourse(other).key}>
                                {renderCourseCard(other, true)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            </>
            )}
          </>
        )}
        <div className="mt-auto shrink-0 space-y-1 border-t border-base-300 px-4 py-1.5 text-sm">
          {groups.length > PAGE_SIZES[0]! && (
            <nav aria-label="搜尋結果分頁" className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs">
                <select aria-label="每頁筆數" className="select select-sm min-h-11 w-20" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); resetPaging(); }}>
                  {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
                <span>每頁</span>
              </label>
              <div className="flex items-center gap-1">
                <span className="tabular mr-1 text-xs">{current * pageSize + 1}–{Math.min(groups.length, (current + 1) * pageSize)} / {groups.length}</span>
                <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2" aria-label="上一頁" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2" aria-label="下一頁" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            </nav>
          )}
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 size-3.5 shrink-0 text-base-content/70" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-xs leading-relaxed text-base-content/80">本工具僅供排課使用，課程疑義請洽教務處或開課單位，選課結果以學校系統為準。</p>
            {!phone && results.length > 0 && groups.length <= PAGE_SIZES[0]! && (
              <span className="tabular shrink-0 text-xs">
                {results.length} 門{titleCount < results.length ? `（${titleCount} 種課名）` : '課'}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
