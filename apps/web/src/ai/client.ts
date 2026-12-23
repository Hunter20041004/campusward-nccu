// 小山的 AI 用戶端（設計 6.2、6.3；計畫 4.1、4.2）。學生自帶 Gemini、Claude 或 GPT 的金鑰，貼上後自動認出是哪一家。
// 金鑰只放在這個閉包：不進 React 狀態、localStorage、匯出檔、網址、錯誤訊息或 console，也只會送給發這把金鑰的那一家。
// 學生勾選「這個分頁記住」才寫 sessionStorage（關掉分頁就消失）。

import type { ProviderId } from './models.ts';
import { ADAPTERS, detectProvider, PROVIDERS, type AiErrorKind, type GenerateRequest } from './providers.ts';

export type { AiErrorKind, GenerateRequest } from './providers.ts';

/** 名稱沿用只有 Gemini 時的寫法：改名會讓更新當下開著的分頁留下一把清不掉的金鑰。 */
export const KEY_STORAGE = 'campusward:gemini-key';
// 一次呼叫最多等多久。2026-11-18 真金鑰實測：主模型在尖峰時 100 秒以上不回應，沒有上限畫面就一直卡在「AI 處理中」。
export const AI_TIMEOUT_MS = 45_000;

const ISSUES = 'https://github.com/Hunter20041004/campusward-nccu/issues';

function messageFor(kind: AiErrorKind, provider: ProviderId): string {
  const { name, company, paid, console: site } = PROVIDERS[provider];
  switch (kind) {
    case 'no-key': return '還沒有貼上 AI 金鑰。';
    case 'cancelled': return '剛才那次已經停下來，沒有做完。需要的話請再送一次。';
    case 'unknown-key': return '認不出這把金鑰。請從 Gemini、Claude 或 OpenAI 的網站複製完整的金鑰再貼上。';
    case 'admin-key': return '這把不是一般的 API 金鑰，不能拿來問 AI。請另外建立一把 API 金鑰。';
    case 'invalid-key': return `${name} 說這把金鑰無效，請重新複製金鑰再貼一次。${provider === 'gemini' ? '剛建立的金鑰要等一分鐘才能用。' : ''}`;
    case 'permission': return `這把金鑰不能使用 ${name} API，請到 ${site.label} 確認金鑰的權限。`;
    case 'quota': return paid ? `${name} 說這把金鑰問得太快了，請過幾分鐘再試。` : '這把金鑰的免費額度暫時用完了，請稍後再試，或明天再用。';
    case 'billing': return `你的 ${company} 帳號沒有餘額，或到了花費上限。請到 ${site.label} 確認，或改用免費的 Gemini 金鑰。`;
    case 'refused': return `${company} 拒絕了這次請求，沒有說原因。最常見的是帳號沒有餘額或到了花費上限，請到 ${site.label} 確認；都正常的話，過幾分鐘再試。`;
    case 'unavailable': return `目前使用的 ${name} 模型不能用（可能已停用，或你所在地區、方案不支援），換說法也沒用；請稍後再試，或到 GitHub 回報（${ISSUES}）。`;
    case 'bad-request': return `${name} 看不懂這次的請求，請換個說法再試一次。`;
    case 'server': return `${name} 暫時沒有回應，請稍後再試。`;
    case 'network': return `連不上 ${name}，請檢查網路。`;
    case 'timeout': return `${name} 太久沒有回覆（可能正在尖峰時段），這次先停下來；請稍後再試一次。`;
    case 'blocked': return `${name} 的安全過濾擋下了這次回覆，請換個說法。`;
    case 'truncated': return `${name} 的回覆太長被截斷，請把需求拆小一點。`;
    case 'empty': return `${name} 沒有回覆內容，請再試一次。`;
  }
}

export class AiError extends Error {
  readonly kind: AiErrorKind;
  constructor(kind: AiErrorKind, provider: ProviderId = 'gemini') {
    super(messageFor(kind, provider));
    this.name = 'AiError';
    this.kind = kind;
  }
}

export interface SessionLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AiClient {
  hasKey(): boolean;
  /** 這把金鑰是哪一家的；沒有金鑰時是 null。 */
  provider(): ProviderId | null;
  /** remember 為 true 時存到這個分頁的 sessionStorage。認不出是哪一家就丟 AiError，不保存。 */
  setKey(key: string, remember: boolean): void;
  removeKey(): void;
  /** 開始一次工作。同意條款、費用、送到哪一家都跟著當下這把金鑰，所以要在學生按下去時就叫，不要等到真的要送才叫。 */
  start(): AiRun;
}

