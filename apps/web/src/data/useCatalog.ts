import type { Course, SeasonCalendar } from '@campusward/engine';
import { termLabel, parseTerm } from '@campusward/engine';
import { useEffect, useState } from 'react';
import { defaultTerm, type CatalogSource, type TermInfo } from './catalog.ts';
import type { TermInsightsArtifact } from './insights.ts';

export type CatalogState =
  | { status: 'loading' }
  | { status: 'error' }
  | {
    status: 'ready';
    terms: TermInfo[];
    /** 最新的學期；現在看的不是它就只能看、不能改。 */
    latest: string;
    term: string;
    label: string;
    courses: Course[];
    calendars: SeasonCalendar[];
    insights: TermInsightsArtifact | null;
  };

/** wanted：想看的學期；沒給或資料裡沒有就用最新的。 */
export function useCatalog(source: CatalogSource, wanted: string | null = null): CatalogState {
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    (async () => {
      const terms = await source.listTerms();
      const latest = defaultTerm(terms);
      const term = wanted && terms.some((item) => item.term === wanted) ? wanted : latest;
      const parsed = term ? parseTerm(term) : null;
      if (!latest || !term || !parsed) throw new Error('no term');
      const [courses, calendars] = await Promise.all([
        source.loadCourses(term),
        source.loadCalendars ? source.loadCalendars().catch(() => []) : Promise.resolve([]),
      ]);
      if (!active) return;
      setState({ status: 'ready', terms, latest, term, label: termLabel(parsed), courses, calendars, insights: null });
      // 課綱評分與預先整理洞察延遲載入，不阻塞首屏課表呈現。
      if (source.loadInsights) {
        const insights = await source.loadInsights(term).catch(() => null);
        if (active && insights) {
          setState((prev) => (prev.status === 'ready' && prev.term === term ? { ...prev, insights } : prev));
        }
      }
    })().catch(() => {
      if (active) setState({ status: 'error' });
    });
    return () => {
      active = false;
    };
  }, [source, wanted]);
  return state;
}
