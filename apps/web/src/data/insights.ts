// 建置期課綱洞察（規格第 7 節）：從 corpus.jsonl 以固定規則抽出評分、考試、分組、點名與短摘要，
// 若有 data/ai-summaries/<term>.json（未來經使用者同意跑 AI 預先整理後產出）也一併驗證合併。
// 另存延遲載入檔 insights/<term>.json，不併入 3 MB 問課綱索引。

import {
  extractSyllabusInsights,
  parseSyllabusLine,
  validateAiSummaryAgainstSyllabus,
  type SyllabusEntry,
  type SyllabusInsights,
  type VerifiedAiCourseSummary,
} from '@campusward/engine';

export interface TermInsightsArtifact {
  term: string;
  syllabi: Record<string, SyllabusInsights>;
  ai?: Record<string, VerifiedAiCourseSummary>;
}

/** 建置期由 corpus.jsonl（與選填 AI 預先整理檔）產出緊湊 JSON。 */
export function buildInsightsArtifact(term: string, corpusJsonl: string, aiRawJson?: string): string {
  const entries = corpusJsonl
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseSyllabusLine)
    .filter((entry): entry is SyllabusEntry => entry !== null);
  const syllabi: Record<string, SyllabusInsights> = {};
  const byCode = new Map(entries.map((entry) => [entry.code, entry]));
  for (const entry of entries) {
    syllabi[entry.code] = extractSyllabusInsights(entry);
  }
  let ai: Record<string, VerifiedAiCourseSummary> | undefined;
  if (aiRawJson) {
    const rawList = JSON.parse(aiRawJson) as unknown[];
    if (Array.isArray(rawList)) {
      ai = {};
      for (const item of rawList) {
        const code = typeof item === 'object' && item && 'code' in item ? String((item as { code?: unknown }).code ?? '') : '';
        const syl = byCode.get(code);
        if (!syl) continue;
        try {
          ai[code] = validateAiSummaryAgainstSyllabus(item, syl);
        } catch {
          // 個資或格式不符直接略過拒收
        }
      }
    }
  }
  const payload: TermInsightsArtifact = { term, syllabi, ...(ai && Object.keys(ai).length ? { ai } : {}) };
  return JSON.stringify(payload);
}
