import { candidateScheduleSummary, checkCourseLive, NCCU_HOSTS, REVIEW_HOSTS, reviewSearchUrls, safeExternalUrl, syllabusNotUploaded, toScheduleCourse, type Course, type LiveCheck, type LiveField } from '@campusward/engine';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { FEATURES } from '../features.ts';
import { DAY_LABELS, formatCredits } from './labels.ts';

const FIELD_LABELS: Record<LiveField, string> = {
  title: '課名', teacher: '教師', credits: '學分', scheduleText: '上課時間', classroom: '教室', meetings: '節次', restrictionText: '修課限制',
};
const liveValue = (course: Course, field: LiveField) => (field === 'meetings' ? course.scheduleText : String(course[field] ?? '')) || '（空白）';

/** 只把學期與課號送到政大公開查詢（隱私說明頁有寫）。 */
function LiveCheckButton({ course, fetchImpl }: { course: Course; fetchImpl: (url: URL) => Promise<Response> }) {
  const [state, setState] = useState<LiveCheck | 'loading' | null>(null);
  const run = async () => {
    setState('loading');
    setState(await checkCourseLive(course, fetchImpl));
  };
  return (
    <div aria-live="polite" className="space-y-1">
      <button type="button" className="btn btn-sm min-h-11 gap-1.5" onClick={() => void run()} disabled={state === 'loading'}>
        <RefreshCw className="size-4" aria-hidden="true" />{state === 'loading' ? '確認中…' : '向官方確認最新資料'}
      </button>
      {state && state !== 'loading' && (
        state.status === 'same' ? <p>和政大課程查詢目前的資料相同。</p>
          : state.status === 'missing' ? <p className="text-coral-ink">政大課程查詢目前查不到這門課，可能已停開，請到學校系統確認。</p>
            : state.status === 'failed' ? <p className="text-coral-ink">連不上政大課程查詢，請稍後再試。</p>
              : (
                <div className="course-conflict rounded-2xl px-3 py-2">
                  <p className="font-medium">學校已更新這門課（以學校為準）：</p>
                  <ul className="list-disc pl-5">
                    {state.fields.filter((field) => field !== 'meetings' || !state.fields.includes('scheduleText')).map((field) => (
                      <li key={field}>{FIELD_LABELS[field]}：{liveValue(course, field)} → {liveValue(state.live, field)}</li>
                    ))}
                  </ul>
                </div>
              )
      )}
    </div>
  );
}

export function SafeLink({ href, label, hosts = NCCU_HOSTS, note = '開新分頁，政大官方網站' }: { href: string | undefined; label: string; hosts?: readonly string[]; note?: string }) {
  // 所有外部連結都經引擎的 safeExternalUrl（官方連結只放行 https 政大網域；心得搜尋只放行 Dcard 與 Google）。
  const safe = safeExternalUrl(href, hosts);
  if (!safe) return null;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 rounded-field px-1 text-sm font-medium text-mist-ink underline underline-offset-4">
      {label}
      <ExternalLink className="size-3.5" aria-hidden="true" />
      <span className="sr-only">（{note}）</span>
    </a>
  );
}

const USUAL: Record<string, string> = { 授課語言: '中文', 學制: '學士班', 學期: '單學期科目', 選課方式: '一般' };

export function CourseDetails({ course, id, withBasics = false, omit = [], fetchImpl = (url) => fetch(url, { headers: { accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer' }) }: { course: Course; id: string; /** 課表面板用：在最前面加教師、課號、學分、時間（搜尋列表本身已有這些欄位）。 */ withBasics?: boolean; /** 外面已經顯示過的欄位（例如手機小卡最上面那行的教師、時間、教室），這裡不再列。 */ omit?: readonly string[]; fetchImpl?: (url: URL) => Promise<Response> }) {
  const { official, notes } = course;
  const reviews = reviewSearchUrls(course);
  const basics: [string, string][] = withBasics ? [
    ['教師', course.teacher],
    ['課號', course.code],
    ['學分', formatCredits(course.credits)],
    ['時間', candidateScheduleSummary(toScheduleCourse(course), DAY_LABELS, undefined, { clock: true })],
  ] : [];
  const rows = ([
    ...basics,
    ['教室', course.classroom],
    ['修別', official.requirementKind],
    ['開課班級', official.targetGroup],
    ['授課語言', official.language],
    ['學制', official.degreeLevel],
    ['學期', official.semesterSpan],
    ['選課方式', official.enrollmentType],
    ['遠距', official.remoteMode],
    // 幾乎每門課都一樣的值不列（中文、學士班、單學期、一般選課），不一樣的才是學生要知道的。
  ] as [string, string][]).filter(([label, value]) => Boolean(value) && USUAL[label] !== value && !omit.includes(label));
  const noteGroups = ([
    ['上課方式', notes.deliveryNotes],
    ['學程與分類', notes.programTags],
    // 上面的「修課限制」已經寫過的不再列一次。
    ['其他說明', notes.informationNotes.filter((note) => !course.restrictionText?.includes(note))],
  ] as [string, string[]][]).filter(([, values]) => values.length > 0);
  return (
    <section id={id} aria-label={`${course.title} 詳細資料`} className="well mt-3 space-y-3 rounded-2xl p-3 text-sm">
      {course.restrictionText && (
        <p className="course-apricot rounded-2xl px-3 py-2">
          <span className="font-medium">修課限制：</span>
          {course.restrictionText}
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-base-content/75">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {noteGroups.map(([label, values]) => (
        <div key={label}>
          <p className="font-medium">{label}</p>
          <ul className="mt-0.5 list-disc space-y-0.5 pl-5">
            {values.map((value) => <li key={value}>{value}</li>)}
          </ul>
        </div>
      ))}
      {course.events.length > 0 && (
        <div>
          <p className="font-medium">考試與活動</p>
          <ul className="mt-0.5 list-disc pl-5">
            {course.events.map((event) => <li key={`${event.label}${event.date ?? ''}`}>{[event.date, event.label].filter(Boolean).join(' ')}</li>)}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-x-3">
        {syllabusNotUploaded(course)
          ? <span className="inline-flex min-h-11 items-center px-1 text-base-content/75">還沒上傳課綱</span>
          : <SafeLink href={course.links.syllabus} label="課綱" />}
        <SafeLink href={course.links.remaining} label="即時餘額" />
        <SafeLink href={course.links.teacher} label="教師資訊" />
        {/* 心得搜尋：只把課名與教師放進搜尋網址、開新分頁，本站不抓取也不儲存（隱私說明頁有寫）。 */}
        <SafeLink href={reviews.dcard} label="在 Dcard 搜尋心得" hosts={REVIEW_HOSTS} note="開新分頁，外部網站，會送出課名與教師" />
        <SafeLink href={reviews.google} label="Google 搜尋" hosts={REVIEW_HOSTS} note="開新分頁，外部網站，會送出課名與教師" />
      </div>
      {FEATURES.liveCheck && <LiveCheckButton course={course} fetchImpl={fetchImpl} />}
    </section>
  );
}
