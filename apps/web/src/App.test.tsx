import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { createBuddyHub } from './buddy/hub.ts';

/** 各工具都保持掛載、只隱藏沒選的；取目前看得到的那一個。 */
const shown = <T extends HTMLElement>(elements: T[]) => elements.find((element) => !element.closest('[hidden]'))!;
async function openClassSettings(user: ReturnType<typeof userEvent.setup>) {
  const trigger = screen.queryByRole('button', { name: /^系級設定/ });
  if (trigger?.getAttribute('aria-expanded') === 'false') await user.click(trigger);
}
import { fakeCatalog } from './test/fakeCatalog.ts';
import { officialRow } from '../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { memoryStorage } from './test/memoryStorage.ts';

describe('app shell', () => {
  test('names the product and says it is not an official NCCU service', () => {
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    expect(screen.getByRole('banner')).toHaveTextContent('Campusward');
    expect(screen.getAllByText('非政大官方服務').length).toBeGreaterThan(0);
  });

  test('the timetable stays on the left as the main view; the rail switches the right panel between search and tools', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const rail = screen.getByRole('navigation', { name: '工具' });
    const columns = () => [...document.querySelectorAll('main section h2')].map((heading) => heading.textContent);
    expect(columns()[0]).toMatch(/模擬課表/);
    expect(within(rail).getByRole('button', { name: '課程搜尋' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('searchbox', { name: '搜課' })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: '條件' }));
    expect(within(rail).getByRole('button', { name: '條件' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 2, name: /條件/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /模擬課表/ })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: '搜課' })).not.toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: '課程搜尋' }));
    expect(screen.getByRole('searchbox', { name: '搜課' })).toBeInTheDocument();
  });

  test('opens 小山 in the right workspace column without covering the timetable, and switching rail tools closes it', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} />);
    const rail = screen.getByRole('navigation', { name: '工具' });
    const orb = within(rail).getByRole('button', { name: '小山' });
    expect(orb).toHaveAttribute('aria-expanded', 'false');
    await user.click(orb);
    expect(orb).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('region', { name: '小山' });
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveAttribute('data-docked', 'true');
    // 桌機小山常駐右欄時隱藏原工具區，不露殘影；左欄課表仍保持可見。
    expect(screen.queryByRole('searchbox', { name: '搜課' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /模擬課表/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: '小山' })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: '搜課' })).toBeInTheDocument();
    expect(orb).toHaveFocus();
    // 打開小山後點右側工具列其他分頁會自動收起小山切過去。
    await user.click(orb);
    expect(screen.getByRole('region', { name: '小山' })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: '條件' }));
    expect(screen.queryByRole('region', { name: '小山' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /條件/ })).toBeInTheDocument();
  });

  test('does not block the first visit with a guide modal, and opens the full guide and legend from the help button', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/還沒有排任何課/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '使用導覽' }));
    expect(screen.getByRole('heading', { name: '搜課與多條件搜尋' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '圖例' }));
    expect(screen.getByRole('tabpanel', { name: '圖例' })).toBeInTheDocument();
  });

  // 2026-12-13 使用者核可：桌機的系級鈕、右側小山與搜課框都在畫面上，空課表只留一行提示，不重複三個起點。
  test('on a desktop the empty timetable is one line of hint; class, 小山 and search are reached from where they already are; importing lives in 匯出與資料', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} />);
    await screen.findByText('115-1');
    expect(screen.queryByRole('group', { name: '快速開始' })).toBeNull();
    expect(screen.getByText(/還沒有排任何課/)).toHaveTextContent('在右邊搜課');
    expect(screen.getByRole('searchbox', { name: '搜課' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '匯入舊站資料' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^系級設定/ }));
    expect(screen.getByRole('combobox', { name: '系級' })).toBeInTheDocument();
    const rail = screen.getByRole('navigation', { name: '工具' });
    await user.click(within(rail).getByRole('button', { name: '小山' }));
    expect(screen.getByRole('region', { name: '小山' })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: '匯出與資料' }));
    expect(shown(screen.getAllByLabelText('匯入資料'))).toBeInTheDocument();
  });

  test('switches the visible section with the mobile tabs', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    const nav = screen.getByRole('navigation', { name: '主要分頁' });
    await user.click(within(nav).getByRole('button', { name: '搜課' }));
    expect(within(nav).getByRole('button', { name: '搜課' })).toHaveAttribute('aria-current', 'page');
    expect(document.querySelector('[data-mobile-view="search"]')).toBeInTheDocument();
  });

  test('on a phone the three quick-start choices open the class settings, 小山 and a focused search box', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    const restorePhone = phoneScreen();
    try {
      const user = userEvent.setup();
      render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
      await screen.findByText('115-1');
      const start = () => screen.getByRole('group', { name: '快速開始' });
      await user.click(within(start()).getByRole('button', { name: '設系級排必修' }));
      await waitFor(() => expect(screen.getByRole('combobox', { name: '系級' })).toHaveFocus());
      await user.click(document.querySelector<HTMLElement>('[data-sheet-backdrop]')!);
      await user.click(within(start()).getByRole('button', { name: '問小山・玩示範' }));
      expect(screen.getByRole('region', { name: '小山' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '關閉小山' }));
      await user.click(within(start()).getByRole('button', { name: '直接搜課' }));
      await waitFor(() => expect(screen.getByRole('searchbox', { name: '搜課' })).toHaveFocus());
    } finally {
      restorePhone();
    }
  });
});

describe('course data', () => {
  test('shows the latest semester that has data', async () => {
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    expect(await screen.findByText('115-1')).toBeInTheDocument();
  });

  test('explains when course data cannot be loaded', async () => {
    render(<App catalog={fakeCatalog({ listTerms: async () => { throw new Error('offline'); } })} storage={memoryStorage()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('課程資料暫時載入不了');
  });
});

describe('searching and adding', () => {
  test('adds a found course to the timetable, updates credits, and can undo', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '合成課程');
    await user.click(await screen.findByRole('button', { name: '加入課表：合成課程概論' }));
    expect(screen.getByText(/共/)).toHaveTextContent('共 3 學分');
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已加入「合成課程概論」');
    await user.click(within(toast).getByRole('button', { name: '復原' }));
    expect(screen.getByText(/共/)).toHaveTextContent('共 0 學分');
  });

  test('the buddy reacts to the common things: adding, undoing, opening and closing the orb', async () => {
    const user = userEvent.setup();
    const buddyHub = createBuddyHub({ storage: memoryStorage() });
    const changed = vi.spyOn(buddyHub, 'changed');
    const panel = vi.spyOn(buddyHub, 'setPanelOpen');
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} buddyHub={buddyHub} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '合成課程');
    await user.click(await screen.findByRole('button', { name: '加入課表：合成課程概論' }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith('add', { conflict: false }));
    await user.click(within(screen.getByRole('status', { name: '最近的修改' })).getByRole('button', { name: '復原' }));
    expect(changed).toHaveBeenCalledWith('undo');
    await user.click(screen.getByRole('button', { name: '小山' }));
    expect(panel).toHaveBeenLastCalledWith(true);
    await user.keyboard('{Escape}');
    expect(panel).toHaveBeenLastCalledWith(false);
    buddyHub.destroy();
  });

  test('marks search results that clash with the timetable and says so after adding one', async () => {
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E' }),
      officialRow({ subNum: '000603001', subNam: '民法概要', subTime: '三78' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const search = screen.getByRole('searchbox', { name: '搜課' });
    await user.type(search, '臺灣政治');
    await user.click(await screen.findByRole('button', { name: '加入課表：臺灣政治' }));
    await user.clear(search);
    await user.type(search, '民法概要');
    expect(screen.getByRole('article')).toHaveTextContent('與「臺灣政治」衝堂');
    await user.click(screen.getByRole('button', { name: '加入課表：民法概要' }));
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent('已加入「民法概要」，與「臺灣政治」衝堂');
  });

  test('the heart toggles a course in and out of the candidate list', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '合成課程');
    const heart = await screen.findByRole('button', { name: '加入候選：合成課程概論' });
    expect(heart).toHaveAttribute('aria-pressed', 'false');
    await user.click(heart);
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent('已放進候選「合成課程概論」');
    await user.click(heart);
    expect(heart).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent('已移出候選「合成課程概論」');
  });

  test('removing a candidate that is in the timetable says it also leaves the timetable', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '合成課程');
    await user.click(await screen.findByRole('button', { name: '加入課表：合成課程概論' }));
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '候選' }));
    await user.click(screen.getByRole('button', { name: /移除.*合成課程概論/ }));
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent(/已移出候選「合成課程概論」，也從目前的課表「主方案」移出/);
    expect(screen.getByText(/共/)).toHaveTextContent('共 0 學分');
  });

  test('clicking an empty cell after a keyword search shows that slot instead of an empty result', async () => {
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }),
      // 點空堂預設先看通識（易用性審查第 3 名）。
      officialRow({ subNum: '900002001', subNam: '週三下午課', subTime: '三D5', lmtKind: '人文通識' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '統計學');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    await user.click(screen.getByRole('button', { name: '找週三 D 節的課' }));
    expect(screen.getByRole('searchbox', { name: '搜課' })).toHaveValue('');
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['週三下午課']);
  });

  test('after swapping to another section, focus lands on the new section\'s panel', async () => {
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '900001001', subNam: '統計學', teaNam: '陳合成', subTime: '一234' }),
      officialRow({ subNum: '900001011', subNam: '統計學', teaNam: '林合成', subTime: '二D56' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '900001001');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    await user.click(within(screen.getByRole('grid', { name: '每週課表' })).getByRole('button', { name: /統計學/ }));
    await user.click(screen.getByRole('button', { name: /^換這班：林合成/ }));
    expect(screen.getByRole('group', { name: '統計學 的操作' })).toHaveTextContent('林合成');
    expect(document.activeElement).toHaveTextContent('統計學');
    expect(document.activeElement?.tagName).toBe('H3');
  });

  // 審查 c：桌機選了課再打開小山，右欄被小山佔住、面板看不到；下一次點同一門課要把面板叫回來（收起小山），不能變成取消選取。
  test('on a computer, a course opened before 小山 comes back on the next click instead of being silently deselected; so does 幫我排滿', async () => {
    const user = userEvent.setup();
    const rows = [officialRow({ subNum: '900001001', subNam: '統計學', teaNam: '陳合成', subTime: '一234' })];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '900001001');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    const block = within(screen.getByRole('grid', { name: '每週課表' })).getByRole('button', { name: /統計學/ });
    await user.click(block);
    expect(screen.getByRole('group', { name: '統計學 的操作' })).toBeInTheDocument();
    const rail = screen.getByRole('navigation', { name: '工具' });
    await user.click(within(rail).getByRole('button', { name: '小山' }));
    expect(screen.getByRole('region', { name: '小山' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
    expect(block).toHaveAttribute('aria-pressed', 'false');
    await user.click(block);
    expect(screen.queryByRole('region', { name: '小山' })).toBeNull();
    expect(screen.getByRole('group', { name: '統計學 的操作' })).toBeInTheDocument();
    expect(block).toHaveAttribute('aria-pressed', 'true');

    const fill = screen.getByRole('button', { name: '幫我排滿' });
    await user.click(fill);
    expect(screen.getByRole('region', { name: '幫我排滿' })).toBeInTheDocument();
    await user.click(within(rail).getByRole('button', { name: '小山' }));
    expect(fill).toHaveAttribute('aria-expanded', 'false');
    await user.click(fill);
    expect(screen.queryByRole('region', { name: '小山' })).toBeNull();
    expect(screen.getByRole('region', { name: '幫我排滿' })).toBeInTheDocument();
    expect(fill).toHaveAttribute('aria-expanded', 'true');
  });

  // 易用性審查第 3 名（2026-11-01）：點空格列出整段空堂裡排得進去、碰到那一節的課，預設通識，可以切「全部」。
  test('clicking an empty timetable cell lists courses that fit that free stretch and shows search', async () => {
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }),
      officialRow({ subNum: '900002001', subNam: '週三下午課', subTime: '三D5', lmtKind: '人文通識' }),
      officialRow({ subNum: '900003001', subNam: '週三早上課', subTime: '三12', lmtKind: '人文通識' }),
      officialRow({ subNum: '900004001', subNam: '週三下午專業課', subTime: '三D' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '統計學');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    await user.clear(screen.getByRole('searchbox', { name: '搜課' }));
    await user.click(screen.getByRole('button', { name: '找週三 D 節的課' }));
    expect(document.querySelector('[data-mobile-view="search"]')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^清除空堂：週三/ })).toBeInTheDocument();
    const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);
    expect(titles()).toEqual(['週三下午課']);
    await user.click(within(screen.getByRole('group', { name: '空堂找課範圍' })).getByRole('button', { name: '全部' }));
    expect(titles()).toEqual(['週三下午課', '週三下午專業課']);
  });

  test('keeps the timetable after a reload', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const first = render(<App catalog={fakeCatalog()} storage={storage} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '合成課程');
    await user.click(await screen.findByRole('button', { name: '加入課表：合成課程概論' }));
    first.unmount();
    render(<App catalog={fakeCatalog()} storage={storage} />);
    await screen.findByText('115-1');
    expect(screen.getByText(/共/)).toHaveTextContent('共 3 學分');
  });
});

