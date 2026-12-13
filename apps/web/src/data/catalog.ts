// 課程資料來源：建置期快照（data/snapshots/<學期>/）與人工時段更正（data/corrections/<學期>.json）。
// 以介面注入，測試時換成假資料。

import {
  applyCorrections,
  parseCorrections,
  parseSeasonCalendar,
  parseTerm,
  pickDefaultTerm,
  type Course,
  type SeasonCalendar,
  type Term,
} from '@campusward/engine';
import type { TermInsightsArtifact } from './insights.ts';

export interface TermInfo {
  term: string;
  count: number;
  fetchedAt: string;
}

export interface CatalogSource {
  listTerms(): Promise<TermInfo[]>;
  loadCourses(term: string): Promise<Course[]>;
  /** 選課季日程（選填；沒有資料或未實作時回傳空陣列，畫面隱藏時程列）。 */
  loadCalendars?(): Promise<SeasonCalendar[]>;
  /** 該學期的課綱評分與預先整理洞察（延遲載入，不阻塞首屏）。 */
  loadInsights?(term: string): Promise<TermInsightsArtifact | null>;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`${url} ${response.status}`);
  return response.json() as Promise<unknown>;
}

export const httpCatalogSource: CatalogSource = {
  async listTerms() {
    return (await getJson('/snapshots/index.json')) as TermInfo[];
  },
  async loadCourses(term) {
    const courses = (await getJson(`/snapshots/${term}/courses.json`)) as Course[];
    const corrections = await getJson(`/corrections/${term}.json`).then(parseCorrections).catch(() => null);
    return corrections ? courses.map((course) => applyCorrections(course, corrections)) : courses;
  },
  async loadCalendars() {
    const terms = await getJson('/calendar/index.json').catch(() => []);
    if (!Array.isArray(terms)) return [];
    const loaded = await Promise.all(
      terms
        .filter((term): term is string => typeof term === 'string' && /^\d{4}$/.test(term))
        .map((term) => getJson(`/calendar/${term}.json`).then(parseSeasonCalendar).catch(() => null)),
    );
    return loaded.filter((cal): cal is SeasonCalendar => cal !== null);
  },
  async loadInsights(term) {
    return (await getJson(`/insights/${term}.json`).catch(() => null)) as TermInsightsArtifact | null;
  },
};

/** 預設學期：已有資料的最新學期。 */
export function defaultTerm(terms: readonly TermInfo[]): string | null {
  const parsed = terms.map(({ term }) => parseTerm(term)).filter((term): term is Term => term !== null);
  const picked = pickDefaultTerm(parsed);
  return picked ? `${picked.year}${picked.semester}` : null;
}
