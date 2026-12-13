import { Undo2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useBuddyHub } from '../buddy/BuddyContext.tsx';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';
import { usePhone } from '../hooks/usePhone.ts';

export interface AssistantDockProps {
  thinking: boolean;
  /** 桌機上改課表的結果或小山回覆摘要；沒給就顯示預設招呼語。 */
  statusMessage?: string | null;
  /** 可復原時在小山泡泡裡直接附「復原」鈕（不另跳深色提示條蓋住課表）。 */
  onUndo?: (() => void) | null;
  onAsk: (text: string) => void;
}

const DEFAULT_GREETING = '嗨，跟我說你想要怎樣的這學期，我幫你排志願、找備案。';

export function AssistantDock({ thinking, statusMessage, onUndo, onAsk }: AssistantDockProps) {
  const phone = usePhone();
  const buddyHub = useBuddyHub();
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // 手機由底列的小山負責動畫，桌機助理區整個不掛載，確保同一畫面最多只有一隻在動的小山。
  if (phone) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (thinking) return;
    const text = draft.trim() || '幫我看看這份志願表，排好順序並補備案';
    setDraft('');
    onAsk(text);
  };

  return (
    <div
      data-assistant-dock=""
      className="well mb-2 hidden shrink-0 grid-cols-[88px_minmax(0,1fr)] items-end gap-x-2 gap-y-1.5 rounded-2xl bg-base-200/70 py-2 pr-3 pl-1 md:grid"
    >
      <div className="row-span-2 flex items-end justify-center self-end pb-0.5" aria-hidden="true">
        <Xiaoshan size={84} role="orb" seed={1} />
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-label="小山回覆"
        className="assistant-say bubble-xiaoshan col-start-2 flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm leading-relaxed"
      >
        <span className="min-w-0">
          <strong className="text-mist-ink">小山：</strong>
          {thinking ? (
            <>
              好，我看一下你的志願表和課程整理
              <span className="typing-dots ml-1.5" role="img" aria-label="小山正在整理">
                <i />
                <i />
                <i />
              </span>
            </>
          ) : (
            statusMessage || DEFAULT_GREETING
          )}
        </span>
        {!thinking && onUndo && (
          <button
            type="button"
            className="btn btn-sm min-h-11 shrink-0 gap-1 px-3 text-sm"
            onClick={onUndo}
          >
            <Undo2 className="size-4" aria-hidden="true" />
            復原
          </button>
        )}
      </div>
      <form onSubmit={submit} className="col-start-2 flex items-center gap-2">
        <input
          ref={inputRef}
          type="text"
          className="input min-h-11 min-w-0 flex-1 text-sm"
          aria-label="跟小山說你想要怎樣的這學期"
          placeholder="例：週五不要課、通識不想考試"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            const rect = event.currentTarget.getBoundingClientRect();
            buddyHub?.typing(rect);
          }}
          onFocus={(event) => {
            if (!thinking) buddyHub?.focusInput?.(event.currentTarget.getBoundingClientRect());
          }}
          onBlur={() => buddyHub?.blurInput?.()}
        />
        <button
          type="submit"
          className="btn btn-primary min-h-11 shrink-0 px-4 text-sm"
          disabled={thinking}
        >
          交給小山
        </button>
      </form>
    </div>
  );
}
