import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import type { usePlanner as UsePlanner } from './data/usePlanner.ts';
import { fakeCatalog } from './test/fakeCatalog.ts';
import { memoryStorage } from './test/memoryStorage.ts';
import { phoneScreen } from './test/phoneScreen.ts';
import { officialRow } from '../../../packages/engine/test/fixtures/synthetic/official-rows.ts';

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
  officialRow({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E', teaNam: '李合成', lmtKind: '社會通識' }),
  officialRow({ subNum: '000603001', subNam: '民法概要', subTime: '三78', teaNam: '詹合成' }),
  officialRow({ subNum: '900002001', subNam: '週三下午通識', subTime: '三D5', lmtKind: '人文通識' }),
  officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }),
  officialRow({ subNum: '900003001', subNam: '機率論', subTime: '二234' }),
];

async function addFromSearch(user: ReturnType<typeof userEvent.setup>, code: string, title: string, phone = false) {
  if (phone) {
    await user.click(within(screen.getByRole('navigation', { name: '主要分頁' })).getByRole('button', { name: '找課' }));
  } else {
    await user.click(within(screen.getByRole('tablist', { name: '右側工作區' })).getByRole('tab', { name: '找課' }));
  }
  const box = screen.getByRole('searchbox', { name: '搜課' });
  await user.clear(box);
  await user.type(box, code);
  await user.click(await screen.findByRole('button', { name: `加入課表：${title}` }));
}

describe('desktop AssistantDock undo vs mobile UndoToast', () => {
  let restorePhone = () => {};
  afterEach(() => {
    restorePhone();
    restorePhone = () => {};
    vi.useRealTimers();
  });

  test('on desktop, change results and undo live inside Xiaoshan bubble without a dark toast', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await addFromSearch(user, '042112001', '臺灣政治');

    expect(screen.queryByRole('status', { name: '最近的修改' })).toBeNull();
    const bubble = screen.getByRole('status', { name: '小山回覆' });
    expect(bubble).toHaveTextContent('已把「臺灣政治」加進志願表');

    await user.click(within(bubble).getByRole('button', { name: '復原' }));
    expect(bubble).toHaveTextContent('已經復原了');
    expect(screen.getByText(/0 學分/)).toBeInTheDocument();
  });

  test('on mobile, closing the undo toast hides it while keeping undo in planner state', async () => {
    restorePhone = phoneScreen();
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await addFromSearch(user, '042112001', '臺灣政治', true);

    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已把「臺灣政治」加進志願表');
    await user.click(within(toast).getByRole('button', { name: '關閉' }));
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(latest.planner?.undoLabel).toBe('已把「臺灣政治」加進志願表');
    act(() => { latest.planner!.undo(); });
    expect(latest.planner?.entries).toHaveLength(0);
  });
});

describe('a key-free 小山 suggestion on a desktop', () => {
  const noKey = () => ({ hasKey: () => false, provider: () => null, setKey: vi.fn(), removeKey: vi.fn(), start: () => ({ generate: vi.fn(), cancel: vi.fn() }) });

  test('the free-slot suggestion answers right there with a course to preview', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} ai={noKey()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(within(screen.getByRole('tablist', { name: '右側工作區' })).getByRole('tab', { name: '問小山' }));
    await user.click(screen.getByRole('button', { name: '幫我找週三下午的通識' }));
    expect(await screen.findByRole('region', { name: '小山建議預覽' })).toHaveTextContent('週三下午通識');
    expect(latest.planner?.entries).toHaveLength(0);
  });

  test('the candidates suggestion previews the candidate, and only 套用 adds it', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} ai={noKey()} guide={false} />);
    await screen.findByText('115-1');
    await addFromSearch(user, '900001001', '統計學');
    const box = screen.getByRole('searchbox', { name: '搜課' });
    await user.clear(box);
    await user.type(box, '900003001');
    await user.click(await screen.findByRole('button', { name: '加入候選：機率論' }));
    await user.click(within(screen.getByRole('tablist', { name: '右側工作區' })).getByRole('tab', { name: '問小山' }));
    await user.click(screen.getByRole('button', { name: '把候選清單裡排得進去的課加進課表' }));
    const preview = await screen.findByRole('region', { name: '小山建議預覽' });
    expect(preview).toHaveTextContent('機率論');
    expect(latest.planner?.entries.map(({ course }) => course.title)).toEqual(['統計學']);
    await user.click(within(preview).getByRole('button', { name: '套用' }));
    expect(latest.planner?.entries.map(({ course }) => course.title)).toEqual(['統計學', '機率論']);
  });
});
