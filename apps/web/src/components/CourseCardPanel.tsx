import {
  autoEnrollInfo,
  candidateScheduleSummary,
  evaluateEligibility,
  extractOfficialInsights,
  extractPracticeMeetings,
  isSameSubject,
  mergeCourseInsights,
  parseClassName,
  parseClassUnits,
  registrationStage,
  rolloverHint,
  safeExternalUrl,
  selfRegistrationBlock,
  syllabusNotUploaded,
  toScheduleCourse,
  type Course,
  type EnrollmentRules,
  type IdentityProfile,
  type ScheduleEntry,
  type SeasonCalendar,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';
import { Check, ChevronLeft, CircleAlert, ExternalLink, Heart, Plus, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { CourseChips, courseChips } from './CourseChips.tsx';
import { DAY_LABELS, formatCredits } from './labels.ts';

export interface CourseCardPanelProps {
  course: Course;
  allCourses: readonly Course[];
  entries: readonly ScheduleEntry[];
  candidateKeys: ReadonlySet<string>;
  profile: IdentityProfile;
  rules: EnrollmentRules;
  termLabel: string;
  /** 這學期的選課時程：加簽日期從這裡讀，沒給就不寫日期。 */
  calendar?: SeasonCalendar | null;
  syllabusInsights?: SyllabusInsights;
  aiSummary?: VerifiedAiCourseSummary;
  onBack: () => void;
  onAdd: (course: Course) => void;
  onRemove: (key: string) => void;
  onToggleCandidate: (course: Course) => void;
  onAskAi: (prompt: string) => void;
}

const practiceLabel = (course: Course) => {
  const meetings = extractPracticeMeetings(course.restrictionText).meetings;
  return meetings.length ? meetings.map((m) => m.label.replace(/^實習\s*/, '')).join('、') : '—';
};

const ADD_SIGN_CLOSED = /^(?:本?課程|也|亦|恕|且|原則上?)*不(?:開放|接受|受理|收)?(?:人工)?加簽$/;

/** 備註裡老師對加簽的規定，照原文一句一句列；closed 是整門課不收加簽。 */
export function addSignRules(note: string): { sentences: string[]; closed: boolean } {
  const sentences = note.split(/[。；;\n]+/).map((sentence) => sentence.trim().replace(/^[:：/]|^\d+[.、]\s*/, '').trim()).filter((sentence) => sentence.includes('加簽'));
  const closed = sentences.some((sentence) => sentence.split(/[，,、/]/).some((clause) => ADD_SIGN_CLOSED.test(clause.trim())));
  return { sentences: [...new Set(sentences)], closed };
}

/** 時程檔裡「加簽清單」登記與確認的日期（例「2/18 09:00–2/21」）；沒寫就回 null，不自己編日期。 */
export function addSignDates(calendar: SeasonCalendar | null | undefined): { register: string | null; confirm: string | null } {
  const lines = (calendar?.phases ?? []).filter(({ id }) => id === 'add').flatMap(({ summary, officialTasks }) => [summary, ...officialTasks])
    .flatMap((text) => text.split(/[。；;、]/)).filter((line) => line.includes('加簽') || line.includes('確認'));
  const range = /\d+\/\d+(?:\s*\d+:\d+)?\s*[–~到至-]\s*\d+\/\d+(?:\s*\d+:\d+)?/;
  const find = (test: (line: string) => boolean) => lines.filter(test).map((line) => range.exec(line)?.[0]).find(Boolean) ?? null;
  return { register: find((line) => line.includes('加簽') && !/確認/.test(line)), confirm: find((line) => line.includes('「確認」')) };
}

/** 加簽一律在學校系統上做。備註有寫規定就直接攤開；其他課收成一行，要用再點。 */
function AddSign({ note, calendar }: { note: string; calendar: SeasonCalendar | null | undefined }) {
  const { sentences, closed } = addSignRules(note);
  const dates = addSignDates(calendar);
  // 加簽登記那幾天過了，時程檔就不再列登記日期。
  const over = !dates.register && calendar?.phases.some(({ id, closed: ended }) => id === 'add' && ended);
  return (
    <details open={sentences.length > 0} className="text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center font-bold text-mist-ink">{closed ? '這門課不收加簽' : '沒選上，想加簽？'}</summary>
      <div className="well space-y-1.5 rounded-xl px-3 py-2 text-xs leading-relaxed text-base-content/85">
        {!closed && (
          <>
            {over
              ? <p>這學期的加簽登記已經截止。</p>
              : <p className="tabular">{dates.register && `${dates.register}：`}到學校選課系統的「加簽清單」登記，老師在系統上審，不收紙本。</p>}
            {(!over || dates.confirm) && <p className="tabular">{dates.confirm && `${dates.confirm}：`}回系統看結果，要你確認的課就按「確認」，沒按就加不到。</p>}
          </>
        )}
        {sentences.length > 0 && (
          <div>
            <p className="font-bold">老師寫的規定</p>
            <ul className="list-disc pl-5">
              {sentences.map((sentence) => <li key={sentence}>{sentence}</li>)}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

export function CourseCardPanel({
  course,
  allCourses,
  entries,
  candidateKeys,
  profile,
  rules,
  termLabel,
  calendar,
  syllabusInsights,
  aiSummary,
  onBack,
  onAdd,
  onRemove,
  onToggleCandidate,
  onAskAi,
}: CourseCardPanelProps) {
  const sc = useMemo(() => toScheduleCourse(course), [course]);
  const parsedClass = useMemo(() => (profile.className ? parseClassName(profile.className) : null), [profile.className]);
  const existingEntry = entries.find((e) => e.course.key === sc.key);
  const inWishlist = Boolean(existingEntry);
  const isCandidate = candidateKeys.has(sc.key);

  const autoInfo = autoEnrollInfo(sc, parsedClass, profile);
  // 確定不用登記的才算（灌檔、分派、大一英文）；本班的上下轉檔要看上學期，不能說不用登記。
  const autoReason = autoInfo && !autoInfo.conditional ? autoInfo.reason : null;
  const rollover = autoReason ? null : autoInfo?.conditional ? `${autoInfo.reason}。先去選課清單看有沒有` : rolloverHint(sc);
  const selfBlock = autoReason ? null : selfRegistrationBlock(course.restrictionText);
  const stageInfo = registrationStage(sc, rules);
  const eligibility = evaluateEligibility(sc.eligibility, profile, { termLabel });
  const isBlocked = eligibility.status === 'blocked' || eligibility.status === 'unavailable';

  const insights = useMemo(
    () => mergeCourseInsights(extractOfficialInsights(course, parsedClass), syllabusInsights, aiSummary),
    [aiSummary, course, parsedClass, syllabusInsights],
  );
  const formattedTarget = useMemo(() => {
    const raw = course.official.targetGroup;
    if (!raw) return '';
    const units = parseClassUnits(raw);
    return units.length > 1 ? units.map((u) => `${u.department}${u.grade}${u.section}`).join('、') : raw;
  }, [course.official.targetGroup]);

  // 資格限制若已經出現在凹陷警示框裡，不重複在標籤列裡顯示同一條限制。
  const displayChips = useMemo(() => {
    // 還沒上傳課綱寫在下面原本放課綱連結的位置，標籤列只補「考試沒寫清楚」。
    const chips = syllabusNotUploaded(course) ? insights.chips : courseChips(course, insights, Boolean(syllabusInsights));
    if (!isBlocked) return chips;
    return chips.filter((chip) => !chip.label.includes('優先') && !chip.label.includes('限'));
  }, [course, insights, isBlocked, syllabusInsights]);

  const when = candidateScheduleSummary(sc, DAY_LABELS, undefined, { clock: true }) || '時間未定';
  const categoryLabel = course.official.generalEducation || course.official.requirementKind || '選修';
  const status = existingEntry?.item.status;
  const stageLabel = autoReason
    ?? (status === 'enrolled' ? '已選上' : status === 'registered' ? '已登記' : selfBlock ? '不能自己登記' : `${stageInfo.stage === 1 ? '一階' : '二階'}登記${stageInfo.needsConfirm ? '（請在官方系統確認）' : ''}`);

  // 同課多班比較表：只列有差別的欄位
  const siblings = useMemo(
    () => allCourses.filter((other) => other.code !== course.code && isSameSubject(sc, toScheduleCourse(other))),
    [allCourses, course.code, sc],
  );
  const sibling = siblings[0];
  const compareRows = useMemo(() => {
    if (!sibling) return [];
    const fields: { label: string; value: (c: Course) => string }[] = [
      { label: '老師', value: (c) => c.teacher || '未定' },
      { label: '時間', value: (c) => candidateScheduleSummary(toScheduleCourse(c), DAY_LABELS) || '未定' },
      { label: '授課語言', value: (c) => c.official.language || '中文' },
      { label: '教室', value: (c) => c.classroom || '—' },
      { label: '實習', value: (c) => practiceLabel(c) },
    ];
    return fields
      .map((field) => ({ label: field.label, here: field.value(course), other: field.value(sibling) }))
      .filter((row) => row.here !== row.other);
  }, [course, sibling]);

  const noSyllabus = syllabusNotUploaded(course);
  const syllabusUrl = noSyllabus ? null : safeExternalUrl(course.links.syllabus, ['newdoc.nccu.edu.tw', 'qrysub.nccu.edu.tw']);
  const remainingUrl = safeExternalUrl(course.links.remaining, ['selectcourse.nccu.edu.tw', 'qrysub.nccu.edu.tw']);
  const officialUrl = safeExternalUrl('https://qrysub.nccu.edu.tw/', ['qrysub.nccu.edu.tw']);
  const dcardUrl = safeExternalUrl(
    `https://www.dcard.tw/search?query=${encodeURIComponent(`政大 ${course.title} ${course.teacher}`.trim())}`,
    ['www.dcard.tw'],
  );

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
          <h3 tabIndex={-1} className="text-lg font-bold leading-snug outline-none">{course.title}</h3>
          <p className="tabular mt-1 text-sm text-base-content/80">
            {[course.teacher || '教師未定', when, formatCredits(course.credits), categoryLabel, stageLabel].join('・')}
          </p>
          <p className="tabular mt-0.5 text-xs text-base-content/75">
            課號 {course.code}{course.classroom ? `・教室 ${course.classroom}` : ''}{formattedTarget ? `・開課對象 ${formattedTarget}` : ''}
          </p>
        </div>

        {isBlocked && (
          <div role="alert" className="well grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 rounded-xl px-3 py-2.5 text-sm text-coral-ink">
            <CircleAlert className="mt-0.5 size-4.5 shrink-0" aria-hidden="true" />
            <span>{eligibility.reasons.join('；') || '這班有資格限制，你可能登記不到'}。</span>
          </div>
        )}

        {selfBlock && (
          <div role="alert" className="well grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 rounded-xl px-3 py-2.5 text-sm text-coral-ink">
            <CircleAlert className="mt-0.5 size-4.5 shrink-0" aria-hidden="true" />
            <span>{selfBlock}。</span>
          </div>
        )}

        {rollover && <p className="well rounded-xl px-3 py-2.5 text-sm">{rollover}。</p>}

        <CourseChips chips={displayChips} />

        {insights.summaryText && (
          <div className="well space-y-1.5 rounded-xl px-3 py-2.5 text-sm leading-relaxed">
            <p>{insights.summaryText}</p>
            {aiSummary && !aiSummary.stale && (
              <dl className="space-y-1 border-t border-base-300/70 pt-1.5 text-xs">
                {aiSummary.workload && (
                  <div>
                    <dt className="inline font-bold text-base-content">作業／負擔：</dt>
                    <dd className="inline text-base-content/85">{aiSummary.workload.value}</dd>
                  </div>
                )}
                {aiSummary.prerequisites && (
                  <div>
                    <dt className="inline font-bold text-base-content">先備知識：</dt>
                    <dd className="inline text-base-content/85">{aiSummary.prerequisites.value}</dd>
                  </div>
                )}
                {aiSummary.suitableFor && (
                  <div>
                    <dt className="inline font-bold text-base-content">適合對象：</dt>
                    <dd className="inline text-base-content/85">{aiSummary.suitableFor.value}</dd>
                  </div>
                )}
              </dl>
            )}
            {insights.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {insights.tags.map((tag) => (
                  <span key={tag} className="gchip">{tag}</span>
                ))}
              </div>
            )}
            <span className="block text-xs text-base-content/75">
              {insights.summarySource === 'ai'
                ? `AI 依課綱整理，以課綱為準${insights.summaryUpdatedAt ? `（${insights.summaryUpdatedAt.slice(0, 10)}）` : ''}${insights.stale ? '・課綱有更新，建議點開課綱確認' : ''}`
                : '摘自本學期課綱，以官方課綱為準'}
            </span>
          </div>
        )}

        {syllabusInsights?.gradingTotalOk === false && insights.gradingItems.length > 0 && (
          <p className="well rounded-xl px-3 py-2 text-xs text-base-content/85">課綱的配分加起來不是 100%，請直接看課綱。</p>
        )}
        {syllabusInsights?.gradingTotalOk !== false && insights.gradingItems.length > 0 && (
          <section aria-label="評分拆解" className="space-y-1">
            <h4 className="text-sm font-bold">評分拆解（課綱原文）</h4>
            <ul className="well divide-y divide-base-300 rounded-xl px-3 text-sm">
              {insights.gradingItems.map((item, index) => (
                <li key={`${item.label}-${index}`} className="py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold">{item.label}</span>
                    {item.weight && <span className="tabular font-bold text-mist-ink">{item.weight}</span>}
                  </div>
                  {item.quote && <p className="mt-0.5 text-xs text-base-content/75">「{item.quote}」</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {course.restrictionText && (
          <section aria-label="官方備註" className="space-y-1">
            <h4 className="text-sm font-bold">官方備註與修課限制</h4>
            <p className="well rounded-xl px-3 py-2 text-xs leading-relaxed text-base-content/85">
              {course.restrictionText}
            </p>
          </section>
        )}

        {!autoReason && <AddSign note={course.restrictionText} calendar={calendar} />}

        {sibling && compareRows.length > 0 && (
          <section aria-label="同課各班比較" className="space-y-1">
            <h4 className="text-sm font-bold">
              跟另一班差在哪{siblings.length > 1 ? `（共 ${siblings.length + 1} 班）` : ''}
            </h4>
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-base-300 text-left text-xs text-base-content/75">
                  <th className="py-1.5 pr-2 font-bold" />
                  <th className="px-2 py-1.5 font-bold">這班</th>
                  <th className="py-1.5 pl-2 font-bold">另一班</th>
                </tr>
              </thead>
              <tbody>
                {compareRows.map((row) => (
                  <tr key={row.label} className="border-b border-base-300">
                    <th className="py-1.5 pr-2 text-left text-xs font-bold text-base-content/75">{row.label}</th>
                    <td className="px-2 py-1.5">{row.here}</td>
                    <td className="py-1.5 pl-2">{row.other}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          {noSyllabus && <span className="inline-flex min-h-11 items-center px-1 text-sm text-base-content/75">還沒上傳課綱</span>}
          {syllabusUrl && (
            <a href={syllabusUrl} target="_blank" rel="noopener noreferrer" className="raised inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-bold text-mist-ink">
              課綱<ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          )}
          {remainingUrl && (
            <a href={remainingUrl} target="_blank" rel="noopener noreferrer" className="raised inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-bold text-mist-ink">
              剩餘名額<ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          )}
          {dcardUrl && (
            <a href={dcardUrl} target="_blank" rel="noopener noreferrer" className="raised inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-bold text-mist-ink">
              Dcard 心得<ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          )}
          {officialUrl && (
            <a href={officialUrl} target="_blank" rel="noopener noreferrer" className="raised inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-sm font-bold text-mist-ink">
              向官方確認最新資料<ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      <div className="z-10 mt-3 flex flex-wrap items-center gap-2 border-t border-base-300/70 bg-base-100 pt-2.5 md:sticky md:-bottom-4 md:-mx-4 md:px-4 md:pb-4 max-md:static max-md:mx-0 max-md:px-0 max-md:pb-1">
        {inWishlist ? (
          <>
            <button type="button" className="btn min-h-11 gap-1 text-sm" disabled>
              <Check className="size-4" aria-hidden="true" />已在志願表
            </button>
            {!existingEntry?.item.locked && (
              <button type="button" className="btn btn-danger btn-sm min-h-11 text-sm" onClick={() => onRemove(sc.key)}>
                移出
              </button>
            )}
          </>
        ) : isBlocked ? null : (
          <button type="button" className="btn btn-primary min-h-11 gap-1 text-sm" onClick={() => onAdd(course)}>
            <Plus className="size-4" aria-hidden="true" />加進志願表
          </button>
        )}
        {!inWishlist && (
          <button
            type="button"
            className={`btn btn-sm min-h-11 gap-1 text-sm ${isCandidate ? 'tab-selected text-mist-ink' : ''}`}
            aria-pressed={isCandidate}
            onClick={() => onToggleCandidate(course)}
          >
            <Heart className={`size-4 ${isCandidate ? 'fill-coral-ink text-coral-ink' : ''}`} aria-hidden="true" />
            {isCandidate ? '已在候選' : '加入候選'}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm min-h-11 gap-1 text-sm"
          onClick={() => onAskAi(`「${course.title}」（${course.teacher || '未定'}）這門課要做什麼？值不值得排進志願表？`)}
        >
          <Sparkles className="size-4 text-mist-ink" aria-hidden="true" />問小山這門課
        </button>
      </div>
    </div>
  );
}
