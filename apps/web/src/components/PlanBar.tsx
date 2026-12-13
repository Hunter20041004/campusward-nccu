import { comparePlans, type Plan, type ScheduleCourse } from '@campusward/engine';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface PlanBarProps {
  plans: readonly Plan[];
  activePlanId: string;
  credits: number;
  catalog: ReadonlyMap<string, ScheduleCourse>;
  onSwitch: (planId: string) => void;
  onCreate: () => void;
  /** 依身分的學分上下限（選課須知）；有就顯示在學分數旁。 */
  limits?: { minimum: number; maximum: number } | null;
  /** 桌機標題列同行的前置標題（例：模擬課表 h2）。 */
  lead?: React.ReactNode;
  /** 桌機頂部精簡單列模式。 */
  compact?: boolean;
}

function creditRangeNote(credits: number, { minimum, maximum }: { minimum: number; maximum: number }) {
  if (credits > maximum) return `超過學分上限 ${maximum} 學分`;
  return `學分下限 ${minimum}、上限 ${maximum}`;
}

const MAX_TITLES = 3;

/** 課名列表，太長就寫「等 N 門」（桌機比較框與手機一行摘要共用）。 */
function titleList(keys: readonly string[], catalog: ReadonlyMap<string, ScheduleCourse>) {
  const names = keys.slice(0, MAX_TITLES).map((key) => catalog.get(key)?.title ?? key).join('、');
  return keys.length > MAX_TITLES ? `${names} 等 ${keys.length} 門` : names;
}

/** 主方案：第一個自己的方案。 */
const mainPlanOf = (plans: readonly Plan[]) => plans.find(({ auto }) => !auto) ?? plans[0];

/**
 * 手機（易用性審查 #10）：看備案時在課表標題下面用一行講和主方案差在哪，不用打開排課工具面板；正在看主方案就不顯示。
 * 和桌機的比較框用同一套 comparePlans：「+」是只在目前這份的課，「−」是只在主方案的課，學分寫「主方案 → 目前這份」。
 */
export function PlanDiffLine({ plans, activePlanId, catalog }: Pick<PlanBarProps, 'plans' | 'activePlanId' | 'catalog'>) {
  const main = mainPlanOf(plans);
  const active = plans.find(({ id }) => id === activePlanId);
  if (!main || !active || main.id === active.id) return null;
  const { onlyInFirst, onlyInSecond, firstCredits, secondCredits } = comparePlans(main, active, catalog);
  const same = onlyInFirst.length === 0 && onlyInSecond.length === 0;
  return (
    // 一行放不下時只截斷課名，學分的變化放在截斷範圍外、不縮小，手機 375px 也一定看得到。
    <p data-plan-diff="" className="flex min-w-0 text-xs text-base-content/80">
      <span className="min-w-0 truncate">
        和「{main.name}」比：
        {same ? '課都一樣' : (
          <>
            {onlyInSecond.length > 0 && <><span aria-hidden="true" className="font-bold text-mist-ink">+</span><span className="sr-only">多了</span>{titleList(onlyInSecond, catalog)}，</>}
            {onlyInFirst.length > 0 && <><span aria-hidden="true" className="font-bold text-coral-ink">−</span><span className="sr-only">少了</span>{titleList(onlyInFirst, catalog)}，</>}
          </>
        )}
      </span>
      {!same && <span className="tabular shrink-0 whitespace-nowrap">{firstCredits}→{secondCredits} 學分</span>}
    </p>
  );
}

/**
 * 自動比較的對象（2026-11-01 易用性審查第 11 名）：看備案時和主方案（第一個自己的方案）比；
 * 正在看主方案時和上一個看過的方案比，沒看過就和最新的一份自己的備案比。
 */
function autoCompareId(plans: readonly Plan[], activePlanId: string, previous: string | null): string {
  const main = mainPlanOf(plans);
  if (main && main.id !== activePlanId) return main.id;
  const others = plans.filter(({ id }) => id !== activePlanId);
  if (previous && others.some(({ id }) => id === previous)) return previous;
  return (others.filter(({ auto }) => !auto).at(-1) ?? others.at(-1))?.id ?? '';
}

