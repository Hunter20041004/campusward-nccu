import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Header } from './Header.tsx';

test('the home link uses the same Xiaoshan body and eyes as the assistant', () => {
  render(<Header termLabel="測試學期" onGuide={vi.fn()} />);
  const home = screen.getByRole('link', { name: 'Campusward' });
  expect(home.querySelector('svg .body')).not.toBeNull();
  expect(home.querySelector('svg .eyes')).not.toBeNull();
  expect(home.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
});

test('the not-official note is 12px on every screen', () => {
  render(<Header termLabel="測試學期" onGuide={vi.fn()} />);
  const note = screen.getByText('非政大官方服務');
  expect(note).toHaveClass('text-xs');
  expect(note.className).not.toMatch(/text-\[/);
});

test('the term pill keeps the original raised shadow', () => {
  render(<Header termLabel="測試學期" onGuide={vi.fn()} />);
  const pill = screen.getByText('測試學期');
  expect(pill).toHaveClass('raised');
  expect(pill).not.toHaveClass('raised-sm');
});

test('the More menu opens, triggers actions, and closes on Escape returning focus', async () => {
  const user = userEvent.setup();
  const onSelectMore = vi.fn();
  const onGuide = vi.fn();
  render(<Header termLabel="測試學期" candidateCount={3} onGuide={onGuide} onSelectMore={onSelectMore} />);

  const trigger = screen.getByRole('button', { name: '更多' });
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await user.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('menu', { name: '更多功能' })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: /另一份志願表/ })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: '候選清單（3）' })).toBeInTheDocument();

  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(trigger).toHaveFocus();

  await user.click(trigger);
  await user.click(screen.getByRole('menuitem', { name: '匯出與資料' }));
  expect(onSelectMore).toHaveBeenCalledWith('export');
  expect(screen.queryByRole('menu')).toBeNull();

  await user.click(trigger);
  await user.click(screen.getByRole('menuitem', { name: '使用導覽' }));
  expect(onGuide).toHaveBeenCalledTimes(1);
});
