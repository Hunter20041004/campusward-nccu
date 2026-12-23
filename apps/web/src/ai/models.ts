// 模型名稱集中在這裡（設計 6.2）。不使用中國來源模型（models.test.ts 檢查）。
// Gemini：2026-11-01 依 Gemini API 價目與版本說明頁，兩者都有免費額度。
// Claude、GPT：2026-12-23 依兩家的價目頁選最便宜的現行模型（每百萬 token 輸入 0.10、輸出 0.50 美元）；兩家都沒有免費額度，由學生自己的帳號付費。

export type ProviderId = 'gemini' | 'claude' | 'openai';
/** main：平常用；light：主要的太久沒回或暫時不能用時改用。 */
export type ModelTier = 'main' | 'light';

export interface ModelChoice {
  model: string;
  /** 思考深度（Claude、GPT 才有）；同一個模型用低一級當輕量備援。 */
  effort?: 'low' | 'medium';
}

export const MODELS: Readonly<Record<ProviderId, Readonly<Record<ModelTier, ModelChoice>>>> = Object.freeze({
  gemini: { main: { model: 'gemini-3.8-flash' }, light: { model: 'gemini-3.5-flash-lite' } },
  claude: { main: { model: 'claude-haiku-5-5', effort: 'medium' }, light: { model: 'claude-haiku-5-5', effort: 'low' } },
  openai: { main: { model: 'gpt-6-luna', effort: 'medium' }, light: { model: 'gpt-6-luna', effort: 'low' } },
});
