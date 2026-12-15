/// <reference types="node" />
// 讀原始 CSS 文字（測試環境裡 import 'styles.css?raw' 會被 Vitest 換成空字串）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const css = readFileSync(join(import.meta.dirname, 'styles.css'), 'utf8');

const flat = css.replace(/\s+/g, ' ');
/** 某個選擇器（原樣比對）後面那一段 { … } 的內容。 */
const block = (selector: string) => {
  const start = flat.indexOf(`${selector} {`);
  if (start < 0) return undefined;
  const open = flat.indexOf('{', start);
  return flat.slice(open + 1, flat.indexOf('}', open)).trim();
};

const RAISED = '-5px -5px 15px rgb(252 252 252), 6px 6px 18px -14px rgb(135 135 135 / 0.3), 7px 6px 7px -6px rgb(0 0 0 / 0.08)';
// 一半的位移與模糊，顏色與光線方向不變。
const RAISED_SMALL = '-2.5px -2.5px 7.5px rgb(252 252 252), 3px 3px 9px -7px rgb(135 135 135 / 0.3), 3.5px 3px 3.5px -3px rgb(0 0 0 / 0.08)';
const PRESSED = 'inset 2px 3px 6px -1px rgb(0 0 0 / 0.22), inset -3px -3px 6px -2px rgb(255 255 255)';

// 2026-12-13 #13b：小按鈕（btn-sm、btn-xs、圓形與方形圖示鈕）和小膠囊用一半的凸起陰影；大面板、輸入框、課塊、一般按鈕照舊。
describe('soft-relief shadows', () => {
  test('normal buttons, raised cards, panels, wells and inputs keep their exact values', () => {
    expect(block('.btn:not(.tab-selected):not(.btn-ghost):not(:disabled):not(:active)')).toBe(`box-shadow: ${RAISED};`);
    expect(block('@utility raised')).toContain(`box-shadow: ${RAISED};`);
    expect(block('@utility relief')).toContain('box-shadow: -10px -11px 16px 1px rgb(252 252 252 / 0.7), 9px 14px 24px -10px rgb(0 0 0 / 0.25);');
    expect(block('@utility well')).toContain('box-shadow: inset 0 3px 6px rgb(0 0 0 / 0.16), inset 0 -1px 0 rgb(255 255 255 / 0.8);');
    expect(block('.input, .select, .textarea')).toContain('inset 3.4px 4.5px 9px -2.3px rgb(0 0 0 / 0.26)');
    expect(block('@utility course-mist')).toContain('inset -2px -2px 6.9px rgb(0 0 0 / 0.25)');
  });

  test('small buttons get half the raised offset and blur, and still press in the same way', () => {
    const small = block('.btn:is(.btn-sm, .btn-xs, .btn-circle, .btn-square):not(.tab-selected):not(.btn-ghost):not(:disabled):not(:active)');
    expect(small).toBe(`box-shadow: ${RAISED_SMALL};`);
    // 按下時的凹陷只有一條規則，大小按鈕共用。
    expect(block('.btn:not(.btn-ghost):active')).toBe(`box-shadow: ${PRESSED};`);
    expect(flat.match(/:active \{/g)).toHaveLength(1);
  });

  // 審查（2026-12-13）M3：頂列學期小膠囊不是按鈕，不在減半範圍內，用回原本的 raised；raised-sm 不再存在。
  test('there is no separate raised-sm utility', () => {
    expect(block('@utility raised-sm')).toBeUndefined();
  });
});

// 審查（2026-12-13）M2：daisyUI 的 btn-xs 預設字級是 11px（0.6875rem），全站最小字 12px。
describe('extra-small buttons', () => {
  test('use at least 12px text', () => {
    expect(block('.btn-xs')).toContain('--fontsize: 0.75rem;');
  });
});

// 2026-12-13 #13a：搜課「加入」平常是一般凸起按鈕；有滑鼠時滑過、或鍵盤聚焦時才換主色。觸控裝置沒有滑過。
describe('add buttons in search results', () => {
  test('take the primary colour on hover (pointer devices only) and on keyboard focus', () => {
    const hover = flat.match(/@media \(hover: hover\) \{ \.btn\.btn-add:not\(:disabled\):hover \{([^}]*)\}/);
    expect(hover?.[1]).toContain('background: var(--color-primary);');
    expect(hover?.[1]).toContain('color: var(--color-primary-content);');
    const focus = block('.btn.btn-add:not(:disabled):focus-visible');
    expect(focus).toContain('background: var(--color-primary);');
    expect(focus).toContain('color: var(--color-primary-content);');
  });

  test('are left out of the generic light hover so the primary hover is not covered', () => {
    expect(block('.btn:not(.btn-ghost):not(.btn-primary):not(.btn-add):not(:disabled):hover')).toBe('background: oklch(0.975 0 0);');
  });
});

// 2026-12-15 組員回饋 #1：小山回覆裡的結果區塊（擋下、已套用、待確認）加語意淡底色，與底下說明文字區隔。
describe('AI outcome result callouts', () => {
  test('define tinted backgrounds for blocked, applied, and note outcomes', () => {
    expect(block('@utility ai-result-blocked')).toContain('background: var(--color-coral-wash);');
    expect(block('@utility ai-result-applied')).toContain('background: var(--color-mint-wash);');
    expect(block('@utility ai-result-note')).toContain('background:');
  });
});
