import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'engine-and-scripts',
          include: ['packages/*/test/**/*.test.ts', 'scripts/**/test/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'web',
          environment: 'jsdom',
          // 主畫面測試一題要 3–5 秒，電腦忙的時候會超過預設的 5 秒而誤判失敗（2026-11-18 發生四次，單獨重跑都過）。
          testTimeout: 20_000,
          include: ['apps/web/src/**/*.test.{ts,tsx}'],
          setupFiles: ['apps/web/src/test-setup.ts'],
        },
      },
    ],
  },
});
