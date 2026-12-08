import { Pause, Play, X } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useBuddyHub } from '../buddy/BuddyContext.tsx';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';
import { usePhone } from '../hooks/usePhone.ts';

export { NUDGE_FOLD_MS } from './ToolRail.tsx';

/**
 * 小山工作區面板：
 * - 桌機（docked）：常駐右欄白卡工作區，與左欄模擬課表對齊，點右側工具列「小山」平滑切換、絕不歪蓋其他工具。
 * - 手機（!docked）：維持 11/18 核可體驗，從底列上方滑出的對話面板（.sheet-up＋變暗遮罩）。
 * 面板關掉時只隱藏，AI 對話與輸入保留。
 */
export function FloatingOrb({ open, onClose, docked, children }: {
  open: boolean;
  onClose: () => void;
  /** 是否以桌機右欄對齊模式渲染；未傳時依螢幕寬度自動判斷（桌機為 true，手機為 false）。 */
  docked?: boolean;
  children: React.ReactNode;
}) {
  const phone = usePhone();
  const isDocked = docked ?? !phone;
  const panel = useRef<HTMLElement>(null);
  const hub = useBuddyHub();
  const quiet = useSyncExternalStore(hub?.subscribe ?? (() => () => {}), () => hub?.quiet ?? false);

  useEffect(() => {
    if (open) panel.current?.focus();
    hub?.setPanelOpen(open);
  }, [hub, open]);

  const close = () => {
    onClose();
    document.querySelector<HTMLElement>('[data-buddy-dock]')?.focus();
  };

  return (
    <>
      {/* 手機：對話蓋在目前這一頁上，後面變暗；點暗的地方就收起來，回到原本那一頁。遮罩在頂列與底列下面，底列一直按得到。 */}
      {!isDocked && open && <div data-sheet-backdrop="" aria-hidden="true" className="fixed inset-0 z-[25] bg-neutral/30" onClick={close} />}
      <section
        ref={panel}
        id="ai-orb-panel"
        aria-label="小山"
        tabIndex={-1}
        hidden={!open}
        data-docked={isDocked ? 'true' : undefined}
        onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) close(); }}
        className={isDocked
          ? 'relief flex-col overflow-hidden outline-none md:sticky md:top-16 md:h-[calc(100dvh-4.5rem)] [&:not([hidden])]:flex'
          : 'relief sheet-up fixed inset-x-0 top-20 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 flex-col overflow-hidden rounded-b-none outline-none [&:not([hidden])]:flex'}
      >
        <div className={`flex items-center gap-2 px-4 ${isDocked ? 'border-b border-base-300/70 py-2' : 'pt-3'}`}>
          <h2 className="flex flex-1 items-center gap-2 text-base font-bold text-mist-ink md:text-lg">
            <Xiaoshan size={isDocked ? 30 : 40} role="panel" seed={1} />小山
          </h2>
          {hub && (
            // 小山一直在動，讀課綱時可能分心：可以讓它停下來（只存在這台裝置）。
            <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2" aria-label="讓小山安靜" aria-pressed={quiet} title={quiet ? '讓小山動起來' : '讓小山安靜'} onClick={() => hub.setQuiet(!quiet)}>
              {quiet ? <Play className="size-5" aria-hidden="true" /> : <Pause className="size-5" aria-hidden="true" />}
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2" aria-label="關閉小山" onClick={close}>
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        {/* 手機：底下多留一點，讓出小山凸出底列的頭頂。 */}
        <div className={`flex min-h-0 flex-1 flex-col px-4 pt-2 ${isDocked ? 'pb-3' : 'pb-6'}`}>{children}</div>
      </section>
    </>
  );
}
