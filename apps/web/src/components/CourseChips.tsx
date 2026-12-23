import { rankCourseChips, syllabusNotUploaded, type Course, type CourseChip, type MergedCourseInsights } from '@campusward/engine';
import { CircleAlert, Info } from 'lucide-react';

export interface CourseChipsProps {
  chips: readonly CourseChip[];
  /** 限制最多顯示幾個，超出收成 +N（搜課結果用 3，課程卡不限）。 */
  max?: number;
  className?: string;
}

function chipToneClass(kind: CourseChip['kind']): string {
  if (kind === 'bad') return 'gchip gchip-bad';
  if (kind === 'note') return 'gchip gchip-note';
  if (kind === 'good') return 'gchip gchip-good';
  return 'gchip';
}

/**
 * 一門課要顯示的標籤：補上「看不出有沒有考試」的兩種原因，學生才分得出是老師還沒上傳課綱，還是課綱沒寫清楚。
 * hasSyllabusData：這門課的課綱有沒有整理過；沒整理過就不說「沒寫清楚」。
 */
export function courseChips(course: Course, insights: MergedCourseInsights, hasSyllabusData: boolean): CourseChip[] {
  if (syllabusNotUploaded(course)) return [{ label: '還沒上傳課綱', kind: 'neutral' }, ...insights.chips];
  if (hasSyllabusData && insights.hasExam === 'unknown') return [{ label: '考試沒寫清楚', kind: 'neutral' }, ...insights.chips];
  return [...insights.chips];
}

export function CourseChips({ chips, max, className = '' }: CourseChipsProps) {
  const ranked = rankCourseChips(chips);
  if (!ranked.length) return null;
  const shown = max ? ranked.slice(0, max) : ranked;
  const overflow = ranked.length - shown.length;

  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {shown.map((chip) => (
        <span key={`${chip.kind}:${chip.label}`} className={chipToneClass(chip.kind)} title={chip.quote}>
          {chip.kind === 'bad' && <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />}
          {chip.kind === 'note' && <Info className="size-3.5 shrink-0" aria-hidden="true" />}
          <span>{chip.label}</span>
        </span>
      ))}
      {overflow > 0 && <span className="gchip">+{overflow}</span>}
    </div>
  );
}
