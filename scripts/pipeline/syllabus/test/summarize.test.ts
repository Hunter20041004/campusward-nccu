import { describe, expect, test } from 'vitest';
import type { SyllabusEntry } from '@campusward/engine';
import {
  buildSummarizePrompt,
  estimateTokenCostUsd,
  parseModelSummaryJson,
  summarizeCourseWithClient,
} from '../summarize.ts';

const sampleSyllabus: SyllabusEntry = {
  code: '306049001',
  title: '程式設計一 Programming Language I',
  description: 'First programming course for MIS majors, designed for students with little or no programming experience. Emphasizes Java OOP.',
  objectives: 'Write clean Java programs using classes, inheritance, and polymorphism.',
  grading: 'All exams heavily reflect labs and assignments. Exam 1 30%, Exam 2 30%, Labs 40%.',
  prerequisite: '',
  weekly: [{ week: 7, topic: 'Exam 1' }],
  weeklyText: '',
  hash: 'hash-prog-1',
};

describe('syllabus AI pre-summary pipeline', () => {
  test('buildSummarizePrompt scrubs contact info and includes allowlisted tags', () => {
    const fakeMail = ['ta', 'example.com'].join('@');
    const fakePhone = ['0912', '345', '678'].join('-');
    const leaky: SyllabusEntry = {
      ...sampleSyllabus,
      description: `聯絡助教 ${fakeMail} 或 ${fakePhone}。` + sampleSyllabus.description,
    };
    const prompt = buildSummarizePrompt(leaky);
    expect(prompt.user).not.toContain(fakeMail);
    expect(prompt.user).not.toContain(fakePhone);
    expect(prompt.system).toContain('程式設計');
    expect(prompt.system).toContain('40');
  });

  test('parseModelSummaryJson strips markdown fences and accepts valid JSON object', () => {
    const raw = '```json\n{"summary":{"value":"用 Java 學物件導向程式設計。","quote":"First programming course for MIS majors"},"tags":["程式設計"]}\n```';
    const parsed = parseModelSummaryJson(raw);
    expect(parsed).toMatchObject({
      summary: { value: '用 Java 學物件導向程式設計。', quote: 'First programming course for MIS majors' },
      tags: ['程式設計'],
    });
  });

  test('summarizeCourseWithClient validates quotes strictly against original syllabus and drops fabricated quotes', async () => {
    const mockClient = async () => ({
      text: JSON.stringify({
        summary: {
          value: '針對資管系初學者的 Java 物件導向程式設計入門課。',
          quote: 'First programming course for MIS majors',
        },
        exams: {
          value: '兩次考試各佔 30%，搭配實作作業 40%',
          quote: 'Exam 1 30%, Exam 2 30%, Labs 40%.',
        },
        workload: {
          value: '每週要寫十份報告',
          quote: '這句根本不在課綱原文裡',
        },
        tags: ['程式設計', '不存在的標籤'],
      }),
      inputTokens: 800,
      outputTokens: 180,
    });

    const out = await summarizeCourseWithClient(sampleSyllabus, '2026-12-14', mockClient);
    expect(out.verified.code).toBe('306049001');
    expect(out.verified.stale).toBe(false);
    expect(out.verified.summary?.value).toContain('Java');
    expect(out.verified.exams?.value).toContain('30%');
    // Fabricated quote MUST be dropped by engine validator!
    expect(out.verified.workload).toBeUndefined();
    expect(out.verified.tags).toEqual(['程式設計']);
    expect(out.rawRecord.code).toBe('306049001');
    expect(out.rawRecord.syllabusHash).toBe('hash-prog-1');
  });

  test('estimateTokenCostUsd calculates standard and batch rates accurately', () => {
    expect(estimateTokenCostUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000, batch: false })).toBeCloseTo(6.0, 2);
    expect(estimateTokenCostUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000, batch: true })).toBeCloseTo(3.0, 2);
  });
});
