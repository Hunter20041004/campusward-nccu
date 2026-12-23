import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseSeasonCalendar, STORAGE_KEY, STORAGE_V2_KEY } from '@campusward/engine';
import { afterEach, describe, expect, test, vi } from 'vitest';
import calendarFixture from '../../../data/calendar/1152.json' with { type: 'json' };
import { officialRow } from '../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { App } from './App.tsx';
import { createBuddyHub } from './buddy/hub.ts';
import { fakeCatalog } from './test/fakeCatalog.ts';
import { memoryStorage } from './test/memoryStorage.ts';
import { phoneScreen } from './test/phoneScreen.ts';

const CALENDAR = parseSeasonCalendar(calendarFixture);

const RICH_ROWS = [
  officialRow({ subNum: '306049001', subNam: '程式設計一', subGde: '資管一乙', subKind: '必修', subTime: '一56', subPoint: '2', teaNam: '林老師', note: '＠備註:實習時間為星期一下午16：10-17：00' }),
  officialRow({ subNum: '306005001', subNam: '計算機概論', subGde: '資管一乙', subKind: '必修', subTime: '五23', subPoint: '2', teaNam: '洪老師' }),
  officialRow({ subNum: '000314071', subNam: '初級會計學（一）', subGde: '資管一乙', subKind: '必修', subTime: '二234', subPoint: '3', teaNam: '陳老師', tranTpe: '分派', note: '＠備註:資管一乙，第一堂課請務必出席。本課程於115.12.19(六)下午舉行期末會考' }),
  officialRow({ subNum: '090121001', subNam: '風土、生活與產業', subGde: '通識中心', subKind: '群修', subTime: '四78', subPoint: '2', teaNam: '王老師', lmtKind: '社會通識', core: '是' }),
  officialRow({ subNum: '090106001', subNam: '健康與生活', subGde: '通識中心', subKind: '群修', subTime: '四78', subPoint: '2', teaNam: '張老師', lmtKind: '自然通識' }),
  officialRow({ subNum: '090101001', subNam: '西洋建築史', subGde: '通識中心', subKind: '群修', subTime: '四78', subPoint: '2', teaNam: '李老師', lmtKind: '人文通識' }),
  officialRow({ subNum: '000358021', subNam: '資料分析與程式設計入門', subGde: '資管系', subKind: '選修', subTime: '三34', subPoint: '2', teaNam: '趙老師', note: '＠備註:資管系學生修習本課程不計入畢業學分。' }),
];

const RICH_INSIGHTS = {
  term: '1151',
  syllabi: {
    '090121001': {
      code: '090121001',
      hash: 'h1',
      hasExam: 'none' as const,
      reportHeavy: true,
      groupWork: 'yes' as const,
      attendanceTracked: true,
      gradingTotalOk: true,
      gradingItems: [{ label: '學期報告', weight: '60%', quote: '學期報告 60%' }],
      chips: [{ label: '課綱沒寫到考試' as const, kind: 'good' as const }, { label: '報告 60%', kind: 'neutral' as const }],
      summaryText: '地方創生個案討論，沒有考試，以報告為主。',
    },
    '090106001': {
      code: '090106001',
      hash: 'h2',
      hasExam: 'none' as const,
      reportHeavy: true,
      groupWork: 'none' as const,
      attendanceTracked: true,
      gradingTotalOk: true,
      gradingItems: [{ label: '報告', weight: '40%', quote: '書面報告 40%' }],
      chips: [{ label: '課綱沒寫到考試' as const, kind: 'good' as const }],
      summaryText: '生活健康議題，沒有考試也不分組。',
    },
    '090101001': {
      code: '090101001',
      hash: 'h3',
      hasExam: 'yes' as const,
      reportHeavy: false,
      groupWork: 'none' as const,
      attendanceTracked: false,
      gradingTotalOk: true,
      gradingItems: [{ label: '期末考', weight: '100%', quote: '期末考 100%' }],
      chips: [{ label: '考試 100%', kind: 'neutral' as const }],
      summaryText: '歐洲建築風格導覽。',
    },
  },
};

function richCatalog() {
  return fakeCatalog(
    {
      loadCalendars: async () => [CALENDAR],
      loadInsights: async () => RICH_INSIGHTS,
    },
    RICH_ROWS,
  );
}

