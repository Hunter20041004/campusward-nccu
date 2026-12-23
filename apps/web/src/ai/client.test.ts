import { describe, expect, test, vi } from 'vitest';
import { memoryStorage } from '../test/memoryStorage.ts';
import { createAiClient, AiError, KEY_STORAGE } from './client.ts';

const KEY = 'AIzaSyTEST-not-a-real-key-000000000000';
const NEW_KEY = 'AQ.TEST-not-a-real-key_0000000000000000000000000000';
const ok = (text: string, finishReason = 'STOP') => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason }] }), { status: 200 });
const failure = (status: number, reason?: string, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({
  error: { code: status, message: `upstream says ${KEY}`, status: 'X', details: reason ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason }] : [], ...extra },
}), { status });

function client(response: Response | Error) {
  const fetchImpl = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const session = memoryStorage();
  const gemini = createAiClient({ fetchImpl, session });
  gemini.setKey(KEY, false);
  return { gemini, fetchImpl, session };
}
const kindOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'none';
  } catch (error) {
    expect(error).toBeInstanceOf(AiError);
    expect(String((error as Error).message)).not.toContain(KEY);
    return (error as AiError).kind;
  }
};
const call = { system: '規則', user: '{}' } as const;

describe('Gemini client', () => {
  test('sends the key only in the x-goog-api-key header and asks for JSON', async () => {
    const { gemini, fetchImpl } = client(ok('{"actions":[]}'));
    expect(await gemini.start().generate(call)).toBe('{"actions":[]}');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    expect(url).not.toContain('key=');
    expect(new Headers(init.headers).get('x-goog-api-key')).toBe(KEY);
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(body).toMatchObject({ systemInstruction: { parts: [{ text: '規則' }] }, generationConfig: { responseMimeType: 'application/json' } });
  });

  test.each([
    [failure(400, 'API_KEY_INVALID'), 'invalid-key'],
    [failure(400), 'bad-request'],
    [failure(401), 'bad-request'],
    [failure(403, 'API_KEY_SERVICE_BLOCKED'), 'permission'],
    [failure(429, 'RATE_LIMIT_EXCEEDED'), 'quota'],
    [failure(400, 'RESOURCE_EXHAUSTED'), 'quota'],
    [failure(503), 'server'],
    [new TypeError('Failed to fetch'), 'network'],
    [ok('', 'SAFETY'), 'blocked'],
    [new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), { status: 200 }), 'blocked'],
    [ok('{"actions":', 'MAX_TOKENS'), 'truncated'],
    [ok(''), 'empty'],
  ])('classifies %# by the error reason, not the status alone', async (response, kind) => {
    expect(await kindOf(client(response).gemini.start().generate(call))).toBe(kind);
  });

  test('keeps the key in memory only unless the student asks to remember it for this tab', () => {
    const { gemini, session } = client(ok(''));
    expect(gemini.hasKey()).toBe(true);
    expect(JSON.stringify(session.values)).not.toContain(KEY);
    gemini.setKey(KEY, true);
    expect(session.values[KEY_STORAGE]).toBe(KEY);
    gemini.removeKey();
    expect(gemini.hasKey()).toBe(false);
    expect(session.values[KEY_STORAGE]).toBeUndefined();
  });

  test('restores a remembered key in the same tab', () => {
    const gemini = createAiClient({ fetchImpl: vi.fn(), session: memoryStorage({ [KEY_STORAGE]: KEY }) });
    expect(gemini.hasKey()).toBe(true);
  });

  test('refuses to call without a key', async () => {
    const fetchImpl = vi.fn();
    const gemini = createAiClient({ fetchImpl, session: memoryStorage() });
    expect(await kindOf(gemini.start().generate(call))).toBe('no-key');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 2026-12-23：Google 從 2026-05-28 起發的金鑰改成「AQ.」開頭，中間有一個點；舊的檢查不收，新申請的學生全部卡在這裡。
  test('accepts the newer Google AI Studio keys that start with AQ. and contain a dot', async () => {
    const fetchImpl = vi.fn(async () => ok('{}'));
    const gemini = createAiClient({ fetchImpl, session: memoryStorage() });
    gemini.setKey(NEW_KEY, true);
    expect(gemini.hasKey()).toBe(true);
    await gemini.start().generate(call);
    expect(new Headers((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].headers).get('x-goog-api-key')).toBe(NEW_KEY);
    expect(createAiClient({ fetchImpl, session: memoryStorage({ [KEY_STORAGE]: NEW_KEY }) }).hasKey()).toBe(true);
  });

  test('a new-style key that Google does not accept yet is an invalid key, and the message says to wait a minute', async () => {
    const response = new Response(JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'x', details: [{ reason: 'ACCESS_TOKEN_TYPE_UNSUPPORTED' }] } }), { status: 401 });
    const { gemini } = client(response);
    await expect(gemini.start().generate(call)).rejects.toMatchObject({ kind: 'invalid-key', message: expect.stringContaining('剛建立的金鑰要等一分鐘') });
  });

  test('rejects a key with characters that cannot be a Gemini key', () => {
    const gemini = createAiClient({ fetchImpl: vi.fn(), session: memoryStorage() });
    expect(() => gemini.setKey('not a key\n', false)).toThrow(AiError);
    expect(gemini.hasKey()).toBe(false);
  });
});

