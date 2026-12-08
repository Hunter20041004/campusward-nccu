import { vi } from 'vitest';

/** 測試用：把畫面當成手機寬度（<768px）。回傳還原函式。jsdom 沒有 matchMedia，預設是桌機。 */
export function phoneScreen(): () => void {
  const original = window.matchMedia;
  window.matchMedia = vi.fn((query: string) => ({
    matches: /max-width:\s*767px/.test(query) || (/min-width:\s*768px/.test(query) ? false : false),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = original; };
}
