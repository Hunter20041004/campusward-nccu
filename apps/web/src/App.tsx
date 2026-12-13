import {
  candidateScheduleSummary,
  checkEnrollmentRules,
  classOptions,
  clearStudentRecord,
  creditLimits,
  findClashes,
  findOtherSections,
  findRetakes,
  freeStretch,
  gapGeneralEducation,
  loadStudentRecord,
  lostCourseReplacements,
  offeredClassName,
  parseClassName,
  suggestSectionSwap,
  passedAs as passedCourseTitle,
  RECORD_KEY,
  STORAGE_KEY,
  parseEnrollmentRules,
  periodsForRange,
  PLAN_LIMITS,
  saveStudentRecord,
  toScheduleCourse,
  type ApplyOptions,
  type Change,
  type Course,
  type FillContext,
  type FillPlan,
  type IdentityProfile,
  type ScheduleCourse,
  type StorageLike,
  type StudentRecord,
} from '@campusward/engine';
import enrollmentRules from '../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { CalendarDays, ChevronDown, ClipboardCopy, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Header } from './components/Header.tsx';
import { MobileNav, type MobileView } from './components/MobileNav.tsx';
import { AiPanel } from './components/AiPanel.tsx';
import { CandidatesPanel } from './components/CandidatesPanel.tsx';
import { ConditionsPanel } from './components/ConditionsPanel.tsx';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { DataPanel } from './components/DataPanel.tsx';
import { GraduationPanel } from './components/GraduationPanel.tsx';
import { isSampleGraduationRecord } from './data/sampleGraduation.ts';
import { PlanBar, PlanDiffLine } from './components/PlanBar.tsx';
import { RulesPanel } from './components/RulesPanel.tsx';
import { SearchPanel, type SearchSlot } from './components/SearchPanel.tsx';
import { ToolRail, TOOLS, type Tool } from './components/ToolRail.tsx';
import { Guide } from './components/Guide.tsx';
import { FloatingOrb } from './components/FloatingOrb.tsx';
import { BuddyProvider } from './buddy/BuddyContext.tsx';
import { createBuddyHub, type BuddyHub, type CourseChange } from './buddy/hub.ts';
import { usePhone } from './hooks/usePhone.ts';
import { ORB_POSITION_KEY } from './buddy/orbPosition.ts';
import { buildBriefing, slotForAsk } from './ai/briefing.ts';
import { Timetable } from './components/Timetable.tsx';
import { ClassBar } from './components/ClassBar.tsx';
import { FillPlanner } from './components/FillPlanner.tsx';
import type { ClashFix } from './components/ClashFix.ts';
import { outcomeMessage, type ChangeOutcome } from './components/ChangeOutcome.ts';
import { UndoToast } from './components/UndoToast.tsx';
import { WeekStrip } from './components/WeekStrip.tsx';
import { ResultMarker } from './components/ResultMarker.tsx';
import { gemini } from './ai/session.ts';
import { FEATURES } from './features.ts';
import type { GeminiClient } from './ai/gemini.ts';
import { browserStorage, clearBrowserCaches } from './data/browserStorage.ts';
import { httpCatalogSource, type CatalogSource } from './data/catalog.ts';
import { useCatalog } from './data/useCatalog.ts';
import { DAY_LABELS } from './components/labels.ts';
import { usePlanner } from './data/usePlanner.ts';
import { renderWallpaper, wallpaperLayout } from './data/wallpaper.ts';

/** 小山的衝堂提醒按掉後記住是哪一組衝堂（設計：同一組衝堂只提醒一次）；清除本機資料時一併清掉。 */
const NUDGE_KEY = 'campusward:v1:nudge-dismissed';

// 手機一次只顯示一個區塊（搜課或右側工具）；桌機三欄同時顯示。
const mobileOnly = (visible: boolean) => (visible ? 'flex' : 'hidden md:flex');

const NO_COURSES: readonly Course[] = [];

/** 畢業缺口缺的通識類別（補通識時排前面）。 */
function gapCategoriesFor(record: StudentRecord | null, catalog: readonly ScheduleCourse[]): string[] {
  if (!record) return [];
  const categories = [...new Set(catalog.map(({ official }) => official?.generalEducation ?? '').filter(Boolean))];
  return gapGeneralEducation(record.audit.gaps, categories);
}
const RULES = parseEnrollmentRules(enrollmentRules);

