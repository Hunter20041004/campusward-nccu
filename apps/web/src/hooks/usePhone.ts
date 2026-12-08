import { useSyncExternalStore } from 'react';

const QUERY = '(max-width: 767px)';
const media = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

/** 目前是不是手機版面（寬度小於 768px，底部分頁那一種）。沒有 matchMedia 的環境（測試）當成桌機。 */
export function usePhone(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = media();
      list?.addEventListener?.('change', notify);
      return () => list?.removeEventListener?.('change', notify);
    },
    () => media()?.matches ?? false,
    () => false,
  );
}