test('clearing local data also removes the Gemini key', async () => {
  const user = userEvent.setup();
  const ai = { hasKey: () => true, setKey: vi.fn(), removeKey: vi.fn(), generate: vi.fn() };
  render(<App catalog={fakeCatalog()} storage={memoryStorage()} ai={ai} guide={false} />);
  const rail = screen.getByRole('navigation', { name: '工具' });
  await screen.findByText('115-1');
  await user.click(within(rail).getByRole('button', { name: '匯出與資料' }));
  await user.click(await screen.findByRole('button', { name: '清除本機資料' }));
  await user.click(screen.getByRole('button', { name: '確認清除' }));
  expect(ai.removeKey).toHaveBeenCalled();
});

test('closing docked 小山 on desktop returns to the tool that was open before, and clearing local data removes legacy orb position', async () => {
  const user = userEvent.setup();
  const storage = memoryStorage({ 'campusward:v1:buddy-position': '{"right":300,"bottom":200}' });
  render(<App catalog={fakeCatalog()} storage={storage} />);
  await screen.findByText('115-1');
  const rail = screen.getByRole('navigation', { name: '工具' });
  await user.click(within(rail).getByRole('button', { name: '條件' }));
  expect(screen.getByRole('heading', { level: 2, name: /條件/ })).toBeInTheDocument();
  await user.click(within(rail).getByRole('button', { name: '小山' }));
  expect(screen.getByRole('region', { name: '小山' })).toHaveAttribute('data-docked', 'true');
  expect(screen.queryByRole('heading', { level: 2, name: /條件/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '關閉小山' }));
  expect(screen.getByRole('heading', { level: 2, name: /條件/ })).toBeInTheDocument();
  await user.click(within(rail).getByRole('button', { name: '匯出與資料' }));
  await user.click(await screen.findByRole('button', { name: '清除本機資料' }));
  await user.click(screen.getByRole('button', { name: '確認清除' }));
  expect(storage.values['campusward:v1:buddy-position'] ?? '').toBe('');
});

test('clearing local data resets the AI panel and the graduation gaps', async () => {
  const user = userEvent.setup();
  const { createGeminiClient } = await import('./ai/gemini.ts');
  const ai = createGeminiClient({ fetchImpl: vi.fn(), session: null });
  ai.setKey(`AIza${'x'.repeat(35)}`, false);
  render(<App catalog={fakeCatalog()} storage={memoryStorage()} ai={ai} guide={false} />);
  const exportJson = (await import('../../../packages/engine/test/fixtures/synthetic/student-export.json')).default;
  const rail = screen.getByRole('navigation', { name: '工具' });
  await screen.findByText('115-1');
  await user.click(within(rail).getByRole('button', { name: '畢業缺口' }));
  await user.upload(shown(screen.getAllByLabelText('上傳全人系統匯出檔')), new File([JSON.stringify(exportJson)], 'e.json', { type: 'application/json' }));
  expect(shown(await screen.findAllByText(/學校審查資料日期/))).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '小山' }));
  await user.click(screen.getByRole('button', { name: '設定 AI' }));
  await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
  expect(screen.getByRole('button', { name: '移除金鑰' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '關閉小山' }));
  await user.click(within(rail).getByRole('button', { name: '匯出與資料' }));
  await user.click(screen.getByRole('button', { name: '清除本機資料' }));
  await user.click(screen.getByRole('button', { name: '確認清除' }));
  await user.click(within(rail).getByRole('button', { name: '畢業缺口' }));
  expect(screen.queryByText(/學校審查資料日期/)).not.toBeInTheDocument();
  expect(screen.queryByText(/已通過 \d+ 門/)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '小山' }));
  expect(screen.queryByRole('button', { name: '移除金鑰' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '設定 AI' }));
  expect(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ })).not.toBeChecked();
});

test('keeps the AI orb state after closing and reopening it', async () => {
  const user = userEvent.setup();
  render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
  const rail = screen.getByRole('navigation', { name: '工具' });
  await user.click(screen.getByRole('button', { name: '小山' }));
  await user.click(screen.getByRole('button', { name: '設定 AI' }));
  await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
  await user.click(screen.getByRole('button', { name: '關閉小山' }));
  await user.click(within(rail).getByRole('button', { name: '條件' }));
  await user.click(screen.getByRole('button', { name: '小山' }));
  expect(screen.getByLabelText('Gemini 金鑰')).toBeInTheDocument();
});

test('one import of the student record is shared by conditions and graduation gaps, survives a reload, and stores no names', async () => {
  const user = userEvent.setup();
  const storage = memoryStorage();
  const exportJson = (await import('../../../packages/engine/test/fixtures/synthetic/student-export.json')).default;
  const first = render(<App catalog={fakeCatalog()} storage={storage} guide={false} />);
  await screen.findByText('115-1');
  const rail = screen.getByRole('navigation', { name: '工具' });
  await user.click(within(rail).getByRole('button', { name: '條件' }));
  await user.upload(shown(screen.getAllByLabelText('上傳全人系統匯出檔')), new File([JSON.stringify(exportJson)], 'e.json', { type: 'application/json' }));
  expect(shown(await screen.findAllByText(/學士班四年級/))).toBeInTheDocument();
  first.unmount();
  render(<App catalog={fakeCatalog()} storage={storage} guide={false} />);
  await screen.findByText('115-1');
  await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '畢業缺口' }));
  expect(shown(await screen.findAllByText(/學校審查資料日期 2026-10-26/))).toBeInTheDocument();
  expect(JSON.stringify(storage.values)).not.toMatch(/王合成|SYNTHETIC-0001/);
});

