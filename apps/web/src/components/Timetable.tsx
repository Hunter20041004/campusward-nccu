import { offeringLine } from './offering.ts';
import {
  NCCU_PERIODS,
  agendaFreeStretches,
  buildScheduleAgenda,
  candidateScheduleSummary,
  formatClock,
  occupiedMeetings,
  periodsForRange,
  type Attendance,
  type Conflict,
  type Course,
  type PlanItemStatus,
  type ScheduleCourse,
  type ScheduleEntry,
} from '@campusward/engine';
import { ArrowLeftRight, CalendarDays, ChevronDown, GraduationCap, LayoutGrid, Lock, Plus, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CourseDetails } from './CourseDetails.tsx';
import { DAY_LABELS, formatCredits } from './labels.ts';
import { usePhone } from '../hooks/usePhone.ts';

export interface TimetableProps {
  /** 放在檢視切換鈕左邊的東西（手機的系級・方案・學分摘要）。 */
  lead?: React.ReactNode;
  /** 標題那一列下面的一行說明（手機看備案時，和主方案差在哪）。 */
  note?: React.ReactNode;
  entries: readonly ScheduleEntry[];
  conflicts: readonly Conflict[];
  /** 最近一次修改加入的課，標示「新」。 */
  newKeys: ReadonlySet<string>;
  onStartSearch: () => void;
  /** 空課表快速開始：聚焦到系級輸入框排必修。 */
  onFocusClass?: () => void;
  /** 空課表快速開始：直接打開小山面板玩示範或問答。 */
  onOpenAi?: () => void;
  /** 點空格：找那一天、那一節的課。 */
  onFindSlot?: (day: number, period: string) => void;
  /** 手機行程檢視的空檔「找課」：帶整段空檔（易用性審查第 8 名）。給了才列出空檔。 */
  onFindStretch?: (day: number, stretch: { start: number; end: number; codes: readonly string[] }) => void;
  /** 偏好的空堂日：行程裡寫「依偏好空下來」，不給找課。 */
  freeDays?: readonly number[];
  /** 偏好「不要早八」：行程裡的空檔從第 2 節算起（第 1 節按了找課也會被偏好藏掉）。 */
  noEarly?: boolean;
  onToggleLock: (key: string) => void;
  onStatus: (key: string, status: PlanItemStatus) => void;
  onAttendance: (key: string, attendance: Attendance) => void;
  onRemove: (key: string) => void;
  /** 課表上的課在本學期快照裡的完整資料（老師、教室、課綱連結）；給了就在面板顯示。 */
  courseOf?: (key: string) => Course | undefined;
  /** 「換一班」：同課名、換了不會衝堂的其他班（App 用引擎 findOtherSections 算）。 */
  otherSections?: (key: string) => readonly ScheduleCourse[];
  onSwap?: (fromKey: string, toKey: string) => void;
  /** 打開或關掉某門課的面板：讓小山的提醒泡泡先讓開。 */
  onSelect?: (key: string | null) => void;
  /** 從外面打開某門課的面板（例如沒有金鑰時按小山的衝堂提醒）；nonce 變了就再打開一次。 */
  focus?: { key: string; nonce: number } | null;
  /** 桌機：課程面板放到這個元素裡（右欄）。點課或換班時課表不動，看得到換班的結果；沒給就接在課表下面。手機一律是底部小卡。 */
  detailsHost?: HTMLElement | null;
  /** 桌機：右欄暫時被別的東西佔住（小山開著），面板看不到。這時課不顯示成選著，再點一次是把面板叫回來（onSelect 會再收到這門課），不是取消。 */
  detailsHidden?: boolean;
}

const DAY_CHARS = ['', '一', '二', '三', '四', '五', '六', '日'];
const STATUS_LABELS: Record<PlanItemStatus, string> = { planned: '排入', registered: '已灌檔', enrolled: '已選上' };
const NO_DAYS: readonly number[] = [];
const indexOf = (code: string) => NCCU_PERIODS.findIndex((period) => period.code === code);

/** 固定顯示 1–8 與 C、D；清晨 A、B 或晚上 E–H 有課才連續補上。 */
function visiblePeriods(entries: readonly ScheduleEntry[]): string[] {
  const used = entries.flatMap((entry) => occupiedMeetings(entry).flatMap((meeting) => periodsForRange(meeting.start, meeting.end))).map(({ code }) => indexOf(code));
  const first = Math.min(indexOf('1'), ...used);
  const last = Math.max(indexOf('8'), ...used);
  return NCCU_PERIODS.slice(first, last + 1).map(({ code }) => code);
}

interface Block {
  entry: ScheduleEntry;
  day: number;
  codes: string;
  rowStart: number;
  span: number;
  lane: number;
  lanes: number;
}

