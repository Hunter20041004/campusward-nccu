import {
  SELECTION_SYSTEM_URL,
  buildAddDropGuidance,
  buildRegistrationList,
  buildSlotGroups,
  candidateScheduleSummary,
  classRequiredCourses,
  creditLimits,
  creditMinimumNote,
  entryAutoEnrollInfo,
  evaluateEligibility,
  extractOfficialInsights,
  formatBatchCodes,
  formatRegistrationShareText,
  parseClassName,
  registrationStage,
  safeExternalUrl,
  simulateWishlist,
  toScheduleCourse,
  type Course,
  type EnrollmentRules,
  type IdentityProfile,
  type PlanItemResult,
  type ScheduleEntry,
  type SeasonCalendar,
  type SeasonPhaseId,
  type Stage1Result,
} from '@campusward/engine';
import {
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  ExternalLink,
  GraduationCap,
  Info,
  ListOrdered,
  Search,
  Send,
  Sparkles,
} from 'lucide-react';
import { useMemo, useRef } from 'react';
import { usePhone } from '../hooks/usePhone.ts';
import { BATCH_WARNING, CourseCode } from './CopyListPreview.tsx';
import { DAY_LABELS, formatCredits } from './labels.ts';

/** 教務處「本校選課」整合頁：選課須知、日程表、選課說明都在這一頁。 */
const OFFICIAL_RULES_URL = safeExternalUrl('https://aca.nccu.edu.tw/zh/服務項目/選課/本校選課-整合', ['aca.nccu.edu.tw']);

export interface NowPanelProps {
  phase: SeasonPhaseId;
  calendar: SeasonCalendar | null;
  entries: readonly ScheduleEntry[];
  courses: readonly Course[];
  profile: IdentityProfile;
  rules: EnrollmentRules;
  termLabel: string;
  differsFromLayered: boolean;
  /** 尚未設定系級／年級時，在「現在該做」上方嵌入精簡起點卡。 */
  startCard?: React.ReactNode;
  onOpenOrder: () => void;
  onOpenSearch: () => void;
  onRelayer: () => void;
  onAskAi: (prompt: string) => void;
  onChangePhase: (phase: SeasonPhaseId) => void;
  onMarkStage1: (key: string, result: Stage1Result) => void;
  onMarkFinal: (key: string, result: PlanItemResult) => void;
  onCopyList: (stage: 1 | 2, text: string, count: number) => void;
  onShareList: (stage: 1 | 2, text: string) => void;
  onFindSlotForCourse: (key: string) => void;
  onOpenCourse: (key: string) => void;
  onOpenSlot: (key: string) => void;
  onOpenScreenshot?: () => void;
  /** 有設系級時，一次把本班必修放進課表；沒給就不出現那顆按鈕。 */
  onAddRequired?: () => void;
  /** 正在看舊學期（顯示名稱）：只說這份不能拿來登記，不給複製和登記步驟。 */
  readOnlyTerm?: string;
  onBackToLatest?: () => void;
}

const isEnglish = (course: { official?: { language?: string } }) => {
  const lang = course.official?.language ?? '';
  return lang === '英文' || lang.startsWith('英');
};

