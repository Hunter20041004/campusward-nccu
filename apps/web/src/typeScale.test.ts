import { expect, test } from 'vitest';

// 2026-12-13 #15：字級只用 Tailwind 的級距（text-xs／sm／base／lg…），不再寫 text-[11px]、text-[0.9375rem] 這種零碎字級。
// 最小字是 12px（text-xs）。
const sources = import.meta.glob(['./**/*.tsx', '!./**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

test('source files exist to scan', () => {
  expect(Object.keys(sources).length).toBeGreaterThan(20);
});

test('no arbitrary font sizes (text-[…px] / text-[…rem]) outside the Tailwind scale', () => {
  const offScale = Object.entries(sources).flatMap(([file, text]) =>
    [...text.matchAll(/text-\[[\d.]+(?:px|rem|em)\]/g)].map((match) => `${file}: ${match[0]}`));
  expect(offScale).toEqual([]);
});
