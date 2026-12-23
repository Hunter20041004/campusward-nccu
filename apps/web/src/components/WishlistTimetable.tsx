import {
  NCCU_PERIODS,
  agendaFreeStretches,
  buildSlotGroups,
  entryAutoEnrollInfo,
  extractPracticeMeetings,
  formatClock,
  isSameSubject,
  occupiedMeetings,
  periodsForRange,
  registrationStage,
  type Conflict,
  type EnrollmentRules,
  type IdentityProfile,
  type Meeting,
  type ScheduleCourse,
  type ScheduleEntry,
  type SeasonPhaseId,
} from '@campusward/engine';
import { CalendarDays, LayoutGrid, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { usePhone } from '../hooks/usePhone.ts';
import { DAY_LABELS } from './labels.ts';

export interface WishlistTimetableProps {
  entries: readonly ScheduleEntry[];
  profile: IdentityProfile;
  rules: EnrollmentRules;
  phase: SeasonPhaseId;
  conflicts: readonly Conflict[];
  termLabel?: string;
  selectedKey?: string | null;
  /** 小山預覽將加入的課：同階段重疊標在原本格子裡，空時段畫成霧藍虛線預覽塊。 */
  previewCourses?: readonly ScheduleCourse[];
  /** 套用小山變更後，短暫閃爍霧藍外框 1.6 秒的課 key。 */
  flashKeys?: ReadonlySet<string>;
  freeDays?: readonly number[];
  noEarly?: boolean;
  lead?: React.ReactNode;
  onSelectSlot: (primaryKey: string) => void;
  onFindSlot?: (day: number, period: string) => void;
  onFindStretch?: (day: number, stretch: { start: number; end: number; codes: readonly string[] }) => void;
}

const DAY_CHARS = ['', '一', '二', '三', '四', '五', '六', '日'];
const CIRCLED = ['②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];
const NO_DAYS: readonly number[] = [];
const NO_PREVIEW: readonly ScheduleCourse[] = [];
const GRID_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
const indexOfPeriod = (code: string) => NCCU_PERIODS.findIndex((period) => period.code === code);

function practiceMeetingsOf(entry: ScheduleEntry): Meeting[] {
  if (entry.item.attendance === 'async') return [];
  return entry.course.restrictionText ? extractPracticeMeetings(entry.course.restrictionText).meetings : [];
}

function visiblePeriods(entries: readonly ScheduleEntry[], preview: readonly ScheduleCourse[]): string[] {
  const meetings: Meeting[] = [
    ...entries.flatMap((entry) => [...occupiedMeetings(entry), ...practiceMeetingsOf(entry)]),
    ...preview.flatMap((course) => course.meetings),
  ];
  const used = meetings
    .flatMap((meeting) => periodsForRange(meeting.start, meeting.end))
    .map(({ code }) => indexOfPeriod(code))
    .filter((index) => index >= 0);
  const first = Math.min(indexOfPeriod('1'), ...used);
  const last = Math.max(indexOfPeriod('8'), ...used);
  return NCCU_PERIODS.slice(first, last + 1).map(({ code }) => code);
}

interface StatusTag {
  label: string;
  tone: 'neutral' | 'got' | 'bad' | 'sug';
}

function isEnglishTaught(course: ScheduleCourse): boolean {
  const lang = course.official?.language ?? '';
  return lang === '英文' || lang.startsWith('英');
}

/** 上學期修過才會自動放好的課要先去選課清單確認，不能直接說不用登記。 */
const fixedLabel = (entry: ScheduleEntry, profile: IdentityProfile) => (entryAutoEnrollInfo(entry, profile).conditional ? '先確認' : '不用登記');

function statusTagsFor(
  entry: ScheduleEntry,
  isFixed: boolean,
  stage: 1 | 2,
  phase: SeasonPhaseId,
  allEntries: readonly ScheduleEntry[],
  profile: IdentityProfile,
): StatusTag[] {
  const out: StatusTag[] = [];
  if (isFixed) {
    out.push({ label: entry.item.status === 'enrolled' ? '已選上' : fixedLabel(entry, profile), tone: entry.item.status === 'enrolled' ? 'got' : 'neutral' });
  } else {
    const res = phase === 'res' || phase === 'add'
      ? entry.item.result
      : (phase === 's1res' || phase === 's2') && stage === 1
        ? entry.item.stage1Result
        : undefined;
    if (res === 'got') {
      out.push({ label: '選上', tone: 'got' });
    } else if (res === 'wait') {
      out.push({ label: '遞補中', tone: 'bad' });
    } else if (res === 'lost') {
      out.push({ label: stage === 1 && (phase === 's1res' || phase === 's2') ? '一階沒上' : '沒上', tone: 'bad' });
    } else if (res === 'dropped') {
      out.push({ label: '不要了', tone: 'neutral' });
    } else {
      const siblingWon = stage === 1 && (phase === 's1res' || phase === 's2')
        && allEntries.some((other) => isSameSubject(other.course, entry.course) && other.item.stage1Result === 'got');
      if (siblingWon) out.push({ label: '已分到另一班', tone: 'neutral' });
      else if ((phase === 's1res' && stage === 1) || phase === 'res' || phase === 'add') out.push({ label: '待確認', tone: 'neutral' });
    }
  }
  if (isEnglishTaught(entry.course)) out.push({ label: '英文班', tone: 'neutral' });
  return out;
}

interface GridBlock {
  id: string;
  kind: 'stack' | 'practice' | 'preview';
  primaryKey: string;
  entries: ScheduleEntry[];
  previewCourse?: ScheduleCourse;
  isFixed: boolean;
  stage: 1 | 2;
  day: number;
  codes: string;
  rowStart: number;
  span: number;
  lane: number;
  lanes: number;
}

interface GridSpot {
  row: number;
  col: number;
  id: string;
}
type GridTargets = readonly (readonly (readonly string[])[])[];
const cellId = (row: number, column: number) => `cell-${row}-${column}`;

function resolveSpot(targets: GridTargets, spot: GridSpot | null): GridSpot | null {
  const list = spot ? targets[spot.row]?.[spot.col] : undefined;
  if (spot && list?.includes(spot.id)) return spot;
  if (spot && list?.length) return { ...spot, id: list[0]! };
  for (const [row, cells] of targets.entries()) {
    for (const [col, ids] of cells.entries()) if (ids.length) return { row, col, id: ids[0]! };
  }
  return null;
}

function moveSpot(targets: GridTargets, { row, col, id }: GridSpot, key: string, ctrl: boolean): GridSpot | null {
  const at = (r: number, c: number) => targets[r]?.[c] ?? [];
  const here = at(row, col);
  const index = here.indexOf(id);
  const columns = targets[0]?.length ?? 0;
  const firstIn = (r: number, from: number, step: number): GridSpot | null => {
    for (let c = from; c >= 0 && c < columns; c += step) {
      const ids = at(r, c);
      if (ids.length) return { row: r, col: c, id: step > 0 ? ids[0]! : ids.at(-1)! };
    }
    return null;
  };
  switch (key) {
    case 'ArrowRight':
      return index >= 0 && index < here.length - 1 ? { row, col, id: here[index + 1]! } : firstIn(row, col + 1, 1);
    case 'ArrowLeft':
      return index > 0 ? { row, col, id: here[index - 1]! } : firstIn(row, col - 1, -1);
    case 'ArrowDown':
    case 'ArrowUp': {
      const step = key === 'ArrowDown' ? 1 : -1;
      for (let r = row + step; r >= 0 && r < targets.length; r += step) {
        const ids = at(r, col);
        if (!ids.length || ids.includes(id)) continue;
        return { row: r, col, id: ids[Math.min(Math.max(index, 0), ids.length - 1)]! };
      }
      return null;
    }
    case 'Home':
      if (!ctrl) return firstIn(row, 0, 1);
      for (let r = 0; r < targets.length; r += 1) {
        const spot = firstIn(r, 0, 1);
        if (spot) return spot;
      }
      return null;
    case 'End':
      if (!ctrl) return firstIn(row, columns - 1, -1);
      for (let r = targets.length - 1; r >= 0; r -= 1) {
        const spot = firstIn(r, columns - 1, -1);
        if (spot) return spot;
      }
      return null;
    default:
      return null;
  }
}

function tagClass(tone: StatusTag['tone'], onRaisedCard = false): string {
  if (tone === 'got') return 'bg-mint-wash text-base-content';
  if (tone === 'bad') return 'bg-coral-wash text-coral-ink';
  if (tone === 'sug') return 'bg-base-100/90 text-mist-ink';
  return onRaisedCard ? 'bg-base-200 text-base-content' : 'bg-base-100/75 text-base-content';
}

function meetingsOverlap(a: readonly Meeting[], b: readonly Meeting[]): boolean {
  return a.some((x) => b.some((y) => x.day === y.day && x.start < y.end && y.start < x.end));
}

export function WishlistTimetable(props: WishlistTimetableProps) {
  const { entries, profile, rules, phase, conflicts, termLabel, selectedKey, flashKeys, onSelectSlot, onFindSlot } = props;
  const previewCourses = props.previewCourses ?? NO_PREVIEW;
  const freeDays = props.freeDays ?? NO_DAYS;
  const phone = usePhone();
  const [chosenMode, setMobileMode] = useState<'agenda' | 'grid'>('agenda');
  const agendaWhenEmpty = phone && Boolean(props.onFindStretch);
  const mobileMode = entries.length === 0 && previewCourses.length === 0 && !agendaWhenEmpty ? 'grid' : chosenMode;

  const analysis = useMemo(
    () => buildSlotGroups(entries, rules, { profile, ...(termLabel ? { termLabel } : {}) }),
    [entries, profile, rules, termLabel],
  );
  const orderIndex = useMemo(
    () => new Map(entries.map((entry, index) => [entry.course.key, index])),
    [entries],
  );
  const wishlistRank = useMemo(
    () => new Map(analysis.wishlistEntries.map((entry, index) => [entry.course.key, index + 1])),
    [analysis.wishlistEntries],
  );
  const conflicted = useMemo(
    () => new Set(conflicts.flatMap(({ courseKeys }) => courseKeys)),
    [conflicts],
  );

  // 把還沒進志願表的預覽課分配給同階段重疊的群組，剩下的當空時段獨立預覽塊。
  const { groupPreview, standalonePreview } = useMemo(() => {
    const existingKeys = new Set(entries.map((e) => e.course.key));
    const fresh = previewCourses.filter((c) => !existingKeys.has(c.key));
    const byGroup = new Map<string, ScheduleCourse>();
    const standalone: ScheduleCourse[] = [];
    for (const course of fresh) {
      const stage = registrationStage(course, rules).stage;
      const hit = analysis.slotGroups.find((group) => group.stage === stage
        && group.entries.some((e) => meetingsOverlap(occupiedMeetings(e), course.meetings)));
      if (hit && !byGroup.has(hit.id)) byGroup.set(hit.id, course);
      else standalone.push(course);
    }
    return { groupPreview: byGroup, standalonePreview: standalone };
  }, [analysis.slotGroups, entries, previewCourses, rules]);

  const periods = useMemo(() => visiblePeriods(entries, previewCourses), [entries, previewCourses]);

  const rawBlocks = useMemo(() => {
    const out: Omit<GridBlock, 'lane' | 'lanes'>[] = [];
    const pushMeetingBlocks = (
      idPrefix: string,
      kind: GridBlock['kind'],
      primaryKey: string,
      groupEntries: ScheduleEntry[],
      isFixed: boolean,
      stage: 1 | 2,
      meetings: readonly Meeting[],
      previewCourse?: ScheduleCourse,
    ) => {
      meetings.forEach((meeting, index) => {
        const slots = periodsForRange(meeting.start, meeting.end).filter(({ code }) => periods.includes(code));
        if (!slots.length) return;
        out.push({
          id: `${idPrefix}-${meeting.day}-${slots[0]!.code}-${index}`,
          kind,
          primaryKey,
          entries: groupEntries,
          ...(previewCourse ? { previewCourse } : {}),
          isFixed,
          stage,
          day: meeting.day,
          codes: slots.map(({ code }) => code).join(''),
          rowStart: periods.indexOf(slots[0]!.code) + 2,
          span: slots.length,
        });
      });
    };

    analysis.fixedEntries.forEach((entry) => {
      const stage = registrationStage(entry.course, rules).stage;
      pushMeetingBlocks(`fixed-${entry.course.key}`, 'stack', entry.course.key, [entry], true, stage, occupiedMeetings(entry));
      const prac = practiceMeetingsOf(entry);
      if (prac.length) pushMeetingBlocks(`prac-${entry.course.key}`, 'practice', entry.course.key, [entry], true, stage, prac);
    });

    analysis.slotGroups.forEach((group) => {
      const primary = group.entries[0]!;
      const preview = groupPreview.get(group.id);
      pushMeetingBlocks(`slot-${group.id}`, 'stack', primary.course.key, group.entries, false, group.stage, occupiedMeetings(primary), preview);
      const prac = practiceMeetingsOf(primary);
      if (prac.length) pushMeetingBlocks(`prac-${primary.course.key}`, 'practice', primary.course.key, group.entries, false, group.stage, prac);
    });

    standalonePreview.forEach((course) => {
      const stage = registrationStage(course, rules).stage;
      pushMeetingBlocks(`preview-${course.key}`, 'preview', course.key, [], false, stage, course.meetings, course);
    });

    return out;
  }, [analysis.fixedEntries, analysis.slotGroups, groupPreview, periods, rules, standalonePreview]);

  const blocks = useMemo<GridBlock[]>(() => rawBlocks.map((block) => {
    const overlapping = rawBlocks.filter(
      (other) => other.day === block.day && other.rowStart < block.rowStart + block.span && block.rowStart < other.rowStart + other.span,
    );
    return { ...block, lane: overlapping.indexOf(block), lanes: overlapping.length };
  }), [rawBlocks]);

  const days = useMemo(() => {
    const used = new Set(blocks.map(({ day }) => day));
    return [1, 2, 3, 4, 5, ...[6, 7].filter((day) => used.has(day))];
  }, [blocks]);

  // 鍵盤 roving tabindex
  const targets = useMemo<GridTargets>(() => {
    const covering = periods.map(() => days.map(() => [] as { id: string; lane: number }[]));
    for (const block of blocks) {
      const col = days.indexOf(block.day);
      if (col < 0) continue;
      for (let row = block.rowStart - 2; row < block.rowStart - 2 + block.span; row += 1) {
        covering[row]?.[col]?.push({ id: block.id, lane: block.lane });
      }
    }
    return covering.map((cells, row) => cells.map((list, column) => (list.length
      ? list.sort((a, b) => a.lane - b.lane).map(({ id }) => id)
      : onFindSlot ? [cellId(row, column)] : [])));
  }, [blocks, days, onFindSlot, periods]);

  const blocksAt = useMemo(() => {
    const map = new Map<string, GridBlock[]>();
    for (const block of blocks) {
      const col = days.indexOf(block.day);
      if (col < 0) continue;
      const key = `${block.rowStart - 2}-${col}`;
      map.set(key, [...(map.get(key) ?? []), block]);
    }
    return map;
  }, [blocks, days]);

  const continued = (row: number, column: number) => !blocksAt.has(`${row}-${column}`)
    && (targets[row]?.[column] ?? []).some((id) => id !== cellId(row, column));
  const rowSpanAt = (row: number, column: number) => Math.max(1, ...(blocksAt.get(`${row}-${column}`) ?? []).map((b) => b.span));

  const navElements = useRef(new Map<string, HTMLElement>());
  const navRef = (id: string) => (element: HTMLElement | null) => {
    if (element) navElements.current.set(id, element);
    else navElements.current.delete(id);
  };
  const [nav, setNavState] = useState<GridSpot | null>(null);
  const navNow = useRef<GridSpot | null>(null);
  const setNav = (next: GridSpot) => {
    navNow.current = next;
    setNavState(next);
  };
  const active = resolveSpot(targets, nav);
  const focusedAt = (spot: GridSpot) => {
    if (navNow.current?.id !== spot.id) setNav(spot);
  };
  const onGridKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!active || !GRID_KEYS.has(event.key)) return;
    if (event.altKey || (event.metaKey && event.key.startsWith('Arrow'))) return;
    event.preventDefault();
    const next = moveSpot(targets, active, event.key, event.ctrlKey || event.metaKey);
    if (!next) return;
    setNav(next);
    navElements.current.get(next.id)?.focus();
  };

  // 手機依星期的行程清單（固定課、時段群組第一志願＋備案、實習、獨立預覽課與空檔）
  const agendaDays = useMemo(() => {
    type AgendaRow =
      | { type: 'group'; start: number; end: number; entries: ScheduleEntry[]; isFixed: boolean; stage: 1 | 2; previewCourse?: ScheduleCourse }
      | { type: 'practice'; start: number; end: number; entry: ScheduleEntry }
      | { type: 'preview'; start: number; end: number; course: ScheduleCourse; stage: 1 | 2 }
      | { type: 'free'; start: number; stretch: { day: number; start: number; end: number; codes: readonly string[]; wholeDay: boolean } };

    const primaryEntries = [...analysis.fixedEntries, ...analysis.slotGroups.map((g) => g.entries[0]!)];
    // 實習時段也算已被佔用，避免手機行程清單把實習那節列成空堂。
    const primaryWithPractice: ScheduleEntry[] = primaryEntries.map((entry) => {
      const prac = practiceMeetingsOf(entry);
      return prac.length
        ? { ...entry, course: { ...entry.course, meetings: [...entry.course.meetings, ...prac] } }
        : entry;
    });
    const stretches = props.onFindStretch
      ? agendaFreeStretches(primaryWithPractice, { skipDays: freeDays, ...(props.noEarly ? { skipPeriods: ['1'] } : {}) })
      : [];

    const usedDays = new Set<number>([1, 2, 3, 4, 5]);
    rawBlocks.forEach((b) => usedDays.add(b.day));
    const orderedDays = [...usedDays].sort((a, b) => a - b);

    return orderedDays.map((day) => {
      const rows: AgendaRow[] = [];
      analysis.fixedEntries.forEach((entry) => {
        const stage = registrationStage(entry.course, rules).stage;
        occupiedMeetings(entry).filter((m) => m.day === day).forEach((m) => {
          rows.push({ type: 'group', start: m.start, end: m.end, entries: [entry], isFixed: true, stage });
        });
        practiceMeetingsOf(entry).filter((m) => m.day === day).forEach((m) => {
          rows.push({ type: 'practice', start: m.start, end: m.end, entry });
        });
      });
      analysis.slotGroups.forEach((group) => {
        const primary = group.entries[0]!;
        const preview = groupPreview.get(group.id);
        occupiedMeetings(primary).filter((m) => m.day === day).forEach((m) => {
          rows.push({
            type: 'group',
            start: m.start,
            end: m.end,
            entries: group.entries,
            isFixed: false,
            stage: group.stage,
            ...(preview ? { previewCourse: preview } : {}),
          });
        });
        practiceMeetingsOf(primary).filter((m) => m.day === day).forEach((m) => {
          rows.push({ type: 'practice', start: m.start, end: m.end, entry: primary });
        });
      });
      standalonePreview.forEach((course) => {
        const stage = registrationStage(course, rules).stage;
        course.meetings.filter((m) => m.day === day).forEach((m) => {
          rows.push({ type: 'preview', start: m.start, end: m.end, course, stage });
        });
      });
      const keptFree = freeDays.includes(day) && rows.length === 0;
      if (!keptFree) {
        stretches.filter((s) => s.day === day).forEach((stretch) => {
          rows.push({ type: 'free', start: stretch.start, stretch });
        });
      }
      rows.sort((a, b) => a.start - b.start);
      return { day, rows, keptFree };
    });
  }, [analysis.fixedEntries, analysis.slotGroups, freeDays, groupPreview, props.noEarly, props.onFindStretch, rawBlocks, rules, standalonePreview]);

  const unscheduled = useMemo(
    () => entries.filter((entry) => occupiedMeetings(entry).length === 0),
    [entries],
  );

  const hasEarlierSibling = (entry: ScheduleEntry) => {
    const myIndex = orderIndex.get(entry.course.key) ?? Infinity;
    return entries.some((other) => isSameSubject(other.course, entry.course) && (orderIndex.get(other.course.key) ?? Infinity) < myIndex);
  };

  return (
    <section aria-labelledby="wishlist-grid-heading" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 max-md:px-1 max-md:py-1">
        <h3 id="wishlist-grid-heading" className="sr-only">每週志願表</h3>
        {props.lead}
        <span className="flex-1" />
        {(entries.length > 0 || previewCourses.length > 0 || agendaWhenEmpty) && (
          <div className="well flex shrink-0 whitespace-nowrap rounded-full p-1 md:hidden" role="group" aria-label="志願表檢視">
            <button
              type="button"
              aria-pressed={mobileMode === 'agenda'}
              className={`flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-bold ${mobileMode === 'agenda' ? 'tab-selected text-mist-ink' : 'text-base-content/80'}`}
              onClick={() => setMobileMode('agenda')}
            >
              <CalendarDays className="size-4" aria-hidden="true" />行程
            </button>
            <button
              type="button"
              aria-pressed={mobileMode === 'grid'}
              className={`flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-bold ${mobileMode === 'grid' ? 'tab-selected text-mist-ink' : 'text-base-content/80'}`}
              onClick={() => setMobileMode('grid')}
            >
              <LayoutGrid className="size-4" aria-hidden="true" />方格
            </button>
          </div>
        )}
      </div>

      {entries.length === 0 && previewCourses.length === 0 && (
        <p className="px-1 py-1 text-sm text-base-content/80">
          {phone
            ? '還沒有排進志願表，可以點下面的「找課」或「小山」，或在下面空檔點「找課」。'
            : onFindSlot
              ? '還沒有排進志願表：在右邊搜課，或點空格找那個時段的課。'
              : '還沒有排進志願表：在右邊搜課。'}
        </p>
      )}

      {/* 桌機與手機「方格」檢視：週一到週五不套 overflow-x-auto，避免 CSS 把 overflow-y 算成 auto 裁切第 7、8 節。 */}
      <div className={`${mobileMode === 'grid' ? '' : 'hidden md:block'} well mt-1 shrink-0 rounded-2xl p-1.5 max-md:p-1 ${days.length > 5 ? 'overflow-x-auto' : ''}`}>
        <div
          ref={(el) => { void el; }}
          role="grid"
          aria-label="每週志願表"
          className={`grid gap-px ${days.length > 5 ? 'min-w-[22rem]' : ''}`}
          style={{
            gridTemplateColumns: `2.75rem repeat(${days.length}, minmax(0, 1fr))`,
            gridTemplateRows: `1.5rem repeat(${periods.length}, minmax(2.15rem, auto))`,
          }}
          onKeyDown={onGridKey}
        >
          <div role="row" className="contents">
            <div role="columnheader" aria-colindex={1} style={{ gridColumnStart: 1, gridRowStart: 1 }}>
              <span className="sr-only">節次</span>
            </div>
            {days.map((day, index) => (
              <div
                key={day}
                role="columnheader"
                aria-colindex={index + 2}
                data-day-header=""
                className="flex items-center justify-center text-sm font-bold"
                style={{ gridColumnStart: index + 2, gridRowStart: 1 }}
              >
                {DAY_CHARS[day]}
              </div>
            ))}
          </div>

          {periods.map((code, row) => {
            const period = NCCU_PERIODS[indexOfPeriod(code)]!;
            return (
              <div key={code} role="row" className="contents">
                <div
                  role="rowheader"
                  aria-colindex={1}
                  data-period={code}
                  className="flex flex-col items-center justify-center border-t border-base-300 text-xs leading-tight"
                  style={{ gridColumnStart: 1, gridRowStart: row + 2 }}
                >
                  <span className="text-sm font-bold leading-none">{code}</span>
                  <span className="tabular text-xs leading-tight text-base-content/70">{formatClock(period.start)}</span>
                </div>

                {days.map((day, column) => {
                  const covered = (targets[row]?.[column] ?? []).some((id) => id !== cellId(row, column));
                  const cellStyle = { gridColumnStart: column + 2, gridRowStart: row + 2 };
                  const id = cellId(row, column);
                  if (continued(row, column)) {
                    return <div key={day} aria-hidden="true" className="border-t border-base-300 bg-base-200/40" style={cellStyle} />;
                  }
                  const rowSpan = rowSpanAt(row, column);
                  return (
                    <div key={day} role="gridcell" aria-colindex={column + 2} {...(rowSpan > 1 ? { 'aria-rowspan': rowSpan } : {})} className="contents">
                      {onFindSlot && !covered ? (
                        <button
                          ref={navRef(id)}
                          type="button"
                          tabIndex={active?.id === id ? 0 : -1}
                          aria-label={`找${DAY_LABELS[day]} ${code} 節的課`}
                          title={`找${DAY_LABELS[day]} ${code} 節的課`}
                          className="cursor-pointer border-t border-base-300 bg-base-200/40 transition-colors duration-150 hover:bg-mint-wash"
                          style={cellStyle}
                          onFocus={() => focusedAt({ row, col: column, id })}
                          onClick={() => onFindSlot(day, code)}
                        />
                      ) : (
                        <div aria-hidden="true" className="border-t border-base-300 bg-base-200/40" style={cellStyle} />
                      )}

                      {(blocksAt.get(`${row}-${column}`) ?? []).map((block) => {
                        const posStyle: React.CSSProperties = {
                          gridColumnStart: column + 2,
                          gridRowStart: block.rowStart,
                          gridRowEnd: `span ${block.span}`,
                          width: `calc(${100 / block.lanes}% - 0.25rem)`,
                          marginLeft: `calc(${(100 / block.lanes) * block.lane}% + 0.125rem)`,
                        };

                        if (block.kind === 'practice') {
                          const primary = block.entries[0]!;
                          return (
                            <button
                              key={block.id}
                              ref={navRef(block.id)}
                              type="button"
                              tabIndex={active?.id === block.id ? 0 : -1}
                              data-practice-block={primary.course.key}
                              title={`${primary.course.title}・實習`}
                              onFocus={() => focusedAt({ row, col: column, id: block.id })}
                              onClick={() => onSelectSlot(primary.course.key)}
                              style={posStyle}
                              className="course-practice relative z-10 m-0.5 flex flex-col items-start justify-start overflow-hidden rounded-lg px-1.5 py-1 text-left text-xs leading-snug"
                            >
                              <span className="line-clamp-2">{primary.course.title}・實習</span>
                            </button>
                          );
                        }

                        if (block.kind === 'preview' && block.previewCourse) {
                          const course = block.previewCourse;
                          return (
                            <div
                              key={block.id}
                              ref={navRef(block.id)}
                              role="note"
                              tabIndex={active?.id === block.id ? 0 : -1}
                              aria-label={`${course.title}，小山建議，${DAY_LABELS[block.day]} ${block.codes} 節`}
                              data-preview-block={course.key}
                              onFocus={() => focusedAt({ row, col: column, id: block.id })}
                              style={posStyle}
                              className="course-apricot relative z-10 m-0.5 flex flex-col items-start justify-start gap-0.5 overflow-hidden rounded-lg px-1.5 py-1 text-left text-xs leading-snug outline-2 outline-dashed outline-mist-ink outline-offset-1"
                            >
                              <span className={`font-bold ${block.span >= 3 ? 'line-clamp-2' : 'line-clamp-1'}`}>{course.title}</span>
                              <span className="inline-flex rounded-full bg-base-100/90 px-1.5 text-xs font-bold text-mist-ink">小山建議</span>
                            </div>
                          );
                        }

                        const primary = block.entries[0]!;
                        const backups = block.entries.slice(1);
                        const isConflict = block.entries.some((e) => conflicted.has(e.course.key));
                        const isSelected = Boolean(selectedKey) && block.entries.some((e) => e.course.key === selectedKey);
                        const isFlashed = Boolean(flashKeys) && block.entries.some((e) => flashKeys!.has(e.course.key));
                        const tags = statusTagsFor(primary, block.isFixed, block.stage, phase, entries, profile);
                        const subParts = [
                          ...(hasEarlierSibling(primary) ? ['另一班・備案'] : []),
                          ...backups.slice(0, 3).map((b, i) => `${CIRCLED[i] ?? '•'} ${b.course.title}`),
                          ...(backups.length > 3 ? [`還有 ${backups.length - 3} 個備案`] : []),
                          ...(block.previewCourse ? [`${CIRCLED[backups.length] ?? '＋'} ＋${block.previewCourse.title}`] : []),
                        ];
                        const toneCls = isConflict
                          ? 'course-conflict'
                          : primary.course.official?.requirementKind === '必修'
                            ? 'course-mist'
                            : 'course-apricot';
                        const srParts = [
                          DAY_LABELS[block.day],
                          `${block.codes} 節`,
                          block.isFixed ? fixedLabel(primary, profile) : block.stage === 1 ? '一階' : '二階',
                          isConflict ? '衝堂' : '',
                          backups.length ? `有 ${backups.length} 個備案` : '',
                        ].filter(Boolean).join('，');

                        return (
                          <button
                            key={block.id}
                            ref={navRef(block.id)}
                            type="button"
                            tabIndex={active?.id === block.id ? 0 : -1}
                            aria-current={isSelected ? 'true' : undefined}
                            data-course-block={primary.course.key}
                            data-course-keys={block.entries.map((entry) => entry.course.key).join(' ')}
                            data-conflict={isConflict ? 'true' : undefined}
                            data-preview={block.previewCourse ? 'true' : undefined}
                            title={primary.course.title}
                            onFocus={() => focusedAt({ row, col: column, id: block.id })}
                            onClick={() => onSelectSlot(primary.course.key)}
                            style={posStyle}
                            className={`relative z-10 m-0.5 flex flex-col items-stretch justify-start gap-0.5 overflow-hidden rounded-lg px-1.5 py-1 text-left text-xs leading-snug transition-shadow duration-150 ${toneCls} ${
                              isSelected ? 'ring-2 ring-mist-ink ring-offset-1' : ''
                            } ${block.previewCourse ? 'outline-2 outline-dashed outline-mist-ink outline-offset-1' : ''} ${
                              isFlashed ? 'wishlist-flash' : ''
                            }`}
                          >
                            <span className={`font-bold ${block.lanes > 1 ? '[overflow-wrap:anywhere]' : block.span >= 3 ? 'line-clamp-2' : 'line-clamp-1'}`}>
                              {primary.course.title}
                            </span>
                            {(tags.length > 0 || block.previewCourse) && (
                              <span className="flex flex-wrap gap-0.5">
                                {tags.map((tag) => (
                                  <span key={tag.label} className={`inline-flex rounded-full px-1.5 text-xs font-bold leading-tight ${tagClass(tag.tone)}`}>
                                    {tag.label}
                                  </span>
                                ))}
                                {block.previewCourse && (
                                  <span className="inline-flex rounded-full bg-base-100/90 px-1.5 text-xs font-bold leading-tight text-mist-ink">
                                    小山建議
                                  </span>
                                )}
                              </span>
                            )}
                            {subParts.length > 0 && (
                              <span className="truncate font-medium">{subParts.join('・')}</span>
                            )}
                            <span className="sr-only">，{srParts}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* 桌機圖例 */}
      <div className="mt-2 hidden flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-base-content/80 md:flex">
        <span className="inline-flex items-center gap-1">
          <i aria-hidden="true" className="course-mist inline-block h-3 w-3.5 rounded-sm" />必修
        </span>
        <span className="inline-flex items-center gap-1">
          <i aria-hidden="true" className="course-apricot inline-block h-3 w-3.5 rounded-sm" />其他
        </span>
        <span className="inline-flex items-center gap-1">
          <i aria-hidden="true" className="course-practice inline-block h-3 w-3.5 rounded-sm" />實習
        </span>
        <span>② ③ 同時段的備案</span>
        <span className="rounded-full border border-base-300 bg-base-100 px-1.5 font-bold">不用登記</span>
        {analysis.fixedEntries.some((entry) => fixedLabel(entry, profile) === '先確認') && (
          <span><span className="rounded-full border border-base-300 bg-base-100 px-1.5 font-bold">先確認</span> 登記前先看選課清單有沒有</span>
        )}
        <span className="rounded-full border border-base-300 bg-base-100 px-1.5 font-bold">待確認</span>
        <span className="rounded-full border border-base-300 bg-base-100 px-1.5 font-bold">英文班</span>
      </div>

      {/* 手機依星期的行程清單（DESIGN.md + 裁判 §3.10） */}
      <ul aria-label="每日志願行程" className={`${mobileMode === 'agenda' ? '' : 'hidden'} mt-1 space-y-2 pb-2 md:hidden`}>
        {agendaDays.map(({ day, rows, keptFree }) => (
          <li key={day}>
            <h4 className="px-1 pt-1.5 pb-1 text-base font-bold">{DAY_LABELS[day]}</h4>
            <ul className="space-y-1.5">
              {keptFree && <li data-agenda="free" className="px-3 text-sm text-base-content/70">依偏好空下來</li>}
              {!keptFree && rows.length === 0 && (
                <li className="px-3 py-1 text-xs text-base-content/70">沒有課</li>
              )}
              {rows.map((row) => {
                if (row.type === 'free') {
                  const { stretch } = row;
                  const span = stretch.codes.length > 1 ? `${stretch.codes[0]}–${stretch.codes.at(-1)}` : stretch.codes[0];
                  const where = stretch.wholeDay ? '整天' : `${span} 節`;
                  return (
                    <li key={`free-${stretch.start}`} data-agenda="free" className="flex min-h-11 items-center gap-2 pl-2 text-sm text-base-content/75">
                      {!stretch.wholeDay && <span className="tabular shrink-0 text-xs">{formatClock(stretch.start)}–{formatClock(stretch.end)}</span>}
                      <span className="flex-1 text-xs">{stretch.wholeDay ? '整天沒課' : `${span} 節空著`}</span>
                      <button
                        type="button"
                        className="flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-bold text-mist-ink"
                        aria-label={`找課：${DAY_LABELS[day]} ${where}`}
                        onClick={() => props.onFindStretch?.(day, stretch)}
                      >
                        <Plus className="size-4" aria-hidden="true" />找課
                      </button>
                    </li>
                  );
                }

                if (row.type === 'practice') {
                  const codes = periodsForRange(row.start, row.end).map(({ code }) => code).join('');
                  return (
                    <li key={`prac-${row.entry.course.key}-${row.start}`}>
                      <button
                        type="button"
                        onClick={() => onSelectSlot(row.entry.course.key)}
                        className="course-practice relative flex min-h-12 w-full items-center justify-between gap-2 rounded-xl py-2 pr-3 pl-4 text-left"
                      >
                        <span aria-hidden="true" className="absolute top-2 bottom-2 left-1.5 w-1 rounded-full bg-primary" />
                        <span className="text-sm font-bold">{row.entry.course.title}・實習</span>
                        <span className="tabular shrink-0 text-xs">{codes} 節・{formatClock(row.start)}–{formatClock(row.end)}</span>
                      </button>
                    </li>
                  );
                }

                if (row.type === 'preview') {
                  const codes = periodsForRange(row.start, row.end).map(({ code }) => code).join('');
                  return (
                    <li key={`prev-${row.course.key}-${row.start}`}>
                      <div className="raised relative flex min-h-14 w-full flex-col gap-1 rounded-xl py-2 pr-3 pl-4 outline-2 outline-dashed outline-mist-ink">
                        <span aria-hidden="true" className="absolute top-2 bottom-2 left-1.5 w-1 rounded-full bg-apricot" />
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-base font-bold">{row.course.title}</span>
                          <span className="tabular shrink-0 text-xs text-base-content/75">{codes} 節・{formatClock(row.start)}–{formatClock(row.end)}</span>
                        </div>
                        <span className="inline-flex w-fit rounded-full bg-base-200 px-2 text-xs font-bold text-mist-ink">小山建議</span>
                      </div>
                    </li>
                  );
                }

                const primary = row.entries[0]!;
                const backups = row.entries.slice(1);
                const codes = periodsForRange(row.start, row.end).map(({ code }) => code).join('');
                const isConflict = row.entries.some((e) => conflicted.has(e.course.key));
                const isSelected = Boolean(selectedKey) && row.entries.some((e) => e.course.key === selectedKey);
                const rankNum = wishlistRank.get(primary.course.key);
                const tags = statusTagsFor(primary, row.isFixed, row.stage, phase, entries, profile);
                const barCls = isConflict
                  ? 'bg-coral-ink'
                  : primary.course.official?.requirementKind === '必修'
                    ? 'bg-primary'
                    : 'bg-apricot';
                const backupLabels = [
                  ...backups.map((b) => b.course.title + (isEnglishTaught(b.course) ? '（英文班）' : '')),
                  ...(row.previewCourse ? [`＋${row.previewCourse.title}（小山建議）`] : []),
                ];

                return (
                  <li key={`grp-${primary.course.key}-${row.start}`}>
                    <button
                      type="button"
                      data-agenda="class"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => onSelectSlot(primary.course.key)}
                      className={`raised relative flex min-h-14 w-full flex-col gap-1 rounded-xl py-2.5 pr-3 pl-4 text-left ${
                        isConflict ? 'course-conflict' : ''
                      } ${isSelected ? 'ring-2 ring-mist-ink' : ''} ${row.previewCourse ? 'outline-2 outline-dashed outline-mist-ink' : ''}`}
                    >
                      <span aria-hidden="true" className={`absolute top-2 bottom-2 left-1.5 w-1 rounded-full ${barCls}`} />
                      <div className="flex w-full items-start justify-between gap-2">
                        <span className="min-w-0 flex-1 text-base font-bold leading-snug">{primary.course.title}</span>
                        <span className="tabular shrink-0 pt-0.5 text-xs text-base-content/75">
                          {codes} 節・{formatClock(row.start)}–{formatClock(row.end)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {!row.isFixed && (
                          <span className="rounded-full bg-base-200 px-2 text-xs font-bold text-base-content">
                            {row.stage === 1 ? '一階' : '二階'}
                          </span>
                        )}
                        {rankNum !== undefined && (
                          <span className="tabular rounded-full bg-base-200 px-2 text-xs font-bold text-mist-ink">
                            第 {rankNum}
                          </span>
                        )}
                        {hasEarlierSibling(primary) && (
                          <span className="rounded-full bg-base-200 px-2 text-xs font-bold text-base-content">另一班</span>
                        )}
                        {isConflict && (
                          <span className="rounded-full bg-coral-wash px-2 text-xs font-bold text-coral-ink">衝堂</span>
                        )}
                        {tags.map((tag) => (
                          <span key={tag.label} className={`rounded-full px-2 text-xs font-bold ${tagClass(tag.tone, true)}`}>
                            {tag.label}
                          </span>
                        ))}
                      </div>
                      {backupLabels.length > 0 && (
                        <span className="text-xs text-base-content/75">備案：{backupLabels.join('、')}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      {unscheduled.length > 0 && (
        <div className="mt-2 border-t border-base-300 pt-2">
          <h4 className="text-sm font-bold">沒有固定時間</h4>
          <ul aria-label="沒有固定時間" className="mt-1.5 flex flex-wrap gap-2">
            {unscheduled.map(({ course, item }) => (
              <li key={course.key}>
                <button
                  type="button"
                  onClick={() => onSelectSlot(course.key)}
                  className="raised flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm"
                >
                  <span className="font-bold">{course.title}</span>
                  <span className="text-xs text-base-content/75">{item.attendance === 'async' ? '非同步' : '時間未定'}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
