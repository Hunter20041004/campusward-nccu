import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createPlannerState, rowToCourse, type Course } from '@campusward/engine';
import type { ReactElement } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { AiPanel } from '../components/AiPanel.tsx';
import { CareerSection } from '../components/CareerSection.tsx';
import { QaSection } from '../components/QaSection.tsx';
import { ScreenshotImport } from '../components/ScreenshotImport.tsx';
import { buildSyllabusArtifacts, loadSyllabusIndex } from '../qa/syllabusIndex.ts';
import type { SyllabusSource } from '../qa/syllabusSource.ts';
import { memoryStorage } from '../test/memoryStorage.ts';
import { createAiClient, type AiClient } from './client.ts';

// 2026-12-23 第二輪審查：切到別的功能後，背後的工作還在問，付費金鑰會為了看不到的答案扣錢。
const CLAUDE = 'sk-ant-api03-TEST-not-a-real-key-0000000000';
const courses: Course[] = [rowToCourse(officialRow({ subNum: '900003001', subNam: '英文（一）' }), { year: 115, semester: 1 }).course!];
const line = JSON.stringify({ code: '900003001', title: '英文（一）', description: '', objectives: '', grading: '小組期末報告 60%', prerequisite: '', weekly: [], weeklyText: '', hash: 'c'.repeat(64) });
const built = buildSyllabusArtifacts(line);
const source: SyllabusSource = {
  terms: async () => ['1151'],
  loadIndex: async () => loadSyllabusIndex(built.index),
  loadCourse: async (_, code) => JSON.parse(built.courses.get(code)!),
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

function show(view: (client: AiClient) => ReactElement) {
  const signals: AbortSignal[] = [];
  const fetchImpl = vi.fn((_url: string, init: RequestInit) => { signals.push(init.signal!); return new Promise<Response>(() => {}); });
  const client = createAiClient({ fetchImpl: fetchImpl as unknown as typeof fetch, session: memoryStorage() });
  client.setKey(CLAUDE, false);
  return { ...render(view(client)), user: userEvent.setup(), signals };
}
const qa = (from: SyllabusSource) => (client: AiClient) => <QaSection source={from} term="1151" courses={courses} client={client} aiReady />;
const png = () => new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });

describe('leaving a screen hangs up its AI request', () => {
  const askSyllabus = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByLabelText('想問課程的什麼'), '期末報告');
    await user.click(screen.getByRole('button', { name: '查課綱' }));
  };

  test('syllabus question already on its way', async () => {
    const { user, unmount, signals } = show(qa(source));
    await askSyllabus(user);
    await vi.waitFor(() => { expect(signals).toHaveLength(1); });
    unmount();
    expect(signals[0]!.aborted).toBe(true);
  });

  test('syllabus question still waiting for the course data is never sent', async () => {
    let release: () => void = () => {};
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const { user, unmount, signals } = show(qa({ ...source, loadIndex: async (term) => { await ready; return source.loadIndex(term); } }));
    await askSyllabus(user);
    unmount();
    release();
    await settle();
    expect(signals).toHaveLength(0);
  });

  test('career direction', async () => {
    const { user, unmount, signals } = show((client) => <CareerSection client={client} termLabel="115-1" courses={courses} candidateKeys={new Set()} onAddCandidates={vi.fn()} />);
    await user.type(screen.getByLabelText('想走的職涯方向'), '資料分析師');
    await user.click(screen.getByRole('button', { name: '找相關的課' }));
    expect(signals).toHaveLength(1);
    unmount();
    expect(signals[0]!.aborted).toBe(true);
  });

  test('screenshot picked just before leaving is not uploaded', async () => {
    const { user, unmount, signals } = show((client) => <ScreenshotImport client={client} company="Anthropic" termLabel="115-1" planner={createPlannerState()} courses={courses} onAddCandidates={vi.fn()} />);
    await user.upload(screen.getByLabelText('選擇課表截圖'), png());
    unmount();
    await settle();
    expect(signals.every(({ aborted }) => aborted)).toBe(true);
  });

  test('timetable planning', async () => {
    const { user, unmount, signals } = show((client) => <AiPanel client={client} termLabel="115-1" planner={createPlannerState()} catalog={new Map()} courses={courses} ready onApply={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '設定 AI' }));
    await user.click(screen.getByRole('checkbox', { name: /我已年滿 18 歲/ }));
    await user.type(screen.getByLabelText('想怎麼排'), '加英文');
    await user.click(screen.getByRole('button', { name: '送出' }));
    await vi.waitFor(() => { expect(signals).toHaveLength(1); });
    unmount();
    expect(signals[0]!.aborted).toBe(true);
  });
});
