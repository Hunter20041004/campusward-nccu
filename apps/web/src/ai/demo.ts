import { findClashes, periodsForRange, toScheduleCourse, totalCredits, type Course, type ScheduleCourse, type ScheduleEntry } from '@campusward/engine';
import { openToEveryone } from './localAsk.ts';

const EARLY_PERIODS = new Set(['A', 'B', '1']);

export interface DemoPickOptions {
  freeDays?: readonly number[];
  noEarly?: boolean;
  maximumCredits?: number;
}

export interface DemoClashPick {
  keys: string[];
  clashWith: string;
}

const entryOf = (course: ScheduleCourse): ScheduleEntry => ({
  course,
  item: { key: course.key, locked: false, status: 'planned', attendance: 'sync' },
});

function respectsPreferences(course: ScheduleCourse, freeDays: ReadonlySet<number>, noEarly: boolean): boolean {
  if (freeDays.size && course.meetings.some((meeting) => freeDays.has(meeting.day))) return false;
  if (noEarly && course.meetings.some((meeting) => periodsForRange(meeting.start, meeting.end).some(({ code }) => EARLY_PERIODS.has(code)))) return false;
  return true;
}

function fitsCreditLimit(currentCredits: number, course: ScheduleCourse, maximumCredits: number | undefined): boolean {
  return maximumCredits === undefined || currentCredits + course.credits <= maximumCredits;
}

/**
 * 「看示範」要加的那門課：依官方的通識類別欄位挑（課名幾乎不會寫「通識」），
 * 跳過已排、限定對象、和目前課表衝堂、沒有固定上課時間，以及違反空堂日／不要早八／學分上限的課。找不到回傳 undefined。
 */
export function pickDemoCourse(
  courses: readonly Course[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  entries: readonly ScheduleEntry[],
  options?: DemoPickOptions,
): string | undefined {
  const scheduled = new Set(entries.map(({ course }) => course.key));
  const usedTitles = new Set(entries.map(({ course }) => course.title));
  const freeDays = new Set(options?.freeDays ?? []);
  const noEarly = Boolean(options?.noEarly);
  const currentCredits = totalCredits(entries);
  for (const course of courses) {
    if (!course.official?.generalEducation || !openToEveryone(course)) continue;
    const key = toScheduleCourse(course).key;
    const scheduleCourse = catalog.get(key);
    if (!scheduleCourse || scheduled.has(key) || usedTitles.has(scheduleCourse.title)) continue;
    if (!scheduleCourse.meetings.length) continue;
    if (!respectsPreferences(scheduleCourse, freeDays, noEarly)) continue;
    if (!fitsCreditLimit(currentCredits, scheduleCourse, options?.maximumCredits)) continue;
    if (findClashes(entries, scheduleCourse).length) continue;
    return key;
  }
  return undefined;
}

/**
 * 「試試衝堂攔截」示範：從當下快照動態挑出會觸發衝堂護欄的課程變更。
 * 課表已有課時挑 1 門和現有課表衝堂的課；課表還是空的時候挑 2 門彼此同時段衝堂的課。
 */
export function pickDemoClash(
  courses: readonly Course[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  entries: readonly ScheduleEntry[],
  options?: DemoPickOptions,
): DemoClashPick | undefined {
  const scheduled = new Set(entries.map(({ course }) => course.key));
  const freeDays = new Set(options?.freeDays ?? []);
  const noEarly = Boolean(options?.noEarly);
  const currentCredits = totalCredits(entries);

  if (entries.length > 0) {
    for (const strict of [true, false]) {
      for (const course of courses) {
        const key = toScheduleCourse(course).key;
        const scheduleCourse = catalog.get(key);
        if (!scheduleCourse || scheduled.has(key) || !scheduleCourse.meetings.length) continue;
        if (strict && (!respectsPreferences(scheduleCourse, freeDays, noEarly) || !fitsCreditLimit(currentCredits, scheduleCourse, options?.maximumCredits))) continue;
        const clashes = findClashes(entries, scheduleCourse);
        if (clashes.length && clashes[0]) return { keys: [key], clashWith: clashes[0] };
      }
    }
    return undefined;
  }

  for (const pass of [
    { strictPrefs: true, distinctTitle: true },
    { strictPrefs: false, distinctTitle: true },
    { strictPrefs: false, distinctTitle: false },
  ]) {
    const bySlot = new Map<string, ScheduleCourse[]>();
    for (const course of courses) {
      const key = toScheduleCourse(course).key;
      const scheduleCourse = catalog.get(key);
      if (!scheduleCourse || !scheduleCourse.meetings.length) continue;
      if (pass.strictPrefs && !respectsPreferences(scheduleCourse, freeDays, noEarly)) continue;
      const slots = scheduleCourse.meetings.flatMap((meeting) => periodsForRange(meeting.start, meeting.end).map(({ code }) => `${meeting.day}:${code}`));
      for (const slot of slots) {
        const seen = bySlot.get(slot);
        if (seen) {
          const match = seen.find((other) => (
            other.key !== scheduleCourse.key
            && (!pass.distinctTitle || other.title !== scheduleCourse.title)
            && (!pass.strictPrefs || options?.maximumCredits === undefined || other.credits + scheduleCourse.credits <= options.maximumCredits)
            && findClashes([entryOf(other)], scheduleCourse).length > 0
          ));
          if (match) return { keys: [match.key, scheduleCourse.key], clashWith: match.key };
          seen.push(scheduleCourse);
        } else {
          bySlot.set(slot, [scheduleCourse]);
        }
      }
    }
  }
  return undefined;
}

/**
 * 「試試一次補 2 門」示範：動態挑出多門彼此不衝堂、符合空堂日／不要早八／學分上限且課名不重複的課。
 * 優先挑通識課；若快照規模較小（例如合成資料）通識不夠，再從其他符合條件的課補齊。
 */
export function pickDemoBatch(
  courses: readonly Course[],
  catalog: ReadonlyMap<string, ScheduleCourse>,
  entries: readonly ScheduleEntry[],
  count = 2,
  options?: DemoPickOptions,
): string[] {
  const picked: string[] = [];
  const working: ScheduleEntry[] = [...entries];
  const usedKeys = new Set(entries.map(({ course }) => course.key));
  const usedTitles = new Set(entries.map(({ course }) => course.title));
  const freeDays = new Set(options?.freeDays ?? []);
  const noEarly = Boolean(options?.noEarly);
  let credits = totalCredits(entries);

  for (const generalOnly of [true, false]) {
    for (const course of courses) {
      if (picked.length >= count) return picked;
      if (generalOnly && !course.official?.generalEducation) continue;
      if (!openToEveryone(course)) continue;
      const key = toScheduleCourse(course).key;
      const scheduleCourse = catalog.get(key);
      if (!scheduleCourse || usedKeys.has(key) || usedTitles.has(scheduleCourse.title)) continue;
      if (!scheduleCourse.meetings.length) continue;
      if (!respectsPreferences(scheduleCourse, freeDays, noEarly)) continue;
      if (!fitsCreditLimit(credits, scheduleCourse, options?.maximumCredits)) continue;
      if (findClashes(working, scheduleCourse).length) continue;
      picked.push(key);
      usedKeys.add(key);
      usedTitles.add(scheduleCourse.title);
      working.push(entryOf(scheduleCourse));
      credits += scheduleCourse.credits;
    }
  }
  return picked;
}