export function App({ catalog = httpCatalogSource, storage, ai = gemini, guide = false, buddyHub: givenHub }: { catalog?: CatalogSource; storage?: StorageLike; ai?: GeminiClient; guide?: boolean; buddyHub?: BuddyHub }) {
  const data = useCatalog(catalog);
  const storageRef = useRef<StorageLike | null>(storage ?? null);
  if (!storageRef.current) storageRef.current = browserStorage();
  const ready = data.status === 'ready';
  const courses = ready ? data.courses : NO_COURSES;
  const classList = useMemo(() => classOptions(courses), [courses]);
  // 載入前以空學期代碼呼叫：不讀寫任何學期，版面只有一份，載入前後不會重建。
  const planner = usePlanner({ term: ready ? data.term : '', courses, storage: storageRef.current });
  // 小山（AI 小助手）跟著常發生的事反應：加課、移出、候選、復原、打字、等 AI（docs/design 小助手一節）。
  const [buddyHub] = useState(() => givenHub ?? createBuddyHub({ storage: storageRef.current! }));
  // 加課要等課表更新後才知道有沒有衝堂：記下加之前的衝堂數，課表變了再告訴小山。
  const conflictsBeforeAdd = useRef<number | null>(null);
  useEffect(() => {
    if (conflictsBeforeAdd.current === null) return;
    buddyHub.changed('add', { conflict: planner.conflicts.length > conflictsBeforeAdd.current });
    conflictsBeforeAdd.current = null;
  }, [buddyHub, planner.conflicts.length, planner.entries.length]);
  const [query, setQuery] = useState('');
  const [tool, setTool] = useState<Tool>('search');
  const [mobileView, setMobileView] = useState<MobileView>('timetable');
  // 預設不跳全螢幕強制蓋板，讓空課表內的三選一起點條直接引導；右上角「?」隨時可開完整導覽與圖例。
  const [guideOpen, setGuideOpen] = useState(guide);
  // 全人系統資料：匯入一次、各功能共用，存在這台瀏覽器（不送 AI、不進匯出檔）。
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
  // 匯入全人系統資料：身分（系級、學制、年級、加修學系）直接帶入，提示列可以復原（易用性審查第 6 名，取代「套用到我的條件」）。
  const importRecord = (next: StudentRecord | null) => {
    setRecord(next);
    if (!next || isSampleGraduationRecord(next)) return;
    const suggested = next.suggestedProfile;
    // 系級只收本學期系級選單裡有的值；研究所或對不到的系級就清掉原本的（不留「研究所＋資訊二」這種矛盾的身分）。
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
  // 另一個分頁清除或重新匯入修課資料時跟著更新（共用電腦上清除後，其他分頁也不能還顯示）。
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== RECORD_KEY && event.key !== STORAGE_KEY) return;
      setRecordState(storageRef.current ? loadStudentRecord(storageRef.current) : null);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const closeGuide = () => setGuideOpen(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const toolTitleRef = useRef<HTMLHeadingElement>(null);
  const classInputRef = useRef<HTMLInputElement>(null);
  const scheduledKeys = useMemo(() => new Set(planner.activePlan.items.map(({ key }) => key)), [planner.activePlan.items]);
  const candidateKeys = useMemo(() => new Set(planner.planner.candidates), [planner.planner.candidates]);
  const keyOf = (course: Course) => toScheduleCourse(course).key;
  // 還沒到學分下限不在排課時提醒（排到一半本來就不到，2026-11-18 使用者決定）；完整說明與出處留到複製課號時。
  const reminders = useMemo(() => checkEnrollmentRules(planner.entries, planner.profile, RULES).filter(({ id }) => id !== 'credit-minimum'), [planner.entries, planner.profile]);
  const minimumSource = `選課須知 ${RULES.version} 版 ${RULES.sources['credit-minimum']}`;
  // 課表下方的「複製課號」：切到匯出與資料並打開預覽。
  const [copyRequest, setCopyRequest] = useState(0);
  const retakes = useMemo(() => (record ? findRetakes(record, planner.entries).map((retake) => ({
    key: retake.key,
    message: `「${planner.catalog.get(retake.key)?.title ?? retake.key}」與你已通過的「${retake.passedTitle}」${retake.reason === 'code' ? '課號前六碼相同' : '同名'}，可能是重複修習，學分通常不計入畢業學分。`,
  })) : []), [planner.catalog, planner.entries, record]);
  // 搜課結果標示「已修過」：和重修提醒同一套比對（全學年課的另一學期不算）。
  const passedAs = useMemo(() => (record ? (course: Course) => passedCourseTitle(record, toScheduleCourse(course)) : undefined), [record]);
  const titleOf = (key: string) => planner.catalog.get(key)?.title ?? '課程';
  // 搜課結果與候選清單標示「與某課衝堂」：用引擎同一套衝堂判斷，對目前方案算；同一份課表只算一次。
  const clashesOfCourse = useMemo(() => {
    const cache = new Map<string, string[]>();
    return (course: ScheduleCourse) => {
      let titles = cache.get(course.key);
      if (!titles) {
        titles = findClashes(planner.entries, course).map((clash) => planner.catalog.get(clash)?.title ?? '課程');
        cache.set(course.key, titles);
      }
      return titles;
    };
  }, [planner.catalog, planner.entries]);
  const clashesOf = useMemo(() => (course: Course) => {
    const key = toScheduleCourse(course).key;
    return clashesOfCourse(planner.catalog.get(key) ?? toScheduleCourse(course));
  }, [clashesOfCourse, planner.catalog]);
  // 課表面板：完整課程資料（老師、教室、課綱）與「換一班」。
  const courseByKey = useMemo(() => new Map(courses.map((course) => [toScheduleCourse(course).key, course])), [courses]);
  const otherSections = (key: string) => findOtherSections(planner.entries, key, planner.catalog.values());
  const swapSection = (fromKey: string, toKey: string) => {
    const to = planner.catalog.get(toKey);
    if (!to) return;
    const when = to.meetings.length ? candidateScheduleSummary(to, DAY_LABELS) : '時間未定';
    courseChange('add', [{ type: 'removeFromSchedule', key: fromKey }, { type: 'addToSchedule', key: toKey }], `已把「${titleOf(fromKey)}」換成${to.teacher ?? ''} ${when} 那一班`);
  };
  // 衝堂的本機解法（易用性審查第 4 名）：只有一班可換就直接換，好幾班就打開課卡讓學生挑；不用金鑰、不經 AI。
  const openCourseCard = (key: string) => {
    showTimetable();
    setCardFocus((previous) => ({ key, nonce: (previous?.nonce ?? 0) + 1 }));
  };
  const clashFixFor = (keys: readonly string[]): ClashFix | null => {
    const swap = suggestSectionSwap(planner.entries, keys, planner.catalog.values());
    if (!swap) return null;
    const title = titleOf(swap.key);
    const [only] = swap.sections;
    if (swap.sections.length === 1 && only) {
      const when = only.meetings.length ? candidateScheduleSummary(only, DAY_LABELS) : '時間未定';
      return { label: `換到${when} 那班`, description: `把「${title}」換到${when} 那班`, onClick: () => swapSection(swap.key, only.key) };
    }
    return { label: `換一班（${swap.sections.length}）`, description: `換一班（${swap.sections.length}）：看「${title}」其他班`, onClick: () => openCourseCard(swap.key) };
  };
  const otherKeys = (key: string) => [...new Set(planner.conflicts
    .filter(({ courseKeys }) => courseKeys.includes(key))
    .flatMap(({ courseKeys }) => courseKeys)
    .filter((other) => other !== key))];
  // 加入會衝堂的課：提示條旁放換班按鈕；提示換成別的修改就不再顯示。
  const [addedClash, setAddedClash] = useState<{ key: string; label: string } | null>(null);
  const toastClashKeys = addedClash && planner.undoLabel === addedClash.label ? otherKeys(addedClash.key) : [];
  const toastAction = addedClash && toastClashKeys.length ? clashFixFor([addedClash.key, ...toastClashKeys]) : null;
  const quoted = (titles: readonly string[]) => titles.map((title) => `「${title}」`).join('、');
  const addLabelFor = (course: ScheduleCourse) => {
    const clashes = clashesOfCourse(course);
    return `已加入「${course.title}」${clashes.length ? `，與${quoted(clashes)}衝堂` : ''}`;
  };
  const addOne = (key: string) => {
    const course = planner.catalog.get(key);
    if (!course) return;
    const label = addLabelFor(course);
    setAddedClash(clashesOfCourse(course).length ? { key, label } : null);
    courseChange('add', [{ type: 'addToSchedule', key }], label);
  };
  // 移出候選也會從自己的其他方案移出（與引擎 removeCandidate 一致）；鎖定的課不移。
  const removeCandidate = (key: string, title: string) => {
    const ownPlans = planner.planner.plans.filter(({ auto }) => !auto);
    const locked = ownPlans.find(({ items }) => items.some((item) => item.key === key && item.locked));
    const inPlans = ownPlans.filter(({ items }) => items.some((item) => item.key === key));
    const current = inPlans.find(({ id }) => id === planner.planner.activePlanId);
    const others = inPlans.filter(({ id }) => id !== planner.planner.activePlanId);
    // 引擎會把這門課從所有自己的方案移出，目前這份課表也包括在內：提示要講清楚。
    const where = [current ? `目前的課表「${current.name}」` : '', others.length ? quoted(others.map(({ name }) => name)) : ''].filter(Boolean).join('和');
    const label = locked
      ? `「${title}」在「${locked.name}」已鎖定，先解鎖才能移出候選`
      : `已移出候選「${title}」${where ? `，也從${where}移出` : ''}`;
    courseChange('candidate', [{ type: 'removeCandidate', key }], label);
  };
  // 愛心可以切換：已在候選就移出。
  const toggleCandidate = (course: Course) => {
    const key = keyOf(course);
    if (!candidateKeys.has(key)) {
      courseChange('candidate', [{ type: 'addCandidate', key }], `已放進候選「${course.title}」`);
      return;
    }
    removeCandidate(key, course.title);
  };
  const [slot, setSlot] = useState<SearchSlot | null>(null);
  /** 空堂找課：帶時段到搜課頁；手機換到搜課頁時從頂端開始，先看到空堂和「通識／本系／全部」。 */
  const findInSlot = (next: Omit<SearchSlot, 'nonce'>) => {
    setSlot((previous) => ({ ...next, nonce: (previous?.nonce ?? 0) + 1 }));
    showTool('search');
    if (typeof matchMedia === 'function' && !matchMedia('(min-width: 768px)').matches) window.scrollTo?.({ top: 0 });
  };
  // 點到的空格延伸成整段連續空堂，只列碰到那一節、完全排得進去的課。
  const findSlotAt = (day: number, period: string, exclude?: readonly string[]) => {
    const stretch = freeStretch(planner.entries, day, period);
    findInSlot({ day, period, ...(stretch ? { start: stretch.start, end: stretch.end, codes: stretch.codes } : {}), ...(exclude?.length ? { exclude } : {}) });
  };
  // 自動備案滿了要先問；settle 在學生按下確認或取消後回報結果（面板等這個結果才往下走）。
  const [pendingBackup, setPendingBackup] = useState<{ changes: Change[]; label: string; options?: ApplyOptions; replace: number; settle: (outcome: ChangeOutcome) => void } | null>(null);
  // 沒有套用的修改（例：方案已滿 25 個）：在提示條的位置講原因，不悄悄沒反應。
  const [changeError, setChangeError] = useState('');
  const outcomeOf = (result: ReturnType<typeof planner.apply>): ChangeOutcome => {
    if (result.status === 'applied') return { status: 'applied' };
    return { status: 'rejected', errors: result.status === 'rejected' ? result.errors : [] };
  };
  // 清除本機資料後換掉這個值，讓 AI 面板與畢業缺口重新掛載（金鑰、勾選、匯入的修課資料都歸零）。
  const [generation, setGeneration] = useState(0);
  // 大改動前會自動備份；備份滿了先問，不悄悄蓋掉最舊的一份（設計 6.1）。
  // settle 收到最後的結果（套用、被拒絕、或在確認視窗按了取消）；沒給 settle 時被拒絕就在提示條說明原因。
  const applyChange = (changes: Change[], label: string, options?: ApplyOptions, settle?: (outcome: ChangeOutcome) => void) => {
    const finish = (outcome: ChangeOutcome) => {
      setChangeError(outcome.status === 'rejected' && !settle ? outcomeMessage(outcome) : '');
      settle?.(outcome);
    };
    const result = planner.apply(changes, label, options);
    if (result.status === 'needsConfirmation') setPendingBackup({ changes, label, ...(options ? { options } : {}), replace: result.replace, settle: finish });
    else finish(outcomeOf(result));
  };
  // 復原（底部提示或 AI 回覆卡）：記下復原的是哪一次，讓對話裡那張卡跟著標成已復原。
  const [undone, setUndone] = useState<{ label: string; count: number } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  // 提示條 15 秒後收起。手動修改的復原跟著過期；AI 的修改只收提示條，回覆卡上的復原留到下一次改課表（2026-11-18 使用者核可）。
  const [toastGone, setToastGone] = useState<number | null>(null);
  const undoNow = useRef({ lasting: planner.undoLasting, id: planner.undoId, clear: planner.clearUndo });
  undoNow.current = { lasting: planner.undoLasting, id: planner.undoId, clear: planner.clearUndo };
  const expireToast = useCallback(() => {
    if (undoNow.current.lasting) setToastGone(undoNow.current.id);
    else undoNow.current.clear();
  }, []);
  // 手動按「關閉」：只收起這次的提示條，復原留著（不像 15 秒到了那樣丟掉）。
  const closeToast = () => setToastGone(planner.undoId);
  // 手機上小山的對話貼到底列：開著時提示條會壓在輸入框上，所以先不跳（回覆卡上有「復原」），關掉對話再出現。
  const phone = usePhone();
  const [cardOpen, setCardOpen] = useState(false);
  // 桌機的課程面板放在右欄（易用性審查 #7）：點課、換班時課表不動。小山開著時右欄被它佔住，先收起來讓面板出來（對話內容保留）。
  const [detailsHost, setDetailsHost] = useState<HTMLDivElement | null>(null);
  // 桌機的「幫我排滿」也打開在右欄（易用性審查 #15c）：課表 1–8 節不被擠出畫面。
  const [fillHost, setFillHost] = useState<HTMLDivElement | null>(null);
  const onCourseSelect = useCallback((key: string | null) => {
    setCardOpen(key !== null);
    if (key !== null && !phone) setAiOpen(false);
  }, [phone]);
  const [menuOpen, setMenuOpen] = useState(false);
  // 手機課表（2026-11-18 改版，使用者看過對照圖核可）：課表貼齊螢幕、一直在第一屏。系級・方案・學分是一行摘要，
  // 點了從下面滑出「排課工具」面板（系級、方案、幫我排滿、標記選課結果）。課表還是空的時候，最上面先放系級這一張卡。
  const [phoneToolsOpen, setPhoneToolsOpen] = useState(false);
  // 手機：小山面板、課程小卡、「更多」選單或排課工具面板開著時（都貼在底列上方）提示條會蓋住它們的按鈕，先不顯示，關掉再回來。
  // 小山的回覆卡已經放了這次修改的「復原」：提示條就不重複放（2026-12-13 UX 審查 #24），關掉小山再出現。
  const [cardUndo, setCardUndo] = useState<string | null>(null);
  const toastLabel = (planner.undoId !== null && planner.undoId === toastGone) || (phone && (aiOpen || cardOpen || menuOpen || phoneToolsOpen)) || (aiOpen && cardUndo !== null && cardUndo === planner.undoLabel) ? null : planner.undoLabel;
  const undoLast = () => {
    const label = planner.undoLabel;
    planner.undo();
    buddyHub.changed('undo');
    if (label) setUndone((previous) => ({ label, count: (previous?.count ?? 0) + 1 }));
  };
  const courseChange = (kind: CourseChange, changes: Change[], label: string, options?: ApplyOptions, settle?: (outcome: ChangeOutcome) => void) => {
    const before = planner.conflicts.length;
    applyChange(changes, label, options, (outcome) => {
      if (outcome.status === 'applied') {
        if (kind === 'add') conflictsBeforeAdd.current = before;
        else buddyHub.changed(kind);
      }
      if (settle) settle(outcome);
      else if (outcome.status === 'rejected') setChangeError(outcomeMessage(outcome));
    });
  };
  /** 給面板用：等到最後結果（自動備案確認視窗按完）才回報。 */
  const courseChangeSettled = (kind: CourseChange, changes: Change[], label: string, options?: ApplyOptions) =>
    new Promise<ChangeOutcome>((resolve) => courseChange(kind, changes, label, options, resolve));
  const conditionCourses = useMemo(() => {
    const keys = new Set([...planner.planner.candidates, ...planner.activePlan.items.map(({ key }) => key)]);
    return [...keys].flatMap((key) => {
      const course = planner.catalog.get(key);
      return course ? [course] : [];
    });
  }, [planner.activePlan.items, planner.catalog, planner.planner.candidates]);

  // 依身分的學分上下限：課表旁顯示、複製課號前檢查；AI 變更也檢查上限（同一份選課須知）。身分條件只在本機使用。
  const limits = creditLimits(planner.profile, RULES);
  const maximumCredits = limits?.maximum;

  // 幫我排滿與畢業缺口「排一門進去」共用的本機規則：目前方案當固定點，偏好、學分上限、初選科目數上限、已修過都照算。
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
  // 挑一份當目前方案，其餘各自另存成備案；整批是一筆可復原的修改。原本有課才另存自動備案（全空的課表沒有東西要備份）。
  // 自己的方案最多 25 個：放不下的另一份方案就不另存，提示條講清楚（不然整批會被拒絕，什麼都沒套用）。
  const applyFill = async (chosen: FillPlan, others: FillPlan[]) => {
    const home = planner.planner.activePlanId;
    const room = Math.max(0, PLAN_LIMITS.manualPlans - planner.planner.plans.filter(({ auto }) => !auto).length);
    const saved = others.slice(0, room);
    const skipped = others.length - saved.length;
    const changes: Change[] = [
      ...saved.flatMap((plan): Change[] => [
        { type: 'createPlan', name: `排滿・${plan.label}` },
        ...plan.picks.map(({ key }): Change => ({ type: 'addToSchedule', key })),
        { type: 'switchPlan', planId: home },
      ]),
      ...chosen.picks.map(({ key }): Change => ({ type: 'addToSchedule', key })),
    ];
    const label = `已排到 ${chosen.credits} 學分（加 ${chosen.picks.length} 門）${saved.length ? `，另存 ${saved.length} 份備案` : ''}${skipped ? `；自己的方案已滿 ${PLAN_LIMITS.manualPlans} 個，另 ${skipped} 份沒有另存` : ''}`;
    const outcome = await courseChangeSettled('add', changes, label, { autoBackup: planner.entries.length > 0 });
    // 手機：套用排滿方案後收起排課工具面板，直接看到排好的課表與復原提示。
    if (outcome.status === 'applied') setPhoneToolsOpen(false);
    return outcome;
  };

  // 標記選課結果（易用性審查第 10 名）：選上的標成已選上（已灌檔的照舊）並鎖定，沒選上的解鎖後移出課表（留在候選）；一筆可復原的修改。
  const markResults = (kept: string[], lost: string[]) => {
    const statusOf = (key: string) => planner.activePlan.items.find((item) => item.key === key)?.status;
    const changes: Change[] = [
      ...kept.flatMap((key): Change[] => [
        ...(statusOf(key) === 'planned' ? [{ type: 'setStatus', key, status: 'enrolled' } as const] : []),
        { type: 'setLock', key, locked: true },
      ]),
      ...lost.flatMap((key): Change[] => [{ type: 'setLock', key, locked: false }, { type: 'removeFromSchedule', key }]),
    ];
    const label = `已標記選上 ${kept.length} 門${lost.length ? `，沒選上的 ${lost.length} 門移出課表（留在候選）` : ''}`;
    if (lost.length) return courseChangeSettled('remove', changes, label);
    return new Promise<ChangeOutcome>((resolve) => applyChange(changes, label, undefined, resolve));
  };

  const tools: Tool[] = ['search', 'candidates', 'conditions', 'data', ...(FEATURES.graduation ? ['graduation' as const] : [])];
  const aiEnabled = FEATURES.orb || FEATURES.qa || FEATURES.demo;
  const conflictPairs = planner.conflicts.map(({ courseKeys }) => [titleOf(courseKeys[0] ?? ''), titleOf(courseKeys[1] ?? '')] as const);
  const conflictSignature = planner.conflicts.map(({ courseKeys }) => courseKeys.join('+')).join('|');
  const [dismissedNudge, setDismissedNudgeState] = useState(() => {
    try {
      return storageRef.current?.getItem(NUDGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const setDismissedNudge = (signature: string) => {
    setDismissedNudgeState(signature);
    try {
      storageRef.current?.setItem(NUDGE_KEY, signature);
    } catch {
      // 存不了就只在這次有效。
    }
  };
  // 課卡面板、手機「更多」、複製課號預覽打開時，提醒泡泡先讓開（不擋住操作）。
  const [copyPreviewOpen, setCopyPreviewOpen] = useState(false);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [cardFocus, setCardFocus] = useState<{ key: string; nonce: number } | null>(null);
  // 沒有金鑰時，按衝堂提醒直接打開衝堂那門課的面板（可以「換一班」），不先跳 AI 設定。
  // 衝堂的鍵：後加入的那門排前面（通常是學生想換的那門）。
  const conflictKeys = [...new Set(planner.conflicts.flatMap(({ courseKeys }) => [courseKeys[1], courseKeys[0]]))];
  const openClashingCourse = () => {
    // 優先打開「沒鎖定、而且有別班可以換」的那門；鎖定的課面板裡不會出現換一班。
    const unlocked = conflictKeys.filter((candidate) => !planner.entries.find(({ course }) => course.key === candidate)?.item.locked);
    const key = suggestSectionSwap(planner.entries, conflictKeys, planner.catalog.values())?.key ?? unlocked[0] ?? conflictKeys[0];
    setDismissedNudge(conflictSignature);
    if (!key) return;
    openCourseCard(key);
  };
  const conflictFix = conflictKeys.length ? clashFixFor(conflictKeys) : null;
  const [nudgeSlot, setNudgeSlot] = useState<HTMLDivElement | null>(null);
  const nudgeHidden = cardOpen || menuOpen || copyPreviewOpen || resultsOpen || guideOpen || pendingBackup !== null;
  const nudge = conflictSignature && dismissedNudge !== conflictSignature
    ? `有 ${planner.conflicts.length} 個衝堂，要我幫忙看看嗎？`
    : null;
  const briefing = buildBriefing({
    courses: planner.entries.length,
    credits: planner.credits,
    conflicts: conflictPairs,
    warnings: reminders.filter(({ severity }) => severity === 'warn').length + retakes.length,
    freeDays: planner.planner.preferences.freeDays,
    unscheduledCandidates: planner.planner.candidates.filter((key) => !scheduledKeys.has(key)).length,
    localClashFix: conflictFix !== null,
  });
  const showTool = (next: Tool) => {
    // 桌機切到其他工具分頁時自動收起小山工作區，露出對應工具。
    if (!phone) setAiOpen(false);
    setTool(next);
    setMobileView(next);
  };
  // 課表一直在左邊；手機上才需要切到「課表」分頁。
  const showTimetable = () => setMobileView('timetable');
  const startSearch = () => {
    showTool('search');
    setTimeout(() => searchRef.current?.focus(), 0);
  };
  const openAi = () => {
    setAiOpen(true);
    setDismissedNudge(conflictSignature);
  };
  const toggleAi = () => {
    if (aiOpen) setAiOpen(false);
    else openAi();
  };
  const startMode = planner.entries.length === 0;
  const focusClass = () => {
    if (phone && !startMode) setPhoneToolsOpen(true);
    setTimeout(() => {
      const input = classInputRef.current;
      const trigger = input?.closest('[data-class-settings]')?.querySelector<HTMLButtonElement>('button');
      if (trigger?.getAttribute('aria-expanded') === 'false') trigger.click();
      setTimeout(() => input?.focus(), 0);
    }, 0);
  };
  const hasCopyableCourses = planner.entries.some(({ course }) => course.code);
  const identityLabel = planner.profile.className
    ?? (planner.profile.level === 'graduate' ? '研究所' : planner.profile.year ? `大${'一二三四'[planner.profile.year - 1] ?? '四'}` : '未設系級');
  // 系級（易用性審查第 1 名）：本班必修、空堂找課的「本系」、學分上下限都依它；全人系統匯出檔讀到的系級按一次確認就帶入。
  // 同一個系級保持同一個物件：幫我排滿依它重算，換一門的結果才不會在每次重畫時被洗掉。
  const identityClass = useMemo(() => (planner.profile.className ? parseClassName(planner.profile.className) : null), [planner.profile.className]);
  const recordClass = record && record.suggestedProfile.level !== 'graduate' ? offeredClassName(record.enrollment.className, classList) : undefined;
  const suggestedClass = record && recordClass ? { className: recordClass, profile: record.suggestedProfile } : null;
  const categories = useMemo(() => [...new Set(courses.map(({ official }) => official.generalEducation).filter(Boolean))], [courses]);
  const gapCategories = useMemo(() => (record ? gapGeneralEducation(record.audit.gaps, categories) : []), [categories, record]);
  const current = TOOLS.find(({ id }) => id === tool)!;
  // 複製課號：自己的方案（自動備案不列，除非正在看它），預設正在看的方案（UX 審查 #2：另存備案後畫面切到備案、之後的修改都在備案裡，
  // 預設主方案會複製到舊的那份）；不是主方案時預覽裡多說一行。
  const copyPlans = planner.planner.plans
    .filter(({ auto, id }) => !auto || id === planner.planner.activePlanId)
    .map((plan) => ({ id: plan.id, name: plan.name, entries: plan.items.flatMap((item) => {
      const course = planner.catalog.get(item.key);
      return course ? [{ course, item }] : [];
    }) }));
  const mainPlanId = planner.planner.plans.find(({ auto }) => !auto)?.id;
  const fetchedAt = ready ? data.terms.find((item) => item.term === data.term)?.fetchedAt : undefined;

  const planBarProps = {
    plans: planner.planner.plans,
    activePlanId: planner.planner.activePlanId,
    credits: planner.credits,
    catalog: planner.catalog,
    limits,
    onSwitch: (planId: string) => applyChange([{ type: 'switchPlan', planId }], `已切換到「${planner.planner.plans.find(({ id }) => id === planId)?.name ?? '方案'}」`),
    onCreate: () => {
      const name = `備案 ${planner.planner.plans.filter(({ auto }) => !auto).length}`;
      applyChange([{ type: 'createPlan', name }], `已另存「${name}」`);
    },
  };

  return (
    <BuddyProvider hub={buddyHub}>
    {/* 手機底部有分頁列和小山按鈕（離底 80–144px）：留足空白，列表最後的「加入」與「複製課號」不會被蓋住。 */}
    <div className="min-h-dvh pb-44 md:pb-4">
      <Header termLabel={ready ? data.label : data.status === 'loading' ? '載入中' : '—'} {...(fetchedAt ? { fetchedAt } : {})} onGuide={() => setGuideOpen(true)} />
      <main data-mobile-view={mobileView} className="mx-auto max-w-[1600px] md:px-6 md:pt-1">
        {data.status === 'error' && (
          <p role="alert" className="well mb-3 rounded-2xl px-4 py-3 text-sm text-coral-ink max-md:mx-3 max-md:mt-2">
            課程資料暫時載入不了，請檢查網路後重新整理。已排的課表仍保存在這台裝置。
          </p>
        )}
        {recordNotice && <p role="alert" className="well mb-3 rounded-2xl px-4 py-3 text-sm max-md:mx-3 max-md:mt-2">{recordNotice}</p>}
        {planner.notice && (
          <p role="alert" className="well mb-3 flex items-start gap-3 rounded-2xl px-4 py-3 text-sm max-md:mx-3 max-md:mt-2">
            <span className="flex-1">{planner.notice}</span>
            <button type="button" className="btn btn-sm min-h-11" onClick={planner.dismissNotice}>知道了</button>
          </p>
        )}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.5rem] lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)_4.5rem]">
          {/* 模擬課表在左邊當主畫面，一直看得到；桌機頂部收斂為 2 列，讓 1–8 節整張課表在 1280×800 首屏完整入眼。 */}
          <section aria-labelledby="timetable-title" className={`relief flex-col max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none md:sticky md:top-16 md:h-[calc(100dvh-4.5rem)] ${mobileOnly(mobileView === 'timetable')}`}>
            {/* 手機不顯示大標題（2026-11-18 改版）；桌機把標題、方案切換、學分壓在 1 條精簡列。 */}
            {phone ? (
              <h2 id="timetable-title" className="sr-only">模擬課表</h2>
            ) : (
              <div className="px-3.5 py-0">
                <PlanBar
                  {...planBarProps}
                  compact
                  lead={(
                    <h2 id="timetable-title" className="flex shrink-0 items-center gap-1.5 pr-1 text-base font-bold text-mist-ink">
                      <CalendarDays className="size-4.5" aria-hidden="true" />模擬課表<span aria-hidden="true" className="h-4.5 w-0.5 rounded bg-mist-ink/50" />
                    </h2>
                  )}
                />
              </div>
            )}
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3.5 py-1 max-md:space-y-0 max-md:p-0">
              {phone && phoneToolsOpen && <div data-sheet-backdrop="" aria-hidden="true" className="fixed inset-0 z-[25] bg-neutral/30 md:hidden" onClick={() => setPhoneToolsOpen(false)} />}
              <div
                id="planning-tools"
                className={phone
                  ? `space-y-3 ${phoneToolsOpen
                    ? 'sheet-up fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 max-h-[calc(100dvh-9.5rem)] overflow-y-auto rounded-t-3xl bg-base-100 px-4 pb-8 shadow-[0_-8px_30px_rgb(0_0_0/0.18)]'
                    : startMode ? 'px-3 pt-3 [&>*:not([data-start-card])]:hidden' : 'hidden'}`
                  : 'relative flex flex-wrap items-center gap-1.5'}
              >
              {phone && phoneToolsOpen && (
                <div className="sticky top-0 z-10 -mx-4 flex items-center gap-2 bg-base-100 px-4 pt-3 pb-1 md:hidden">
                  <h3 className="flex-1 text-base font-bold text-mist-ink">排課工具</h3>
                  <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2" aria-label="關閉排課工具" onClick={() => setPhoneToolsOpen(false)}>
                    <X className="size-5" aria-hidden="true" />
                  </button>
                </div>
              )}
              {ready && (
                phone ? (
                  <div data-start-card="">
                    <ClassBar
                      inputRef={classInputRef}
                      courses={courses}
                      profile={planner.profile}
                      onProfile={planner.setProfile}
                      entries={planner.entries}
                      preferences={planner.planner.preferences}
                      suggested={suggestedClass}
                      onAddCourses={(keys, label) => {
                        // 手機：排進去就收起面板，直接看到課表。
                        setPhoneToolsOpen(false);
                        if (keys.length === 1) addOne(keys[0]!);
                        // 只加課、不拿掉任何課：一筆可復原的修改，不另存自動備案（設計 6.1 的備份是給會替換課表的改動）。
                        else courseChange('add', keys.map((key) => ({ type: 'addToSchedule', key })), label, { autoBackup: false });
                      }}
                      onSearch={(text) => {
                        setPhoneToolsOpen(false);
                        setQuery(text);
                        startSearch();
                      }}
                    />
                  </div>
                ) : (
                  <ClassBar
                    compact
                    inputRef={classInputRef}
                    courses={courses}
                    profile={planner.profile}
                    onProfile={planner.setProfile}
                    entries={planner.entries}
                    preferences={planner.planner.preferences}
                    suggested={suggestedClass}
                    onAddCourses={(keys, label) => {
                      if (keys.length === 1) addOne(keys[0]!);
                      else courseChange('add', keys.map((key) => ({ type: 'addToSchedule', key })), label, { autoBackup: false });
                    }}
                    onSearch={(text) => {
                      setQuery(text);
                      startSearch();
                    }}
                  />
                )
              )}
              {phone && <PlanBar {...planBarProps} />}
              {ready && (
                <FillPlanner
                  context={fillContext}
                  className={identityClass}
                  candidateKeys={planner.planner.candidates}
                  credits={planner.credits}
                  limits={limits}
                  catalog={planner.catalog}
                  onApply={applyFill}
                  {...(phone ? {} : { panelHost: fillHost, panelHidden: aiOpen, onOpenChange: (open: boolean) => { if (open) setAiOpen(false); } })}
                />
              )}
              {ready && (
                <ResultMarker
                  entries={planner.entries}
                  catalog={planner.catalog}
                  replacementsFor={(key) => {
                    const lost = planner.catalog.get(key);
                    return lost ? lostCourseReplacements(fillContext, lost) : { sections: [], sameSlot: [] };
                  }}
                  onConfirm={markResults}
                  onReplace={(lostKey, key) => {
                    const to = planner.catalog.get(key);
                    const section = to && to.title === titleOf(lostKey) ? `${to.teacher ?? ''} ${to.meetings.length ? candidateScheduleSummary(to, DAY_LABELS) : '時間未定'}`.trim() : '';
                    courseChange('add', [{ type: 'addToSchedule', key }], section ? `已改選「${titleOf(key)}」${section} 那一班` : `已用「${titleOf(key)}」替補「${titleOf(lostKey)}」`);
                  }}
                  onFindSlot={(lostKey, index) => {
                    const lost = planner.catalog.get(lostKey);
                    const meeting = lost?.meetings[index];
                    const first = meeting ? periodsForRange(meeting.start, meeting.end)[0] : undefined;
                    if (!lost || !meeting || !first) return;
                    // 沒選上的那門課（和同一門課的別班：課號前六碼加課名相同）不再列出來，要找的是別的課。
                    const sameCourse = (course: ScheduleCourse) => course.title === lost.title && (course.code ?? '').slice(0, 6) === (lost.code ?? '').slice(0, 6);
                    findSlotAt(meeting.day, first.code, [lostKey, ...catalogList.filter(sameCourse).map(({ key }) => key)]);
                  }}
                  remainingUrl={(key) => courseByKey.get(key)?.links.remaining}
                  onOpenChange={setResultsOpen}
                />
              )}
              {!phone && hasCopyableCourses && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm ml-auto min-h-11 shrink-0 gap-1 px-2.5 text-xs"
                  onClick={() => { showTool('data'); setCopyRequest((count) => count + 1); }}
                >
                  <ClipboardCopy className="size-3.5" aria-hidden="true" />複製課號
                </button>
              )}
              </div>
              <Timetable
                lead={(
                  <button
                    type="button"
                    className="flex min-h-11 min-w-0 items-center rounded-xl py-1 pr-2 text-left md:hidden"
                    aria-expanded={phoneToolsOpen}
                    aria-controls="planning-tools"
                    onClick={() => setPhoneToolsOpen(!phoneToolsOpen)}
                  >
                    <span className="min-w-0">
                      {/* 還沒設系級時不寫「未設系級」（沒有資訊量，卻是畫面上最大的字），直接叫這一行的用途。 */}
                      {identityLabel === '未設系級' ? (
                        <span className="flex items-center gap-1 text-[1.0625rem] leading-tight font-bold"><span>排課工具</span><ChevronDown className="size-4 shrink-0 text-base-content/60" aria-hidden="true" /></span>
                      ) : (
                        // 名稱先念看得到的系級，再講這一行的用途（易用性審查 #25）；系級太長就截斷，不把右邊的「行程／方格」擠成兩行（#6b）。
                        <span className="flex min-w-0 items-center gap-1 text-[1.0625rem] leading-tight font-bold">
                          <span className="truncate">{identityLabel}</span><span className="sr-only">，排課工具：</span>
                          <ChevronDown className="size-4 shrink-0 text-base-content/60" aria-hidden="true" />
                        </span>
                      )}
                      <span className="block truncate text-xs text-base-content/75">
                        {planner.activePlan.name}・<span className={limits && planner.credits > limits.maximum ? 'font-bold text-coral-ink' : ''}>{planner.credits} 學分</span>{limits ? `（${limits.minimum}–${limits.maximum}）` : ''}{limits && planner.credits > limits.maximum ? <span className="sr-only">，超過上限</span> : null}{planner.entries.length > 0 ? `・${planner.entries.length} 門課` : ''}
                      </span>
                    </span>
                  </button>
                )}
                entries={planner.entries}
                conflicts={planner.conflicts}
                newKeys={planner.newKeys}
                onStartSearch={startSearch}
                onFocusClass={focusClass}
                {...(aiEnabled ? { onOpenAi: openAi } : {})}
                onFindSlot={(day, period) => findSlotAt(day, period)}
                // 手機行程檢視的空檔「找課」：整段空檔都算（易用性審查第 8 名）。
                onFindStretch={(day, stretch) => findInSlot({ day, period: stretch.codes[0] ?? '1', start: stretch.start, end: stretch.end, codes: stretch.codes, anyPeriod: true })}
                freeDays={planner.planner.preferences.freeDays}
                {...(planner.planner.preferences.noEarly ? { noEarly: true } : {})}
                onToggleLock={(key) => {
                  const locked = !planner.activePlan.items.find((item) => item.key === key)?.locked;
                  applyChange([{ type: 'setLock', key, locked }], `已${locked ? '鎖定' : '解鎖'}「${titleOf(key)}」`);
                }}
                onStatus={(key, status) => applyChange([{ type: 'setStatus', key, status }], `已將「${titleOf(key)}」標為${{ planned: '排入', registered: '已灌檔', enrolled: '已選上' }[status]}`)}
                onAttendance={(key, attendance) => applyChange([{ type: 'setAttendance', key, attendance }], `「${titleOf(key)}」改為${attendance === 'async' ? '非同步' : '同步'}上課`)}
                onRemove={(key) => courseChange('remove', [{ type: 'removeFromSchedule', key }], `已移出「${titleOf(key)}」`)}
                courseOf={(key) => courseByKey.get(key)}
                otherSections={otherSections}
                onSwap={swapSection}
                onSelect={onCourseSelect}
                focus={cardFocus}
                detailsHidden={!phone && aiOpen}
                detailsHost={detailsHost}
                // 手機看備案時，標題下面一行講和主方案差在哪（易用性審查 #10；桌機在方案列下面已經有比較框）。
                {...(phone && mainPlanId && planner.planner.activePlanId !== mainPlanId ? { note: <PlanDiffLine plans={planner.planner.plans} activePlanId={planner.planner.activePlanId} catalog={planner.catalog} /> } : {})}
              />
              {phone && hasCopyableCourses && (
                <div className="mt-2 px-3">
                  <button type="button" className="btn btn-primary btn-sm min-h-11 w-full gap-1.5" onClick={() => { showTool('data'); setCopyRequest((count) => count + 1); }}>
                    <ClipboardCopy className="size-4" aria-hidden="true" />複製課號
                  </button>
                </div>
              )}
              {planner.entries.length > 0 && (
                <div className="max-md:px-3 max-md:pt-3">
                <RulesPanel
                  conflicts={planner.conflicts}
                  reminders={reminders}
                  retakes={retakes}
                  fixFor={({ courseKeys }) => clashFixFor([courseKeys[1], courseKeys[0]])}
                />
                </div>
              )}
            </div>
          </section>

          <section
            aria-labelledby="tool-title"
            hidden={!phone && aiOpen}
            className={`relief flex-col max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none md:sticky md:top-16 md:h-[calc(100dvh-4.5rem)] ${!phone && aiOpen ? 'hidden' : mobileOnly(mobileView !== 'timetable')}`}
          >
            <h2 id="tool-title" ref={toolTitleRef} tabIndex={-1} className={`flex items-center gap-2 px-4 pt-3 pb-2 text-lg font-bold text-mist-ink md:py-2.5 md:text-base ${tool === 'search' ? 'max-md:sr-only' : ''}`}>
              {current.icon}{current.label}<span aria-hidden="true" className="h-5 w-0.5 rounded bg-mist-ink/50 md:h-4.5" />
            </h2>
            {/* 手機是整頁在捲（不在這個框裡捲），週條才黏得住頂端；桌機面板固定高度、在框裡捲。 */}
            <div className="min-h-0 flex-1 overflow-x-clip p-4 max-md:px-3 max-md:py-3 md:overflow-y-auto">
              {/* 桌機：課表上點開的課程面板、幫我排滿放這裡，在課表旁邊。 */}
              {!phone && <div ref={setDetailsHost} data-course-details="" />}
              {!phone && <div ref={setFillHost} data-fill-planner="" />}
              {/* 每個工具都保持掛載、只隱藏沒選的：切換不會丟掉搜尋條件、AI 結果與輸入到一半的文字。 */}
              <div hidden={tool !== 'search'} className="flex h-full flex-col">
              {/* 手機：搜課頁頂端的迷你週條，加了課馬上看得到那個時段亮起來（易用性審查第 8 名）。 */}
              <div className="sticky top-12 z-10 -mx-1 mb-2 rounded-2xl bg-base-100 px-1 pb-1 md:hidden">
                <WeekStrip entries={planner.entries} conflicts={planner.conflicts} newKeys={planner.newKeys} onOpen={showTimetable} />
              </div>
              {ready ? (
                <SearchPanel
                  courses={courses}
                  query={query}
                  onQuery={setQuery}
                  searchRef={searchRef}
                  scheduledKeys={scheduledKeys}
                  candidateKeys={candidateKeys}
                  onAdd={(course) => addOne(keyOf(course))}
                  onRemove={(course) => courseChange('remove', [{ type: 'removeFromSchedule', key: keyOf(course) }], `已移出「${course.title}」`)}
                  onCandidate={toggleCandidate}
                  clashesOf={clashesOf}
                  slot={slot}
                  {...(planner.profile.level ? { defaultDegree: planner.profile.level } : {})}
                  preferences={planner.planner.preferences}
                  onPreferences={(change) => applyChange([{ type: 'setPreference', ...change }], '已更新偏好')}
                  {...(identityClass ? { identityDepartment: identityClass.department } : {})}
                  {...(gapCategories.length ? { priorityCategories: gapCategories } : {})}
                  {...(passedAs ? { passedAs } : {})}
                />
              ) : (
                <p className="p-4 text-sm text-base-content/80">{data.status === 'loading' ? '正在載入課程資料…' : '課程資料載入失敗。'}</p>
              )}
              </div>
              <div hidden={tool !== 'candidates'}>
                <CandidatesPanel
                  candidates={planner.planner.candidates}
                  catalog={planner.catalog}
                  scheduledKeys={scheduledKeys}
                  clashesOf={clashesOfCourse}
                  onAdd={addOne}
                  onRemove={(key) => removeCandidate(key, titleOf(key))}
                  onStartSearch={startSearch}
                />
              </div>
              <div hidden={tool !== 'conditions'}>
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
                  {...(tools.includes('graduation') ? { onShowRecordHelp: () => showTool('graduation') } : {})}
                />
              </div>
              <div hidden={tool !== 'data'}>
                {ready && (
                  <DataPanel
                    visible={tool === 'data'}
                    entries={planner.entries}
                    data={planner.data}
                    term={data.term}
                    termLabel={data.label}
                    {...(fetchedAt ? { fetchedAt } : {})}
                    onReplace={planner.replaceData}
                    onClear={() => {
                      planner.clearAll();
                      setRecord(null);
                      ai.removeKey();
                      buddyHub.setQuiet(false);
                      try { storageRef.current!.setItem(ORB_POSITION_KEY, ''); } catch { /* 擋住儲存時沒有東西要清 */ }
                      setDismissedNudge('');
                      void clearBrowserCaches();
                      setGeneration((value) => value + 1);
                    }}
                    canRestoreImport={planner.canRestoreImport}
                    onRestoreImport={planner.restoreBeforeImport}
                    planName={planner.activePlan.name}
                    plans={copyPlans}
                    minimumSource={minimumSource}
                    copyRequest={copyRequest}
                    {...(mainPlanId ? { mainPlanId } : {})}
                    activePlanId={planner.planner.activePlanId}
                    {...(planner.profile.className ? { className: planner.profile.className } : {})}
                    limits={limits}
                    onBackToTimetable={() => showTimetable()}
                    onCopyPreview={setCopyPreviewOpen}
                    onWallpaper={() => {
                      void renderWallpaper(wallpaperLayout(planner.entries, data.label)).then((blob) => {
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = `campusward-${data.term}-課表.png`;
                        link.click();
                        URL.revokeObjectURL(url);
                      });
                    }}
                  />
                )}
              </div>
              {tools.includes('graduation') && (
                <div hidden={tool !== 'graduation'}>
                  {ready && (
                    <GraduationPanel
                      key={`graduation-${generation}`}
                      courses={courses}
                      record={record}
                      onRecord={importRecord}
                      candidateKeys={candidateKeys}
                      scheduledKeys={scheduledKeys}
                      profile={planner.profile}
                      credits={planner.credits}
                      onCandidate={(course) => courseChange('candidate', [{ type: 'addCandidate', key: keyOf(course) }], `已放進候選「${course.title}」`)}
                      onProfile={planner.setProfile}
                      fill={fillContext}
                      {...(identityClass ? { department: identityClass.department } : {})}
                      onAddGapCourses={(keys, label) => courseChange('add', keys.map((key): Change => ({ type: 'addToSchedule', key })), label, { autoBackup: false })}
                    />
                  )}
                </div>
              )}
            </div>
            {/* 桌機小山的衝堂提醒泡泡排在這裡（右欄底部），不浮在標題或按鈕上（2026-12-13 UX 審查 #15a）。 */}
            <div ref={setNudgeSlot} />
          </section>

          {aiEnabled && (
            <FloatingOrb
              docked={!phone}
              open={aiOpen}
              onClose={() => setAiOpen(false)}
            >
              <AiPanel
                key={`ai-${generation}`}
                client={ai}
                term={ready ? data.term : ''}
                termLabel={ready ? data.label : ''}
                planner={planner.planner}
                catalog={planner.catalog}
                courses={courses}
                ready={ready}
                briefing={briefing}
                clashFix={conflictFix && {
                  ...conflictFix,
                  onClick: () => {
                    conflictFix.onClick();
                    // 手機上面板蓋住整個畫面：換完或要挑班時先收起來，看得到課表。
                    if (typeof matchMedia === 'function' && !matchMedia('(min-width: 768px)').matches) setAiOpen(false);
                  },
                }}
                onShowTimetable={() => {
                  showTimetable();
                  // 手機上面板蓋住整個畫面，看課表就先收起來（對話內容保留）。
                  if (typeof matchMedia === 'function' && !matchMedia('(min-width: 768px)').matches) setAiOpen(false);
                }}
                onUndo={undoLast}
                undoLabel={planner.undoLabel}
                undone={undone}
                onCardUndo={setCardUndo}
                // 沒金鑰時，固定條件查得到的建議直接搜尋（2026-12-13 UX 審查 #9）；手機上先收起對話，看得到結果。
                // 桌機收起小山時按下的建議鈕跟著消失：焦點接到結果那邊（搜課框或「候選」標題），不掉到頁面最上面。
                onLocalAsk={(ask) => {
                  if (ask.kind === 'candidates') showTool('candidates');
                  else findInSlot(slotForAsk(ask));
                  if (phone) setAiOpen(false);
                  else setTimeout(() => (ask.kind === 'candidates' ? toolTitleRef.current : searchRef.current)?.focus(), 0);
                }}
                visible={aiOpen}
                {...(maximumCredits !== undefined ? { maximumCredits } : {})}
                onApply={(changes, label, replaceOldestAutoBackup) => planner.applyAi(changes, label, {
                  ...(ready ? { termLabel: data.label } : {}),
                  ...(maximumCredits !== undefined ? { maximumCredits } : {}),
                  ...(replaceOldestAutoBackup ? { replaceOldestAutoBackup } : {}),
                })}
              />
            </FloatingOrb>
          )}

          <ToolRail
            tool={tool}
            tools={tools}
            onTool={showTool}
            candidateCount={planner.planner.candidates.length}
            {...(aiEnabled ? {
              ai: {
                open: aiOpen,
                onToggle: toggleAi,
                nudge,
                onNudge: openClashingCourse,
                onDismissNudge: () => setDismissedNudge(conflictSignature),
                nudgeHidden,
                // 提示條已經附了換班按鈕：小山的衝堂提醒先等提示條消失再出現（同一件事不講兩次，手機上也不會互相蓋住）。
                nudgeWaiting: toastAction !== null && planner.undoId !== toastGone,
                nudgeSlot,
              },
            } : {})}
          />
        </div>
      </main>
      <ConfirmDialog
        open={pendingBackup !== null}
        title="自動備案已滿"
        message={`改動前會自動備份原本的課表，但自動備案已經滿了。要刪掉最舊的 ${pendingBackup?.replace ?? 1} 份再繼續嗎？`}
        confirmLabel={`刪掉最舊的 ${pendingBackup?.replace ?? 1} 份並繼續`}
        onConfirm={() => {
          if (pendingBackup) pendingBackup.settle(outcomeOf(planner.apply(pendingBackup.changes, pendingBackup.label, { ...pendingBackup.options, replaceOldestAutoBackup: true })));
          setPendingBackup(null);
        }}
        onCancel={() => {
          pendingBackup?.settle({ status: 'cancelled' });
          setPendingBackup(null);
        }}
      />
      <UndoToast label={toastLabel} changeId={planner.undoId} onUndo={undoLast} onExpire={expireToast} onClose={closeToast} action={toastAction} error={changeError} onDismissError={() => setChangeError('')} />
      <MobileNav
        view={mobileView}
        tools={tools}
        onMenu={setMenuOpen}
        // 手機的小山是分頁：換到別的分頁就收起對話（內容保留）。
        onView={(next) => { setAiOpen(false); if (next === 'timetable') showTimetable(); else showTool(next); }}
        {...(aiEnabled ? { ai: { open: aiOpen, onToggle: toggleAi, reminder: nudge } } : {})}
      />
      <Guide open={guideOpen} onClose={closeGuide} />
    </div>
    </BuddyProvider>
  );
}
