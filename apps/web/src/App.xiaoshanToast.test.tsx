import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import type { usePlanner as UsePlanner } from './data/usePlanner.ts';
import { fakeCatalog } from './test/fakeCatalog.ts';
import { memoryStorage } from './test/memoryStorage.ts';
import { officialRow } from '../../../packages/engine/test/fixtures/synthetic/official-rows.ts';

// 抓住 App 目前拿到的 planner，才看得到「關閉」之後復原還在不在（提示條收起後畫面上沒有別的復原鈕）。
const latest = vi.hoisted(() => ({ planner: null as ReturnType<typeof UsePlanner> | null }));
vi.mock('./data/usePlanner.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./data/usePlanner.ts')>();
  return {
    ...original,
    usePlanner: (...args: Parameters<typeof original.usePlanner>) => {
      const planner = original.usePlanner(...args);
      latest.planner = planner;
      return planner;
    },
  };
});

const rows = [
  officialRow({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E', teaNam: '李合成' }),
  officialRow({ subNum: '000603001', subNam: '民法概要', subTime: '三78', teaNam: '詹合成' }),
  officialRow({ subNum: '000603011', subNam: '民法概要', subTime: '一D56', teaNam: '吳合成' }),
];
const nudgeText = '有 1 個衝堂，要我幫忙看看嗎？';

async function add(user: ReturnType<typeof userEvent.setup>, code: string, title: string) {
  const box = screen.getByRole('searchbox', { name: '搜課' });
  await user.clear(box);
  await user.type(box, code);
  await user.click(await screen.findByRole('button', { name: `加入課表：${title}` }));
}

// 2026-12-13 審查：提示條的「關閉」只是收起來，不能順手把手動修改的復原丟掉。
describe('closing the undo toast by hand', () => {
  afterEach(() => { vi.useRealTimers(); });

  test('hides the toast for good but keeps the undo, even after the 15 seconds are up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await add(user, '042112001', '臺灣政治');
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已加入「臺灣政治」');
    await user.click(within(toast).getByRole('button', { name: '關閉' }));
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    expect(latest.planner?.undoLabel).toBe('已加入「臺灣政治」');
    act(() => { latest.planner!.undo(); });
    expect(screen.getByText(/共/)).toHaveTextContent('共 0 學分');
  });

  test('closing the clash toast lets 小山 bring up the clash nudge right away', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await add(user, '042112001', '臺灣政治');
    await add(user, '000603001', '民法概要');
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('衝堂');
    expect(screen.queryByRole('button', { name: nudgeText })).toBeNull();
    await user.click(within(toast).getByRole('button', { name: '關閉' }));
    expect(screen.getByRole('button', { name: nudgeText })).toBeInTheDocument();
  });
});

// 2026-12-13 審查：桌機上免金鑰的建議跑完會收起小山，按下的那顆建議跟著消失；焦點要接到結果那邊，不掉到頁面最上面。
describe('a key-free 小山 suggestion on a desktop', () => {
  const noKey = () => ({ hasKey: () => false, setKey: vi.fn(), removeKey: vi.fn(), generate: vi.fn() });
  const slotRows = [
    officialRow({ subNum: '900002001', subNam: '週三下午通識', subTime: '三D5', lmtKind: '人文通識' }),
    officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }),
    officialRow({ subNum: '900003001', subNam: '機率論', subTime: '二234' }),
  ];

  test('the free-slot search moves focus to the search box', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, slotRows)} storage={memoryStorage()} ai={noKey()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.click(within(screen.getByRole('region', { name: '小山' })).getByRole('button', { name: '幫我找週三下午的通識' }));
    expect(screen.queryByRole('region', { name: '小山' })).toBeNull();
    await vi.waitFor(() => expect(screen.getByRole('searchbox', { name: '搜課' })).toHaveFocus());
  });

  test('the candidates suggestion moves focus to the 候選 heading', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, slotRows)} storage={memoryStorage()} ai={noKey()} guide={false} />);
    await screen.findByText('115-1');
    await add(user, '900001001', '統計學');
    const box = screen.getByRole('searchbox', { name: '搜課' });
    await user.clear(box);
    await user.type(box, '900003001');
    await user.click(await screen.findByRole('button', { name: '加入候選：機率論' }));
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.click(within(screen.getByRole('region', { name: '小山' })).getByRole('button', { name: '看候選清單裡排得進去的課' }));
    expect(screen.queryByRole('region', { name: '小山' })).toBeNull();
    await vi.waitFor(() => expect(screen.getByRole('heading', { level: 2, name: /候選/ })).toHaveFocus());
  });
});