// 第五輪審查（2026-11-01）
test('drops the student record when another tab clears it', async () => {
  const { RECORD_KEY } = await import('@campusward/engine');
  const user = userEvent.setup();
  const storage = memoryStorage();
  const exportJson = (await import('../../../packages/engine/test/fixtures/synthetic/student-export.json')).default;
  render(<App catalog={fakeCatalog()} storage={storage} guide={false} />);
  await screen.findByText('115-1');
  const rail = screen.getByRole('navigation', { name: '工具' });
  await user.click(within(rail).getByRole('button', { name: '畢業缺口' }));
  await user.upload(shown(screen.getAllByLabelText('上傳全人系統匯出檔')), new File([JSON.stringify(exportJson)], 'e.json', { type: 'application/json' }));
  expect(shown(await screen.findAllByText(/學校審查資料日期/))).toBeInTheDocument();
  storage.values[RECORD_KEY] = '';
  window.dispatchEvent(new StorageEvent('storage', { key: RECORD_KEY, newValue: '' }));
  await waitFor(() => expect(screen.queryAllByText(/學校審查資料日期/).filter((element) => !element.closest('[hidden]'))).toEqual([]));
});

test('clearing local data also clears course names typed into the graduation gaps', async () => {
  const user = userEvent.setup();
  render(<App catalog={fakeCatalog()} storage={memoryStorage()} guide={false} />);
  await screen.findByText('115-1');
  const rail = screen.getByRole('navigation', { name: '工具' });
  await user.click(within(rail).getByRole('button', { name: '畢業缺口' }));
  await user.type(shown(screen.getAllByLabelText('要補的課名')), '秘密補修課');
  await user.click(shown(screen.getAllByRole('button', { name: '找本學期開課' })));
  expect(screen.getByText('秘密補修課')).toBeInTheDocument();
  await user.click(within(rail).getByRole('button', { name: '匯出與資料' }));
  await user.click(screen.getByRole('button', { name: '清除本機資料' }));
  await user.click(screen.getByRole('button', { name: '確認清除' }));
  expect(screen.queryByText('秘密補修課')).not.toBeInTheDocument();
});

// 稽核第二批（2026-11-01）：候選清單、學分上下限提示、單門移出不自動備份。
describe('planner fixes', () => {
  const rows = [
    officialRow({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E' }),
    officialRow({ subNum: '000603001', subNam: '民法概要', subTime: '三78' }),
    officialRow({ subNum: '900003001', subNam: '週五課', subTime: '五34' }),
  ];
  const search = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const box = screen.getByRole('searchbox', { name: '搜課' });
    await user.clear(box);
    await user.type(box, text);
  };

  test('the candidate list shows hearted courses, adds one to the timetable and removes another', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await search(user, '臺灣政治');
    await user.click(await screen.findByRole('button', { name: '加入課表：臺灣政治' }));
    await search(user, '民法概要');
    await user.click(screen.getByRole('button', { name: '加入候選：民法概要' }));
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '候選' }));
    const list = screen.getByRole('region', { name: '候選清單' });
    const row = within(list).getAllByRole('article').find((article) => article.textContent?.includes('民法概要'))!;
    expect(row).toHaveTextContent('與「臺灣政治」衝堂');
    await user.click(within(row).getByRole('button', { name: '加入課表：民法概要' }));
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent('已加入「民法概要」，與「臺灣政治」衝堂');
    expect(row).toHaveTextContent('已在課表');
    await user.click(within(list).getByRole('button', { name: /^(移除候選|從候選與目前課表移除)：臺灣政治$/ }));
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent('已移出候選「臺灣政治」');
    expect(within(list).getAllByRole('article')).toHaveLength(1);
  });

  test('the phone menu opens the candidate list', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    const nav = screen.getByRole('navigation', { name: '主要分頁' });
    await user.click(within(nav).getByRole('button', { name: '更多' }));
    await user.click(within(screen.getByRole('list', { name: '更多工具' })).getByRole('button', { name: '候選' }));
    expect(document.querySelector('[data-mobile-view="candidates"]')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /候選/ })).toBeInTheDocument();
  });

  // 易用性審查第 1 名：年級改在課表上方的系級列（一排年級按鈕），條件頁不再有年級選單。
  // 2026-11-18：不再另外放「設定年級後可檢查學分上下限」的提示（系級列就在正上方）。
  test('without a year the credits show no range and no extra hint; with a year they show the range', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent(/^共 0 學分$/);
    expect(screen.queryByText(/設定年級後可檢查/)).toBeNull();
    await openClassSettings(user);
    await user.click(within(screen.getByRole('radiogroup', { name: '年級' })).getByRole('radio', { name: '大二' }));
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 0 學分（12–25）');
  });

  test('removing courses one at a time never adds an automatic backup', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    render(<App catalog={fakeCatalog({}, rows)} storage={storage} guide={false} />);
    await screen.findByText('115-1');
    for (const title of ['臺灣政治', '週五課']) {
      await search(user, title);
      await user.click(await screen.findByRole('button', { name: `加入課表：${title}` }));
    }
    for (let round = 0; round < 3; round += 1) {
      for (const title of ['臺灣政治', '週五課']) {
        await search(user, title);
        await user.click(screen.getByRole('button', { name: `移出課表：${title}` }));
        await user.click(screen.getByRole('button', { name: `加入課表：${title}` }));
      }
    }
    expect(screen.queryByRole('dialog', { name: '自動備案已滿' })).toBeNull();
    expect(within(screen.getByRole('group', { name: '方案' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['主方案', '備案']);
  });
});

