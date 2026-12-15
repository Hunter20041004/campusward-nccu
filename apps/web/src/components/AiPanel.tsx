import {
  buildSlotGroups,
  evaluateEligibility,
  extractOfficialInsights,
  mergeCourseInsights,
  occupiedMeetings,
  parseClassName,
  registrationStage,
  safeExternalUrl,
  simulateWishlist,
  toScheduleCourse,
  verifyAiReason,
  type AiApplyResult,
  type Change,
  type Course,
  type CourseCorrection,
  type EnrollmentRules,
  type IdentityProfile,
  type PlannerState,
  type PromptCourseInsight,
  type ScheduleCourse,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';
import { ArrowLeftRight, BookOpenText, CalendarDays, Compass, ImageUp, KeyRound, Minus, Plus, Send, Sparkles, Trash2, Undo2, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GeminiClient } from '../ai/gemini.ts';
import { planWithAi } from '../ai/orb.ts';
import { pickDemoBatch, pickDemoClash, pickDemoCourse } from '../ai/demo.ts';
import { AnswerText } from './AnswerText.tsx';
import { httpSyllabusSource, type SyllabusSource } from '../qa/syllabusSource.ts';
import { FEATURES, type Features } from '../features.ts';
import type { Briefing, LocalAsk } from '../ai/briefing.ts';
import type { ClashFix } from './ClashFix.ts';
import { CareerSection } from './CareerSection.tsx';
import { useBuddyHub } from '../buddy/BuddyContext.tsx';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';
import { QaSection } from './QaSection.tsx';
import { ScreenshotImport } from './ScreenshotImport.tsx';

export const GEMINI_TERMS_URL = safeExternalUrl('https://ai.google.dev/gemini-api/terms', ['ai.google.dev']);
const KEY_HELP_URL = safeExternalUrl('https://aistudio.google.com/apikey', ['aistudio.google.com']);

export interface AiPanelProps {
  client: GeminiClient;
  /** 四碼學期（課綱資料用）。 */
  term?: string;
  termLabel: string;
  syllabi?: SyllabusSource;
  features?: Features;
  planner: PlannerState;
  catalog: ReadonlyMap<string, ScheduleCourse>;
  courses: readonly Course[];
  ready: boolean;
  onApply: (changes: Change[], label: string, replaceOldestAutoBackup?: boolean) => AiApplyResult;
  /** 打開時先給的今日重點（本機算出，不呼叫 AI）。 */
  briefing?: Briefing;
  /** 衝堂的本機解法（換到不衝堂的班）：放在今日重點，不用金鑰、不呼叫 AI。 */
  clashFix?: ClashFix | null;
  /** 回覆卡上的「看課表」。 */
  onShowTimetable?: () => void;
  /** 回覆卡上的「復原」：只在這次修改還能復原時出現（undoLabel 與這次的標籤相同）。 */
  onUndo?: () => void;
  undoLabel?: string | null;
  /** 從任何地方復原時（底部提示或卡片）App 會更新這個值，讓對應的回覆卡標成已復原。 */
  undone?: { label: string; count: number } | null;
  /** 面板是否打開；收起時清掉貼了但還沒存的金鑰。 */
  visible?: boolean;
  /** 本學期學分上限（示範挑選課程時避開超修）。 */
  maximumCredits?: number;
  /** 沒金鑰時，用固定條件就查得到的建議直接交給 App 搜尋（不用 AI、不跳金鑰設定）。 */
  onLocalAsk?: (ask: LocalAsk) => void;
  /** 回覆卡上正顯示「復原」的那次修改（標籤）；看不到卡片時是 null。App 用來避免底部提示條同時再放一顆復原。 */
  onCardUndo?: (label: string | null) => void;
  /** 志願表模式：改用預覽後套用、顯示小山靜態頭像列、傳遞課綱洞察與規則。 */
  wishlistMode?: boolean;
  profile?: IdentityProfile;
  insightsMap?: ReadonlyMap<string, SyllabusInsights>;
  aiInsightsMap?: ReadonlyMap<string, VerifiedAiCourseSummary>;
  rules?: EnrollmentRules;
  /** 階段切換等外部事件變動時自動清掉尚未套用的預覽。 */
  previewResetKey?: string | number;
  /** 從桌機助理區或各面板「讓小山幫我…」送進來的指令。 */
  externalAsk?: { text: string; nonce: number; mode?: 'plan' | 'screenshot' | 'key' } | null;
  /** 預覽中的建議課變動時通知課表畫虛線「小山建議」框。 */
  onPreviewCourses?: (courses: readonly ScheduleCourse[], saySummary?: string | null) => void;
  /** 思考狀態變動時通知桌機助理區顯示跳動點點。 */
  onBusyChange?: (busy: boolean) => void;
  /** 套用後回傳新增／變動的課 key，供課表閃框 1.6 秒與小山轉頭看那格。 */
  onAppliedKeys?: (keys: readonly string[]) => void;
  /** 志願表預覽：用和套用相同的規則試算一次（不存檔），預覽才能列出會移出的課、提醒與不能套用的原因。 */
  onPreview?: (changes: Change[]) => AiApplyResult;
}

interface PendingPreview {
  demo: boolean;
  answer: string;
  changes: Change[];
  addedKeys: string[];
  /** 試算後會從志願表移出的課。 */
  removedKeys: string[];
  /** 試算的預覽提醒（例：移出本班必修）；不擋套用。 */
  warnings: string[];
  /** 試算就會被規則擋下的原因；有的話不給套用。 */
  blockers: string[];
  reasons: Record<string, string>;
  corrections: CourseCorrection[];
  label: string;
  light?: boolean;
}

type Outcome =
  | { kind: 'applied'; demo: boolean; answer: string; added: string[]; removed: string[]; corrections: CourseCorrection[]; backups: number; label: string }
  | { kind: 'answered'; demo?: boolean; answer: string }
  | { kind: 'rejected'; demo?: boolean; answer: string; reasons: string[] }
  | { kind: 'confirm'; answer: string; changes: Change[]; label: string; corrections: CourseCorrection[]; demo: boolean; replace: number }
  | { kind: 'failed'; message: string };
type Message = { id: number; from: 'you'; text: string } | { id: number; from: 'buddy'; outcome: Outcome; undone?: boolean; resolved?: boolean; /** 主模型沒回，這則是輕量模型的回覆。 */ light?: boolean };
type Mode = 'plan' | 'qa' | 'career' | 'screenshot';

const MODES: { id: Mode; label: string; Icon: typeof Sparkles }[] = [
  { id: 'plan', label: '排課', Icon: Sparkles },
  { id: 'qa', label: '問課綱', Icon: BookOpenText },
  { id: 'career', label: '職涯', Icon: Compass },
  { id: 'screenshot', label: '截圖', Icon: ImageUp },
];
const DEMO_SCENARIOS = [
  { id: 'pick', label: '看示範', note: '依空堂與偏好自動排一門通識，可一鍵復原', primary: true },
  { id: 'clash', label: '試試衝堂攔截', note: '模擬 AI 排了衝堂的課，看它照固定規則先被擋下', primary: false },
  { id: 'batch', label: '試試一次補 2 門', note: '一次排入兩門不衝堂課，體驗多門修改與復原', primary: false },
] as const;
const WISHLIST_DEMO_SCENARIOS = [
  { id: 'backup', label: '試試挑同格備案', note: '幫還沒有備案的時段挑一門課，先在志願表畫虛線預覽再決定要不要套用', primary: true },
  { id: 'check', label: '檢查志願表規則', note: '用固定規則檢查學分模擬、灌檔衝突與缺少備案（不連網）', primary: false },
] as const;
const cardAction = 'btn btn-sm min-h-11 gap-1.5';
const demoBadge = 'chip mr-1';

/**
 * 小山的對話面板（2026-11-01 使用者反映舊版「好難用」後改版）：
 * 上方一排模式（排課／問課綱／職涯／截圖），中間是對話紀錄，底部一個輸入框；
 * 年齡確認與金鑰不再擋在最上面，第一次真的要用 AI 時才在對話裡問，設定好就把剛才那句送出。
 */
export function AiPanel({ client, term = '', termLabel, syllabi = httpSyllabusSource, features = FEATURES, planner, catalog, courses, ready, onApply, briefing, clashFix, onShowTimetable, onUndo, undoLabel, undone, visible = true, maximumCredits, onLocalAsk, onCardUndo, wishlistMode = false, profile = {}, insightsMap, aiInsightsMap, rules, previewResetKey, externalAsk, onPreviewCourses, onBusyChange, onAppliedKeys, onPreview }: AiPanelProps) {
  const [accepted, setAccepted] = useState(false);
  const [hasKey, setHasKey] = useState(() => client.hasKey());
  const [keyError, setKeyError] = useState('');
  const keyInput = useRef<HTMLInputElement>(null);
  const [remember, setRemember] = useState(false);
  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pendingPreview, setPendingPreview] = useState<PendingPreview | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const pending = useRef<string | null>(null);
  const nextId = useRef(1);
  const [mode, setMode] = useState<Mode>('plan');
  const thread = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const ageBox = useRef<HTMLInputElement>(null);
  const [announce, setAnnounce] = useState('');
  // 面板被重建（清除本機資料）後，還在路上的回覆一律丟掉，不能再寫進剛清空的資料。
  const alive = useRef(true);
  const requestSeq = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  const titleOf = (key: string) => catalog.get(key)?.title ?? key;
  const knownCodes = new Set(courses.map(({ code }) => code));
  const aiReady = accepted && hasKey;
  // 小山跟著請求走：送出時思考、回覆到了講一下，再依結果開心、點頭、看著確認按鈕或擔心。
  const buddy = useBuddyHub();
  const [quiet, setQuietState] = useState(() => buddy?.quiet ?? false);
  useEffect(() => {
    if (!buddy) return;
    setQuietState(buddy.quiet);
    return buddy.subscribe(() => setQuietState(buddy.quiet));
  }, [buddy]);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const waiting = useRef(false);
  waiting.current = busy;
  // 清除本機資料會重建這個面板：還在等回覆就讓小山別一直想下去。
  useEffect(() => () => { if (waiting.current) buddy?.aiCancel(); }, [buddy]);
  useEffect(() => {
    const box = thread.current;
    if (box && typeof box.scrollTo === 'function') box.scrollTo({ top: box.scrollHeight });
  }, [messages, setupOpen, accepted, busy, mode]);
  // 設定步驟換了就把焦點放到下一步，鍵盤與報讀器使用者不會掉出面板。
  useEffect(() => {
    if (!setupOpen || (accepted && hasKey)) return;
    (accepted ? keyInput.current : ageBox.current)?.focus();
  }, [setupOpen, accepted, hasKey]);
  useEffect(() => {
    if (!visible && keyInput.current) keyInput.current.value = '';
  }, [visible]);

  const modes = MODES.filter(({ id }) => (id === 'plan' ? features.orb || features.demo : id === 'qa' ? features.qa && ready && Boolean(term) : features[id]));
  const say = (from: 'you', text: string) => setMessages((list) => [...list, { id: nextId.current++, from, text }]);
  const reply = (outcome: Outcome, light = false) => {
    setMode('plan');
    setMessages((list) => [...list, { id: nextId.current++, from: 'buddy', outcome, ...(light ? { light } : {}) }]);
    setAnnounce(outcome.kind === 'failed' ? outcome.message
      : outcome.kind === 'applied' ? `已${outcome.added.length ? `加入 ${outcome.added.length} 門課` : '修改課表'}，可以看課表或復原。`
      : outcome.kind === 'rejected' ? '沒有修改課表，原因寫在回覆裡。'
      : outcome.kind === 'confirm' ? '需要你確認才會套用。'
      : '小山回覆了。');
  };

  const finish = (result: AiApplyResult, answer: string, corrections: CourseCorrection[], changes: Change[], label: string, demo: boolean, light = false) => {
    buddy?.aiResult(
      result.status === 'applied' ? 'applied' : result.status === 'needsConfirmation' ? 'confirm' : 'rejected',
      answer.length,
      () => confirmButton.current?.getBoundingClientRect(),
    );
    if (result.status === 'applied') {
      reply({ kind: 'applied', demo, answer, added: result.diff.added, removed: result.diff.removed, corrections, backups: result.autoBackupPlanIds.length, label }, light);
    } else if (result.status === 'needsConfirmation') {
      reply({ kind: 'confirm', answer, changes, label, corrections, demo, replace: result.replace }, light);
    } else {
      reply({ kind: 'rejected', ...(demo ? { demo: true } : {}), answer, reasons: result.violations.map(({ message }) => message) }, light);
    }
  };

  const clearPreview = () => {
    setPendingPreview(null);
    onPreviewCourses?.([], null);
  };

  const addedKeysFrom = (changes: readonly Change[]): string[] => {
    const existing = new Set((planner.plans.find(({ id }) => id === planner.activePlanId)?.items ?? []).map((item) => item.key));
    const keys: string[] = [];
    for (const change of changes) {
      if (change.type === 'addToSchedule' && !existing.has(change.key)) keys.push(change.key);
      else if (change.type === 'reorderItems') {
        change.keys.forEach((key) => { if (!existing.has(key)) keys.push(key); });
      }
    }
    return [...new Set(keys)];
  };

  const formatVerifiedReason = (key: string, rawReason: string): { text: string; isOpinion: boolean } => {
    const course = courses.find((c) => toScheduleCourse(c).key === key);
    if (!course || !rawReason) return { text: rawReason, isOpinion: false };
    const parsedClass = profile.className ? parseClassName(profile.className) : null;
    const merged = mergeCourseInsights(extractOfficialInsights(course, parsedClass), insightsMap?.get(course.code));
    const check = verifyAiReason(rawReason, merged);
    return { text: rawReason, isOpinion: check.unverifiedOpinion };
  };

  const openPreview = (draft: Omit<PendingPreview, 'removedKeys' | 'warnings' | 'blockers'>) => {
    setMode('plan');
    const trial = onPreview?.(draft.changes);
    const next: PendingPreview = {
      ...draft,
      removedKeys: trial?.status === 'applied' ? trial.diff.removed : [],
      warnings: trial?.status === 'applied' ? [...new Set(trial.warnings.map(({ message }) => message))] : [],
      blockers: trial?.status === 'rejected' ? [...new Set(trial.violations.map(({ message }) => message))] : [],
    };
    setPendingPreview(next);
    const previewCourses = next.addedKeys.flatMap((key) => {
      const c = catalog.get(key);
      return c ? [c] : [];
    });
    onPreviewCourses?.(previewCourses, '整理好了，建議已標在志願表上，你看看要不要套用。');
    buddy?.aiResult('answered', next.answer.length);
    setAnnounce('小山已整理好建議，請預覽後決定是否套用。');
  };

  const applyPreview = () => {
    if (!pendingPreview) return;
    const current = pendingPreview;
    clearPreview();
    const result = onApply(current.changes, current.label);
    if (result.status === 'applied') {
      const changedKeys = result.diff.added.length ? result.diff.added : current.addedKeys;
      onAppliedKeys?.(changedKeys);
    }
    finish(result, current.answer, current.corrections, current.changes, current.label, current.demo, current.light);
  };

  const runLocalWishlistAssist = (text: string) => {
    setMode('plan');
    clearPreview();
    const entries = currentEntries();
    if (/保留|不保留/.test(text)) {
      const answer = '「不保留」不等於退選。已選上的課預設「保留」，同時段高志願會因此落選；把已選上的備案設成「不保留」、高志願設成「保留」，若高志願有缺額遞補上，系統才會自動換課；若沒補上仍保有原來的課。不要的課請自己刪除。';
      buddy?.aiResult('answered', answer.length);
      reply({ kind: 'answered', demo: true, answer });
      return;
    }
    if (/檢查|清單/.test(text) && rules) {
      const sim = simulateWishlist(entries, profile, rules, { termLabel });
      const lines = sim.warnings.length
        ? sim.warnings.map((w) => `・${w.message}`).join('\n')
        : `目前沒有發現規則衝突；如果每門都有位子會拿到 ${sim.credits} 學分（一階 ${sim.stage1Count} 門、二階 ${sim.stage2Count} 門）。`;
      const answer = `（固定規則檢查，免金鑰）\n${lines}`;
      buddy?.aiResult('answered', answer.length);
      reply({ kind: 'answered', demo: true, answer });
      return;
    }

    // 嘗試替缺少備案的二階時段或空堂找一門真實課程（優先符合「不用考試」需求）
    const existingKeys = new Set(entries.map((e) => e.course.key));
    const wantsNoExam = /不用考試|沒考試|沒有考試|無考試/.test(text);
    const parsedClass = profile.className ? parseClassName(profile.className) : null;
    const analysis = rules ? buildSlotGroups(entries, rules, { profile, termLabel }) : null;
    const singleton = analysis?.slotGroups.find((g) => g.stage === 2 && g.entries.length === 1);

    let candidate: Course | undefined;
    if (singleton && rules) {
      const targetMeetings = occupiedMeetings(singleton.entries[0]!);
      const pool = courses.filter((course) => {
        const sc = toScheduleCourse(course);
        if (existingKeys.has(sc.key)) return false;
        if (registrationStage(sc, rules).stage !== 2) return false;
        const elig = evaluateEligibility(sc.eligibility, profile, { termLabel });
        if (elig.status === 'blocked' || elig.status === 'unavailable') return false;
        return sc.meetings.some((m) => targetMeetings.some((tm) => m.day === tm.day && m.start < tm.end && tm.start < m.end));
      });
      candidate = (wantsNoExam ? pool.find((c) => insightsMap?.get(c.code)?.hasExam === 'none') : undefined) ?? pool[0];
    }

    if (!candidate) {
      const demoPickKey = pickDemoCourse(courses, catalog, entries, demoOptions);
      if (demoPickKey) candidate = courses.find((c) => toScheduleCourse(c).key === demoPickKey);
    }

    if (!candidate) {
      const answer = '（示範・免金鑰）目前快照裡找不到可直接加入的建議課，可以先在「找課」調整篩選，或設定 Gemini 金鑰讓小山讀完整需求。';
      buddy?.aiResult('answered', answer.length);
      reply({ kind: 'answered', demo: true, answer });
      return;
    }

    const sc = toScheduleCourse(candidate);
    const merged = mergeCourseInsights(extractOfficialInsights(candidate, parsedClass), insightsMap?.get(candidate.code), aiInsightsMap?.get(candidate.code));
    const why = merged.summaryText || merged.chips.slice(0, 3).map((c) => c.label).join('・') || '符合目前時段與條件的本學期課程。';
    const changes: Change[] = [{ type: 'addToSchedule', key: sc.key }];
    const answer = singleton
      ? `（示範・免金鑰）我看了一下志願表，幫「${singleton.entries[0]!.course.title}」的同時段挑了一個備案「${candidate.title}」。接上你的 Gemini 金鑰後就能照整段需求客製化排志願。`
      : `（示範・免金鑰）先從本學期真實課程挑了一門「${candidate.title}」給你試看預覽與套用；接上你的 Gemini 金鑰就能照完整條件排整份志願表。`;
    openPreview({
      demo: true,
      answer,
      changes,
      addedKeys: [sc.key],
      reasons: { [sc.key]: why },
      corrections: [],
      label: `示範：加入「${candidate.title}」`,
    });
  };

  const send = async (text: string) => {
    if (!text || busy) return;
    const seq = ++requestSeq.current;
    clearPreview();
    setBusy(true);
    setAnnounce('小山想一下…');
    buddy?.aiStart();
    const insightsByCode = insightsMap
      ? new Map<string, PromptCourseInsight>(
        [...insightsMap.entries()].map(([code, ins]) => [
          code,
          { chips: ins.chips.map((c) => c.label), ...(ins.summaryText ? { summary: ins.summaryText } : {}) },
        ]),
      )
      : undefined;
    const plan = await planWithAi({
      client,
      request: text,
      termLabel,
      planner,
      catalog,
      courses,
      ...(wishlistMode ? { wishlistMode: true } : {}),
      ...(insightsByCode ? { insightsByCode } : {}),
      ...(rules ? { rules } : {}),
      ...(profile.className ? { className: profile.className } : {}),
    });
    if (!alive.current || requestSeq.current !== seq) return;
    setBusy(false);
    if (plan.status === 'failed') {
      buddy?.aiResult('failed', 0);
      setHasKey(client.hasKey());
      reply({ kind: 'failed', message: plan.message });
      return;
    }
    if (!plan.changes.length) {
      const answer = plan.answer || 'AI 沒有修改課表。';
      buddy?.aiResult('answered', answer.length);
      reply({ kind: 'answered', answer }, plan.fellBack);
      return;
    }
    const label = wishlistMode ? 'AI 已更新志願表' : 'AI 已修改課表';
    if (wishlistMode) {
      openPreview({
        demo: false,
        answer: plan.answer || '整理好志願表建議了，請確認以下變動：',
        changes: plan.changes,
        addedKeys: addedKeysFrom(plan.changes),
        reasons: plan.reasons ?? {},
        corrections: plan.corrections,
        label,
        light: plan.fellBack,
      });
      return;
    }
    finish(onApply(plan.changes, label), plan.answer, plan.corrections, plan.changes, label, false, plan.fellBack);
  };

  const cancelThinking = () => {
    requestSeq.current += 1;
    setBusy(false);
    buddy?.aiCancel();
    setAnnounce('已取消這次整理。');
  };

  const submitText = (rawText: string) => {
    const text = rawText.trim();
    if (!text || busy || !ready) return;
    setMode('plan');
    say('you', text);
    if (!aiReady) {
      if (wishlistMode) {
        runLocalWishlistAssist(text);
        return;
      }
      if (setupOpen) return;
      pending.current = text;
      setSetupOpen(true);
      setAnnounce('先設定 AI，設定好會自動送出剛才那句。');
      return;
    }
    void send(text);
  };

  const submit = () => {
    const text = request.trim();
    if (!text || busy || !ready || (!wishlistMode && setupOpen && !aiReady)) return;
    setRequest('');
    submitText(text);
  };

  // 階段切換等外部事件變動時，一併清掉尚未套用的預覽，避免課表虛線已消失但面板仍留「套用／不要」。
  const lastResetKey = useRef(previewResetKey);
  useEffect(() => {
    if (previewResetKey !== lastResetKey.current) {
      lastResetKey.current = previewResetKey;
      clearPreview();
    }
  }, [previewResetKey]);

  // 從桌機助理區、課程卡、格子詳情、登記清單、更多選單觸發的小山入口
  const seenExternalNonce = useRef(0);
  useEffect(() => {
    if (!externalAsk || externalAsk.nonce === seenExternalNonce.current) return;
    seenExternalNonce.current = externalAsk.nonce;
    if (externalAsk.mode === 'key') {
      setMode('plan');
      setSetupOpen(true);
      return;
    }
    if (externalAsk.mode === 'screenshot') {
      setMode('screenshot');
      return;
    }
    if (externalAsk.text.trim()) submitText(externalAsk.text);
  }, [externalAsk]);

  const saveKey = () => {
    // 金鑰直接從輸入框交給用戶端閉包，不經過 React 狀態；存好就清空輸入框。
    const input = keyInput.current;
    if (!input) return;
    try {
      client.setKey(input.value, remember);
      input.value = '';
      setKeyError('');
      setHasKey(true);
      setSetupOpen(false);
      setTimeout(() => composer.current?.focus(), 0);
    } catch {
      input.value = '';
      setKeyError('這不像 Gemini 金鑰：請從 Google AI Studio 複製完整的金鑰再貼上。');
    }
  };
  // 設定完成（同意＋金鑰，不論哪個先好）就送出等著的那一句；只在這裡送，送完就清掉。
  useEffect(() => {
    if (!aiReady || !pending.current) return;
    const text = pending.current;
    pending.current = null;
    setSetupOpen(false);
    setMode('plan');
    void send(text);
    // 只在「剛設定好」時跑一次（send 每次渲染都是新函式，不放進依賴）。
  }, [aiReady]);
  const chooseMode = (next: Mode) => {
    // 換到別的模式就不再自動送出排課那句，也不再盯著確認按鈕。留在排課（例如按「設定 AI」）不算換模式，那句要留著。
    if (next !== 'plan') pending.current = null;
    buddy?.aiConfirmDone();
    setMode(next);
  };
  const removeKey = () => {
    pending.current = null;
    client.removeKey();
    setHasKey(false);
  };

  const currentEntries = () => {
    const items = planner.plans.find(({ id }) => id === planner.activePlanId)?.items ?? [];
    return items.flatMap((item) => {
      const course = catalog.get(item.key);
      return course ? [{ course, item }] : [];
    });
  };
  const demoOptions = {
    freeDays: planner.preferences.freeDays,
    ...(planner.preferences.noEarly ? { noEarly: true } : {}),
    ...(maximumCredits !== undefined ? { maximumCredits } : {}),
  };

  // 示範 1（條件加課）：不呼叫 AI，依官方通識類別與目前空堂／偏好從本學期快照挑一門課，一樣可以復原。
  const demo = () => {
    if (busy) return;
    setMode('plan');
    say('you', '看示範');
    const pick = pickDemoCourse(courses, catalog, currentEntries(), demoOptions);
    if (!pick) {
      reply({ kind: 'answered', demo: true, answer: '示範：這學期的資料裡找不到符合目前空堂與條件的課。' });
      return;
    }
    const changes: Change[] = [{ type: 'addToSchedule', key: pick }];
    const result = onApply(changes, '示範：AI 已修改課表');
    const answer = result.status === 'rejected'
      ? `（示範）試著加入「${titleOf(pick)}」，但被規則擋下來了，課表沒有被改動。`
      : `（示範）我幫你加了「${titleOf(pick)}」。真正使用時，AI 會照你的需求搜課與排課。`;
    finish(result, answer, [], changes, '示範：AI 已修改課表', true);
  };

  // 示範 2（衝堂護欄）：模擬 AI 提出衝堂的變更，實際交給固定規則先擋下，課表維持原樣。
  const demoClash = () => {
    if (busy) return;
    setMode('plan');
    say('you', '試試衝堂攔截');
    const clash = pickDemoClash(courses, catalog, currentEntries(), demoOptions);
    if (!clash) {
      reply({ kind: 'answered', demo: true, answer: '（示範）目前的課程資料裡找不到同時段衝堂的課可以演練攔截。' });
      return;
    }
    const changes: Change[] = clash.keys.map((key) => ({ type: 'addToSchedule', key }));
    const answer = clash.keys.length === 1
      ? `（示範）模擬 AI 試著加一門與「${titleOf(clash.clashWith)}」衝堂的「${titleOf(clash.keys[0]!)}」，已照固定規則先擋下，課表沒有被亂改。`
      : `（示範）模擬 AI 同時排入衝堂的「${titleOf(clash.keys[0]!)}」與「${titleOf(clash.keys[1]!)}」，已照固定規則先擋下，課表沒有被亂改。`;
    finish(onApply(changes, '示範：衝堂攔截'), answer, [], changes, '示範：衝堂攔截', true);
  };

  // 示範 3（空堂一次補 2 門）：動態挑兩門不互相衝堂且符合偏好的課，體驗一次多門修改＋一鍵全部復原。
  const demoBatch = () => {
    if (busy) return;
    setMode('plan');
    say('you', '試試一次補 2 門');
    const picks = pickDemoBatch(courses, catalog, currentEntries(), 2, demoOptions);
    if (!picks.length) {
      reply({ kind: 'answered', demo: true, answer: '（示範）目前的空堂與條件下，暫時找不到可以補進去的課。' });
      return;
    }
    const changes: Change[] = picks.map((key) => ({ type: 'addToSchedule', key }));
    const label = picks.length > 1 ? `示範：一次補 ${picks.length} 門課` : '示範：AI 已修改課表';
    const result = onApply(changes, label);
    const names = picks.map((key) => `「${titleOf(key)}」`).join('、');
    const answer = result.status === 'rejected'
      ? `（示範）試著補入 ${names}，但被規則擋下來了，課表沒有被改動。`
      : `（示範）一次幫你補了 ${picks.length} 門不衝堂的課：${names}。不滿意可以一鍵「復原」全部退回。`;
    finish(result, answer, [], changes, label, true);
  };

  const lastApplied = [...messages].reverse().find((message) => message.from === 'buddy' && message.outcome.kind === 'applied');
  const latestConfirm = [...messages].reverse().find((message) => message.from === 'buddy' && message.outcome.kind === 'confirm' && !message.resolved);
  const markUndone = (match: (message: Message) => boolean) =>
    setMessages((list) => list.map((message) => (message.from === 'buddy' && match(message) ? { ...message, undone: true } : message)));
  const undo = (id: number) => {
    markUndone((message) => message.id === id);
    onUndo?.();
  };
  // 回覆卡上看得到「復原」時告訴 App（2026-12-13 UX 審查 #24：桌機底部提示條不要同時再放一顆）。
  const cardUndo = visible && mode === 'plan' && onUndo && lastApplied?.from === 'buddy' && lastApplied.outcome.kind === 'applied' && !lastApplied.undone && undoLabel === lastApplied.outcome.label
    ? lastApplied.outcome.label
    : null;
  const reportCardUndo = useRef(onCardUndo);
  reportCardUndo.current = onCardUndo;
  useEffect(() => { reportCardUndo.current?.(cardUndo); }, [cardUndo]);
  useEffect(() => () => reportCardUndo.current?.(null), []);
  // 從底部提示復原時，把最新一則已套用、標籤相同的回覆標成已復原。
  useEffect(() => {
    if (!undone) return;
    setMessages((list) => {
      const target = [...list].reverse().find((message) => message.from === 'buddy' && message.outcome.kind === 'applied');
      return list.map((message) => (message === target && message.from === 'buddy' && message.outcome.kind === 'applied' && message.outcome.label === undone.label ? { ...message, undone: true } : message));
    });
  }, [undone]);

  const setupCard = (
    <div className="flex items-start gap-2.5">
      <Xiaoshan size={32} mood="idle" />
      <div className="raised min-w-0 flex-1 space-y-2 rounded-2xl rounded-tl-sm px-3 py-2">
        {!accepted ? (
          <>
            <p className="font-medium">用 AI 之前先確認一下：</p>
            <label className="flex items-start gap-2">
              <input ref={ageBox} type="checkbox" className="checkbox checkbox-sm mt-0.5" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
              <span>
                我已年滿 18 歲，並讀過 <a className="link" href={GEMINI_TERMS_URL} target="_blank" rel="noopener noreferrer">Gemini API 條款</a>
              </span>
            </label>
            <p className="text-xs text-base-content/75">你打的字會送到 Google，不要寫姓名、學號、成績。</p>
            <details className="text-xs text-base-content/75">
              <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-4">了解更多</summary>
              <p>送出的需求與必要的課程資料會交給 Google 處理；免費額度的內容可能被用來改進 Google 產品。完整說明在<a className="link" href="/privacy#gemini">隱私說明</a>。</p>
            </details>
          </>
        ) : (
          // 不用 <form> 與密碼欄位：瀏覽器會把「送出後消失的密碼表單」當成登入、提議儲存，金鑰就會被長期存下來。
          <div role="group" aria-label="金鑰設定" className="space-y-2">
            <p>貼上你的 Gemini 金鑰：Google 免費給你的一串英數字，小山靠它才能用 AI。</p>
            <details className="text-xs">
              <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-4">怎麼拿到金鑰？</summary>
              <ol className="list-decimal space-y-0.5 pl-5">
                <li>用 Google 帳號登入 <a className="link" href={KEY_HELP_URL} target="_blank" rel="noopener noreferrer">Google AI Studio</a>。</li>
                <li>在「API keys」建立金鑰。</li>
                <li>複製那串字，貼到下面。不用付費。</li>
              </ol>
            </details>
            <label className="input input-sm min-h-11 w-full">
              <KeyRound className="size-4" aria-hidden="true" />
              <span className="sr-only">Gemini 金鑰</span>
              <input
                ref={keyInput}
                type="text"
                className="key-mask"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore=""
                data-lpignore="true"
                data-form-type="other"
                placeholder="貼上 Gemini 金鑰"
                onKeyDown={(event) => { if (event.key === 'Enter') saveKey(); }}
              />
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" className="checkbox checkbox-sm" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
              這個分頁記住金鑰（關掉分頁就清除）
            </label>
            {keyError && <p role="alert" className="text-coral-ink">{keyError}</p>}
            <button type="button" className="btn btn-primary btn-sm min-h-11 gap-1.5" onClick={saveKey}>使用這把金鑰</button>
            <p className="text-xs text-base-content/75">金鑰只留在這個分頁，重新整理要再貼一次。其他說明見<a className="link" href="/privacy#gemini">隱私說明</a>。</p>
          </div>
        )}
      </div>
    </div>
  );

  const bubble = (message: Message) => {
    if (message.from === 'you') {
      return (
        <div key={message.id} className="flex justify-end">
          <p className="bubble-student max-w-[85%] px-3 py-2 whitespace-pre-wrap">{message.text}</p>
        </div>
      );
    }
    const { outcome } = message;
    if (outcome.kind === 'failed') return <p key={message.id} role="alert" data-ai-outcome="failed" className="ai-result ai-result-blocked font-medium">{outcome.message}</p>;
    return (
      <div key={message.id} className="flex items-start gap-2.5">
        <Xiaoshan size={32} mood={outcome.kind === 'rejected' ? 'worried' : outcome.kind === 'applied' ? 'happy' : 'idle'} />
        <div className="bubble-xiaoshan min-w-0 flex-1 space-y-2 px-3 py-2">
          {outcome.kind === 'applied' && (
            <div data-ai-outcome="applied" className="ai-result ai-result-applied space-y-1">
              <p className="font-semibold">
                {outcome.demo && <span className={demoBadge}>示範</span>}
                已幫你{[
                  outcome.added.length ? `加入 ${outcome.added.length} 門課` : '',
                  outcome.removed.length ? `移出 ${outcome.removed.length} 門課` : '',
                ].filter(Boolean).join('、') || '修改課表'}
                。{outcome.backups > 0 && `改動前的課表已另存成自動備案。`}
              </p>
              {outcome.added.length > 0 && <p className="text-base-content/90">加入：{outcome.added.map(titleOf).join('、')}</p>}
              {outcome.removed.length > 0 && <p className="text-base-content/90">移出：{outcome.removed.map(titleOf).join('、')}</p>}
            </div>
          )}
          {(outcome.kind === 'applied' || outcome.kind === 'confirm') && outcome.corrections.map(({ from, key }) => (
            <p key={from} className="text-xs text-base-content/75">已修正課號：AI 寫的 {from} 改成 {catalog.get(key)?.code ?? key}（{titleOf(key)}）。</p>
          ))}
          {outcome.kind === 'rejected' && (
            <div data-ai-outcome="rejected" className="ai-result ai-result-blocked space-y-1">
              <p className="font-semibold">
                {outcome.demo && <span className={demoBadge}>示範</span>}
                <span>沒有修改課表，因為：</span>
              </p>
              <ul className="list-disc space-y-0.5 pl-5 text-base-content">{outcome.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
            </div>
          )}
          {outcome.kind === 'answered' && outcome.demo && (
            <p className="font-medium"><span className={demoBadge}>示範</span></p>
          )}
          {outcome.kind === 'confirm' && (message.resolved ? <p className="text-xs text-base-content/75">已處理。</p> : (
            <div data-ai-outcome="confirm" className="ai-result ai-result-note space-y-2">
              <p>改動前要另存自動備案，但自動備案已滿。要刪掉最舊的 {outcome.replace} 份再套用嗎？</p>
              <button
                {...(message === latestConfirm ? { ref: confirmButton } : {})}
                type="button"
                className="btn btn-primary btn-sm min-h-11 gap-1.5"
                onClick={() => {
                  // 先標成已處理，按鈕就不能再按第二次（不然會多刪備案、蓋掉復原點）。
                  setMessages((list) => list.map((item) => (item.id === message.id ? { ...item, resolved: true } : item)));
                  buddy?.aiConfirmDone();
                  const applied = onApply(outcome.changes, outcome.label, true);
                  if (applied.status === 'applied' && applied.diff.added.length) onAppliedKeys?.(applied.diff.added);
                  finish(applied, outcome.answer, outcome.corrections, outcome.changes, outcome.label, outcome.demo);
                }}
              >
                刪掉最舊的 {outcome.replace} 份並套用
              </button>
            </div>
          ))}
          {outcome.answer && <AnswerText text={outcome.answer} knownCodes={knownCodes} />}
          {outcome.kind === 'answered' && <p className="text-xs text-base-content/75">這次沒有改動課表。</p>}
          {message.light && <p className="text-xs text-base-content/75">主要模型現在很忙，這次改用輕量模型，結果可能比較簡略；不滿意可以稍後再問一次。</p>}
          {outcome.kind === 'applied' && (
            message.undone ? <p className="text-xs text-base-content/75">已復原這次修改。</p> : (
              <div className="flex flex-wrap gap-2 pt-0.5">
                {onShowTimetable && (
                  <button type="button" className={cardAction} onClick={onShowTimetable}><CalendarDays className="size-4 text-mist-ink" aria-hidden="true" />看課表</button>
                )}
                {onUndo && message === lastApplied && undoLabel === outcome.label && !message.undone && (
                  <button type="button" className={cardAction} onClick={() => undo(message.id)}><Undo2 className="size-4 text-base-content/75" aria-hidden="true" />復原</button>
                )}
              </div>
            )
          )}
        </div>
      </div>
    );
  };

  const demoHandlers = { pick: demo, clash: demoClash, batch: demoBatch } as const;
  const wishlistDemoHandlers = {
    backup: () => {
      if (busy) return;
      say('you', '試試挑同格備案');
      runLocalWishlistAssist('幫還沒有備案的時段挑一門備案');
    },
    check: () => {
      if (busy) return;
      say('you', '檢查志願表規則');
      runLocalWishlistAssist('幫我檢查這份志願清單');
    },
  } as const;
  // 沒金鑰（2026-12-13 UX 審查 #9）：固定條件查得到的建議直接搜尋；要 AI 的建議放到示範後面，寫明要金鑰。有金鑰時照舊全部帶進輸入框。
  const localFirst = !hasKey && Boolean(onLocalAsk);
  const suggestions = briefing?.suggestions ?? [];
  const quickAsks = localFirst ? suggestions.filter(({ local }) => local) : suggestions;
  const keyAsks = localFirst && features.orb ? suggestions.filter(({ local }) => !local) : [];
  const fillComposer = (text: string) => { setRequest(text); composer.current?.focus(); };
  const needsAi = mode === 'career' || mode === 'screenshot';
  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 text-sm">
      {wishlistMode && (
        <div className="flex items-center gap-2.5">
          <span className="flex w-12 shrink-0 justify-center" aria-hidden="true">
            <Xiaoshan size={44} mood={busy ? 'thinking' : pendingPreview ? 'happy' : 'idle'} />
          </span>
          <div className="min-w-0 flex-1 leading-snug">
            <h3 tabIndex={-1} className="text-lg font-bold outline-none">小山</h3>
            <p className="text-xs text-mist-ink">
              {busy ? '正在整理…' : aiReady ? '已接上你的 Gemini 金鑰' : '示範模式・接上你的金鑰就能真的回答'}
            </p>
          </div>
          {buddy && (
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-11 shrink-0 gap-1 px-2 text-xs text-base-content/75"
              aria-pressed={quiet}
              onClick={() => buddy.setQuiet(!quiet)}
            >
              {quiet ? <Volume2 className="size-4" aria-hidden="true" /> : <VolumeX className="size-4" aria-hidden="true" />}
              <span>{quiet ? '讓小山回來' : '讓小山安靜'}</span>
            </button>
          )}
        </div>
      )}
      {modes.length > 1 && (
        <div role="group" aria-label="小山能幫的事" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {modes.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              disabled={busy}
              className={`btn btn-sm min-h-11 shrink-0 gap-1.5 ${mode === id ? 'tab-selected' : ''}`}
              onClick={() => chooseMode(id)}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      <div ref={thread} className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-1">
        {mode === 'plan' && (
          <>
            {briefing && (
              // 今日重點（參考 Claude Duet）：志願表模式去除易被裁切的圓環背景，直接用凸起小山泡泡。
              <div className={wishlistMode ? 'bubble-xiaoshan p-3' : 'duet-rings relative overflow-hidden rounded-2xl p-3'}>
                <div className="flex items-start gap-2.5">
                  {!wishlistMode && <Xiaoshan size={32} mood={briefing.mood} />}
                  <div className={wishlistMode ? 'min-w-0 flex-1' : 'raised min-w-0 flex-1 rounded-2xl rounded-tl-sm px-3 py-2'}>
                    <p className="font-bold text-base-content">嗨！幫你看了一下課表：</p>
                    <ul className="mt-1 space-y-0.5 text-base-content/85">{briefing.lines.map((line) => <li key={line}>{line}</li>)}</ul>
                  </div>
                </div>
                {clashFix && (
                  <div className={`mt-2.5 ${wishlistMode ? '' : 'pl-10'}`}>
                    <button type="button" className="btn btn-primary btn-sm h-auto min-h-11 gap-1 whitespace-normal py-1 text-left text-xs" aria-label={clashFix.description} onClick={clashFix.onClick}>
                      <ArrowLeftRight className="size-4 shrink-0" aria-hidden="true" />{clashFix.description}
                    </button>
                  </div>
                )}
                {quickAsks.length > 0 && (
                  <div className={`mt-2.5 flex flex-wrap gap-1.5 ${wishlistMode ? '' : 'pl-10'}`} role="group" aria-label="可以這樣問">
                    {quickAsks.map(({ text, local }) => (
                      <button
                        key={text}
                        type="button"
                        className="btn btn-sm min-h-11 text-xs"
                        disabled={localFirst && !ready}
                        onClick={() => { if (localFirst && local) onLocalAsk?.(local); else fillComposer(text); }}
                      >
                        {localFirst && local ? local.label : text}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {features.demo && !hasKey && (
              wishlistMode ? (
                messages.length === 0 ? (
                  <div role="group" aria-label="免金鑰示範" className="raised space-y-1.5 rounded-2xl px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                      <p className="text-xs font-bold text-mist-ink">免金鑰直接體驗</p>
                      <span className="text-xs text-base-content/70">不連網・先預覽再套用</span>
                    </div>
                    <ul className="space-y-1.5">
                      {WISHLIST_DEMO_SCENARIOS.map(({ id, label, note, primary }) => (
                        <li key={id} className="flex items-center justify-between gap-2.5 border-t border-base-300 pt-1.5 first:border-t-0 first:pt-0">
                          <p className="min-w-0 flex-1 text-xs leading-relaxed text-base-content/80">{note}</p>
                          <button
                            type="button"
                            className={`btn btn-sm min-h-11 shrink-0 text-xs ${primary ? 'btn-primary' : ''}`}
                            onClick={wishlistDemoHandlers[id]}
                            disabled={!ready || busy}
                          >
                            {label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div role="group" aria-label="免金鑰示範" className="raised flex flex-wrap items-center gap-1.5 rounded-2xl px-3 py-2">
                    <span className="mr-1 text-xs font-bold text-mist-ink">其他示範：</span>
                    {WISHLIST_DEMO_SCENARIOS.map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        className="btn btn-sm min-h-11 text-xs"
                        onClick={wishlistDemoHandlers[id]}
                        disabled={!ready || busy}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )
              ) : messages.length === 0 ? (
                <div role="group" aria-label="免金鑰示範" className="raised space-y-1.5 rounded-2xl px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <p className="text-xs font-bold text-mist-ink">免金鑰直接體驗</p>
                    <span className="text-xs text-base-content/70">示範（不用金鑰、不連網）・可一鍵復原</span>
                  </div>
                  <ul className="space-y-2">
                    {DEMO_SCENARIOS.map(({ id, label, note, primary }) => (
                      <li key={id} className="flex items-center justify-between gap-3 border-t border-base-300 pt-2 first:border-t-0 first:pt-0">
                        <p className="min-w-0 flex-1 text-xs leading-relaxed text-base-content/80">{note}</p>
                        <button
                          type="button"
                          className={`btn btn-sm min-h-11 shrink-0 text-xs ${primary ? 'btn-primary' : ''}`}
                          onClick={demoHandlers[id]}
                          disabled={!ready || busy}
                        >
                          {label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div role="group" aria-label="免金鑰示範" className="raised flex flex-wrap items-center gap-1.5 rounded-2xl px-3 py-2.5">
                  <span className="mr-1 text-xs font-bold text-mist-ink">其他示範：</span>
                  {DEMO_SCENARIOS.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      className="btn btn-sm min-h-11 text-xs"
                      onClick={demoHandlers[id]}
                      disabled={!ready || busy}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )
            )}
            {keyAsks.length > 0 && (
              <div role="group" aria-label="設定金鑰後可以問" className="flex flex-wrap items-center gap-1.5 px-1">
                <span className="mr-1 inline-flex items-center gap-1 text-xs text-base-content/75"><KeyRound className="size-3.5" aria-hidden="true" />設定金鑰後可以問：</span>
                {keyAsks.map(({ text }) => (
                  <button key={text} type="button" className="btn btn-sm min-h-11 text-xs" onClick={() => fillComposer(text)}>{text}</button>
                ))}
              </div>
            )}
            <div className="space-y-3">{messages.map(bubble)}</div>
            {pendingPreview && (
              <section aria-label="小山建議預覽" className="space-y-2">
                <div className="bubble-xiaoshan px-3 py-2 text-sm leading-relaxed">
                  {pendingPreview.demo && <span className={demoBadge}>示範</span>}
                  <AnswerText text={pendingPreview.answer} knownCodes={knownCodes} />
                </div>
                {pendingPreview.addedKeys.length > 0 && (
                  <ul className="space-y-1.5">
                    {pendingPreview.addedKeys.map((key) => {
                      const rawWhy = pendingPreview.reasons[key] ?? '';
                      const verified = formatVerifiedReason(key, rawWhy);
                      return (
                        <li key={key} className="raised grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 rounded-xl px-3 py-2 text-sm">
                          <Plus className="mt-0.5 size-4.5 shrink-0 text-mist-ink" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="font-bold">{titleOf(key)}</p>
                            {verified.text && (
                              <p className="mt-0.5 text-xs text-base-content/75">
                                {verified.isOpinion && <span className="gchip gchip-note mr-1">小山的看法</span>}
                                {verified.text}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {pendingPreview.removedKeys.length > 0 && (
                  <ul aria-label="會移出的課" className="space-y-1.5">
                    {pendingPreview.removedKeys.map((key) => (
                      <li key={key} className="raised grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 rounded-xl px-3 py-2 text-sm">
                        <Minus className="mt-0.5 size-4.5 shrink-0 text-error" aria-hidden="true" />
                        <p className="min-w-0 font-bold">移出：{titleOf(key)}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {pendingPreview.warnings.length > 0 && (
                  <ul aria-label="套用前要注意" className="space-y-1 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
                    {pendingPreview.warnings.map((message) => <li key={message}>・{message}</li>)}
                  </ul>
                )}
                {pendingPreview.blockers.length > 0 ? (
                  <>
                    <ul aria-label="不能套用的原因" className="space-y-1 rounded-xl border border-error/40 bg-error/10 px-3 py-2 text-sm">
                      {pendingPreview.blockers.map((message) => <li key={message}>・{message}</li>)}
                    </ul>
                    <p className="text-xs text-base-content/75">這些變動不符合選課規則，不能套用；可以換個說法再問小山。</p>
                  </>
                ) : (
                  <p className="text-xs text-base-content/75">標著「小山建議」的課會放進志願表。{onPreview ? '已先過選課規則檢查，套用後可以復原。' : '套用時會先過選課規則檢查，套用後可以復原。'}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  {pendingPreview.blockers.length === 0 && <button type="button" className="btn btn-primary min-h-11 px-4 text-sm" onClick={applyPreview}>套用</button>}
                  <button
                    type="button"
                    className="btn btn-sm min-h-11 px-4 text-sm"
                    onClick={() => {
                      clearPreview();
                      buddy?.aiCancel();
                    }}
                  >
                    不要
                  </button>
                </div>
              </section>
            )}
            {busy && (
              <div className="space-y-2">
                <div className="bubble-xiaoshan inline-flex items-center gap-2 px-3 py-2 text-sm text-base-content/80">
                  <Xiaoshan size={32} mood="thinking" />
                  <span>小山想一下…</span>
                  <span className="typing-dots" role="img" aria-label="小山正在整理"><i /><i /><i /></span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-mist-ink">
                  <span>真的模型可能要數十秒，可以先做別的事。</span>
                  <button type="button" className="btn btn-sm min-h-11 px-3 text-xs" onClick={cancelThinking}>取消</button>
                </div>
              </div>
            )}
            {setupOpen && !aiReady && setupCard}
            {setupOpen && aiReady && (
              <div className="raised space-y-2 rounded-2xl px-3 py-2.5 text-sm">
                <p className="font-bold">已接上你的 Gemini 金鑰</p>
                <p className="text-xs text-base-content/75">金鑰只保存在這台瀏覽器，可隨時移除或改用免金鑰示範。</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn btn-danger btn-sm min-h-11 text-xs" disabled={busy} onClick={() => { removeKey(); setSetupOpen(false); }}>
                    移除金鑰
                  </button>
                  <button type="button" className="btn btn-sm min-h-11 text-xs" onClick={() => setSetupOpen(false)}>
                    關閉
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {mode === 'qa' && ready && term && <QaSection source={syllabi} term={term} courses={courses} client={client} aiReady={aiReady} />}
        {needsAi && !aiReady && setupCard}
        {mode === 'career' && aiReady && ready && (
          <CareerSection client={client} termLabel={termLabel} courses={courses} candidateKeys={new Set(planner.candidates)} onAddCandidates={(changes, label) => { onApply(changes, label); }} />
        )}
        {mode === 'screenshot' && aiReady && ready && (
          <ScreenshotImport client={client} termLabel={termLabel} planner={planner} courses={courses} onAddCandidates={(changes, label) => { onApply(changes, label); }} />
        )}
      </div>

      {mode === 'plan' && features.orb && (
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => { event.preventDefault(); submit(); }}
        >
          <label className="min-w-0 flex-1">
            <span className="sr-only">想怎麼排</span>
            <textarea
              ref={composer}
              className="textarea min-h-11 w-full resize-none py-2.5"
              rows={2}
              value={request}
              maxLength={1000}
              placeholder="想怎麼排？例如：加一門週三下午的通識，不要早八"
              onChange={(event) => setRequest(event.target.value)}
              onKeyDown={(event) => {
                // Enter 送出、Shift＋Enter 換行；注音選字中的 Enter 不算。
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
              }}
            />
          </label>
          <button type="submit" className="btn btn-primary min-h-11 shrink-0 gap-1.5" disabled={!ready || busy || !request.trim() || (!wishlistMode && setupOpen && !aiReady)}>
            <Send className="size-4" aria-hidden="true" />{busy ? 'AI 處理中…' : '送出'}
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-base-content/75">
        {aiReady ? (
          <button type="button" className="btn btn-ghost btn-sm min-h-11 gap-1.5 px-2 font-medium" disabled={busy} onClick={removeKey}>
            <Trash2 className="size-4" aria-hidden="true" />移除金鑰
          </button>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm min-h-11 gap-1.5 px-2 font-medium text-mist-ink" onClick={() => { chooseMode('plan'); setSetupOpen(true); }}>
            <KeyRound className="size-4" aria-hidden="true" />設定 AI
          </button>
        )}
        <span className="min-w-0 flex-1 leading-relaxed">
          {setupOpen && !aiReady
            ? (pending.current ? '先完成上面的設定，設定好會自動送出剛才那句。' : '完成上面的確認並貼上 Gemini 金鑰，就能開始用 AI。')
            : wishlistMode
              ? '規則與資格會先檢查，套用後可以復原。'
              : '衝堂、鎖定課與學分會先檢查，做錯可以復原。'}
        </span>
      </div>
      <p role="status" className="sr-only">{announce}</p>
    </div>
  );
}
