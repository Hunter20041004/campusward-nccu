import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';

export type MoreAction = 'plans' | 'candidates' | 'grad' | 'export' | 'cond' | 'key' | 'guide';

export interface HeaderProps {
  termLabel: string;
  fetchedAt?: string;
  /** 下學期時程尚未有新課表時的提示（只顯示在桌機頂列，不佔手機寬度）。 */
  previewNote?: string;
  candidateCount?: number;
  showGraduation?: boolean;
  onGuide: () => void;
  onSelectMore?: (action: MoreAction) => void;
  /** 有排過課的其他學期（或正在看舊學期時的最新學期）。 */
  otherTerms?: readonly { term: string; label: string; hint: string }[];
  onSelectTerm?: (term: string) => void;
}

export function Header({
  termLabel,
  fetchedAt,
  previewNote,
  candidateCount = 0,
  showGraduation = true,
  onGuide,
  onSelectMore,
  otherTerms = [],
  onSelectTerm,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const updatedDate = fetchedAt ? fetchedAt.slice(0, 10) : '';

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!moreRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const choose = (action: MoreAction) => {
    setMenuOpen(false);
    if (action === 'guide') {
      onGuide();
      return;
    }
    onSelectMore?.(action);
  };

  const toggleMenu = () => {
    setMenuOpen((prev) => {
      const next = !prev;
      if (next) setTimeout(() => firstItemRef.current?.focus(), 0);
      return next;
    });
  };

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || !items.length) return;
    const next = items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus();
  };

  const itemCls = 'flex min-h-11 w-full flex-col justify-center rounded-xl px-3 py-1.5 text-left text-sm font-bold text-base-content hover:bg-base-content/5';

  return (
    <header className="z-20 shrink-0 bg-base-100 shadow-[0_1px_0_oklch(0_0_0/0.06)] max-md:sticky max-md:top-0">
      <div className="mx-auto flex h-12 max-w-[1600px] items-center gap-1.5 px-2.5 md:gap-2.5 md:px-6">
        <a
          href="/"
          className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-field text-base font-bold tracking-tight text-mist-ink whitespace-nowrap"
        >
          <Xiaoshan size={32} />
          <span>Campusward</span>
        </a>
        <span
          className="raised shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold tabular md:px-3 md:py-1 md:text-sm"
          title={updatedDate ? `目前課程資料：${termLabel} 學期（更新日期 ${updatedDate}）` : undefined}
        >
          {termLabel}
        </span>
        {previewNote && (
          <span className="hidden min-w-0 truncate text-xs text-mist-ink md:inline">
            {previewNote}
          </span>
        )}
        <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-mist-ink">非政大官方服務</span>
        <div ref={moreRef} className="relative shrink-0">
          <button
            ref={triggerRef}
            type="button"
            className="btn btn-ghost btn-sm min-h-11 min-w-11 shrink-0 gap-1 px-2 text-sm text-base-content"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={toggleMenu}
          >
            <span>更多</span>
            <ChevronDown className="size-4 max-md:hidden" aria-hidden="true" />
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="更多功能"
              onKeyDown={onMenuKeyDown}
              className="relief absolute top-12 right-0 z-30 w-64 space-y-0.5 p-2"
            >
              <button ref={firstItemRef} type="button" role="menuitem" className={itemCls} onClick={() => choose('plans')}>
                <span>另一份志願表</span>
                <span className="text-xs font-normal text-base-content/75">也看得到自動保存的上一版</span>
              </button>
              <button type="button" role="menuitem" className={itemCls} onClick={() => choose('candidates')}>
                <span>候選清單{candidateCount > 0 ? `（${candidateCount}）` : ''}</span>
              </button>
              {showGraduation && (
                <button type="button" role="menuitem" className={itemCls} onClick={() => choose('grad')}>
                  <span>畢業還缺什麼</span>
                </button>
              )}
              <button type="button" role="menuitem" className={itemCls} onClick={() => choose('export')}>
                <span>匯出與資料</span>
              </button>
              {otherTerms.map(({ term, label, hint }) => (
                <button key={term} type="button" role="menuitem" className={itemCls} onClick={() => { setMenuOpen(false); onSelectTerm?.(term); }}>
                  <span>看 {label} 的課表</span>
                  <span className="text-xs font-normal text-base-content/75">{hint}</span>
                </button>
              ))}
              <hr className="my-1 border-base-300" />
              <button type="button" role="menuitem" className={itemCls} onClick={() => choose('cond')}>
                <span>我的條件</span>
                <span className="text-xs font-normal text-base-content/75">系級、偏好與修課資格</span>
              </button>
              <button type="button" role="menuitem" className={itemCls} onClick={() => choose('key')}>
                <span>小山金鑰設定</span>
              </button>
              <button type="button" role="menuitem" className={itemCls} onClick={() => choose('guide')}>
                <span>使用導覽</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