describe('timetable course panel and the conflict nudge', () => {
  const rows = [
    officialRow({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E', teaNam: '李合成' }),
    officialRow({ subNum: '000603001', subNam: '民法概要', subTime: '三78', teaNam: '詹合成', subClassroom: '法學院101' }),
    officialRow({ subNum: '000603011', subNam: '民法概要', subTime: '一D56', teaNam: '吳合成', subClassroom: '法學院202' }),
    officialRow({ subNum: '000603021', subNam: '民法概要', subTime: '三E', teaNam: '周合成' }),
  ];
  const search = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const box = screen.getByRole('searchbox', { name: '搜課' });
    await user.clear(box);
    await user.type(box, text);
  };
  const addClash = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByText('115-1');
    await search(user, '臺灣政治');
    await user.click(await screen.findByRole('button', { name: '加入課表：臺灣政治' }));
    await search(user, '000603001');
    await user.click(await screen.findByRole('button', { name: '加入課表：民法概要' }));
  };
  const nudgeText = '有 1 個衝堂，要我幫忙看看嗎？';
  // 加入衝堂課時提示條已附換班按鈕，小山的衝堂提醒等提示條（15 秒）消失才出現：用假時鐘把提示條的時間走完。
  const fakeClock = () => vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
  const waitOutToast = async () => { await act(async () => { vi.advanceTimersByTime(15_000); }); };
  afterEach(() => { vi.useRealTimers(); });

  test('while the add toast offers the swap, 小山 does not repeat the same clash; the nudge comes once the toast is gone', async () => {
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    expect(within(screen.getByRole('status', { name: '最近的修改' })).getByRole('button', { name: '把「民法概要」換到週一 D56 那班' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: nudgeText })).toBeNull();
    await waitOutToast();
    expect(screen.getByRole('button', { name: nudgeText })).toBeInTheDocument();
  });

  // 易用性審查 #7：桌機點課後面板放在右欄（課表旁邊），課表不會被捲走；換班時看得到課表上的課換了位置。
  test('on a computer the course panel opens in the right column beside the timetable, and 小山 steps aside for it', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    const timetable = screen.getByRole('region', { name: /模擬課表/ });
    const tools = screen.getByRole('region', { name: /課程搜尋/ });
    await user.click(screen.getByRole('button', { name: '小山' }));
    expect(screen.getByRole('region', { name: '小山' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('grid', { name: '每週課表' })).getByRole('button', { name: /民法概要.*衝堂/ }));
    const panel = screen.getByRole('group', { name: '民法概要 的操作' });
    expect(tools).toContainElement(panel);
    expect(timetable).not.toContainElement(panel);
    expect(screen.queryByRole('region', { name: '小山' })).toBeNull();
    // 換班後面板留在右欄、換成新那一班；課表上看得到它換到週一。
    await user.click(within(panel).getByRole('button', { name: /^換這班：吳合成/ }));
    expect(tools).toContainElement(screen.getByRole('group', { name: '民法概要 的操作' }));
    expect(within(screen.getByRole('grid', { name: '每週課表' })).getByRole('button', { name: /民法概要/ })).toHaveAccessibleName(expect.stringContaining('週一'));
  });

  test('a course card shows its details and swaps to another section in one undoable change, without an automatic backup', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    const grid = screen.getByRole('grid', { name: '每週課表' });
    await user.click(within(grid).getByRole('button', { name: /民法概要.*衝堂/ }));
    const panel = screen.getByRole('group', { name: '民法概要 的操作' });
    expect(panel).toHaveTextContent('詹合成');
    expect(panel).toHaveTextContent('法學院101');
    const swap = within(panel).getByRole('region', { name: '換一班' });
    expect(swap).toHaveTextContent('吳合成');
    expect(swap).not.toHaveTextContent('周合成');
    await user.click(within(swap).getByRole('button', { name: /換這班：吳合成/ }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已把「民法概要」換成吳合成 週一 D56 那一班');
    expect(screen.queryByRole('list', { name: '提醒' })?.textContent ?? '').not.toContain('每週時段重疊');
    expect(within(grid).queryByRole('button', { name: /衝堂/ })).toBeNull();
    expect(within(screen.getByRole('group', { name: '方案' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['主方案', '備案']);
    await user.click(within(toast).getByRole('button', { name: '復原' }));
    expect(within(grid).getByRole('button', { name: /民法概要.*衝堂/ })).toBeInTheDocument();
  });

  test('without a Gemini key, the nudge opens the clashing course with its other sections instead of the AI setup', async () => {
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const ai = { hasKey: () => false, setKey: vi.fn(), removeKey: vi.fn(), generate: vi.fn() };
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} ai={ai} guide={false} />);
    await addClash(user);
    await waitOutToast();
    await user.click(screen.getByRole('button', { name: nudgeText }));
    expect(screen.getByRole('button', { name: '小山' })).toHaveAttribute('aria-expanded', 'false');
    const panel = screen.getByRole('group', { name: '民法概要 的操作' });
    expect(within(panel).getByRole('region', { name: '換一班' })).toHaveTextContent('吳合成');
    expect(ai.generate).not.toHaveBeenCalled();
  });

  // 易用性審查第 4 名（2026-11-01）：加入會衝堂的課時，提示條直接附換班；規則提醒的衝堂列也有同一顆按鈕。
  test('the add toast offers the one clash-free section, and one click swaps to it', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已加入「民法概要」，與「臺灣政治」衝堂');
    await user.click(within(toast).getByRole('button', { name: '把「民法概要」換到週一 D56 那班' }));
    expect(toast).toHaveTextContent('已把「民法概要」換成吳合成 週一 D56 那一班');
    expect(within(screen.getByRole('grid', { name: '每週課表' })).queryByRole('button', { name: /衝堂/ })).toBeNull();
  });

  test('the add toast with multiple clash-free sections keeps its visible label inside aria-label', async () => {
    const user = userEvent.setup();
    const extraRows = [
      ...rows,
      officialRow({ subNum: '000603031', subNam: '民法概要', subTime: '二D56', teaNam: '鄭合成' }),
    ];
    render(<App catalog={fakeCatalog({}, extraRows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    const toast = screen.getByRole('status', { name: '最近的修改' });
    const swap = within(toast).getByRole('button', { name: /換一班（2）/ });
    expect(swap).toHaveTextContent('換一班（2）');
    expect(swap.getAttribute('aria-label')).toContain('換一班（2）');
  });

  test('the clash row in the reminders has the same swap button', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    const reminders = screen.getByRole('list', { name: '提醒' });
    await user.click(within(reminders).getByRole('button', { name: '把「民法概要」換到週一 D56 那班' }));
    expect(screen.queryByRole('list', { name: '提醒' })?.textContent ?? '').not.toContain('每週時段重疊');
  });

  test('even with a Gemini key, the nudge solves the clash locally and never calls the AI', async () => {
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const ai = { hasKey: () => true, setKey: vi.fn(), removeKey: vi.fn(), generate: vi.fn() };
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} ai={ai} guide={false} />);
    await addClash(user);
    await waitOutToast();
    await user.click(screen.getByRole('button', { name: nudgeText }));
    expect(screen.getByRole('button', { name: '小山' })).toHaveAttribute('aria-expanded', 'false');
    expect(within(screen.getByRole('group', { name: '民法概要 的操作' })).getByRole('region', { name: '換一班' })).toHaveTextContent('吳合成');
    expect(ai.generate).not.toHaveBeenCalled();
  });

  test('the nudge steps aside while a course panel or the phone menu is open', async () => {
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    await waitOutToast();
    expect(screen.getByRole('button', { name: nudgeText })).toBeInTheDocument();
    await user.click(within(screen.getByRole('grid', { name: '每週課表' })).getByRole('button', { name: /臺灣政治/ }));
    expect(screen.queryByRole('button', { name: nudgeText })).toBeNull();
    await user.click(screen.getByRole('button', { name: '關閉操作' }));
    // 被蓋過一次就收成小紅點，不再彈回來擋畫面（手機每次換頁都會開「更多」）；報讀器仍念得到。
    expect(screen.queryByRole('button', { name: nudgeText })).toBeNull();
    expect(screen.getByRole('button', { name: '小山' })).toHaveAccessibleDescription(nudgeText);
    await user.click(within(screen.getByRole('navigation', { name: '主要分頁' })).getByRole('button', { name: '更多' }));
    expect(screen.queryByRole('button', { name: nudgeText })).toBeNull();
  });

  // 2026-12-13 UX 審查 #15a：泡泡排進右欄底部的版面，不再浮在右欄標題與搜課框上。
  test('on a desktop the nudge sits at the bottom of the right column instead of floating over its heading', async () => {
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await addClash(user);
    await waitOutToast();
    const bubble = screen.getByRole('button', { name: nudgeText });
    expect(bubble.closest('nav')).toBeNull();
    const column = bubble.closest('section[aria-labelledby="tool-title"]');
    expect(column).not.toBeNull();
    // 排在右欄內容後面（版面裡），不是疊在標題上。
    expect(column!.querySelector('#tool-title')!.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bubble.closest('[role="status"]')!.className).not.toMatch(/\b(absolute|fixed)\b/);
  });

  test('a dismissed nudge stays dismissed after a reload until the clashes change, and clearing local data forgets it', async () => {
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const storage = memoryStorage();
    const first = render(<App catalog={fakeCatalog({}, rows)} storage={storage} guide={false} />);
    await addClash(user);
    await waitOutToast();
    await user.click(screen.getByRole('button', { name: '不用了，關掉提醒' }));
    first.unmount();
    const second = render(<App catalog={fakeCatalog({}, rows)} storage={storage} guide={false} />);
    await screen.findByText('115-1');
    await screen.findByRole('grid', { name: '每週課表' });
    expect(screen.queryByRole('button', { name: nudgeText })).toBeNull();
    // 衝堂組合變了（多一門和臺灣政治衝堂的課）就再提醒。
    await search(user, '000603021');
    await user.click(await screen.findByRole('button', { name: '加入課表：民法概要' }));
    await waitOutToast();
    expect(await screen.findByRole('button', { name: /個衝堂，要我幫忙看看嗎？/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '不用了，關掉提醒' }));
    expect(storage.getItem('campusward:v1:nudge-dismissed')).toBeTruthy();
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '匯出與資料' }));
    await user.click(await screen.findByRole('button', { name: '清除本機資料' }));
    await user.click(screen.getByRole('button', { name: '確認清除' }));
    expect(storage.getItem('campusward:v1:nudge-dismissed') ?? '').toBe('');
    second.unmount();
  });
});

// 易用性審查第 1、2 名（2026-11-01，使用者核可）：系級一次設定，本班必修一鍵排入；偏好設一次，搜課自動套用。
describe('class and preferences set once', () => {
  const rows = [
    officialRow({ subNum: '703007001', subNam: '離散數學', subGde: '資訊二', subTime: '二234' }),
    officialRow({ subNum: '703008001', subNam: '資料結構', subGde: '資訊二', subTime: '四234' }),
    officialRow({ subNum: '703017001', subNam: '機率論', subGde: '資訊二', subTime: '三D56' }),
    officialRow({ subNum: '703017011', subNam: '機率論', subGde: '資訊二', subTime: '五D56' }),
    officialRow({ subNum: '703813001', subNam: '人工智慧導論', subGde: '資訊二', subKind: '選修', subTime: '一D56' }),
    officialRow({ subNum: '900501001', subNam: '週五通識', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '人文通識' }),
    officialRow({ subNum: '900502001', subNam: '週二通識', subGde: '教務處通識教育中心', subKind: '', subTime: '二D5', lmtKind: '人文通識' }),
  ];

  test('choosing 資訊二 lists its required courses, avoids the free day, and adds them in one undoable change', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '條件' }));
    await user.click(screen.getByRole('button', { name: '週三空下來' }));
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    const region = screen.getByRole('region', { name: '資訊二 本學期必修' });
    expect(region).toHaveTextContent('本學期必修 3 門');
    expect(region).toHaveTextContent('週五 D56');
    await user.click(within(region).getByRole('button', { name: '全部排入' }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已排入資訊二必修 3 門');
    // 只是加課（沒有拿掉任何課）：靠「復原」就好，不另存一份空的自動備案。
    expect(within(screen.getByRole('group', { name: '方案' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['主方案', '備案']);
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 9 學分（12–25）');
    // 易用性審查 #5：桌機排進去後系級面板自己收起來，不蓋住剛排進去的課（提示條的「復原」還在）；再打開看得到都在課表上。
    expect(screen.getByRole('button', { name: /^系級設定/ })).toHaveAttribute('aria-expanded', 'false');
    await openClassSettings(user);
    expect(screen.getByRole('region', { name: '資訊二 本學期必修' })).toHaveTextContent('3 門都在課表上');
    await user.click(within(toast).getByRole('button', { name: '復原' }));
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 0 學分');
  });

  test('free days and 不要早八 set once in 條件 apply to every search, with a way to see everything', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '條件' }));
    await user.click(screen.getByRole('button', { name: '週五空下來' }));
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '課程搜尋' }));
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '通識');
    const titles = () => screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent);
    expect(titles()).toEqual(['週二通識']);
    expect(screen.getByText(/依偏好隱藏 1 門/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '顯示全部' }));
    expect(titles()).toEqual(['週五通識', '週二通識']);
  });
});