/** 一次工作（可能問好幾次 AI），從頭到尾只用開始時那把金鑰；金鑰換掉或移除就停，不會接著用下一把。 */
export interface AiRun {
  generate(request: GenerateRequest): Promise<string>;
  /** 學生不等了：中止連線，之後也不再送。 */
  cancel(): void;
}

function recognized(key: string): ProviderId | null {
  const found = detectProvider(key);
  return found === 'unknown-key' || found === 'admin-key' ? null : found;
}

export function createAiClient({ fetchImpl = fetch, session, timeoutMs = AI_TIMEOUT_MS }: { fetchImpl?: typeof fetch; session?: SessionLike | null; timeoutMs?: number } = {}): AiClient {
  let key = '';
  let provider: ProviderId | null = null;
  /** 這把金鑰還在用；換掉或移除時中止，跟著它的工作全部停下。 */
  let keyLife = new AbortController();
  try {
    key = session?.getItem(KEY_STORAGE) ?? '';
  } catch {
    key = '';
  }
  provider = recognized(key);

  const forget = () => {
    try {
      session?.removeItem(KEY_STORAGE);
    } catch {
      // 讀不到 sessionStorage 時本來就沒存。
    }
  };
  // 分頁裡記著一把認不出來的：不用，也不留。
  if (key && !provider) {
    key = '';
    forget();
  }

  const endKeyLife = () => {
    keyLife.abort();
    keyLife = new AbortController();
  };

  return {
    hasKey: () => key !== '',
    provider: () => provider,
    setKey(next, remember) {
      const trimmed = next.trim();
      const found = detectProvider(trimmed);
      if (found === 'unknown-key' || found === 'admin-key') throw new AiError(found);
      endKeyLife();
      key = trimmed;
      provider = found;
      if (!remember) {
        forget();
        return;
      }
      try {
        session?.setItem(KEY_STORAGE, key);
      } catch {
        // 存不進去就只留在記憶體。
      }
    },
    removeKey() {
      endKeyLife();
      key = '';
      provider = null;
      forget();
    },
    start() {
      const usedKey = key;
      const used = provider;
      const life = keyLife.signal;
      const own = new AbortController();
      const stopped = () => own.signal.aborted || life.aborted;

      const generate = async (request: GenerateRequest): Promise<string> => {
        if (!usedKey || !used) throw new AiError('no-key');
        const adapter = ADAPTERS[used];
        const fail = (kind: AiErrorKind) => new AiError(kind, used);
        if (stopped()) throw fail('cancelled');
        // 等待上限涵蓋「等回應」與「讀完內容」；時間到、學生取消或金鑰換掉，都中止連線。
        const limit = new AbortController();
        const hangUp = () => limit.abort();
        const timer = setTimeout(hangUp, request.timeoutMs ?? timeoutMs);
        own.signal.addEventListener('abort', hangUp);
        life.addEventListener('abort', hangUp);
        const whyAborted = (): AiErrorKind => (stopped() ? 'cancelled' : 'timeout');
        const common = { referrerPolicy: 'no-referrer', credentials: 'omit', signal: limit.signal } as const;
        /** 請求送不出去或回應讀不到時，分辨是金鑰、帳號還是網路的問題。 */
        const explain = async (): Promise<AiErrorKind> => {
          const check = adapter.probe?.(usedKey);
          if (!check) return 'network';
          try {
            const answer = await fetchImpl(check.url, { method: 'GET', headers: check.headers, ...common });
            const kind = answer.ok ? null : adapter.classify(answer.status, await answer.json().catch(() => null));
            return kind === 'invalid-key' ? 'invalid-key' : 'refused';
          } catch {
            return 'network';
          }
        };
        try {
          const { url, headers, body: payload } = adapter.call(usedKey, request);
          let response: Response;
          try {
            response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload), ...common });
          } catch {
            const kind = limit.signal.aborted ? null : await explain();
            throw fail(limit.signal.aborted || !kind ? whyAborted() : kind);
          }
          let body: unknown = null;
          try {
            body = await response.json();
          } catch {
            body = null;
          }
          if (limit.signal.aborted) throw fail(whyAborted());
          if (!response.ok) throw fail(adapter.classify(response.status, body));
          const result = adapter.read(body);
          if ('error' in result) throw fail(result.error);
          if (!result.text.trim()) throw fail('empty');
          return result.text;
        } finally {
          clearTimeout(timer);
          own.signal.removeEventListener('abort', hangUp);
          life.removeEventListener('abort', hangUp);
        }
      };
      return { generate, cancel: () => own.abort() };
    },
  };
}