const rightTabs = () => within(screen.getByRole('tablist', { name: '右側工作區' }));

async function searchAndAdd(user: ReturnType<typeof userEvent.setup>, query: string, title: string) {
  await user.click(rightTabs().getByRole('tab', { name: '找課' }));
  const box = screen.getByRole('searchbox', { name: '搜課' });
  await user.clear(box);
  await user.type(box, query);
  await user.click(await screen.findByRole('button', { name: `加入課表：${title}` }));
}

describe('wishlist app shell and single animated Xiaoshan', () => {
  let restorePhone = () => {};
  afterEach(() => {
    restorePhone();
    restorePhone = () => {};
  });

  test('renders header, 6-phase season timeline, desktop AssistantDock, wishlist timetable, and 3 right tabs', async () => {
    const user = userEvent.setup();
    render(<App catalog={richCatalog()} storage={memoryStorage()} now={() => new Date('2026-12-20T10:00:00+08:00')} />);
    expect(await screen.findByText('115-1')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toHaveTextContent('Campusward');
    expect(screen.getByRole('banner')).toHaveTextContent('非政大官方服務');

    // Timeline renders 6 phases
    const timeline = screen.getByRole('navigation', { name: '選課季時程' });
    expect(within(timeline).getAllByRole('button')).toHaveLength(6);

    // Desktop right 3 tabs
    expect(rightTabs().getByRole('tab', { name: '現在該做' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { name: '我的志願表' })).toBeInTheDocument();

    // Guide opens from Header More menu
    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(screen.getByRole('menuitem', { name: '使用導覽' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  test('hides the season timeline cleanly when no calendar data matches', async () => {
    render(<App catalog={fakeCatalog({ loadCalendars: async () => [] })} storage={memoryStorage()} />);
    await screen.findByText('115-1');
    expect(screen.queryByRole('navigation', { name: '選課季時程' })).toBeNull();
  });

  // 換學期後，舊學期排的課會整個看不到：要說一聲還在、看得到，而且不能拿來改或登記。
  test('after a new term arrives, last term\'s plan is announced, viewable and read-only', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const first = render(<App catalog={fakeCatalog({}, RICH_ROWS)} storage={storage} />);
    await screen.findByText('115-1');
    await searchAndAdd(user, '風土', '風土、生活與產業');
    first.unmount();

    const base = fakeCatalog({}, RICH_ROWS);
    const terms = [...await base.listTerms(), { term: '1152', count: 1, fetchedAt: '2026-12-23T00:00:00.000Z' }];
    const next = fakeCatalog({}, [officialRow({ subNum: '090121001', subNam: '下學期的課', y: '115', s: '2' })]);
    render(<App
      catalog={{ ...base, listTerms: async () => terms, loadCourses: (term) => (term === '1152' ? next : base).loadCourses(term) }}
      storage={storage}
    />);
    await screen.findByText('115-2');
    expect(screen.getByText(/你之前排的 115-1 還留著/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '看 115-1' }));
    await screen.findByText('115-1');
    expect(screen.getByRole('region', { name: '我的志願表' })).toHaveTextContent('風土、生活與產業');

    await user.click(rightTabs().getByRole('tab', { name: '找課' }));
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '計算機');
    await user.click(await screen.findByRole('button', { name: '加入課表：計算機概論' }));
    expect(screen.getByText('沒有套用：這是 115-1 的課表，只能看，不能改。')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '我的志願表' })).not.toHaveTextContent('計算機概論');

    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(screen.getByRole('menuitem', { name: /看 115-2 的課表/ }));
    await screen.findByText('115-2');
  });

  // 手機一次只看得到一頁：停在「該做」只有一句話，學生會以為舊課表不見了。
  test('on a phone, viewing last term lands on the timetable and coming back lands on 該做', async () => {
    restorePhone = phoneScreen();
    const user = userEvent.setup();
    const storage = memoryStorage();
    const base = fakeCatalog({}, RICH_ROWS);
    const first = render(<App catalog={base} storage={storage} />);
    await screen.findByText('115-1');
    await user.click(within(screen.getByRole('navigation', { name: '主要分頁' })).getByRole('button', { name: '找課' }));
    await user.type(screen.getByRole('searchbox', { name: '搜課' }), '風土');
    await user.click(await screen.findByRole('button', { name: '加入課表：風土、生活與產業' }));
    first.unmount();

    const terms = [...await base.listTerms(), { term: '1152', count: 1, fetchedAt: '2026-12-23T00:00:00.000Z' }];
    const next = fakeCatalog({}, [officialRow({ subNum: '090121001', subNam: '下學期的課', y: '115', s: '2' })]);
    render(<App
      catalog={{ ...base, listTerms: async () => terms, loadCourses: (term) => (term === '1152' ? next : base).loadCourses(term) }}
      storage={storage}
    />);
    await user.click(await screen.findByRole('button', { name: '看 115-1' }));
    await screen.findByText('115-1');
    expect(document.querySelector('[data-mobile-view="timetable"]')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(screen.getByRole('menuitem', { name: /看 115-2 的課表/ }));
    await screen.findByText('115-2');
    expect(document.querySelector('[data-mobile-view="now"]')).toBeInTheDocument();
  });

  test('explains when course data cannot be loaded', async () => {
    render(<App catalog={fakeCatalog({ listTerms: async () => { throw new Error('offline'); } })} storage={memoryStorage()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('課程資料暫時載入不了');
  });

  test('switches views via 4-tab MobileNav on phone and keeps only one animated Xiaoshan', async () => {
    restorePhone = phoneScreen();
    const user = userEvent.setup();
    render(<App catalog={richCatalog()} storage={memoryStorage()} />);
    await screen.findByText('115-1');

    // Desktop AssistantDock is not mounted on mobile
    expect(document.querySelector('[data-assistant-dock]')).toBeNull();
    const nav = screen.getByRole('navigation', { name: '主要分頁' });
    expect(within(nav).getAllByRole('button')).toHaveLength(4);

    await user.click(within(nav).getByRole('button', { name: '志願表' }));
    expect(document.querySelector('[data-mobile-view="timetable"]')).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: '找課' }));
    expect(document.querySelector('[data-mobile-view="search"]')).toBeInTheDocument();

    await user.click(within(nav).getByRole('button', { name: '小山' }));
    expect(document.querySelector('[data-mobile-view="shan"]')).toBeInTheDocument();
  });
});

describe('core wishlist tasks (spec §12)', () => {
  test('Task 1: undergrad sets class, imports required courses, distinguishes auto-enrolled vs Stage 1', async () => {
    const user = userEvent.setup();
    render(<App catalog={richCatalog()} storage={memoryStorage()} now={() => new Date('2026-12-20T10:00:00+08:00')} />);
    await screen.findByText('115-1');

    const classInput = screen.getByLabelText('系級');
    await user.type(classInput, '資管一乙');
    await user.click(await screen.findByRole('button', { name: '全部排入' }));

    const grid = screen.getByRole('grid', { name: '每週志願表' });
    expect(within(grid).getByRole('button', { name: /初級會計學（一）/ })).toHaveTextContent('不用登記');
    expect(within(grid).getByRole('button', { name: /程式設計一・實習/ })).toHaveClass('course-practice');
    expect(within(grid).getByRole('button', { name: /程式設計一(?!・實習)/ })).not.toHaveTextContent('不用登記');
  });

  test('Task 2 & 3: filters by 課綱沒寫到考試/核心通識, stacks backups without conflict, promotes backup & reorders whole list', async () => {
    const user = userEvent.setup();
    render(<App catalog={richCatalog()} storage={memoryStorage()} now={() => new Date('2026-12-20T10:00:00+08:00')} />);
    await screen.findByText('115-1');

    // Filter with 課綱沒寫到考試
    await user.click(rightTabs().getByRole('tab', { name: '找課' }));
    await user.click(await screen.findByRole('button', { name: '課綱沒寫到考試' }));
    const results = screen.getByRole('list', { name: '搜尋結果' });
    expect(results).toHaveTextContent('風土、生活與產業');
    expect(results).toHaveTextContent('健康與生活');
    expect(results).not.toHaveTextContent('西洋建築史');

    // Add both overlapping Stage 2 courses as backups
    await user.click(screen.getByRole('button', { name: '加入課表：風土、生活與產業' }));
    // 同時段的課預設收起來，要排備案就展開。
    expect(screen.queryByRole('button', { name: '加入課表：健康與生活' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /另有 \d+ 門會衝堂（展開）/ }));
    await user.click(screen.getByRole('button', { name: '加入課表：健康與生活' }));

    // Stacked into one cell, NOT marked as conflict
    const grid = screen.getByRole('grid', { name: '每週志願表' });
    const stacked = within(grid).getByRole('button', { name: /風土、生活與產業/ });
    expect(stacked).toHaveTextContent('② 健康與生活');
    expect(stacked).not.toHaveAttribute('data-conflict', 'true');

    // Click slot -> promote backup to #1
    await user.click(stacked);
    expect(screen.getByRole('list', { name: '這格的志願與備案' })).toHaveTextContent('健康與生活');
    await user.click(screen.getByRole('button', { name: '設為第一' }));
    expect(within(grid).getByRole('button', { name: /健康與生活/ })).toHaveTextContent('② 風土、生活與產業');

    // Whole-wishlist order view + move
    await user.click(rightTabs().getByRole('tab', { name: '現在該做' }));
    await user.click(screen.getByRole('button', { name: '整份志願順序' }));
    await user.click(screen.getByRole('button', { name: '風土、生活與產業往前' }));
    expect(within(grid).getByRole('button', { name: /風土、生活與產業/ })).toHaveTextContent('② 健康與生活');
  });

  test('Task 4, 5 & 7: Stage 1/2 lists, Stage 1 result triggers Stage 2 recalculation, final result drives add-drop guidance, dual-writes v2+v1', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    render(<App catalog={richCatalog()} storage={storage} now={() => new Date('2026-12-20T10:00:00+08:00')} />);
    await screen.findByText('115-1');

    await searchAndAdd(user, '306049001', '程式設計一');
    await searchAndAdd(user, '306005001', '計算機概論');
    await searchAndAdd(user, '090121001', '風土、生活與產業');
    await searchAndAdd(user, '090106001', '健康與生活');

    // Switch timeline to Stage 1
    const timeline = screen.getByRole('navigation', { name: '選課季時程' });
    await user.click(within(timeline).getByRole('button', { name: /一階$/ }));
    const s1List = screen.getByRole('list', { name: '一階登記清單' });
    expect(s1List).toHaveTextContent('程式設計一');
    expect(s1List).toHaveTextContent('計算機概論');
    expect(s1List).not.toHaveTextContent('風土、生活與產業');

    // Switch to Stage 1 Result: mark 程式設計一 got, 計算機概論 lost
    await user.click(within(timeline).getByRole('button', { name: /一階結果/ }));
    await user.click(within(screen.getByRole('group', { name: '程式設計一 的一階結果' })).getByRole('button', { name: '選上' }));
    await user.click(within(screen.getByRole('group', { name: '計算機概論 的一階結果' })).getByRole('button', { name: '沒上' }));

    // Verify dual-write: both campusward:v2 (with results) and campusward:v1 (strict, no results) written!
    const rawV2 = storage.getItem(STORAGE_V2_KEY);
    const rawV1 = storage.getItem(STORAGE_KEY);
    expect(rawV2).toContain('"stage1Result":"got"');
    expect(rawV1).not.toBeNull();
    expect(rawV1).not.toContain('stage1Result');

    // Switch to Stage 2 -> 計算機概論 automatically re-added!
    await user.click(screen.getByRole('button', { name: '看二階清單' }));
    const s2List = screen.getByRole('list', { name: '二階登記清單' });
    expect(s2List).toHaveTextContent('計算機概論');
    expect(s2List).toHaveTextContent('風土、生活與產業');

    // Switch to Final Result -> mark 風土 wait, 健康與生活 got -> Add-Drop shows retention/non-retention advice
    await user.click(within(timeline).getByRole('button', { name: /1\/25 結果/ }));
    await user.click(within(screen.getByRole('group', { name: '風土、生活與產業 的初選結果' })).getByRole('button', { name: '遞補中' }));
    await user.click(within(screen.getByRole('group', { name: '健康與生活 的初選結果' })).getByRole('button', { name: '選上' }));
    await user.click(screen.getByRole('button', { name: '看加退選怎麼做' }));
    const guidance = screen.getByRole('list', { name: '加退選時段引導' });
    expect(guidance).toHaveTextContent('不保留');
    expect(guidance).toHaveTextContent('風土、生活與產業');
    expect(guidance).toHaveTextContent('健康與生活');
  });

  test('Task 6: desktop AssistantDock submits request, previews on timetable, applies and supports undo', async () => {
    const user = userEvent.setup();
    const buddyHub = createBuddyHub({ storage: memoryStorage() });
    const changed = vi.spyOn(buddyHub, 'changed');
    render(<App catalog={richCatalog()} storage={memoryStorage()} buddyHub={buddyHub} now={() => new Date('2026-12-20T10:00:00+08:00')} />);
    await screen.findByText('115-1');

    // Add one Stage 2 course without backup
    await searchAndAdd(user, '090121001', '風土、生活與產業');

    // Ask Xiaoshan from AssistantDock (no key -> local demo preview!)
    const dockInput = screen.getByRole('textbox', { name: '跟小山說你想要怎樣的這學期' });
    await user.type(dockInput, '幫我找不用考試的備案');
    await user.click(screen.getByRole('button', { name: '交給小山' }));

    // Preview appears in right panel AND dashed preview tag appears on grid
    const preview = await screen.findByRole('region', { name: '小山建議預覽' });
    expect(preview).toHaveTextContent('健康與生活');
    const grid = screen.getByRole('grid', { name: '每週志願表' });
    expect(within(grid).getByRole('button', { name: /風土、生活與產業/ })).toHaveTextContent('小山建議');

    // Apply preview -> added to grid & history preserved
    await user.click(within(preview).getByRole('button', { name: '套用' }));
    expect(within(grid).getByRole('button', { name: /風土、生活與產業/ })).toHaveTextContent('② 健康與生活');
    expect(screen.getByText('幫我找不用考試的備案')).toBeInTheDocument();

    // Undo from Xiaoshan bubble
    const bubble = screen.getByRole('status', { name: '小山回覆' });
    await user.click(within(bubble).getByRole('button', { name: '復原' }));
    expect(changed).toHaveBeenCalledWith('undo');
    expect(within(grid).getByRole('button', { name: /風土、生活與產業/ })).not.toHaveTextContent('健康與生活');
  });

  test('Task 8 & 9: empty-slot click lists courses, More menu opens plans/export/clearAll and wipes storage', async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    render(<App catalog={richCatalog()} storage={storage} now={() => new Date('2026-12-20T10:00:00+08:00')} />);
    await screen.findByText('115-1');

    // Click empty cell Thu 7 -> searches all courses in Thu 7
    await user.click(screen.getByRole('button', { name: '找週四 7 節的課' }));
    const results = await screen.findByRole('list', { name: '搜尋結果' });
    expect(results).toHaveTextContent('風土、生活與產業');
    expect(results).toHaveTextContent('健康與生活');
    expect(results).toHaveTextContent('西洋建築史');

    await user.click(screen.getByRole('button', { name: '加入課表：風土、生活與產業' }));
    expect(storage.getItem(STORAGE_V2_KEY)).not.toBeNull();

    // Open More -> 匯出與資料 -> 清除本機資料
    await user.click(screen.getByRole('button', { name: '更多' }));
    await user.click(screen.getByRole('menuitem', { name: '匯出與資料' }));
    await user.click(screen.getByRole('button', { name: '清除本機資料' }));
    await user.click(screen.getByRole('button', { name: '確認清除' }));
    await waitFor(() => {
      const v2 = JSON.parse(storage.getItem(STORAGE_V2_KEY) ?? '{}') as { data?: { terms?: Record<string, unknown>; profile?: Record<string, unknown> } };
      const v1 = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}') as { data?: { terms?: Record<string, unknown>; profile?: Record<string, unknown> } };
      expect(v2.data?.terms).toEqual({});
      expect(v2.data?.profile).toEqual({});
      expect(v1.data?.terms).toEqual({});
      expect(v1.data?.profile).toEqual({});
    });
  });
});
