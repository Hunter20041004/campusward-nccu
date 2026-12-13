import { render, screen, within } from '@testing-library/react';
import { parseStudentExport } from '@campusward/engine';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import exportJson from '../../../../packages/engine/test/fixtures/synthetic/student-export.json' with { type: 'json' };
import { StudentRecordCard } from './StudentRecordCard.tsx';

const parsed = parseStudentExport(JSON.stringify(exportJson));
if (!parsed.ok) throw new Error('fixture');

test('stops suggesting the identity once the fields the export knows already match', () => {
  const record = { ...parsed.record, suggestedProfile: { level: 'undergrad' as const, additionalMajor: 'none' as const } };
  render(<StudentRecordCard record={record} onRecord={vi.fn()} courses={[]} profile={{ level: 'undergrad', year: 2, additionalMajor: 'none' }} onProfile={vi.fn()} />);
  expect(screen.queryByRole('button', { name: '套用到我的條件' })).not.toBeInTheDocument();
});

test('shows a 3-step guide for downloading exportStudentData.json before a record is imported', () => {
  render(<StudentRecordCard record={null} onRecord={vi.fn()} courses={[]} profile={{}} onProfile={vi.fn()} />);
  const steps = within(screen.getByRole('list', { name: '取得全人系統檔案步驟' })).getAllByRole('listitem');
  expect(steps).toHaveLength(3);
  expect(steps[0]).toHaveTextContent(/全人系統/);
  expect(steps[1]).toHaveTextContent(/exportStudentData\.json/);
  expect(steps[2]).toHaveTextContent(/只在這台裝置/);
  expect(steps[2]).toHaveTextContent(/不送 AI/);
  expect(steps[2]).toHaveTextContent(/刪除原始下載檔/);
});

// 2026-12-13 #15b：條件和畢業缺口都放這張卡；說明只在畢業缺口完整寫一次，另一處換成一行指引。
// 審查 f3-c：那一行仍要說匯入是為了什麼、不含分數；完整步驟只留在畢業缺口。
test('with a pointer, swaps the intro and steps for one line that opens the full guide', async () => {
  const onShowHelp = vi.fn();
  render(<StudentRecordCard record={null} onRecord={vi.fn()} courses={[]} profile={{}} onProfile={vi.fn()} onShowHelp={onShowHelp} />);
  expect(screen.queryByRole('list', { name: '取得全人系統檔案步驟' })).toBeNull();
  const pointer = screen.getByText(/自動標出修過的課和畢業還缺什麼/);
  expect(pointer).toHaveTextContent('只留在這台裝置、不含分數、不送 AI');
  expect(screen.getByLabelText('上傳全人系統匯出檔')).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button', { name: '怎麼取得檔案？看「畢業缺口」' }));
  expect(onShowHelp).toHaveBeenCalledTimes(1);
});

test('once a record is imported the pointer line is gone (nothing left to explain)', () => {
  render(<StudentRecordCard record={parsed.record} onRecord={vi.fn()} courses={[]} profile={{}} onProfile={vi.fn()} onShowHelp={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /怎麼取得檔案/ })).toBeNull();
});