test('sends a screenshot as inline data before the text', async () => {
  const fetchImpl = vi.fn(async () => ok('{"recognizedCourses":[]}'));
  const gemini = createAiClient({ fetchImpl, session: memoryStorage() });
  gemini.setKey(KEY, false);
  await gemini.start().generate({ ...call, image: { mimeType: 'image/png', data: 'AAAA' } });
  const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { contents: { parts: unknown[] }[] };
  expect(body.contents[0]!.parts).toEqual([{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }, { text: '{}' }]);
});

test.each([
  [new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', message: 'models/x is not found' } }), { status: 404 })],
  [new Response(JSON.stringify({ error: { code: 400, status: 'FAILED_PRECONDITION', message: 'User location is not supported' } }), { status: 400 })],
])('does not ask the student to rephrase when the model cannot be used', async (response) => {
  const fetchImpl = vi.fn(async () => response);
  const gemini = createAiClient({ fetchImpl, session: memoryStorage() });
  gemini.setKey(KEY, false);
  await expect(gemini.start().generate(call)).rejects.toMatchObject({
    kind: 'unavailable',
    message: expect.stringContaining('https://github.com/Hunter20041004/campusward-nccu/issues'),
  });
});

// 2026-11-18 真金鑰實測：主模型在尖峰時 100 秒以上不回應，畫面無限期停在「AI 處理中」。
describe('Gemini client waiting limit', () => {
  /** 像真的 fetch：不回應，直到被中止才失敗。 */
  const hanging = () => vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  }));
  const withKey = (fetchImpl: typeof fetch, timeoutMs?: number) => {
    const gemini = createAiClient({ fetchImpl, session: memoryStorage(), ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    gemini.setKey(KEY, false);
    return gemini;
  };

  test('gives up after 45 seconds without a reply and says so, instead of waiting forever', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = hanging();
      const pending = kindOf(withKey(fetchImpl).start().generate(call));
      await vi.advanceTimersByTimeAsync(44_999);
      expect(fetchImpl.mock.calls[0]![1]!.signal!.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  test('the waiting-limit message tells the student what happened and what to do', async () => {
    const error = await withKey(hanging(), 5).start().generate(call).catch((caught: unknown) => caught);
    expect((error as AiError).message).toMatch(/太久沒有回覆/);
    expect((error as AiError).message).toMatch(/再試/);
  });

  test('also gives up when the reply starts but its body never finishes', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ({
      ok: true,
      status: 200,
      json: () => new Promise((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); }),
    } as unknown as Response));
    expect(await kindOf(withKey(fetchImpl, 5).start().generate(call))).toBe('timeout');
  });

  test('a reply in time is not cut off later, and a dropped connection is still a network error', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(async () => ok('{"actions":[]}'));
      expect(await withKey(fetchImpl).start().generate(call)).toBe('{"actions":[]}');
      await vi.advanceTimersByTimeAsync(60_000);
      expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].signal!.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    expect(await kindOf(withKey(vi.fn(async () => { throw new TypeError('Failed to fetch'); })).start().generate(call))).toBe('network');
  });
});
