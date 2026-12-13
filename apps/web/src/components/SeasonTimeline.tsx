import type { SeasonCalendar, SeasonPhaseId } from '@campusward/engine';
import { Check, ChevronRight } from 'lucide-react';
import { Fragment } from 'react';

export interface SeasonTimelineProps {
  calendar: SeasonCalendar | null;
  activePhase: SeasonPhaseId;
  todayLabel?: string;
  onSelectPhase: (phase: SeasonPhaseId) => void;
}

export function SeasonTimeline({ calendar, activePhase, todayLabel, onSelectPhase }: SeasonTimelineProps) {
  if (!calendar) return null;
  const activeIndex = calendar.phases.findIndex((phase) => phase.id === activePhase);

  return (
    <nav
      aria-label="選課季時程"
      className="relief mx-3 mt-2.5 flex shrink-0 items-center gap-0.5 px-2.5 py-1 max-md:timeline-scroll max-md:overflow-x-auto md:mx-auto md:mt-3 md:w-[calc(100%-3rem)] md:max-w-[1552px] md:flex-wrap md:px-3"
    >
      {calendar.phases.map((phase, index) => {
        const isCurrent = phase.id === activePhase;
        const isPast = activeIndex > index;
        return (
          <Fragment key={phase.id}>
            <button
              type="button"
              data-phase={phase.id}
              aria-current={isCurrent ? 'step' : undefined}
              onClick={(event) => {
                onSelectPhase(phase.id);
                event.currentTarget.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' });
              }}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm whitespace-nowrap transition-colors ${
                isCurrent
                  ? 'bg-primary font-bold text-primary-content'
                  : isPast
                    ? 'font-medium text-base-content/75 hover:bg-base-content/5'
                    : 'font-medium text-base-content hover:bg-base-content/5'
              }`}
            >
              {isPast && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
              <span>{phase.shortLabel}</span>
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
    </nav>
  );
}
