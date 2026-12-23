import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { rowToCourse, type Course } from '@campusward/engine';
import { describe, expect, test, vi } from 'vitest';
import { createAiClient } from '../ai/client.ts';
import { memoryStorage } from '../test/memoryStorage.ts';
import { officialRow } from '../../../../packages/engine/test/fixtures/synthetic/official-rows.ts';
import { buildSyllabusArtifacts, loadSyllabusIndex } from '../qa/syllabusIndex.ts';
import type { SyllabusSource } from '../qa/syllabusSource.ts';
import { QaSection } from './QaSection.tsx';

const line = (code: string, title: string, grading: string) => JSON.stringify({ code, title, description: '', objectives: '', grading, prerequisite: '', weekly: [], weeklyText: '', hash: 'c'.repeat(64) });
const built = buildSyllabusArtifacts([line('900001001', '統計學', '期中考 30%，期末考 40%'), line('900003001', '英文（一）', '小組期末報告 60%')].join('\n'));
const source: SyllabusSource = {
  terms: async () => ['1151'],
  loadIndex: async () => loadSyllabusIndex(built.index),
  loadCourse: async (_, code) => JSON.parse(built.courses.get(code)!),
};
const courses: Course[] = [rowToCourse(officialRow({ subNum: '900003001', subNam: '英文（一）' }), { year: 115, semester: 1 }).course!];

async function ask(question: string, props: Partial<Parameters<typeof QaSection>[0]> = {}) {
  const generate = vi.fn(async () => JSON.stringify({ answer: '英文（一）期末是小組報告。', citations: ['900003001'] }));
  render(<QaSection source={source} term="1151" courses={courses} client={{ start: () => ({ generate, cancel: vi.fn() }) }} aiReady={false} {...props} />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('想問課程的什麼'), question);
  await user.click(screen.getByRole('button', { name: '查課綱' }));
  return generate;
}

