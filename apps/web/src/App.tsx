import {
  activeSeasonPhase,
  addCourse,
  addToWishlistLayered,
  buildSlotGroups,
  candidateScheduleSummary,
  chooseSections,
  classOptions,
  classRequiredCourses,
  clearStudentRecord,
  creditLimits,
  differsFromLayeredOrder,
  entriesOverlap,
  entryAutoEnrollInfo,
  findWishlistConflicts,
  gapGeneralEducation,
  layerWishlistOrder,
  loadStudentRecord,
  moveWishlistItem,
  occupiedMeetings,
  offeredClassName,
  parseClassName,
  parseEnrollmentRules,
  parseTerm,
  passedAs as passedCourseTitle,
  periodsForRange,
  pickSeasonCalendar,
  plannedTerms,
  promoteInSlot,
  RECORD_KEY,
  saveStudentRecord,
  simulateWishlist,
  STORAGE_KEY,
  STORAGE_V2_KEY,
  termLabel as formatTermLabel,
  toScheduleCourse,
  type ApplyOptions,
  type Change,
  type Course,
  type FillContext,
  type IdentityProfile,
  type PlanItemResult,
  type ScheduleCourse,
  type ScheduleEntry,
  type SeasonPhaseId,
  type Stage1Result,
  type StorageLike,
  type StudentRecord,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';
import enrollmentRules from '../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { ChevronLeft, GraduationCap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildBriefing, slotForAsk } from './ai/briefing.ts';
import type { GeminiClient } from './ai/gemini.ts';
import { gemini } from './ai/session.ts';
import { BuddyProvider } from './buddy/BuddyContext.tsx';
import { createBuddyHub, type BuddyHub, type CourseChange } from './buddy/hub.ts';
import { ORB_POSITION_KEY } from './buddy/orbPosition.ts';
import { AiPanel } from './components/AiPanel.tsx';
import { AssistantDock } from './components/AssistantDock.tsx';
import { CandidatesPanel } from './components/CandidatesPanel.tsx';
import { outcomeMessage, type ChangeOutcome } from './components/ChangeOutcome.ts';
import { ClassBar } from './components/ClassBar.tsx';
import { ConditionsPanel } from './components/ConditionsPanel.tsx';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { CourseCardPanel } from './components/CourseCardPanel.tsx';
import { DataPanel } from './components/DataPanel.tsx';
import { GraduationPanel } from './components/GraduationPanel.tsx';
import { Guide } from './components/Guide.tsx';
import { Header, type MoreAction } from './components/Header.tsx';
import { DAY_LABELS, formatCredits } from './components/labels.ts';
import { MobileNav, type MobileView } from './components/MobileNav.tsx';
import { NowPanel } from './components/NowPanel.tsx';
import { OrderPanel } from './components/OrderPanel.tsx';
import { PlanBar, PlanDiffLine } from './components/PlanBar.tsx';
import { SearchPanel, type SearchSlot } from './components/SearchPanel.tsx';
import { SeasonTimeline } from './components/SeasonTimeline.tsx';
import { SlotPanel } from './components/SlotPanel.tsx';
import { UndoToast } from './components/UndoToast.tsx';
import { WeekStrip } from './components/WeekStrip.tsx';
import { WishlistTimetable } from './components/WishlistTimetable.tsx';
import { browserStorage, clearBrowserCaches } from './data/browserStorage.ts';
import { httpCatalogSource, type CatalogSource } from './data/catalog.ts';
import { isSampleGraduationRecord } from './data/sampleGraduation.ts';
import { useCatalog } from './data/useCatalog.ts';
import { usePlanner } from './data/usePlanner.ts';
import { renderWallpaper, wallpaperLayout } from './data/wallpaper.ts';
import { FEATURES } from './features.ts';
import { usePhone } from './hooks/usePhone.ts';

type PanelId =
  | 'now'
  | 'search'
  | 'shan'
  | 'slot'
  | 'course'
  | 'order'
  | 'more:plans'
  | 'more:candidates'
  | 'more:grad'
  | 'more:export'
  | 'more:cond';

const NO_COURSES: readonly Course[] = [];
const RULES = parseEnrollmentRules(enrollmentRules);

/** 「YYYS」→ 給學生看的「YYY-S」。 */
const termText = (term: string) => {
  const parsed = parseTerm(term);
  return parsed ? formatTermLabel(parsed) : term;
};

function localIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function gapCategoriesFor(record: StudentRecord | null, catalog: readonly ScheduleCourse[]): string[] {
  if (!record) return [];
  const categories = [...new Set(catalog.map(({ official }) => official?.generalEducation ?? '').filter(Boolean))];
  return gapGeneralEducation(record.audit.gaps, categories);
}

export function App({
  catalog = httpCatalogSource,
  storage,
  ai = gemini,
  guide = false,
  buddyHub: givenHub,
  now = () => new Date(),
}: {
  catalog?: CatalogSource;
  storage?: StorageLike;
  ai?: GeminiClient;
  guide?: boolean;
  buddyHub?: BuddyHub;
  now?: () => Date;
}) {
  // 想看的學期：null 是最新的那一個。舊學期只能看，不能改也不能拿來登記。
  const [wantedTerm, setWantedTerm] = useState<string | null>(null);
  const [termNoticeGone, setTermNoticeGone] = useState(false);
  const data = useCatalog(catalog, wantedTerm);
  const storageRef = useRef<StorageLike | null>(storage ?? null);
  if (!storageRef.current) storageRef.current = browserStorage();
  const ready = data.status === 'ready';
  const courses = ready ? data.courses : NO_COURSES;
  const classList = useMemo(() => classOptions(courses), [courses]);
  const oldTerm = ready && data.term !== data.latest ? data.label : undefined;
  /** 其他學期的課：只在打開「匯出與資料」時載入，用來判斷舊存檔是哪個學期的。 */
  const [otherTermCourses, setOtherTermCourses] = useState<Record<string, Course[]>>({});
  const planner = usePlanner({
    term: ready ? data.term : '',
    courses,
    storage: storageRef.current,
    ...(oldTerm ? { readOnly: `這是 ${oldTerm} 的課表，只能看，不能改。` } : {}),
  });
  const [buddyHub] = useState(() => givenHub ?? createBuddyHub({ storage: storageRef.current! }));
  const [buddyQuiet, setBuddyQuiet] = useState(() => buddyHub.quiet);
  useEffect(() => {
    setBuddyQuiet(buddyHub.quiet);
    return buddyHub.subscribe(() => setBuddyQuiet(buddyHub.quiet));
  }, [buddyHub]);
  const phone = usePhone();

  // ── 選課季時程狀態 ──
  const today = useMemo(() => now(), [now]);
  const todayIso = useMemo(() => localIsoDate(today), [today]);
  const pickedCalendar = useMemo(
    () => (ready ? pickSeasonCalendar(data.calendars, data.term, todayIso) : null),
    [data, ready, todayIso],
  );
  const activeCalendar = pickedCalendar?.calendar ?? null;
  const [phaseOverride, setPhaseOverride] = useState<SeasonPhaseId | null>(null);
  const defaultPhase: SeasonPhaseId = useMemo(
    () => (activeCalendar ? activeSeasonPhase(activeCalendar, todayIso) : 'prep'),
    [activeCalendar, todayIso],
  );
  const phase: SeasonPhaseId = phaseOverride ?? defaultPhase;
  const todayLabel = useMemo(() => {
    const base = `今天：${today.getMonth() + 1}/${today.getDate()}`;
    return pickedCalendar?.isUpcomingPreview ? `${base}・可點階段預覽` : `${base}・可切換階段`;
  }, [pickedCalendar?.isUpcomingPreview, today]);

  // ── 課綱預先整理洞察索引（延遲載入，同時接入規則洞察與選填 AI 摘要） ──
  const insightsMap = useMemo<ReadonlyMap<string, SyllabusInsights>>(() => {
    if (!ready || !data.insights) return new Map();
    return new Map(Object.entries(data.insights.syllabi));
  }, [data, ready]);
  const aiInsightsMap = useMemo<ReadonlyMap<string, VerifiedAiCourseSummary>>(() => {
    if (!ready || !data.insights?.ai) return new Map();
    return new Map(Object.entries(data.insights.ai));
  }, [data, ready]);

  // ── 右欄與手機頁面切換狀態 ──
  const [panel, setPanel] = useState<PanelId>('now');
  const [mobileView, setMobileView] = useState<MobileView>('now');
  const [selectedSlotKey, setSelectedSlotKey] = useState<string | null>(null);
  const [selectedCourseKey, setSelectedCourseKey] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [slot, setSlot] = useState<SearchSlot | null>(null);
  const [guideOpen, setGuideOpen] = useState(guide);
  const [generation, setGeneration] = useState(0);
  const [changeError, setChangeError] = useState('');
  const [pendingBackup, setPendingBackup] = useState<{
    changes: Change[];
    label: string;
    options?: ApplyOptions;
    replace: number;
    settle: (outcome: ChangeOutcome) => void;
  } | null>(null);
  const [undone, setUndone] = useState<{ label: string; count: number } | null>(null);
  const [toastGone, setToastGone] = useState<number | null>(null);
  const [dockNotice, setDockNotice] = useState<string | null>(null);
  const [mobileNotice, setMobileNotice] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [previewCourses, setPreviewCourses] = useState<readonly ScheduleCourse[]>([]);
  const [flashKeys, setFlashKeys] = useState<ReadonlySet<string>>(new Set());
  const [externalAsk, setExternalAsk] = useState<{ text: string; nonce: number; mode?: 'plan' | 'screenshot' | 'key' } | null>(null);

  const panelScrollRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const classInputRef = useRef<HTMLInputElement>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mobileNoticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => {
    clearTimeout(flashTimer.current);
    clearTimeout(mobileNoticeTimer.current);
  }, []);

  // ── 全人系統修課紀錄（僅本機） ──
  const [record, setRecordState] = useState<StudentRecord | null>(() => (storageRef.current ? loadStudentRecord(storageRef.current) : null));
  const [recordNotice, setRecordNotice] = useState('');
  const setRecord = (next: StudentRecord | null) => {
    try {
      if (next) saveStudentRecord(storageRef.current!, next);
      else clearStudentRecord(storageRef.current!);
      setRecordNotice('');
    } catch {
      setRecordNotice('修課資料沒有存進這台裝置（可能是無痕模式或空間不足），重新整理後要重新匯入。');
    }
    setRecordState(next);
  };
  const importRecord = (next: StudentRecord | null) => {
    setRecord(next);
    if (!next || isSampleGraduationRecord(next)) return;
    const suggested = next.suggestedProfile;
    const className = suggested.level === 'graduate' ? undefined : offeredClassName(next.enrollment.className, classList);
    const profile: IdentityProfile = { ...planner.profile, ...suggested };
    if (className) profile.className = className;
    else delete profile.className;
    const same = (['className', 'level', 'year', 'additionalMajor'] as const).every((field) => profile[field] === planner.profile[field]);
    if (same) return;
    const parts = [
      profile.className,
      profile.level ? `${{ undergrad: '學士班', graduate: '碩博士班' }[profile.level]}${profile.year ? `${'一二三四五六七'[profile.year - 1]}年級` : ''}` : '',
      profile.additionalMajor ? { none: '沒有加修', minor: '輔系', double: '雙主修' }[profile.additionalMajor] : '',
    ].filter(Boolean);
    planner.setProfile(profile, `已依全人系統資料設定身分：${parts.join('・')}`);
  };
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== RECORD_KEY && event.key !== STORAGE_KEY && event.key !== STORAGE_V2_KEY) return;
      setRecordState(storageRef.current ? loadStudentRecord(storageRef.current) : null);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // ── 志願表衍生計算 ──
  const termLabel = ready ? data.label : '';
  const courseByKey = useMemo(() => new Map(courses.map((course) => [toScheduleCourse(course).key, course])), [courses]);
  const scheduledKeys = useMemo(() => new Set(planner.activePlan.items.map(({ key }) => key)), [planner.activePlan.items]);
  const candidateKeys = useMemo(() => new Set(planner.planner.candidates), [planner.planner.candidates]);
  const keyOf = (course: Course) => toScheduleCourse(course).key;
  const titleOf = (key: string) => planner.catalog.get(key)?.title ?? '課程';

  const wishlistAnalysis = useMemo(
    () => buildSlotGroups(planner.entries, RULES, { profile: planner.profile, termLabel }),
    [planner.entries, planner.profile, termLabel],
  );
  const sim = useMemo(
    () => simulateWishlist(planner.entries, planner.profile, RULES, { phase, termLabel }),
    [phase, planner.entries, planner.profile, termLabel],
  );
  const wishlistConflicts = useMemo(
    () => findWishlistConflicts(planner.entries, planner.profile, RULES, { phase, termLabel }),
    [phase, planner.entries, planner.profile, termLabel],
  );
  const differsFromLayered = useMemo(
    () => differsFromLayeredOrder(planner.activePlan.items, planner.catalog, RULES, { profile: planner.profile, termLabel }),
    [planner.activePlan.items, planner.catalog, planner.profile, termLabel],
  );

  // 加課時讓小山依志願表衝堂變化反應
  const conflictsBeforeAdd = useRef<number | null>(null);
  useEffect(() => {
    if (conflictsBeforeAdd.current === null) return;
    buddyHub.changed('add', { conflict: wishlistConflicts.length > conflictsBeforeAdd.current });
    conflictsBeforeAdd.current = null;
  }, [buddyHub, wishlistConflicts.length, planner.entries.length]);

  const limits = creditLimits(planner.profile, RULES);
  const maximumCredits = limits?.maximum;
  // 小山套用與預覽試算用同一套規則，預覽看到的提醒才會和按下套用時一致。
  const aiContext = {
    mode: 'wishlist' as const,
    rules: RULES,
    ...(ready ? { termLabel: data.label } : {}),
    ...(maximumCredits !== undefined ? { maximumCredits } : {}),
  };
  const minimumSource = `選課須知 ${RULES.version} 版 ${RULES.sources['credit-minimum']}`;
  const identityClass = useMemo(() => (planner.profile.className ? parseClassName(planner.profile.className) : null), [planner.profile.className]);
  const identityLabel = planner.profile.className
    ?? (planner.profile.level === 'graduate' ? '研究所' : planner.profile.year ? `大${'一二三四'[planner.profile.year - 1] ?? '四'}` : '設系級');
  const recordClass = record && record.suggestedProfile.level !== 'graduate' ? offeredClassName(record.enrollment.className, classList) : undefined;
  const suggestedClass = record && recordClass ? { className: recordClass, profile: record.suggestedProfile } : null;
  const categories = useMemo(() => [...new Set(courses.map(({ official }) => official.generalEducation).filter(Boolean))], [courses]);
  const gapCategories = useMemo(() => (record ? gapGeneralEducation(record.audit.gaps, categories) : []), [categories, record]);
  const passedAs = useMemo(() => (record ? (course: Course) => passedCourseTitle(record, toScheduleCourse(course)) : undefined), [record]);

  // 「不衝堂」就是跟志願表裡每一門都不撞（含實習時段）。要排備案的人，展開「另有 N 門會衝堂」或在課表點那一格。
  const clashesOfCourse = useMemo(() => {
    const cache = new Map<string, string[]>();
    return (course: ScheduleCourse) => {
      let titles = cache.get(course.key);
      if (!titles) {
        const added: ScheduleEntry = { course, item: addCourse([], course)[0]! };
        titles = planner.entries
          .filter((entry) => entry.course.key !== course.key && entriesOverlap(entry, added))
          .map((entry) => entry.course.title);
        cache.set(course.key, titles);
      }
      return titles;
    };
  }, [planner.entries]);
  const clashesOf = useMemo(() => (course: Course) => {
    const key = toScheduleCourse(course).key;
    return clashesOfCourse(planner.catalog.get(key) ?? toScheduleCourse(course));
  }, [clashesOfCourse, planner.catalog]);

  // ── 變更套用與復原 ──
  const outcomeOf = (result: ReturnType<typeof planner.apply>): ChangeOutcome => (
    result.status === 'applied' ? { status: 'applied' } : { status: 'rejected', errors: result.status === 'rejected' ? result.errors : [] }
  );

  const applyChange = (changes: Change[], label: string, options?: ApplyOptions, settle?: (outcome: ChangeOutcome) => void) => {
    const finish = (outcome: ChangeOutcome) => {
      setChangeError(outcome.status === 'rejected' && !settle ? outcomeMessage(outcome) : '');
      if (outcome.status === 'applied') {
        setDockNotice(null);
        setToastGone(null);
      }
      settle?.(outcome);
    };
    const result = planner.apply(changes, label, options);
    if (result.status === 'needsConfirmation') {
      setPendingBackup({ changes, label, ...(options ? { options } : {}), replace: result.replace, settle: finish });
    } else {
      finish(outcomeOf(result));
    }
  };

  const courseChange = (kind: CourseChange, changes: Change[], label: string, options?: ApplyOptions, settle?: (outcome: ChangeOutcome) => void) => {
    const before = wishlistConflicts.length;
    applyChange(changes, label, options, (outcome) => {
      if (outcome.status === 'applied') {
        if (kind === 'add') conflictsBeforeAdd.current = before;
        else buddyHub.changed(kind);
      }
      if (settle) settle(outcome);
      else if (outcome.status === 'rejected') setChangeError(outcomeMessage(outcome));
    });
  };

  const undoNow = useRef({ lasting: planner.undoLasting, id: planner.undoId, clear: planner.clearUndo });
  undoNow.current = { lasting: planner.undoLasting, id: planner.undoId, clear: planner.clearUndo };
  const expireToast = useCallback(() => {
    if (undoNow.current.lasting) setToastGone(undoNow.current.id);
    else undoNow.current.clear();
  }, []);
  const closeToast = () => setToastGone(planner.undoId);

  const undoLast = () => {
    const label = planner.undoLabel;
    planner.undo();
    buddyHub.changed('undo');
    setDockNotice('好，已經復原了。');
    if (label) setUndone((previous) => ({ label, count: (previous?.count ?? 0) + 1 }));
  };

  // ── 志願表操作（分層加入、設為第一、調整順序、預設重排、標記結果） ──
  /** 加課時當場說跟哪一門撞：不用登記的課撞到就選不上，志願表裡的課撞到只會上其中一門。 */
  const clashNote = (sc: ScheduleCourse): string => {
    const added: ScheduleEntry = { course: sc, item: addCourse([], sc)[0]! };
    const hits = planner.entries.filter((entry) => entry.course.key !== sc.key && entriesOverlap(entry, added));
    if (!hits.length) return '';
    const fixed = hits.find((entry) => entryAutoEnrollInfo(entry, planner.profile).isFixed);
    if (fixed) return `，但跟「${fixed.course.title}」撞時間，會選不上`;
    return `，跟「${hits[0]!.course.title}」${hits.length > 1 ? `等 ${hits.length} 門` : ''}同時段，只會上其中一門`;
  };

  const addCourseLayered = (course: Course) => {
    const sc = planner.catalog.get(keyOf(course)) ?? toScheduleCourse(course);
    if (scheduledKeys.has(sc.key)) return;
    const nextItems = addToWishlistLayered(planner.activePlan.items, sc, planner.catalog, RULES, { profile: planner.profile, termLabel });
    const keys = nextItems.map((item) => item.key);
    courseChange(
      'add',
      [{ type: 'addToSchedule', key: sc.key }, { type: 'reorderItems', keys }],
      `已把「${course.title}」加進志願表${clashNote(sc)}`,
    );
  };

  const addMultipleCourses = (keys: string[], label: string) => {
    if (!keys.length) return;
    const changes: Change[] = keys.map((key) => ({ type: 'addToSchedule', key }));
    courseChange('add', changes, label, { autoBackup: false });
  };

  /** 一次把本班必修放進來（和系級列的「全部排入」同一套挑班規則）。 */
  const addRequired = () => {
    if (!identityClass || !planner.profile.className) return;
    const pending = classRequiredCourses(courses, identityClass).required.filter((group) => !group.courses.some((course) => scheduledKeys.has(keyOf(course))));
    const { picks } = chooseSections(pending.map(({ id, courses: sections }) => ({ id, options: sections.map(toScheduleCourse) })), planner.entries, planner.planner.preferences);
    if (picks.length) addMultipleCourses(picks.map(({ key }) => key), `已排入${planner.profile.className}必修 ${picks.length} 門`);
    else notifyTransient('找不到可以直接放的必修，請用「找課」自己加。');
  };

  const removeFromWishlist = (key: string) => {
    // 移出格子詳情裡正在看的主課（或最後一門）時，主動換成同格剩餘的下一門課，或退回「現在該做」避免空白面板。
    if (panel === 'slot' && selectedSlotKey === key) {
      const currentGroup = wishlistAnalysis.slotGroups.find((g) => g.entries.some((e) => e.course.key === key));
      const nextEntry = currentGroup?.entries.find((e) => e.course.key !== key);
      if (nextEntry) {
        setSelectedSlotKey(nextEntry.course.key);
      } else {
        setSelectedSlotKey(null);
        openPanel('now');
      }
    } else if (panel === 'course' && selectedCourseKey === key && !courseByKey.has(key)) {
      setSelectedCourseKey(null);
      openPanel('now');
    }
    courseChange('remove', [{ type: 'removeFromSchedule', key }], `已移出「${titleOf(key)}」`);
  };

  const promoteBackup = (key: string) => {
    const nextItems = promoteInSlot(planner.activePlan.items, key, planner.catalog, RULES, { profile: planner.profile, termLabel });
    courseChange('add', [{ type: 'reorderItems', keys: nextItems.map((item) => item.key) }], `已把「${titleOf(key)}」設為這格第一`);
  };

  const moveWishlistByIndex = (key: string, toWishlistIndex: number) => {
    const fixedKeys = new Set(wishlistAnalysis.fixedEntries.map((e) => e.course.key));
    const wishOnly = planner.activePlan.items.filter((item) => !fixedKeys.has(item.key));
    const movedWish = moveWishlistItem(wishOnly, key, toWishlistIndex);
    let cursor = 0;
    const mergedKeys = planner.activePlan.items.map((item) => (fixedKeys.has(item.key) ? item.key : movedWish[cursor++]!.key));
    applyChange([{ type: 'reorderItems', keys: mergedKeys }], `已調整「${titleOf(key)}」的志願順序`);
  };

  const relayerWishlist = () => {
    const layered = layerWishlistOrder(planner.activePlan.items, planner.catalog, RULES, { profile: planner.profile, termLabel });
    applyChange([{ type: 'reorderItems', keys: layered.map((item) => item.key) }], '已依預設排法重排志願順序');
  };

  const markStage1 = (key: string, stage1Result: Stage1Result) => {
    applyChange(
      [{ type: 'setResult', key, stage: 'stage1', result: stage1Result }],
      `已標記「${titleOf(key)}」一階${stage1Result === 'got' ? '選上' : '沒上'}`,
    );
  };

  const markFinal = (key: string, result: PlanItemResult) => {
    const text = { got: '選上', wait: '遞補中', lost: '沒上', dropped: '不要了' }[result];
    applyChange([{ type: 'setResult', key, stage: 'final', result }], `已標記「${titleOf(key)}」${text}`);
  };

  const removeCandidate = (key: string, title: string) => {
    const ownPlans = planner.planner.plans.filter(({ auto }) => !auto);
    const locked = ownPlans.find(({ items }) => items.some((item) => item.key === key && item.locked));
    const label = locked
      ? `「${title}」在「${locked.name}」已鎖定，先解鎖才能移出候選`
      : ownPlans.some(({ items }) => items.some((item) => item.key === key))
        ? `已把「${title}」從候選和志願表移除`
        : `已移出候選「${title}」`;
    courseChange('candidate', [{ type: 'removeCandidate', key }], label);
  };

  const toggleCandidate = (course: Course) => {
    const key = keyOf(course);
    if (!candidateKeys.has(key)) {
      courseChange('candidate', [{ type: 'addCandidate', key }], `已放進候選「${course.title}」`);
      return;
    }
    removeCandidate(key, course.title);
  };

  // ── 面板導覽與焦點管理 ──
  const focusPanelTop = () => {
    setTimeout(() => {
      if (panelScrollRef.current) panelScrollRef.current.scrollTop = 0;
      const headings = [...(panelScrollRef.current?.querySelectorAll<HTMLElement>('h3[tabindex="-1"], h2[tabindex="-1"]') ?? [])];
      const heading = headings.find((el) => !el.closest('[hidden]'));
      heading?.focus({ preventScroll: true });
    }, 0);
  };

  const openPanel = (next: PanelId) => {
    setPanel(next);
    if (next === 'search') setMobileView('search');
    else if (next === 'shan') setMobileView('shan');
    else setMobileView('now');
    focusPanelTop();
  };

  const selectSlot = (key: string) => {
    const entry = planner.entries.find((e) => e.course.key === key);
    if (!entry) return;
    const fixed = entryAutoEnrollInfo(entry, planner.profile).isFixed;
    if (fixed) {
      setSelectedCourseKey(key);
      setSelectedSlotKey(null);
      openPanel('course');
      return;
    }
    setSelectedSlotKey(key);
    openPanel('slot');
  };

  const openCourseByKey = (key: string) => {
    setSelectedCourseKey(key);
    openPanel('course');
  };

  const findInSlot = (next: Omit<SearchSlot, 'nonce'>) => {
    setSlot((previous) => ({ ...next, nonce: (previous?.nonce ?? 0) + 1 }));
    openPanel('search');
    if (phone) window.scrollTo?.({ top: 0 });
  };

  const findSlotAt = (day: number, period: string) => {
    findInSlot({ day, period, touchOnly: true, defaultScope: 'all' });
  };

  const findSlotForCourse = (key: string) => {
    const entry = planner.entries.find((e) => e.course.key === key);
    const meeting = entry ? occupiedMeetings(entry)[0] : undefined;
    const firstCode = meeting ? periodsForRange(meeting.start, meeting.end)[0]?.code : undefined;
    if (meeting && firstCode) findInSlot({ day: meeting.day, period: firstCode, touchOnly: true, defaultScope: 'all', exclude: [key] });
    else openPanel('search');
  };

  const askXiaoshan = (text: string, mode?: 'plan' | 'screenshot' | 'key') => {
    openPanel('shan');
    setExternalAsk((prev) => ({ text, nonce: (prev?.nonce ?? 0) + 1, ...(mode ? { mode } : {}) }));
  };

  const handleMore = (action: MoreAction) => {
    if (action === 'guide') { setGuideOpen(true); return; }
    if (action === 'key') { askXiaoshan('', 'key'); return; }
    const map: Record<Exclude<MoreAction, 'guide' | 'key'>, PanelId> = {
      plans: 'more:plans',
      candidates: 'more:candidates',
      grad: 'more:grad',
      export: 'more:export',
      cond: 'more:cond',
    };
    openPanel(map[action]);
  };

  const handleSelectPhase = (nextPhase: SeasonPhaseId) => {
    setPhaseOverride(nextPhase);
    setSelectedSlotKey(null);
    setDockNotice(null);
    setMobileNotice(null);
    clearTimeout(mobileNoticeTimer.current);
    setToastGone(planner.undoId);
    setPreviewCourses([]);
    openPanel('now');
  };

  const notifyTransient = (text: string) => {
    if (!phone) {
      setDockNotice(text);
    } else {
      setMobileNotice(text);
      clearTimeout(mobileNoticeTimer.current);
      mobileNoticeTimer.current = setTimeout(() => setMobileNotice(null), 5000);
    }
  };

  const copyRegistrationList = async (_stage: 1 | 2, text: string, count: number) => {
    try {
      await navigator.clipboard.writeText(text);
      notifyTransient(`已複製 ${count} 個課號。貼到學校的「批量登記」，會蓋掉那邊原本的清單。`);
    } catch {
      notifyTransient('瀏覽器不允許自動複製，請手動選取課號。');
    }
  };

  const shareRegistrationList = async (stage: 1 | 2, text: string) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `${termLabel} 第${stage === 1 ? '一' : '二'}階段登記清單`, text });
        return;
      } catch {
        // 使用者取消或不支援時退回剪貼簿純文字
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      notifyTransient('已複製純文字清單，可以直接貼到電腦版 LINE 或信箱傳給自己。');
    } catch {
      notifyTransient('這個瀏覽器無法直接分享或複製，請手動複製課號。');
    }
  };

  const handleAppliedKeys = (keys: readonly string[]) => {
    if (!keys.length) return;
    setFlashKeys(new Set(keys));
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashKeys(new Set()), 1600);
    setTimeout(() => {
      const escaped = CSS.escape(keys[0]!);
      const cell = document.querySelector<HTMLElement>(`[data-course-keys~="${escaped}"], [data-course-block="${escaped}"]`);
      if (cell) buddyHub.glanceAt?.(cell.getBoundingClientRect(), 1600);
    }, 60);
  };

  const exportOpen = panel === 'more:export';
  useEffect(() => {
    if (!exportOpen || data.status !== 'ready') return undefined;
    let active = true;
    for (const { term } of data.terms) {
      if (term === data.term) continue;
      void catalog.loadCourses(term).then((list) => {
        if (active) setOtherTermCourses((prev) => (prev[term] ? prev : { ...prev, [term]: list }));
      }, () => { /* 載不到就少一個學期可比，匯入時會請學生自己選。 */ });
    }
    return () => { active = false; };
  }, [exportOpen, catalog, data]);

  // ── 舊工具輔助資料（候選、條件、畢業、匯出） ──
  const catalogList = useMemo(() => [...planner.catalog.values()], [planner.catalog]);
  const fillContext = useMemo<FillContext>(() => ({
    entries: planner.entries,
    catalog: catalogList,
    profile: planner.profile,
    preferences: planner.planner.preferences,
    rules: RULES,
    ...(maximumCredits !== undefined ? { maximumCredits } : {}),
    ...(record ? { passed: (course: ScheduleCourse) => passedCourseTitle(record, course) !== null } : {}),
    ...(gapCategoriesFor(record, catalogList).length ? { priorityCategories: gapCategoriesFor(record, catalogList) } : {}),
  }), [catalogList, maximumCredits, planner.entries, planner.planner.preferences, planner.profile, record]);

  const conditionCourses = useMemo(() => {
    const keys = new Set([...planner.planner.candidates, ...planner.activePlan.items.map(({ key }) => key)]);
    return [...keys].flatMap((key) => {
      const course = planner.catalog.get(key);
      return course ? [course] : [];
    });
  }, [planner.activePlan.items, planner.catalog, planner.planner.candidates]);

  const copyPlans = planner.planner.plans
    .filter(({ auto, id }) => !auto || id === planner.planner.activePlanId)
    .map((plan) => ({
      id: plan.id,
      name: plan.name,
      entries: plan.items.flatMap((item) => {
        const course = planner.catalog.get(item.key);
        return course ? [{ course, item }] : [];
      }),
    }));
  const mainPlanId = planner.planner.plans.find(({ auto }) => !auto)?.id;
  const fetchedAt = ready ? data.terms.find((item) => item.term === data.term)?.fetchedAt : undefined;

  const conflictPairs = wishlistConflicts.map(({ courseKeys }) => [titleOf(courseKeys[0] ?? ''), titleOf(courseKeys[1] ?? '')] as const);
  const briefing = buildBriefing({
    courses: planner.entries.length,
    credits: sim.credits,
    conflicts: conflictPairs,
    warnings: sim.warnings.filter((w) => w.severity === 'warn').length,
    freeDays: planner.planner.preferences.freeDays,
    unscheduledCandidates: planner.planner.candidates.filter((key) => !scheduledKeys.has(key)).length,
    localClashFix: false,
  });

  // 桌機助理區泡泡顯示：小山狀態 / 剛套用的修改結果＋復原 / 預設招呼語
  const activeUndoLabel = planner.undoId !== null && planner.undoId !== toastGone ? planner.undoLabel : null;
  const dockStatus = dockNotice ?? activeUndoLabel;
  const canDockUndo = !dockNotice && Boolean(activeUndoLabel);

  const selectedCourse = selectedCourseKey ? courseByKey.get(selectedCourseKey) : undefined;
  const selectedManualCourse = !selectedCourse && selectedCourseKey ? planner.catalog.get(selectedCourseKey) : undefined;
  const creditsLabel = phase === 'res' || phase === 'add' ? '已選上＋不用登記' : '如果每門都有位子';
  // 還沒設系級／學制，或剛選好大學部系級但還沒排進任何必修課時，把系級起點卡留在「現在該做」讓學生按「全部排入」。
  // 只按了年級、還沒選系的也留著，不然框會整個消失、什麼都沒排。
  const needsClassStart = (!planner.profile.className && planner.profile.level !== 'graduate')
    || (Boolean(planner.profile.className) && planner.entries.length === 0);
  // 換學期後，之前排的課在舊學期裡：說一聲還在，並給得回去的路。
  const otherTerms = useMemo(() => {
    if (!ready) return [];
    if (data.term !== data.latest) return [{ term: data.latest, label: termText(data.latest), hint: '要選課的這個學期' }];
    const planned = new Set(plannedTerms(planner.data));
    return data.terms
      .filter(({ term }) => term !== data.latest && planned.has(term))
      .map(({ term }) => ({ term, label: termText(term), hint: '以前排的，只能看' }));
  }, [data, planner.data, ready]);
  const showTermNotice = !termNoticeGone && !oldTerm && otherTerms.length > 0 && planner.entries.length === 0;
  const switchTerm = (term: string) => {
    setWantedTerm(ready && term === data.latest ? null : term);
    setTermNoticeGone(true);
    setPhaseOverride(null);
    setSelectedSlotKey(null);
    setSelectedCourseKey(null);
    setPreviewCourses([]);
    setSlot(null);
    openPanel('now');
    // 手機一次只看得到一頁：看舊學期就是要看課表，直接翻到志願表。
    if (ready && term !== data.latest) setMobileView('timetable');
  };
  const previewNote = pickedCalendar?.isUpcomingPreview ? '選課季時程預覽（目前載入現行課程資料）' : undefined;

  const backButton = (
    <button
      type="button"
      className="-mt-2 mb-2 inline-flex min-h-11 items-center gap-0.5 text-sm font-bold text-mist-ink"
      onClick={() => openPanel('now')}
    >
      <ChevronLeft className="size-4.5" aria-hidden="true" />
      <span>現在該做</span>
    </button>
  );

  return (
    <BuddyProvider hub={buddyHub}>
      <div
        data-buddy-quiet={buddyQuiet ? 'true' : undefined}
        className="desktop-shell flex min-h-dvh flex-col max-md:pb-[calc(6.5rem+env(safe-area-inset-bottom))]"
      >
        <Header
          termLabel={ready ? data.label : data.status === 'loading' ? '載入中' : '—'}
          {...(fetchedAt ? { fetchedAt } : {})}
          {...(previewNote ? { previewNote } : {})}
          candidateCount={planner.planner.candidates.length}
          showGraduation={FEATURES.graduation}
          onGuide={() => setGuideOpen(true)}
          onSelectMore={handleMore}
          otherTerms={otherTerms}
          onSelectTerm={switchTerm}
        />

        <SeasonTimeline
          calendar={activeCalendar}
          activePhase={phase}
          todayLabel={todayLabel}
          todayIso={todayIso}
          onSelectPhase={handleSelectPhase}
        />

        {(data.status === 'error' || recordNotice || planner.notice || showTermNotice) && (
          <div className="mx-auto w-full max-w-[1600px] shrink-0 space-y-2 px-3 pt-2 md:px-6">
            {data.status === 'error' && (
              <p role="alert" className="well rounded-2xl px-4 py-2.5 text-sm text-coral-ink">
                課程資料暫時載入不了，請檢查網路後重新整理。已排的志願表仍保存在這台裝置。
              </p>
            )}
            {showTermNotice && ready && (
              <p role="status" className="well flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-4 py-2 text-sm">
                <span className="min-w-0 flex-1 basis-60">現在是 {data.label} 的課。你之前排的 {otherTerms[0]!.label} 還留著。</span>
                <button type="button" className="btn btn-sm min-h-11" onClick={() => switchTerm(otherTerms[0]!.term)}>看 {otherTerms[0]!.label}</button>
                <button type="button" className="btn btn-sm min-h-11" onClick={() => setTermNoticeGone(true)}>知道了</button>
              </p>
            )}
            {recordNotice && <p role="alert" className="well rounded-2xl px-4 py-2.5 text-sm">{recordNotice}</p>}
            {planner.notice && (
              <p role="alert" className="well flex items-center gap-3 rounded-2xl px-4 py-2 text-sm">
                <span className="flex-1">{planner.notice}</span>
                <button type="button" className="btn btn-sm min-h-11" onClick={planner.dismissNotice}>知道了</button>
              </p>
            )}
          </div>
        )}

        <main
          data-mobile-view={mobileView}
          className="mx-auto flex w-full max-w-[1600px] min-h-0 flex-1 flex-col gap-3 px-3 pt-2 pb-4 md:grid md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] md:gap-4 md:px-6 md:pt-2.5 md:pb-3"
        >
          {/* 左卡：小山助理區（桌機）＋我的志願表 */}
          <section
            aria-labelledby="wishlist-title"
            className={`relief min-h-0 flex-col overflow-y-auto p-3 ${mobileView === 'timetable' ? 'flex' : 'hidden md:flex'}`}
          >
            <AssistantDock
              thinking={aiBusy}
              statusMessage={dockStatus}
              onUndo={canDockUndo ? undoLast : null}
              onAsk={(text) => askXiaoshan(text)}
            />

            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <h2 id="wishlist-title" className="flex shrink-0 items-center gap-1.5 text-lg font-bold text-mist-ink">
                我的志願表<span aria-hidden="true" className="h-4.5 w-0.5 rounded bg-mist-ink/50" />
              </h2>
              <button
                type="button"
                className="btn btn-sm min-h-11 shrink-0 gap-1 px-2.5 text-xs"
                onClick={() => openPanel('more:cond')}
              >
                <GraduationCap className="size-4 text-mist-ink" aria-hidden="true" />
                <span>{identityLabel}</span>
              </button>
              <span className="tabular ml-auto hidden text-sm font-bold md:inline">
                {sim.credits} 學分
                <span className="ml-1 text-xs font-normal text-base-content/75">
                  {creditsLabel}
                </span>
              </span>
            </div>

            {mainPlanId && planner.planner.activePlanId !== mainPlanId && (
              <div className="mb-1.5">
                <PlanDiffLine plans={planner.planner.plans} activePlanId={planner.planner.activePlanId} catalog={planner.catalog} />
              </div>
            )}

            <WishlistTimetable
              entries={planner.entries}
              profile={planner.profile}
              rules={RULES}
              phase={phase}
              conflicts={wishlistConflicts}
              termLabel={termLabel}
              selectedKey={panel === 'slot' ? selectedSlotKey : panel === 'course' ? selectedCourseKey : null}
              previewCourses={previewCourses}
              flashKeys={flashKeys}
              freeDays={planner.planner.preferences.freeDays}
              {...(planner.planner.preferences.noEarly ? { noEarly: true } : {})}
              lead={phone ? (
                <span className="tabular text-sm font-bold leading-tight md:hidden">
                  {sim.credits} 學分
                  <span className="block text-xs font-normal text-base-content/75">{creditsLabel}</span>
                </span>
              ) : undefined}
              onSelectSlot={selectSlot}
              onFindSlot={findSlotAt}
              onFindStretch={(day, stretch) => findInSlot({ day, period: stretch.codes[0] ?? '1', start: stretch.start, end: stretch.end, codes: stretch.codes, anyPeriod: true, defaultScope: 'all' })}
            />
          </section>

          {/* 右欄：桌機三分頁「現在該做／找課／問小山」＋可內捲面板 */}
          <aside className={`min-h-0 flex-col gap-3 ${mobileView !== 'timetable' ? 'flex flex-1' : 'hidden md:flex'}`}>
            <div role="tablist" aria-label="右側工作區" className="relief hidden shrink-0 gap-1.5 p-1.5 md:flex">
              {([['now', '現在該做'], ['search', '找課'], ['shan', '問小山']] as const).map(([id, label]) => {
                const selected = panel === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`btn btn-sm min-h-11 flex-1 justify-center text-sm ${selected ? 'tab-selected text-mist-ink' : ''}`}
                    onClick={() => openPanel(id)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <section
              ref={panelScrollRef}
              aria-label="工作面板"
              className="relief min-h-0 flex-1 overflow-y-auto p-4 max-md:overflow-visible max-md:p-3"
            >
              {panel === 'now' && (
                <NowPanel
                  phase={phase}
                  calendar={activeCalendar}
                  entries={planner.entries}
                  courses={courses}
                  profile={planner.profile}
                  rules={RULES}
                  termLabel={termLabel}
                  {...(oldTerm && ready ? { readOnlyTerm: oldTerm, onBackToLatest: () => switchTerm(data.latest) } : {})}
                  {...(planner.profile.className ? { onAddRequired: addRequired } : {})}
                  differsFromLayered={differsFromLayered}
                  startCard={ready && needsClassStart ? (
                    <ClassBar
                      inputRef={classInputRef}
                      courses={courses}
                      profile={planner.profile}
                      onProfile={planner.setProfile}
                      entries={planner.entries}
                      preferences={planner.planner.preferences}
                      suggested={suggestedClass}
                      onAddCourses={addMultipleCourses}
                      onSearch={(text) => { setQuery(text); openPanel('search'); }}
                    />
                  ) : undefined}
                  onOpenOrder={() => openPanel('order')}
                  onOpenSearch={() => openPanel('search')}
                  onRelayer={relayerWishlist}
                  onAskAi={(prompt) => askXiaoshan(prompt)}
                  onChangePhase={handleSelectPhase}
                  onMarkStage1={markStage1}
                  onMarkFinal={markFinal}
                  onCopyList={(stage, text, count) => { void copyRegistrationList(stage, text, count); }}
                  onShareList={(stage, text) => { void shareRegistrationList(stage, text); }}
                  onFindSlotForCourse={findSlotForCourse}
                  onOpenCourse={openCourseByKey}
                  onOpenSlot={selectSlot}
                  onOpenScreenshot={() => askXiaoshan('', 'screenshot')}
                />
              )}

              {panel === 'order' && (
                <OrderPanel
                  entries={planner.entries}
                  profile={planner.profile}
                  rules={RULES}
                  termLabel={termLabel}
                  onBack={() => openPanel('now')}
                  onMove={moveWishlistByIndex}
                  onRelayer={relayerWishlist}
                  onOpenCourse={openCourseByKey}
                />
              )}

              {panel === 'slot' && selectedSlotKey && (
                <SlotPanel
                  selectedKey={selectedSlotKey}
                  entries={planner.entries}
                  courses={courses}
                  profile={planner.profile}
                  rules={RULES}
                  termLabel={termLabel}
                  insightsMap={insightsMap}
                  aiInsightsMap={aiInsightsMap}
                  onBack={() => openPanel('now')}
                  onPromote={promoteBackup}
                  onRemove={removeFromWishlist}
                  onAddBackup={addCourseLayered}
                  onOpenCourse={openCourseByKey}
                  onAskAi={(prompt) => askXiaoshan(prompt)}
                  onSearchMore={(day, code) => findSlotAt(day, code)}
                />
              )}

              {panel === 'course' && selectedCourse && (
                <CourseCardPanel
                  course={selectedCourse}
                  calendar={activeCalendar}
                  allCourses={courses}
                  entries={planner.entries}
                  candidateKeys={candidateKeys}
                  profile={planner.profile}
                  rules={RULES}
                  termLabel={termLabel}
                  {...(insightsMap.get(selectedCourse.code) ? { syllabusInsights: insightsMap.get(selectedCourse.code)! } : {})}
                  {...(aiInsightsMap.get(selectedCourse.code) ? { aiSummary: aiInsightsMap.get(selectedCourse.code)! } : {})}
                  onBack={() => openPanel('now')}
                  onAdd={addCourseLayered}
                  onRemove={removeFromWishlist}
                  onToggleCandidate={toggleCandidate}
                  onAskAi={(prompt) => askXiaoshan(prompt)}
                />
              )}

              {panel === 'course' && !selectedCourse && selectedManualCourse && (
                <div className="space-y-3">
                  {backButton}
                  <h3 tabIndex={-1} className="text-lg font-bold outline-none">{selectedManualCourse.title}</h3>
                  <p className="tabular text-sm text-base-content/80">
                    {[
                      candidateScheduleSummary(selectedManualCourse, DAY_LABELS, undefined, { clock: true }) || '無固定時段',
                      formatCredits(selectedManualCourse.credits),
                      '自訂行程',
                    ].join('・')}
                  </p>
                  {selectedManualCourse.restrictionText && (
                    <p className="well rounded-xl px-3 py-2 text-xs leading-relaxed text-base-content/85">
                      {selectedManualCourse.restrictionText}
                    </p>
                  )}
                  <div className="pt-1">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm min-h-11 text-sm"
                      onClick={() => removeFromWishlist(selectedManualCourse.key)}
                    >
                      移出志願表
                    </button>
                  </div>
                </div>
              )}

              {panel === 'course' && !selectedCourse && !selectedManualCourse && (
                <div className="space-y-3">
                  {backButton}
                  <div className="well rounded-2xl p-3 text-sm text-base-content/80">
                    找不到這門課的資料，請回到「現在該做」重新挑選。
                  </div>
                </div>
              )}

              {/* 找課保持掛載，切分頁不丟關鍵字與篩選條件；放視覺隱藏標題供切換面板時承接鍵盤焦點 */}
              <div hidden={panel !== 'search'} className="flex h-full min-h-0 flex-col">
                <h3 tabIndex={-1} className="sr-only outline-none">找課</h3>
                {phone && (
                  <div className="mb-2 md:hidden">
                    <WeekStrip entries={planner.entries} conflicts={wishlistConflicts} newKeys={planner.newKeys} onOpen={() => setMobileView('timetable')} />
                  </div>
                )}
                {ready ? (
                  <SearchPanel
                    courses={courses}
                    query={query}
                    onQuery={setQuery}
                    searchRef={searchRef}
                    scheduledKeys={scheduledKeys}
                    candidateKeys={candidateKeys}
                    onAdd={addCourseLayered}
                    onRemove={(course) => removeFromWishlist(keyOf(course))}
                    onCandidate={toggleCandidate}
                    clashesOf={clashesOf}
                    slot={slot}
                    {...(planner.profile.level ? { defaultDegree: planner.profile.level } : {})}
                    preferences={planner.planner.preferences}
                    onPreferences={(change) => applyChange([{ type: 'setPreference', ...change }], '已更新偏好')}
                    {...(identityClass ? { identityDepartment: identityClass.department } : {})}
                    {...(gapCategories.length ? { priorityCategories: gapCategories } : {})}
                    {...(passedAs ? { passedAs } : {})}
                    {...(insightsMap.size > 0 ? { insightsMap } : {})}
                    {...(aiInsightsMap.size > 0 ? { aiInsightsMap } : {})}
                    profile={planner.profile}
                    onOpenCourse={(course) => openCourseByKey(keyOf(course))}
                    onAskAi={(prompt) => askXiaoshan(prompt)}
                  />
                ) : (
                  <p className="p-4 text-sm text-base-content/80">
                    {data.status === 'loading' ? '正在載入課程資料…' : '課程資料載入失敗。'}
                  </p>
                )}
              </div>

              {/* 問小山保持掛載，切分頁不丟對話紀錄與金鑰 */}
              <div hidden={panel !== 'shan'} className="flex h-full min-h-0 flex-col">
                <AiPanel
                  key={`ai-${generation}`}
                  wishlistMode
                  client={ai}
                  term={ready ? data.term : ''}
                  termLabel={termLabel}
                  planner={planner.planner}
                  profile={planner.profile}
                  catalog={planner.catalog}
                  courses={courses}
                  ready={ready}
                  briefing={briefing}
                  {...(insightsMap.size > 0 ? { insightsMap } : {})}
                  {...(aiInsightsMap.size > 0 ? { aiInsightsMap } : {})}
                  rules={RULES}
                  previewResetKey={phase}
                  externalAsk={externalAsk}
                  onPreviewCourses={(nextPreview, saySummary) => {
                    setPreviewCourses(nextPreview);
                    if (saySummary !== undefined) setDockNotice(saySummary);
                  }}
                  onBusyChange={setAiBusy}
                  onAppliedKeys={handleAppliedKeys}
                  onShowTimetable={() => setMobileView('timetable')}
                  onUndo={undoLast}
                  undoLabel={planner.undoLabel}
                  undone={undone}
                  onLocalAsk={(ask) => {
                    if (ask.kind === 'candidates') openPanel('more:candidates');
                    else {
                      findInSlot(slotForAsk(ask));
                      if (!phone) setTimeout(() => searchRef.current?.focus(), 0);
                    }
                  }}
                  visible={panel === 'shan'}
                  {...(maximumCredits !== undefined ? { maximumCredits } : {})}
                  onApply={(changes, label, replaceOldestAutoBackup) => planner.applyAi(changes, label, {
                    ...aiContext,
                    ...(replaceOldestAutoBackup ? { replaceOldestAutoBackup } : {}),
                  })}
                  onPreview={(changes) => planner.previewAi(changes, aiContext)}
                />
              </div>

              {panel === 'more:plans' && (
                <div className="space-y-3">
                  {backButton}
                  <h3 tabIndex={-1} className="text-lg font-bold outline-none">另一份志願表</h3>
                  <p className="text-sm text-base-content/75">想比較兩種排法時用；AI 大改動前會建立「自動保存的上一版」也在這裡。</p>
                  <PlanBar
                    plans={planner.planner.plans}
                    activePlanId={planner.planner.activePlanId}
                    credits={sim.credits}
                    catalog={planner.catalog}
                    limits={limits}
                    onSwitch={(planId) => applyChange([{ type: 'switchPlan', planId }], `已切換到「${planner.planner.plans.find(({ id }) => id === planId)?.name ?? '方案'}」`)}
                    onCreate={() => {
                      const name = `志願表 ${planner.planner.plans.filter(({ auto }) => !auto).length + 1}`;
                      applyChange([{ type: 'createPlan', name }], `已另存「${name}」`);
                    }}
                  />
                </div>
              )}

              {panel === 'more:candidates' && (
                <div className="space-y-2">
                  {backButton}
                  <h3 tabIndex={-1} className="text-lg font-bold outline-none">候選清單</h3>
                  <CandidatesPanel
                    candidates={planner.planner.candidates}
                    catalog={planner.catalog}
                    scheduledKeys={scheduledKeys}
                    clashesOf={clashesOfCourse}
                    onAdd={(key) => {
                      const full = courseByKey.get(key);
                      if (full) addCourseLayered(full);
                      else courseChange('add', [{ type: 'addToSchedule', key }], `已加入「${titleOf(key)}」`);
                    }}
                    onRemove={(key) => removeCandidate(key, titleOf(key))}
                    onStartSearch={() => openPanel('search')}
                  />
                </div>
              )}

              {panel === 'more:grad' && FEATURES.graduation && (
                <div className="space-y-2">
                  {backButton}
                  <h3 tabIndex={-1} className="text-lg font-bold outline-none">畢業還缺什麼</h3>
                  {ready && (
                    <GraduationPanel
                      key={`graduation-${generation}`}
                      courses={courses}
                      record={record}
                      onRecord={importRecord}
                      candidateKeys={candidateKeys}
                      scheduledKeys={scheduledKeys}
                      profile={planner.profile}
                      credits={sim.credits}
                      onCandidate={toggleCandidate}
                      onProfile={planner.setProfile}
                      fill={fillContext}
                      {...(identityClass ? { department: identityClass.department } : {})}
                      onAddGapCourses={addMultipleCourses}
                    />
                  )}
                </div>
              )}

              {panel === 'more:export' && (
                <div className="space-y-2">
                  {backButton}
                  <h3 tabIndex={-1} className="text-lg font-bold outline-none">匯出與資料</h3>
                  {ready && (
                    <DataPanel
                      visible
                      entries={planner.entries}
                      data={planner.data}
                      term={data.term}
                      termLabel={data.label}
                      terms={data.terms.map(({ term }) => term)}
                      termCourses={{ ...otherTermCourses, [data.term]: courses }}
                      registration={{ phase, profile: planner.profile, rules: RULES, closed: phase === 'add' && Boolean(activeCalendar?.phases.find(({ id }) => id === 'add')?.closed) }}
                      {...(oldTerm ? { readOnlyTerm: oldTerm, onBackToLatest: () => switchTerm(data.latest) } : {})}
                      {...(fetchedAt ? { fetchedAt } : {})}
                      onReplace={planner.replaceData}
                      onClear={() => {
                        planner.clearAll();
                        setRecord(null);
                        ai.removeKey();
                        buddyHub.setQuiet(false);
                        setPreviewCourses([]);
                        setDockNotice(null);
                        try { storageRef.current!.setItem(ORB_POSITION_KEY, ''); } catch { /* ignore */ }
                        void clearBrowserCaches();
                        setGeneration((value) => value + 1);
                      }}
                      canRestoreImport={planner.canRestoreImport}
                      onRestoreImport={planner.restoreBeforeImport}
                      planName={planner.activePlan.name}
                      plans={copyPlans}
                      minimumSource={minimumSource}
                      {...(mainPlanId ? { mainPlanId } : {})}
                      activePlanId={planner.planner.activePlanId}
                      {...(planner.profile.className ? { className: planner.profile.className } : {})}
                      limits={limits}
                      onBackToTimetable={() => setMobileView('timetable')}
                      onWallpaper={() => {
                        void renderWallpaper(wallpaperLayout(planner.entries, data.label)).then((blob) => {
                          const url = URL.createObjectURL(blob);
                          const link = document.createElement('a');
                          link.href = url;
                          link.download = `campusward-${data.term}-志願表.png`;
                          link.click();
                          URL.revokeObjectURL(url);
                        });
                      }}
                    />
                  )}
                </div>
              )}

              {panel === 'more:cond' && (
                <div className="space-y-3">
                  {backButton}
                  <h3 tabIndex={-1} className="text-lg font-bold outline-none">我的條件</h3>
                  {ready && (
                    <ClassBar
                      inputRef={classInputRef}
                      courses={courses}
                      profile={planner.profile}
                      onProfile={planner.setProfile}
                      entries={planner.entries}
                      preferences={planner.planner.preferences}
                      suggested={suggestedClass}
                      onAddCourses={addMultipleCourses}
                      onSearch={(text) => { setQuery(text); openPanel('search'); }}
                    />
                  )}
                  <ConditionsPanel
                    profile={planner.profile}
                    courses={conditionCourses}
                    entries={planner.entries}
                    preferences={planner.planner.preferences}
                    onProfile={planner.setProfile}
                    onPreferences={(change) => applyChange([{ type: 'setPreference', ...change }], '已更新偏好')}
                    record={record}
                    onRecord={importRecord}
                    allCourses={courses}
                    {...(FEATURES.graduation ? { onShowRecordHelp: () => openPanel('more:grad') } : {})}
                  />
                </div>
              )}
            </section>
          </aside>
        </main>

        <ConfirmDialog
          open={pendingBackup !== null}
          title="自動保存的上一版已滿"
          message={`大改動前會自動保存上一版，但目前已滿。要刪掉最舊的 ${pendingBackup?.replace ?? 1} 份再繼續嗎？`}
          confirmLabel={`刪掉最舊的 ${pendingBackup?.replace ?? 1} 份並繼續`}
          onConfirm={() => {
            if (pendingBackup) {
              pendingBackup.settle(outcomeOf(planner.apply(pendingBackup.changes, pendingBackup.label, { ...pendingBackup.options, replaceOldestAutoBackup: true })));
            }
            setPendingBackup(null);
          }}
          onCancel={() => {
            pendingBackup?.settle({ status: 'cancelled' });
            setPendingBackup(null);
          }}
        />

        {/* 桌機改動結果由小山泡泡說明並附復原；手機保留底部復原提示條（左右 12px，在底列上方） */}
        {phone && (
          <UndoToast
            label={mobileNotice ?? activeUndoLabel}
            changeId={planner.undoId}
            onUndo={undoLast}
            onExpire={expireToast}
            onClose={closeToast}
            error={changeError}
            onDismissError={() => setChangeError('')}
          />
        )}
        {!phone && changeError && (
          <UndoToast
            label={null}
            changeId={planner.undoId}
            onUndo={undoLast}
            onExpire={expireToast}
            error={changeError}
            onDismissError={() => setChangeError('')}
          />
        )}

        <MobileNav
          view={mobileView}
          onView={(next) => {
            setMobileView(next);
            window.scrollTo?.({ top: 0 });
            if (next === 'now') setPanel('now');
            else if (next === 'search') setPanel('search');
            else if (next === 'shan') setPanel('shan');
          }}
          reminder={wishlistConflicts.length > 0 ? `有 ${wishlistConflicts.length} 個需要注意的衝堂` : null}
        />

        <Guide open={guideOpen} onClose={() => setGuideOpen(false)} />
      </div>
    </BuddyProvider>
  );
}
