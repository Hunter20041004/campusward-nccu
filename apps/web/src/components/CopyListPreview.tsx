import {
  buildRegistrationList,
  candidateScheduleSummary,
  entryAutoEnrollInfo,
  findConflicts,
  findWishlistConflicts,
  isClassAutoEnrolled,
  parseClassName,
  registrationStage,
  selfRegistrationBlock,
  simulateWishlist,
  totalCredits,
  type EnrollmentRules,
  type IdentityProfile,
  type RegistrationList,
  type ScheduleEntry,
  type SeasonPhaseId,
} from '@campusward/engine';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DAY_LABELS, formatCredits } from './labels.ts';

export interface CopyPlan {
  id: string;
  name: string;
  entries: readonly ScheduleEntry[];
}

/** 選課季走到哪、學生是誰：有給就只勾這個階段能登記的課，並照志願順序排。 */
export interface CopyRegistration {
  phase: SeasonPhaseId;
  /** 加退選已經結束：沒有課可以再登記。 */
  closed?: boolean;
  profile: IdentityProfile;
  rules: EnrollmentRules;
}

export interface CopyListPreviewProps {
  /** 可以複製的方案；超過一個時最上面可以切換。 */
  plans: readonly CopyPlan[];
  /** 預設複製的方案：正在看的那份（UX 審查 #2：另存備案後畫面切到備案，主方案反而是舊的）。 */
  defaultPlanId: string;
  /** 主方案：複製的不是它時多說一行「你正在看「備案 1」」。 */
  mainPlanId?: string;
  /** 學期顯示名稱（由目前資料決定），標在標題上防誤登記他學期課號。 */
  termLabel?: string;
  /** 學生的系級（例「資訊二」）：本班的必修灌檔課預設不勾。 */
  className?: string;
  /** 依身分的學分上下限；沒設定年級時不檢查。 */
  limits: { minimum: number; maximum: number } | null;
  /** 學分下限的出處（例「選課須知 114.07 版 8-1」），還沒到下限時附在說明後面。 */
  minimumSource?: string;
  registration?: CopyRegistration;
  /** 勾起來的課，順序就是志願順序。 */
  onCopy: (chosen: ScheduleEntry[], planName: string) => void;
  /** 回課表處理衝堂或學分。 */
  onBack: () => void;
  onClose: () => void;
}

/** 要到官方選課系統登記的課號：依課表順序，略過已灌檔／已選上與手動課程（預覽的預設勾選）。 */
export function registrationCodes(entries: readonly ScheduleEntry[]): string[] {
  return entries.filter(({ course, item }) => course.code && item.status === 'planned').map(({ course }) => course.code!);
}

/** 貼上批量登記的代價，登記頁和資料頁說同一句。 */
export const BATCH_WARNING = '貼上會蓋掉學校那邊原本的登記清單。';
/** 加退選時清單裡還有遞補中的課，整批貼上可能把它們蓋掉。 */
export const ADD_DROP_WARNING = '請一門一門加，不要貼到「批量登記」，可能會蓋掉遞補中的課。';

/** 課號三碼一組好照著打；中間只有間距沒有空白字元，選取複製出去仍是連續九碼。 */
export function CourseCode({ code, className = '' }: { code: string; className?: string }) {
  return (
    <span className={`tabular whitespace-nowrap ${className}`}>
      {(code.match(/.{1,3}/g) ?? []).map((part, index) => <span key={index} className={index ? 'ml-1.5' : undefined}>{part}</span>)}
    </span>
  );
}

/** 把勾選的課包成登記清單，交給引擎的 formatBatchCodes 產生學校吃的格式。 */
export function batchListOf(chosen: readonly ScheduleEntry[], stage: 1 | 2 = 1): RegistrationList {
  return {
    stage,
    items: chosen.map((entry, index) => ({ entry, rank: index + 1, needsStageConfirm: false })),
    omitted: [],
    readdedFromStage1: [],
    unmarkedStage1: [],
    confirmFirst: [],
    notSelfRegister: [],
    exceedsLimit: false,
    limit: chosen.length,
  };
}

/** 現在要登記的是哪一階；結果出來以後沒有階段之分。 */
const stageOfPhase = (phase: SeasonPhaseId): 1 | 2 | null =>
  phase === 'prep' || phase === 's1' ? 1 : phase === 's1res' || phase === 's2' ? 2 : null;

interface CopyRow {
  entry: ScheduleEntry;
  ticked: boolean;
  /** 這個階段登記不了：不能勾。 */
  locked?: boolean;
  note?: string;
}