describe('QaSection', () => {
  test('lists matching syllabus passages without a key and sends nothing', async () => {
    const generate = await ask('期末報告');
    const list = await screen.findByRole('list', { name: '找到的課綱段落' });
    expect(within(list).getByText('英文（一）')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /官方課綱/ })).toHaveAttribute('href', expect.stringMatching(/^https:\/\/newdoc\.nccu\.edu\.tw\//));
    expect(generate).not.toHaveBeenCalled();
  });

  test('answers from the passages when AI is ready', async () => {
    const generate = await ask('期末報告', { aiReady: true });
    expect(await screen.findByText('英文（一）期末是小組報告。')).toBeInTheDocument();
    expect(screen.getByText(/根據：英文（一）/)).toBeInTheDocument();
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test('says when this term has no syllabus data', async () => {
    await ask('期末', { source: { ...source, terms: async () => [] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('這學期的課綱資料還沒整理好');
  });
});

// 索引約 3 MB：打開「問課綱」就開始下載，打字的時間剛好拿來等。
describe('QaSection syllabus index download', () => {
  test('starts downloading the index as soon as the section opens, before any question', () => {
    const loadIndex = vi.fn(source.loadIndex);
    render(<QaSection source={{ ...source, loadIndex }} term="1151" courses={courses} client={{ start: () => ({ generate: vi.fn(), cancel: vi.fn() }) }} aiReady={false} />);
    return vi.waitFor(() => expect(loadIndex).toHaveBeenCalledTimes(1));
  });

  test('downloads the index only once when a question follows', async () => {
    const loadIndex = vi.fn(source.loadIndex);
    await ask('期末報告', { source: { ...source, loadIndex } });
    await screen.findByRole('list', { name: '找到的課綱段落' });
    expect(loadIndex).toHaveBeenCalledTimes(1);
  });

  test('says the first question is waiting for the download, and stops saying so once it arrives', async () => {
    let arrive!: () => void;
    const loadIndex = () => new Promise<ReturnType<typeof loadSyllabusIndex>>((resolve) => { arrive = () => resolve(loadSyllabusIndex(built.index)); });
    await ask('期末報告', { source: { ...source, loadIndex } });
    expect(await screen.findByText(/第一次使用要先下載這學期的課綱資料/)).toBeInTheDocument();
    arrive();
    await screen.findByRole('list', { name: '找到的課綱段落' });
    expect(screen.queryByText(/第一次使用要先下載這學期的課綱資料/)).toBeNull();
  });

  test('a download that failed when the section opened is retried by the first question', async () => {
    const loadIndex = vi.fn<typeof source.loadIndex>().mockRejectedValueOnce(new Error('offline')).mockImplementation(source.loadIndex);
    await ask('期末報告', { source: { ...source, loadIndex } });
    expect(await screen.findByRole('list', { name: '找到的課綱段落' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(loadIndex).toHaveBeenCalledTimes(2);
  });

  test('says so when the download fails again, and the next question tries once more', async () => {
    const loadIndex = vi.fn<typeof source.loadIndex>().mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockImplementation(source.loadIndex);
    await ask('期末報告', { source: { ...source, loadIndex } });
    expect(await screen.findByRole('alert')).toHaveTextContent('這學期的課綱資料還沒整理好');
    await userEvent.setup().click(screen.getByRole('button', { name: '查課綱' }));
    expect(await screen.findByRole('list', { name: '找到的課綱段落' })).toBeInTheDocument();
    expect(loadIndex).toHaveBeenCalledTimes(3);
  });
});

test('marks course codes in the AI answer that are not in the snapshot', async () => {
  const generate = vi.fn(async () => JSON.stringify({ answer: '可以看 999999999。', citations: [] }));
  render(<QaSection source={source} term="1151" courses={courses} client={{ start: () => ({ generate, cancel: vi.fn() }) }} aiReady />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('想問課程的什麼'), '期末報告');
  await user.click(screen.getByRole('button', { name: '查課綱' }));
  expect(await screen.findByText('（快照查無此課號）')).toBeInTheDocument();
});

test('announces results politely', async () => {
  await ask('期末報告');
  expect((await screen.findByRole('list', { name: '找到的課綱段落' })).closest('[aria-live="polite"]')).not.toBeNull();
});

test('offers 3 one-click example questions that immediately run local syllabus search without a key', async () => {
  const generate = vi.fn();
  render(<QaSection source={source} term="1151" courses={courses} client={{ start: () => ({ generate, cancel: vi.fn() }) }} aiReady={false} />);
  const examples = screen.getByRole('group', { name: '範例問題' });
  for (const label of ['期末交報告', '分組報告', '期中考比重']) {
    expect(within(examples).getByRole('button', { name: label })).toBeInTheDocument();
  }
  await userEvent.setup().click(within(examples).getByRole('button', { name: '期末交報告' }));
  expect(screen.getByLabelText('想問課程的什麼')).toHaveValue('期末交報告');
  const list = await screen.findByRole('list', { name: '找到的課綱段落' });
  expect(within(list).getByText('英文（一）')).toBeInTheDocument();
  expect(generate).not.toHaveBeenCalled();
});

test('shows the syllabus removal request link at the bottom', () => {
  render(<QaSection source={source} term="1151" courses={courses} client={{ start: () => ({ generate: vi.fn(), cancel: vi.fn() }) }} aiReady={false} />);
  const link = screen.getByRole('link', { name: /授課教師或學校如需申請移除課綱內容，請由此提交/ });
  expect(link).toHaveAttribute('href', 'https://github.com/Hunter20041004/campusward-nccu/issues/new?template=syllabus-removal.yml');
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noreferrer noopener');
  expect(link).toHaveClass('min-h-11');
});

test('shows each hit as its own card with the course title, the code in a separate element, the matched passage and the official link', async () => {
  await ask('期末報告');
  const list = await screen.findByRole('list', { name: '找到的課綱段落' });
  const [card] = within(list).getAllByRole('listitem');
  expect(within(card!).getByRole('heading', { name: /英文（一）/ })).toBeInTheDocument();
  expect(within(card!).getByText('900003001')).toBeInTheDocument();
  expect(within(card!).getByText(/小組期末報告 60%/)).toBeInTheDocument();
  expect(within(card!).getByRole('link', { name: /官方課綱/ })).toBeInTheDocument();
});

test('keeps every example question and the removal link at least 44px tall', () => {
  render(<QaSection source={source} term="1151" courses={courses} client={{ start: () => ({ generate: vi.fn(), cancel: vi.fn() }) }} aiReady={false} />);
  for (const name of ['期末交報告', '分組報告', '期中考比重']) expect(screen.getByRole('button', { name }).className).toContain('min-h-11');
  expect(screen.getByRole('link', { name: /申請移除課綱內容/ }).className).toContain('min-h-11');
});

// 2026-12-23 獨立審查：課綱索引約 3 MB，下載途中換了金鑰，問題不能送給還沒確認條款的那一家。
test('a question asked with one key is not sent with the next key', async () => {
  const fetchImpl = vi.fn(async () => new Response('{}', { status: 500 }));
  const client = createAiClient({ fetchImpl, session: memoryStorage() });
  client.setKey('AIzaSyTEST-not-a-real-key-000000000000', false);
  let release: () => void = () => {};
  const ready = new Promise<void>((resolve) => { release = resolve; });
  const slow = { ...source, loadIndex: async (term: string) => { await ready; return source.loadIndex(term); } };
  const user = userEvent.setup();
  render(<QaSection source={slow} term="1151" courses={courses} client={client} aiReady />);
  await user.type(screen.getByLabelText('想問課程的什麼'), '期末報告');
  await user.click(screen.getByRole('button', { name: '查課綱' }));
  client.setKey('sk-ant-api03-TEST-not-a-real-key-0000000000', false);
  release();
  expect(await screen.findByText(/剛才那次已經停下來/)).toBeInTheDocument();
  expect(fetchImpl).not.toHaveBeenCalled();
});