// 易用性審查第 5–7 名（2026-11-01，使用者核可）：幫我排滿、畢業缺口直接排、複製課號看得到是哪個方案。
describe('automation: fill the timetable, fill the gaps, copy the right plan', () => {
  const rows = [
    officialRow({ subNum: '703007001', subNam: '離散數學', subGde: '資訊二', subTime: '二234', tranTpe: '必修灌檔' }),
    officialRow({ subNum: '703008001', subNam: '資料結構', subGde: '資訊二', subTime: '四234', tranTpe: '必修灌檔' }),
    officialRow({ subNum: '703017001', subNam: '機率論', subGde: '資訊二', subTime: '三D56' }),
    officialRow({ subNum: '703813001', subNam: '人工智慧導論', subGde: '資訊二', subKind: '選修', subTime: '一D56' }),
    officialRow({ subNum: '900501001', subNam: '週五通識', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '人文通識' }),
    officialRow({ subNum: '900502001', subNam: '週二通識', subGde: '教務處通識教育中心', subKind: '', subTime: '二D5', lmtKind: '人文通識' }),
    officialRow({ subNum: '002008001', subNam: '體育－羽球初級', subGde: '體育', subPoint: '1.0', subTime: '三78' }),
    // 合成匯出檔的系級（合成四乙）要在本學期的系級選單裡，匯入時才會帶入。
    officialRow({ subNum: '999401001', subNam: '合成專題', subGde: '合成四乙', subKind: '選修', subTime: '四EF' }),
  ];
  const planNames = () => within(screen.getByRole('group', { name: '方案' })).getAllByRole('button').map((button) => button.textContent);

  // 易用性審查 #15c：桌機的幫我排滿放在右欄，課表 1–8 節留在左邊看得到；小山開著時先讓位。
  test('on a computer 幫我排滿 opens in the right column, beside the timetable', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const timetable = screen.getByRole('region', { name: /模擬課表/ });
    const tools = screen.getByRole('region', { name: /課程搜尋/ });
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.click(screen.getByRole('button', { name: '幫我排滿' }));
    const fill = screen.getByRole('region', { name: '幫我排滿' });
    expect(tools).toContainElement(fill);
    expect(timetable).not.toContainElement(fill);
    expect(screen.queryByRole('region', { name: '小山' })).toBeNull();
    expect(within(timetable).getByRole('button', { name: '幫我排滿' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('幫我排滿: one click, one target, one plan; the other plans become backups, all in one undoable change', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    await user.click(screen.getByRole('button', { name: '幫我排滿' }));
    await user.click(screen.getByRole('radio', { name: '15' }));
    const plans = [...screen.getByRole('list', { name: '排好的方案' }).children] as HTMLElement[];
    expect(plans).toHaveLength(2);
    await user.click(within(plans[0]!).getByRole('button', { name: /^用這份：方案 A/ }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已排到 15 學分（加 5 門），另存 1 份備案');
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 15 學分（12–25）');
    // 原本是空的課表：不另存空的自動備案，另一份方案存成備案。
    expect(planNames()).toEqual(['主方案', '排滿・換一批通識', '備案']);
    await user.click(within(toast).getByRole('button', { name: '復原' }));
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 0 學分');
    expect(planNames()).toEqual(['主方案', '備案']);
  });

  test('a swapped course in a plan stays swapped when the rest of the page re-renders', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    await user.click(screen.getByRole('button', { name: '幫我排滿' }));
    await user.click(screen.getByRole('radio', { name: '15' }));
    await user.click(screen.getByRole('button', { name: '換一門：週二通識' }));
    expect(screen.getByRole('list', { name: '方案 A・照優先順序的課' })).toHaveTextContent('週五通識');
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '候選' }));
    expect(screen.getByRole('list', { name: '方案 A・照優先順序的課' })).toHaveTextContent('週五通識');
  });

  test('importing a student record sets the identity right away with undo; each gap can go straight into the timetable', async () => {
    const user = userEvent.setup();
    const exportJson = (await import('../../../packages/engine/test/fixtures/synthetic/student-export.json')).default;
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '畢業缺口' }));
    await user.upload(shown(screen.getAllByLabelText('上傳全人系統匯出檔')), new File([JSON.stringify(exportJson)], 'e.json', { type: 'application/json' }));
    const toast = await screen.findByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已依全人系統資料設定身分：合成四乙・學士班四年級・沒有加修');
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 0 學分（10–25）');
    expect(screen.queryByRole('button', { name: '套用到我的條件' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^排一門進去（.*）：體育缺口$/ }));
    expect(screen.getByRole('status', { name: '最近的修改' })).toHaveTextContent('已補缺口：排入「體育－羽球初級」');
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 1 學分');
    const physical = shown(screen.getAllByText(/體育欠 1 門/)).closest('li')!;
    expect(physical).toHaveTextContent('已排入「體育－羽球初級」');
  });

  const importWithClass = async (user: ReturnType<typeof userEvent.setup>, className: string) => {
    const exportJson = structuredClone((await import('../../../packages/engine/test/fixtures/synthetic/student-export.json')).default);
    exportJson[0]!['課業學習']!.aboutMe.departmentProgramGrade = className;
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '畢業缺口' }));
    await user.upload(shown(screen.getAllByLabelText('上傳全人系統匯出檔')), new File([JSON.stringify(exportJson)], 'e.json', { type: 'application/json' }));
    return screen.findByRole('status', { name: '最近的修改' });
  };

  test('importing a graduate record clears the undergraduate class typed before', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    expect(screen.getByRole('region', { name: '資訊二 本學期必修' })).toBeInTheDocument();
    const toast = await importWithClass(user, '資科碩一');
    expect(toast).toHaveTextContent('已依全人系統資料設定身分：碩博士班一年級・沒有加修');
    expect(toast).not.toHaveTextContent('資訊二');
    expect(screen.queryByRole('region', { name: '資訊二 本學期必修' })).toBeNull();
  });

  test('a class from the record that is not in this term\'s class list is not stored', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    const toast = await importWithClass(user, '經濟二');
    expect(toast).toHaveTextContent('已依全人系統資料設定身分：學士班二年級・沒有加修');
    expect(toast).not.toHaveTextContent('經濟二');
    expect(screen.queryByRole('region', { name: /本學期必修$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '用這個系級' })).toBeNull();
  });

  test('a record class with a section the catalog does not split falls back to the class without it', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const toast = await importWithClass(user, '資訊二乙');
    expect(toast).toHaveTextContent('已依全人系統資料設定身分：資訊二・學士班二年級・沒有加修');
    await openClassSettings(user);
    expect(screen.getByRole('region', { name: '資訊二 本學期必修' })).toBeInTheDocument();
  });

  test('the identity from an import can be undone from the toast', async () => {
    const user = userEvent.setup();
    const exportJson = (await import('../../../packages/engine/test/fixtures/synthetic/student-export.json')).default;
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '畢業缺口' }));
    await user.upload(shown(screen.getAllByLabelText('上傳全人系統匯出檔')), new File([JSON.stringify(exportJson)], 'e.json', { type: 'application/json' }));
    await user.click(within(await screen.findByRole('status', { name: '最近的修改' })).getByRole('button', { name: '復原' }));
    // 復原後年級也回到沒設定：學分旁不再有範圍。
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent(/^共 0 學分$/);
    // 復原以後，系級列仍然可以一鍵用匯出檔的系級。
    await openClassSettings(user);
    expect(screen.getByRole('button', { name: '用這個系級' })).toBeInTheDocument();
  });

  // UX 審查 #2（2026-12-13）：原本預設主方案；另存備案後畫面切到備案、之後的修改都在備案裡，所以改成預設正在看的方案。
  test('the copy preview defaults to the plan being viewed (the new backup), says it is not the main plan, and leaves the class 灌檔 courses unticked', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    await user.click(within(screen.getByRole('region', { name: '資訊二 本學期必修' })).getByRole('button', { name: '全部排入' }));
    // UX 審查 #12：同一種灌檔提醒合成一則，列出課名。
    const autoHints = within(screen.getByRole('list', { name: '提醒' })).getAllByText(/系上會直接幫你選上/);
    expect(autoHints).toHaveLength(1);
    expect(autoHints[0]).toHaveTextContent('2 門課系上會直接幫你選上（灌檔）：離散數學、資料結構');
    await user.click(screen.getByRole('button', { name: '另存為新備案' }));
    expect(within(screen.getByRole('group', { name: '方案' })).getByRole('button', { name: '備案 1' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '匯出與資料' }));
    expect(screen.getByText(/目前課程資料/)).toHaveTextContent('115-1 學期（更新日期 2026-10-28）');
    await user.click(screen.getByRole('button', { name: '複製課號清單' }));
    const dialog = screen.getByRole('region', { name: '115-1 複製課號清單：備案 1' });
    expect(within(dialog).getByRole('radio', { name: '備案 1・3 門' })).toBeChecked();
    expect(dialog).toHaveTextContent('你正在看「備案 1」，不是主方案。');
    expect(within(dialog).getByRole('checkbox', { name: /^703007001/ })).not.toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /^703008001/ })).not.toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /^703017001/ })).toBeChecked();
    expect(within(dialog).getByRole('button', { name: /複製 1 個課號|仍要複製/ })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('另 2 門不用登記');
    await user.click(within(dialog).getByRole('radio', { name: '主方案・3 門' }));
    expect(screen.getByRole('region', { name: '115-1 複製課號清單：主方案' })).not.toHaveTextContent('不是主方案');
  });
});