function layoutBlocks(entries: readonly ScheduleEntry[], periods: readonly string[]): Block[] {
  const blocks: Omit<Block, 'lane' | 'lanes'>[] = entries.flatMap((entry) => occupiedMeetings(entry).flatMap((meeting) => {
    const slots = periodsForRange(meeting.start, meeting.end).filter(({ code }) => periods.includes(code));
    if (!slots.length) return [];
    return [{ entry, day: meeting.day, codes: slots.map(({ code }) => code).join(''), rowStart: periods.indexOf(slots[0]!.code) + 2, span: slots.length }];
  }));
  // 同一天時間重疊的課並排顯示：貪婪分配欄位。
  return blocks.map((block) => {
    const overlapping = blocks.filter((other) => other.day === block.day && other.rowStart < block.rowStart + block.span && block.rowStart < other.rowStart + other.span);
    return { ...block, lane: overlapping.indexOf(block), lanes: overlapping.length };
  });
}

const sectionSchedule = (course: ScheduleCourse) => candidateScheduleSummary(course, DAY_LABELS);

function SwapSections({ entry, sections, onSwap, detailsOf, compact = false }: { entry: ScheduleEntry; sections: readonly ScheduleCourse[]; onSwap: (fromKey: string, toKey: string) => void; detailsOf: (key: string) => Course | undefined; /** 手機小卡：上面那顆「換一班」已經是標題，這裡不再寫一次；只列教室，不列課號。 */ compact?: boolean }) {
  return (
    <section aria-labelledby={`swap-${entry.course.key}`} className="space-y-1.5">
      <h4 id={`swap-${entry.course.key}`} className={compact ? 'sr-only' : 'flex items-center gap-1.5 text-sm font-bold'}>
        <ArrowLeftRight className="size-4 text-mist-ink" aria-hidden="true" />換一班
      </h4>
      {sections.length === 0 ? (
        <p className="text-sm text-base-content/80">沒有其他不衝堂的同名班。</p>
      ) : (
        <ul className="well divide-y divide-base-300 rounded-2xl px-3">
          {sections.map((section) => {
            const label = `${section.teacher ?? ''} ${sectionSchedule(section)}`.trim();
            return (
              <li key={section.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <div className="min-w-0 flex-1 basis-40 text-sm">
                  <p className="font-bold">{section.teacher || '教師未定'}</p>
                  {(() => {
                    // 開課班級與修課限制：看得出是給哪個班開的，才不會換到不能選的班。
                    const details = detailsOf(section.key);
                    const offering = details ? offeringLine(details) : '';
                    return offering && <p className="text-xs text-base-content/75">{offering}</p>;
                  })()}
                  <p>
                    {candidateScheduleSummary(section, DAY_LABELS, undefined, { clock: true }).split('・').map((part) => {
                      const [codes, clock] = part.split('（');
                      return <span key={part} className="mr-2 inline-block">{codes}{clock && <span className="whitespace-nowrap">（{clock}</span>}</span>;
                    })}
                    <span className="inline-block text-xs text-base-content/75">{[detailsOf(section.key)?.classroom, compact ? '' : section.code].filter(Boolean).join(' · ')}</span>
                  </p>
                </div>
                <button type="button" className="btn btn-sm min-h-11 gap-1" aria-label={`換這班：${label}`} onClick={() => onSwap(entry.course.key, section.key)}>
                  <ArrowLeftRight className="size-4" aria-hidden="true" />換這班
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function CourseActions({ entry, details, sections, onSwap, courseOf, focusTitle = false, focusRequest = 0, docked = false, onToggleLock, onStatus, onAttendance, onRemove, onClose }: {
  entry: ScheduleEntry;
  details: Course | undefined;
  sections: readonly ScheduleCourse[] | undefined;
  onSwap: TimetableProps['onSwap'];
  courseOf: TimetableProps['courseOf'];
  /** 剛換班時把焦點放到新面板的標題，鍵盤與報讀器使用者不會掉到頁面最上方。 */
  focusTitle?: boolean;
  /** 每次用鍵盤打開就加一：同一門課再打開一次（例如小山蓋住右欄後）焦點也會再移進來。 */
  focusRequest?: number;
  /** 桌機放在右欄：捲動只發生在右欄，課表不會被捲走。 */
  docked?: boolean;
  /** 「關閉操作」或 Escape。 */
  onClose: () => void;
} & Pick<TimetableProps, 'onToggleLock' | 'onStatus' | 'onAttendance' | 'onRemove'>) {
  const { course, item } = entry;
  const ref = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const phone = usePhone();
  const [swapOpen, setSwapOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (focusTitle) title.current?.focus();
  }, [focusTitle, focusRequest]);
  // 點課卡後把右欄的面板捲進畫面。接在課表下面時不捲（易用性審查 #7：會把課表捲走）；手機是固定在底部的小卡，不用捲。
  useEffect(() => {
    if (!phone && docked) ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [course.key, docked, phone]);
  const heading = (
    <div className="flex items-start gap-2">
      <h3 ref={title} tabIndex={-1} className="min-w-0 flex-1 break-words pt-2 text-base font-bold leading-snug outline-none">{course.title}</h3>
      <button type="button" className="btn btn-ghost btn-sm min-h-11 min-w-11" aria-label="關閉操作" onClick={onClose}>
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
  const lock = (
    <button type="button" className={`btn btn-sm min-h-11 gap-1 ${phone ? 'flex-1' : ''}`} aria-pressed={item.locked} onClick={() => onToggleLock(course.key)}>
      <Lock className="size-4" aria-hidden="true" />
      {item.locked ? '解鎖' : '鎖定'}
    </button>
  );
  const status = (
    <label className="flex items-center gap-2 text-sm">
      <span>狀態</span>
      <select className="select select-sm min-h-11 w-auto" value={item.status} onChange={(event) => onStatus(course.key, event.target.value as PlanItemStatus)}>
        {(Object.keys(STATUS_LABELS) as PlanItemStatus[]).map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
      </select>
    </label>
  );
  const attendance = course.delivery.asyncAllowed && (
    <button type="button" className="btn btn-sm min-h-11" onClick={() => onAttendance(course.key, item.attendance === 'async' ? 'sync' : 'async')}>
      {item.attendance === 'async' ? '改為同步上課' : '改為非同步上課'}
    </button>
  );
  // Escape 關掉面板（焦點由外層送回那門課）；輸入法選字中的 Escape 不算。
  const closeOnEscape = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.stopPropagation();
    onClose();
  };
  const lockedNote = <span className="text-sm text-base-content/80">已鎖定，解鎖後才能移出或換班</span>;
  const swap = !item.locked && sections && onSwap && <SwapSections entry={entry} sections={sections} onSwap={onSwap} detailsOf={(key) => courseOf?.(key)} compact={phone} />;
  const more = details && <CourseDetails course={details} id={`timetable-details-${course.key}`} withBasics {...(phone ? { omit: ['教師', '時間', '教室'] } : {})} />;

  // 手機：從底部跳出的小卡。先講老師、時間、教室，再給三顆最常用的；狀態、課號、官方連結收在「更多」。
  if (phone) {
    const facts = [details?.teacher ?? course.teacher, candidateScheduleSummary(course, DAY_LABELS, item.attendance, { clock: true }), details?.classroom].filter(Boolean).join('・');
    const moreId = `course-more-${course.key.replace(':', '-')}`;
    return (
      <>
        <div data-sheet-backdrop="" className="fixed inset-0 z-[25] bg-neutral/30" onClick={onClose} />
        <div
          ref={ref}
          role="group"
          aria-label={`${course.title} 的操作`}
          data-sheet="course"
          onKeyDown={closeOnEscape}
          className="sheet-up fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 max-h-[70dvh] space-y-3 overflow-y-auto rounded-t-3xl bg-base-100 px-4 pb-6 pt-2 shadow-[0_-8px_24px_rgb(0_0_0/0.18)]"
        >
          <div>
            {heading}
            <p data-testid="course-facts" className="tabular text-sm leading-snug text-base-content/80">{facts}</p>
          </div>
          <div role="group" aria-label="課程操作" className="flex gap-2">
            {!item.locked && <button type="button" className="btn btn-danger btn-sm min-h-11 flex-1" onClick={() => onRemove(course.key)}>移出課表</button>}
            {!item.locked && sections && onSwap && (
              <button type="button" className={`btn btn-sm min-h-11 flex-1 gap-1 ${swapOpen ? 'tab-selected text-mist-ink' : ''}`} aria-expanded={swapOpen} onClick={() => setSwapOpen(!swapOpen)}>
                <ArrowLeftRight className="size-4" aria-hidden="true" />換一班
              </button>
            )}
            {lock}
          </div>
          {item.locked && <p>{lockedNote}</p>}
          {swapOpen && swap}
          <div>
            <button type="button" className="btn btn-ghost btn-sm -ml-2 min-h-11 gap-1 px-2 text-mist-ink" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen(!moreOpen)}>
              更多
              <ChevronDown className={`size-4 ${moreOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {moreOpen && (
              <div id={moreId} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">{status}{attendance}</div>
                {more}
              </div>
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <div ref={ref} role="group" aria-label={`${course.title} 的操作`} onKeyDown={closeOnEscape} className={`raised ${docked ? 'mb-4' : 'mt-3'} scroll-mt-24 scroll-mb-44 space-y-3 rounded-2xl px-4 py-3 max-md:mx-3 md:scroll-mb-6`}>
      {heading}
      <div className="flex flex-wrap items-center gap-2">
        {lock}
        {status}
        {attendance}
        {item.locked ? lockedNote : <button type="button" className="btn btn-danger btn-sm min-h-11" onClick={() => onRemove(course.key)}>移出課表</button>}
      </div>
      {swap}
      {more}
    </div>
  );
}

/**
 * 空課表的起點。手機：三選一起點條（系級與小山收在別處）。
 * 桌機（2026-12-13 使用者核可）：系級鈕、右側小山與搜課框都已在畫面上，只留一行提示，不重複三顆按鈕。
 */
function EmptyHint({ onStartSearch, onFocusClass, onOpenAi, canFindSlot, phone = false, agenda = false }: Pick<TimetableProps, 'onStartSearch' | 'onFocusClass' | 'onOpenAi'> & { canFindSlot: boolean; phone?: boolean; agenda?: boolean }) {
  if (!phone) {
    return (
      <p className="px-1 py-1 text-sm text-base-content/80">
        {canFindSlot ? '還沒有排任何課：在右邊搜課，或點空格找那段時間排得進去的課。' : '還沒有排任何課：在右邊搜課。'}
      </p>
    );
  }
  return (
    <div
      role="group"
      aria-label="快速開始"
      className="well flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl px-2.5 py-2 text-xs max-md:mx-3 max-md:mt-2 max-md:mb-1"
    >
      <p className="font-semibold text-base-content/80">
        {agenda ? '還沒有排任何課，快速開始或按下方「找課」：' : canFindSlot ? '還沒有排任何課，快速開始或點空格找課：' : '還沒有排任何課，快速開始：'}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {onFocusClass && (
          <button type="button" className="btn btn-sm min-h-11 gap-1 px-2.5 text-xs" onClick={onFocusClass}>
            <GraduationCap className="size-3.5 text-mist-ink" aria-hidden="true" />
            設系級排必修
          </button>
        )}
        {onOpenAi && (
          <button type="button" className="btn btn-sm min-h-11 gap-1 px-2.5 text-xs" onClick={onOpenAi}>
            <Sparkles className="size-3.5 text-mist-ink" aria-hidden="true" />
            問小山・玩示範
          </button>
        )}
        <button type="button" className="btn btn-sm min-h-11 gap-1 px-2.5 text-xs" onClick={onStartSearch}>
          <Search className="size-3.5" aria-hidden="true" />
          直接搜課
        </button>
      </div>
    </div>
  );
}

const blockId = (block: Block) => `${block.entry.course.key}-${block.day}-${block.rowStart}`;
const cellId = (row: number, column: number) => `cell-${row}-${column}`;

/** 鍵盤停在課表的哪裡：第幾節（row）、星期幾那一欄（col），以及那一格上的哪一個（空格或某門課）。 */
interface GridSpot {
  row: number;
  col: number;
  id: string;
}
type GridTargets = readonly (readonly (readonly string[])[])[];
const GRID_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

/** 記住的那一格還在就用它；課被移走了就用同一格上的第一個；都沒有就從左上角第一個可以停的開始。 */
function resolveSpot(targets: GridTargets, spot: GridSpot | null): GridSpot | null {
  const list = spot ? targets[spot.row]?.[spot.col] : undefined;
  if (spot && list?.includes(spot.id)) return spot;
  if (spot && list?.length) return { ...spot, id: list[0]! };
  for (const [row, cells] of targets.entries()) {
    for (const [col, ids] of cells.entries()) if (ids.length) return { row, col, id: ids[0]! };
  }
  return null;
}

/** 方向鍵：左右換一天（並排的兩門課先在彼此之間換），上下換一節（同一門課佔好幾節就直接跳過），Home／End 到這一節的第一天／最後一天（加 Ctrl 到整張表的頭尾）。到邊緣就停住，不繞回去。 */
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

export function Timetable(props: TimetableProps) {
  const { entries, conflicts, newKeys } = props;
  const [selected, setSelectedState] = useState<string | null>(null);
  const [swappedTo, setSwappedTo] = useState<string | null>(null);
  const phone = usePhone();
  // 外層的 onSelect 可能每次換一個新函式（例：跨過手機與桌機的寬度）；用 ref 拿最新的，下面的 effect 才不會因此重跑、把關掉的面板又打開。
  const onSelectRef = useRef(props.onSelect);
  useEffect(() => {
    onSelectRef.current = props.onSelect;
  });
  // 用鍵盤（或報讀器）打開面板時：焦點移到面板標題；關掉時回到打開它的那門課。
  // nonce：同一門課再用鍵盤打開一次也是新的要求（審查 2026-12-13：小山蓋住右欄後再按 Enter）。
  const [focusOnOpen, setFocusOnOpen] = useState<{ key: string; nonce: number } | null>(null);
  const opener = useRef<{ element: HTMLElement; keyboard: boolean } | null>(null);
  const setSelected = (key: string | null) => {
    setSelectedState(key);
    if (key === null) setFocusOnOpen(null);
    onSelectRef.current?.(key);
  };
  /** 點課卡、行程或「沒有固定時間」的課。detail 為 0 表示不是滑鼠點的（Enter、空白鍵或報讀器）。 */
  const openFrom = (key: string, event: React.MouseEvent<HTMLElement>) => {
    const keyboard = event.detail === 0;
    opener.current = { element: event.currentTarget, keyboard };
    setFocusOnOpen((current) => (keyboard ? { key, nonce: (current?.nonce ?? 0) + 1 } : null));
    setSelected(key);
  };
  const closePanel = () => {
    setSelected(null);
    const from = opener.current;
    opener.current = null;
    if (from?.element.isConnected) from.element.focus(from.keyboard ? undefined : { preventScroll: true });
  };
  const focus = props.focus;
  useEffect(() => {
    if (!focus) return;
    setSelectedState(focus.key);
    onSelectRef.current?.(focus.key);
  }, [focus]);
  // 面板關掉（例如課被移出、換班）時也告訴外層。
  const selectedEntry = entries.find(({ course }) => course.key === selected);
  useEffect(() => {
    if (selected && !selectedEntry) onSelectRef.current?.(null);
  }, [selected, selectedEntry]);
  // 右欄被佔住時，面板看不到：課不顯示成選著。
  const shownSelected = !phone && props.detailsHost && props.detailsHidden ? null : selected;
  const [chosenMode, setMobileMode] = useState<'agenda' | 'grid'>('agenda');
  // 沒有課時：手機的行程會列出每天的空檔和「找課」，所以照樣用行程（加了第一門課後畫面不會自己換一種）；
  // 沒有空檔找課的地方（或桌機）行程是空的，才直接顯示方格。
  const agendaWhenEmpty = phone && Boolean(props.onFindStretch);
  const mobileMode = entries.length === 0 && !agendaWhenEmpty ? 'grid' : chosenMode;
  const periods = useMemo(() => visiblePeriods(entries), [entries]);
  const blocks = useMemo(() => layoutBlocks(entries, periods), [entries, periods]);
  const days = useMemo(() => {
    const used = new Set(blocks.map(({ day }) => day));
    return [1, 2, 3, 4, 5, ...[6, 7].filter((day) => used.has(day))];
  }, [blocks]);
  const conflicted = useMemo(() => new Set(conflicts.flatMap(({ courseKeys }) => courseKeys)), [conflicts]);
  const agenda = useMemo(() => buildScheduleAgenda(entries), [entries]);
  const unscheduled = entries.filter((entry) => occupiedMeetings(entry).length === 0);
  // 行程裡穿插空檔：週一到週五每天都列，課和空檔照時間排；偏好的空堂日只寫一句。
  const freeDays = props.freeDays ?? NO_DAYS;
  const agendaDays = useMemo(() => {
    const byDay = new Map(agenda.days.map(({ day, items }) => [day, items]));
    if (!props.onFindStretch) return agenda.days.map(({ day, items }) => ({ day, rows: items.map((item) => ({ type: 'course' as const, item })), keptFree: false }));
    const stretches = agendaFreeStretches(entries, { skipDays: freeDays, ...(props.noEarly ? { skipPeriods: ['1'] } : {}) });
    const days = [...new Set([1, 2, 3, 4, 5, ...byDay.keys()])].sort((first, second) => first - second);
    return days.map((day) => {
      const items = byDay.get(day) ?? [];
      const keptFree = freeDays.includes(day) && items.length === 0;
      const rows = [
        ...items.map((item) => ({ type: 'course' as const, item, start: item.start })),
        ...stretches.filter((stretch) => stretch.day === day).map((stretch) => ({ type: 'free' as const, stretch, start: stretch.start })),
      ].sort((first, second) => first.start - second.start);
      return { day, rows, keptFree };
    });
  }, [agenda.days, entries, freeDays, props.noEarly, props.onFindStretch]);

  // 鍵盤：整張課表一個 Tab 停留點（roving tabindex）。每一格（節次 × 星期）可以停的地方：蓋在上面的課（並排時由左到右），沒有課就是空格本身。
  const targets = useMemo(() => {
    const covering = periods.map(() => days.map(() => [] as { id: string; lane: number }[]));
    for (const block of blocks) {
      const column = days.indexOf(block.day);
      for (let row = block.rowStart - 2; row < block.rowStart - 2 + block.span; row += 1) covering[row]?.[column]?.push({ id: blockId(block), lane: block.lane });
    }
    return covering.map((cells, row) => cells.map((list, column) => (list.length
      ? list.sort((first, second) => first.lane - second.lane).map(({ id }) => id)
      : props.onFindSlot ? [cellId(row, column)] : [])));
  }, [blocks, days, periods, props.onFindSlot]);
  const blocksAt = useMemo(() => {
    const map = new Map<string, Block[]>();
    for (const block of blocks) {
      const at = `${block.rowStart - 2}-${days.indexOf(block.day)}`;
      map.set(at, [...(map.get(at) ?? []), block]);
    }
    return map;
  }, [blocks, days]);
  // 被前面幾節開始的課蓋住、這一節自己又沒有課開始的格子：不算一格（報讀器不會讀到空格），由上面那一格用 aria-rowspan 跨過來。
  const continued = (row: number, column: number) => !blocksAt.has(`${row}-${column}`) && (targets[row]?.[column] ?? []).some((id) => id !== cellId(row, column));
  // 這一格要跨幾節：照從這一節開始的課自己佔的節數（衝堂時另一門課從中間開始，也不會把前一門截短，審查 2026-12-13 N1）；沒有課開始的空格只佔一節。
  const rowSpanAt = (row: number, column: number) => Math.max(1, ...(blocksAt.get(`${row}-${column}`) ?? []).map((block) => block.span));
  const gridRef = useRef<HTMLDivElement>(null);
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
  // 滑鼠點或 Tab 進來時記住停在哪一格；方向鍵移動時已經先記好（多節的課記住是從哪一節進來的）。
  const focusedAt = (spot: GridSpot) => {
    if (navNow.current?.id !== spot.id) setNav(spot);
  };
  const onGridKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!active || !GRID_KEYS.has(event.key)) return;
    // Alt＋方向鍵、Cmd＋方向鍵（Mac 的上一頁／下一頁、行首行尾）留給瀏覽器，不攔（審查 2026-12-13 S1）。Cmd＋Home／End 仍是跳到表頭表尾。
    if (event.altKey || (event.metaKey && event.key.startsWith('Arrow'))) return;
    event.preventDefault();
    const next = moveSpot(targets, active, event.key, event.ctrlKey || event.metaKey);
    if (!next) return;
    setNav(next);
    navElements.current.get(next.id)?.focus();
  };

  // 名稱由看得到的文字組成（WCAG 2.5.3），星期與衝堂、鎖定等狀態以只給螢幕閱讀器的文字接在後面。
  const blockExtra = (block: Block) => [
    DAY_LABELS[block.day],
    conflicted.has(block.entry.course.key) ? '衝堂' : '',
    block.entry.item.locked ? '已鎖定' : '',
  ].filter(Boolean).join('，');

  return (
    <section aria-labelledby="timetable-heading" className="flex flex-col">
      {/* 手機：這一列是白底的摘要列（系級、方案、學分在左，行程／方格在右），貼齊螢幕。 */}
      <div className="flex items-center gap-2 max-md:bg-base-100 max-md:px-3 max-md:py-1.5">
        <h2 id="timetable-heading" className="sr-only">課表</h2>
        {props.lead}
        <span className="flex-1" />
        {(entries.length > 0 || agendaWhenEmpty) && (
          // 不換行、不縮：手機上標題變長時改由標題截斷（易用性審查 #6b）。
          <div className="well flex shrink-0 whitespace-nowrap rounded-full p-1 md:hidden" role="group" aria-label="課表檢視">
            <button type="button" aria-pressed={mobileMode === 'agenda'} className={`flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-bold ${mobileMode === 'agenda' ? 'tab-selected text-mist-ink' : 'text-base-content/80'}`} onClick={() => setMobileMode('agenda')}>
              <CalendarDays className="size-4" aria-hidden="true" />行程
            </button>
            <button type="button" aria-pressed={mobileMode === 'grid'} className={`flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-bold ${mobileMode === 'grid' ? 'tab-selected text-mist-ink' : 'text-base-content/80'}`} onClick={() => setMobileMode('grid')}>
              <LayoutGrid className="size-4" aria-hidden="true" />方格
            </button>
          </div>
        )}
      </div>
      {props.note && <div className="max-md:bg-base-100 max-md:px-3 max-md:pb-1.5 md:hidden">{props.note}</div>}

      {entries.length === 0 && (
        <EmptyHint
          onStartSearch={props.onStartSearch}
          {...(props.onFocusClass ? { onFocusClass: props.onFocusClass } : {})}
          {...(props.onOpenAi ? { onOpenAi: props.onOpenAi } : {})}
          canFindSlot={Boolean(props.onFindSlot)}
          phone={phone}
          agenda={agendaWhenEmpty && mobileMode === 'agenda'}
        />
      )}
        <>
          <div className={`${mobileMode === 'grid' ? '' : 'hidden md:block'} well mt-1.5 overflow-x-auto rounded-2xl p-1.5 max-md:mx-1 max-md:mt-2 max-md:p-1`}>
            <div
              ref={gridRef}
              role="grid"
              aria-label="每週課表"
              // 週一到週五不設最小寬度，手機上五天都看得到；有週末課（六、七欄）才保留最小寬度，由外框左右捲。
              className={`grid gap-px ${days.length > 5 ? 'min-w-[22rem]' : ''}`}
              style={{ gridTemplateColumns: `2.5rem repeat(${days.length}, minmax(0, 1fr))`, gridTemplateRows: `auto repeat(${periods.length}, minmax(2.45rem, auto))` }}
              onKeyDown={onGridKey}
            >
              {/* 表頭一列、每一節一列（role="row" 用 display: contents，不影響方格排版）。 */}
              <div role="row" className="contents">
                <div role="columnheader" aria-colindex={1} style={{ gridColumnStart: 1, gridRowStart: 1 }}><span className="sr-only">節次</span></div>
                {days.map((day, index) => (
                  <div key={day} role="columnheader" aria-colindex={index + 2} data-day-header className="py-0.5 text-center text-xs font-medium" style={{ gridColumnStart: index + 2, gridRowStart: 1 }}>{DAY_CHARS[day]}</div>
                ))}
              </div>
              {periods.map((code, row) => {
                const period = NCCU_PERIODS[indexOf(code)]!;
                return (
                  <div key={code} role="row" className="contents">
                    <div role="rowheader" aria-colindex={1} data-period={code} className="flex flex-col items-center justify-center border-t border-base-300 text-xs" style={{ gridColumnStart: 1, gridRowStart: row + 2 }}>
                      <span className="font-semibold leading-tight">{code}</span>
                      <span className="tabular text-xs leading-tight text-base-content/70">{formatClock(period.start)}</span>
                    </div>
                    {days.map((day, column) => {
                      const covered = (targets[row]?.[column] ?? []).some((id) => id !== cellId(row, column));
                      const cellStyle = { gridColumnStart: column + 2, gridRowStart: row + 2 };
                      const id = cellId(row, column);
                      if (continued(row, column)) return <div key={day} aria-hidden="true" className="border-t border-base-300 bg-base-200/40" style={cellStyle} />;
                      const rowSpan = rowSpanAt(row, column);
                      return (
                        <div key={day} role="gridcell" aria-colindex={column + 2} {...(rowSpan > 1 ? { 'aria-rowspan': rowSpan } : {})} className="contents">
                          {/* 空格可以點：把那一天、那一節帶進搜課。整張課表只有一個 Tab 停留點，方向鍵在格子間移動（roving tabindex）。 */}
                          {props.onFindSlot && !covered ? (
                            <button
                              ref={navRef(id)}
                              type="button"
                              tabIndex={active?.id === id ? 0 : -1}
                              aria-label={`找${DAY_LABELS[day]} ${code} 節的課`}
                              title={`找${DAY_LABELS[day]} ${code} 節的課`}
                              className="cursor-pointer border-t border-base-300 bg-base-200/40 transition-colors duration-150 hover:bg-mint-wash"
                              style={cellStyle}
                              onFocus={() => focusedAt({ row, col: column, id })}
                              onClick={() => props.onFindSlot?.(day, code)}
                            />
                          ) : (
                            <div aria-hidden="true" className="border-t border-base-300 bg-base-200/40" style={cellStyle} />
                          )}
                          {(blocksAt.get(`${row}-${column}`) ?? []).map((block) => {
                            const { course, item } = block.entry;
                            const isConflict = conflicted.has(course.key);
                            const isSelected = shownSelected === course.key;
                            const blockKey = blockId(block);
                            return (
                              <button
                                key={blockKey}
                                ref={navRef(blockKey)}
                                type="button"
                                tabIndex={active?.id === blockKey ? 0 : -1}
                                aria-pressed={isSelected}
                                data-conflict={isConflict ? 'true' : undefined}
                                title={course.title}
                                onFocus={() => focusedAt({ row, col: column, id: blockKey })}
                                onClick={(event) => (isSelected ? setSelected(null) : openFrom(course.key, event))}
                                className={`relative z-10 m-0.5 flex flex-col items-start overflow-hidden rounded-lg px-1.5 py-1 text-left text-xs leading-tight transition-shadow duration-150 max-md:px-1 ${
                                  isConflict ? 'course-conflict' : course.official?.requirementKind === '必修' ? 'course-mist' : 'course-apricot'
                                } ${isSelected ? 'ring-2 ring-mist-ink ring-offset-1' : ''}`}
                                style={{
                                  gridColumnStart: column + 2,
                                  gridRowStart: block.rowStart,
                                  gridRowEnd: `span ${block.span}`,
                                  width: `calc(${100 / block.lanes}% - 0.25rem)`,
                                  marginLeft: `calc(${(100 / block.lanes) * block.lane}% + 0.125rem)`,
                                }}
                              >
                                {/* 並排（衝堂）時欄位很窄：課名照字換行、不截斷，才看得出是哪兩門。 */}
                                {/* 課塊有幾節高就給幾行：三節課的課塊不會只顯示兩行、下面卻空著。 */}
                                <span className={`font-medium ${block.lanes > 1 ? '[overflow-wrap:anywhere]' : 'line-clamp-2'}`} style={block.lanes > 1 ? undefined : { WebkitLineClamp: Math.max(2, block.span * 2 - 1) }}>{course.title}</span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-1">
                                  <span className="tabular">{block.codes}</span>
                                  {newKeys.has(course.key) && <span className="rounded-full bg-base-100/90 px-1.5 font-bold text-mist-ink">新</span>}
                                  {item.status !== 'planned' && <span className="rounded-full bg-base-100/90 px-1.5 font-bold text-secondary-content">{STATUS_LABELS[item.status]}</span>}
                                  {item.locked && <Lock className="size-3" aria-hidden="true" />}
                                </span>
                                <span className="sr-only">，{blockExtra(block)}</span>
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

          {/* 手機行程（2026-11-18 改版）：你的課是白色卡片加主色邊、寫節次與學分；空堂退成一行淡字。內容貼齊螢幕，不再包在面板裡。 */}
          <ul aria-label="每日行程" className={`${mobileMode === 'agenda' ? '' : 'hidden'} space-y-2 px-3 pb-2 md:hidden`}>
            {agendaDays.map(({ day, rows, keptFree }) => (
              <li key={day}>
                <h3 className="px-1 pt-2 pb-1 text-base font-bold">{DAY_LABELS[day]}</h3>
                <ul className="space-y-1.5">
                  {keptFree && <li data-agenda="free" className="px-3 text-sm text-base-content/70">依偏好空下來</li>}
                  {rows.map((row) => {
                    if (row.type === 'free') {
                      const { stretch } = row;
                      const span = stretch.codes.length > 1 ? `${stretch.codes[0]}–${stretch.codes.at(-1)}` : stretch.codes[0];
                      const where = stretch.wholeDay ? '整天' : `${span} 節`;
                      return (
                        <li key={`free-${stretch.start}`} data-agenda="free" className="flex min-h-11 items-center gap-2 pl-3 text-sm text-base-content/70">
                          {!stretch.wholeDay && <span className="tabular shrink-0">{formatClock(stretch.start)}–{formatClock(stretch.end)}</span>}
                          <span className="flex-1">{stretch.wholeDay ? '整天沒課' : `${span} 節空著`}</span>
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
                    const agendaItem = row.item;
                    const isConflict = conflicted.has(agendaItem.courseKey);
                    const credits = entries.find(({ course }) => course.key === agendaItem.courseKey)?.course.credits;
                    const codes = periodsForRange(agendaItem.start, agendaItem.end).map(({ code }) => code).join('');
                    return (
                      <li key={`${agendaItem.courseKey}-${agendaItem.start}`}>
                        <button
                          type="button"
                          data-agenda="class"
                          onClick={(event) => openFrom(agendaItem.courseKey, event)}
                          className={`flex min-h-14 w-full items-center gap-3 rounded-xl py-2 pr-3 pl-3 text-left ${isConflict ? 'course-conflict' : 'border-l-4 border-primary bg-base-100 shadow-[0_1px_2px_rgb(0_0_0/0.08)]'}`}
                        >
                          <span className="tabular w-11 shrink-0 text-xs leading-snug text-base-content/75"><span className="block">{formatClock(agendaItem.start)}</span><span className="block">{formatClock(agendaItem.end)}</span></span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-base font-bold">{agendaItem.title}</span>
                            <span className="block text-xs text-base-content/75">{codes} 節{credits !== undefined ? `・${formatCredits(credits)}` : ''}</span>
                          </span>
                          {isConflict && <span className="text-xs font-bold">衝堂</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>

          {unscheduled.length > 0 && (
            <div className="border-t border-base-300 px-4 py-3">
              <h3 className="text-sm font-semibold">沒有固定時間</h3>
              <ul aria-label="沒有固定時間" className="mt-1.5 flex flex-wrap gap-2">
                {unscheduled.map(({ course, item }) => (
                  <li key={course.key}>
                    <button type="button" onClick={(event) => openFrom(course.key, event)} className="raised flex min-h-11 items-center gap-2 rounded-2xl px-3 text-sm">
                      <span className="font-medium">{course.title}</span>
                      <span className="text-base-content/75">{item.attendance === 'async' ? '非同步' : '時間未定'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {selectedEntry && (() => {
            const docked = !phone && Boolean(props.detailsHost);
            const actions = (
              <CourseActions
                key={selectedEntry.course.key}
                entry={selectedEntry}
                details={props.courseOf?.(selectedEntry.course.key)}
                courseOf={props.courseOf}
                sections={props.otherSections?.(selectedEntry.course.key)}
                focusTitle={swappedTo === selectedEntry.course.key || focusOnOpen?.key === selectedEntry.course.key}
                focusRequest={focusOnOpen?.key === selectedEntry.course.key ? focusOnOpen.nonce : 0}
                docked={docked}
                onSwap={props.onSwap && ((from, to) => { props.onSwap?.(from, to); setSwappedTo(to); setSelected(phone ? null : to); })}
                onToggleLock={props.onToggleLock}
                onStatus={props.onStatus}
                onAttendance={props.onAttendance}
                onRemove={(key) => { props.onRemove(key); setSelected(null); }}
                onClose={closePanel}
              />
            );
            return docked && props.detailsHost ? createPortal(actions, props.detailsHost) : actions;
          })()}
        </>
    </section>
  );
}
