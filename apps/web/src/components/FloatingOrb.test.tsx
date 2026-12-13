import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { FloatingOrb } from './FloatingOrb.tsx';
import { ToolRail, type Tool } from './ToolRail.tsx';
import { BuddyProvider } from '../buddy/BuddyContext.tsx';
import { createBuddyHub } from '../buddy/hub.ts';
import { memoryStorage } from '../test/memoryStorage.ts';

const ALL_TOOLS: Tool[] = ['search', 'candidates', 'conditions', 'data', 'graduation'];

describe('FloatingOrb docked workspace on desktop', () => {
  test('renders as a docked right-column workspace without a floating corner button or backdrop', () => {
    render(<FloatingOrb open onClose={vi.fn()}>內容</FloatingOrb>);
    const panel = screen.getByRole('region', { name: '小山' });
    expect(panel).toHaveTextContent('內容');
    expect(panel).toHaveAttribute('data-docked', 'true');
    expect(document.querySelector('[data-sheet-backdrop]')).toBeNull();
    expect(screen.queryByRole('button', { name: '小山' })).toBeNull();
  });

  test('lets the student make the buddy hold still, and remembers it', async () => {
    const hub = createBuddyHub({ storage: memoryStorage() });
    render(<BuddyProvider hub={hub}><FloatingOrb open onClose={vi.fn()}>內容</FloatingOrb></BuddyProvider>);
    const user = userEvent.setup();
    const toggle = screen.getByRole('button', { name: '讓小山安靜' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(hub.quiet).toBe(true);
    expect(screen.getByRole('button', { name: '讓小山安靜' })).toHaveAttribute('aria-pressed', 'true');
    hub.destroy();
  });

  test('Escape while picking a character with the input method does not close the panel', () => {
    const onClose = vi.fn();
    render(<FloatingOrb open onClose={onClose}><input aria-label="輸入" /></FloatingOrb>);
    fireEvent.keyDown(screen.getByLabelText('輸入'), { key: 'Escape', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('輸入'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  test('returns focus to the rail dock button when closed', async () => {
    const onClose = vi.fn();
    render(
      <>
        <ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} ai={{ open: true, onToggle: vi.fn() }} />
        <FloatingOrb open onClose={onClose}>內容</FloatingOrb>
      </>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: '關閉小山' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '小山' })).toHaveFocus();
  });
});

describe('ToolRail with Chinese labels and desktop 小山 entry', () => {
  test('renders 小山 at the top and concise Chinese labels matching aria-label (WCAG 2.5.3)', () => {
    render(<ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} candidateCount={3} ai={{ open: false, onToggle: vi.fn() }} />);
    const nav = screen.getByRole('navigation', { name: '工具' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['小山', '課程搜尋', '候選', '條件', '匯出與資料', '畢業缺口']);
    expect(buttons[0]).toHaveTextContent('小山');
    expect(buttons[1]).toHaveTextContent('搜尋');
    expect(buttons[2]).toHaveTextContent('候選');
    expect(buttons[2]!.parentElement).toHaveTextContent('3');
    expect(buttons[2]).toHaveAccessibleDescription('3 門候選課');
    expect(buttons[3]).toHaveTextContent('條件');
    expect(buttons[4]).toHaveTextContent('匯出');
    expect(buttons[5]).toHaveTextContent('畢業');
    // WCAG 2.5.3：可見標籤文字包含在 aria-label 內。
    for (const [index, visible] of ['小山', '搜尋', '候選', '條件', '匯出', '畢業'].entries()) {
      expect(buttons[index]!.getAttribute('aria-label')).toContain(visible);
    }
  });

  test('shows a dismissible conflict nudge beside the rail 小山 button and lights up the coral dot', async () => {
    const onNudge = vi.fn();
    const onDismissNudge = vi.fn();
    render(
      <ToolRail
        tool="search"
        tools={ALL_TOOLS}
        onTool={vi.fn()}
        ai={{ open: false, onToggle: vi.fn(), nudge: '有 1 個衝堂，要我幫忙看看嗎？', onNudge, onDismissNudge }}
      />,
    );
    const orb = screen.getByRole('button', { name: '小山' });
    expect(orb.querySelector('[data-nudge-dot]')).not.toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' }));
    expect(onNudge).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '不用了，關掉提醒' }));
    expect(onDismissNudge).toHaveBeenCalledTimes(1);
  });

  // 2026-12-13 UX 審查 #15a：泡泡原本浮在右欄標題上約 8 秒。給了右欄底部的位置就放進去，排在版面裡，不蓋任何標題或按鈕。
  test('puts the nudge into the given spot in the right column instead of floating over it', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    try {
      const onNudge = vi.fn();
      const onDismissNudge = vi.fn();
      render(
        <ToolRail
          tool="search"
          tools={ALL_TOOLS}
          onTool={vi.fn()}
          ai={{ open: false, onToggle: vi.fn(), nudge: '有 1 個衝堂，要我幫忙看看嗎？', onNudge, onDismissNudge, nudgeSlot: slot }}
        />,
      );
      const bubble = screen.getByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' });
      expect(slot.contains(bubble)).toBe(true);
      expect(bubble.closest('nav')).toBeNull();
      const box = within(slot).getByRole('status');
      expect(box.className).not.toMatch(/\b(absolute|fixed)\b/);
      const user = userEvent.setup();
      await user.click(bubble);
      expect(onNudge).toHaveBeenCalledTimes(1);
      await user.click(within(slot).getByRole('button', { name: '不用了，關掉提醒' }));
      expect(onDismissNudge).toHaveBeenCalledTimes(1);
    } finally {
      slot.remove();
    }
  });

  // 2026-12-13 審查：泡泡排在右欄底部的版面裡，出現和 8 秒收起都會讓上面的捲動區縮放、搜尋結果跳兩次。
  // 有衝堂提醒就先留好同一個固定的位置：等提示條、出現都在這格裡，高度不變。
  // 後續審查：收起後這格要讓出來（慢慢收合，不讓搜尋結果跳；減少動態時直接收），
  // 報讀用的 role=status 一直都在，泡泡出現時才把文字放進去（不靠取消 aria-hidden 來念）。
  // 審查（2026-12-13）S3：等提示條的那段時間這格先不展開，泡泡真的出現才打開。
  test('keeps the nudge spot ready but closed while waiting, opens it with the bubble, and announces it through an always-present status region', () => {
    vi.useFakeTimers();
    const slot = document.createElement('div');
    document.body.append(slot);
    try {
      const nudge = '有 1 個衝堂，要我幫忙看看嗎？';
      const rail = (ai: Partial<Parameters<typeof ToolRail>[0]['ai']>) => <ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} ai={{ open: false, onToggle: vi.fn(), nudge, nudgeSlot: slot, ...ai }} />;
      const { rerender } = render(rail({ nudgeWaiting: true }));
      // 還在等提示條：泡泡還沒出現，報讀區是空的；這格先收著（審查 2026-12-13 S3：不然右欄底部白白空著約 64px、最久 15 秒），
      // 看不見的佔位已經排好，泡泡出現時用同樣的高度展開。
      const status = within(slot).getByRole('status');
      expect(status).toBeEmptyDOMElement();
      expect(screen.queryByRole('button', { name: nudge })).toBeNull();
      const spot = slot.querySelector('[data-nudge-spot]') as HTMLElement;
      expect(spot).toHaveClass('grid-rows-[0fr]');
      const placeholder = spot.querySelector('[data-nudge-placeholder]') as HTMLElement;
      expect(placeholder).toHaveClass('invisible');
      expect(placeholder).toHaveAttribute('aria-hidden', 'true');
      expect(placeholder).toHaveTextContent(nudge);
      expect(status.contains(placeholder)).toBe(false);
      rerender(rail({ nudgeWaiting: false }));
      // 出現：同一個報讀區裡放進泡泡（文字是新插入的，不是取消隱藏），這格才展開（200ms，減少動態時直接開）。
      const bubble = screen.getByRole('button', { name: nudge });
      expect(within(slot).getByRole('status')).toBe(status);
      expect(status.contains(bubble)).toBe(true);
      expect(bubble.closest('[aria-hidden]')).toBeNull();
      expect(slot.querySelector('[data-nudge-placeholder]')).toBeNull();
      expect(spot).toHaveClass('grid-rows-[1fr]');
      act(() => { vi.advanceTimersByTime(8000); });
      // 8 秒收起：泡泡拿掉、報讀區還在但清空，這格慢慢收合讓出空間。
      expect(screen.queryByRole('button', { name: nudge })).toBeNull();
      expect(within(slot).getByRole('status')).toBe(status);
      expect(status).toBeEmptyDOMElement();
      expect(spot).toHaveClass('grid-rows-[0fr]');
      expect(spot.className).toMatch(/transition-\[grid-template-rows\]/);
      expect(spot).toHaveClass('motion-reduce:transition-none');
      // 衝堂解決（沒有提醒）：報讀區照樣留著、是空的。
      rerender(rail({ nudge: null }));
      expect(within(slot).getByRole('status')).toBe(status);
      expect(status).toBeEmptyDOMElement();
      expect(spot).toHaveClass('grid-rows-[0fr]');
    } finally {
      slot.remove();
      vi.useRealTimers();
    }
  });

  test('a forced fold (a course panel opens) also gives the spot back', () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    try {
      const nudge = '有 1 個衝堂，要我幫忙看看嗎？';
      const rail = (ai: Partial<Parameters<typeof ToolRail>[0]['ai']>) => <ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} ai={{ open: false, onToggle: vi.fn(), nudge, nudgeSlot: slot, ...ai }} />;
      const { rerender } = render(rail({}));
      const spot = slot.querySelector('[data-nudge-spot]') as HTMLElement;
      expect(spot).toHaveClass('grid-rows-[1fr]');
      rerender(rail({ nudgeHidden: true }));
      expect(screen.queryByRole('button', { name: nudge })).toBeNull();
      expect(spot).toHaveClass('grid-rows-[0fr]');
      // 面板關掉後也不再佔位，提醒收在小山按鈕的小點裡。
      rerender(rail({ nudgeHidden: false }));
      expect(spot).toHaveClass('grid-rows-[0fr]');
      expect(screen.getByRole('button', { name: '小山' }).querySelector('[data-nudge-dot]')).not.toBeNull();
    } finally {
      slot.remove();
    }
  });

  test('hides the nudge and clears active tool highlight while 小山 workspace is open', () => {
    render(
      <ToolRail
        tool="search"
        tools={ALL_TOOLS}
        onTool={vi.fn()}
        ai={{ open: true, onToggle: vi.fn(), nudge: '提醒' }}
      />,
    );
    expect(screen.queryByText('提醒')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '小山' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '課程搜尋' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('folds the nudge bubble into the dot after 8 seconds and keeps its accessible description', () => {
    vi.useFakeTimers();
    try {
      const onToggle = vi.fn();
      render(
        <ToolRail
          tool="search"
          tools={ALL_TOOLS}
          onTool={vi.fn()}
          ai={{ open: false, onToggle, nudge: '有 1 個衝堂，要我幫忙看看嗎？' }}
        />,
      );
      expect(screen.getByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(8000); });
      expect(screen.queryByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' })).toBeNull();
      const orb = screen.getByRole('button', { name: '小山' });
      expect(orb.querySelector('[data-nudge-dot]')).not.toBeNull();
      expect(orb).toHaveAccessibleDescription('有 1 個衝堂，要我幫忙看看嗎？');
      fireEvent.click(orb);
      expect(onToggle).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('keeps the nudge folded into the dot while another overlay is open and does not pop back out', () => {
    const ai = { open: false, onToggle: vi.fn(), nudge: '有 1 個衝堂，要我幫忙看看嗎？' };
    const { rerender } = render(<ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} ai={ai} />);
    expect(screen.getByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' })).toBeInTheDocument();
    rerender(<ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} ai={{ ...ai, nudgeHidden: true }} />);
    expect(screen.queryByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' })).toBeNull();
    expect(screen.getByRole('button', { name: '小山' })).toHaveAccessibleDescription('有 1 個衝堂，要我幫忙看看嗎？');
    rerender(<ToolRail tool="search" tools={ALL_TOOLS} onTool={vi.fn()} ai={{ ...ai, nudgeHidden: false }} />);
    expect(screen.queryByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' })).toBeNull();
  });
});

// 2026-11-18 手機改版（維持不變）：手機上小山由底部分頁打開，面板從底部滑出並附變暗遮罩。
describe('FloatingOrb on a phone', () => {
  test('renders the bottom sheet panel with backdrop and no floating button', async () => {
    const { phoneScreen } = await import('../test/phoneScreen.ts');
    const restore = phoneScreen();
    try {
      const onClose = vi.fn();
      const { rerender } = render(<FloatingOrb open={false} onClose={onClose}>內容</FloatingOrb>);
      expect(screen.queryByRole('button', { name: '小山' })).toBeNull();
      rerender(<FloatingOrb open onClose={onClose}>內容</FloatingOrb>);
      const panel = screen.getByRole('region', { name: '小山' });
      expect(panel).toHaveTextContent('內容');
      expect(panel).not.toHaveAttribute('data-docked');
      expect(screen.getByRole('button', { name: '關閉小山' })).toBeInTheDocument();
      const backdrop = document.querySelector('[data-sheet-backdrop]');
      expect(backdrop).not.toBeNull();
      fireEvent.click(backdrop!);
      expect(onClose).toHaveBeenCalledTimes(1);
      rerender(<FloatingOrb open={false} onClose={onClose}>內容</FloatingOrb>);
      expect(document.querySelector('[data-sheet-backdrop]')).toBeNull();
    } finally {
      restore();
    }
  });
});
