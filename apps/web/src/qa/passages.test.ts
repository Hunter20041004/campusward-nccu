import { describe, expect, test } from 'vitest';
import { choosePassages } from './passages.ts';
import type { CourseSyllabus } from './syllabusSource.ts';

// 與 2026-12-15 真金鑰實測的「近代台灣人物」（041089001）相同：評分段落沒有「評分」「打分數」這些字，關鍵字搜尋只會命中課名與簡介。
const syllabus: CourseSyllabus = {
  code: '041089001',
  passages: [
    { section: '課名', text: '近代台灣人物 Historical Figures in Modern Taiwan' },
    { section: '簡介', text: '本課程提供一系列針對近代台灣人物的深度分析' },
    { section: '每週主題', text: '第 1 週 導論' },
    { section: '評分', text: '1. 出席 20% 2. 期中English proposal 與 口頭報告 30% 3. 期末書面學期報告 50%' },
  ],
};

describe('choosePassages', () => {
  test.each([
    '近代台灣人物怎麼打分數？要分組嗎？',
    '近代台灣人物的評分方式',
    '這門課有考試嗎',
    '要交報告嗎',
    '會點名嗎',
    '這門要不要考',
    '會考嗎',
    '應該不用考吧',
    '有加分嗎',
    '要上台嗎',
    '要口頭發表嗎',
    'Midterm 佔多少',
    'grading policy?',
  ])('adds the grading passage when the question is about grading, exams, reports, groups or attendance: %s', (question) => {
    const chosen = choosePassages(syllabus, [0, 1], question);
    expect(chosen.map(({ section }) => section)).toContain('評分');
    expect(chosen.length).toBeLessThanOrEqual(3);
  });

  test('keeps the grading passage even when the search already filled the per-course limit', () => {
    const chosen = choosePassages(syllabus, [0, 1, 2], '怎麼打分數');
    expect(chosen.map(({ section }) => section)).toEqual(['評分', '課名', '簡介']);
  });

  test.each(['這門課在講什麼', '我在考慮要不要修這門', '有推薦的參考書嗎'])('leaves other questions to the search hits only: %s', (question) => {
    expect(choosePassages(syllabus, [0, 1], question).map(({ section }) => section)).toEqual(['課名', '簡介']);
  });

  test('does not duplicate a grading passage the search already found, and copes with courses that have none', () => {
    expect(choosePassages(syllabus, [3, 0], '評分').map(({ section }) => section)).toEqual(['評分', '課名']);
    const noGrading: CourseSyllabus = { code: 'x', passages: syllabus.passages.slice(0, 2) };
    expect(choosePassages(noGrading, [0, 1], '怎麼打分數').map(({ section }) => section)).toEqual(['課名', '簡介']);
  });
});
