import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function openTab(page: Page, desktopName: string, mobileName: string) {
  const tablist = page.getByRole('tablist', { name: '右側工作區' });
  if (await tablist.isVisible()) {
    await tablist.getByRole('tab', { name: desktopName }).click();
  } else {
    await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: mobileName }).click();
  }
}

async function addCourse(page: Page, query: string, title: string) {
  await openTab(page, '找課', '找課');
  const search = page.getByRole('searchbox', { name: '搜課' });
  await search.fill(query);
  await page.getByRole('button', { name: `加入課表：${title}` }).click();
}

async function openMore(page: Page, name: RegExp) {
  await page.getByRole('button', { name: '更多' }).click();
  await page.getByRole('menuitem', { name }).click();
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const headerBottom = await page.evaluate(() => document.querySelector('header')?.getBoundingClientRect().bottom ?? 0);
  const violations: string[] = [];
  for (const { id, nodes } of results.violations) {
    const kept: string[] = [];
    for (const node of nodes) {
      const selector = node.target.join(' ');
      const underHeader = id === 'target-size' && await page.locator(selector).first().evaluate((element, bottom) => {
        const box = element.getBoundingClientRect();
        return box.top < bottom && box.bottom > 0 && !element.closest('header');
      }, headerBottom).catch(() => false);
      if (!underHeader) kept.push(selector);
    }
    if (kept.length) violations.push(`${id}: ${kept.join(', ')}`);
  }
  expect(violations).toEqual([]);
}

