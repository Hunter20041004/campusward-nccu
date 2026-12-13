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
