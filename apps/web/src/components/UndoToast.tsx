import { ArrowLeftRight, TriangleAlert, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ClashFix } from './ClashFix.ts';

const UNDO_WINDOW_MS = 15_000;

/** 提示條外面、可以回去的那個元素（body 和提示條裡的按鈕不算）。 */
const outside = (element: EventTarget | null, root: HTMLElement | null): HTMLElement | null =>
  element instanceof HTMLElement && element !== document.body && !root?.contains(element) ? element : null;

/** 每次修改後提示條顯示 15 秒（設計 6.1：做錯可以一鍵復原）；changeId 換了就重新計時（兩次修改的說明文字可能相同）。 */
/** action：加了會衝堂的課時，旁邊直接放「換到不衝堂的班」（易用性審查第 4 名）。 */
/** error：剛才的修改沒有套用（例：方案已滿），在同一個位置講原因，按「知道了」或下一次修改成功就收起。 */
/** 「關閉」（2026-12-13 UX 審查 #6a）：提示條可能蓋住下面的字，學生可以自己先關掉。關閉只收起這一次的提示條、停止倒數，不算時間到（不呼叫 onExpire，復原不會被丟掉）；onClose 讓 App 知道提示條已收起。 */
export function UndoToast({ label, changeId = null, onUndo, onExpire, onClose, action, error = '', onDismissError }: { label: string | null; changeId?: number | null; onUndo: () => void; onExpire: () => void; onClose?: () => void; action?: ClashFix | null; error?: string; onDismissError?: () => void }) {
  // 收起的是哪一次修改：label 與 changeId 都一樣才算同一次，下一次修改照常出現。
  const [closed, setClosed] = useState<{ label: string; changeId: number | null } | null>(null);
  const hidden = closed !== null && closed.label === label && closed.changeId === changeId;
  const shown = hidden ? null : label;
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(onExpire, UNDO_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [shown, changeId, onExpire]);
  // 「關閉」按下後按鈕跟著消失，焦點會掉到 body（審查 2026-12-13 S2）：記住提示條出現時、或焦點進到提示條前在哪，關閉時回到那裡。
  const root = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (shown) returnTo.current = outside(document.activeElement, root.current);
  }, [shown, changeId]);
  const close = () => {
    const active = document.activeElement;
    if (active === document.body || root.current?.contains(active)) {
      // 原本那裡不在了（例如「加入」換成「已加入」）：回到主要內容的標題。
      const back = returnTo.current?.isConnected ? returnTo.current : document.querySelector<HTMLElement>('main :is(h1, h2)[tabindex="-1"]');
      back?.focus();
    }
    if (label) setClosed({ label, changeId });
    onClose?.();
  };
  // WCAG 2.5.3（Label in Name）：按鈕名稱必包含看得到的字，避免報讀或語音控制與畫面不一致。
  const actionAriaLabel = action
    ? (action.description.includes(action.label) ? action.description : `${action.label}：${action.description}`)
    : undefined;
  return (
    <div
      ref={root}
      role="status"
      aria-label="最近的修改"
      onFocus={(event) => {
        const spot = outside(event.relatedTarget, root.current);
        if (spot) returnTo.current = spot;
      }}
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-3 md:bottom-5 md:left-6 md:right-auto md:w-[calc((100vw-9.5rem)/2)] md:justify-center md:px-0 lg:left-[max(1.5rem,calc((100vw-1600px)/2+1.5rem))] lg:w-[calc((min(100vw,1600px)-10.5rem)*1.55/2.55)]"
    >
      {error && (
        <div role="alert" className="pointer-events-auto flex max-w-full items-center gap-2 rounded-2xl bg-neutral py-2 pl-4 pr-2 text-sm text-neutral-content shadow-lg">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" onClick={onDismissError} className="btn btn-ghost btn-sm min-h-11 gap-1 text-neutral-content hover:bg-neutral-content/20">
            <X className="size-4" aria-hidden="true" />
            知道了
          </button>
        </div>
      )}
      {shown && !error && (
        // 有換班按鈕時字比較多：窄螢幕讓說明自己一行，按鈕排在下面，不擠成一直條。
        <div className={`pointer-events-auto flex max-w-full items-center bg-neutral py-2 pl-5 pr-2 text-sm text-neutral-content shadow-lg ${action ? 'flex-wrap gap-x-3 gap-y-0.5 rounded-2xl' : 'flex-wrap gap-3 rounded-2xl'}`}>
          <span className={action ? 'min-w-0 basis-full py-1 sm:basis-auto' : ''}>{shown}</span>
          {action && (
            <button type="button" aria-label={actionAriaLabel} onClick={action.onClick} className="btn btn-ghost btn-sm min-h-11 gap-1 text-neutral-content underline underline-offset-4 hover:bg-neutral-content/20">
              <ArrowLeftRight className="size-4" aria-hidden="true" />
              {action.label}
            </button>
          )}
          <button type="button" onClick={onUndo} className="btn btn-ghost btn-sm min-h-11 gap-1 text-neutral-content hover:bg-neutral-content/20">
            <Undo2 className="size-4" aria-hidden="true" />
            復原
          </button>
          <button type="button" aria-label="關閉" title="關閉" onClick={close} className="btn btn-ghost btn-sm min-h-11 min-w-11 px-2 text-neutral-content hover:bg-neutral-content/20">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
