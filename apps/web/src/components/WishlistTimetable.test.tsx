import { parseEnrollmentRules, type ScheduleCourse, type ScheduleEntry } from '@campusward/engine';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import rulesJson from '../../../../data/rules/enrollment-11407.json' with { type: 'json' };
import { phoneScreen } from '../test/phoneScreen.ts';
import { WishlistTimetable } from './WishlistTimetable.tsx';

const RULES = parseEnrollmentRules(rulesJson);

function makeEntry(overrides: Partial<ScheduleCourse> & { key: string; title: string; code: string }, itemOverrides: Partial<ScheduleEntry['item']> = {}): ScheduleEntry {
  const course: ScheduleCourse = {
    credits: 3,
    meetings: [{ day: 4, start: 970, end: 1080 }], // Thu 78
    events: [],
    delivery: { asyncAllowed: false },
    eligibility: { target: {}, notes: [] },
    ...overrides,
  };
  return {
    course,
    item: { key: course.key, locked: false, status: 'planned', attendance: 'sync', ...itemOverrides },
  };
}

describe('WishlistTimetable', () => {
  let restore = () => {};
  afterEach(() => {
    restore();
    restore = () => {};
  });

  test('stacks same-stage backups into one cell without marking them as conflicts', async () => {
    const user = userEvent.setup();
    const onSelectSlot = vi.fn();
    const first = makeEntry({ key: 'a', code: '090121001', title: '風土、生活與產業' });
    const backup = makeEntry({ key: 'b', code: '090106001', title: '健康與生活' });
    const auto = makeEntry(
      { key: 'c', code: '000314071', title: '初級會計學', meetings: [{ day: 2, start: 550, end: 720 }], official: { department: '會計', requirementKind: '必修', enrollmentType: '分派', language: '中文', className: '資管一乙' } },
      { status: 'registered' },
    );

    render(
      <WishlistTimetable
        entries={[auto, first, backup]}
        profile={{ className: '資管一乙', level: 'undergrad', year: 1 }}
        rules={RULES}
        phase="prep"
        conflicts={[]}
        onSelectSlot={onSelectSlot}
      />,
    );

    const grid = screen.getByRole('grid', { name: '每週志願表' });
    const stackedBtn = within(grid).getByRole('button', { name: /風土、生活與產業/ });
    expect(stackedBtn).toHaveTextContent('② 健康與生活');
    expect(stackedBtn).not.toHaveAttribute('data-conflict', 'true');

    const autoBtn = within(grid).getByRole('button', { name: /初級會計學/ });
    expect(autoBtn).toHaveTextContent('不用登記');

    await user.click(stackedBtn);
    expect(onSelectSlot).toHaveBeenCalledWith('a');
  });

  test('renders hatched practice block and AI preview suggestion', () => {
    const prog = makeEntry({
      key: 'p1',
      code: '306049001',
      title: '程式設計一',
      meetings: [{ day: 1, start: 850, end: 960 }],
      restrictionText: '實習課時間：週一 16:10-17:00',
      official: { department: '資管', requirementKind: '必修', enrollmentType: '一般', language: '中文' },
    });
    const ge = makeEntry({ key: 'g1', code: '090121001', title: '風土、生活與產業' });
    const previewBackup: ScheduleCourse = {
      key: 'g2',
      code: '090106001',
      title: '健康與生活',
      credits: 2,
      meetings: [{ day: 4, start: 970, end: 1080 }],
      events: [],
      delivery: { asyncAllowed: false },
      eligibility: { target: {}, notes: [] },
    };

    render(
      <WishlistTimetable
        entries={[prog, ge]}
        profile={{}}
        rules={RULES}
        phase="prep"
        conflicts={[]}
        previewCourses={[previewBackup]}
        onSelectSlot={vi.fn()}
      />,
    );

    const grid = screen.getByRole('grid', { name: '每週志願表' });
    expect(within(grid).getByRole('button', { name: '程式設計一・實習' })).toHaveClass('course-practice');
    const geBtn = within(grid).getByRole('button', { name: /風土、生活與產業/ });
    expect(geBtn).toHaveTextContent('小山建議');
    expect(geBtn).toHaveTextContent('＋健康與生活');
  });

  test('shows phase-appropriate status tags (待確認 / 選上 / 遞補中) and mobile agenda badges', () => {
    restore = phoneScreen();
    const first = makeEntry({ key: 'a', code: '090121001', title: '風土、生活與產業' }, { result: 'got' });
    const second = makeEntry({ key: 'b', code: '090106001', title: '健康與生活' }, { result: 'wait' });

    render(
      <WishlistTimetable
        entries={[first, second]}
        profile={{}}
        rules={RULES}
        phase="res"
        conflicts={[]}
        onSelectSlot={vi.fn()}
      />,
    );

    const agenda = screen.getByRole('list', { name: '每日志願行程' });
    const item = within(agenda).getByRole('button', { name: /風土、生活與產業/ });
    expect(item).toHaveTextContent('二階');
    expect(item).toHaveTextContent('第 1');
    expect(item).toHaveTextContent('選上');
    expect(item).toHaveTextContent('備案：健康與生活');
  });

  test('supports empty cell click to search for that slot', async () => {
    const user = userEvent.setup();
    const onFindSlot = vi.fn();
    render(
      <WishlistTimetable
        entries={[]}
        profile={{}}
        rules={RULES}
        phase="prep"
        conflicts={[]}
        onSelectSlot={vi.fn()}
        onFindSlot={onFindSlot}
      />,
    );
    await user.click(screen.getByRole('button', { name: '找週三 3 節的課' }));
    expect(onFindSlot).toHaveBeenCalledWith(3, '3');
  });
});
