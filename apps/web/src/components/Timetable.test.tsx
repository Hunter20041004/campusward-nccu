import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { rowToCourse, type Conflict, type PlanItem, type ScheduleCourse, type ScheduleEntry } from '@campusward/engine';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Timetable, type TimetableProps } from './Timetable.tsx';

function entry(code: string, title: string, meetings: { day: number; start: number; end: number }[], item: Partial<PlanItem> = {}, asyncAllowed = false): ScheduleEntry {
  const key = `1151:${code}`;
  const course: ScheduleCourse = {
    key, code, title, credits: 3, itemType: 'course', events: [], eligibility: {},
    meetings: meetings.map((meeting) => ({ ...meeting, label: '' })),
    delivery: { mode: asyncAllowed ? 'asynchronous-optional' : 'in-person', asyncAllowed, defaultAttendance: 'sync' },
  };
  return { course, item: { key, attendance: 'sync', status: 'planned', locked: false, ...item } };
}

const stats = entry('900001001', '統計學', [{ day: 1, start: 550, end: 720 }]);
const accounting = entry('900002001', '會計學', [{ day: 1, start: 610, end: 720 }]);
const evening = entry('900003001', '夜間課', [{ day: 3, start: 1110, end: 1200 }], { locked: true, status: 'registered' });
const flexible = entry('900004001', '彈性專題', []);
const remote = entry('900005001', '遠距課', [{ day: 4, start: 790, end: 960 }], { attendance: 'async' }, true);
const conflict: Conflict = { type: 'weekly', courseKeys: [stats.course.key, accounting.course.key], message: '統計學 與 會計學 每週時段重疊' };

function setup(props: Partial<TimetableProps> = {}) {
  const handlers = { onStartSearch: vi.fn(), onToggleLock: vi.fn(), onStatus: vi.fn(), onAttendance: vi.fn(), onRemove: vi.fn() };
  render(<Timetable entries={[stats, accounting, evening, flexible, remote]} conflicts={[conflict]} newKeys={new Set([accounting.course.key])} {...handlers} {...props} />);
  return handlers;
}

const grid = () => screen.getByRole('grid', { name: '每週課表' });

describe('Timetable grid', () => {
  test('shows weekdays and only adds weekend columns when needed', () => {
    setup();
    const headers = [...grid().querySelectorAll('[data-day-header]')].map((cell) => cell.textContent);
    expect(headers).toEqual(['一', '二', '三', '四', '五']);
  });

  // 2026-11-18 審查：方格最少 352px，375 寬的手機週五只露出 12px。週一到週五要不用橫向捲就看得到。
  test('a Monday-to-Friday grid has no minimum width, so all five days fit a phone', () => {
    setup();
    expect(grid().className).not.toMatch(/min-w-/);
  });

  test('with a weekend class the grid keeps a minimum width and scrolls inside its own box', () => {
    setup({ entries: [stats, entry('900006001', '週六課', [{ day: 6, start: 550, end: 720 }])], conflicts: [] });
    expect(grid().className).toMatch(/min-w-\[22rem\]/);
    expect(grid().parentElement!.className).toMatch(/overflow-x-auto/);
  });

  test('shows daytime periods plus evening periods that are in use', () => {
    setup();
    const rows = [...grid().querySelectorAll('[data-period]')].map((cell) => cell.getAttribute('data-period'));
    expect(rows).toEqual(['1', '2', '3', '4', 'C', 'D', '5', '6', '7', '8', 'E', 'F']);
  });

  test('places a course on its day and periods', () => {
    setup();
    const block = within(grid()).getByRole('button', { name: /統計學/ });
    expect(block).toHaveAccessibleName(expect.stringContaining('統計學'));
    expect(block).toHaveAccessibleName(expect.stringContaining('234'));
    expect(block).toHaveAccessibleName(expect.stringContaining('週一'));
    expect(block.style.gridColumnStart).toBe('2');
    expect(block.style.gridRowStart).toBe('3');
    expect(block.style.gridRowEnd).toBe('span 3');
  });

  test('marks both conflicting courses', () => {
    setup();
    for (const title of ['統計學', '會計學']) {
      const block = within(grid()).getByRole('button', { name: new RegExp(title) });
      expect(block).toHaveAttribute('data-conflict', 'true');
      expect(block).toHaveAccessibleName(expect.stringContaining('衝堂'));
    }
  });

  test('labels a newly added course', () => {
    setup();
    expect(within(grid()).getByRole('button', { name: /會計學/ })).toHaveTextContent('新');
  });

  test('shows locked and registered courses', () => {
    setup();
    const block = within(grid()).getByRole('button', { name: /夜間課/ });
    expect(block).toHaveAccessibleName(expect.stringContaining('已鎖定'));
    expect(block).toHaveTextContent('已灌檔');
  });

  test('does not place an asynchronously attended course on the grid', () => {
    setup();
    expect(within(grid()).queryByRole('button', { name: /遠距課/ })).toBeNull();
  });

  test('lists courses without a fixed weekly time separately', () => {
    setup();
    const list = screen.getByRole('list', { name: '沒有固定時間' });
    expect(within(list).getByText('彈性專題')).toBeInTheDocument();
    expect(within(list).getByText('遠距課')).toBeInTheDocument();
    expect(list).toHaveTextContent('非同步');
  });
});

