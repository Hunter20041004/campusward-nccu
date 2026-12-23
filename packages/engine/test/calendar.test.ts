import { describe, expect, test } from 'vitest';
import fixture1152 from '../../../apps/web/e2e/fixtures/data/calendar/1152.json' with { type: 'json' };
import calendar1152 from '../../../data/calendar/1152.json' with { type: 'json' };
import { activeSeasonPhase, parseSeasonCalendar, pickSeasonCalendar, SELECTION_SYSTEM_URL } from '../src/calendar.ts';

describe('course season calendar', () => {
  const calendar = parseSeasonCalendar(calendar1152);

  test('parses 115-2 official calendar with all six phases and source citations', () => {
    expect(calendar.term).toBe('1152');
    expect(calendar.label).toBe('115-2');
    expect(calendar.phases.map((phase) => phase.id)).toEqual(['prep', 's1', 's1res', 's2', 'res', 'add']);
    calendar.phases.forEach((phase) => {
      expect(phase.source.length).toBeGreaterThan(0);
      expect(phase.label.length).toBeGreaterThan(0);
      expect(phase.officialTasks.length).toBeGreaterThan(0);
    });
  });

  test.each([
    ['2026-12-13', 'prep'],
    ['2026-12-18', 'prep'],
    ['2027-01-11', 'prep'],
    ['2027-01-12', 's1'],
    ['2027-01-13', 's1'],
    ['2027-01-14', 's1res'],
    ['2027-01-17', 's1res'],
    ['2027-01-18', 's2'],
    ['2027-01-20', 's2'],
    ['2027-01-21', 's2'],
    ['2027-01-25', 'res'],
    ['2027-02-14', 'res'],
    ['2027-02-15', 'add'],
    ['2027-02-28', 'add'],
  ] as const)('date %s maps to phase %s', (today, expected) => {
    expect(activeSeasonPhase(calendar, today)).toBe(expected);
  });

  test('pickSeasonCalendar matches active term first, falls back to upcoming active season, and hides when none applies', () => {
    // Exact term match
    const exact = pickSeasonCalendar([calendar], '1152', '2027-01-12');
    expect(exact?.calendar.term).toBe('1152');
    expect(exact?.isUpcomingPreview).toBe(false);

    // Pre-season preview (snapshot is 1151, today is before 1152 ends)
    const preview = pickSeasonCalendar([calendar], '1151', '2026-12-13');
    expect(preview?.calendar.term).toBe('1152');
    expect(preview?.isUpcomingPreview).toBe(true);

    // Future semester with no calendar data → hide timeline
    expect(pickSeasonCalendar([calendar], '1161', '2027-08-01')).toBeNull();
    expect(pickSeasonCalendar([], '1151', '2026-12-13')).toBeNull();
  });

  test('exports the selection system address used by every link', () => {
    expect(SELECTION_SYSTEM_URL).toBe('https://selectcourse.nccu.edu.tw/regcourse/');
  });

  test('the browser-test fixture is the same calendar', () => {
    expect(fixture1152).toEqual(calendar1152);
  });
});

