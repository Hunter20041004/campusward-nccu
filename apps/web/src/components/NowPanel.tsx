import {
  buildAddDropGuidance,
  buildRegistrationList,
  buildSlotGroups,
  candidateScheduleSummary,
  creditLimits,
  evaluateEligibility,
  extractOfficialInsights,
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
  Info,
  ListOrdered,
  Search,
  Send,
  Sparkles,
} from 'lucide-react';
import { useMemo, useRef } from 'react';
import { usePhone } from '../hooks/usePhone.ts';
import { DAY_LABELS, formatCredits } from './labels.ts';

const OFFICIAL_RULES_URL = safeExternalUrl('https://aca.nccu.edu.tw/zh/course/course-selection', ['aca.nccu.edu.tw']);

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
}

const isEnglish = (course: { official?: { language?: string } }) => {
  const lang = course.official?.language ?? '';
  return lang === '英文' || lang.startsWith('英');
};

function OfficialTasks({ tasks, defaultOpen }: { tasks: readonly string[]; defaultOpen: boolean }) {
  if (!tasks.length) return null;
  return (
    <details open={defaultOpen} className="well mt-3 rounded-2xl px-3 py-1">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-bold text-mist-ink [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
        <span>在學校選課系統要做的事</span>
      </summary>
      <ul className="list-disc space-y-1 pb-3 pl-5 text-sm leading-relaxed text-base-content">
        {tasks.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </details>
  );
}

const FALLBACK_TASKS: Record<SeasonPhaseId, readonly string[]> = {
  prep: [
    '課程上線後可以先把課加進官方「追蹤清單」，但追蹤不等於登記。',
    '超修、減修或擋修申請請留意學校日程。',
    '正式登記限電腦 Chrome／Edge，學校選課系統不支援手機。',
  ],
  s1: [
    '在「快捷加選」輸入 9 碼代碼並填志願序。',
    '按「儲存並執行目前設定」，看到「作業完成」才算登記成功。',
    '正式登記請使用電腦，不要用手機操作。',
  ],
  s1res: [
    '到學校選課系統的「選課清單」確認一階結果，最晚二階開放時一定看得到。',
    '一階落選不列遞補且會自動刪除，還想修要在二階重新登記。',
  ],
  s2: [
    '在「快捷加選」輸入代碼並填志願序，每一門都要填。',
    '按「儲存並執行目前設定」，看到「作業完成」才算登記成功。',
    '二階沒上的課會自動列入遞補清單。',
  ],
  res: [
    '到選課清單逐班對照選上與遞補狀態。',
    '上傳截圖給小山前，請先裁掉學號、姓名和選課點數。',
  ],
  add: [
    '「不保留」不等於退選，不要的課要自己刪除。',
    '遞補加登記上限 50 科；最後一天下午會先排除衝堂再做最後遞補。',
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
}: NowPanelProps) {
  const phone = usePhone();
  const headingRef = useRef<HTMLHeadingElement>(null);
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
          text: `如果每門都有位子，你會拿到 ${sim.credits} 學分${rangeNote}。學分不足，該學期的學分與成績都不計。`,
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
      const examNote = off?.extraEvents.length ? `；${off.extraEvents.map((e) => `${e.date} ${e.label}`).join('、')}` : '';
      okItems.push({
        id: `fixed-${entry.course.key}`,
        text: `「${entry.course.title}」不用自己登記${examNote}。`,
      });
    });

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

          {startCard}

          {entries.length === 0 ? (
            <div className="well rounded-2xl p-3 text-sm text-base-content/80">
              先從上方設定系級排入本班必修，或按下面「找課」挑想修的通識與選修；也可以直接跟小山說這學期想怎麼排。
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
                    查看官方選課須知
                  </a>
                )}
              </div>
            </>
          )}

          <OfficialTasks tasks={tasks} defaultOpen={false} />
        </div>

        <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
          <button type="button" className="btn btn-primary min-h-11 gap-1.5 text-sm" onClick={onOpenOrder}>
            <ListOrdered className="size-4" aria-hidden="true" />整份志願順序
          </button>
          <button type="button" className="btn btn-sm min-h-11 gap-1.5 text-sm" onClick={onOpenSearch}>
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

          {regList.items.length === 0 ? (
            <div className="well rounded-2xl p-3 text-sm text-base-content/80">
              {stage === 1 ? '目前沒有需要在一階登記的課（不用登記的灌檔／分派課不會列在這裡）。' : '目前沒有需要在二階登記的課。'}
            </div>
          ) : (
            <>
              <ul aria-label={stage === 1 ? '一階登記清單' : '二階登記清單'} className="space-y-1.5">
                {regList.items.map(({ entry, rank, needsStageConfirm, conditionalNote }) => {
                  const when = candidateScheduleSummary(entry.course, DAY_LABELS) || '時間未定';
                  return (
                    <li
                      key={entry.course.key}
                      className="raised grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-3 py-2 text-sm"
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
                      </div>
                      <span className="tabular text-xs text-base-content/75">{entry.course.code}</span>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-base-content/75">前面的數字是志願序，每一門都要填，沒填的會排最後。</p>
            </>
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

          <OfficialTasks tasks={tasks} defaultOpen />
        </div>

        <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
          <button
            type="button"
            className="btn btn-primary min-h-11 gap-1.5 text-sm"
            disabled={regList.items.length === 0}
            onClick={() => onCopyList(stage, shareText, regList.items.length)}
          >
            <Copy className="size-4" aria-hidden="true" />複製 {regList.items.length} 個代碼
          </button>
          {phone && (
            <button
              type="button"
              className="btn btn-sm min-h-11 gap-1.5 text-sm"
              disabled={regList.items.length === 0}
              onClick={() => onShareList(stage, shareText)}
            >
              <Send className="size-4" aria-hidden="true" />傳到電腦
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm min-h-11 gap-1.5 text-sm"
            onClick={() => onAskAi(`送出前幫我檢查第${stage === 1 ? '一' : '二'}階段登記清單`)}
          >
            <Sparkles className="size-4 text-mist-ink" aria-hidden="true" />讓小山檢查
          </button>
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
              到選課系統的選課清單看，標好之後二階清單會自動重算。官方沒公布確切查詢時間，最晚二階開放時一定看得到。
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
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-2.5">
        <div>
          <h3 ref={headingRef} tabIndex={-1} className="text-lg font-bold outline-none">
            加退選
          </h3>
          <p className="mt-1 text-sm text-base-content/75">
            {phaseSpec?.summary ?? '不設志願序，每天 17:00 遞補分發。照每個時段的狀態處理：'}
          </p>
        </div>

        {!addDrop || addDrop.cards.length === 0 ? (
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

        {addDrop && addDrop.unmarkedCount > 0 && (
          <p className="text-xs text-base-content/75">
            還有 {addDrop.unmarkedCount} 門尚未標記結果（不算進已選上學分）。
          </p>
        )}

        <OfficialTasks tasks={tasks} defaultOpen />
      </div>

      <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
        <button type="button" className="btn btn-primary min-h-11 gap-1.5 text-sm" onClick={onOpenSearch}>
          <Search className="size-4" aria-hidden="true" />找課補洞
        </button>
        <button type="button" className="btn btn-sm min-h-11 text-sm" onClick={() => onChangePhase('res')}>
          修改結果標記
        </button>
      </div>
    </div>
  );
}