// 易用性審查 #16：空格原本 tabIndex=-1（50 個 Tab 停留點太多），鍵盤到不了。改成整張課表一個 Tab 停留點，方向鍵在格子間移動。
describe('keyboard: the whole grid is one Tab stop', () => {
  const keyboardSetup = () => {
    const onFindSlot = vi.fn();
    const onSelect = vi.fn();
    setup({ onFindSlot, onSelect });
    return { user: userEvent.setup(), onFindSlot, onSelect };
  };
  const focusables = () => [...grid().querySelectorAll<HTMLElement>('button')].filter((button) => button.tabIndex === 0);
  // 課表前面還有「行程／方格」切換鈕（jsdom 不套 md:hidden）：一直按 Tab 到進入課表為止。
  const tabIn = async (user: ReturnType<typeof userEvent.setup>) => {
    for (let step = 0; step < 10 && !grid().contains(document.activeElement); step += 1) await user.tab();
  };

  test('is a grid with day headers, period headers and cells', () => {
    keyboardSetup();
    expect(within(grid()).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['節次', '一', '二', '三', '四', '五']);
    expect(within(grid()).getAllByRole('rowheader').map((cell) => cell.getAttribute('data-period'))).toEqual(['1', '2', '3', '4', 'C', 'D', '5', '6', '7', '8', 'E', 'F']);
    // 2026-12-13 #15：左邊時間軸的時刻和節次一樣用 12px（text-xs），不再用 10px。
    const clock = within(grid()).getAllByRole('rowheader')[0]!.querySelector('.tabular')!;
    expect(clock).toHaveTextContent('08:10');
    expect(clock).toHaveClass('text-xs');
    // 表頭一列加上每一節一列；每一列有五天的格子。
    const rows = within(grid()).getAllByRole('row');
    expect(rows).toHaveLength(13);
    expect(within(rows[1]!).getAllByRole('gridcell')).toHaveLength(5);
  });

  // 審查（2026-12-13）N1：衝堂時另一門課從中間那節開始，前一門課那格的 aria-rowspan 仍要是它自己佔的節數。
  test('in a clash, the first course still spans all of its own periods', () => {
    setup({ entries: [stats, accounting], conflicts: [conflict] });
    const cellOf = (name: RegExp) => within(grid()).getByRole('button', { name }).closest('[role="gridcell"]')!;
    expect(cellOf(/統計學/)).toHaveAttribute('aria-rowspan', '3');
    expect(cellOf(/會計學/)).toHaveAttribute('aria-rowspan', '2');
  });

  // 審查 f：佔好幾節的課，後面幾列原本是空的 gridcell，報讀器會讀到一堆空格。第一格標 aria-rowspan，被蓋住的那幾格不再算格子。
  test('a course over several periods spans its rows, so no empty cells are left under it, and every free slot is still clickable', () => {
    const onFindSlot = vi.fn();
    setup({ entries: [stats], conflicts: [], onFindSlot });
    const rows = within(grid()).getAllByRole('row');
    const block = within(grid()).getByRole('button', { name: /統計學/ });
    const first = block.closest('[role="gridcell"]')!;
    expect(first).toHaveAttribute('aria-rowspan', '3');
    expect(first).toHaveAttribute('aria-colindex', '2');
    expect(rows[2]).toContainElement(first as HTMLElement);
    // 第 3、4 節：週一被統計學蓋住，只剩週二到週五四格，欄號接著從 3 開始。
    for (const row of [rows[3]!, rows[4]!]) {
      const cells = within(row).getAllByRole('gridcell');
      expect(cells).toHaveLength(4);
      expect(cells.map((cell) => cell.getAttribute('aria-colindex'))).toEqual(['3', '4', '5', '6']);
    }
    // 每一格都有東西（找課的空格或課）。
    for (const cell of within(grid()).getAllByRole('gridcell')) expect(within(cell).getAllByRole('button').length).toBeGreaterThan(0);
    // 10 節 × 5 天，扣掉統計學的 3 格，其餘空格都點得到。
    expect(within(grid()).getAllByRole('button', { name: /^找週/ })).toHaveLength(47);
  });

  test('only one cell in the grid is in the Tab order, and Tab lands on it', async () => {
    const { user } = keyboardSetup();
    expect(focusables()).toHaveLength(1);
    await tabIn(user);
    expect(document.activeElement).toBe(within(grid()).getByRole('button', { name: '找週一 1 節的課' }));
    await user.tab();
    expect(grid().contains(document.activeElement)).toBe(false);
  });

  test('arrow keys move between cells, and Enter or Space finds courses for that slot like a click', async () => {
    const { user, onFindSlot } = keyboardSetup();
    await tabIn(user);
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toHaveAccessibleName('找週二 1 節的課');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveAccessibleName('找週二 2 節的課');
    expect(focusables()).toEqual([document.activeElement]);
    await user.keyboard('{Enter}');
    expect(onFindSlot).toHaveBeenLastCalledWith(2, '2');
    await user.keyboard('{ArrowRight}{ArrowUp}');
    expect(document.activeElement).toHaveAccessibleName('找週三 1 節的課');
    await user.keyboard(' ');
    expect(onFindSlot).toHaveBeenLastCalledWith(3, '1');
    expect(onFindSlot).toHaveBeenCalledTimes(2);
  });

  test('a course block is a stop on the way: arrows land on it, Enter opens it, and Down jumps past its periods', async () => {
    const { user } = keyboardSetup();
    await tabIn(user);
    await user.keyboard('{ArrowDown}');
    const stats = within(grid()).getByRole('button', { name: /統計學/ });
    expect(document.activeElement).toBe(stats);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('group', { name: '統計學 的操作' })).toBeInTheDocument();
    // 統計學佔 2、3、4 節：往下一格就到 C 節，不會在同一門課上停三次。
    stats.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toHaveAccessibleName('找週一 C 節的課');
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(stats);
  });

  test('two clashing courses side by side are both reachable', async () => {
    const { user } = keyboardSetup();
    await tabIn(user);
    // 週二 3 節往左：會計學（並排在右邊）先到，再往左是統計學。
    await user.keyboard('{ArrowRight}{ArrowDown}{ArrowDown}{ArrowLeft}');
    expect(document.activeElement).toHaveAccessibleName(/會計學/);
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toHaveAccessibleName(/統計學/);
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toHaveAccessibleName(/會計學/);
  });

  test('Home and End go to the first and last day of the row, and the edges do not wrap', async () => {
    const { user } = keyboardSetup();
    await tabIn(user);
    await user.keyboard('{ArrowLeft}{ArrowUp}');
    expect(document.activeElement).toHaveAccessibleName('找週一 1 節的課');
    await user.keyboard('{End}');
    expect(document.activeElement).toHaveAccessibleName('找週五 1 節的課');
    await user.keyboard('{Home}');
    expect(document.activeElement).toHaveAccessibleName('找週一 1 節的課');
  });

  test('leaving and coming back returns to the last cell, and clicking a course moves the Tab stop there', async () => {
    const { user } = keyboardSetup();
    await tabIn(user);
    await user.keyboard('{ArrowRight}{ArrowRight}');
    await user.tab();
    await user.tab({ shift: true });
    expect(document.activeElement).toHaveAccessibleName('找週三 1 節的課');
    await user.click(within(grid()).getByRole('button', { name: /夜間課/ }));
    expect(focusables()).toEqual([within(grid()).getByRole('button', { name: /夜間課/ })]);
  });

  // 審查（2026-12-13）S1：Alt＋方向鍵、Cmd＋左右（瀏覽器上一頁／下一頁）是給瀏覽器的，課表不攔。
  test('leaves Alt+Arrow and Cmd+Arrow to the browser', async () => {
    const { user } = keyboardSetup();
    await tabIn(user);
    const before = document.activeElement;
    for (const init of [{ key: 'ArrowRight', altKey: true }, { key: 'ArrowLeft', altKey: true }, { key: 'ArrowDown', altKey: true }, { key: 'ArrowRight', metaKey: true }, { key: 'ArrowLeft', metaKey: true }, { key: 'Home', altKey: true }]) {
      const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(before);
    }
    // 一般方向鍵照樣在格子間移動。
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).not.toBe(before);
  });

  test('cells under a course are not separate buttons', () => {
    keyboardSetup();
    expect(within(grid()).queryByRole('button', { name: '找週一 3 節的課' })).toBeNull();
    expect(within(grid()).getByRole('button', { name: '找週一 1 節的課' })).toBeInTheDocument();
  });
});

