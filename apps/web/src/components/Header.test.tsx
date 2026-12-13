import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { Header } from './Header.tsx';

test('the home link uses the same Xiaoshan body and eyes as the assistant', () => {
  render(<Header termLabel="測試學期" onGuide={vi.fn()} />);
  const home = screen.getByRole('link', { name: /Campusward\s*排課/ });
  expect(home.querySelector('svg .body')).not.toBeNull();
  expect(home.querySelector('svg .eyes')).not.toBeNull();
  expect(home.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
});

// 2026-12-13 #15：「非政大官方服務」手機也用 12px（text-xs），不再用 11px。
test('the not-official note is 12px on every screen', () => {
  render(<Header termLabel="測試學期" onGuide={vi.fn()} />);
  const note = screen.getByText('非政大官方服務');
  expect(note).toHaveClass('text-xs');
  expect(note.className).not.toMatch(/text-\[/);
});

// 2026-12-13 #13b：頂列學期小膠囊用減半的凸起陰影（raised-sm）。
test('the term pill uses the small raised shadow', () => {
  render(<Header termLabel="測試學期" onGuide={vi.fn()} />);
  const pill = screen.getByText('測試學期');
  expect(pill).toHaveClass('raised-sm');
  expect(pill).not.toHaveClass('raised');
});
