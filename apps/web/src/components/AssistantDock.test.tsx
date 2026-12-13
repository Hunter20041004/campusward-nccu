import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { BuddyProvider } from '../buddy/BuddyContext.tsx';
import { createBuddyHub } from '../buddy/hub.ts';
import { memoryStorage } from '../test/memoryStorage.ts';
import { phoneScreen } from '../test/phoneScreen.ts';
import { AssistantDock } from './AssistantDock.tsx';

let restore = () => {};
afterEach(() => {
  restore();
  restore = () => {};
});

test('renders Xiaoshan orb, greeting, input, submits and clears draft on desktop', async () => {
  const user = userEvent.setup();
  const onAsk = vi.fn();
  const hub = createBuddyHub({ storage: memoryStorage() });
  render(
    <BuddyProvider hub={hub}>
      <AssistantDock thinking={false} onAsk={onAsk} />
    </BuddyProvider>,
  );

  expect(screen.getByRole('status', { name: '小山回覆' })).toHaveTextContent('嗨，跟我說你想要怎樣的這學期');
  const input = screen.getByRole('textbox', { name: '跟小山說你想要怎樣的這學期' });
  await user.type(input, '週五不要課');
  await user.click(screen.getByRole('button', { name: '交給小山' }));
  expect(onAsk).toHaveBeenCalledWith('週五不要課');
  expect(input).toHaveValue('');
});

test('shows status message with inline undo button and thinking dots when busy', async () => {
  const user = userEvent.setup();
  const onUndo = vi.fn();
  const { rerender } = render(
    <AssistantDock
      thinking={false}
      statusMessage="已移出「統計學」"
      onUndo={onUndo}
      onAsk={vi.fn()}
    />,
  );
  expect(screen.getByRole('status', { name: '小山回覆' })).toHaveTextContent('已移出「統計學」');
  await user.click(screen.getByRole('button', { name: '復原' }));
  expect(onUndo).toHaveBeenCalledTimes(1);

  rerender(<AssistantDock thinking onAsk={vi.fn()} />);
  expect(screen.getByRole('img', { name: '小山正在整理' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '交給小山' })).toBeDisabled();
});

test('does not mount on mobile screens so only MobileNav animates Xiaoshan', () => {
  restore = phoneScreen();
  const { container } = render(<AssistantDock thinking={false} onAsk={vi.fn()} />);
  expect(container.firstChild).toBeNull();
});
