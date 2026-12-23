// 三家 AI 的連線格式（2026-12-23）：各自怎麼送、怎麼讀回覆、怎麼看懂錯誤。金鑰只當參數傳進來，這裡不保存。
// 格式依官方文件：Gemini generateContent、Claude Messages API、OpenAI Responses API。

import { MODELS, type ModelTier, type ProviderId } from './models.ts';

export type AiErrorKind =
  | 'no-key' | 'cancelled' | 'unknown-key' | 'admin-key' | 'invalid-key' | 'permission' | 'quota' | 'billing' | 'refused' | 'unavailable' | 'bad-request' | 'server' | 'network' | 'timeout' | 'blocked' | 'truncated' | 'empty';

export interface GenerateRequest {
  /** 用哪一級模型；實際的模型名稱由金鑰是哪一家決定。 */
  tier?: ModelTier;
  system: string;
  user: string;
  /** 截圖匯入：base64 圖片（不含 data: 前綴）。 */
  image?: { mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string };
  maxOutputTokens?: number;
  /** 這一次呼叫最多等多久；不給就用用戶端的上限。 */
  timeoutMs?: number;
}

export interface ProviderInfo {
  id: ProviderId;
  /** 畫面上叫它什麼。 */
  name: string;
  /** 內容會送到哪一家公司。 */
  company: string;
  /** 沒有免費額度，每次使用都從學生的帳號扣款。 */
  paid: boolean;
  terms: { label: string; url: string };
  /** 管理金鑰、餘額與花費上限的網站。 */
  console: { label: string; url: string };
}

export const PROVIDERS: Readonly<Record<ProviderId, ProviderInfo>> = Object.freeze({
  gemini: {
    id: 'gemini', name: 'Gemini', company: 'Google', paid: false,
    terms: { label: 'Gemini API 條款', url: 'https://ai.google.dev/gemini-api/terms' },
    console: { label: 'Google AI Studio', url: 'https://aistudio.google.com/apikey' },
  },
  claude: {
    id: 'claude', name: 'Claude', company: 'Anthropic', paid: true,
    terms: { label: 'Anthropic 商業條款', url: 'https://www.anthropic.com/legal/commercial-terms' },
    console: { label: 'Claude Console', url: 'https://platform.claude.com/spending/spend-limits' },
  },
  openai: {
    id: 'openai', name: 'GPT', company: 'OpenAI', paid: true,
    terms: { label: 'OpenAI 服務條款', url: 'https://openai.com/policies/services-agreement/' },
    console: { label: 'OpenAI Platform', url: 'https://platform.openai.com/settings/organization/limits' },
  },
});

/**
 * 看金鑰開頭認出是哪一家，學生不用自己選。認不出來就不收：可能是別家的金鑰，也可能是密碼，不能猜一家送過去。
 * Google 的開頭換過一次（2026 年中起 AIza → AQ.）。以後再換，新金鑰會被擋下，要在這裡補上新的開頭。
 */
export function detectProvider(key: string): ProviderId | 'admin-key' | 'unknown-key' {
  if (!/^[A-Za-z0-9._-]{20,300}$/.test(key)) return 'unknown-key';
  // 管理用金鑰與訂閱登入用的權杖不能拿來呼叫模型。
  if (/^sk-(?:admin-|ant-(?:admin|oat|ort))/.test(key)) return 'admin-key';
  if (key.startsWith('sk-ant-')) return 'claude';
  // 別家也用 sk- 開頭：只收 OpenAI 的專案、服務帳號金鑰，和帶有 OpenAI 固定標記的舊金鑰。
  if (/^sk-(?:proj|svcacct)-/.test(key) || /^sk-[A-Za-z0-9_-]+T3BlbkFJ[A-Za-z0-9_-]+$/.test(key)) return 'openai';
  return /^(?:AIza|AQ\.)/.test(key) ? 'gemini' : 'unknown-key';
}

export interface HttpCall {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}
export type ReadResult = { text: string } | { error: AiErrorKind };

export interface Adapter {
  call(key: string, request: GenerateRequest): HttpCall;
  /** 看懂失敗的回應。 */
  classify(status: number, body: unknown): AiErrorKind;
  /** 從成功的回應拿出文字，或說明為什麼沒有。 */
  read(body: unknown): ReadResult;
  /** 有些錯誤網頁讀不到內容，只會像斷線。給了這個就再問一次「這把金鑰能不能用」，分辨是金鑰、帳號還是網路的問題。 */
  probe?(key: string): { url: string; headers: Record<string, string> };
}

