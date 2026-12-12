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