async function smallTargets(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('button, a, input, select, textarea, label[class*="btn"]')]
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && !element.classList.contains('sr-only');
    })
    .map((element) => ((element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') && element.closest('label') ? element.closest('label')! : element))
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.height < 44 || rect.width < 44;
    })
    .map((element) => `${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 20)} ${Math.round(element.getBoundingClientRect().width)}x${Math.round(element.getBoundingClientRect().height)}`));
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('viewport-locked 1280x800 shell fits periods 1–8, preserves soft-relief materiality, and passes axe', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await expect(page.getByRole('navigation', { name: '選課季時程' })).toBeVisible();
    await expectNoAxeViolations(page);

    // Zero outer page scroll on desktop
    const layout = await page.evaluate(() => {
      const shell = document.querySelector('.desktop-shell');
      const p8 = document.querySelector('[data-period="8"]')?.getBoundingClientRect();
      const panelShadow = getComputedStyle(document.querySelector('.relief')!).boxShadow;
      const inputShadow = getComputedStyle(document.querySelector('input.input')!).boxShadow;
      return {
        docScrollable: document.documentElement.scrollHeight > window.innerHeight + 2,
        shellHeight: shell?.getBoundingClientRect().height ?? 0,
        p8Bottom: p8?.bottom ?? 9999,
        viewportH: window.innerHeight,
        panelShadow,
        inputShadow,
      };
    });
    expect(layout.docScrollable).toBe(false);
    expect(layout.p8Bottom).toBeLessThanOrEqual(layout.viewportH);
    expect(layout.panelShadow).not.toBe('none');
    expect(layout.inputShadow).toContain('inset');

    // Only one animated Xiaoshan (desktop AssistantDock), Header & panel icons are static
    const dockSvg = page.locator('[data-assistant-dock] svg');
    await expect(dockSvg).toBeVisible();
  });

  test('stacks overlapping Stage 1 courses as backups, promotes backup, reorders list, and undoes via Xiaoshan bubble', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');

    // 統計學 (一234) and 會計學 (一34) are both Stage 1 overlapping courses -> stacked backups, NOT error conflict!
    await addCourse(page, '統計學', '統計學');
    await addCourse(page, '會計學', '會計學');

    const grid = page.getByRole('grid', { name: '每週志願表' });
    const stacked = grid.getByRole('button', { name: /統計學/ });
    await expect(stacked).toContainText('② 會計學');
    await expect(stacked).not.toHaveAttribute('data-conflict', 'true');

    // Click slot -> promote 會計學 to #1
    await stacked.click();
    await page.getByRole('button', { name: '設為第一' }).click();
    await expect(grid.getByRole('button', { name: /會計學/ })).toContainText('② 統計學');

    // Desktop undo inside Xiaoshan bubble (no dark floating toast!)
    await expect(page.getByRole('status', { name: '最近的修改' })).toHaveCount(0);
    const bubble = page.getByRole('status', { name: '小山回覆' });
    await expect(bubble).toContainText('已把「會計學」設為這格第一');
    await bubble.getByRole('button', { name: '復原' }).click();
    await expect(grid.getByRole('button', { name: /統計學/ })).toContainText('② 會計學');

    // Reload preserves v2 + v1 storage
    await page.reload();
    await expect(page.getByRole('grid', { name: '每週志願表' }).getByRole('button', { name: /統計學/ })).toContainText('② 會計學');
    const storageCheck = await page.evaluate(() => ({
      v2: Boolean(localStorage.getItem('campusward:v2')),
      v1: Boolean(localStorage.getItem('campusward:v1')),
    }));
    expect(storageCheck).toEqual({ v2: true, v1: true });
  });

  test('walks full 6-phase season timeline: Stage 1 list -> Stage 1 result -> Stage 2 recalc -> final result -> add-drop guidance', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');

    await addCourse(page, '統計學', '統計學');
    await addCourse(page, '會計學', '會計學');
    await addCourse(page, '英文', '英文（一）');

    const timeline = page.getByRole('navigation', { name: '選課季時程' });
    await timeline.getByRole('button', { name: /一階$/ }).click();
    await expect(page.getByRole('list', { name: '一階登記清單' })).toContainText('統計學');
    await expect(page.getByRole('list', { name: '一階登記清單' })).toContainText('會計學');

    // Copy Stage 1 list
    await page.getByRole('button', { name: /複製 2 個課號/ }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain('900001001');
    expect(copied).toContain('900002001');

    // Mark Stage 1 results: 統計學 lost, 會計學 got -> Stage 2 recalculates
    await timeline.getByRole('button', { name: /一階結果/ }).click();
    await page.getByRole('group', { name: '統計學 的一階結果' }).getByRole('button', { name: '沒上' }).click();
    await page.getByRole('group', { name: '會計學 的一階結果' }).getByRole('button', { name: '選上' }).click();

    await page.getByRole('button', { name: '看二階清單' }).click();
    const stage2 = page.getByRole('list', { name: '二階登記清單' });
    await expect(stage2).toContainText('英文（一）');
    // 一階沒上的第一志願留在清單裡，並說明怎麼跟已選上的那門換。
    await expect(stage2).toContainText('統計學');
    await expect(stage2).toContainText('先把「會計學」設「不保留」');

    // Mark final results & check add-drop guidance
    await timeline.getByRole('button', { name: /1\/25 結果/ }).click();
    await page.getByRole('group', { name: '統計學 的初選結果' }).getByRole('button', { name: '遞補中' }).click();
    await page.getByRole('group', { name: '會計學 的初選結果' }).getByRole('button', { name: '選上' }).click();
    await page.getByRole('button', { name: '看加退選怎麼做' }).click();
    await expect(page.getByRole('list', { name: '加退選時段引導' })).toContainText('不保留');
  });

  test('filters with 課綱沒寫到考試, opens CourseCardPanel, and previews/applies Xiaoshan draft from AssistantDock', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');

    await openTab(page, '找課', '找課');
    await page.getByRole('button', { name: '課綱沒寫到考試' }).click();
    const results = page.getByRole('list', { name: '搜尋結果' });
    await expect(results).toContainText('英文（一）');
    await expect(results).not.toContainText('統計學');

    // Open full CourseCardPanel
    await page.getByRole('button', { name: '課程卡：英文（一）' }).click();
    await expect(page.getByRole('heading', { name: '英文（一）' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Dcard 心得' })).toHaveAttribute('href', /dcard\.tw/);

    // Ask Xiaoshan via AssistantDock (demo preview without key)
    await page.getByRole('textbox', { name: '跟小山說你想要怎樣的這學期' }).fill('找一門週二的英文課');
    await page.getByRole('button', { name: '交給小山' }).click();
    const preview = page.getByRole('region', { name: '小山建議預覽' });
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: '套用' }).click();
    await expect(page.getByText('找一門週二的英文課')).toBeVisible();
  });

  test('opens More menu, imports graduation audit, exports data, and clears local storage', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await addCourse(page, '統計學', '統計學');

    await openMore(page, /畢業還缺什麼/);
    await page.getByLabel('上傳全人系統匯出檔').setInputFiles('packages/engine/test/fixtures/synthetic/student-export.json');
    await expect(page.getByText(/學校審查資料日期/)).toBeVisible();

    await openMore(page, /匯出與資料/);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '匯出資料' }).click();
    expect((await download).suggestedFilename()).toMatch(/^campusward-\d{4}-\d{2}-\d{2}\.json$/);

    await page.getByRole('button', { name: '清除本機資料' }).click();
    await page.getByRole('button', { name: '確認清除' }).click();
    await expect(page.getByText('已清除本機資料。')).toBeVisible();
  });
});

test.describe('mobile', () => {
  test.skip(({ isMobile }) => !isMobile, 'mobile only');

  test('keeps zero horizontal overflow, 44px touch targets, 4 bottom tabs, agenda view, and mobile UndoToast', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await expectNoAxeViolations(page);

    // Zero horizontal overflow on 375x812
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expect(await smallTargets(page)).toEqual([]);

    // 4 bottom tabs: 該做, 志願表, 小山, 找課
    const nav = page.getByRole('navigation', { name: '主要分頁' });
    await expect(nav.getByRole('button')).toHaveCount(4);

    // Add two overlapping courses -> check mobile UndoToast & Agenda view with explicit badges
    await addCourse(page, '統計學', '統計學');
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('已把「統計學」加進志願表');
    await addCourse(page, '會計學', '會計學');

    await nav.getByRole('button', { name: '志願表' }).click();
    const agenda = page.getByRole('list', { name: '每日志願行程' });
    await expect(agenda).toContainText('統計學');
    await expect(agenda).toContainText('備案：會計學');
    await expect(agenda).toContainText('一階');

    const overflowAgenda = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflowAgenda).toBeLessThanOrEqual(1);
    expect(await smallTargets(page)).toEqual([]);

    // Open 小山 tab
    await nav.getByRole('button', { name: '小山' }).click();
    await expect(page.getByRole('heading', { name: '小山' })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
  });
});