describe('course actions', () => {
  test('selecting a course shows its actions', async () => {
    const user = userEvent.setup();
    const handlers = setup();
    await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
    const actions = screen.getByRole('group', { name: '統計學 的操作' });
    await user.click(within(actions).getByRole('button', { name: '鎖定' }));
    expect(handlers.onToggleLock).toHaveBeenCalledWith(stats.course.key);
    await user.selectOptions(within(actions).getByRole('combobox', { name: '狀態' }), 'enrolled');
    expect(handlers.onStatus).toHaveBeenCalledWith(stats.course.key, 'enrolled');
    await user.click(within(actions).getByRole('button', { name: '移出課表' }));
    expect(handlers.onRemove).toHaveBeenCalledWith(stats.course.key);
  });

  test('offers async attendance only when the course allows it', async () => {
    const user = userEvent.setup();
    const handlers = setup();
    await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
    expect(within(screen.getByRole('group', { name: '統計學 的操作' })).queryByRole('button', { name: /非同步/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /遠距課/ }));
    await user.click(within(screen.getByRole('group', { name: '遠距課 的操作' })).getByRole('button', { name: '改為同步上課' }));
    expect(handlers.onAttendance).toHaveBeenCalledWith(remote.course.key, 'sync');
  });

  test('a locked course cannot be removed and says why', async () => {
    const user = userEvent.setup();
    setup();
    await user.click(within(grid()).getByRole('button', { name: /夜間課/ }));
    const actions = screen.getByRole('group', { name: '夜間課 的操作' });
    expect(within(actions).queryByRole('button', { name: '移出課表' })).toBeNull();
    expect(actions).toHaveTextContent('已鎖定，解鎖後才能移出');
  });
});

