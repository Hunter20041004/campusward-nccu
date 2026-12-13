import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Plan, ScheduleCourse } from '@campusward/engine';
import { describe, expect, test, vi } from 'vitest';
import { PlanBar, PlanDiffLine } from './PlanBar.tsx';

const course = (key: string, credits: number): ScheduleCourse => ({
  key, title: `課${key}`, credits, itemType: 'course', meetings: [], events: [], eligibility: {},
  delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
});
const catalog = new Map([course('a', 3), course('b', 2), course('c', 3)].map((value) => [value.key, value]));
const item = (key: string) => ({ key, attendance: 'sync' as const, status: 'planned' as const, locked: false });
const plans: Plan[] = [
  { id: 'plan-1', name: '主方案', auto: false, items: [item('a'), item('b')] },
  { id: 'plan-2', name: '備案 1', auto: false, items: [item('a'), item('c')] },
  { id: 'plan-3', name: '自動備案 1（改動前）', auto: true, items: [item('a')] },
];

function setup() {
  const handlers = { onSwitch: vi.fn(), onCreate: vi.fn() };
  render(<PlanBar plans={plans} activePlanId="plan-1" credits={5} catalog={catalog} {...handlers} />);
  return handlers;
}

test('shows every plan and marks the active one', () => {
  setup();
  const group = screen.getByRole('group', { name: '方案' });
  expect(within(group).getByRole('button', { name: '主方案' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(group).getByRole('button', { name: '備案 1' })).toHaveAttribute('aria-pressed', 'false');
  expect(within(group).getByRole('button', { name: /自動備案 1/ })).toHaveTextContent('自動');
});

test('switches plans and creates a backup', async () => {
  const user = userEvent.setup();
  const handlers = setup();
  await user.click(screen.getByRole('button', { name: '備案 1' }));
  expect(handlers.onSwitch).toHaveBeenCalledWith('plan-2');
  await user.click(screen.getByRole('button', { name: '另存為新備案' }));
  expect(handlers.onCreate).toHaveBeenCalled();
});

test('shows total credits', () => {
  setup();
  expect(screen.getByText(/共/)).toHaveTextContent('共 5 學分');
});

test('compares the active plan with another plan', async () => {
  const user = userEvent.setup();
  setup();
  await user.selectOptions(screen.getByRole('combobox', { name: '與這個方案比較' }), 'plan-3');
  const result = screen.getByRole('region', { name: '方案比較' });
  expect(result).toHaveTextContent('和「自動備案 1（改動前）」相比');
  expect(result).toHaveTextContent('多了課b');
  expect(result).toHaveTextContent('學分 3 → 5（+2）');
  await user.selectOptions(screen.getByRole('combobox', { name: '與這個方案比較' }), '');
  expect(screen.queryByRole('region', { name: '方案比較' })).toBeNull();
});

// 2026-11-01 易用性審查第 11 名：有兩個方案時自動顯示和主方案的差異，不用先選。
describe('automatic comparison', () => {
  const bar = (activePlanId: string, list: Plan[] = plans) => <PlanBar plans={list} activePlanId={activePlanId} credits={5} catalog={catalog} onSwitch={vi.fn()} onCreate={vi.fn()} />;

  test('a backup is compared with the main plan without any click', () => {
    render(bar('plan-2'));
    const result = screen.getByRole('region', { name: '方案比較' });
    expect(result).toHaveTextContent('和「主方案」相比');
    expect(result).toHaveTextContent('多了課c');
    expect(result).toHaveTextContent('少了課b');
    expect(result).toHaveTextContent('學分 5 → 6（+1）');
    expect(screen.getByRole('combobox', { name: '與這個方案比較' })).toHaveValue('plan-1');
  });

  test('on the main plan it compares with the plan viewed last, or the newest own backup', () => {
    const { rerender } = render(bar('plan-1'));
    expect(screen.getByRole('region', { name: '方案比較' })).toHaveTextContent('和「備案 1」相比');
    expect(screen.getByRole('region', { name: '方案比較' })).toHaveTextContent('學分 6 → 5（-1）');
    rerender(bar('plan-3'));
    rerender(bar('plan-1'));
    expect(screen.getByRole('region', { name: '方案比較' })).toHaveTextContent('和「自動備案 1（改動前）」相比');
  });

  test('says so when the plans have the same courses, and shows nothing with one plan', () => {
    const same: Plan[] = [plans[0]!, { ...plans[1]!, items: plans[0]!.items }];
    const { rerender } = render(bar('plan-2', same));
    expect(screen.getByRole('region', { name: '方案比較' })).toHaveTextContent('課都一樣');
    // 2026-11-18：一樣的時候不再列「學分 19 → 19（+0）」。
    expect(screen.getByRole('region', { name: '方案比較' })).not.toHaveTextContent('→');
    rerender(bar('plan-1', [plans[0]!]));
    expect(screen.queryByRole('region', { name: '方案比較' })).toBeNull();
  });

  test('long differences are shortened', () => {
    const many = new Map([...catalog, ...['d', 'e', 'f', 'g'].map((key) => [key, course(key, 1)] as const)]);
    const list: Plan[] = [plans[0]!, { ...plans[1]!, items: ['c', 'd', 'e', 'f', 'g'].map(item) }];
    render(<PlanBar plans={list} activePlanId="plan-2" credits={7} catalog={many} onSwitch={vi.fn()} onCreate={vi.fn()} />);
    expect(screen.getByRole('region', { name: '方案比較' })).toHaveTextContent('多了課c、課d、課e 等 5 門');
  });
});

// 易用性審查 #10：手機要比備案和主方案得先打開排課工具面板；看備案時直接在課表標題下面用一行講差在哪。
describe('one-line difference from the main plan (phone)', () => {
  test('on a backup it says in one line what differs from the main plan', () => {
    const { container } = render(<PlanDiffLine plans={plans} activePlanId="plan-2" catalog={catalog} />);
    const line = container.querySelector<HTMLElement>('[data-plan-diff]')!;
    expect(line).toHaveTextContent('和「主方案」比：+多了課c，−少了課b，5→6 學分');
    // 還是一行：課名太長就截斷。
    expect(line.querySelector('.truncate')).not.toBeNull();
  });

  // 375px 寬時截掉的不能是學分：學分放在截斷範圍外、不縮小，課名再多也看得到學分的變化。
  test('the credit change is never the part that gets cut off', () => {
    const many = new Map([...catalog, ...['d', 'e', 'f', 'g'].map((key) => [key, course(key, 1)] as const)]);
    const list: Plan[] = [plans[0]!, { ...plans[1]!, items: ['c', 'd', 'e', 'f', 'g'].map(item) }];
    const { container } = render(<PlanDiffLine plans={list} activePlanId="plan-2" catalog={many} />);
    const credits = screen.getByText(/學分/);
    expect(credits).toHaveTextContent('→');
    expect(credits.closest('.truncate')).toBeNull();
    expect(credits.className).toMatch(/shrink-0/);
    expect(container.querySelector('.truncate')).toHaveTextContent('等 5 門');
  });

  test('an automatic backup is compared with the main plan too', () => {
    const { container } = render(<PlanDiffLine plans={plans} activePlanId="plan-3" catalog={catalog} />);
    expect(container.querySelector('[data-plan-diff]')).toHaveTextContent('和「主方案」比：−少了課b，5→3 學分');
  });

  test('says so when the courses are the same', () => {
    const same: Plan[] = [plans[0]!, { ...plans[1]!, items: plans[0]!.items }];
    const { container } = render(<PlanDiffLine plans={same} activePlanId="plan-2" catalog={catalog} />);
    expect(container.querySelector('[data-plan-diff]')).toHaveTextContent('和「主方案」比：課都一樣');
  });

  test('shows nothing on the main plan', () => {
    const { container } = render(<PlanDiffLine plans={plans} activePlanId="plan-1" catalog={catalog} />);
    expect(container).toBeEmptyDOMElement();
  });
});

// 稽核 #11（2026-11-01）：學分旁顯示上下限；沒設定年級時提示並可直接去設定。
test('shows the credit range next to the total when the year is set', () => {
  render(<PlanBar plans={plans} activePlanId="plan-1" credits={13} catalog={catalog} onSwitch={vi.fn()} onCreate={vi.fn()} limits={{ minimum: 12, maximum: 25 }} />);
  expect(screen.getByText(/共/)).toHaveTextContent('共 13 學分（12–25）');
  expect(screen.queryByRole('button', { name: /設定年級/ })).toBeNull();
});

// 2026-11-18 使用者決定：排課排到一半、還沒到下限時先不標紅（剛開始排的人會以為自己做錯）；超過上限照樣標紅。
test('a total still under the minimum is not marked red while planning', () => {
  render(<PlanBar plans={plans} activePlanId="plan-1" credits={5} catalog={catalog} onSwitch={vi.fn()} onCreate={vi.fn()} limits={{ minimum: 12, maximum: 25 }} />);
  const range = screen.getByTitle('學分下限 12、上限 25');
  expect(range).toHaveTextContent('（12–25）');
  expect(range.className).not.toMatch(/coral/);
});

test('marks a total over the maximum', () => {
  render(<PlanBar plans={plans} activePlanId="plan-1" credits={28} catalog={catalog} onSwitch={vi.fn()} onCreate={vi.fn()} limits={{ minimum: 12, maximum: 25 }} />);
  expect(screen.getByTitle('超過學分上限 25 學分').className).toMatch(/coral/);
});

// 2026-11-18 UI/UX 審查：「設定年級後可檢查學分上下限」拿掉。系級列就在正上方，設了年級範圍自然出現；這句在 16 個畫面重複。
test('without a year it just shows the total, with no extra hint to set one', () => {
  render(<PlanBar plans={plans} activePlanId="plan-1" credits={11} catalog={catalog} onSwitch={vi.fn()} onCreate={vi.fn()} />);
  expect(screen.getByText(/共/)).toHaveTextContent('共 11 學分');
  expect(screen.queryByText(/設定年級/)).toBeNull();
});

// 第 11 輪審查：方案多了以後「＋ 備案」被捲動區切掉、也看不出可以左右捲。
describe('many plans', () => {
  test('the 備案 button stays outside the scrolling list of plans, so it is never cut off', () => {
    setup();
    const scroller = screen.getByRole('button', { name: '主方案' }).parentElement!;
    expect(scroller).toHaveAttribute('data-plan-scroll');
    expect(scroller).not.toContainElement(screen.getByRole('button', { name: '另存為新備案' }));
    expect(screen.getByRole('group', { name: '方案' })).toContainElement(screen.getByRole('button', { name: '另存為新備案' }));
  });

  test('when the plans overflow, the list says there is more to the right until scrolled to the end', () => {
    setup();
    const scroller = screen.getByRole('button', { name: '主方案' }).parentElement!;
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 595 });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 560 });
    fireEvent.scroll(scroller);
    expect(scroller).toHaveAttribute('data-more', 'end');
    scroller.scrollLeft = 35;
    fireEvent.scroll(scroller);
    expect(scroller).toHaveAttribute('data-more', 'start');
  });
});
