import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { phoneScreen } from '../test/phoneScreen.ts';
import { MobileNav } from './MobileNav.tsx';

describe('MobileNav', () => {
  let restore = () => {};
  afterEach(() => {
    restore();
    restore = () => {};
  });

  const names = () => within(screen.getByRole('navigation', { name: '主要分頁' }))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

  test('has four tabs on mobile: 該做, 志願表, 小山, 找課', async () => {
    restore = phoneScreen();
    const onView = vi.fn();
    render(<MobileNav view="now" onView={onView} />);
    expect(names()).toEqual(['該做', '志願表', '小山', '找課']);
    expect(screen.getByRole('button', { name: '該做' })).toHaveAttribute('aria-current', 'page');

    const dock = screen.getByRole('button', { name: '小山' });
    expect(dock).toHaveAttribute('data-buddy-dock');
    expect(dock.querySelector('[data-buddy-stand] svg')).not.toBeNull();

    await userEvent.setup().click(dock);
    expect(onView).toHaveBeenCalledWith('shan');
  });

  test('shows reminder dot on 小山 when not on shan tab and hides it when active', () => {
    restore = phoneScreen();
    const { rerender } = render(<MobileNav view="timetable" onView={vi.fn()} reminder="有 1 個衝堂提醒" />);
    const tab = screen.getByRole('button', { name: '小山' });
    expect(tab.querySelector('[data-nudge-dot]')).not.toBeNull();
    expect(tab).toHaveAccessibleDescription('有 1 個衝堂提醒');

    rerender(<MobileNav view="shan" onView={vi.fn()} reminder="有 1 個衝堂提醒" />);
    expect(document.querySelector('[data-nudge-dot]')).toBeNull();
    expect(screen.getByRole('button', { name: '小山' })).toHaveAttribute('aria-current', 'page');
  });

  test('does not mount animated Xiaoshan SVG on desktop width', () => {
    render(<MobileNav view="now" onView={vi.fn()} />);
    const stand = document.querySelector('[data-buddy-stand]');
    expect(stand?.querySelector('svg')).toBeNull();
  });
});