// 易用性審查第 8–11 名（2026-11-01，使用者核可）：手機週條與行程空檔找課、篩選收成小標籤、標記選課結果、自動比較方案。
describe('phone week strip, agenda free stretches, marking results, plan differences', () => {
  const rows = [
    officialRow({ subNum: '042112001', subNam: '臺灣政治', subTime: '三78E', teaNam: '李合成' }),
    officialRow({ subNum: '000603001', subNam: '民法概要', subTime: '三78', teaNam: '詹合成' }),
    officialRow({ subNum: '000603011', subNam: '民法概要', subTime: '一D56', teaNam: '吳合成' }),
    officialRow({ subNum: '000603021', subNam: '民法概要', subTime: '三E', teaNam: '周合成' }),
    officialRow({ subNum: '900601001', subNam: '週一通識', subGde: '教務處通識教育中心', subKind: '', subTime: '一34', lmtKind: '人文通識' }),
  ];
  const search = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    const box = screen.getByRole('searchbox', { name: '搜課' });
    await user.clear(box);
    await user.type(box, text);
  };
  const add = async (user: ReturnType<typeof userEvent.setup>, text: string, title: string) => {
    await search(user, text);
    await user.click(await screen.findByRole('button', { name: `加入課表：${title}` }));
  };

  test('the week strip on the search tab lights up what was just added and shows the clash', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const strip = () => screen.getByRole('button', { name: /^課表週覽/ });
    expect(strip()).toHaveAccessibleName(expect.stringContaining('還沒有排課'));
    await add(user, '臺灣政治', '臺灣政治');
    expect(strip()).toHaveAccessibleName(expect.stringContaining('1 門'));
    expect(document.querySelector('[data-cell="3-7"]')).toHaveAttribute('data-state', 'new');
    await add(user, '000603001', '民法概要');
    expect(strip()).toHaveAccessibleName(expect.stringContaining('1 個衝堂'));
    expect(document.querySelector('[data-cell="3-7"]')).toHaveAttribute('data-state', 'clash');
    await user.click(strip());
    expect(document.querySelector('[data-mobile-view="timetable"]')).toBeInTheDocument();
  });

  test('a free stretch in the agenda finds courses for the whole stretch on the search tab', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await add(user, '臺灣政治', '臺灣政治');
    const agenda = screen.getByRole('list', { name: '每日行程' });
    await user.click(within(agenda).getByRole('button', { name: '找課：週一 整天' }));
    expect(document.querySelector('[data-mobile-view="search"]')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '清除空堂：週一 1–8 節排得進去的課' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '週一通識' })).toBeInTheDocument();
  });

  test('marking the results: one screen, the lost course leaves the timetable, and a section replaces it in one click', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await add(user, '臺灣政治', '臺灣政治');
    await add(user, '000603001', '民法概要');
    await user.click(screen.getByRole('button', { name: '標記選課結果' }));
    await user.click(within(screen.getByRole('group', { name: '選上的課' })).getByRole('checkbox', { name: /民法概要/ }));
    await user.click(screen.getByRole('button', { name: '確定：選上 1 門、沒選上 1 門' }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已標記選上 1 門，沒選上的 1 門移出課表（留在候選）');
    const grid = screen.getByRole('grid', { name: '每週課表' });
    expect(within(grid).getByRole('button', { name: /臺灣政治/ })).toHaveTextContent('已選上');
    expect(within(grid).getByRole('button', { name: /臺灣政治/ })).toHaveAccessibleName(expect.stringContaining('已鎖定'));
    expect(within(grid).queryByRole('button', { name: /民法概要/ })).toBeNull();
    const lost = screen.getByRole('region', { name: '沒選上「民法概要」的替補' });
    // 周合成那班（三E）和選上的臺灣政治衝堂，不列。
    expect(within(lost).queryByRole('button', { name: /周合成/ })).toBeNull();
    await user.click(within(lost).getByRole('button', { name: /^換這班：吳合成 週一 D56/ }));
    expect(toast).toHaveTextContent('已改選「民法概要」吳合成 週一 D56 那一班');
    expect(within(grid).getByRole('button', { name: /民法概要/ })).toHaveAccessibleName(expect.stringContaining('D56'));
    expect(screen.getByRole('region', { name: '沒選上「民法概要」的替補' })).toHaveTextContent('已補上「民法概要」');
  });

  test('with a backup the differences from the main plan show up without any click', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await add(user, '臺灣政治', '臺灣政治');
    await user.click(screen.getByRole('button', { name: '另存為新備案' }));
    await add(user, '週一通識', '週一通識');
    const diff = screen.getByRole('region', { name: '方案比較' });
    expect(diff).toHaveTextContent('和「主方案」相比');
    expect(diff).toHaveTextContent('多了週一通識');
    expect(diff).toHaveTextContent('學分 3 → 6（+3）');
  });
});

// 第 11 輪審查：修改沒有套用時要講、面板不能假裝成功；找替補不列沒選上的那門課。
describe('changes that are not applied are never silent', () => {
  const rows = [
    officialRow({ subNum: '703007001', subNam: '離散數學', subGde: '資訊二', subTime: '二234', tranTpe: '必修灌檔' }),
    officialRow({ subNum: '703008001', subNam: '資料結構', subGde: '資訊二', subTime: '四234', tranTpe: '必修灌檔' }),
    officialRow({ subNum: '703017001', subNam: '機率論', subGde: '資訊二', subTime: '三D56' }),
    officialRow({ subNum: '703813001', subNam: '人工智慧導論', subGde: '資訊二', subKind: '選修', subTime: '一D56' }),
    officialRow({ subNum: '900501001', subNam: '週五通識', subGde: '教務處通識教育中心', subKind: '', subTime: '五34', lmtKind: '人文通識' }),
    officialRow({ subNum: '900502001', subNam: '週二通識', subGde: '教務處通識教育中心', subKind: '', subTime: '二D5', lmtKind: '人文通識' }),
    officialRow({ subNum: '002008001', subNam: '體育－羽球初級', subGde: '體育', subPoint: '1.0', subTime: '三78' }),
  ];
  const planNames = () => within(screen.getByRole('group', { name: '方案' })).getAllByRole('button').map((button) => button.textContent);
  /** 直接寫好存檔：自己的方案與自動備案（模擬用了一陣子的學生）。 */
  async function seeded(plans: { name: string; auto: boolean; keys: string[] }[]) {
    const { createPlannerState, saveStoredData } = await import('@campusward/engine');
    const storage = memoryStorage();
    const planner = createPlannerState();
    planner.plans = plans.map((plan, index) => ({ id: `plan-${index + 1}`, name: plan.name, auto: plan.auto, items: plan.keys.map((key) => ({ key, attendance: 'sync' as const, status: 'planned' as const, locked: false })) }));
    planner.candidates = [...new Set(plans.flatMap((plan) => plan.keys))];
    saveStoredData(storage, { profile: {}, customConditions: [], terms: { '1151': { planner, manualCourses: [], deletedKeys: [] } } });
    return storage;
  }
  const ownPlans = (count: number) => Array.from({ length: count }, (_, index) => ({ name: index ? `備案 ${index}` : '主方案', auto: false, keys: [] as string[] }));

  test('幫我排滿 with 25 own plans applies the chosen plan and says the other plans did not fit', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={await seeded(ownPlans(25))} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    await user.click(screen.getByRole('button', { name: '幫我排滿' }));
    await user.click(screen.getByRole('radio', { name: '15' }));
    await user.click(within(screen.getByRole('list', { name: '排好的方案' })).getAllByRole('button', { name: /^用這份：方案 A/ })[0]!);
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(toast).toHaveTextContent('已排到 15 學分（加 5 門）');
    expect(toast).toHaveTextContent('自己的方案已滿 25 個，另 1 份沒有另存');
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 15 學分');
    expect(planNames().filter((name) => name?.startsWith('排滿'))).toEqual([]);
  });

  test('a rejected change (another backup over the 25-plan limit) says why', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={await seeded(ownPlans(25))} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '另存為新備案' }));
    expect(screen.getByRole('alert')).toHaveTextContent('沒有套用：自己另存的方案最多 25 個。');
  });

  test('標記選課結果 waits for the backup dialog: cancel keeps the marking screen, confirm moves on', async () => {
    const user = userEvent.setup();
    const keys = ['1151:703007001', '1151:703008001', '1151:703017001'];
    const backups = Array.from({ length: 5 }, (_, index) => ({ name: `自動備案 ${index + 1}（改動前）`, auto: true, keys: [] as string[] }));
    render(<App catalog={fakeCatalog({}, rows)} storage={await seeded([{ name: '主方案', auto: false, keys }, ...backups])} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '標記選課結果' }));
    for (const box of within(screen.getByRole('group', { name: '選上的課' })).getAllByRole('checkbox')) await user.click(box);
    await user.click(screen.getByRole('button', { name: '確定：選上 0 門、沒選上 3 門' }));
    expect(screen.getByText('自動備案已滿')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '取消', hidden: true }));
    const marker = () => screen.getByRole('heading', { name: '標記選課結果' }).closest('section')!;
    expect(within(marker()).getByRole('group', { name: '選上的課' })).toBeInTheDocument();
    expect(marker()).not.toHaveTextContent('已鎖定');
    expect(marker()).toHaveTextContent('沒有套用');
    await user.click(screen.getByRole('button', { name: '確定：選上 0 門、沒選上 3 門' }));
    await user.click(screen.getByRole('button', { name: /^刪掉最舊的 1 份並繼續/, hidden: true }));
    expect(marker()).toHaveTextContent('選上的已鎖定');
    expect(within(marker()).getByRole('region', { name: '沒選上「離散數學」的替補' })).toBeInTheDocument();
  });

  test('找這段時間的課 for a lost course does not list that course again, and there is one button per meeting', async () => {
    const user = userEvent.setup();
    const twice = [
      ...rows,
      officialRow({ subNum: '900601001', subNam: '兩段通識', subGde: '教務處通識教育中心', subKind: '', subTime: '一34四78', lmtKind: '人文通識' }),
      officialRow({ subNum: '900601011', subNam: '兩段通識', subGde: '教務處通識教育中心', subKind: '', subTime: '一3', lmtKind: '人文通識', teaNam: '李範例' }),
      officialRow({ subNum: '900602001', subNam: '週一第三節通識', subGde: '教務處通識教育中心', subKind: '', subTime: '一3', lmtKind: '人文通識' }),
    ];
    render(<App catalog={fakeCatalog({}, twice)} storage={await seeded([{ name: '主方案', auto: false, keys: ['1151:900601001', '1151:703007001'] }])} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '標記選課結果' }));
    await user.click(within(screen.getByRole('group', { name: '選上的課' })).getByRole('checkbox', { name: /兩段通識/ }));
    await user.click(screen.getByRole('button', { name: '確定：選上 1 門、沒選上 1 門' }));
    const lost = screen.getByRole('region', { name: '沒選上「兩段通識」的替補' });
    expect(within(lost).getAllByRole('button', { name: /^找這段時間的課/ }).map((button) => button.textContent)).toEqual(['找這段時間的課（週一 34）', '找這段時間的課（週四 78）']);
    await user.click(within(lost).getByRole('button', { name: '找這段時間的課（週一 34）' }));
    const results = screen.getByRole('list', { name: '搜尋結果' });
    expect(within(results).getByRole('heading', { name: '週一第三節通識' })).toBeInTheDocument();
    expect(within(results).queryByRole('heading', { name: '兩段通識' })).toBeNull();
  });
});

