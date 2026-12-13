import { describe, expect, test } from 'vitest';
import calendar1152 from '../../../data/calendar/1152.json' with { type: 'json' };
import { activeSeasonPhase, parseSeasonCalendar, pickSeasonCalendar } from '../src/calendar.ts';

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
});
