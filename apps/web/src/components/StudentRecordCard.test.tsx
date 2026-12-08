import { render, screen, within } from '@testing-library/react';
import { parseStudentExport } from '@campusward/engine';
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