export function PlanBar({ plans, activePlanId, credits, catalog, onSwitch, onCreate, limits, lead, compact = false }: PlanBarProps) {
  // 記住上一個看過的方案；學生自己選的比較對象只對當下這個方案有效，換方案就回到自動。
  const [seen, setSeen] = useState<{ current: string; previous: string | null }>({ current: activePlanId, previous: null });
  if (seen.current !== activePlanId) setSeen({ current: activePlanId, previous: seen.current });
  const [chosen, setChosen] = useState<{ active: string; id: string } | null>(null);
  const previous = seen.current === activePlanId ? seen.previous : seen.current;
  const compareId = chosen?.active === activePlanId ? chosen.id : autoCompareId(plans, activePlanId, previous);
  const active = plans.find(({ id }) => id === activePlanId);
  const other = plans.find(({ id }) => id === compareId && id !== activePlanId);
  // comparePlans(other, active)：「多了」是只在目前這份的課，學分寫「比較對象 → 目前這份」。
  const comparison = active && other ? comparePlans(other, active, catalog) : null;
  const titles = (keys: string[]) => titleList(keys, catalog);

  // 方案多到一列放不下時：捲動那一側淡出，看得出還有方案可以左右捲（「＋ 備案」放在捲動區外，永遠看得到）。
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<'none' | 'start' | 'end' | 'both'>('none');
  const measure = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const before = element.scrollLeft > 1;
    const after = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setMore(before && after ? 'both' : before ? 'start' : after ? 'end' : 'none');
  }, []);
  useEffect(() => {
    measure();
    const element = scroller.current;
    if (!element) return;
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [measure, plans.length]);
  // 換到的方案捲進看得到的範圍（例：比較框寫的方案在列尾）；剛載入時不捲，免得頁面跳動。
  const switched = useRef(false);
  useEffect(() => {
    if (!switched.current) { switched.current = true; return; }
    scroller.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activePlanId]);

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {/* 窄螢幕上方案列至少要 16rem，放不下時學分數換到下一行；桌機精簡模式與標題、方案、學分同行。 */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {lead}
        <div role="group" aria-label="方案" className={`flex min-w-0 flex-1 items-center gap-1 ${compact ? 'basis-44' : 'basis-64'}`}>
        <div ref={scroller} data-plan-scroll="" data-more={more} className={`plan-scroll flex min-w-0 items-center gap-1.5 overflow-x-auto ${compact ? '' : 'pb-1'}`}>
          {plans.map((plan) => {
            const pressed = plan.id === activePlanId;
            return (
              <button
                key={plan.id}
                type="button"
                aria-pressed={pressed}
                onClick={() => onSwitch(plan.id)}
                className={`btn btn-sm min-h-11 shrink-0 gap-1.5 ${compact ? 'px-3 text-xs' : ''} ${pressed ? 'tab-selected text-mist-ink' : ''}`}
              >
                {plan.name}
                {plan.auto && <span className="rounded-full bg-secondary px-2 text-xs font-normal text-secondary-content">自動</span>}
              </button>
            );
          })}
        </div>
          <button type="button" className={`btn btn-ghost btn-sm min-h-11 shrink-0 gap-1 ${compact ? 'px-2 text-xs' : 'mb-1'}`} aria-label="另存為新備案" onClick={onCreate}>
            <Plus className="size-4" aria-hidden="true" />
            備案
          </button>
        </div>
        <span className="shrink-0 text-sm">
          共 <strong className="tabular font-semibold">{credits}</strong> 學分
          {limits && (
            <span
              title={creditRangeNote(credits, limits)}
              // 還沒到下限不標紅（排課排到一半本來就不到）；超過上限才標。
              className={`tabular ${credits > limits.maximum ? 'font-bold text-coral-ink' : 'text-base-content/75'}`}
            >
              （{limits.minimum}–{limits.maximum}）
            </span>
          )}
        </span>
      </div>
      {plans.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {comparison && other && (
            <section aria-label="方案比較" className="well flex min-w-0 flex-1 basis-64 flex-wrap items-baseline gap-x-3 gap-y-1 rounded-2xl px-3 py-2">
              <span className="font-bold">和「{other.name}」相比：</span>
              {comparison.onlyInSecond.length === 0 && comparison.onlyInFirst.length === 0 ? (
                <span>課都一樣</span>
              ) : (
                <>
                  {comparison.onlyInSecond.length > 0 && (
                    <span><span aria-hidden="true" className="font-bold text-mist-ink">+</span><span className="sr-only">多了</span>{titles(comparison.onlyInSecond)}</span>
                  )}
                  {comparison.onlyInFirst.length > 0 && (
                    <span><span aria-hidden="true" className="font-bold text-coral-ink">−</span><span className="sr-only">少了</span>{titles(comparison.onlyInFirst)}</span>
                  )}
                </>
              )}
              {(comparison.onlyInSecond.length > 0 || comparison.onlyInFirst.length > 0) && (
                <span className="tabular">學分 {comparison.firstCredits} → {comparison.secondCredits}（{comparison.creditDifference >= 0 ? '+' : ''}{comparison.creditDifference}）</span>
              )}
            </section>
          )}
          <label className="flex items-center gap-2 text-xs">
            <span>與這個方案比較</span>
            <select className="select select-sm min-h-11 w-auto" value={other ? compareId : ''} onChange={(event) => setChosen({ active: activePlanId, id: event.target.value })}>
              <option value="">不比較</option>
              {plans.filter(({ id }) => id !== activePlanId).map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
