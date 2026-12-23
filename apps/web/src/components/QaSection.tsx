import { NCCU_HOSTS, safeExternalUrl, syllabusNotUploaded, type Course } from '@campusward/engine';
import { BookOpenText, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiClient } from '../ai/client.ts';
import { useAiRun } from '../ai/useAiRun.ts';
import { AnswerText } from './AnswerText.tsx';
import { askSyllabi, type QaContext, type QaResult } from '../qa/answer.ts';
import type { SyllabusIndex } from '../qa/syllabusIndex.ts';
import { choosePassages } from '../qa/passages.ts';
import { searchSyllabi } from '../qa/syllabusSearch.ts';
import type { SyllabusSource } from '../qa/syllabusSource.ts';

export interface QaSectionProps {
  source: SyllabusSource;
  term: string;
  courses: readonly Course[];
  client: Pick<AiClient, 'start'>;
  /** 學生已確認條款並設定金鑰：才送給 AI，否則只顯示本機搜尋到的課綱段落。 */
  aiReady: boolean;
}

const MAX_COURSES = 5;
// 每學期都查得到東西的問法；不放課名（那門課下學期可能沒開），也不放「不用…」（只會查到寫著要做的課）。
const EXAMPLE_QUESTIONS = ['期末交報告', '分組報告', '期中考比重'] as const;
const SYLLABUS_REMOVAL_URL = safeExternalUrl(
  'https://github.com/Hunter20041004/campusward-nccu/issues/new?template=syllabus-removal.yml',
  ['github.com'],
);

function SyllabusLink({ course }: { course: Course | undefined }) {
  if (course && syllabusNotUploaded(course)) return null;
  const href = safeExternalUrl(course?.links.syllabus, NCCU_HOSTS);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-mist-ink underline underline-offset-4">
      官方課綱<ExternalLink className="size-3" aria-hidden="true" /><span className="sr-only">（開新分頁，政大官方網站）</span>
    </a>
  );
}

