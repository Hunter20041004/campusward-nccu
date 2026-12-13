import { candidateScheduleSummary, findConflicts, isClassAutoEnrolled, parseClassName, totalCredits, type ScheduleEntry } from '@campusward/engine';
import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DAY_LABELS, formatCredits } from './labels.ts';

export interface CopyPlan {
  id: string;
  name: string;
  entries: readonly ScheduleEntry[];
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
  onCopy: (codes: string[], planName: string) => void;
  /** 回課表處理衝堂或學分。 */
  onBack: () => void;
  onClose: () => void;
}

/** 要到官方選課系統登記的課號：依課表順序，略過已灌檔／已選上與手動課程（預覽的預設勾選）。 */
export function registrationCodes(entries: readonly ScheduleEntry[]): string[] {
  return entries.filter(({ course, item }) => course.code && item.status === 'planned').map(({ course }) => course.code!);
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
export function CopyListPreview({ plans, defaultPlanId, mainPlanId, termLabel, className, limits, minimumSource, onCopy, onBack, onClose }: CopyListPreviewProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [planId, setPlanId] = useState(() => (plans.some(({ id }) => id === defaultPlanId) ? defaultPlanId : plans[0]?.id ?? ''));
  const plan = plans.find(({ id }) => id === planId) ?? plans[0] ?? { id: '', name: '', entries: [] };
  const { entries, name: planName } = plan;
  const rows = entries.filter(({ course }) => course.code);
  const manual = entries.length - rows.length;
  const own = className ? parseClassName(className) : null;
  const autoEnrolled = (row: ScheduleEntry) => Boolean(own && row.item.status === 'planned' && isClassAutoEnrolled(row.course, own));
  // 已灌檔、已選上與本班必修灌檔的課不用再登記，預設不勾；換方案時重新決定。
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => defaultTicked(entries, className));
  const choosePlan = (id: string) => {
    setPlanId(id);
    setTicked(defaultTicked(plans.find((other) => other.id === id)?.entries ?? [], className));
  };
  useEffect(() => heading.current?.focus(), []);

  const titleOf = (key: string) => entries.find(({ course }) => course.key === key)?.course.title ?? key;
  const credits = totalCredits(entries);
  const warnings = [
    ...findConflicts(entries).map(({ courseKeys }) => `「${titleOf(courseKeys[0] ?? '')}」與「${titleOf(courseKeys[1] ?? '')}」衝堂`),
    ...(limits && credits > limits.maximum ? [`共 ${credits} 學分，超過學分上限 ${limits.maximum} 學分`] : []),
  ];
  // 還沒到學分下限不是錯（系上會直接選上的課常常沒排進來）：只說一行、附出處，不擋複製。
  const underMinimum = Boolean(limits && credits < limits.minimum);
  const chosen = rows.filter(({ course }) => ticked.has(course.key)).map(({ course }) => course.code!);
  // 預設不勾的本班灌檔課：按鈕旁說「另 M 門不用登記」，學生才不會以為少複製了（UX 審查 #12）。
  const autoLeftOut = rows.filter((row) => autoEnrolled(row) && !ticked.has(row.course.key)).length;
  const isAutoOrRegistered = (row: ScheduleEntry) => autoEnrolled(row) || row.item.status === 'registered';
  const allAutoEnrolled = rows.length > 0 && rows.every(isAutoOrRegistered);
  const allEnrolled = rows.length > 0 && rows.every((row) => row.item.status === 'enrolled');
  const allNoManualNeeded = rows.length > 0 && rows.every((row) => isAutoOrRegistered(row) || row.item.status === 'enrolled');
  // 「複製 N 個課號」：有警告時改由上方「仍要複製」；全都不用登記又沒勾時改說明。「另 M 門不用登記」只跟著這顆按鈕出現。
  const showCopy = warnings.length === 0 && !(chosen.length === 0 && allNoManualNeeded);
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
      <p className="text-sm">打勾的課會複製；不用自己登記的課預設不勾。</p>
      <ul aria-label="要複製的課" className="divide-y divide-base-300">
        {rows.map(({ course, item }) => (
          <li key={course.key}>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm">
              <input type="checkbox" className="checkbox checkbox-sm mt-0.5" checked={ticked.has(course.key)} onChange={() => toggle(course.key)} />
              <span className="min-w-0 flex-1">
                <span className="tabular">{course.code}</span>・<strong>{course.title}</strong>・{candidateScheduleSummary(course, DAY_LABELS, item.attendance, { clock: true })}・{formatCredits(course.credits)}
                {item.status !== 'planned' && <span className="chip ml-1.5">{STATUS_LABELS[item.status]}</span>}
                {autoEnrolled({ course, item }) && (
                  <span className="mt-0.5 block text-xs text-base-content/75">
                    <span className="chip mr-1.5">{AUTO_ENROLLED}</span>依官方「必修灌檔」與開課班級「{course.official?.targetGroup}」
                  </span>
                )}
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