// 2026-11-18 使用者核可：AI 的修改到下一次改課表前都能復原。實際操作是讀回覆 → 看課表 → 想復原，早就超過 15 秒。
describe('undo after an AI change', () => {
  const aiReply = (actions: unknown[]) => JSON.stringify({ actions });
  const fakeAi = (replies: string[]) => ({ hasKey: () => true, setKey: () => {}, removeKey: () => {}, generate: vi.fn(async () => replies.shift() ?? aiReply([{ type: 'answer', text: '沒有了。' }])) });
  const rows = [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }), officialRow({ subNum: '900002001', subNam: '會計學', subTime: '二234' })];
  const askAi = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    await user.type(screen.getByLabelText('想怎麼排'), text);
    await user.click(screen.getByRole('button', { name: '送出' }));
  };
  const start = async (replies: string[]) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} ai={fakeAi(replies)} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '小山' }));
    await askAi(user, '加統計學');
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    await screen.findByText('加了統計學。');
    return user;
  };
  const add = (code: string, text: string) => aiReply([{ type: 'addToSchedule', course: code }, { type: 'answer', text }]);
  const toast = () => screen.getByRole('status', { name: '最近的修改' });
  const panel = () => screen.getByRole('region', { name: '小山' });
  afterEach(() => { vi.useRealTimers(); });

  test('the toast leaves after 15 seconds, but the reply card can still undo', async () => {
    const user = await start([add('900001001', '加了統計學。')]);
    // 2026-12-13 UX 審查 #24：小山開著時復原在回覆卡上，提示條不重複放；關掉小山才出現。
    expect(within(panel()).getByRole('button', { name: '復原' })).toBeInTheDocument();
    expect(within(toast()).queryByRole('button', { name: '復原' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '關閉小山' }));
    expect(within(toast()).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(within(toast()).queryByRole('button', { name: '復原' })).toBeNull();
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 3 學分');
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.click(within(panel()).getByRole('button', { name: '復原' }));
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 0 學分');
    expect(within(panel()).getByText('已復原這次修改。')).toBeInTheDocument();
  });

  test('a second AI change shows its own toast for a full 15 seconds', async () => {
    const user = await start([add('900001001', '加了統計學。'), add('900002001', '加了會計學。')]);
    // 小山開著時提示條讓給回覆卡（#24）：關掉小山看提示條，再打開做第二次修改。
    await user.click(screen.getByRole('button', { name: '關閉小山' }));
    expect(within(toast()).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await user.click(screen.getByRole('button', { name: '小山' }));
    await askAi(user, '再加會計學');
    await screen.findByText('加了會計學。');
    await user.click(screen.getByRole('button', { name: '關閉小山' }));
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(within(toast()).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(6_000); });
    expect(within(toast()).queryByRole('button', { name: '復原' })).toBeNull();
  });

  test('a manual change still loses its undo after 15 seconds, as before', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '統計學');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    expect(within(toast()).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(screen.queryByRole('button', { name: '復原' })).toBeNull();
  });
});

// 2026-11-18 使用者決定：排課排到一半不提醒「低於學分下限」，完整說明留到複製課號；課表下方直接有「複製課號」。
describe('credits under the minimum, and copying course codes from the timetable', () => {
  const rows = [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234', subGde: '資訊二' })];
  const start = async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const settings = screen.queryByRole('button', { name: /^系級設定/ });
    if (settings) await user.click(settings);
    await user.type(screen.getByRole('combobox', { name: '系級' }), '資訊二');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '統計學');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    return user;
  };

  test('while planning, the timetable neither marks the total red nor lists an under-minimum reminder', async () => {
    await start();
    expect(shown(screen.getAllByText(/共/))).toHaveTextContent('共 3 學分（12–25）');
    expect(document.body).not.toHaveTextContent('低於大二學分下限');
    expect(document.body).not.toHaveTextContent('超減修習學分數');
    expect(screen.getByTitle('學分下限 12、上限 25').className).not.toMatch(/coral/);
  });

  test('複製課號 under the timetable opens the preview, which explains the minimum with its source and still lets you copy', async () => {
    const user = await start();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: '複製課號' }));
    const preview = await screen.findByRole('region', { name: /複製課號清單/ });
    expect(within(preview).getByRole('note')).toHaveTextContent(/目前 3 學分，還不到下限 12.*出處：選課須知/);
    await user.click(within(preview).getByRole('button', { name: '複製 1 個課號' }));
    expect(writeText).toHaveBeenLastCalledWith('900001001');
  });

  test('the button is not offered for an empty timetable', async () => {
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    expect(screen.queryByRole('button', { name: '複製課號' })).toBeNull();
  });
});