/** 課綱問答（計畫 4.5）：先在本機課綱索引找段落；有金鑰時 AI 只根據這些段落回答。 */
export function QaSection({ source, term, courses, client, aiReady }: QaSectionProps) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<QaContext[] | null>(null);
  const [answer, setAnswer] = useState<QaResult | null>(null);
  const [indexLoaded, setIndexLoaded] = useState(false);
  const index = useRef<{ source: SyllabusSource; term: string; loading: Promise<SyllabusIndex | null> } | null>(null);
  const byCode = new Map(courses.map((course) => [course.code, course]));

  // 同一個來源與學期只下載一次；沒載到（斷線、這學期沒資料）就忘掉，下次再試。
  const loadIndex = () => {
    if (index.current?.source !== source || index.current.term !== term) {
      const loading = source.terms().then((terms) => (terms.includes(term) ? source.loadIndex(term) : null)).catch(() => null);
      index.current = { source, term, loading };
      setIndexLoaded(false);
      void loading.then((loaded) => {
        if (index.current?.loading !== loading) return;
        if (loaded) setIndexLoaded(true);
        else index.current = null;
      });
    }
    return index.current.loading;
  };

  // 索引約 3 MB：打開「問課綱」就開始下載，打字的時間剛好拿來等。
  useEffect(() => {
    void loadIndex();
  }, [source, term]);

  const aiRun = useAiRun(client);
  const ask = async (override?: string) => {
    const text = (override ?? question).trim();
    if (!text || busy) return;
    // 先綁定現在這把金鑰：下面要等課綱下載，途中換了金鑰就不能再送。
    const run = aiReady ? aiRun.begin() : null;
    setBusy(true);
    setError('');
    setFound(null);
    setAnswer(null);
    try {
      const loaded = await loadIndex();
      if (!loaded) {
        setError('這學期的課綱資料還沒整理好，請先用搜課找課，或到官方課綱查看。');
        return;
      }
      const hits = searchSyllabi(loaded, text, 60);
      const codes = [...new Set(hits.map(({ code }) => code))].slice(0, MAX_COURSES);
      const context = (await Promise.all(codes.map(async (code) => {
        const syllabus = await source.loadCourse(term, code);
        if (!syllabus) return null;
        const passages = choosePassages(syllabus, hits.filter((hit) => hit.code === code).map(({ passage }) => passage), text);
        return { code, title: byCode.get(code)?.title ?? syllabus.passages[0]?.text ?? code, passages };
      }))).filter((entry): entry is QaContext => entry !== null && entry.passages.length > 0);
      setFound(context);
      if (context.length && run) setAnswer(await askSyllabi({ client: run, question: text, context }));
    } catch {
      setError('讀不到課綱資料，請檢查網路後再試。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="qa-heading" className="space-y-2 well px-3 py-2">
      <h3 id="qa-heading" className="flex items-center gap-1.5 font-semibold">
        <BookOpenText className="size-4" aria-hidden="true" />問課綱
      </h3>
      <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
        <label className="input input-sm min-h-11 flex-1">
          <span className="sr-only">想問課程的什麼</span>
          <input value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)} placeholder="例如：哪些課期末是交報告？" />
        </label>
        <button type="submit" className="btn btn-sm min-h-11" disabled={busy || !question.trim()}>
          {busy ? '查詢中…' : '查課綱'}
        </button>
      </form>
      <div role="group" aria-label="範例問題" className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-base-content/75">試試看：</span>
        {EXAMPLE_QUESTIONS.map((example) => (
          <button
            key={example}
            type="button"
            className="btn btn-sm min-h-11 text-xs"
            disabled={busy}
            onClick={() => { setQuestion(example); void ask(example); }}
          >
            {example}
          </button>
        ))}
      </div>
      {!aiReady && <p className="text-xs text-base-content/75">沒有金鑰也能查：會列出課綱裡相關的段落；設定金鑰後 AI 會根據這些段落回答。</p>}
      <div aria-live="polite" className="space-y-2">
        {busy && !indexLoaded && <p className="text-xs text-base-content/75">第一次使用要先下載這學期的課綱資料（約 3 MB），網路慢時要等一下；下載過一次，之後就很快。</p>}
        {error && <p role="alert" className="text-coral-ink">{error}</p>}
        {answer?.status === 'failed' && <p role="alert" className="text-coral-ink">{answer.message}</p>}
        {answer?.status === 'ok' && (
          <div className="raised space-y-1 rounded-2xl px-3 py-2">
            <AnswerText text={answer.answer} knownCodes={new Set(byCode.keys())} />
            <p className="text-xs text-base-content/75">
              AI 只根據下面的課綱段落回答，可能有誤，以官方課綱為準。
              {answer.citations.length > 0 && ` 根據：${answer.citations.map((code) => byCode.get(code)?.title ?? code).join('、')}`}
            </p>
          </div>
        )}
        {found && !found.length && <p>課綱裡找不到相關內容，換個說法試試。{courses.some(syllabusNotUploaded) && '有些課還沒上傳課綱，查不到。'}</p>}
        {found && found.length > 0 && (
          <ul aria-label="找到的課綱段落" className="space-y-2">
            {found.map(({ code, title, passages }) => (
              <li key={code} className="space-y-1 border-t border-base-300 pt-2">
                <div className="flex flex-wrap items-baseline gap-x-1">
                  <h4 className="font-medium">{title}</h4>
                  <span className="text-base-content/75">· <span>{code}</span></span>
                </div>
                <div>
                  {passages.map(({ section, text }) => (
                    <p key={`${section}${text.slice(0, 20)}`} className="line-clamp-3 text-xs">
                      <span className="font-medium">{section}：</span>{text}
                    </p>
                  ))}
                </div>
                <div>
                  <SyllabusLink course={byCode.get(code)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {SYLLABUS_REMOVAL_URL && (
        <p className="border-t border-base-300/70 pt-2 text-xs text-base-content/75">
          <a
            href={SYLLABUS_REMOVAL_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-11 items-center gap-1 text-mist-ink underline underline-offset-4"
          >
            授課教師或學校如需申請移除課綱內容，請由此提交
            <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
          </a>
        </p>
      )}
    </section>
  );
}
