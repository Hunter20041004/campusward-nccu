import { CalendarDays, Ellipsis, Search } from 'lucide-react';
import { useState } from 'react';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';
import { usePhone } from '../hooks/usePhone.ts';
import { TOOLS, type Tool } from './ToolRail.tsx';

export type MobileView = 'timetable' | Tool;

export interface MobileAi {
  open: boolean;
  onToggle: () => void;
  /** 有值得注意的事（例如衝堂）：分頁上亮一個小點，文字給報讀器。 */
  reminder?: string | null;
}

/**
 * 手機底列（2026-11-18 手機改版，使用者核可）：課表、搜課、小山、更多。
 * 小山原本浮在右下角，會蓋住內容（搜課第一張卡的「加入」）。第一版改成分頁，使用者看過後決定它不是一個要「切過去」的地方：
 * 現在它常駐、站在底列上（只有頭頂凸出一點），點了對話從下面滑出來蓋在目前這一頁上；目前頁面不變。衝堂提醒是它身上的小點。
 */
export function MobileNav({ view, tools, onView, onMenu, ai }: { view: MobileView; tools: readonly Tool[]; onView: (view: MobileView) => void; /** 「更多」選單開關。 */ onMenu?: (open: boolean) => void; /** 有小山時給：手機上多一個分頁。 */ ai?: MobileAi }) {
  const phone = usePhone();
  const assistant = phone ? ai : undefined;
  const [more, setMoreState] = useState(false);
  const setMore = (open: boolean) => {
    setMoreState(open);
    onMenu?.(open);
  };
  const others = TOOLS.filter(({ id }) => id !== 'search' && tools.includes(id));
  const items: { id: MobileView; label: string; icon: React.ReactNode }[] = [
    { id: 'timetable', label: '課表', icon: <CalendarDays className="size-5" aria-hidden="true" /> },
    { id: 'search', label: '搜課', icon: <Search className="size-5" aria-hidden="true" /> },
  ];
  const tab = 'flex min-h-14 w-full flex-col items-center justify-center gap-0.5 text-xs font-bold';
  const showDot = Boolean(assistant?.reminder) && !assistant?.open;
  const choose = (next: MobileView) => {
    setMore(false);
    onView(next);
  };
  return (
    // 疊在小山的對話面板（z-30）前面：小山凸出底列的頭頂不會被面板切掉，底列也一直按得到。提示條（z-40）仍在最上面。
    <nav aria-label="主要分頁" className="fixed inset-x-0 bottom-0 z-[35] bg-base-100 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_16px_-10px_rgb(0_0_0/0.25)] md:hidden">
      {more && (
        <ul aria-label="更多工具" className="relief mx-3 mb-2 flex flex-col gap-1 p-2">
          {others.map(({ id, label, icon }) => (
            <li key={id}>
              <button type="button" className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-sm font-bold" onClick={() => choose(id)}>
                {icon}{label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className={`grid ${assistant ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {items.map(({ id, label, icon }) => (
          <li key={id}>
            <button
              type="button"
              aria-current={view === id ? 'page' : undefined}
              onClick={() => choose(id)}
              className={`${tab} ${view === id ? 'text-mist-ink' : 'text-base-content/75'}`}
            >
              {icon}
              {label}
            </button>
          </li>
        ))}
        {assistant && (
          <li>
            <button
              type="button"
              data-buddy-dock=""
              // 名字固定是「小山」：裡面的圖和給報讀器的提醒文字不算進名字。
              aria-label="小山"
              aria-expanded={assistant.open}
              aria-controls="ai-orb-panel"
              aria-describedby={showDot ? 'ai-tab-reminder' : undefined}
              onClick={() => { setMore(false); assistant.onToggle(); }}
              className={`${tab} relative justify-end pb-1.5 text-base-content/75`}
            >
              {/* 站在底列上的小山本人：照樣會動、會看你（可以在對話裡讓它安靜）。頭頂凸出底列 20px，其餘都在底列裡。 */}
              <span data-buddy-stand="" className={`raised absolute -top-5 left-1/2 flex size-13 -translate-x-1/2 items-center justify-center rounded-full bg-base-100 ${assistant.open ? 'tab-selected' : ''}`}>
                <Xiaoshan size={44} role="orb" seed={2} />
                {showDot && <span data-nudge-dot aria-hidden="true" className="absolute top-0.5 right-0.5 size-3 rounded-full border-2 border-base-100 bg-coral-ink" />}
              </span>
              <span aria-hidden="true">小山</span>
              {showDot && <span id="ai-tab-reminder" className="sr-only">{assistant.reminder}</span>}
            </button>
          </li>
        )}
        <li>
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
            className={`${tab} ${more || others.some((tool) => tool.id === view) ? 'text-mist-ink' : 'text-base-content/75'}`}
          >
            <Ellipsis className="size-5" aria-hidden="true" />
            更多
          </button>
        </li>
      </ul>
    </nav>
  );
}