describe('course panel', () => {
  const statsDetails = rowToCourse(officialRow({ subNum: '900001001', subNam: '統計學', teaNam: '陳合成', subTime: '一234', subClassroom: '綜合210' }), { year: 115, semester: 1 }).course!;
  const otherStats = entry('900001011', '統計學', [{ day: 2, start: 790, end: 960 }]).course;
  const otherDetails = rowToCourse(officialRow({ subNum: '900001011', subNam: '統計學', teaNam: '林合成', subTime: '二D56', subClassroom: '研究200', subGde: '統計二甲' }), { year: 115, semester: 1 }).course!;
  const withDetails = (props: Partial<TimetableProps> = {}) => setup({
    courseOf: (key) => (key === stats.course.key ? statsDetails : key === otherStats.key ? otherDetails : undefined),
    otherSections: (key) => (key === stats.course.key ? [{ ...otherStats, teacher: '林合成' }] : []),
    onSwap: vi.fn(),
    ...props,
  });

  test('shows the teacher, classroom, code, credits and official links of the selected course', async () => {
    const user = userEvent.setup();
    withDetails();
    await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
    const panel = screen.getByRole('group', { name: '統計學 的操作' });
    expect(within(panel).getByRole('heading', { name: '統計學' })).toBeInTheDocument();
    for (const text of ['陳合成', '綜合210', '900001001', '3 學分']) expect(panel).toHaveTextContent(text);
    expect(within(panel).getByRole('link', { name: /課綱/ })).toHaveAttribute('href', expect.stringContaining('newdoc.nccu.edu.tw'));
  });

  test('offers other sections that fit and swaps with one click', async () => {
    const user = userEvent.setup();
    const onSwap = vi.fn();
    withDetails({ onSwap });
    await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
    const swap = screen.getByRole('region', { name: '換一班' });
    expect(swap).toHaveTextContent('林合成');
    expect(swap).toHaveTextContent('週二 D56（13:10–16:00）');
    expect(swap).toHaveTextContent('研究200');
    // 看得出是給哪個班開的，才不會換到別系或研究所的班。
    expect(swap).toHaveTextContent('統計二');
    await user.click(within(swap).getByRole('button', { name: '換這班：林合成 週二 D56' }));
    expect(onSwap).toHaveBeenCalledWith(stats.course.key, otherStats.key);
  });

  // 易用性審查 #7：桌機點課或「換這班」時，面板接在課表下面又捲過去，課表被捲走，看不到換班的結果。
  // 有右欄可放時面板放到右欄，課表不動；捲動只發生在右欄。
  test('on a computer with a side area the panel opens there, so the grid is never scrolled away', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    // 記下每次捲動時，被捲進畫面的元素在不在右欄裡。
    const scrolled: boolean[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(host.contains(this)); });
    try {
      const user = userEvent.setup();
      const onSwap = vi.fn();
      withDetails({ detailsHost: host, onSwap });
      await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
      const panel = screen.getByRole('group', { name: '統計學 的操作' });
      expect(host).toContainElement(panel);
      expect(screen.getByRole('region', { name: '課表' })).not.toContainElement(panel);
      expect(scrolled.length).toBeGreaterThan(0);
      expect(scrolled.every(Boolean)).toBe(true);
      await user.click(within(panel).getByRole('button', { name: '換這班：林合成 週二 D56' }));
      expect(onSwap).toHaveBeenCalledWith(stats.course.key, otherStats.key);
      expect(scrolled.every(Boolean)).toBe(true);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
      host.remove();
    }
  });

  test('without a side area the panel stays under the grid and does not scroll the grid away', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const user = userEvent.setup();
      withDetails();
      await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
      expect(screen.getByRole('region', { name: '課表' })).toContainElement(screen.getByRole('group', { name: '統計學 的操作' }));
      expect(scrolled).not.toHaveBeenCalled();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  test('says when no other section fits, and a locked course cannot be swapped', async () => {
    const user = userEvent.setup();
    withDetails();
    await user.click(within(grid()).getByRole('button', { name: /會計學/ }));
    expect(screen.getByRole('region', { name: '換一班' })).toHaveTextContent('沒有其他不衝堂的同名班');
    await user.click(within(grid()).getByRole('button', { name: /夜間課/ }));
    expect(screen.queryByRole('region', { name: '換一班' })).toBeNull();
  });

  test('tells the page which course is open so floating hints can step aside', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    setup({ onSelect });
    await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
    expect(onSelect).toHaveBeenLastCalledWith(stats.course.key);
    await user.click(screen.getByRole('button', { name: '關閉操作' }));
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  test('clashing cards keep their full title readable', () => {
    setup();
    for (const title of ['統計學', '會計學']) {
      const block = within(grid()).getByRole('button', { name: new RegExp(title) });
      expect(block).toHaveAttribute('title', expect.stringContaining(title));
      expect(block.querySelector('.line-clamp-2')).toBeNull();
    }
  });

  // 審查 a：桌機的面板在右欄，DOM 順序離課表很遠。用鍵盤打開時焦點要跟進面板，Escape 或「關閉操作」回到那門課。
  describe('keyboard and the side panel', () => {
    let host: HTMLDivElement;
    afterEach(() => host?.remove());
    const docked = (props: Partial<TimetableProps> = {}) => {
      host = document.createElement('div');
      document.body.append(host);
      withDetails({ detailsHost: host, ...props });
      return within(grid()).getByRole('button', { name: /統計學/ });
    };

    test('Enter or Space on a course moves focus to the panel title; Escape and the close control return to the course', async () => {
      const user = userEvent.setup();
      const block = docked();
      block.focus();
      await user.keyboard('{Enter}');
      const panel = screen.getByRole('group', { name: '統計學 的操作' });
      expect(host).toContainElement(panel);
      expect(within(panel).getByRole('heading', { name: '統計學' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
      expect(block).toHaveFocus();
      await user.keyboard(' ');
      expect(within(screen.getByRole('group', { name: '統計學 的操作' })).getByRole('heading', { name: '統計學' })).toHaveFocus();
      await user.tab();
      expect(document.activeElement).toHaveAccessibleName('關閉操作');
      await user.keyboard('{Enter}');
      expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
      expect(block).toHaveFocus();
    });

    test('a mouse click opens the panel without pulling focus away from the grid', async () => {
      const user = userEvent.setup();
      const block = docked();
      await user.click(block);
      expect(host).toContainElement(screen.getByRole('group', { name: '統計學 的操作' }));
      expect(block).toHaveFocus();
    });

    // 審查 c：小山佔住右欄時面板看不到。課不能看起來還是選著，下一次點同一門課要把面板叫回來，不是取消選取。
    test('while the side area is covered, the course does not look selected and the next click brings the panel back', async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      host = document.createElement('div');
      document.body.append(host);
      const handlers = { onStartSearch: vi.fn(), onToggleLock: vi.fn(), onStatus: vi.fn(), onAttendance: vi.fn(), onRemove: vi.fn() };
      const view = (detailsHidden: boolean) => <Timetable entries={[stats, accounting]} conflicts={[]} newKeys={new Set()} {...handlers} detailsHost={host} detailsHidden={detailsHidden} onSelect={onSelect} />;
      const { rerender } = render(view(false));
      const block = within(grid()).getByRole('button', { name: /統計學/ });
      await user.click(block);
      expect(block).toHaveAttribute('aria-pressed', 'true');
      rerender(view(true));
      expect(block).toHaveAttribute('aria-pressed', 'false');
      expect(block.className).not.toMatch(/ring-2/);
      onSelect.mockClear();
      await user.click(block);
      // 外層收到「要看這門課」，會把小山收起來、讓面板出來。
      expect(onSelect).toHaveBeenLastCalledWith(stats.course.key);
      expect(onSelect).not.toHaveBeenCalledWith(null);
      rerender(view(false));
      expect(block).toHaveAttribute('aria-pressed', 'true');
      expect(host).toContainElement(screen.getByRole('group', { name: '統計學 的操作' }));
    });
  });

  // 審查（2026-12-13）：用鍵盤打開面板、小山蓋住右欄後，在同一門課再按 Enter，面板回來時焦點也要跟進去。
  test('each keyboard open moves focus into the panel, even for the same course after 小山 covered it', async () => {
    const user = userEvent.setup();
    const host = document.createElement('div');
    document.body.append(host);
    try {
      const handlers = { onStartSearch: vi.fn(), onToggleLock: vi.fn(), onStatus: vi.fn(), onAttendance: vi.fn(), onRemove: vi.fn() };
      const view = (detailsHidden: boolean) => <Timetable entries={[stats, accounting]} conflicts={[]} newKeys={new Set()} {...handlers} detailsHost={host} detailsHidden={detailsHidden} onSelect={vi.fn()} />;
      const { rerender } = render(view(false));
      const block = within(grid()).getByRole('button', { name: /統計學/ });
      block.focus();
      await user.keyboard('{Enter}');
      const heading = within(screen.getByRole('group', { name: '統計學 的操作' })).getByRole('heading', { name: '統計學' });
      expect(heading).toHaveFocus();
      rerender(view(true));
      block.focus();
      await user.keyboard('{Enter}');
      rerender(view(false));
      expect(within(screen.getByRole('group', { name: '統計學 的操作' })).getByRole('heading', { name: '統計學' })).toHaveFocus();
    } finally {
      host.remove();
    }
  });

  // 審查 b：跨過 768px 時外層的 onSelect 換了一個新函式，不能讓舊的 focus 再把關掉的面板打開。
  test('a new onSelect (crossing the phone width) does not reopen a card that was already closed', async () => {
    const user = userEvent.setup();
    const handlers = { onStartSearch: vi.fn(), onToggleLock: vi.fn(), onStatus: vi.fn(), onAttendance: vi.fn(), onRemove: vi.fn() };
    const focus = { key: stats.course.key, nonce: 1 };
    const first = vi.fn();
    const { rerender } = render(<Timetable entries={[stats]} conflicts={[]} newKeys={new Set()} {...handlers} focus={focus} onSelect={first} />);
    expect(screen.getByRole('group', { name: '統計學 的操作' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '關閉操作' }));
    expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
    const second = vi.fn();
    rerender(<Timetable entries={[stats]} conflicts={[]} newKeys={new Set()} {...handlers} focus={focus} onSelect={second} />);
    expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
    expect(second).not.toHaveBeenCalledWith(stats.course.key);
    // 新的 nonce 才是真的要再打開。
    rerender(<Timetable entries={[stats]} conflicts={[]} newKeys={new Set()} {...handlers} focus={{ key: stats.course.key, nonce: 2 }} onSelect={second} />);
    expect(screen.getByRole('group', { name: '統計學 的操作' })).toBeInTheDocument();
    expect(second).toHaveBeenLastCalledWith(stats.course.key);
  });
});

describe('agenda view', () => {
  test('lists meetings by weekday from morning to evening', () => {
    setup();
    const agenda = screen.getByRole('list', { name: '每日行程' });
    const days = within(agenda).getAllByRole('heading').map((heading) => heading.textContent);
    expect(days).toEqual(['週一', '週三']);
    expect(within(agenda).getAllByRole('listitem').map((item) => item.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('統計學'), expect.stringContaining('會計學')]),
    );
  });
});

// 易用性審查第 8 名：手機預設的行程檢視也能從空檔找課，不用先切到方格。
describe('free stretches in the agenda', () => {
  test('lists each weekday with its free stretches between the classes, each with a 找課 button', async () => {
    const onFindStretch = vi.fn();
    setup({ onFindStretch });
    const agenda = screen.getByRole('list', { name: '每日行程' });
    expect(within(agenda).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['週一', '週二', '週三', '週四', '週五']);
    // 週一 2–4 節有課：之後 C–8 節空著（第 1 節只有一節，不列）。
    const monday = within(agenda).getByRole('button', { name: '找課：週一 C–8 節' });
    expect(monday.closest('li')).toHaveTextContent('12:10–18:00');
    expect(within(agenda).getByRole('button', { name: '找課：週二 整天' }).closest('li')).toHaveTextContent('整天沒課');
    await userEvent.setup().click(within(agenda).getByRole('button', { name: '找課：週二 整天' }));
    expect(onFindStretch).toHaveBeenCalledWith(2, expect.objectContaining({ start: 490, end: 1080, codes: ['1', '2', '3', '4', 'C', 'D', '5', '6', '7', '8'] }));
    // 課和空檔照時間排：週一先是統計學，再來才是下午的空檔。
    const mondayItems = within(within(agenda).getAllByRole('listitem')[0]!).getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(mondayItems.findIndex((text) => text.includes('統計學'))).toBeLessThan(mondayItems.findIndex((text) => text.includes('空著')));
  });

  test('with 不要早八 the free stretches start after period 1, so 找課 does not offer an early slot the preferences then hide', async () => {
    const onFindStretch = vi.fn();
    setup({ onFindStretch, noEarly: true });
    const agenda = screen.getByRole('list', { name: '每日行程' });
    await userEvent.setup().click(within(agenda).getByRole('button', { name: '找課：週二 整天' }));
    expect(onFindStretch).toHaveBeenCalledWith(2, expect.objectContaining({ start: 550, codes: ['2', '3', '4', 'C', 'D', '5', '6', '7', '8'] }));
  });

  test('a free day from the preferences is shown as kept free, without a 找課 button', () => {
    setup({ onFindStretch: vi.fn(), freeDays: [5] });
    const agenda = screen.getByRole('list', { name: '每日行程' });
    expect(within(agenda).queryByRole('button', { name: /^找課：週五/ })).toBeNull();
    expect(agenda).toHaveTextContent('依偏好空下來');
  });
});

// 易用性審查 #6b：375px 手機設了系級、標題變長後，「行程／方格」被擠成兩行。切換鈕不換行也不縮，長標題改成截斷。
test('the 行程／方格 toggle keeps to one line and never shrinks next to a long title', () => {
  setup({ lead: <span>很長很長的系級名稱</span> });
  const toggle = screen.getByRole('group', { name: '課表檢視' });
  expect(toggle.className).toMatch(/(^| )shrink-0( |$)/);
  expect(toggle.className).toMatch(/(^| )whitespace-nowrap( |$)/);
});

// 易用性審查 #10：給了 note（手機看備案時和主方案的差別）就放在標題那一列下面。
test('a note is shown under the title row', () => {
  setup({ note: <p>和「主方案」比：課都一樣</p> });
  expect(screen.getByText('和「主方案」比：課都一樣')).toBeInTheDocument();
});

// 2026-12-13 使用者核可：桌機的系級鈕、右側小山與搜課框都已在畫面上，空課表只留一行提示，不再重複三個起點。
test('on a desktop an empty timetable shows one line of hint, without repeating the quick-start buttons', () => {
  render(<Timetable entries={[]} conflicts={[]} newKeys={new Set()} onFocusClass={vi.fn()} onOpenAi={vi.fn()} onStartSearch={vi.fn()} onFindSlot={vi.fn()} onToggleLock={vi.fn()} onStatus={vi.fn()} onAttendance={vi.fn()} onRemove={vi.fn()} />);
  expect(screen.queryByRole('group', { name: '快速開始' })).toBeNull();
  for (const name of ['設系級排必修', '問小山・玩示範', '直接搜課']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByText(/還沒有排任何課/)).toHaveTextContent('還沒有排任何課：在右邊搜課，或點空格找那段時間排得進去的課。');
});

test('on a phone the empty state keeps the three quick-start choices', async () => {
  const { phoneScreen } = await import('../test/phoneScreen.ts');
  const restorePhone = phoneScreen();
  try {
    const user = userEvent.setup();
    const onFocusClass = vi.fn();
    const onOpenAi = vi.fn();
    const onStartSearch = vi.fn();
    render(
      <Timetable
        entries={[]}
        conflicts={[]}
        newKeys={new Set()}
        onFocusClass={onFocusClass}
        onOpenAi={onOpenAi}
        onStartSearch={onStartSearch}
        onToggleLock={vi.fn()}
        onStatus={vi.fn()}
        onAttendance={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    const start = screen.getByRole('group', { name: '快速開始' });
    // 易用性審查 #6c：第一行原本貼著卡片上緣（py-0），上下留和其他卡片一樣的空間。
    expect(start.className).not.toMatch(/(^| )py-0( |$)/);
    expect(start.className).toMatch(/(^| )py-2( |$)/);
    await user.click(within(start).getByRole('button', { name: '設系級排必修' }));
    expect(onFocusClass).toHaveBeenCalledTimes(1);
    await user.click(within(start).getByRole('button', { name: '問小山・玩示範' }));
    expect(onOpenAi).toHaveBeenCalledTimes(1);
    await user.click(within(start).getByRole('button', { name: '直接搜課' }));
    expect(onStartSearch).toHaveBeenCalledTimes(1);
  } finally {
    restorePhone();
  }
});

// 易用性審查第 3 名（2026-11-01）：空課表照樣畫格子，第一門課之前就能點空堂找課；上方為三選一快速開始條。
test('an empty timetable still draws the grid, so a free cell can be clicked before the first course', async () => {
  const onFindSlot = vi.fn();
  render(<Timetable entries={[]} conflicts={[]} newKeys={new Set()} onStartSearch={vi.fn()} onFindSlot={onFindSlot} onToggleLock={vi.fn()} onStatus={vi.fn()} onAttendance={vi.fn()} onRemove={vi.fn()} />);
  const grid = screen.getByRole('grid', { name: '每週課表' });
  await userEvent.setup().click(within(grid).getByRole('button', { name: '找週一 D 節的課' }));
  expect(onFindSlot).toHaveBeenCalledWith(1, 'D');
  expect(screen.getByText(/點空格找那段時間排得進去的課/)).toBeInTheDocument();
  // 手機預設的行程檢視在沒有課時是空的：直接顯示方格，不用先切換。
  expect(screen.queryByRole('group', { name: '課表檢視' })).toBeNull();
});

// 2026-11-18 手機改版（使用者看過對照圖核可）：行程裡「你的課」要比「空堂」重——課是一張卡，寫節次和學分；空堂退成一行淡字。
describe('agenda rows on a phone: classes stand out, free time recedes', () => {
  test('a class row shows start and end on two lines, the title, and its periods and credits', () => {
    setup({ onFindStretch: vi.fn() });
    const agenda = screen.getByRole('list', { name: '每日行程' });
    const row = within(agenda).getByRole('button', { name: /統計學/ });
    expect(row).toHaveAttribute('data-agenda', 'class');
    expect(row).toHaveTextContent('09:10');
    expect(row).toHaveTextContent('12:00');
    expect(row).toHaveTextContent('234 節・3 學分');
  });

  test('a free stretch is one plain line with a text-style 找課, still a full-size touch target', () => {
    setup({ onFindStretch: vi.fn() });
    const agenda = screen.getByRole('list', { name: '每日行程' });
    const free = within(agenda).getByRole('button', { name: '找課：週二 整天' });
    expect(free.closest('li')).toHaveAttribute('data-agenda', 'free');
    expect(free.closest('li')!.className).not.toMatch(/border-dashed/);
    expect(free.className).toMatch(/min-h-11/);
    expect(free).toHaveTextContent('找課');
  });

  test('a clashing class keeps its warning style and says 衝堂', () => {
    setup({ onFindStretch: vi.fn() });
    const agenda = screen.getByRole('list', { name: '每日行程' });
    const clash = within(agenda).getByRole('button', { name: /會計學/ });
    expect(clash.className).toMatch(/course-conflict/);
    expect(clash).toHaveTextContent('衝堂');
  });
});

// 2026-11-18 手機改版（使用者核可的第 11 題）：手機點課表上的課，從底部跳出小卡——先講老師、時間、教室，
// 再給移出／換一班／鎖定三顆；狀態、課號、官方連結收在「更多」。原本是接在課表最下面的一大塊，要捲很遠才看得到。
describe('course sheet on a phone', () => {
  let restore = () => {};
  afterEach(() => restore());
  const statsDetails = rowToCourse(officialRow({ subNum: '900001001', subNam: '統計學', teaNam: '陳合成', subTime: '一234', subClassroom: '綜合210' }), { year: 115, semester: 1 }).course!;
  const otherStats = entry('900001011', '統計學', [{ day: 2, start: 790, end: 960 }]).course;
  const open = async (title: RegExp, props: Partial<TimetableProps> = {}) => {
    const { phoneScreen } = await import('../test/phoneScreen.ts');
    restore = phoneScreen();
    const user = userEvent.setup();
    const handlers = setup({
      courseOf: (key) => (key === stats.course.key ? statsDetails : undefined),
      otherSections: (key) => (key === stats.course.key ? [{ ...otherStats, teacher: '林合成' }] : []),
      onSwap: vi.fn(),
      ...props,
    });
    await user.click(within(grid()).getByRole('button', { name: title }));
    return { user, handlers };
  };

  test('opens as a sheet that leads with teacher, time and classroom, then three actions', async () => {
    const { user, handlers } = await open(/統計學/);
    const sheet = screen.getByRole('group', { name: '統計學 的操作' });
    expect(sheet).toHaveAttribute('data-sheet', 'course');
    expect(within(sheet).getByRole('heading', { name: '統計學' })).toBeInTheDocument();
    expect(within(sheet).getByTestId('course-facts')).toHaveTextContent('陳合成・週一 234（09:10–12:00）・綜合210');
    const actions = within(within(sheet).getByRole('group', { name: '課程操作' })).getAllByRole('button').map((button) => button.textContent);
    expect(actions).toEqual(['移出課表', '換一班', '鎖定']);
    await user.click(within(sheet).getByRole('button', { name: '鎖定' }));
    expect(handlers.onToggleLock).toHaveBeenCalledWith(stats.course.key);
    await user.click(within(sheet).getByRole('button', { name: '移出課表' }));
    expect(handlers.onRemove).toHaveBeenCalledWith(stats.course.key);
  });

  test('狀態, 課號 and the official links wait under 更多', async () => {
    const { user, handlers } = await open(/統計學/);
    const sheet = screen.getByRole('group', { name: '統計學 的操作' });
    expect(within(sheet).queryByRole('combobox', { name: '狀態' })).toBeNull();
    expect(sheet).not.toHaveTextContent('900001001');
    const more = within(sheet).getByRole('button', { name: '更多' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
    await user.selectOptions(within(sheet).getByRole('combobox', { name: '狀態' }), 'enrolled');
    expect(handlers.onStatus).toHaveBeenCalledWith(stats.course.key, 'enrolled');
    expect(sheet).toHaveTextContent('900001001');
    expect(within(sheet).getByRole('link', { name: /課綱/ })).toBeInTheDocument();
    // 上面那一行已經講過老師、時間、教室，這裡不再列一次。
    for (const label of ['教師', '時間', '教室']) expect(within(sheet).queryByText(label)).toBeNull();
  });

  test('換一班 opens the other sections, and 換這班 swaps', async () => {
    const onSwap = vi.fn();
    const { user } = await open(/統計學/, { onSwap });
    const sheet = screen.getByRole('group', { name: '統計學 的操作' });
    expect(within(sheet).queryByRole('region', { name: '換一班' })).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: '換一班' }));
    await user.click(within(within(sheet).getByRole('region', { name: '換一班' })).getByRole('button', { name: '換這班：林合成 週二 D56' }));
    expect(onSwap).toHaveBeenCalledWith(stats.course.key, otherStats.key);
  });

  test('tapping outside the sheet closes it', async () => {
    const onSelect = vi.fn();
    const { user } = await open(/統計學/, { onSelect });
    const backdrop = document.querySelector('[data-sheet-backdrop]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop!);
    expect(screen.queryByRole('group', { name: '統計學 的操作' })).toBeNull();
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  test('a locked course offers only 解鎖 and says why', async () => {
    await open(/夜間課/);
    const sheet = screen.getByRole('group', { name: '夜間課 的操作' });
    expect(within(sheet).queryByRole('button', { name: '移出課表' })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: '換一班' })).toBeNull();
    expect(within(sheet).getByRole('button', { name: '解鎖' })).toBeInTheDocument();
    expect(sheet).toHaveTextContent('已鎖定，解鎖後才能移出或換班');
  });

  test('換一班 lists the classroom without the course code, under a button that shows it is open', async () => {
    const otherDetails = rowToCourse(officialRow({ subNum: '900001011', subNam: '統計學', teaNam: '林合成', subTime: '二D56', subClassroom: '研究200' }), { year: 115, semester: 1 }).course!;
    const { user } = await open(/統計學/, { courseOf: (key) => (key === stats.course.key ? statsDetails : key === otherStats.key ? otherDetails : undefined) });
    const sheet = screen.getByRole('group', { name: '統計學 的操作' });
    const toggle = within(sheet).getByRole('button', { name: '換一班' });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const region = within(sheet).getByRole('region', { name: '換一班' });
    expect(region).toHaveTextContent('研究200');
    expect(region).not.toHaveTextContent('900001011');
    expect(within(region).getByRole('heading', { name: '換一班' }).className).toMatch(/sr-only/);
  });

  test('on a computer the panel stays in the page with everything shown', async () => {
    const user = userEvent.setup();
    setup({ courseOf: (key) => (key === stats.course.key ? statsDetails : undefined) });
    await user.click(within(grid()).getByRole('button', { name: /統計學/ }));
    const panel = screen.getByRole('group', { name: '統計學 的操作' });
    expect(panel).not.toHaveAttribute('data-sheet');
    expect(within(panel).getByRole('combobox', { name: '狀態' })).toBeInTheDocument();
    expect(document.querySelector('[data-sheet-backdrop]')).toBeNull();
  });
});

// 獨立審查：空課表在手機先給方格、加了第一門課後自己跳成行程，學生沒按任何切換畫面卻整個換掉。
// 行程現在會列出每天的空檔和「找課」，空的時候也用行程，前後是同一種畫面。
describe('an empty timetable on a phone', () => {
  let restore = () => {};
  afterEach(() => restore());
  test('starts in the agenda with 找課 on every weekday, and shows the compact quick-start choices', async () => {
    const { phoneScreen } = await import('../test/phoneScreen.ts');
    restore = phoneScreen();
    render(<Timetable entries={[]} conflicts={[]} newKeys={new Set()} onFocusClass={vi.fn()} onOpenAi={vi.fn()} onStartSearch={vi.fn()} onToggleLock={vi.fn()} onStatus={vi.fn()} onAttendance={vi.fn()} onRemove={vi.fn()} onFindSlot={vi.fn()} onFindStretch={vi.fn()} />);
    const agenda = screen.getByRole('list', { name: '每日行程' });
    expect(agenda.className).not.toMatch(/(^| )hidden( |$)/);
    expect(within(agenda).getAllByRole('button', { name: /^找課：週.+整天$/ })).toHaveLength(5);
    expect(within(screen.getByRole('group', { name: '課表檢視' })).getByRole('button', { name: '行程' })).toHaveAttribute('aria-pressed', 'true');
    const hint = screen.getByText(/還沒有排任何課/).closest('p')!;
    expect(hint).toHaveTextContent('還沒有排任何課，快速開始或按下方「找課」：');
    expect(screen.getByRole('button', { name: '直接搜課' }).className).not.toMatch(/btn-primary/);
    expect(screen.getByRole('button', { name: '設系級排必修' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '問小山・玩示範' })).toBeInTheDocument();
  });
});
