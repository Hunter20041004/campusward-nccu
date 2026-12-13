import {
  buildSlotGroups,
  candidateScheduleSummary,
  evaluateEligibility,
  extractOfficialInsights,
  mergeCourseInsights,
  occupiedMeetings,
  parseClassName,
  registrationStage,
  toScheduleCourse,
  type Course,
  type EnrollmentRules,
  type IdentityProfile,
  type ScheduleEntry,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';
import { ChevronLeft, Plus, Search, Sparkles, X } from 'lucide-react';
import { useMemo } from 'react';
import { DAY_LABELS } from './labels.ts';

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];

export interface SlotPanelProps {
  selectedKey: string;
  entries: readonly ScheduleEntry[];
  courses: readonly Course[];
  profile: IdentityProfile;
  rules: EnrollmentRules;
  termLabel: string;
  insightsMap: ReadonlyMap<string, SyllabusInsights>;
  aiInsightsMap?: ReadonlyMap<string, VerifiedAiCourseSummary>;
  onBack: () => void;
  onPromote: (key: string) => void;
  onRemove: (key: string) => void;
  onAddBackup: (course: Course) => void;
  onOpenCourse: (key: string) => void;
  onAskAi: (prompt: string) => void;
  onSearchMore: (day: number, periodCode: string) => void;
}