/** 這個階段的清單：能登記的照志願順序排前面，其他的排後面並說明為什麼沒勾。 */
function stageRows(entries: readonly ScheduleEntry[], stage: 1 | 2, { phase, profile, rules }: CopyRegistration, termLabel?: string): CopyRow[] {
  const list = buildRegistrationList(entries, stage, profile, rules, { phase, ...(termLabel ? { termLabel } : {}) });
  const notes = new Map<string, Omit<CopyRow, 'entry' | 'ticked'>>();
  list.omitted.forEach(({ entry, reason }) => notes.set(entry.course.key, { note: reason }));
  list.confirmFirst.forEach(({ entry }) => notes.set(entry.course.key, { note: '先去選課清單看一眼，沒有才登記' }));
  list.notSelfRegister.forEach(({ entry, reason }) => notes.set(entry.course.key, { note: `${reason}，請問開課系辦`, locked: true }));
  list.unmarkedStage1.forEach(({ course }) => notes.set(course.key, { note: '還沒標一階結果。一階沒上就勾起來' }));
  const inList = new Set(list.items.map(({ entry }) => entry.course.key));
  const rest = entries.filter(({ course }) => course.code && !inList.has(course.key)).map((entry): CopyRow => {
    const known = notes.get(entry.course.key);
    if (known) return { entry, ticked: false, ...known };
    if (entryAutoEnrollInfo(entry, profile).isFixed) return { entry, ticked: false };
    const own = registrationStage(entry.course, rules).stage;
    if (stage === 1 && own === 2) return { entry, ticked: false, locked: true, note: '二階才開放登記，到時再複製' };
    if (stage === 2 && entry.item.stage1Result === 'got') return { entry, ticked: false, locked: true, note: '一階已選上，不用再登記' };
    return { entry, ticked: false, note: '你的資格登記不到' };
  });
  return [...list.items.map(({ entry }) => ({ entry, ticked: true })), ...rest];
}

const STATUS_LABELS = { registered: '已灌檔', enrolled: '已選上' } as const;
const AUTO_ENROLLED = '系上會直接幫你選上，不用登記';

/** 預設勾選：要登記的課，略過已灌檔／已選上，以及本班的必修灌檔課。 */
function defaultTicked(entries: readonly ScheduleEntry[], className: string | undefined): Set<string> {
  const codes = new Set(registrationCodes(entries));
  const own = className ? parseClassName(className) : null;
  return new Set(entries.filter(({ course }) => course.code && codes.has(course.code) && !(own && isClassAutoEnrolled(course, own))).map(({ course }) => course.key));
}

/**
 * 複製課號清單前的預覽：哪個方案、每門課、可勾選；有衝堂或學分超出範圍先提醒（稽核 #9）。
 * 和匯入預覽一樣在原地展開（DESIGN：彈窗只用在刪除資料的確認）；打開時焦點移到標題，Esc 關閉。
 */
