import { describe, expect, test, vi } from 'vitest';
import { memoryStorage } from '../test/memoryStorage.ts';
import { AiError, createAiClient, KEY_STORAGE } from './client.ts';
import { ADAPTERS, detectProvider, PROVIDERS } from './providers.ts';

// 2026-12-23 使用者要求：小山也能用 Claude 和 GPT 的金鑰。同一個輸入框，貼上後自動認出是哪一家。
const CLAUDE = 'sk-ant-api03-TEST-not-a-real-key-0000000000';
const OPENAI = 'sk-proj-TEST-not-a-real-key-00000000000000';
const GEMINI = 'AIzaSyTEST-not-a-real-key-000000000000';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const claudeOk = (text: string, extra: Record<string, unknown> = {}) => json({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '想…' }, { type: 'text', text }], ...extra });
const openaiOk = (text: string, extra: Record<string, unknown> = {}) => json({ status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text }] }], ...extra });
const request = { system: '只回 JSON', user: '{"request":"加一門課"}' } as const;

function clientWith(key: string, ...responses: (Response | Error)[]) {
  const fetchImpl = vi.fn(async () => {
    const next = responses.shift();
    if (!next || next instanceof Error) throw next ?? new TypeError('Failed to fetch');
    return next;
  });
  const session = memoryStorage();
  const client = createAiClient({ fetchImpl, session });
  client.setKey(key, false);
  const sent = (index = 0) => {
    const [url, init] = fetchImpl.mock.calls[index] as unknown as [string, RequestInit];
    return { url, init, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null };
  };
  return { client, fetchImpl, session, sent };
}
const failureOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(AiError);
  return error as AiError;
};

