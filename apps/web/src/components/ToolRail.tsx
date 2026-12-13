import { Download, GraduationCap, Heart, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';
import { usePhone } from '../hooks/usePhone.ts';

export type Tool = 'search' | 'candidates' | 'conditions' | 'data' | 'graduation';

export const NUDGE_FOLD_MS = 8000;

export const TOOLS: { id: Tool; label: string; shortLabel: string; icon: React.ReactNode }[] = [
  { id: 'search', label: '課程搜尋', shortLabel: '搜尋', icon: <Search className="size-5" aria-hidden="true" /> },
  { id: 'candidates', label: '候選', shortLabel: '候選', icon: <Heart className="size-5" aria-hidden="true" /> },
  { id: 'conditions', label: '條件', shortLabel: '條件', icon: <SlidersHorizontal className="size-5" aria-hidden="true" /> },
  { id: 'data', label: '匯出與資料', shortLabel: '匯出', icon: <Download className="size-5" aria-hidden="true" /> },
  { id: 'graduation', label: '畢業缺口', shortLabel: '畢業', icon: <GraduationCap className="size-5" aria-hidden="true" /> },
];

export interface ToolRailAi {
  open: boolean;
  onToggle: () => void;
  nudge?: string | null;
  /** 按提醒泡泡時做的事；沒給就打開小山。 */
  onNudge?: () => void;
  onDismissNudge?: () => void;
  /** 課卡面板、導覽等打開時為 true：泡泡先讓開，收成小點。 */
  nudgeHidden?: boolean;
  /** 提示條正附著同一個衝堂的換班按鈕時先等它結束。 */
  nudgeWaiting?: boolean;
  /**
   * 右欄底部留給泡泡的位置（2026-12-13 UX 審查 #15a：浮在右欄上會蓋住標題約 8 秒）。
   * 給了就把泡泡排進右欄版面裡，不蓋任何標題或按鈕；沒給才浮在小山按鈕左邊（元件單獨使用時）。
   */
  nudgeSlot?: HTMLElement | null;
}

/**
 * 桌機最右側工具列（4.5rem）：每顆顯示圖示＋簡短中文標籤（可見文字皆包含在 aria-label 內，符合 WCAG 2.5.3）。
 * 頂端固定為「小山」，點擊時右欄直接切換成小山工作區，不再以浮動圓球歪蓋右欄。
 */
export function ToolRail({ tool, tools, onTool, ai, candidateCount = 0 }: {
  tool: Tool;
  tools: readonly Tool[];
  onTool: (tool: Tool) => void;
  ai?: ToolRailAi;
  candidateCount?: number;
}) {
  const phone = usePhone();
  // 手機的小山由底列 MobileNav 承擔，避免 jsdom 或螢幕閱讀器同時出現兩顆「小山」按鈕。
  const assistant = phone ? undefined : ai;
  const nudge = assistant?.nudge ?? null;
  const aiOpen = assistant?.open ?? false;
  const nudgeHidden = assistant?.nudgeHidden ?? false;
  const nudgeWaiting = assistant?.nudgeWaiting ?? false;

  const [folded, setFolded] = useState<string | null>(null);
  useEffect(() => {
    if (!nudge || aiOpen || folded === nudge || nudgeWaiting) return;
    if (nudgeHidden) { setFolded(nudge); return; }
    const timer = setTimeout(() => setFolded(nudge), NUDGE_FOLD_MS);
    return () => clearTimeout(timer);
  }, [aiOpen, folded, nudge, nudgeHidden, nudgeWaiting]);

  const showBubble = Boolean(assistant && nudge) && !aiOpen && !nudgeHidden && !nudgeWaiting && folded !== nudge;
  const showDot = Boolean(assistant && nudge) && !aiOpen && (!nudgeWaiting || folded === nudge);
  const nudgeContent = assistant && (
    <>
      <button type="button" className="min-h-11 flex-1 text-left font-bold" onClick={assistant.onNudge ?? assistant.onToggle}>{nudge}</button>
      <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2" aria-label="不用了，關掉提醒" onClick={assistant.onDismissNudge}>
        <X className="size-4" aria-hidden="true" />
      </button>
    </>
  );

  return (
    <nav aria-label="工具" className="hidden md:block">
      <ul className="sticky top-16 flex flex-col items-center gap-2 py-1">
        {assistant && (
          <li className="relative">
            <button
              type="button"
              data-buddy-dock=""
              aria-label="小山"
              aria-expanded={assistant.open}
              aria-controls="ai-orb-panel"
              aria-describedby={showDot && !showBubble ? 'ai-orb-nudge' : undefined}
              title="小山"
              onClick={assistant.onToggle}
              className={`btn relative flex min-h-14 w-16 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 py-1.5 ${assistant.open ? 'tab-selected text-mist-ink' : 'text-base-content/80'}`}
            >
              <Xiaoshan size={28} role="orb" seed={2} />
              <span className="text-[11px] leading-none font-bold">小山</span>
              {showDot && (
                <span data-nudge-dot aria-hidden="true" className="absolute top-1.5 right-1.5 size-2.5 rounded-full border-2 border-base-100 bg-coral-ink" />
              )}
              {showDot && !showBubble && <span id="ai-orb-nudge" className="sr-only">{nudge}</span>}
            </button>
            {showBubble && !assistant.nudgeSlot && (
              <div role="status" className="raised absolute top-0 right-[calc(100%+0.75rem)] z-30 flex w-64 items-start gap-1 rounded-2xl rounded-tr-sm py-2 pr-1 pl-3 text-sm">
                {nudgeContent}
              </div>
            )}
            {/* 有提醒就一直留著這格（等提示條、出現、8 秒收起都在格子裡），右欄捲動區不跟著縮放、搜尋結果不跳；沒顯示時看不見也不念。 */}
            {nudge && !aiOpen && assistant.nudgeSlot && createPortal(
              <div role="status" className="mx-4 mb-3">
                <div
                  aria-hidden={showBubble ? undefined : true}
                  inert={!showBubble}
                  className={`raised flex items-center gap-2 rounded-2xl py-1 pr-1 pl-3 text-sm ${showBubble ? '' : 'invisible'}`}
                >
                  <Xiaoshan size={28} mood="worried" />
                  {nudgeContent}
                </div>
              </div>,
              assistant.nudgeSlot,
            )}
          </li>
        )}
        {assistant && <li aria-hidden="true" className="my-0.5 h-px w-8 bg-base-300" />}
        {TOOLS.filter(({ id }) => tools.includes(id)).map(({ id, label, shortLabel, icon }) => {
          const active = !aiOpen && tool === id;
          const badge = id === 'candidates' && candidateCount > 0 ? candidateCount : 0;
          return (
            <li key={id} className="relative">
              <button
                type="button"
                aria-pressed={active}
                aria-label={label}
                title={label}
                aria-describedby={badge ? "candidate-count" : undefined}
                onClick={() => onTool(id)}
                className={`btn relative flex min-h-14 w-16 flex-col items-center justify-center gap-1 rounded-2xl px-1 py-1.5 ${active ? 'tab-selected text-mist-ink' : 'text-base-content/75'}`}
              >
                {icon}
                <span className="text-[11px] leading-none font-medium">{shortLabel}</span>
              </button>
                {badge > 0 && (
                  <span aria-hidden="true" className="tabular pointer-events-none absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-bold text-primary-content">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
                {badge > 0 && <span id="candidate-count" className="sr-only">{candidateCount} 門候選課</span>}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
