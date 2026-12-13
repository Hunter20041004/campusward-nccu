import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_INTERNSHIP_SETTINGS, type ScheduleCourse, type ScheduleEntry } from '@campusward/engine';
import { describe, expect, test, vi } from 'vitest';
import { ConditionsPanel, type ConditionsPanelProps } from './ConditionsPanel.tsx';

const restricted: ScheduleCourse = {
  key: '1151:900001001', title: '德國文學概論', credits: 2, itemType: 'course', meetings: [{ day: 2, start: 550, end: 720, label: '' }], events: [],
  delivery: { mode: 'in-person', asyncAllowed: false, defaultAttendance: 'sync' },
  eligibility: { title: '德國文學概論', eligibilityRules: [{ conditionId: 'official-restriction:900001001', conditionLabel: '我是歐文系或雙主修學生', enforcement: 'required', rationale: '僅限歐文系及雙主修學生修讀' }] },
};
const entry: ScheduleEntry = { course: restricted, item: { key: restricted.key, attendance: 'sync', status: 'planned', locked: false } };

function setup(overrides: Partial<ConditionsPanelProps> = {}) {
  const props: ConditionsPanelProps = {
    profile: {},
    courses: [restricted],
    entries: [entry],
    preferences: { freeDays: [], internship: { ...DEFAULT_INTERNSHIP_SETTINGS, fixedDays: {} } },
    onProfile: vi.fn(),
    onPreferences: vi.fn(),
    ...overrides,
  };
  render(<ConditionsPanel {...props} />);
  return props;
}

describe('identity', () => {
  // 易用性審查（2026-11-01）：學制與年級改在課表上方的系級列一次點選，這裡只留加修學系這類少用的設定。
  test('lets the student set the additional major, points to the class bar for class and year, and says AI cannot', async () => {
    const user = userEvent.setup();
    const props = setup({ profile: { level: 'undergrad' } });
    expect(screen.getByText(/AI 不會改這些設定/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '年級' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: '學制' })).toBeNull();
    expect(screen.getByText(/系級與年級在課表上方/)).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: '加修學系' }), 'double');
    expect(props.onProfile).toHaveBeenLastCalledWith({ level: 'undergrad', additionalMajor: 'double' });
  });
});

describe('eligibility conditions', () => {
  test('lists conditions from candidate courses with their effect', () => {
    setup();
    const condition = screen.getByRole('radiogroup', { name: '我是歐文系或雙主修學生' });
    expect(condition).toHaveTextContent('影響 1 門候選課');
    expect(within(condition).getByRole('radio', { name: '還不確定' })).toBeChecked();
  });

  test('records that the student meets or does not meet a condition', async () => {
    const user = userEvent.setup();
    const props = setup({ profile: { conditionIds: ['other'] } });
    await user.click(screen.getByRole('radio', { name: '我符合' }));
    expect(props.onProfile).toHaveBeenLastCalledWith({ conditionIds: ['other', 'official-restriction:900001001'], rejectedConditionIds: [] });
    await user.click(screen.getByRole('radio', { name: '我不符合' }));
    expect(props.onProfile).toHaveBeenLastCalledWith({ conditionIds: ['other'], rejectedConditionIds: ['official-restriction:900001001'] });
  });

  test('hides the eligibility section when no course needs a condition', () => {
    setup({ courses: [] });
    expect(screen.queryByRole('heading', { name: '修課資格' })).toBeNull();
    expect(screen.queryByText('目前候選課沒有需要確認的資格。')).toBeNull();
  });
});

describe('preferences', () => {
  test('toggles free days', async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole('button', { name: '週五空下來' }));
    expect(props.onPreferences).toHaveBeenLastCalledWith({ freeDays: [5] });
  });

  // 2026-12-13 #4：這裡的星期鈕是「這天空著」，和多條件搜尋的「只找這天」長得一樣；上面寫一行看得到的說明。
  test('the weekday buttons say on screen that they keep the day free', () => {
    setup();
    const caption = screen.getByText('想整天空著的日子（這天不排課）');
    const group = screen.getByRole('group', { name: '想整天空著的日子（這天不排課）' });
    expect(group).toHaveAttribute('aria-labelledby', caption.id);
    expect(within(group).getAllByRole('button')).toHaveLength(7);
  });

  test('toggles the no-early preference that every search uses', async () => {
    const user = userEvent.setup();
    const props = setup();
    const noEarly = screen.getByRole('button', { name: /不要早八/ });
    expect(noEarly).toHaveAttribute('aria-pressed', 'false');
    await user.click(noEarly);
    expect(props.onPreferences).toHaveBeenLastCalledWith({ noEarly: true });
    // 2026-11-18：說明縮成一句（原本列出搜課、點空堂找課、本班必修挑班、AI 排課四處）。
    expect(screen.getByText('設一次，之後找課、排課都會避開。')).toBeInTheDocument();
  });

  test('shows how many internship days the timetable leaves', () => {
    setup();
    expect(screen.getByRole('status', { name: '實習空檔' })).toHaveTextContent('可實習 4.5 天');
  });

  test('updates the internship target and rejects an invalid one', async () => {
    const user = userEvent.setup();
    const props = setup();
    const target = screen.getByRole('spinbutton', { name: '每週實習天數' });
    await user.clear(target);
    await user.type(target, '3');
    expect(props.onPreferences).toHaveBeenLastCalledWith({ internship: expect.objectContaining({ targetDays: 3 }) });
    await user.clear(target);
    await user.type(target, '6');
    expect(screen.getByText('每週實習目標必須是 0 到 5 天，並以半天為單位。')).toBeInTheDocument();
  });
});

// 2026-12-13 #15b：全人系統的匯入說明只在「畢業缺口」完整寫一次，條件這裡留匯入鈕和一行指引。
describe('全人系統資料', () => {
  test('points to 畢業缺口 for the import steps instead of repeating them', async () => {
    const user = userEvent.setup();
    const onShowRecordHelp = vi.fn();
    setup({ onRecord: vi.fn(), onShowRecordHelp });
    expect(screen.getByLabelText('上傳全人系統匯出檔')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: '取得全人系統檔案步驟' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '怎麼取得檔案？看「畢業缺口」' }));
    expect(onShowRecordHelp).toHaveBeenCalledTimes(1);
  });

  test('without a 畢業缺口 page to point to, shows the full steps here', () => {
    setup({ onRecord: vi.fn() });
    expect(screen.getByRole('list', { name: '取得全人系統檔案步驟' })).toBeInTheDocument();
  });
});