const DEFAULT_OUTPUT = 8192;
/** Claude、GPT 的思考也算在輸出上限裡，留多一點才不會話講到一半被截斷。 */
const THINKING_OUTPUT = 16_000;

const BLOCKED_FINISH = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'LANGUAGE']);

const gemini: Adapter = {
  call(key, { tier = 'main', system, user, image, maxOutputTokens = DEFAULT_OUTPUT }) {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODELS.gemini[tier].model)}:generateContent`,
      headers: { 'x-goog-api-key': key },
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [...(image ? [{ inlineData: image }] : []), { text: user }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens },
      },
    };
  },
  // 依 error.details[].reason 分類；狀態碼只在沒有 reason 時當備援（舊程式把 400/401 一律當金鑰無效）。
  classify(status, body) {
    const error = (body as { error?: { status?: unknown; details?: { reason?: unknown }[] } } | null)?.error;
    const reasons = (error?.details ?? []).map(({ reason }) => String(reason ?? ''));
    if (reasons.includes('API_KEY_INVALID')) return 'invalid-key';
    if (reasons.some((reason) => reason === 'RESOURCE_EXHAUSTED' || reason === 'RATE_LIMIT_EXCEEDED') || status === 429) return 'quota';
    if (reasons.some((reason) => reason.startsWith('API_KEY_') || reason === 'SERVICE_DISABLED' || reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') || status === 403) {
      return 'permission';
    }
    // 新格式金鑰（AQ. 開頭）無效或剛建立還沒生效時，Google 回的是 401 UNAUTHENTICATED，沒有 API_KEY_INVALID。
    if (error?.status === 'UNAUTHENTICATED') return 'invalid-key';
    // 模型不存在、退役，或地區／方案不支援：換說法不會好。
    if (status === 404 || error?.status === 'NOT_FOUND' || error?.status === 'FAILED_PRECONDITION') return 'unavailable';
    return status >= 500 ? 'server' : 'bad-request';
  },
  read(body) {
    const data = body as {
      promptFeedback?: { blockReason?: string };
      candidates?: { finishReason?: string; content?: { parts?: { text?: unknown; thought?: boolean }[] } }[];
    } | null;
    if (data?.promptFeedback?.blockReason) return { error: 'blocked' };
    const candidate = data?.candidates?.[0];
    const finish = candidate?.finishReason ?? '';
    if (BLOCKED_FINISH.has(finish)) return { error: 'blocked' };
    if (finish === 'MAX_TOKENS') return { error: 'truncated' };
    return { text: (candidate?.content?.parts ?? []).filter((part) => !part.thought && typeof part.text === 'string').map((part) => part.text as string).join('') };
  },
};

/** Claude 沒有「只回 JSON」的開關：回覆前後若夾了說明文字，只取中間的 JSON 物件。 */
function jsonObjectIn(text: string): string {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  return from >= 0 && to > from ? text.slice(from, to + 1) : text;
}

const claude: Adapter = {
  call(key, { tier = 'main', system, user, image, maxOutputTokens = THINKING_OUTPUT }) {
    const { model, effort } = MODELS.claude[tier];
    return {
      url: 'https://api.anthropic.com/v1/messages',
      // 最後一個標頭是 Anthropic 規定的：從網頁直接連線一定要帶。
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: {
        model,
        max_tokens: maxOutputTokens,
        system: `${system}\n只輸出那個 JSON 物件，前後不要加說明文字或 Markdown。`,
        messages: [{
          role: 'user',
          content: [...(image ? [{ type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data } }] : []), { type: 'text', text: user }],
        }],
        ...(effort ? { output_config: { effort } } : {}),
      },
    };
  },
  classify(status, body) {
    const error = (body as { error?: { type?: unknown; message?: unknown; details?: { error_code?: unknown } | null } } | null)?.error;
    const message = String(error?.message ?? '');
    switch (error?.type) {
      // 金鑰沒問題，是這個組織的設定不准網頁連線。
      case 'authentication_error': return message.startsWith('CORS requests are not allowed') ? 'permission' : 'invalid-key';
      case 'billing_error': return 'billing';
      case 'permission_error': return 'permission';
      case 'not_found_error': return 'unavailable';
      case 'rate_limit_error': return error.details?.error_code === 'enforced_spend_limit_reached' ? 'billing' : 'quota';
      case 'api_error': case 'timeout_error': case 'overloaded_error': return 'server';
      // 官方文件：達到自己設的花費上限時回 400，只能從訊息開頭分辨。餘額用完時的訊息同樣是 400。
      case 'invalid_request_error': return /^You have reached your specified|credit balance is too low/i.test(message) ? 'billing' : 'bad-request';
      default: return status === 401 ? 'invalid-key' : status === 402 ? 'billing' : status === 403 ? 'permission' : status === 429 ? 'quota' : status >= 500 ? 'server' : 'bad-request';
    }
  },
  read(body) {
    const data = body as { stop_reason?: string; content?: { type?: string; text?: unknown }[] } | null;
    if (data?.stop_reason === 'refusal') return { error: 'blocked' };
    if (data?.stop_reason === 'max_tokens' || data?.stop_reason === 'model_context_window_exceeded') return { error: 'truncated' };
    return { text: jsonObjectIn((data?.content ?? []).filter(({ type, text }) => type === 'text' && typeof text === 'string').map(({ text }) => text as string).join('')) };
  },
};

const OPENAI_BILLING = new Set(['insufficient_quota', 'credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded']);

const openai: Adapter = {
  call(key, { tier = 'main', system, user, image, maxOutputTokens = THINKING_OUTPUT }) {
    const { model, effort } = MODELS.openai[tier];
    return {
      url: 'https://api.openai.com/v1/responses',
      headers: { authorization: `Bearer ${key}` },
      body: {
        model,
        // 預設會把每次問答存在學生的 OpenAI 帳號裡；這裡用不到，明講不要存。
        store: false,
        max_output_tokens: maxOutputTokens,
        input: [
          { role: 'developer', content: system },
          { role: 'user', content: [...(image ? [{ type: 'input_image', image_url: `data:${image.mimeType};base64,${image.data}` }] : []), { type: 'input_text', text: user }] },
        ],
        text: { format: { type: 'json_object' } },
        ...(effort ? { reasoning: { effort } } : {}),
      },
    };
  },
  classify(status, body) {
    const error = (body as { error?: { type?: unknown; code?: unknown; message?: unknown } } | null)?.error;
    const code = String(error?.code ?? '');
    if (OPENAI_BILLING.has(code) || error?.type === 'insufficient_quota') return 'billing';
    // 限制過權限的金鑰也可能回 401：金鑰是對的，只是沒開這個功能。
    if (status === 401) return /insufficient permissions|missing scopes/i.test(String(error?.message ?? '')) ? 'permission' : 'invalid-key';
    if (status === 403) return 'permission';
    if (status === 404 || code === 'model_not_found') return 'unavailable';
    if (status === 429) return 'quota';
    return status >= 500 ? 'server' : 'bad-request';
  },
  read(body) {
    const data = body as { status?: string; incomplete_details?: { reason?: string } | null; output?: { type?: string; content?: { type?: string; text?: unknown }[] }[] } | null;
    if (data?.status === 'incomplete') return { error: data.incomplete_details?.reason === 'content_filter' ? 'blocked' : 'truncated' };
    if (data?.status === 'failed') return { error: 'server' };
    const parts = (data?.output ?? []).filter(({ type }) => type === 'message').flatMap(({ content }) => content ?? []);
    if (parts.some(({ type }) => type === 'refusal')) return { error: 'blocked' };
    return { text: parts.filter(({ type, text }) => type === 'output_text' && typeof text === 'string').map(({ text }) => text as string).join('') };
  },
  // 2026-12-23 用真的瀏覽器試過：OpenAI 拒絕 /v1/responses 時沒有放行網頁讀取，看起來跟斷線一樣；/v1/models 讀得到，也不花錢。
  probe: (key) => ({ url: 'https://api.openai.com/v1/models', headers: { authorization: `Bearer ${key}` } }),
};

export const ADAPTERS: Readonly<Record<ProviderId, Adapter>> = Object.freeze({ gemini, claude, openai });
