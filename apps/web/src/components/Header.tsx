import { CircleHelp } from 'lucide-react';
import { Xiaoshan } from '../buddy/Xiaoshan.tsx';

export function Header({ termLabel, fetchedAt, onGuide }: { termLabel: string; fetchedAt?: string; onGuide: () => void }) {
  const updatedDate = fetchedAt ? fetchedAt.slice(0, 10) : '';
  return (
    <header className="sticky top-0 z-20 border-b border-base-300/80 bg-base-100/95 backdrop-blur-sm">
      {/* 手機一行 48px；桌機同樣 48px，把首屏垂直空間還給課表。 */}
      <div className="mx-auto flex h-12 max-w-[1600px] items-center gap-2 px-3 md:h-12 md:gap-3 md:px-6">
        <a href="/" className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-field text-base font-bold tracking-tight text-mist-ink md:gap-2 md:text-lg">
          <Xiaoshan size={32} />
          <span>Campusward<span className="max-md:hidden"> 排課</span></span>
        </a>
        <span
          className="raised shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular md:px-3 md:py-1"
          title={updatedDate ? `目前課程資料：${termLabel} 學期（更新日期 ${updatedDate}）` : undefined}
        >
          {termLabel}
        </span>
        <span className="ml-auto shrink-0 whitespace-nowrap text-[0.6875rem] text-mist-ink md:text-xs">非政大官方服務</span>
        <button type="button" className="btn btn-ghost min-h-11 min-w-11 shrink-0 px-2" aria-label="使用導覽" title="使用導覽" onClick={onGuide}>
          <CircleHelp className="size-5 text-mist-ink" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