export function CopyListPreview({ plans, defaultPlanId, mainPlanId, termLabel, className, limits, minimumSource, registration, onCopy, onBack, onClose }: CopyListPreviewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [planId, setPlanId] = useState(() => (plans.some(({ id }) => id === defaultPlanId) ? defaultPlanId : plans[0]?.id ?? ''));
  const plan = plans.find(({ id }) => id === planId) ?? plans[0] ?? { id: '', name: '', entries: [] };
  const { entries, name: planName } = plan;
  const stage = registration ? stageOfPhase(registration.phase) : null;
  const rowsOf = (list: readonly ScheduleEntry[]): CopyRow[] => {
    if (registration && stage) return stageRows(list, stage, registration, termLabel);
    const on = defaultTicked(list, className);
    // 結果出來以後：選上的、不要的、系上會放的、不能自己登記的都不先勾。
    if (registration) {
      return list.filter(({ course }) => course.code).map((entry): CopyRow => {
        const { result, stage1Result } = entry.item;
        const blocked = selfRegistrationBlock(entry.course.restrictionText ?? '');
        if (blocked) return { entry, ticked: false, locked: true, note: `${blocked}，請問開課系辦` };
        const auto = entryAutoEnrollInfo(entry, registration.profile);
        const note = result === 'dropped' ? '你標了不要'
          : result === 'got' || (result === undefined && stage1Result === 'got') ? '已選上'
            : result === 'wait' ? '遞補中，不用再加'
              : auto.conditional ? '先去選課清單看一眼，沒有才加' : null;
        return { entry, ticked: on.has(entry.course.key) && !note && !auto.isFixed, ...(note ? { note } : {}) };
      });
    }
    return list.filter(({ course }) => course.code).map((entry) => ({ entry, ticked: on.has(entry.course.key) }));
  };
  const copyRows = rowsOf(entries);
  const rows = copyRows.map(({ entry }) => entry);
  const manual = entries.length - rows.length;
  const own = className ? parseClassName(className) : null;
  const ownClassFile = (row: ScheduleEntry) => Boolean(own && isClassAutoEnrolled(row.course, own));
  /** 不用自己登記的原因；上學期修過才會放好的那種要先確認，不算在這裡。 */
  const autoReason = (row: ScheduleEntry): string | null => {
    if (row.item.status !== 'planned') return null;
    if (ownClassFile(row)) return `依官方「必修灌檔」與開課班級「${row.course.official?.targetGroup}」`;
    const info = registration ? entryAutoEnrollInfo(row, registration.profile) : null;
    return info?.isFixed && !info.conditional ? info.reason : null;
  };
  const autoEnrolled = (row: ScheduleEntry) => autoReason(row) !== null;
  // 已灌檔、已選上與本班必修灌檔的課不用再登記，預設不勾；換方案時重新決定。
  const tickedIn = (list: readonly CopyRow[]) => new Set(list.filter((row) => row.ticked).map(({ entry }) => entry.course.key));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => tickedIn(copyRows));
  const choosePlan = (id: string) => {
    setPlanId(id);
    setTicked(tickedIn(rowsOf(plans.find((other) => other.id === id)?.entries ?? [])));
  };
  useEffect(() => heading.current?.focus(), []);

  const titleOf = (key: string) => entries.find(({ course }) => course.key === key)?.course.title ?? key;
  // 有志願表的資料就跟首頁用同一個算法：同時段的備案不算衝堂，也不重複算學分。
  const context = registration ? { phase: registration.phase, ...(termLabel ? { termLabel } : {}) } : {};
  const credits = registration ? simulateWishlist(entries, registration.profile, registration.rules, context).credits : totalCredits(entries);
  const clashes = registration ? findWishlistConflicts(entries, registration.profile, registration.rules, context) : findConflicts(entries);
  const warnings = [
    ...clashes.map(({ courseKeys }) => `「${titleOf(courseKeys[0] ?? '')}」與「${titleOf(courseKeys[1] ?? '')}」衝堂`),
    ...(limits && credits > limits.maximum ? [`共 ${credits} 學分，超過學分上限 ${limits.maximum} 學分`] : []),
  ];
  // 還沒到學分下限不是錯（系上會直接選上的課常常沒排進來）：只說一行、附出處，不擋複製。
  const underMinimum = Boolean(limits && credits < limits.minimum);
  const chosen = rows.filter(({ course }) => ticked.has(course.key));
  // 預設不勾的本班灌檔課：按鈕旁說「另 M 門不用登記」，學生才不會以為少複製了（UX 審查 #12）。
  const autoLeftOut = rows.filter((row) => autoEnrolled(row) && !ticked.has(row.course.key)).length;
  const isAutoOrRegistered = (row: ScheduleEntry) => autoEnrolled(row) || row.item.status === 'registered';
  const allAutoEnrolled = rows.length > 0 && rows.every(isAutoOrRegistered);
  const allEnrolled = rows.length > 0 && rows.every((row) => row.item.status === 'enrolled');
  const allNoManualNeeded = rows.length > 0 && rows.every((row) => isAutoOrRegistered(row) || row.item.status === 'enrolled');
  // 「複製 N 個課號」：有警告時改由上方「仍要複製」；全都不用登記又沒勾時改說明。「另 M 門不用登記」只跟著這顆按鈕出現。
  const nothingThisStage = stage !== null && chosen.length === 0 && !allNoManualNeeded;
  const showCopy = warnings.length === 0 && !nothingThisStage && !(chosen.length === 0 && allNoManualNeeded);
  const toggle = (key: string) => setTicked((previous) => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  return (
    <section
      aria-labelledby="copy-list-title"
      className="well mt-3 space-y-3 rounded-2xl p-3"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}
    >
      <h3 id="copy-list-title" ref={heading} tabIndex={-1} className="text-base font-bold text-mist-ink outline-none">
        {termLabel ? `${termLabel} 複製課號清單：${planName}` : `複製課號清單：${planName}`}
      </h3>
      {plans.length > 1 && (
        <div role="radiogroup" aria-label="要複製的方案" className="flex flex-wrap gap-1">
          {plans.map((option) => (
            <label key={option.id} className={`btn btn-sm min-h-11 cursor-pointer gap-1.5 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-mist-ink ${option.id === planId ? 'tab-selected text-mist-ink' : ''}`}>
              <input type="radio" name="copy-plan" className="sr-only" checked={option.id === planId} onChange={() => choosePlan(option.id)} />
              {option.name}・{option.entries.length} 門
            </label>
          ))}
        </div>
      )}
      {mainPlanId && plan.id !== mainPlanId && <p className="text-sm">你正在看「{planName}」，不是主方案。</p>}
      {warnings.length > 0 && (
        <div role="alert" className="course-conflict space-y-2 rounded-2xl p-3 text-sm">
          <p className="flex items-start gap-1.5 font-bold">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            登記前先確認：
          </p>
          <ul className="list-disc space-y-0.5 pl-6">
            {warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
          <p className="text-xs">可以先回課表調整。</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm min-h-11" onClick={onBack}>回課表處理</button>
            <button type="button" className="btn btn-sm min-h-11" disabled={!chosen.length} onClick={() => onCopy(chosen, planName)}>仍要複製</button>
            {/* 這時正是學生納悶課號怎麼變少的時候，「另 M 門不用登記」跟著「仍要複製」說（審查 2026-12-13 S6）。 */}
            {autoLeftOut > 0 && <p className="text-sm">另 {autoLeftOut} 門不用登記</p>}
          </div>
        </div>
      )}
      {underMinimum && limits && (
        <p role="note" className="text-sm">
          目前 {credits} 學分，還不到下限 {limits.minimum}。確定要少修的話，要在期限內上網申請「超減修習學分數」。
          {minimumSource && <span className="ml-2 text-xs text-base-content/75">出處：{minimumSource}</span>}
        </p>
      )}
      <p className="text-sm">
        {stage && <strong>這次是{stage === 1 ? '一階' : '二階'}登記。</strong>}打勾的課會複製，順序就是志願順序。
      </p>
      <ul aria-label="要複製的課" className="divide-y divide-base-300">
        {copyRows.map(({ entry: { course, item }, locked, note }) => (
          <li key={course.key}>
            <label className={`flex min-h-11 items-start gap-3 py-2 text-sm ${locked ? '' : 'cursor-pointer'}`}>
              <input type="checkbox" className="checkbox checkbox-sm mt-1" checked={ticked.has(course.key)} disabled={locked} onChange={() => toggle(course.key)} />
              <span className="min-w-0 flex-1">
                <CourseCode code={course.code!} className="text-lg font-bold" />・<strong>{course.title}</strong>・{candidateScheduleSummary(course, DAY_LABELS, item.attendance, { clock: true })}・{formatCredits(course.credits)}
                {item.status !== 'planned' && <span className="chip ml-1.5">{STATUS_LABELS[item.status]}</span>}
                {autoEnrolled({ course, item }) && (
                  <span className="mt-0.5 block text-xs text-base-content/75">
                    <span className="chip mr-1.5">{AUTO_ENROLLED}</span>{autoReason({ course, item })}
                  </span>
                )}
                {note && <span className="mt-0.5 block text-xs font-bold text-mist-ink">{note}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {manual > 0 && <p className="text-xs text-base-content/75">{manual} 門手動加入的課沒有課號，不會複製。</p>}
      {chosen.length === 0 && allNoManualNeeded && (
        <p className="text-sm text-base-content/85">
          {allAutoEnrolled
            ? '這份課表的課系上都會直接幫你選上，目前沒有需要手動登記的課號。若仍想複製，可勾選上方課程。'
            : allEnrolled
              ? '這份課表的課都已選上，目前沒有需要手動登記的課號。若仍想複製，可勾選上方課程。'
              : '這份課表的課系上會直接幫你選上或已選上，目前沒有需要手動登記的課號。若仍想複製，可勾選上方課程。'}
        </p>
      )}
      {nothingThisStage && <p className="text-sm">{stage === 2 && copyRows.some(({ entry, locked }) => !locked && entry.item.stage1Result === undefined) ? '把一階沒上的課勾起來。' : `${stage === 1 ? '一階' : '二階'}沒有要登記的課。`}</p>}
      {chosen.length > 0 && (registration && !stage
        ? <p className="text-sm"><strong>{ADD_DROP_WARNING}</strong></p>
        : <p className="text-sm">要貼到學校的「批量登記」。<strong>{BATCH_WARNING}</strong></p>)}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {showCopy && autoLeftOut > 0 && <p className="mr-auto text-sm text-base-content/75">另 {autoLeftOut} 門不用登記</p>}
        <button type="button" className="btn btn-ghost btn-sm min-h-11" onClick={onClose}>取消</button>
        {showCopy && (
          <button type="button" className="btn btn-primary btn-sm min-h-11" disabled={!chosen.length} onClick={() => onCopy(chosen, planName)}>
            複製 {chosen.length} 個課號
          </button>
        )}
      </div>
    </section>
  );
}
