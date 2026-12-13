// 小助手打開時的「今日重點」（參考 Claude Duet 的主動摘要）：完全在本機由課表算出，不呼叫 AI。
import { NCCU_PERIODS } from '@campusward/engine';
import type { BuddyMood } from '../buddy/motion.ts';
import { DAYPARTS } from '../components/labels.ts';
import type { SearchSlot } from '../components/SearchPanel.tsx';

const DAYS = ['', '一', '二', '三', '四', '五', '六', '日'];

export interface BriefingInput {
  courses: number;
  credits: number;
  /** 衝堂的兩門課名。 */
  conflicts: readonly (readonly [string, string])[];
  /** 需要注意的選課規則提醒數。 */
  warnings: number;
  freeDays: readonly number[];
  unscheduledCandidates: number;
  /** 衝堂可以用本機「換到不衝堂的班」解決：面板直接放那顆按鈕，不再建議送 AI。 */
  localClashFix?: boolean;
}

/**
 * 用固定條件就答得出來的建議（2026-12-13 UX 審查 #9：沒金鑰也完整可用）：
 * 沒金鑰時直接在本機跑這個搜尋，不跳金鑰設定。label 是沒金鑰時按鈕上寫的字，要和實際做的事一致。
 */
export type LocalAsk =
  | { kind: 'slot'; label: string; day: number; daypart: 'afternoon' }
  | { kind: 'candidates'; label: string };

/** 一則建議：有金鑰時把 text 帶進輸入框（照舊）；local 有值代表不用 AI 也答得出來。 */
export interface Suggestion {
  text: string;
  local?: LocalAsk;
}

export interface Briefing {
  lines: string[];
  suggestions: Suggestion[];
  mood: BuddyMood;
}

/** 「週三下午」這類建議 → 搜課頁的空堂找課：那天下午整段都算，課要完整排得進去。 */
export function slotForAsk(ask: Extract<LocalAsk, { kind: 'slot' }>): Omit<SearchSlot, 'nonce'> {
  const codes = DAYPARTS.find(({ id }) => id === ask.daypart)!.periods;
  const periods = codes.map((code) => NCCU_PERIODS.find((period) => period.code === code)!);
  return { day: ask.day, period: codes[0], start: periods[0]!.start, end: periods.at(-1)!.end, codes: [...codes], anyPeriod: true };
}

const WEDNESDAY_AFTERNOON = '幫我找週三下午的通識';
const CANDIDATES = '把候選清單裡排得進去的課加進課表';

export function buildBriefing({ courses, credits, conflicts, warnings, freeDays, unscheduledCandidates, localClashFix = false }: BriefingInput): Briefing {
  if (courses === 0) {
    return {
      lines: ['課表還是空的。'],
      suggestions: [
        { text: WEDNESDAY_AFTERNOON, local: { kind: 'slot', label: WEDNESDAY_AFTERNOON, day: 3, daypart: 'afternoon' } },
        { text: '週五不要有課，想修一門行銷相關的通識' },
      ],
      mood: 'idle',
    };
  }
  const lines = [`目前 ${courses} 門、${credits} 學分。`];
  const suggestions: Suggestion[] = [];
  const [first] = conflicts;
  if (conflicts.length === 1 && first) {
    lines.push(`${first[0]}和${first[1]}衝堂。`);
    if (!localClashFix) suggestions.push({ text: `幫我解決${first[0]}和${first[1]}的衝堂` });
  } else if (conflicts.length > 1) {
    lines.push(`有 ${conflicts.length} 組衝堂。`);
    if (!localClashFix) suggestions.push({ text: '幫我解決衝堂' });
  }
  if (warnings > 0) lines.push(`另有 ${warnings} 則選課規則提醒。`);
  if (freeDays.length) lines.push(`你希望週${freeDays.map((day) => DAYS[day]).join('、')}空下來。`);
  if (unscheduledCandidates > 0) {
    lines.push(`候選清單還有 ${unscheduledCandidates} 門沒排。`);
    suggestions.push({ text: CANDIDATES, local: { kind: 'candidates', label: '看候選清單裡排得進去的課' } });
  }
  if (suggestions.length < 2) suggestions.push({ text: '幫我補一門不衝堂的通識' });
  return { lines, suggestions: suggestions.slice(0, 3), mood: conflicts.length ? 'worried' : 'idle' };
}
