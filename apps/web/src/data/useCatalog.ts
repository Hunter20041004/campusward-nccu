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
    term: string;
    label: string;
    courses: Course[];
    calendars: SeasonCalendar[];
    insights: TermInsightsArtifact | null;
  };

export function useCatalog(source: CatalogSource): CatalogState {
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    (async () => {
      const terms = await source.listTerms();
      const term = defaultTerm(terms);
      const parsed = term ? parseTerm(term) : null;
      if (!term || !parsed) throw new Error('no term');
      const [courses, calendars] = await Promise.all([
        source.loadCourses(term),
        source.loadCalendars ? source.loadCalendars().catch(() => []) : Promise.resolve([]),
      ]);
      if (!active) return;
      setState({ status: 'ready', terms, term, label: termLabel(parsed), courses, calendars, insights: null });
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
  }, [source]);
  return state;
}
