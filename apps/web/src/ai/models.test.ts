import { expect, test } from 'vitest';
import { MODELS } from './models.ts';

// 移植自舊 model-supply-chain 測試：只用 Google、Anthropic、OpenAI 的模型，不用中國來源模型。
test('uses only Google, Anthropic and OpenAI models', () => {
  const owners = { gemini: /^gemini-[0-9a-z.-]+$/, claude: /^claude-[0-9a-z.-]+$/, openai: /^gpt-[0-9a-z.-]+$/ } as const;
  expect(Object.keys(MODELS).sort()).toEqual(Object.keys(owners).sort());
  for (const [provider, tiers] of Object.entries(MODELS)) {
    for (const { model } of Object.values(tiers)) {
      expect(model).toMatch(owners[provider as keyof typeof owners]);
      expect(model).not.toMatch(/deepseek|qwen|glm|kimi|moonshot|baichuan|yi-|ernie|hunyuan|doubao|minimax/i);
    }
  }
});