export function SlotPanel({
  selectedKey,
  entries,
  courses,
  profile,
  rules,
  termLabel,
  insightsMap,
  aiInsightsMap,
  onBack,
  onPromote,
  onRemove,
  onAddBackup,
  onOpenCourse,
  onAskAi,
  onSearchMore,
}: SlotPanelProps) {
  const parsedClass = useMemo(() => (profile.className ? parseClassName(profile.className) : null), [profile.className]);
  const courseByKey = useMemo(() => new Map(courses.map((c) => [toScheduleCourse(c).key, c])), [courses]);
  const analysis = useMemo(
    () => buildSlotGroups(entries, rules, { profile, termLabel }),
    [entries, profile, rules, termLabel],
  );
  const group = analysis.slotGroups.find((g) => g.entries.some((e) => e.course.key === selectedKey));

  const backupCandidates = useMemo(() => {
    if (!group) return [];
    const existingKeys = new Set(entries.map((e) => e.course.key));
    const groupMeetings = group.entries.flatMap((e) => occupiedMeetings(e));
    if (!groupMeetings.length) return [];

    return courses
      .filter((course) => {
        const sc = toScheduleCourse(course);
        if (existingKeys.has(sc.key)) return false;
        if (registrationStage(sc, rules).stage !== group.stage) return false;
        const elig = evaluateEligibility(sc.eligibility, profile, { termLabel });
        if (elig.status === 'blocked' || elig.status === 'unavailable') return false;
        return sc.meetings.some((m) => groupMeetings.some((gm) => m.day === gm.day && m.start < gm.end && gm.start < m.end));
      })
      .slice(0, 8);
  }, [courses, entries, group, profile, rules, termLabel]);

  if (!group) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          className="-mt-2 inline-flex min-h-11 items-center gap-0.5 text-sm font-bold text-mist-ink"
          onClick={onBack}
        >
          <ChevronLeft className="size-4.5" aria-hidden="true" />
          <span>現在該做</span>
        </button>
        <div className="well rounded-2xl p-3 text-sm text-base-content/80">
          這個時段目前已經沒有待登記的課，可以回到「現在該做」或到「找課」挑選新課程。
        </div>
      </div>
    );
  }

  const primary = group.entries[0]!;
  const when = candidateScheduleSummary(primary.course, DAY_LABELS) || '無固定時段';
  const firstMeeting = occupiedMeetings(primary)[0];

  const chipSummary = (course: Course | undefined) => {
    if (!course) return '';
    const official = extractOfficialInsights(course, parsedClass);
    const merged = mergeCourseInsights(official, insightsMap.get(course.code), aiInsightsMap?.get(course.code));
    return merged.chips.slice(0, 2).map((c) => c.label).join('・');
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-3">
        <button
          type="button"
          className="-mt-2 inline-flex min-h-11 items-center gap-0.5 text-sm font-bold text-mist-ink"
          onClick={onBack}
        >
          <ChevronLeft className="size-4.5" aria-hidden="true" />
          <span>現在該做</span>
        </button>

        <div>
          <h3 tabIndex={-1} className="text-lg font-bold outline-none">{when}</h3>
          <p className="mt-0.5 text-sm text-base-content/75">
            {group.stage === 1 ? '一階' : '二階'}登記・由上到下是第一志願和備案，前面的沒上才輪到後面的。
          </p>
        </div>

        <ul aria-label="這格的志願與備案" className="space-y-1.5">
          {group.entries.map((entry, index) => {
            const full = courseByKey.get(entry.course.key);
            const meta = chipSummary(full) || `${entry.course.teacher ?? '教師未定'}`;
            return (
              <li key={entry.course.key} className="raised grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2.5 py-1.5 text-sm">
                <span className="text-center font-bold text-mist-ink">{CIRCLED[index] ?? `${index + 1}`}</span>
                <div className="min-w-0">
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center text-left font-bold hover:text-mist-ink"
                    onClick={() => onOpenCourse(entry.course.key)}
                  >
                    {entry.course.title}
                  </button>
                  <span className="block truncate text-xs text-base-content/75">{meta}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {index > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm min-h-11 px-2.5 text-xs"
                      onClick={() => onPromote(entry.course.key)}
                    >
                      設為第一
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm min-h-11 min-w-11 px-2"
                    aria-label={`移出${entry.course.title}`}
                    onClick={() => onRemove(entry.course.key)}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        <div className="space-y-1.5 pt-1">
          <h4 className="text-sm font-bold">同時段還能當備案的課</h4>
          {backupCandidates.length === 0 ? (
            <p className="well rounded-xl px-3 py-2.5 text-sm text-base-content/75">
              這個時段暫時沒有找到同階段的其他課，可以按下面「找更多同時段的課」調整條件。
            </p>
          ) : (
            <ul aria-label="同時段可當備案的課" className="space-y-1.5">
              {backupCandidates.map((course) => {
                const key = toScheduleCourse(course).key;
                const meta = chipSummary(course) || `${course.teacher || '教師未定'}`;
                return (
                  <li key={key} className="well grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-3 py-1.5 text-sm">
                    <div className="min-w-0">
                      <button
                        type="button"
                        className="inline-flex min-h-11 items-center text-left font-bold hover:text-mist-ink"
                        onClick={() => onOpenCourse(key)}
                      >
                        {course.title}
                      </button>
                      <span className="block truncate text-xs text-base-content/75">{meta}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-add btn-sm min-h-11 shrink-0 gap-1 px-2.5 text-xs"
                      onClick={() => onAddBackup(course)}
                    >
                      <Plus className="size-4" aria-hidden="true" />當備案
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="z-10 mt-3 flex flex-wrap items-center gap-2 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
        <button
          type="button"
          className="btn btn-sm min-h-11 gap-1.5 text-sm"
          onClick={() => onAskAi(`幫 ${when} 這格挑備案`)}
        >
          <Sparkles className="size-4 text-mist-ink" aria-hidden="true" />讓小山幫這格挑備案
        </button>
        {firstMeeting && (
          <button
            type="button"
            className="btn btn-sm min-h-11 gap-1.5 text-sm"
            onClick={() => {
              const firstCode = candidateScheduleSummary(primary.course, DAY_LABELS).match(/[A-H1-8]/)?.[0] ?? '1';
              onSearchMore(firstMeeting.day, firstCode);
            }}
          >
            <Search className="size-4" aria-hidden="true" />找更多同時段的課
          </button>
        )}
      </div>
    </div>
  );
}
