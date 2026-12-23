import type { SeasonCalendar, SeasonPhaseId } from '@campusward/engine';
import { Check, ChevronRight } from 'lucide-react';
import { Fragment, useEffect, useRef } from 'react';

export interface SeasonTimelineProps {
  calendar: SeasonCalendar | null;
  activePhase: SeasonPhaseId;
  todayLabel?: string;
  /** 今天（YYYY-MM-DD）；沒給就用裝置的日期。打勾只看今天，跟正在看哪個階段無關。 */
  todayIso?: string;
  onSelectPhase: (phase: SeasonPhaseId) => void;
}

const deviceToday = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export function SeasonTimeline({ calendar, activePhase, todayLabel, todayIso = deviceToday(), onSelectPhase }: SeasonTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeButton = scrollRef.current?.querySelector<HTMLButtonElement>(`button[data-phase="${activePhase}"]`);
    if (!activeButton || typeof activeButton.scrollIntoView !== 'function') return;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    activeButton.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, [activePhase]);

  if (!calendar) return null;

  return (
    <nav
      aria-label="選課季時程"
      className="relief mx-3 mt-2 shrink-0 overflow-hidden md:mx-auto md:mt-2 md:w-[calc(100%-3rem)] md:max-w-[1552px]"
    >
      <div
        ref={scrollRef}
        className="timeline-scroll flex items-center gap-0.5 py-0.5 pl-2.5 max-md:overflow-x-auto max-md:pr-8 md:flex-wrap md:px-3"
      >
        {calendar.phases.map((phase, index) => {
          const isCurrent = phase.id === activePhase;
          const isPast = phase.ends < todayIso;
          return (
            <Fragment key={phase.id}>
              <button
                type="button"
                data-phase={phase.id}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onSelectPhase(phase.id)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm whitespace-nowrap transition-colors ${
                  isCurrent
                    ? 'bg-primary font-bold text-primary-content'
                    : isPast
                      ? 'font-medium text-base-content/75 hover:bg-base-content/5'
                      : 'font-medium text-base-content hover:bg-base-content/5'
                }`}
              >
                {isPast && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
                <span>{phase.label}</span>
              </button>
              {index < calendar.phases.length - 1 && (
                <ChevronRight className="size-4 shrink-0 text-base-content/55" aria-hidden="true" />
              )}
            </Fragment>
          );
        })}
        {todayLabel && (
          <span className="ml-auto hidden shrink-0 pl-2 text-xs text-mist-ink md:inline">
            {todayLabel}
          </span>
        )}
      </div>
    </nav>
  );
}
