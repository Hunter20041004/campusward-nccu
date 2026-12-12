import {
  buildConditionDefinitions,
  buildConditionImpacts,
  calculateInternshipPlan,
  validateInternshipSettings,
  type IdentityProfile,
  type InternshipSettings,
  type Preferences,
  type ScheduleCourse,
  type ScheduleEntry,
  type Course,
  type StudentRecord,
} from '@campusward/engine';
import { StudentRecordCard } from './StudentRecordCard.tsx';
import { useState } from 'react';
import { DAY_LABELS } from './labels.ts';

export interface ConditionsPanelProps {
  profile: IdentityProfile;
  /** 候選與課表上的課（用來找出需要確認的資格）。 */
  courses: readonly ScheduleCourse[];
  entries: readonly ScheduleEntry[];
  preferences: Preferences;
  onProfile: (profile: IdentityProfile) => void;
  onPreferences: (change: { freeDays?: number[]; internship?: InternshipSettings; noEarly?: boolean }) => void;
  record?: StudentRecord | null;
  onRecord?: (record: StudentRecord | null) => void;
  /** 本學期所有課程（擋修條件比對用）。 */
  allCourses?: readonly Course[];
}

const without = (values: readonly string[] | undefined, value: string) => (values ?? []).filter((item) => item !== value);
const formatDays = (days: number) => (Number.isInteger(days) ? String(days) : days.toFixed(1));

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 rounded-2xl border border-base-300/80 bg-base-200/55 p-4">
      <h3 className="text-base font-bold text-mist-ink">{title}</h3>
      {note && <p className="text-xs text-base-content/75">{note}</p>}
      {children}
    </section>
  );
}

export function ConditionsPanel({ profile, courses, entries, preferences, onProfile, onPreferences, record = null, onRecord, allCourses = [] }: ConditionsPanelProps) {
  const definitions = buildConditionDefinitions(courses.map(({ eligibility }) => eligibility));
  const impacts = buildConditionImpacts(courses.map(({ key, title, eligibility }) => ({ ...eligibility, id: key, title })), definitions, profile);
  const [targetDraft, setTargetDraft] = useState(String(preferences.internship.targetDays));
  const [targetError, setTargetError] = useState<string | null>(null);
  const internship = calculateInternshipPlan(entries, preferences.internship);

  const setCondition = (id: string, state: 'accepted' | 'rejected' | 'unknown') => onProfile({
    ...profile,
    conditionIds: state === 'accepted' ? [...without(profile.conditionIds, id), id] : without(profile.conditionIds, id),
    rejectedConditionIds: state === 'rejected' ? [...without(profile.rejectedConditionIds, id), id] : without(profile.rejectedConditionIds, id),
  });

  const changeTarget = (value: string) => {
    setTargetDraft(value);
    const settings: InternshipSettings = { ...preferences.internship, targetDays: Number(value) };
    const problem = value.trim() === '' ? { message: '每週實習目標必須是 0 到 5 天，並以半天為單位。' } : validateInternshipSettings(settings);
    setTargetError(problem?.message ?? null);
    if (!problem) onPreferences({ internship: settings });
  };

  return (
    <div className="space-y-4 overflow-y-auto">
      {onRecord && (
        <Section title="全人系統資料">
          <StudentRecordCard record={record} onRecord={onRecord} courses={allCourses} profile={profile} onProfile={onProfile} />
        </Section>
      )}
      <Section title="我的身分" note="只有你自己能改；AI 不會改這些設定。">
        <p className="text-sm">系級與年級在課表上方的「我的系級」設定。</p>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label className="col-span-2 flex flex-col gap-1">
            <span>加修學系</span>
            <select className="select select-sm min-h-11" value={profile.additionalMajor ?? 'none'} onChange={(event) => onProfile({ ...profile, additionalMajor: event.target.value as 'none' | 'minor' | 'double' })}>
              <option value="none">無</option>
              <option value="minor">輔系</option>
              <option value="double">雙主修</option>
            </select>
          </label>
        </div>
      </Section>

      {impacts.length > 0 && (
        <Section title="修課資格" note="依官方修課限制產生。你的回答只用來判斷能不能直接加入，實際以系所審核為準。">
          <ul className="space-y-2.5">
            {impacts.map((impact) => (
              <li key={impact.id}>
                <div role="radiogroup" aria-label={impact.label} className="rounded-2xl border border-base-300/80 bg-base-100 p-3.5 text-sm shadow-2xs">
                  <p className="font-semibold text-base-content">{impact.label}</p>
                  <p className="mt-0.5 text-xs text-base-content/75">{impact.summary}：{impact.affectedCourses.map(({ title }) => title).join('、')}</p>
                  <div className="mt-2 flex flex-wrap gap-x-4">
                    {([['accepted', '我符合'], ['rejected', '我不符合'], ['unknown', '還不確定']] as const).map(([state, label]) => (
                      <label key={state} className="flex min-h-11 cursor-pointer items-center gap-2">
                        <input type="radio" className="radio radio-sm" name={impact.id} checked={impact.state === state} onChange={() => setCondition(impact.id, state)} />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="偏好" note="設一次，之後找課、排課都會避開。">
        <div role="group" aria-label="想空下來的日子" className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 7].map((day) => {
            const pressed = preferences.freeDays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={pressed}
                aria-label={`${DAY_LABELS[day]}空下來`}
                onClick={() => onPreferences({ freeDays: pressed ? preferences.freeDays.filter((value) => value !== day) : [...preferences.freeDays, day].sort() })}
                className={`inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-2xl border px-3 text-sm transition-colors ${
                  pressed
                    ? 'border-primary/50 bg-primary/12 font-semibold text-mist-ink'
                    : 'border-base-300/90 bg-base-100 font-medium text-base-content hover:border-primary/40 hover:bg-base-200/50'
                }`}
              >
                {DAY_LABELS[day]!.slice(1)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-pressed={Boolean(preferences.noEarly)}
          onClick={() => onPreferences({ noEarly: !preferences.noEarly })}
          className={`inline-flex min-h-11 cursor-pointer items-center rounded-2xl border px-3.5 text-sm transition-colors ${
            preferences.noEarly
              ? 'border-primary/50 bg-primary/12 font-semibold text-mist-ink'
              : 'border-base-300/90 bg-base-100 font-medium text-base-content hover:border-primary/40 hover:bg-base-200/50'
          }`}
        >
          不要早八（A、B、1 節）
        </button>
        <label className="flex items-center gap-2 text-sm">
          <span>每週實習天數</span>
          <input
            type="number"
            min={0}
            max={5}
            step={0.5}
            inputMode="decimal"
            className="input input-sm min-h-11 w-20 bg-base-100"
            value={targetDraft}
            aria-invalid={targetError ? 'true' : undefined}
            aria-describedby={targetError ? 'internship-error' : undefined}
            onChange={(event) => changeTarget(event.target.value)}
          />
        </label>
        {targetError && <p id="internship-error" className="text-sm text-coral-ink">{targetError}</p>}
        <p role="status" aria-label="實習空檔" className="rounded-2xl border border-base-300/70 bg-base-100 px-3 py-2 text-sm">
          可實習 <strong className="tabular">{formatDays(internship.confirmedDays || internship.availableDays)}</strong> 天
          {internship.tentative && `（有課時間未定，${formatDays(internship.pendingDays)} 天待確認）`}
          ，{internship.meetsTarget ? '達到' : '未達'}每週 {formatDays(preferences.internship.targetDays)} 天的目標
        </p>
      </Section>
    </div>
  );
}