describe('phases that change what to do day by day (steps)', () => {
  const calendar = parseSeasonCalendar(calendar1152);
  const addOn = (today: string) => pickSeasonCalendar([calendar], '1152', today)!.calendar.phases.find(({ id }) => id === 'add')!;

  test.each([
    ['2027-02-18', '加退選和加簽一起進行'],
    ['2027-02-20', '加退選和加簽一起進行'],
    ['2027-02-21', '加簽登記最後一天'],
    ['2027-02-22', '等老師回覆'],
    ['2027-02-26', '等老師回覆'],
    ['2027-02-27', '去按「確認」'],
    ['2027-02-28', '去按「確認」'],
    ['2027-03-03', '確認選課結果'],
  ])('on %s the add phase is titled %s', (today, headline) => {
    expect(addOn(today).headline).toBe(headline);
    expect(activeSeasonPhase(calendar, today)).toBe('add');
  });

  test('before the first step the phase keeps its own overview, and other phases never change', () => {
    const base = calendar.phases.at(-1)!;
    expect(addOn('2027-02-15')).toEqual(base);
    expect(addOn('2026-12-23')).toEqual(base);
    const onConfirmDay = pickSeasonCalendar([calendar], '1152', '2027-02-27')!.calendar;
    expect(onConfirmDay.phases.slice(0, -1)).toEqual(calendar.phases.slice(0, -1));
    // 時程列用的名稱和日期不跟著變。
    expect(addOn('2027-02-27')).toMatchObject({ label: base.label, shortLabel: base.shortLabel, starts: base.starts, ends: base.ends });
  });

  test('the confirm days say what to press, where, and what happens otherwise', () => {
    const { summary, officialTasks } = addOn('2027-02-27');
    expect(summary).toContain('加簽清單');
    expect(summary).toContain('沒按就加不到');
    expect(officialTasks.join('\n')).toContain('退課清單');
  });

  test('any line that says 加簽 or 確認 next to a date range carries the official range', () => {
    const lines = ['2027-02-15', '2027-02-18', '2027-02-21', '2027-02-22', '2027-02-27', '2027-03-03']
      .flatMap((today) => { const phase = addOn(today); return [phase.summary, ...phase.officialTasks]; });
    lines.filter((line) => /「確認」/.test(line) && /\d\/\d+.*[–到].*\d\/\d+/.test(line)).forEach((line) => expect(line).toContain('2/27 09:00–2/28'));
    lines.filter((line) => /：想加簽/.test(line)).forEach((line) => expect(line).toContain('2/18 09:00–2/21'));
  });

  test('steps stay in order without overlapping', () => {
    calendar.phases.forEach(({ steps = [] }) => steps.forEach((step, index) => {
      expect(step.starts <= step.ends).toBe(true);
      if (index) expect(step.starts > steps[index - 1]!.ends).toBe(true);
    }));
  });
});

describe('115-2 official wording', () => {
  const calendar = parseSeasonCalendar(calendar1152);
  const tasksOf = (id: string) => calendar.phases.find((phase) => phase.id === id)!.officialTasks;

  test('the add phase explains 加簽 and lists every date and limit of the online process', () => {
    const text = tasksOf('add').join('\n');
    for (const fact of ['請老師同意讓你加', '加簽清單', '退課清單', '2/18 09:00–2/21', '2/27 09:00–2/28', '「確認」', '10 門', '6 門', '4 門', '3 門', '不能再改', '3/3–3/18']) {
      expect(text).toContain(fact);
    }
    expect(text).not.toMatch(/紙本|簽名|送請/);
  });

  test('dropping a Stage 1 win starts on 1/18 instead of ending there', () => {
    const text = tasksOf('s1res').join('\n');
    expect(text).toContain('1/18 起可以退');
    expect(text).toContain('2/15–2/20');
    expect(JSON.stringify(calendar)).not.toContain('最晚可在 1/18');
  });

  test('delayed graduates are not told they need 10 credits', () => {
    expect(tasksOf('res').join('\n')).toContain('延畢生至少一門課');
  });

  test('side applications are listed last, after the main task', () => {
    for (const id of ['prep', 's1', 's2', 'res', 'add']) {
      const tasks = tasksOf(id);
      expect(tasks.at(-1)).toContain('校際選課');
      expect(tasks.at(-1)).toContain('2/26 17:00');
    }
    for (const id of ['prep', 's1', 's2', 'res']) {
      expect(tasksOf(id).at(-2)).toMatch(/擋.*2\/19 17:00/);
    }
    expect(tasksOf('prep').at(-2)).toContain('1/5');
  });
});

// 加退選 2/20 17:00 結束：2/21 起畫面要收掉找課、等遞補和標記結果，只留當天要做的事。
test('marks the steps after add-drop itself has ended', () => {
  const calendar = parseSeasonCalendar(calendar1152);
  const addOn = (today: string) => pickSeasonCalendar([calendar], '1152', today)!.calendar.phases.find(({ id }) => id === 'add')!;
  expect(['2027-02-15', '2027-02-18', '2027-02-20'].map((today) => addOn(today).closed ?? false)).toEqual([false, false, false]);
  expect(['2027-02-21', '2027-02-22', '2027-02-27', '2027-03-03', '2027-03-19', '2027-05-04', '2027-08-31'].map((today) => addOn(today).closed ?? false)).toEqual(Array(7).fill(true));
  // 選課全部結束後不能退回「加退選」。
  expect(addOn('2027-04-01').headline).toBe('這學期選課結束了');
  expect(addOn('2027-04-01').officialTasks.join()).toContain('4/19 09:00–5/3 17:00');
});
