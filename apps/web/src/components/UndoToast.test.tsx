import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { UndoToast } from './UndoToast.tsx';

test('shows an extra action next to 復原 when one is given', async () => {
  const onClick = vi.fn();
  render(<UndoToast label="已加入「民法概要」，與「臺灣政治」衝堂" onUndo={vi.fn()} onExpire={vi.fn()} action={{ label: '換到週一 D56 那班', description: '把「民法概要」換到週一 D56 那班', onClick }} />);
  const toast = screen.getByRole('status', { name: '最近的修改' });
  await userEvent.setup().click(within(toast).getByRole('button', { name: '把「民法概要」換到週一 D56 那班' }));
  expect(onClick).toHaveBeenCalled();
  expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
});

test('only 復原 and 關閉 without an action', () => {
  render(<UndoToast label="已加入「統計學」" onUndo={vi.fn()} onExpire={vi.fn()} />);
  expect(within(screen.getByRole('status', { name: '最近的修改' })).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['復原', '關閉']);
});

// 2026-12-13 UX 審查 #6a：提示條會蓋住下面的說明，要能自己關掉；復原與 15 秒自動收起都照舊。
test('has a 44px 關閉 button, offers 復原, and closes by itself after 15 seconds', () => {
  vi.useFakeTimers();
  try {
    const onExpire = vi.fn();
    const onUndo = vi.fn();
    render(<UndoToast label="已加入「統計學」" onUndo={onUndo} onExpire={onExpire} />);
    const toast = screen.getByRole('status', { name: '最近的修改' });
    const close = within(toast).getByRole('button', { name: '關閉' });
    expect(close.className).toContain('min-h-11');
    expect(close.className).toContain('min-w-11');
    expect(close.className).toContain('btn');
    act(() => { within(toast).getByRole('button', { name: '復原' }).click(); });
    expect(onUndo).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

// 關閉只是把提示條收起來：不算時間到（onExpire 會把手動修改的復原丟掉），之後也不再倒數。
test('關閉 only hides the toast: it never counts as running out of time, and the 15-second timer stops', () => {
  vi.useFakeTimers();
  try {
    const onExpire = vi.fn();
    const { rerender } = render(<UndoToast label="已加入「統計學」" changeId={1} onUndo={vi.fn()} onExpire={onExpire} />);
    const toast = screen.getByRole('status', { name: '最近的修改' });
    act(() => { within(toast).getByRole('button', { name: '關閉' }).click(); });
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    expect(toast).not.toHaveTextContent('已加入「統計學」');
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(onExpire).not.toHaveBeenCalled();
    // 下一次修改照常出現、照常倒數。
    rerender(<UndoToast label="已加入「機率論」" changeId={2} onUndo={vi.fn()} onExpire={onExpire} />);
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(15_000); });
    expect(onExpire).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test('the 關閉 button can do its own thing when given one', () => {
  const onClose = vi.fn();
  const onExpire = vi.fn();
  render(<UndoToast label="已加入「統計學」" onUndo={vi.fn()} onExpire={onExpire} onClose={onClose} />);
  act(() => { screen.getByRole('button', { name: '關閉' }).click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onExpire).not.toHaveBeenCalled();
});

test('keeps the visible action label inside aria-label for WCAG 2.5.3 even when description differs', async () => {
  const onClick = vi.fn();
  render(<UndoToast label="已加入「統計學（一）」，與「離散數學」衝堂" onUndo={vi.fn()} onExpire={vi.fn()} action={{ label: '換一班（5）', description: '看「統計學（一）」可以換的 5 班', onClick }} />);
  const toast = screen.getByRole('status', { name: '最近的修改' });
  const button = within(toast).getByRole('button', { name: /換一班（5）/ });
  expect(button).toHaveTextContent('換一班（5）');
  expect(button.getAttribute('aria-label')).toContain('換一班（5）');
  expect(button.getAttribute('aria-label')).toContain('統計學（一）');
  await userEvent.setup().click(button);
  expect(onClick).toHaveBeenCalled();
});

test('aligns to the left timetable column on desktop instead of straddling the center gutter', () => {
  render(<UndoToast label="已加入「統計學」" onUndo={vi.fn()} onExpire={vi.fn()} />);
  const toast = screen.getByRole('status', { name: '最近的修改' });
  expect(toast.className).toContain('md:left-6');
  expect(toast.className).toContain('md:right-auto');
  expect(toast.className).toContain('md:justify-center');
});

// 審查（2026-12-13）S2：按「關閉」後提示條連同按鈕一起消失，焦點不能掉到 body（鍵盤使用者要從頭 Tab）。
test('after 關閉, focus goes back to where it was before the toast', async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <>
      <button type="button">加入</button>
      <UndoToast label={null} onUndo={vi.fn()} onExpire={vi.fn()} />
    </>,
  );
  const origin = screen.getByRole('button', { name: '加入' });
  origin.focus();
  rerender(
    <>
      <button type="button">加入</button>
      <UndoToast label="已加入「統計學」" changeId={1} onUndo={vi.fn()} onExpire={vi.fn()} />
    </>,
  );
  await user.tab();
  expect(document.activeElement).toHaveAccessibleName('復原');
  await user.click(screen.getByRole('button', { name: '關閉' }));
  expect(screen.queryByRole('button', { name: '關閉' })).toBeNull();
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toBe(origin);
});

test('after 關閉, when the earlier spot is gone, focus goes to the main heading', async () => {
  const user = userEvent.setup();
  const view = (withOrigin: boolean, label: string | null) => (
    <>
      <main><h2 tabIndex={-1}>課程搜尋</h2>{withOrigin && <button type="button">加入</button>}</main>
      <UndoToast label={label} changeId={1} onUndo={vi.fn()} onExpire={vi.fn()} />
    </>
  );
  const { rerender } = render(view(true, null));
  screen.getByRole('button', { name: '加入' }).focus();
  rerender(view(true, '已加入「統計學」'));
  // 加入的那顆按鈕被換掉了（例如變成「已加入」）。
  rerender(view(false, '已加入「統計學」'));
  await user.click(screen.getByRole('button', { name: '關閉' }));
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '課程搜尋' }));
});
