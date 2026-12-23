import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  NCCU_PERIODS,
  formatClock,
  formatMeetings,
  formatNccuSchedule,
  gridPlacement,
  parseMeetings,
  periodsForRange,
} from '../src/periods.ts';

// 移植自舊專案 tests/nccu-periods.test.mjs
test('defines the 16 official NCCU periods in display order', () => {
  expect(NCCU_PERIODS.map(({ code }) => code)).toEqual(
    ['A', 'B', '1', '2', '3', '4', 'C', 'D', '5', '6', '7', '8', 'E', 'F', 'G', 'H'],
  );
  expect(NCCU_PERIODS.find(({ code }) => code === 'D')).toEqual({
    code: 'D', start: 790, end: 840, time: '13:10–14:00', special: false,
  });
});

test('converts exact and offset minute ranges to NCCU period codes', () => {
  expect(periodsForRange(790, 960).map(({ code }) => code).join('')).toBe('D56');
  expect(periodsForRange(1110, 1280).map(({ code }) => code).join('')).toBe('EFGH');
});

test('formats a course time with weekday and NCCU codes', () => {
  expect(formatNccuSchedule({ day: 4, start: 790, end: 960 }, ['', '週一', '週二', '週三', '週四'])).toBe('週四 D56');
});

test('can add the clock time of the NCCU periods', () => {
  const labels = ['', '週一', '週二', '週三', '週四'];
  expect(formatNccuSchedule({ day: 1, start: 790, end: 960 }, labels, { clock: true })).toBe('週一 D56（13:10–16:00）');
  expect(formatNccuSchedule({ day: 3, start: 970, end: 1080 }, labels, { clock: true })).toBe('週三 78（16:10–18:00）');
  expect(formatClock(370)).toBe('06:10');
});

test('places a spanning course on the matching grid rows', () => {
  expect(gridPlacement({ day: 4, start: 790, end: 960 })).toEqual({ rowStart: 9, rowSpan: 3, codes: 'D56' });
});

// 新增（計畫 1.1）
describe('parseMeetings', () => {
  test('parses one meeting', () => {
    expect(parseMeetings('四D56')).toEqual([{ day: 4, start: 790, end: 960, label: '四D56' }]);
  });

  test('parses several meetings and Sunday', () => {
    expect(parseMeetings('一34日EF').map(({ day, label }) => ({ day, label }))).toEqual([
      { day: 1, label: '一34' },
      { day: 7, label: '日EF' },
    ]);
  });

  // 115-2 地籍測量及實習：官方寫「三23456」，中間隔著 C、D（12:10–14:00）沒有課。
  test('splits a run of codes that skips periods, so the free time in between stays free', () => {
    expect(parseMeetings('三23456')).toEqual([
      { day: 3, start: 550, end: 720, label: '三234' },
      { day: 3, start: 850, end: 960, label: '三56' },
    ]);
    expect(parseMeetings('四CD78').map(({ label }) => label)).toEqual(['四CD', '四78']);
    expect(parseMeetings('一12C').map(({ label }) => label)).toEqual(['一12', '一C']);
    expect(parseMeetings('一1FG三34').map(({ label }) => label)).toEqual(['一1', '一FG', '三34']);
  });

  test('4, C, D and 5 are consecutive when all of them are written', () => {
    expect(parseMeetings('三234CD56')).toEqual([{ day: 3, start: 550, end: 960, label: '三234CD56' }]);
    expect(parseMeetings('三234D56').map(({ label }) => label)).toEqual(['三234', '三D56']);
  });

  test('covers exactly the periods written, never the ones skipped', () => {
    const codes = fc.subarray(NCCU_PERIODS.map(({ code }) => code), { minLength: 1 });
    fc.assert(fc.property(codes, (written) => {
      const meetings = parseMeetings(`二${written.join('')}`);
      expect(meetings.flatMap(({ start, end }) => periodsForRange(start, end).map(({ code }) => code))).toEqual(written);
      expect(parseMeetings(formatMeetings(meetings))).toEqual(meetings);
    }));
  });

  test('returns no meetings for an empty or unscheduled time', () => {
    expect(parseMeetings('')).toEqual([]);
    expect(parseMeetings('未定')).toEqual([]);
  });
});

describe('formatMeetings', () => {
  test('formats meetings back to the official text', () => {
    expect(formatMeetings([{ day: 2, start: 610, end: 780, label: '' }])).toBe('二34C');
  });

  test('writes a skipped run as separate blocks, each on its own grid rows', () => {
    const meetings = parseMeetings('三23456');
    expect(formatMeetings(meetings)).toBe('三234三56');
    expect(meetings.map((meeting) => gridPlacement(meeting))).toEqual([
      { rowStart: 5, rowSpan: 3, codes: '234' },
      { rowStart: 10, rowSpan: 2, codes: '56' },
    ]);
  });

  test('round-trips any contiguous official period run', () => {
    const run = fc
      .tuple(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 0, max: 15 }), fc.integer({ min: 1, max: 16 }))
      .map(([day, from, length]) => {
        const codes = NCCU_PERIODS.slice(from, Math.min(16, from + length)).map(({ code }) => code).join('');
        return `${'一二三四五六日'[day - 1]}${codes}`;
      });
    fc.assert(fc.property(fc.array(run, { minLength: 1, maxLength: 3 }), (parts) => {
      const text = parts.join('');
      expect(formatMeetings(parseMeetings(text))).toBe(text);
    }));
  });
});
