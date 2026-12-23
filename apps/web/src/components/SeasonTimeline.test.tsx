import { parseSeasonCalendar } from '@campusward/engine';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import calendarFixture from '../../../../data/calendar/1152.json' with { type: 'json' };
import { SeasonTimeline } from './SeasonTimeline.tsx';

const CALENDAR = parseSeasonCalendar(calendarFixture);

test('renders nothing when calendar is null', () => {
  const { container } = render(<SeasonTimeline calendar={null} activePhase="prep" onSelectPhase={vi.fn()} />);
  expect(container.firstChild).toBeNull();
});

test('marks the active phase with aria-current="step" and calls onSelectPhase on click', async () => {
  const user = userEvent.setup();
  const onSelectPhase = vi.fn();
  render(
    <SeasonTimeline
      calendar={CALENDAR}
      activePhase="s2"
      todayLabel="今天：1/18"
      todayIso="2027-01-18"
      onSelectPhase={onSelectPhase}
    />,
  );

  const nav = screen.getByRole('navigation', { name: '選課季時程' });
  expect(nav).toHaveTextContent('今天：1/18');

  const s2Btn = screen.getByRole('button', { name: /二階/ });
  expect(s2Btn).toHaveAttribute('aria-current', 'step');
  expect(s2Btn).toHaveClass('bg-primary');

  // Past phases (prep, s1, s1res) have a check icon svg
  const prepBtn = screen.getByRole('button', { name: /課程上線/ });
  expect(prepBtn.querySelector('svg')).not.toBeNull();
  expect(prepBtn).not.toHaveAttribute('aria-current');

  // Future phase (add) has no check icon
  const addBtn = screen.getByRole('button', { name: /加退選/ });
  expect(addBtn.querySelector('svg')).toBeNull();

  await user.click(addBtn);
  expect(onSelectPhase).toHaveBeenCalledWith('add');
});

// 計畫 C：看後面的階段時，還沒到的日期不能打勾（原本用選到的階段算）。
test('checks only phases that already ended today, whichever phase is being viewed', () => {
  render(<SeasonTimeline calendar={CALENDAR} activePhase="add" todayIso="2026-12-23" onSelectPhase={vi.fn()} />);
  screen.getAllByRole('button').forEach((button) => expect(button.querySelector('svg')).toBeNull());
});

test('a phase is checked the day after it ends, not on its last day', () => {
  const { rerender } = render(<SeasonTimeline calendar={CALENDAR} activePhase="s1" todayIso="2027-01-13" onSelectPhase={vi.fn()} />);
  const s1 = () => screen.getAllByRole('button').find((button) => button.dataset.phase === 's1')!;
  expect(s1().querySelector('svg')).toBeNull();
  rerender(<SeasonTimeline calendar={CALENDAR} activePhase="s1" todayIso="2027-01-14" onSelectPhase={vi.fn()} />);
  expect(s1().querySelector('svg')).not.toBeNull();
});
