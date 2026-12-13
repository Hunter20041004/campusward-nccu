import { CalendarDays, ClipboardList, Search } from 'lucide-react';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';
import { usePhone } from '../hooks/usePhone.ts';

export type MobileView = 'now' | 'timetable' | 'shan' | 'search';

export interface MobileNavProps {
  view: MobileView;
  onView: (view: MobileView) => void;
  /** 有值得注意的事（例如與灌檔課衝堂）：小山上亮一個小點，文字給報讀器。 */
  reminder?: string | null;
}

/**
 * 手機底列（DESIGN.md）：四格「該做・志願表・小山・找課」，小山凸出底列。
 * 只有在手機寬度才掛載會動的小山（role="orb"），確保桌機與手機同一畫面都最多一隻在動。
 */
export function MobileNav({ view, onView, reminder }: MobileNavProps) {
  const phone = usePhone();
  const showDot = Boolean(reminder) && view !== 'shan';
  const tab = 'flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-xs font-bold';
  const pill = (active: boolean) => `flex h-7 w-11 items-center justify-center rounded-full ${active ? 'tab-selected text-mist-ink' : ''}`;

  return (
    <nav
      aria-label="主要分頁"
      className="fixed inset-x-0 bottom-0 z-[35] bg-base-100 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_16px_-10px_rgb(0_0_0/0.25)] md:hidden"
    >
      <ul className="grid grid-cols-4">
        <li>
          <button
            type="button"
            aria-current={view === 'now' ? 'page' : undefined}
            onClick={() => onView('now')}
            className={`${tab} ${view === 'now' ? 'text-mist-ink' : 'text-base-content/75'}`}
          >
            <span className={pill(view === 'now')}>
              <ClipboardList className="size-5" aria-hidden="true" />
            </span>
            <span>該做</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            aria-current={view === 'timetable' ? 'page' : undefined}
            onClick={() => onView('timetable')}
            className={`${tab} ${view === 'timetable' ? 'text-mist-ink' : 'text-base-content/75'}`}
          >
            <span className={pill(view === 'timetable')}>
              <CalendarDays className="size-5" aria-hidden="true" />
            </span>
            <span>志願表</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            data-buddy-dock=""
            aria-label="小山"
            aria-current={view === 'shan' ? 'page' : undefined}
            aria-describedby={showDot ? 'ai-tab-reminder' : undefined}
            onClick={() => onView('shan')}
            className={`${tab} relative justify-end pb-1.5 ${view === 'shan' ? 'text-mist-ink' : 'text-base-content/75'}`}
          >
            <span
              data-buddy-stand=""
              className={`raised absolute -top-5 left-1/2 flex size-13 -translate-x-1/2 items-center justify-center rounded-full bg-base-100 ${view === 'shan' ? 'tab-selected' : ''}`}
            >
              {phone && <Xiaoshan size={44} role="orb" seed={2} />}
              {showDot && (
                <span
                  data-nudge-dot=""
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 size-3 rounded-full border-2 border-base-100 bg-coral-ink"
                />
              )}
            </span>
            <span aria-hidden="true">小山</span>
            {showDot && <span id="ai-tab-reminder" className="sr-only">{reminder}</span>}
          </button>
        </li>
        <li>
          <button
            type="button"
            aria-current={view === 'search' ? 'page' : undefined}
            onClick={() => onView('search')}
            className={`${tab} ${view === 'search' ? 'text-mist-ink' : 'text-base-content/75'}`}
          >
            <span className={pill(view === 'search')}>
              <Search className="size-5" aria-hidden="true" />
            </span>
            <span>找課</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