function OfficialTasks({ tasks, defaultOpen, label = '在學校選課系統要做的事' }: { tasks: readonly string[]; defaultOpen: boolean; label?: string }) {
  if (!tasks.length) return null;
  return (
    <details open={defaultOpen} className="well mt-3 rounded-2xl px-3 py-1">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-mist-ink [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </summary>
      <ul className="list-disc space-y-1 pb-3 pl-5 text-sm leading-relaxed text-base-content">
        {tasks.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </details>
  );
}

/** 開新分頁到學校選課系統。 */
function SystemLink({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <a href={SELECTION_SYSTEM_URL} target="_blank" rel="noopener noreferrer" className={className}>
      {children}<ExternalLink className="size-4 shrink-0" aria-hidden="true" />
    </a>
  );
}

/** 從打開學校系統到確定登記成功的每一步（115 選課說明 p.5、8、9、14）；按鈕名稱照學校畫面寫。 */
function RegisterSteps() {
  return (
    <section aria-labelledby="register-steps" className="well mt-3 rounded-2xl px-3 py-2.5">
      <h4 id="register-steps" className="text-sm font-bold text-mist-ink">怎麼登記</h4>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
        <li>
          用電腦的 Chrome 或 Edge 打開
          <SystemLink className="inline-flex min-h-11 items-center gap-1 px-1 font-bold text-mist-ink underline underline-offset-2">學校選課系統</SystemLink>
        </li>
        <li>用學號和學校信箱的密碼登入。</li>
        <li>點「選課登記」，再點「遞補＆登記清單」。</li>
        <li>在「快捷加選」打 9 碼課號，按「加入我的登記清單」。一次打一門，看到「作業完成」再打下一門。</li>
        <li>每一門的「選課排序」填 1、2、3，不能重複。1 是最想上的。</li>
        <li>按「儲存並執行目前設定」，再按「確定儲存並執行以上設定」。</li>
        <li>回「遞補＆登記清單」看一次，每一門都在才算登記好。</li>
      </ol>
    </section>
  );
}

const FALLBACK_TASKS: Record<SeasonPhaseId, readonly string[]> = {
  prep: [
    '課程上線後可以先把課加進官方「追蹤清單」，但追蹤不等於登記。',
    '超修、減修或擋修申請請留意學校日程。',
    '正式登記限電腦 Chrome／Edge，學校選課系統不支援手機。',
  ],
  s1: [
    '一階沒上的課會被刪掉，還想上要在二階再登記一次。',
  ],
  s1res: [
    '到學校選課系統的「選課清單」確認一階結果，還沒出來就晚點再看。',
    '一階落選不列遞補且會自動刪除，還想修要在二階重新登記。',
  ],
  s2: [
    '二階沒上的課會自動列入遞補清單。',
  ],
  res: [
    '到選課清單逐班對照選上與遞補狀態。',
    '上傳截圖給小山前，請先裁掉學號、姓名和選課點數。',
  ],
  add: [
    '「不保留」不等於退選，不要的課要自己刪除。',
    '遞補加登記上限 50 科；最後一天下午會先排除衝堂再做最後遞補。',
    '加簽在學校系統的「加簽清單」登記，老師審完記得回去看，要你確認的課沒按「確認」就不算。',
  ],
};

export function NowPanel({
  phase,
  calendar,
  entries,
  courses,
  profile,
  rules,
  termLabel,
  differsFromLayered,
  startCard,
  onOpenOrder,
  onOpenSearch,
  onRelayer,
  onAskAi,
  onChangePhase,
  onMarkStage1,
  onMarkFinal,
  onCopyList,
  onShareList,
  onFindSlotForCourse,
  onOpenCourse,
  onOpenSlot,
  onOpenScreenshot,
  onAddRequired,
  readOnlyTerm,
  onBackToLatest,
}: NowPanelProps) {
  const phone = usePhone();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const startCardRef = useRef<HTMLDivElement>(null);
  const phaseSpec = calendar?.phases.find((p) => p.id === phase);
  const tasks = phaseSpec?.officialTasks.length ? phaseSpec.officialTasks : FALLBACK_TASKS[phase];
  const parsedClass = useMemo(() => (profile.className ? parseClassName(profile.className) : null), [profile.className]);
  const courseByKey = useMemo(() => new Map(courses.map((c) => [toScheduleCourse(c).key, c])), [courses]);

  const analysis = useMemo(
    () => buildSlotGroups(entries, rules, { profile, termLabel }),
    [entries, profile, rules, termLabel],
  );
  const sim = useMemo(
    () => simulateWishlist(entries, profile, rules, { phase, termLabel }),
    [entries, phase, profile, rules, termLabel],
  );
  const limits = useMemo(() => creditLimits(profile, rules), [profile, rules]);

  const regList = useMemo(
    () => (phase === 's1' || phase === 's2' ? buildRegistrationList(entries, phase === 's1' ? 1 : 2, profile, rules, { phase, termLabel }) : null),
    [entries, phase, profile, rules, termLabel],
  );

  const addDrop = useMemo(
    () => (phase === 'add' ? buildAddDropGuidance(entries, profile, rules) : null),
    [entries, phase, profile, rules],
  );

  // ── 0. 舊學期：只能看 ──
  if (readOnlyTerm) {
    return (
      <div className="space-y-3">
        <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">{readOnlyTerm} 的課表</h3>
        <p className="well rounded-2xl p-3 text-sm">這是 {readOnlyTerm} 的課表，不能拿來登記下學期。</p>
        {onBackToLatest && (
          <button type="button" className="btn btn-primary min-h-11 text-sm" onClick={onBackToLatest}>回到最新學期</button>
        )}
      </div>
    );
  }

  // ── 1. 準備期（prep）──
  if (phase === 'prep') {
    type AlertItem = { id: string; text: string; action?: { label: string; onClick: () => void } };
    const warnItems: AlertItem[] = [];
    const infoItems: AlertItem[] = [];
    const okItems: { id: string; text: string }[] = [];

    // 學分模擬摘要
    if (entries.length > 0) {
      const rangeNote = limits ? `（含不用登記的課；最少 ${limits.minimum}、最多 ${limits.maximum}）` : '（含不用登記的課）';
      if (limits && sim.credits < limits.minimum) {
        warnItems.push({
          id: 'credit-min',
          text: `如果每門都有位子，你會拿到 ${sim.credits} 學分${rangeNote}。學分不足，該學期的學分與成績都不計。${creditMinimumNote(profile) ?? ''}`,
          action: { label: `還差 ${limits.minimum - sim.credits} 學分，去挑`, onClick: onOpenSearch },
        });
      } else if (limits && sim.credits > limits.maximum) {
        warnItems.push({
          id: 'credit-max',
          text: `如果每門都有位子，你會拿到 ${sim.credits} 學分，超過上限 ${limits.maximum} 學分。`,
        });
      } else {
        okItems.push({
          id: 'credit-ok',
          text: `如果每門都有位子，你會拿到 ${sim.credits} 學分${rangeNote}。`,
        });
      }
    }

    // 資格被擋與不計入畢業學分檢查（最優先、屬「修不了或白修」用珊瑚警示）
    entries.forEach((entry) => {
      const full = courseByKey.get(entry.course.key);
      const elig = evaluateEligibility(entry.course.eligibility, profile, { termLabel });
      if (elig.status === 'blocked' || elig.status === 'unavailable') {
        warnItems.push({
          id: `blocked-${entry.course.key}`,
          text: `「${entry.course.title}」登記不到：${elig.reasons[0] ?? '資格限制'}。`,
          action: { label: '看課程卡', onClick: () => onOpenCourse(entry.course.key) },
        });
      }
      if (full) {
        const off = extractOfficialInsights(full, parsedClass);
        if (off.noCreditWarning) {
          warnItems.push({
            id: `nocred-${entry.course.key}`,
            text: `「${entry.course.title}」：${off.noCreditWarning}。`,
            action: { label: '看課程卡', onClick: () => onOpenCourse(entry.course.key) },
          });
        }
      }
    });

    // 模擬規則警示（去重已處理的學分上下限；no-backup 屬於一般建議放進 infoItems，不濫用珊瑚色）
    sim.warnings.forEach((warning, index) => {
      if (warning.kind === 'credit-minimum' || warning.kind === 'credit-maximum') return;
      if (warning.kind === 'no-backup') {
        const key = warning.courseKeys[0];
        infoItems.push({
          id: `nobk-${key ?? index}`,
          text: warning.message,
          ...(key ? { action: { label: '挑備案', onClick: () => onOpenSlot(key) } } : {}),
        });
        return;
      }
      if (warning.severity === 'warn') {
        warnItems.push({ id: `simw-${index}`, text: warning.message });
      } else {
        infoItems.push({ id: `simi-${index}`, text: warning.message });
      }
    });

    // 別系開、備註寫給這個班的課（資管一的初級會計學）：「全部排入」不會放，系級列收起來後就看不到了。
    if (parsedClass && entries.length > 0) {
      classRequiredCourses(courses, parsedClass).noted
        .filter(({ courses: sections }) => sections[0]?.official.requirementKind === '必修'
          && !entries.some((entry) => entry.course.title === sections[0]?.title || sections.some((course) => toScheduleCourse(course).key === entry.course.key)))
        .forEach(({ id, title, courses: sections }) => {
          infoItems.push({
            id: `noted-${id}`,
            text: `${sections[0]!.official.targetGroup}開給你們班的「${title}」還沒加，要修就放進來。`,
            action: { label: '看這門課', onClick: () => onOpenCourse(toScheduleCourse(sections[0]!).key) },
          });
        });
    }

    // 大一提醒
    if (profile.year === 1 || (!profile.level && !profile.className)) {
      infoItems.push({
        id: 'freshman-info',
        text: '大一提醒：國文、體育在二階登記，初選各只分 1 門；大學英文由外文中心灌檔，不用登記。',
      });
    }

    // 沒問題的項目收在可展開區
    analysis.sameSubjectGroups.forEach((group) => {
      okItems.push({
        id: `same-${group.subjectPrefix}`,
        text: `「${group.title}」登記了 ${group.entries.length} 班：分到前面那班，後面的班就不會再分。`,
      });
    });
    analysis.fixedEntries.forEach((entry) => {
      const full = courseByKey.get(entry.course.key);
      const off = full ? extractOfficialInsights(full, parsedClass) : null;
      if (entryAutoEnrollInfo(entry, profile).conditional) {
        infoItems.push({
          id: `confirm-${entry.course.key}`,
          text: `「${entry.course.title}」${entryAutoEnrollInfo(entry, profile).reason}。登記那天先看選課清單，沒有再自己登記。`,
        });
        return;
      }
      const examNote = off?.extraEvents.length ? `；${off.extraEvents.map((e) => `${e.date} ${e.label}`).join('、')}` : '';
      okItems.push({
        id: `fixed-${entry.course.key}`,
        text: `「${entry.course.title}」不用自己登記${examNote}。`,
      });
    });

    // 主按鈕要通到有東西的地方：有志願才排順序；什麼都沒排時，有系級就放必修，沒系級先去填。
    const canOrder = analysis.wishlistEntries.length > 0;
    const primary = canOrder
      ? { label: '整份志願順序', Icon: ListOrdered, onClick: onOpenOrder }
      : entries.length > 0
        ? null
        : profile.className
          ? (onAddRequired ? { label: '把必修放進來', Icon: GraduationCap, onClick: onAddRequired } : null)
          : startCard
            ? {
              label: '先填系級',
              Icon: GraduationCap,
              onClick: () => startCardRef.current?.querySelector<HTMLElement>('input, select')?.focus(),
            }
            : null;

    return (
      <div className="flex min-h-full flex-col">
        <div className="flex-1 space-y-2.5">
          <div>
            <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
              排好志願順序
            </h3>
            <p className="mt-1 text-sm text-base-content/75">
              {phaseSpec?.summary ?? '一階只能登記專業課，二階才有通識和體育。最想要、最搶手的排前面，同時段可以多放幾門當備案。'}
            </p>
          </div>

          {startCard && <div ref={startCardRef}>{startCard}</div>}

          {entries.length === 0 ? (
            <div className="well rounded-2xl p-3 text-sm text-base-content/80">
              {profile.className
                ? '還沒有課。先把必修放進來，再去挑想上的課。'
                : startCard
                  ? '還沒有課。在上面填系級，就能一次把必修放進來。'
                  : '還沒有課。先去找想上的課。'}
            </div>
          ) : (
            <>
              {(warnItems.length > 0 || infoItems.length > 0) && (
                <ul aria-label="需要注意的事" className="space-y-1.5">
                  {warnItems.map((item) => (
                    <li
                      key={item.id}
                      className="raised grid grid-cols-[20px_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 rounded-xl px-3 py-2 text-sm leading-relaxed sm:grid-cols-[20px_minmax(0,1fr)_auto]"
                    >
                      <CircleAlert className="size-4.5 shrink-0 self-start text-coral-ink sm:mt-0.5" aria-hidden="true" />
                      <span className="min-w-0">{item.text}</span>
                      {item.action && (
                        <button
                          type="button"
                          className="btn btn-sm col-start-2 min-h-11 shrink-0 justify-self-start px-3 text-xs sm:col-start-3 sm:justify-self-end"
                          onClick={item.action.onClick}
                        >
                          {item.action.label}
                        </button>
                      )}
                    </li>
                  ))}
                  {infoItems.map((item) => (
                    <li
                      key={item.id}
                      className="raised grid grid-cols-[20px_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 rounded-xl px-3 py-2 text-sm leading-relaxed sm:grid-cols-[20px_minmax(0,1fr)_auto]"
                    >
                      <Info className="size-4.5 shrink-0 self-start text-mist-ink sm:mt-0.5" aria-hidden="true" />
                      <span className="min-w-0">{item.text}</span>
                      {item.action && (
                        <button
                          type="button"
                          className="btn btn-sm col-start-2 min-h-11 shrink-0 justify-self-start px-3 text-xs sm:col-start-3 sm:justify-self-end"
                          onClick={item.action.onClick}
                        >
                          {item.action.label}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {okItems.length > 0 && (
                <details className="pt-0.5">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-mist-ink [&::-webkit-details-marker]:hidden">
                    <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
                    <span>其他 {okItems.length} 項沒問題</span>
                  </summary>
                  <ul className="space-y-1.5 pb-1">
                    {okItems.map((item) => (
                      <li key={item.id} className="raised grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 rounded-xl px-3 py-2 text-sm leading-relaxed">
                        <Check className="mt-0.5 size-4.5 shrink-0 text-mist-ink" aria-hidden="true" />
                        <span>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <div className="space-y-0.5 text-xs leading-relaxed text-base-content/75">
                <p>
                  這不是機率。假設每門課都有位子給你，照官方分發規則算出你會拿到哪些課；實際能不能上要看名額、身分別和選課點數，這些網站都沒有。
                </p>
                {OFFICIAL_RULES_URL && (
                  <a
                    href={OFFICIAL_RULES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center font-bold text-mist-ink underline underline-offset-2"
                  >
                    看學校的選課須知
                  </a>
                )}
              </div>
            </>
          )}

          <OfficialTasks tasks={tasks} defaultOpen={false} />
        </div>

        <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
          {primary && (
            <button type="button" className="btn btn-primary min-h-11 gap-1.5 text-sm" onClick={primary.onClick}>
              <primary.Icon className="size-4" aria-hidden="true" />{primary.label}
            </button>
          )}
          <button type="button" className={`btn min-h-11 gap-1.5 text-sm ${primary ? 'btn-sm' : 'btn-primary'}`} onClick={onOpenSearch}>
            <Search className="size-4" aria-hidden="true" />找課
          </button>
          {differsFromLayered && (
            <button type="button" className="btn btn-sm min-h-11 text-sm" onClick={onRelayer}>
              依預設排法重排
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── 2. 一階與二階登記清單（s1 / s2）──
  if ((phase === 's1' || phase === 's2') && regList) {
    const stage: 1 | 2 = phase === 's1' ? 1 : 2;
    const shareText = formatRegistrationShareText(regList, stage, termLabel);
    const count = regList.items.length;
    const hasWork = count > 0 || regList.confirmFirst.length > 0;

    return (
      <div className="flex min-h-full flex-col">
        <div className="flex-1 space-y-2.5">
          <div>
            <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
              {stage === 1 ? '一階登記' : '二階登記'}・<span className="tabular">{regList.items.length}</span> 門
            </h3>
            <p className="mt-1 text-sm text-base-content/75">
              {phaseSpec?.summary ?? (stage === 1
                ? '一階只能登記專業課；一階沒上不會遞補，二階要重新登記。'
                : '二階可登記全部科目；一階選上的課已經佔了時段，跟它衝堂的會落選。')}
            </p>
            <p className="mt-1 text-sm font-bold">在這裡加不算，要用電腦到學校系統登記。</p>
          </div>

          {regList.exceedsLimit && (
            <div role="alert" className="well grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 rounded-xl px-3 py-2.5 text-sm text-coral-ink">
              <CircleAlert className="mt-0.5 size-4.5 shrink-0" aria-hidden="true" />
              <span>這份清單目前有 {regList.items.length} 門，超過官方登記上限 {regList.limit} 科，請先調整志願順序或移出幾門。</span>
            </div>
          )}

          {stage === 2 && regList.readdedFromStage1.length > 0 && (
            <p className="raised rounded-xl px-3 py-2 text-xs font-bold text-mist-ink">
              一階沒上的 {regList.readdedFromStage1.map((e) => `「${e.course.title}」`).join('、')} 已自動放進這份清單：一階落選會被刪除，二階要重新登記。
            </p>
          )}

          {regList.unmarkedStage1.length > 0 && (
            <section aria-labelledby="unmarked-stage1" className="well space-y-1.5 rounded-2xl px-3 py-2.5 text-sm">
              <h4 id="unmarked-stage1" className="font-bold text-coral-ink">先標一階結果</h4>
              <p>{regList.unmarkedStage1.map((e) => `「${e.course.title}」`).join('')}一階沒上的話，現在要重新登記。</p>
              <button type="button" className="btn btn-primary min-h-11 text-sm" onClick={() => onChangePhase('s1res')}>去標一階結果</button>
            </section>
          )}

          {regList.confirmFirst.length > 0 && (
            <section aria-labelledby="confirm-first" className="well space-y-1.5 rounded-2xl px-3 py-2.5">
              <h4 id="confirm-first" className="text-sm font-bold text-mist-ink">先去選課清單看一眼</h4>
              <p className="text-sm">有了就不用登記，沒有才照課號登記。</p>
              <ul className="space-y-1.5">
                {regList.confirmFirst.map(({ entry, reason }) => (
                  <li key={entry.course.key} className="raised rounded-xl px-3 py-2 text-sm">
                    <button
                      type="button"
                      className="inline-flex min-h-11 items-center text-left font-bold hover:text-mist-ink"
                      onClick={() => onOpenCourse(entry.course.key)}
                    >
                      {entry.course.title}
                    </button>
                    {entry.course.code && <CourseCode code={entry.course.code} className="block text-xl font-bold select-all" />}
                    <span className="mt-0.5 block text-xs text-base-content/75">{reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {count === 0 ? (
            regList.confirmFirst.length === 0 && regList.unmarkedStage1.length === 0 && (
              <div className="well rounded-2xl p-3 text-sm text-base-content/80">
                {stage === 1 ? '一階沒有要登記的課。' : '二階沒有要登記的課。'}
              </div>
            )
          ) : (
            <>
              <ul aria-label={stage === 1 ? '一階登記清單' : '二階登記清單'} className="space-y-1.5">
                {regList.items.map(({ entry, rank, needsStageConfirm, conditionalNote, rolloverHint }) => {
                  const when = candidateScheduleSummary(entry.course, DAY_LABELS) || '時間未定';
                  return (
                    <li
                      key={entry.course.key}
                      className="raised grid grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2.5 rounded-xl px-3 py-2 text-sm sm:grid-cols-[1.75rem_minmax(0,1fr)_auto]"
                    >
                      <span className="tabular text-center text-base font-bold text-mist-ink">{rank}</span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            className="inline-flex min-h-11 items-center text-left font-bold hover:text-mist-ink"
                            onClick={() => onOpenCourse(entry.course.key)}
                          >
                            {entry.course.title}
                          </button>
                          {isEnglish(entry.course) && (
                            <span className="rounded-full bg-base-200 px-2 text-xs font-bold">英文班</span>
                          )}
                          {needsStageConfirm && (
                            <span className="gchip gchip-note">請在官方系統確認</span>
                          )}
                        </div>
                        <span className="tabular block text-xs text-base-content/75">
                          {when}・{formatCredits(entry.course.credits)}
                        </span>
                        {conditionalNote && (
                          <span className="mt-0.5 block text-xs text-mist-ink">{conditionalNote}</span>
                        )}
                        {rolloverHint && (
                          <span className="mt-0.5 block text-xs text-mist-ink">{rolloverHint}</span>
                        )}
                      </div>
                      {entry.course.code && (
                        <CourseCode code={entry.course.code} className="col-start-2 text-xl font-bold select-all sm:col-start-3" />
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="text-sm">前面的數字也要填進學校系統，沒填的會排最後。</p>
            </>
          )}

          {regList.notSelfRegister.length > 0 && (
            <section aria-labelledby="not-self-register" className="well rounded-2xl px-3 py-2.5 text-sm">
              <h4 id="not-self-register" className="font-bold text-coral-ink">這幾門不能自己登記</h4>
              <ul className="mt-1 space-y-1">
                {regList.notSelfRegister.map(({ entry, reason }) => (
                  <li key={entry.course.key}><strong>{entry.course.title}</strong>：{reason}。</li>
                ))}
              </ul>
              <p className="mt-1">想上的話，問開課的系辦。</p>
            </section>
          )}

          {stage === 2 && regList.omitted.length > 0 && (
            <details className="pt-0.5">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-mist-ink [&::-webkit-details-marker]:hidden">
                <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
                <span>已略過 {regList.omitted.length} 門（一階已選上）</span>
              </summary>
              <ul className="space-y-1.5 pb-1 text-xs text-base-content/80">
                {regList.omitted.map(({ entry, reason }) => (
                  <li key={entry.course.key} className="well rounded-xl px-3 py-2">
                    <strong className="text-base-content">{entry.course.title}</strong>：{reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {hasWork && <RegisterSteps />}
          <OfficialTasks tasks={tasks} defaultOpen={false} label="其他要注意的事" />
        </div>

        <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
          {/* 學校系統不能用手機：手機的主按鈕是把課號傳到電腦。 */}
          {!hasWork ? (
            <button type="button" className="btn btn-primary min-h-11 gap-1.5 text-sm" onClick={onOpenSearch}>
              <Search className="size-4" aria-hidden="true" />找課
            </button>
          ) : phone ? (
            <button type="button" className="btn btn-primary min-h-11 gap-1.5 text-sm" onClick={() => onShareList(stage, shareText)}>
              <Send className="size-4" aria-hidden="true" />傳到電腦
            </button>
          ) : (
            <SystemLink className="btn btn-primary min-h-11 gap-1.5 text-sm">打開學校選課系統</SystemLink>
          )}
          {count > 0 && (
            <button
              type="button"
              className="btn btn-sm min-h-11 gap-1.5 text-sm"
              onClick={() => onCopyList(stage, formatBatchCodes(regList), count)}
            >
              <Copy className="size-4" aria-hidden="true" />複製 {count} 個課號
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm min-h-11 gap-1.5 text-sm"
            onClick={() => onAskAi(`送出前幫我檢查第${stage === 1 ? '一' : '二'}階段登記清單`)}
          >
            <Sparkles className="size-4 text-mist-ink" aria-hidden="true" />讓小山檢查
          </button>
          {count > 0 && (
            <p className="basis-full text-xs text-base-content/75">複製是給學校的「批量登記」用的。<strong>{BATCH_WARNING}</strong></p>
          )}
        </div>
      </div>
    );
  }

  // ── 3. 一階結果標記（s1res）──
  if (phase === 's1res') {
    const stage1Items = analysis.wishlistEntries.filter((entry) => registrationStage(entry.course, rules).stage === 1);
    return (
      <div className="flex min-h-full flex-col">
        <div className="flex-1 space-y-2.5">
          <div>
            <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
              一階結果
            </h3>
            <p className="mt-1 text-sm text-base-content/75">
              到選課系統的選課清單看，標好之後二階清單會自動重算。官方沒公布幾點能查，還沒出來就晚點再看。
            </p>
          </div>

          {stage1Items.length === 0 ? (
            <div className="well rounded-2xl p-3 text-sm text-base-content/80">
              目前志願表裡沒有一階需要登記的專業課。
            </div>
          ) : (
            <ul aria-label="一階結果標記" className="space-y-2">
              {stage1Items.map((entry) => {
                const current = entry.item.stage1Result;
                const when = candidateScheduleSummary(entry.course, DAY_LABELS) || '時間未定';
                return (
                  <li key={entry.course.key} className="raised flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm">{entry.course.title}</p>
                      <p className="tabular text-xs text-base-content/75">
                        {when}{isEnglish(entry.course) ? '・英文班' : ''}{current ? '' : '・待確認'}
                      </p>
                    </div>
                    <div role="group" aria-label={`${entry.course.title} 的一階結果`} className="well inline-flex shrink-0 gap-1 rounded-full p-1">
                      {([['got', '選上'], ['lost', '沒上']] as const).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={current === val}
                          className={`btn btn-sm min-h-11 px-3 text-sm ${current === val ? 'tab-selected text-mist-ink' : ''}`}
                          onClick={() => onMarkStage1(entry.course.key, val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <OfficialTasks tasks={tasks} defaultOpen={false} />
        </div>

        <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
          <button type="button" className="btn btn-primary min-h-11 text-sm" onClick={() => onChangePhase('s2')}>
            看二階清單
          </button>
          <button
            type="button"
            className="btn btn-sm min-h-11 text-sm"
            onClick={() => (onOpenScreenshot ? onOpenScreenshot() : onAskAi('讀我的一階結果截圖並重排二階'))}
          >
            截圖交給小山
          </button>
        </div>
      </div>
    );
  }

  // ── 4. 初選結果標記（res）──
  if (phase === 'res') {
    const items = analysis.wishlistEntries.filter((entry) => {
      const status = evaluateEligibility(entry.course.eligibility, profile, { termLabel }).status;
      return status !== 'blocked' && status !== 'unavailable';
    });
    return (
      <div className="flex min-h-full flex-col">
        <div className="flex-1 space-y-2.5">
          <div>
            <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
              初選結果
            </h3>
            <p className="mt-1 text-sm text-base-content/75">
              逐班標記結果，沒標的不算進實際學分；也可以把截圖交給小山（選課系統首頁有學號、姓名、點數，請先裁掉）。
            </p>
          </div>

          {items.length === 0 ? (
            <div className="well rounded-2xl p-3 text-sm text-base-content/80">
              目前沒有需要標記結果的課。
            </div>
          ) : (
            <ul aria-label="初選結果標記" className="space-y-2">
              {items.map((entry) => {
                const current = entry.item.result;
                const when = candidateScheduleSummary(entry.course, DAY_LABELS) || '時間未定';
                return (
                  <li key={entry.course.key} className="raised flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm">{entry.course.title}</p>
                      <p className="tabular text-xs text-base-content/75">
                        {when}{isEnglish(entry.course) ? '・英文班' : ''}{current ? '' : '・待確認'}
                      </p>
                    </div>
                    <div role="group" aria-label={`${entry.course.title} 的初選結果`} className="well inline-flex shrink-0 gap-1 rounded-full p-1">
                      {([['got', '選上'], ['wait', '遞補中'], ['dropped', '不要了']] as const).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={current === val}
                          className={`btn btn-sm min-h-11 px-2.5 text-sm ${current === val ? 'tab-selected text-mist-ink' : ''}`}
                          onClick={() => onMarkFinal(entry.course.key, val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <OfficialTasks tasks={tasks} defaultOpen={false} />
        </div>

        <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
          <button type="button" className="btn btn-primary min-h-11 text-sm" onClick={() => onChangePhase('add')}>
            看加退選怎麼做
          </button>
          <button
            type="button"
            className="btn btn-sm min-h-11 text-sm"
            onClick={() => (onOpenScreenshot ? onOpenScreenshot() : onAskAi('讀我的初選結果截圖，幫我規劃加退選和保留設定'))}
          >
            截圖交給小山
          </button>
        </div>
      </div>
    );
  }

  // ── 5. 加退選引導（add）──
  // 加簽登記、等老師、確認那幾天（時程檔的 steps），要做的事在學校系統，主按鈕換成打開它；手機開不了，維持找課。
  const todaysStep = phaseSpec?.steps?.some(({ headline }) => headline === phaseSpec.headline) ?? false;
  const systemFirst = todaysStep && !phone;
  // 加退選結束後（2/21 起）不能自己加課、也不再遞補，只留當天要做的事。
  const closed = phaseSpec?.closed ?? false;
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-2.5">
        <div>
          <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
            {phaseSpec?.headline ?? '加退選'}
          </h3>
          <p className="mt-1 text-sm text-base-content/75">
            {phaseSpec?.summary ?? '不設志願序，每天 17:00 遞補分發。照每個時段的狀態處理：'}
          </p>
          {!closed && <p className="mt-1 text-sm font-bold">在這裡加不算，要用電腦到學校系統加。</p>}
        </div>

        {closed ? <OfficialTasks tasks={tasks} defaultOpen label="哪天做什麼" /> : !addDrop || addDrop.cards.length === 0 ? (
          <div className="well flex flex-wrap items-center gap-2 rounded-2xl p-3 text-sm">
            <span>還沒有標記初選結果。</span>
            <button type="button" className="btn btn-sm min-h-11 text-sm" onClick={() => onChangePhase('res')}>
              去標記結果
            </button>
          </div>
        ) : (
          <ul aria-label="加退選時段引導" className="space-y-2">
            {addDrop.cards.map((card) => {
              const firstKey = card.fillSlotKey ?? card.entries[0]?.course.key;
              const remainingRaw = firstKey ? courseByKey.get(firstKey)?.links.remaining : undefined;
              const remainingUrl = remainingRaw ? safeExternalUrl(remainingRaw, ['selectcourse.nccu.edu.tw', 'qrysub.nccu.edu.tw']) : undefined;
              const firstSchedule = card.entries[0] ? candidateScheduleSummary(card.entries[0].course, DAY_LABELS) : '';
              return (
                <li key={card.id} className="raised space-y-1.5 rounded-xl px-3 py-2.5 text-sm">
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className="font-bold">{firstSchedule ? `${firstSchedule}・${card.title}` : card.title}</strong>
                  </div>
                  <p className="leading-relaxed text-base-content/85">{card.advice}</p>
                  {(card.fillSlotKey || remainingUrl) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {card.fillSlotKey && (
                        <button
                          type="button"
                          className="btn btn-sm min-h-11 gap-1 text-xs"
                          onClick={() => onFindSlotForCourse(card.fillSlotKey!)}
                        >
                          <Search className="size-3.5" aria-hidden="true" />找同時段可加選的課
                        </button>
                      )}
                      {remainingUrl && (
                        <a
                          href={remainingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm min-h-11 gap-1 text-xs text-mist-ink"
                        >
                          剩餘名額<ExternalLink className="size-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!closed && addDrop && addDrop.cards.length > 0 && addDrop.unmarkedCount > 0 && (
          <p className="text-xs text-base-content/75">
            還有 {addDrop.unmarkedCount} 門尚未標記結果（不算進已選上學分）。
          </p>
        )}

        {!closed && (
          <>
            <section aria-labelledby="add-sign" className="well mt-3 rounded-2xl px-3 py-2.5 text-sm">
              <h4 id="add-sign" className="font-bold text-mist-ink">加簽是什麼</h4>
              <p className="mt-1 leading-relaxed">課額滿了，請老師同意讓你加進來。在學校系統的「加簽清單」登記，不用印單子。</p>
            </section>
            <OfficialTasks tasks={tasks} defaultOpen label="哪天做什麼" />
          </>
        )}
      </div>

      <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
        {systemFirst && <SystemLink className="btn btn-primary min-h-11 gap-1.5 text-sm">打開學校選課系統</SystemLink>}
        {!closed && (
          <button type="button" className={`btn min-h-11 gap-1.5 text-sm ${systemFirst ? 'btn-sm' : 'btn-primary'}`} onClick={onOpenSearch}>
            <Search className="size-4" aria-hidden="true" />找課補洞
          </button>
        )}
        {!systemFirst && <SystemLink className="btn btn-sm min-h-11 gap-1.5 text-sm">打開學校選課系統</SystemLink>}
        {!closed && (
          <button type="button" className="btn btn-sm min-h-11 text-sm" onClick={() => onChangePhase('res')}>
            修改結果標記
          </button>
        )}
      </div>
    </div>
  );
}