describe('telling the companies apart by the key', () => {
  test.each([
    [GEMINI, 'gemini'],
    ['AQ.TEST-not-a-real-key_0000000000000000000000000000', 'gemini'],
    [CLAUDE, 'claude'],
    [OPENAI, 'openai'],
    ['sk-svcacct-TEST-not-a-real-key-000000000000', 'openai'],
    [`sk-${'a'.repeat(20)}T3BlbkFJ${'b'.repeat(20)}`, 'openai'],
    ['sk-ant-admin01-TEST-not-a-real-key-00000000', 'admin-key'],
    ['sk-ant-oat01-TEST-not-a-real-key-0000000000', 'admin-key'],
    ['sk-admin-TEST-not-a-real-key-00000000000000', 'admin-key'],
    // 別家的金鑰：不能當成 OpenAI 或 Google 送出去。
    ['sk-or-v1-TEST-not-a-real-key-00000000000000', 'unknown-key'],
    [`sk-${'0'.repeat(32)}`, 'unknown-key'],
    ['xai-TEST-not-a-real-key-000000000000000000', 'unknown-key'],
    ['gsk_TEST_not_a_real_key_000000000000000000', 'unknown-key'],
    ['https://aistudio.google.com/apikey', 'unknown-key'],
    ['too-short', 'unknown-key'],
    ['', 'unknown-key'],
  ])('%s', (key, expected) => {
    expect(detectProvider(key)).toBe(expected);
  });

  test('a key it cannot place is refused without being kept or sent, and any earlier key stays', () => {
    const { client, fetchImpl, session } = clientWith(CLAUDE);
    expect(() => client.setKey('sk-or-v1-TEST-not-a-real-key-00000000000000', true)).toThrow(/認不出這把金鑰/);
    expect(() => client.setKey('sk-ant-admin01-TEST-not-a-real-key-00000000', true)).toThrow(/不是一般的 API 金鑰/);
    expect(client.provider()).toBe('claude');
    expect(session.values[KEY_STORAGE]).toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('a remembered key is recognised again in the same tab, and removing it forgets the company too', () => {
    const client = createAiClient({ fetchImpl: vi.fn(), session: memoryStorage({ [KEY_STORAGE]: OPENAI }) });
    expect(client.provider()).toBe('openai');
    client.removeKey();
    expect(client.provider()).toBeNull();
    expect(client.hasKey()).toBe(false);
  });
});

test('a remembered key it can no longer place is wiped from the tab, not just ignored', () => {
  const session = memoryStorage({ [KEY_STORAGE]: 'sk-or-v1-TEST-not-a-real-key-00000000000000' });
  const client = createAiClient({ fetchImpl: vi.fn(), session });
  expect(client.hasKey()).toBe(false);
  expect(session.values[KEY_STORAGE]).toBeUndefined();
});

test.each([
  [GEMINI, 'https://generativelanguage.googleapis.com/'],
  [CLAUDE, 'https://api.anthropic.com/'],
  [OPENAI, 'https://api.openai.com/'],
])('a key is only ever sent to the company that issued it (%s)', async (key, origin) => {
  const { client, fetchImpl, sent } = clientWith(key, new TypeError('Failed to fetch'), new TypeError('Failed to fetch'));
  await failureOf(client.generate(request));
  for (let index = 0; index < fetchImpl.mock.calls.length; index += 1) {
    const { url, init } = sent(index);
    expect(url.startsWith(origin)).toBe(true);
    expect(url).not.toContain(key);
    expect(String(init.body ?? '')).not.toContain(key);
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  }
});

describe('Claude', () => {
  test('asks the Messages API the way the official docs describe, including the header that allows web pages', async () => {
    const { client, sent } = clientWith(CLAUDE, claudeOk('{"actions":[]}'));
    expect(await client.generate({ ...request, image: { mimeType: 'image/png', data: 'AAAA' } })).toBe('{"actions":[]}');
    const { url, headers, body } = sent();
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers.get('x-api-key')).toBe(CLAUDE);
    expect(headers.get('anthropic-version')).toBe('2023-06-01');
    expect(headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      system: expect.stringContaining('只回 JSON'),
      output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: request.user }] }],
    });
  });

  test('the light tier thinks less, and leaves room for thinking in the output limit', async () => {
    const { client, sent } = clientWith(CLAUDE, claudeOk('{}'));
    await client.generate({ ...request, tier: 'light' });
    expect(sent().body).toMatchObject({ output_config: { effort: 'low' }, max_tokens: 16_000 });
  });

  test('keeps only the JSON object when the model adds words or a code fence around it', async () => {
    const { client } = clientWith(CLAUDE, claudeOk('好的，這是結果：\n```json\n{"actions":[{"type":"answer","text":"用 {大括號} 也沒關係"}]}\n```\n希望有幫助。'));
    expect(JSON.parse(await client.generate(request))).toEqual({ actions: [{ type: 'answer', text: '用 {大括號} 也沒關係' }] });
  });

  const error = (type: string, status: number, extra: Record<string, unknown> = {}) => json({ type: 'error', error: { type, message: 'x', ...extra } }, status);
  test.each([
    [error('authentication_error', 401), 'invalid-key'],
    [error('authentication_error', 401, { message: 'CORS requests are not allowed for this Organization because…' }), 'permission'],
    [error('billing_error', 402), 'billing'],
    [error('invalid_request_error', 400, { message: 'You have reached your specified API usage limits. You will regain access on 2027-01-01.' }), 'billing'],
    [error('invalid_request_error', 400, { message: 'Your credit balance is too low to access the Anthropic API.' }), 'billing'],
    [error('invalid_request_error', 400), 'bad-request'],
    [error('permission_error', 403), 'permission'],
    [error('not_found_error', 404), 'unavailable'],
    [error('rate_limit_error', 429), 'quota'],
    [error('rate_limit_error', 429, { details: { error_code: 'enforced_spend_limit_reached' } }), 'billing'],
    [error('overloaded_error', 529), 'server'],
    [new Response('bad gateway', { status: 502 }), 'server'],
    [claudeOk('', { stop_reason: 'refusal' }), 'blocked'],
    [claudeOk('{"actions":', { stop_reason: 'max_tokens' }), 'truncated'],
    [claudeOk(''), 'empty'],
  ])('explains failure %#', async (response, kind) => {
    const { client } = clientWith(CLAUDE, response);
    const caught = await failureOf(client.generate(request));
    expect(caught.kind).toBe(kind);
    expect(caught.message).not.toContain(CLAUDE);
    expect(caught.message).not.toMatch(/免費額度/);
  });
});