// 2026-11-18 手機改版：對話面板貼到底列，提示條會壓在輸入框上；手機上對話開著時不跳提示條，回覆卡有「復原」。關掉對話後提示條照常出現。
describe('on a phone, the undo toast stays out of the way of the open assistant', () => {
  let restore = () => {};
  afterEach(() => restore());
  test('no toast while the sheet is open; the reply card undoes; the toast is back once the sheet closes', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    const reply = JSON.stringify({ actions: [{ type: 'addToSchedule', course: '900001001' }, { type: 'answer', text: '加了統計學。' }] });
    const ai = { hasKey: () => true, setKey: () => {}, removeKey: () => {}, generate: vi.fn(async () => reply) };
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' })])} storage={memoryStorage()} guide={false} ai={ai} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.type(screen.getByLabelText('想怎麼排'), '加統計學');
    await user.click(screen.getByRole('button', { name: '送出' }));
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    await screen.findByText('加了統計學。');
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    expect(within(screen.getByRole('region', { name: '小山' })).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '關閉小山' }));
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
  });

  // 手機點課跳出的小卡也貼在底列上方：提示條會蓋住「換一班」那一排，所以小卡開著時先不顯示，關掉再回來。
  test('no toast over the course sheet; it is back when the sheet closes, and after a swap', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '900001001', subNam: '統計學', teaNam: '王合成', subTime: '一234' }),
      officialRow({ subNum: '900001011', subNam: '統計學', teaNam: '林合成', subTime: '二234' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '900001001');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('list', { name: '每日行程' })).getByRole('button', { name: /統計學/ }));
    const sheet = screen.getByRole('group', { name: '統計學 的操作' });
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: '關閉操作' }));
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
    // 換班之後小卡自己收起來：看得到換好的課表和「復原」。
    await user.click(within(screen.getByRole('list', { name: '每日行程' })).getByRole('button', { name: /統計學/ }));
    await user.click(within(screen.getByRole('group', { name: '統計學 的操作' })).getByRole('button', { name: '換一班' }));
    await user.click(screen.getByRole('button', { name: /^換這班：林合成/ }));
    expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
    expect(toast).toHaveTextContent('換成林合成');
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
  });

  // 「更多」選單從底列往上展開，提示條剛好壓在選單中間那幾項上（端到端測試點不到「匯出與資料」）：選單開著時先不顯示。
  test('no toast over the 更多 menu; it is back once the menu closes', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' })])} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '900001001');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    const nav = screen.getByRole('navigation', { name: '主要分頁' });
    await user.click(within(nav).getByRole('button', { name: '更多' }));
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    await user.click(within(nav).getByRole('button', { name: '更多' }));
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
  });

  // 手機「排課工具」面板從底列滑出：開著時提示條會蓋住裡面的按鈕，先不顯示，關掉再回來。
  test('no toast over the 排課工具 sheet; it is back once the sheet closes', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' })])} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '900001001');
    await user.click(await screen.findByRole('button', { name: '加入課表：統計學' }));
    const toast = screen.getByRole('status', { name: '最近的修改' });
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^排課工具/ }));
    expect(within(toast).queryByRole('button', { name: '復原' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '關閉排課工具' }));
    expect(within(toast).getByRole('button', { name: '復原' })).toBeInTheDocument();
  });

  // 獨立審查：第一次進站最大的字是「未設系級」，沒有資訊量；還沒設系級時這一行直接叫「排課工具」。
  test('before a class is set the summary row is called 排課工具, not 未設系級', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    render(<App catalog={fakeCatalog({}, [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' })])} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    const summary = screen.getByRole('button', { name: /^排課工具/ });
    expect(summary).not.toHaveTextContent('未設系級');
    expect(within(summary).getByText('排課工具')).not.toHaveClass('sr-only');
  });

  // 易用性審查 #25：設了系級（或年級）後看得到的是「大二」，報讀器卻先念「排課工具：」。名稱改成先念看得到的字，再講這一行的用途。
  // 易用性審查 #6b：標題變長時截斷，不把「行程／方格」擠成兩行。
  test('once a year is set the summary row is named by what it shows first, and a long title is cut off rather than wrapping', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, [officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' })])} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('radio', { name: '大二' }));
    const summary = screen.getByRole('button', { name: /^大二/ });
    expect(summary).toHaveAccessibleName(expect.stringContaining('排課工具'));
    expect(summary).toHaveAccessibleName(expect.stringMatching(/^大二，排課工具：主方案/));
    expect(within(summary).getByText('大二').className).toMatch(/(^| )truncate( |$)/);
  });

  // 易用性審查 #10：手機看備案時，課表標題下面直接一行講和主方案差在哪（不用打開排課工具）；回到主方案就收起來。
  test('on a backup the timetable title is followed by one line saying what differs from the main plan', async () => {
    const { phoneScreen } = await import('./test/phoneScreen.ts');
    restore = phoneScreen();
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }),
      officialRow({ subNum: '900002001', subNam: '機率論', subTime: '二234' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    for (const [code, title] of [['900001001', '統計學'], ['900002001', '機率論']] as const) {
      const box = screen.getByRole('searchbox', { name: '搜課' });
      await user.clear(box);
      await user.type(box, code);
      await user.click(await screen.findByRole('button', { name: `加入課表：${title}` }));
    }
    const timetable = screen.getByRole('region', { name: '課表' });
    expect(within(timetable).queryByText(/和「主方案」比/)).toBeNull();
    await user.click(screen.getByRole('button', { name: '另存為新備案' }));
    await user.click(within(screen.getByRole('grid', { name: '每週課表' })).getByRole('button', { name: /機率論/ }));
    await user.click(within(screen.getByRole('group', { name: '機率論 的操作' })).getByRole('button', { name: '移出課表' }));
    // 學分放在截斷範圍外（審查 d），整行要用 data-plan-diff 取。
    expect(timetable.querySelector('[data-plan-diff]')).toHaveTextContent('和「主方案」比：−少了機率論，6→3 學分');
    await user.click(within(screen.getByRole('group', { name: '方案' })).getByRole('button', { name: '主方案' }));
    expect(within(timetable).queryByText(/和「主方案」比/)).toBeNull();
  });
});

describe('demo safety and graduation sample isolation', () => {
  test('loading the sample graduation audit keeps the student own class and grade intact', async () => {
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '703007001', subNam: '資料結構', subTime: '二234', subGde: '資訊二', subKind: '必修' }),
      officialRow({ subNum: '000219001', subNam: '經濟學', subTime: '三234', subKind: '選修' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: /^系級設定/ }));
    const classInput = screen.getByRole('combobox', { name: '系級' });
    await user.type(classInput, '資訊二');
    await user.tab();
    expect(classInput).toHaveValue('資訊二');
    await openClassSettings(user);
    expect(screen.getByRole('radio', { name: '大二' })).toBeChecked();

    await user.click(within(screen.getByRole('navigation', { name: '工具' })).getByRole('button', { name: '畢業缺口' }));
    await user.click(screen.getByRole('button', { name: '載入範例畢業審查（示範資料）' }));
    expect(screen.getByText('示範資料')).toBeInTheDocument();
    expect(classInput).toHaveValue('資訊二');
    await openClassSettings(user);
    expect(screen.getByRole('radio', { name: '大二' })).toBeChecked();
    expect(screen.getByRole('status', { name: '最近的修改' })).not.toHaveTextContent('已依全人系統資料設定身分');

    await user.click(screen.getByRole('button', { name: '清除修課資料' }));
    expect(classInput).toHaveValue('資訊二');
    await openClassSettings(user);
    expect(screen.getByRole('radio', { name: '大二' })).toBeChecked();
  });

  test('passes maximumCredits to 小山 so 看示範 picks a course within the credit ceiling', async () => {
    const user = userEvent.setup();
    const rows = [
      officialRow({ subNum: '900001001', subNam: '主課甲', subTime: '一234', subPoint: '6.0', subKind: '選修' }),
      officialRow({ subNum: '900001002', subNam: '主課乙', subTime: '一567', subPoint: '6.0', subKind: '選修' }),
      officialRow({ subNum: '900001003', subNam: '主課丙', subTime: '三234', subPoint: '6.0', subKind: '選修' }),
      officialRow({ subNum: '900001004', subNam: '主課丁', subTime: '三567', subPoint: '6.0', subKind: '選修' }),
      officialRow({ subNum: '900002001', subNam: '三學分通識', subTime: '二234', subPoint: '3.0', lmtKind: '人文通識' }),
      officialRow({ subNum: '900003001', subNam: '一學分通識', subTime: '四234', subPoint: '1.0', lmtKind: '自然通識' }),
    ];
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} guide={false} />);
    await screen.findByText('115-1');
    await openClassSettings(user);
    await user.click(screen.getByRole('radio', { name: '大二' }));
    const search = screen.getByRole('searchbox', { name: '搜課' });
    for (const [code, name] of [['900001001', '主課甲'], ['900001002', '主課乙'], ['900001003', '主課丙'], ['900001004', '主課丁']] as const) {
      await user.clear(search);
      await user.type(search, code);
      await user.click(await screen.findByRole('button', { name: `加入課表：${name}` }));
    }
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.click(within(screen.getByRole('region', { name: '小山' })).getByRole('button', { name: '看示範' }));
    expect(await screen.findByText(/我幫你加了「一學分通識」/)).toBeInTheDocument();
  });
});

// 2026-12-13 UX 審查：小山面板沒金鑰也完整可用、同一次修改只放一顆「復原」。
describe('小山 without a key and its undo', () => {
  const rows = [
    officialRow({ subNum: '900001001', subNam: '統計學', subTime: '一234' }),
    officialRow({ subNum: '900002001', subNam: '週三下午通識', subTime: '三D5', lmtKind: '人文通識' }),
    officialRow({ subNum: '900003001', subNam: '週三早上通識', subTime: '三12', lmtKind: '人文通識' }),
    officialRow({ subNum: '900004001', subNam: '週三下午專業課', subTime: '三D' }),
  ];
  const noKey = () => ({ hasKey: () => false, setKey: vi.fn(), removeKey: vi.fn(), generate: vi.fn() });

  test('#9 a suggestion a plain search can answer runs the search, without the key setup or the AI', async () => {
    const user = userEvent.setup();
    const ai = noKey();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} ai={ai} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '小山' }));
    const panel = screen.getByRole('region', { name: '小山' });
    await user.click(within(within(panel).getByRole('group', { name: '可以這樣問' })).getByRole('button', { name: '幫我找週三下午的通識' }));
    expect(screen.queryByRole('checkbox', { name: /我已年滿 18 歲/ })).toBeNull();
    expect(screen.getByRole('button', { name: '小山' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: /^清除空堂：週三/ })).toBeInTheDocument();
    expect(screen.getAllByRole('article').map((item) => within(item).getByRole('heading').textContent)).toEqual(['週三下午通識']);
    expect(ai.generate).not.toHaveBeenCalled();
  });

  test('#24 after a demo add only the reply card offers 復原; the bottom toast comes back once 小山 is closed', async () => {
    const user = userEvent.setup();
    render(<App catalog={fakeCatalog({}, rows)} storage={memoryStorage()} ai={noKey()} guide={false} />);
    await screen.findByText('115-1');
    await user.click(screen.getByRole('button', { name: '小山' }));
    await user.click(within(screen.getByRole('region', { name: '小山' })).getByRole('button', { name: '看示範' }));
    expect(await screen.findByText(/我幫你加了/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '復原' })).toHaveLength(1);
    expect(within(screen.getByRole('region', { name: '小山' })).getByRole('button', { name: '復原' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '關閉小山' }));
    expect(within(screen.getByRole('status', { name: '最近的修改' })).getByRole('button', { name: '復原' })).toBeInTheDocument();
  });
});
