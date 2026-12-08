import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { phoneScreen } from '../test/phoneScreen.ts';
import { MobileNav } from './MobileNav.tsx';

// 2026-11-18 手機改版（使用者核可）：小山不再浮在畫面右下角蓋住內容，改成固定站在底列上；順序是課表、搜課、小山、更多。
// 同日使用者看過第一版後決定：小山不是一個要「切過去」的分頁。它常駐在底列上，點了對話從下面滑出來蓋在目前這一頁上。
describe('MobileNav on a phone', () => {
  let restore = () => {};
  afterEach(() => restore());
  const names = () => within(screen.getByRole('navigation', { name: '主要分頁' })).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent);

  test('has four tabs when the assistant is available, timetable first', () => {
    restore = phoneScreen();
    render(<MobileNav view="timetable" tools={['search', 'candidates']} onView={vi.fn()} ai={{ open: false, onToggle: vi.fn() }} />);
    expect(names()).toEqual(['課表', '搜課', '小山', '更多']);
    expect(screen.getByRole('button', { name: '課表' })).toHaveAttribute('aria-current', 'page');
  });

  test('the 小山 tab opens and closes the assistant and says which panel it controls', async () => {
    restore = phoneScreen();
    const onToggle = vi.fn();
    const { rerender } = render(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: false, onToggle }} />);
    const tab = screen.getByRole('button', { name: '小山' });
    expect(tab).toHaveAttribute('aria-expanded', 'false');
    expect(tab).toHaveAttribute('aria-controls', 'ai-orb-panel');
    await userEvent.setup().click(tab);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: true, onToggle }} />);
    expect(screen.getByRole('button', { name: '小山' })).toHaveAttribute('aria-expanded', 'true');
    // 小山不是分頁：對話開著時，目前那一頁還是目前那一頁，小山自己也不會變成「目前頁面」。
    expect(screen.getByRole('button', { name: '課表' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '小山' })).not.toHaveAttribute('aria-current');
  });

  test('a clash reminder is a dot on the 小山 tab, with the words for screen readers', () => {
    restore = phoneScreen();
    render(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: false, onToggle: vi.fn(), reminder: '有 1 個衝堂，要我幫忙看看嗎？' }} />);
    const tab = screen.getByRole('button', { name: '小山' });
    expect(tab.querySelector('[data-nudge-dot]')).not.toBeNull();
    expect(tab).toHaveAccessibleDescription('有 1 個衝堂，要我幫忙看看嗎？');
  });

  test('no dot while the assistant is open or when there is nothing to say', () => {
    restore = phoneScreen();
    const { rerender } = render(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: true, onToggle: vi.fn(), reminder: '有 1 個衝堂' }} />);
    expect(document.querySelector('[data-nudge-dot]')).toBeNull();
    rerender(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: false, onToggle: vi.fn() }} />);
    expect(document.querySelector('[data-nudge-dot]')).toBeNull();
  });

  test('without the assistant there are three tabs', () => {
    restore = phoneScreen();
    render(<MobileNav view="search" tools={['search']} onView={vi.fn()} />);
    expect(names()).toEqual(['課表', '搜課', '更多']);
  });

  test('小山 stands on the bar as a round button of its own, bigger than a tab icon', () => {
    restore = phoneScreen();
    render(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: false, onToggle: vi.fn() }} />);
    const dock = screen.getByRole('button', { name: '小山' });
    expect(dock).toHaveAttribute('data-buddy-dock');
    expect(dock.querySelector('[data-buddy-stand]')).not.toBeNull();
    expect(dock).toHaveTextContent('小山');
  });

  test('on a computer the 小山 tab is not rendered (the floating one is used instead)', () => {
    render(<MobileNav view="timetable" tools={['search']} onView={vi.fn()} ai={{ open: false, onToggle: vi.fn() }} />);
    expect(screen.queryByRole('button', { name: '小山' })).toBeNull();
  });
});
