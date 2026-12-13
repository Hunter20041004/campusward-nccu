// 選課季日程：由 data/calendar/<學期>.json 載入，不寫死學期與日期；沒有對應日程時隱藏時程列。

import { z } from 'zod';

export const SEASON_PHASE_IDS = ['prep', 's1', 's1res', 's2', 'res', 'add'] as const;
export type SeasonPhaseId = (typeof SEASON_PHASE_IDS)[number];

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const PhaseSchema = z.object({
  id: z.enum(SEASON_PHASE_IDS),
  label: z.string().min(1),
  shortLabel: z.string().min(1),
  starts: IsoDate,
  ends: IsoDate,
  headline: z.string().min(1),
  summary: z.string().min(1),
  source: z.string().min(1),
  officialTasks: z.array(z.string().min(1)),
}).strict();

const CalendarSchema = z.object({
  term: z.string().regex(/^\d{4}$/),
  label: z.string().min(1),
  document: z.string().min(1),
  url: z.string().min(1),
  verifiedAt: IsoDate,
  startDate: IsoDate,
  endDate: IsoDate,
  phases: z.array(PhaseSchema).min(1),
}).strict();

export type SeasonPhase = z.infer<typeof PhaseSchema>;
export type SeasonCalendar = z.infer<typeof CalendarSchema>;

export function parseSeasonCalendar(json: unknown): SeasonCalendar {
  return CalendarSchema.parse(json);
}

/** 依今天日期（YYYY-MM-DD）判斷目前在選課季的哪一階段。早於開跑日回第一個階段，晚於結束日回最後一個階段。 */
export function activeSeasonPhase(calendar: SeasonCalendar, todayIso: string): SeasonPhaseId {
  const phases = calendar.phases;
  if (!phases.length) return 'prep';
  if (todayIso < phases[0]!.starts) return phases[0]!.id;
  for (let index = phases.length - 1; index >= 0; index -= 1) {
    const phase = phases[index]!;
    if (todayIso >= phase.starts) return phase.id;
  }
  return phases[0]!.id;
}

export interface SelectedCalendar {
  calendar: SeasonCalendar;
  /** 目前快照仍是上一學期（例如下學期課程還沒上線前的試排期）。 */
  isUpcomingPreview: boolean;
}

/**
 * 挑出這學期要顯示的選課季時程：
 * 1. 有對應目前學期代碼的日程檔就直接用；
 * 2. 否則若存在尚未結束的下一個選課季日程（today <= endDate 且學期較新），先用它並標記 isUpcomingPreview；
 * 3. 都沒有（例如未來學期還沒建日程檔）就回傳 null，畫面隱藏時程列。
 */
export function pickSeasonCalendar(
  calendars: readonly SeasonCalendar[],
  activeTerm: string,
  todayIso: string,
): SelectedCalendar | null {
  const exact = calendars.find((calendar) => calendar.term === activeTerm);
  if (exact) return { calendar: exact, isUpcomingPreview: false };
  const upcoming = [...calendars]
    .filter((calendar) => calendar.term > activeTerm && todayIso <= calendar.endDate)
    .sort((first, second) => first.term.localeCompare(second.term))[0];
  return upcoming ? { calendar: upcoming, isUpcomingPreview: true } : null;
}