describe('GPT', () => {
  test('asks the Responses API for JSON and tells OpenAI not to store the conversation', async () => {
    const { client, sent } = clientWith(OPENAI, openaiOk('{"actions":[]}'));
    expect(await client.generate({ ...request, image: { mimeType: 'image/webp', data: 'AAAA' } })).toBe('{"actions":[]}');
    const { url, headers, body } = sent();
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(headers.get('authorization')).toBe(`Bearer ${OPENAI}`);
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      reasoning: { effort: 'medium' },
      text: { format: { type: 'json_object' } },
      input: [
        { role: 'developer', content: '只回 JSON' },
        { role: 'user', content: [{ type: 'input_image', image_url: 'data:image/webp;base64,AAAA' }, { type: 'input_text', text: request.user }] },
      ],
    });
  });

  const error = (status: number, code: string, type = 'x') => json({ error: { message: 'x', type, code } }, status);
  test.each([
    [error(401, 'invalid_api_key'), 'invalid-key'],
    [error(403, 'unsupported_country_region_territory'), 'permission'],
    [error(404, 'model_not_found'), 'unavailable'],
    [error(429, 'rate_limit_exceeded'), 'quota'],
    [error(429, 'credit_balance_exhausted', 'insufficient_quota'), 'billing'],
    [error(429, 'project_spend_limit_exceeded'), 'billing'],
    [error(400, 'invalid_request'), 'bad-request'],
    [error(503, 'server_error'), 'server'],
    [openaiOk('', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), 'truncated'],
    [openaiOk('', { status: 'incomplete', incomplete_details: { reason: 'content_filter' } }), 'blocked'],
    [json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), 'blocked'],
    [openaiOk(''), 'empty'],
  ])('explains failure %#', async (response, kind) => {
    const { client } = clientWith(OPENAI, response);
    expect((await failureOf(client.generate(request))).kind).toBe(kind);
  });

  // 用真的瀏覽器試過：OpenAI 拒絕時網頁讀不到原因，看起來跟斷線一樣。不多問一次，貼錯金鑰會被說成「請檢查網路」。
  describe('when the browser is not allowed to read why OpenAI refused', () => {
    const unreadable = () => new TypeError('Failed to fetch');
    test('a wrong key is reported as a wrong key, not as a network problem', async () => {
      const { client, sent } = clientWith(OPENAI, unreadable(), error(401, 'invalid_api_key'));
      expect((await failureOf(client.generate(request))).kind).toBe('invalid-key');
      expect(sent(1)).toMatchObject({ url: 'https://api.openai.com/v1/models', body: null });
      expect(sent(1).init.method).toBe('GET');
    });
    test.each([[json({ data: [] })], [error(403, 'missing_scope')]])('a working key points to the balance and spending limit (%#)', async (answer) => {
      const { client } = clientWith(OPENAI, unreadable(), answer);
      const caught = await failureOf(client.generate(request));
      expect(caught.kind).toBe('refused');
      expect(caught.message).toMatch(/餘額或到了花費上限/);
    });
    test('a real disconnection is still a network problem', async () => {
      const { client } = clientWith(OPENAI, unreadable(), unreadable());
      expect((await failureOf(client.generate(request))).kind).toBe('network');
    });
  });
});

test('Gemini and Claude do not need the second question: their refusals can be read', async () => {
  for (const key of [GEMINI, CLAUDE]) {
    const { client, fetchImpl } = clientWith(key, new TypeError('Failed to fetch'));
    expect((await failureOf(client.generate(request))).kind).toBe('network');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  }
});

test('changing the key while waiting does not redirect the request on its way', async () => {
  let release: (error: Error) => void = () => {};
  const fetchImpl = vi.fn()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { release = reject; }))
    .mockImplementationOnce(async () => json({ error: { code: 'invalid_api_key' } }, 401));
  const client = createAiClient({ fetchImpl, session: memoryStorage() });
  client.setKey(OPENAI, false);
  const waiting = failureOf(client.generate(request));
  client.setKey(GEMINI, false);
  release(new TypeError('Failed to fetch'));
  expect((await waiting).message).toContain('GPT 說這把金鑰無效');
  const [url, init] = fetchImpl.mock.calls[1] as [string, RequestInit];
  expect(url).toBe('https://api.openai.com/v1/models');
  expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${OPENAI}`);
});

test('only paid companies are marked as paid, and every company has terms and a console on its own site', () => {
  expect(Object.values(PROVIDERS).filter(({ paid }) => paid).map(({ id }) => id)).toEqual(['claude', 'openai']);
  expect(Object.keys(ADAPTERS)).toEqual(Object.keys(PROVIDERS));
  for (const { terms, console: site } of Object.values(PROVIDERS)) for (const { url } of [terms, site]) expect(url).toMatch(/^https:\/\//);
});
