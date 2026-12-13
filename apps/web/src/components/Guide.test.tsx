import { render, screen, within } from '@testing-library/react';
import { NCCU_PERIODS } from '@campusward/engine';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { GUIDE_SLIDES, Guide, START_SLIDES } from './Guide.tsx';

describe('Guide', () => {
  test('walks through the slides and finishes', async () => {
    const onClose = vi.fn();
    render(<Guide open onClose={onClose} />);
    const user = userEvent.setup();
    expect(screen.getByRole('heading', { name: GUIDE_SLIDES[0]!.title })).toBeInTheDocument();
    for (let index = 1; index < GUIDE_SLIDES.length; index += 1) {
      await user.click(screen.getByRole('button', { name: '下一步' }));
      expect(screen.getByRole('heading', { name: GUIDE_SLIDES[index]!.title })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: '開始使用' }));
    expect(onClose).toHaveBeenCalled();
  });

  test('can be skipped at any step', async () => {
    const onClose = vi.fn();
    render(<Guide open onClose={onClose} />);
    await userEvent.setup().click(screen.getByRole('button', { name: '略過教學' }));
    expect(onClose).toHaveBeenCalled();
  });

  test('jumps to a slide from the dots', async () => {
    render(<Guide open onClose={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: `第 3 頁：${GUIDE_SLIDES[2]!.title}` }));
    expect(screen.getByRole('heading', { name: GUIDE_SLIDES[2]!.title })).toBeInTheDocument();
  });

  test('teaches every feature', () => {
    expect(GUIDE_SLIDES.map(({ title }) => title)).toEqual([
      '搜課與多條件搜尋', '課程詳情與官方資料', '加入課表、收藏候選', '在課表上調整一門課', '衝堂與選課規則',
      '備案、比較與復原', '條件：身分、資格、偏好', '全人系統資料', '小山', '匯出、登記與隱私',
    ]);
  });

  // 審查 f1-a（2026-12-13）：複製課號改成預設正在看的方案，教學不能再說預設主方案。
  test('says the copy preview starts on the plan being viewed, on desktop and phone', () => {
    const slide = GUIDE_SLIDES.find(({ title }) => title === '匯出、登記與隱私')!;
    for (const text of [slide.body, slide.phone ?? '']) {
      expect(text).not.toContain('預設主方案');
      expect(text).toContain('預設正在看的方案');
    }
  });

  test('explains the colours and marks in a legend tab', async () => {
    render(<Guide open onClose={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('tab', { name: '圖例' }));
    const legend = screen.getByRole('tabpanel', { name: '圖例' });
    for (const text of ['必修課', '其他課', '衝堂', '鎖定', '已修過', '收藏到候選', '自動備案']) {
      expect(legend).toHaveTextContent(text);
    }
  });
});

test('switches guide tabs with the arrow keys', async () => {
  render(<Guide open onClose={vi.fn()} />);
  const user = userEvent.setup();
  screen.getByRole('tab', { name: '教學' }).focus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: '圖例' })).toHaveFocus();
  expect(screen.getByRole('tab', { name: '圖例' })).toHaveAttribute('aria-selected', 'true');
});

test('keeps the page dots at a full touch size and lets them wrap', () => {
  render(<Guide open onClose={vi.fn()} />);
  const dot = screen.getByRole('button', { name: /^第 1 頁/ });
  expect(dot).toHaveClass('shrink-0', 'size-11');
  expect(dot.parentElement).toHaveClass('flex-wrap');
});

test('the legend lists every NCCU period with its clock time', async () => {
  render(<Guide open onClose={vi.fn()} />);
  await userEvent.setup().click(screen.getByRole('tab', { name: '圖例' }));
  const table = screen.getByRole('table', { name: '政大節次與時間' });
  const rows = within(table).getAllByRole('row').slice(1).map((row) => row.textContent);
  expect(rows).toContain('108:10–09:00');
  expect(rows).toContain('D13:10–14:00');
  expect(rows).toContain('A06:10–07:00');
  expect(rows).toHaveLength(NCCU_PERIODS.length);
});

test('uses phone wording on a phone and desktop wording on a computer', async () => {
  const user = userEvent.setup();
  const first = render(<Guide open onClose={vi.fn()} phone />);
  expect(screen.getByText(/底部「搜課」/)).toBeInTheDocument();
  expect(screen.queryByText(/左邊/)).toBeNull();
  for (let index = 1; index < GUIDE_SLIDES.length; index += 1) {
    expect(document.body.textContent).not.toMatch(/左邊|右邊|右側圖示列/);
    await user.click(screen.getByRole('button', { name: '下一步' }));
  }
  first.unmount();
  render(<Guide open onClose={vi.fn()} phone={false} />);
  expect(screen.getByText(/右邊「課程搜尋」/)).toBeInTheDocument();
});

test('every slide stays short', () => {
  for (const slide of GUIDE_SLIDES) {
    expect(slide.body.length).toBeLessThanOrEqual(130);
    expect((slide.phone ?? slide.body).length).toBeLessThanOrEqual(130);
  }
});

// 2026-11-18 使用者核可文案：第一次進站只出三頁（原本十頁、約 1,200 字擋在前面），完整版留在右上角「?」。
describe('first-visit guide', () => {
  test('is three pages: set the class, fill the timetable, copy the codes', async () => {
    const onClose = vi.fn();
    render(<Guide open first onClose={onClose} />);
    const user = userEvent.setup();
    expect(screen.getByText('使用導覽 1 / 3')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '先填系級' })).toBeInTheDocument();
    expect(screen.getByText('在「我的系級」打你的班（例：資訊二），這學期的必修可以一鍵排進課表。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('heading', { name: '把課補滿' })).toBeInTheDocument();
    expect(screen.getByText('搜課名或點課表空格找課，也可以點右側的小山，用說的排課、看示範或免金鑰查課綱；改錯了按「復原」。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByRole('heading', { name: '去登記' })).toBeInTheDocument();
    expect(screen.getByText('課表下方按「複製課號」，貼到學校選課系統。Campusward 不是政大官方服務，選課結果以學校系統為準。')).toBeInTheDocument();
    expect(screen.getByText('其他功能在右上角「?」。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下一步' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '開始使用' }));
    expect(onClose).toHaveBeenCalled();
  });

  test('keeps the three pages short and still offers the legend', () => {
    expect(START_SLIDES).toHaveLength(3);
    for (const slide of START_SLIDES) {
      expect(slide.body.length).toBeLessThanOrEqual(60);
      expect((slide.phone ?? slide.body).length).toBeLessThanOrEqual(60);
    }
    render(<Guide open first onClose={vi.fn()} />);
    expect(screen.getByRole('tab', { name: '圖例' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^第 \d+ 頁：/ })).toHaveLength(3);
  });

  test('introduces 小山 on slide 2 with device-appropriate wording', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Guide open first phone={false} onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByText(/右側的小山/)).toBeInTheDocument();
    expect(screen.getByText(/看示範或免金鑰查課綱/)).toBeInTheDocument();
    unmount();
    render(<Guide open first phone onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '下一步' }));
    expect(screen.getByText(/底列的小山/)).toBeInTheDocument();
    expect(screen.queryByText(/右側/)).toBeNull();
  });

  test('the full guide opened from 「?」 still has every page', () => {
    render(<Guide open onClose={vi.fn()} />);
    expect(screen.getByText(`使用導覽 1 / ${GUIDE_SLIDES.length}`)).toBeInTheDocument();
    expect(screen.queryByText('其他功能在右上角「?」。')).toBeNull();
  });
});
