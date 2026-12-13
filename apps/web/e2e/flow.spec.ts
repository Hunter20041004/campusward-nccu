import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// 合成資料：統計學（一234）與會計學（一34）衝堂。
async function addCourse(page: Page, title: string) {
  const search = page.getByRole('searchbox', { name: '搜課' });
  // 搜課和其他工具共用右邊面板（手機是「搜課」分頁）：看不到搜尋框就先切回去。
  if (!(await search.isVisible())) {
    const rail = page.getByRole('navigation', { name: '工具' });
    if (await rail.isVisible()) await rail.getByRole('button', { name: '課程搜尋' }).click();
    else await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課' }).click();
  }
  await search.fill(title);
  await page.getByRole('button', { name: `加入課表：${title}` }).click();
}

// 首次進站不再強制跳導覽蓋板，各流程直接從空課表三選一起點進入。

/**
 * 手機（2026-11-18 改版）：系級、方案、幫我排滿、標記選課結果在課表上方那一行點開的「排課工具」面板裡。
 * 桌機這些一直在課表上方，這個函式什麼都不做。
 */
/**
 * 手機課表上方那一行摘要（打開「排課工具」）。沒設系級時名稱就是「排課工具…」；設了系級或年級後先念看得到的系級，
 * 再接「，排課工具：」（易用性審查 #25：名稱要和畫面上看得到的字一致）。
 */
const toolsSummary = (page: Page) => page.getByRole('button', { name: /^排課工具|，排課工具：/ });

async function openTools(page: Page) {
  const summary = toolsSummary(page);
  if (await summary.isVisible() && await summary.getAttribute('aria-expanded') === 'false') await summary.click();
}

/**
 * 收藏一門課（愛心）。手機（2026-11-18 改版）搜尋結果是一列一門課，愛心收在點開的那一列裡，所以先點開。
 */
async function heartCourse(page: Page, title: string) {
  const heart = page.getByRole('button', { name: `加入候選：${title}` }).first();
  const row = page.getByRole('list', { name: '搜尋結果' }).getByRole('article').filter({ hasText: title }).first();
  await row.waitFor();
  if (!(await heart.isVisible())) await row.getByRole('button', { name: /看詳細資料/ }).click();
  await heart.click();
}

/** 桌機右側圖示列切換工具。 */
const openTool = (page: Page, name: string) => page.getByRole('navigation', { name: '工具' }).getByRole('button', { name }).click();

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  // 頂列黏在畫面上方：捲到一半時，剛好被它遮住一部分的按鈕會被算成「目標太小」。那是捲動位置造成的，不是按鈕真的小
  // （按鈕本身的大小另由 smallTargets 檢查），所以只略過「和頂列重疊」的這一種。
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


/** 看得到的按鈕、連結與輸入框中，寬或高小於 44px 的（包在外框 label 裡的輸入框以外框計算）。 */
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

  test('search, add, see conflicts and rules, export, and keep data after reload', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await expectNoAxeViolations(page);

    await addCourse(page, '統計學');
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('已加入「統計學」');
    await addCourse(page, '會計學');

    const grid = page.getByRole('grid', { name: '每週課表' });
    await expect(grid.getByRole('button', { name: /統計學.*衝堂/ })).toBeVisible();
    await expect(page.getByRole('list', { name: '提醒' })).toContainText('統計學 與 會計學 每週時段重疊');
    await expect(page.getByText('共 6 學分')).toBeVisible();

    await grid.getByRole('button', { name: /會計學/ }).click();
    await page.getByRole('group', { name: '會計學 的操作' }).getByRole('button', { name: '移出課表' }).click();
    await expect(page.getByRole('list', { name: '提醒' })).toHaveCount(0);
    await page.getByRole('status', { name: '最近的修改' }).getByRole('button', { name: '復原' }).click();
    await expect(page.getByText('共 6 學分')).toBeVisible();

    await openTool(page, '匯出與資料');
    await page.getByRole('button', { name: '複製課號清單' }).click();
    // 稽核 #9：先預覽；統計學與會計學衝堂，要按「仍要複製」才複製。
    await page.getByRole('region', { name: '複製課號清單：主方案' }).getByRole('button', { name: '仍要複製' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('900001001\n900002001');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '匯出資料' }).click();
    expect((await download).suggestedFilename()).toMatch(/^campusward-\d{4}-\d{2}-\d{2}\.json$/);

    // 課表一直在左邊，不用切換。
    await page.getByRole('button', { name: '另存為新備案' }).click();
    await expect(page.getByRole('group', { name: '方案' }).getByRole('button', { name: '備案 1' })).toHaveAttribute('aria-pressed', 'true');

    await expectNoAxeViolations(page);
    await page.reload();
    await expect(page.getByText('共 6 學分')).toBeVisible();
    await expect(page.getByRole('group', { name: '方案' }).getByRole('button', { name: '備案 1' })).toBeVisible();
    await page.screenshot({ path: '.impeccable/review/desktop.png', fullPage: true });
  });
});

test.describe('finding courses', () => {
  test('marks a result that clashes with the timetable, and says so after adding it', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    if (isMobile) await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    await page.getByRole('searchbox', { name: '搜課' }).fill('會計學');
    const row = page.getByRole('article').filter({ hasText: '會計學' });
    await expect(row).toContainText('與「統計學」衝堂');
    // 手機的一列只寫節次（2026-11-18 改版：一列一門課），幾點到幾點點開才看；桌機一直寫在列上。
    await expect(row).toContainText('週一 34');
    if (isMobile) {
      await expect(row).not.toContainText('10:10');
      await row.getByRole('button', { name: /看詳細資料/ }).click();
    }
    await expect(row).toContainText('週一 34（10:10–12:00）');
    await expectNoAxeViolations(page);
    await row.getByRole('button', { name: '加入課表：會計學' }).click();
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('已加入「會計學」，與「統計學」衝堂');
    // 手機寬度不能讓整頁橫向捲動。
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test('finds courses by department, by grade, and by typing the department name', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    if (isMobile) await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課' }).click();
    await page.getByRole('searchbox', { name: '搜課' }).fill('經濟系');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('article')).toContainText('夜間設計');
    // 手機的一列只有課名和一行重點（2026-11-18 改版），開給哪個班點開才看；桌機一直寫在列上。
    if (isMobile) await page.getByRole('article').getByRole('button', { name: /看詳細資料/ }).click();
    await expect(page.getByRole('article')).toContainText('經濟二');
    await page.getByRole('searchbox', { name: '搜課' }).fill('');
    await page.getByRole('button', { name: '多條件搜尋' }).click();
    await page.getByRole('combobox', { name: '開課系所' }).selectOption('經濟');
    await page.getByRole('combobox', { name: '年級' }).selectOption('二');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('article')).toContainText('夜間設計');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);
    await expectNoAxeViolations(page);
  });
});

test.describe('keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('searches and adds a course with the keyboard alone', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await page.keyboard.press('Tab');
    let guard = 0;
    while (!(await page.evaluate(() => document.activeElement?.getAttribute('type') === 'search')) && guard++ < 15) await page.keyboard.press('Tab');
    await page.keyboard.type('統計學');
    guard = 0;
    while (!(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === '加入課表：統計學')) && guard++ < 60) await page.keyboard.press('Tab');
    expect(guard).toBeLessThan(60);
    await page.keyboard.press('Enter');
    await expect(page.getByText('共 3 學分')).toBeVisible();
  });
});

test.describe('mobile', () => {
  test.skip(({ isMobile }) => !isMobile, 'mobile only');

  test('use bottom tabs, add a course, read the agenda, and keep touch targets large', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    const nav = page.getByRole('navigation', { name: '主要分頁' });

    await nav.getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    await addCourse(page, '會計學');
    await nav.getByRole('button', { name: '課表' }).click();

    const agenda = page.getByRole('list', { name: '每日行程' });
    await expect(agenda).toContainText('統計學');
    await expect(agenda).toContainText('衝堂');
    const summary = page.getByRole('button', { name: /則提醒/ });
    await summary.click();
    await expect(page.getByRole('list', { name: '提醒' })).toBeVisible();

    expect(await smallTargets(page)).toEqual([]);

    await expectNoAxeViolations(page);
    await page.screenshot({ path: '.impeccable/review/mobile.png', fullPage: true });
  });

  // 2026-11-18：週一到週五要整個看得到（原本方格最少 352px，375 寬的手機週五只露出 12px，要橫向捲）。
  test('the grid view shows Monday to Friday without scrolling sideways and keeps the bottom tabs on screen', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    const nav = page.getByRole('navigation', { name: '主要分頁' });
    await nav.getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    await addCourse(page, '會計學');
    await nav.getByRole('button', { name: '課表' }).click();
    await page.getByRole('button', { name: '方格' }).click();
    await expect(page.getByRole('grid', { name: '每週課表' })).toBeVisible();
    for (const width of [375, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
      const box = (await nav.boundingBox())!;
      expect(box.x).toBe(0);
      expect(box.width).toBe(width);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      // 五天都在方格自己的框裡，不用左右捲；每一欄仍夠寬可以點（至少 44px）。
      const fit = await page.getByRole('grid', { name: '每週課表' }).evaluate((grid) => {
        const box = grid.parentElement!;
        const headers = [...grid.querySelectorAll('[data-day-header]')].map((cell) => cell.getBoundingClientRect());
        return { scrolls: box.scrollWidth > box.clientWidth, days: headers.length, lastRight: Math.round(headers.at(-1)!.right), boxRight: Math.round(box.getBoundingClientRect().right), narrowest: Math.round(Math.min(...headers.map((cell) => cell.width))) };
      });
      expect(fit.days).toBe(5);
      expect(fit.scrolls).toBe(false);
      expect(fit.lastRight).toBeLessThanOrEqual(fit.boxRight);
      expect(fit.narrowest).toBeGreaterThanOrEqual(44);
    }
  });
});

test.describe('graduation gaps', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('reads the school audit from a synthetic export, keeps the reduced record in this browser only, and clears it', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await openTool(page, '畢業缺口');
    await page.getByLabel('上傳全人系統匯出檔').filter({ visible: true }).setInputFiles('packages/engine/test/fixtures/synthetic/student-export.json');
    await expect(page.getByText(/學校審查資料日期 2026-10-26/).filter({ visible: true })).toBeVisible();
    await expect(page.getByText(/體育欠 1 門/)).toBeVisible();
    await expectNoAxeViolations(page);
    const origin = new URL(page.url()).origin;
    expect(requests.filter((url) => !url.startsWith(`${origin}/`))).toEqual([]);
    // 2026-11-01 起匯入一次、各功能共用：存在這台瀏覽器，重新整理後還在；存的內容不含姓名、學號、分數。
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(stored).not.toMatch(/王合成|SYNTHETIC-0001|"score"/);
    await page.reload();
    await expect(page.getByRole('banner')).toContainText('115-1');
    await openTool(page, '畢業缺口');
    await expect(page.getByText(/學校審查資料日期 2026-10-26/).filter({ visible: true })).toBeVisible();
    await page.getByRole('button', { name: '清除修課資料' }).filter({ visible: true }).click();
    await expect(page.getByText(/學校審查資料日期/).filter({ visible: true })).toHaveCount(0);
  });
});

// 小山的 AI 排課：Gemini 以固定回應取代（不連外）；檢查金鑰只出現在請求標頭。
const FAKE_KEY = 'AIzaSyE2E-fake-key-0000000000000000000';
async function fakeGemini(page: Page) {
  const calls: { url: string; key: string | null; body: string }[] = [];
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const request = route.request();
    calls.push({ url: request.url(), key: request.headers()['x-goog-api-key'] ?? null, body: request.postData() ?? '' });
    const actions = [{ type: 'addToSchedule', course: '900003001' }, { type: 'answer', text: '幫你加了英文（一）。' }];
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ actions }) }] }, finishReason: 'STOP' }] }) });
  });
  return calls;
}

for (const viewport of ['desktop', 'mobile'] as const) {
  test.describe(`ai orb on ${viewport}`, () => {
    test.skip(({ isMobile }) => isMobile !== (viewport === 'mobile'), `${viewport} only`);

    test('lets AI add a course, then undo it, without leaking the key', async ({ page }) => {
      const consoleText: string[] = [];
      page.on('console', (message) => consoleText.push(message.text()));
      const calls = await fakeGemini(page);
      await page.goto('/');
      await expect(page.getByRole('banner')).toContainText('115-1');
      await page.getByRole('button', { name: '小山', exact: true }).click();

      // 先說需求，小山才在對話裡問年齡與金鑰；設定好就自動把剛才那句送出。
      await page.getByLabel('想怎麼排').fill('幫我加英文');
      await page.getByRole('button', { name: '送出' }).click();
      expect(calls).toHaveLength(0);
      await page.getByRole('checkbox', { name: /我已年滿 18 歲/ }).click();
      await page.getByLabel('Gemini 金鑰').fill(FAKE_KEY);
      await page.getByRole('button', { name: '使用這把金鑰' }).click();
      await expect(page.getByText(/已幫你加入 1 門課/)).toBeVisible();
      await expect(page.getByRole('region', { name: '小山', exact: true }).getByRole('button', { name: '看課表' })).toBeVisible();
      await expectNoAxeViolations(page);
      if (viewport === 'mobile') expect(await smallTargets(page)).toEqual([]);

      expect(calls).toHaveLength(1);
      expect(calls[0]!.key).toBe(FAKE_KEY);
      expect(calls[0]!.url).not.toContain('key=');
      expect(calls[0]!.body).not.toContain(FAKE_KEY);
      const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
      expect(stored).not.toContain(FAKE_KEY);
      expect(consoleText.join('\n')).not.toContain(FAKE_KEY);

      if (viewport === 'mobile') {
        // 手機上對話開著時不另外跳提示條（會壓在輸入框上）：回覆卡上就有「復原」。
        await expect(page.getByRole('status', { name: '最近的修改' }).getByRole('button', { name: '復原' })).toHaveCount(0);
        await page.getByRole('region', { name: '小山', exact: true }).getByRole('button', { name: '復原' }).click();
        await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '課表' }).click();
      } else {
        await page.getByRole('status', { name: '最近的修改' }).getByRole('button', { name: '復原' }).click();
      }
      await expect(page.getByText(/還沒有排任何課/)).toBeVisible();
    });

    // 2026-11-18 使用者核可：AI 的修改到下一次改課表前都能復原。照一般人的順序（讀回覆 → 看課表 → 回來按復原）早就超過 15 秒。
    test('an AI change can still be undone from the reply card after the toast is gone', async ({ page }) => {
      await fakeGemini(page);
      await page.clock.install();
      await page.goto('/');
      await expect(page.getByRole('banner')).toContainText('115-1');
      await page.getByRole('button', { name: '小山', exact: true }).click();
      await page.getByLabel('想怎麼排').fill('幫我加英文');
      await page.getByRole('button', { name: '送出' }).click();
      await page.getByRole('checkbox', { name: /我已年滿 18 歲/ }).click();
      await page.getByLabel('Gemini 金鑰').fill(FAKE_KEY);
      await page.getByRole('button', { name: '使用這把金鑰' }).click();
      const panel = page.getByRole('region', { name: '小山', exact: true });
      await expect(panel.getByText(/已幫你加入 1 門課/)).toBeVisible();
      const toast = page.getByRole('status', { name: '最近的修改' });
      // 桌機：提示條 15 秒後收起。手機：對話開著時本來就不跳提示條。
      if (viewport === 'desktop') await expect(toast.getByRole('button', { name: '復原' })).toBeVisible();

      await page.clock.fastForward(60_000);
      await expect(toast.getByRole('button', { name: '復原' })).toHaveCount(0);
      // 看課表再回來（手機上面板會先收起）。
      await panel.getByRole('button', { name: '看課表' }).click();
      if (viewport === 'mobile') await page.getByRole('button', { name: '小山', exact: true }).click();
      await panel.getByRole('button', { name: '復原' }).click();
      await expect(panel.getByText('已復原這次修改。')).toBeVisible();
      if (viewport === 'mobile') {
        await page.getByRole('button', { name: '關閉小山' }).click();
        await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '課表' }).click();
      }
      await expect(page.getByText(/還沒有排任何課/)).toBeVisible();
    });
  });
}

test.describe('usage guide and quick start', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  // 2026-12-13 使用者核可：桌機空課表只留一行提示，系級、小山、搜課都從畫面上原本的位置進入。
  test('does not block the first visit, shows a one-line empty hint instead of repeated quick-start buttons, fits periods 1–8 on 1280x800, and opens guide from the help button', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('group', { name: '快速開始' })).toHaveCount(0);
    await expect(page.getByText(/還沒有排任何課/)).toContainText('在右邊搜課');

    // 1280×800 首屏量化驗收：課表起點 y <= 210px，1–8 節（含 C、D）共 10 列完整落在 800px 首屏內。
    const gridBox = (await page.getByRole('grid', { name: '每週課表' }).boundingBox())!;
    expect(gridBox.y).toBeLessThanOrEqual(210);
    expect(gridBox.y + gridBox.height).toBeLessThanOrEqual(800);

    // 逐節確認沒有被祖先捲動區裁切，不能只量整張方格外框。
    const clippedPeriods = await page.locator('[data-period]').evaluateAll((rows) => rows.flatMap((row) => {
      const box = row.getBoundingClientRect();
      let top = 0, bottom = window.innerHeight;
      for (let parent = row.parentElement; parent; parent = parent.parentElement) {
        if (/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) {
          const clip = parent.getBoundingClientRect();
          top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
        }
      }
      return box.top >= top && box.bottom <= bottom ? [] : [row.getAttribute('data-period')];
    }));
    expect(await page.locator('[data-period]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-period')))).toEqual(['1', '2', '3', '4', 'C', 'D', '5', '6', '7', '8']);
    expect(clippedPeriods).toEqual([]);
    await page.getByRole('button', { name: /^系級設定/ }).click();
    const classInput = page.getByRole('combobox', { name: '系級' });
    await expect(classInput).toBeVisible();
    const className = await page.locator('#class-options option').first().getAttribute('value');
    await classInput.fill(className!);
    await page.getByRole('button', { name: /^系級設定/ }).click();
    await expect(classInput).toBeHidden();
    const lastPeriod = await page.locator('[data-period="8"]').boundingBox();
    expect(lastPeriod!.y + lastPeriod!.height).toBeLessThanOrEqual(800);
    await page.getByRole('navigation', { name: '工具' }).getByRole('button', { name: '小山', exact: true }).click();
    await expect(page.getByRole('region', { name: '小山', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '關閉小山' }).click();
    await expect(page.getByRole('searchbox', { name: '搜課' })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole('button', { name: '使用導覽' }).click();
    const guide = page.getByRole('dialog');
    await expect(guide.getByRole('heading', { name: '搜課與多條件搜尋' })).toBeVisible();
    await expect.poll(() => guide.evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
    await page.waitForTimeout(300);
    await expectNoAxeViolations(page);
    await guide.getByRole('tab', { name: '圖例' }).click();
    await expect(guide.getByRole('tabpanel', { name: '圖例' })).toBeVisible();
    await guide.getByRole('button', { name: '開始使用' }).click();
    await expect(guide).toBeHidden();
  });
});

// 2026-11-01：外觀改版曾只改到第一頁（使用者發現）。逐頁檢查每個選單、輸入框、按鈕真的是柔浮雕樣式（2026-12-13 外觀回原版後恢復）。
test.describe('soft relief on every page', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('every select, input and button on every tool page uses the soft-relief style', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    // 候選清單與複製預覽要有內容，才檢查得到裡面的按鈕。
    await addCourse(page, '統計學');
    await page.getByRole('searchbox', { name: '搜課' }).fill('會計學');
    await page.getByRole('button', { name: '加入候選：會計學' }).click();
    await page.getByRole('searchbox', { name: '搜課' }).fill('統計');
    await page.getByRole('button', { name: '多條件搜尋' }).click();
    await page.getByRole('button', { name: '小山', exact: true }).click();
    const offenders = () => page.evaluate(() => [...document.querySelectorAll('select, input:not([type=file]):not([type=checkbox]):not([type=radio]), textarea, .btn')]
      .filter((element) => !element.closest('[hidden]') && element.getBoundingClientRect().width > 0)
      .flatMap((element) => {
        const style = getComputedStyle(element);
        const field = element.closest('.input') ?? element;
        const fieldStyle = getComputedStyle(field);
        const isButton = element.classList.contains('btn');
        const rounded = parseFloat((isButton ? style : fieldStyle).borderTopLeftRadius) >= 16;
        const shadowed = isButton
          ? element.classList.contains('btn-ghost') || (element as HTMLButtonElement).disabled || style.boxShadow !== 'none'
          : fieldStyle.boxShadow.includes('inset');
        return rounded && shadowed ? [] : [`${element.tagName} ${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 16)} radius=${(isButton ? style : fieldStyle).borderTopLeftRadius} shadow=${(isButton ? style : fieldStyle).boxShadow}`];
      }));
    expect(await offenders(), '小山').toEqual([]);
    for (const name of ['課程搜尋', '候選', '條件', '匯出與資料', '畢業缺口']) {
      await openTool(page, name);
      expect(await offenders(), name).toEqual([]);
    }
    await openTool(page, '候選');
    await expect(page.getByRole('region', { name: '候選清單' }).getByRole('article')).toHaveCount(2);
    expect(await offenders(), '候選（有課）').toEqual([]);
    await openTool(page, '匯出與資料');
    await page.getByRole('button', { name: '複製課號清單' }).click();
    await expect(page.getByRole('region', { name: /複製課號清單：/ })).toBeVisible();
    expect(await offenders(), '複製預覽').toEqual([]);
  });
});

// 稽核第二批（2026-11-01）：候選清單看得到、能加入課表與移除；複製課號前先預覽。
test.describe('candidates and copy preview', () => {
  const openView = async (page: Page, isMobile: boolean, name: string) => {
    if (!isMobile) return openTool(page, name);
    await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '更多' }).click();
    await page.getByRole('list', { name: '更多工具' }).getByRole('button', { name }).click();
  };
  const showSearch = async (page: Page, isMobile: boolean) => {
    if (isMobile) await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課' }).click();
  };

  test('lists hearted courses with time, credits and clashes; adds one and removes another', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await openView(page, isMobile, '候選');
    const list = page.getByRole('region', { name: '候選清單' });
    await expect(list).toContainText('還沒有候選課');
    await expect(list).toContainText('♡');
    await expectNoAxeViolations(page);

    await showSearch(page, isMobile);
    await addCourse(page, '統計學');
    await page.getByRole('searchbox', { name: '搜課' }).fill('會計學');
    await heartCourse(page, '會計學');
    await openView(page, isMobile, '候選');
    const row = list.getByRole('article').filter({ hasText: '會計學' });
    await expect(row).toContainText('週一 34（10:10–12:00）');
    await expect(row).toContainText('學分');
    await expect(row).toContainText('與「統計學」衝堂');
    await expect(list.getByRole('article').filter({ hasText: '統計學' }).first()).toContainText('已在課表');
    await expectNoAxeViolations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);

    await row.getByRole('button', { name: '加入課表：會計學' }).click();
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('已加入「會計學」，與「統計學」衝堂');
    await expect(row).toContainText('已在課表');
    await list.getByRole('button', { name: /^(移除候選|從候選與目前課表移除)：會計學$/ }).click();
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('已移出候選「會計學」');
    await expect(list.getByRole('article')).toHaveCount(1);
  });

  test('previews the codes to copy, warns about clashes and copies only ticked rows', async ({ page, context, isMobile }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await showSearch(page, isMobile);
    await addCourse(page, '統計學');
    await addCourse(page, '會計學');
    await openView(page, isMobile, '匯出與資料');
    await page.getByRole('button', { name: '複製課號清單' }).click();
    const preview = page.getByRole('region', { name: '複製課號清單：主方案' });
    await expect(preview.getByRole('alert')).toContainText('「統計學」與「會計學」衝堂');
    await expect(preview.getByRole('checkbox')).toHaveCount(2);
    await expect(preview.getByRole('checkbox', { name: /^900001001・統計學・週一 234（09:10–12:00）・/ })).toBeChecked();
    await expectNoAxeViolations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);

    await preview.getByRole('button', { name: '回課表處理' }).click();
    await expect(page.getByRole('heading', { level: 2, name: /模擬課表/ })).toBeVisible();

    await openView(page, isMobile, '匯出與資料');
    await page.getByRole('button', { name: '複製課號清單' }).click();
    await preview.getByRole('checkbox', { name: /^900002001/ }).uncheck();
    await preview.getByRole('button', { name: '仍要複製' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('900001001');
    await expect(page.getByRole('status', { name: '資料操作結果' })).toContainText('已複製 1 個課號（主方案）');
  });

  // 易用性審查第 5、7 名：幫我排滿排出 2–3 份方案並排比較，挑一份、其餘另存備案；複製課號預設主方案，最上面可以切換。
  test('幫我排滿 lays out plans side by side, and the copy preview names and switches the plan', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await showSearch(page, isMobile);
    await page.getByRole('searchbox', { name: '搜課' }).fill('統計學');
    await heartCourse(page, '統計學');
    await page.getByRole('searchbox', { name: '搜課' }).fill('民法概要');
    await heartCourse(page, '民法概要');
    if (isMobile) await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '課表' }).click();
    if (!isMobile) await page.getByRole('button', { name: /^系級設定/ }).click();
    await page.getByRole('radiogroup', { name: '年級' }).getByRole('radio', { name: '大二' }).click();
    await openTools(page);
    await page.getByRole('button', { name: '幫我排滿' }).click();
    await page.getByRole('radio', { name: '12' }).click();
    const plans = page.getByRole('list', { name: '排好的方案' });
    await expect(plans.locator(':scope > li')).toHaveCount(2);
    await expect(plans.locator(':scope > li').first()).toContainText('統計學');
    // 易用性審查 #15c：桌機的幫我排滿打開在右欄，課表 1–8 節不被擠出畫面。
    if (!isMobile) await expect(page.getByRole('grid', { name: '每週課表' }).locator('[data-period="8"]')).toBeInViewport();
    await expectNoAxeViolations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);
    await plans.getByRole('button', { name: /^用這份：方案 A/ }).click();
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('另存 1 份備案');
    await openTools(page);
    await expect(page.getByRole('group', { name: '方案' })).toContainText('排滿・換一批通識');

    await page.getByRole('group', { name: '方案' }).getByRole('button', { name: '排滿・換一批通識' }).click();
    await openView(page, isMobile, '匯出與資料');
    await page.getByRole('button', { name: '複製課號清單' }).click();
    const preview = page.getByRole('region', { name: '複製課號清單：主方案' });
    await expect(preview.getByRole('radio', { name: /^主方案・\d 門$/ })).toBeChecked();
    await expectNoAxeViolations(page);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);
    await preview.getByText(/^排滿・換一批通識・/).click();
    await expect(page.getByRole('region', { name: '複製課號清單：排滿・換一批通識' })).toBeVisible();
  });

  // 易用性審查第 1 名：年級改在課表上方的系級列，按一下年級按鈕就有學分範圍。
  // 2026-11-18：不再另外放「設定年級後可檢查學分上下限」的提示。
  test('the class bar above the timetable sets the year, and the credit range appears next to the total', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    if (isMobile) await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '課表' }).click();
    await expect(page.getByText(/設定年級後可檢查/)).toHaveCount(0);
    if (!isMobile) await page.getByRole('button', { name: /^系級設定/ }).click();
    await page.getByRole('radiogroup', { name: '年級' }).getByRole('radio', { name: '大二' }).click();
    // 手機：範圍寫在課表上方那一行摘要裡；桌機：方案列的學分旁邊。
    if (isMobile) await expect(toolsSummary(page)).toContainText('0 學分（12–25）');
    else await expect(page.getByText('共 0 學分（12–25）')).toBeVisible();
  });
});

// 第五輪審查：小山按鈕與面板不能蓋住「復原」與「更多」選單。用座標實際點點看。
async function topElementIsUndo(page: Page) {
  return page.evaluate(() => {
    const undo = [...document.querySelectorAll('[aria-label="最近的修改"] button')].find((button) => button.textContent?.includes('復原'));
    if (!undo) return 'no undo button';
    const rect = undo.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return hit && undo.contains(hit) ? 'ok' : `covered by ${hit?.getAttribute('aria-label') ?? hit?.tagName}`;
  });
}

test.describe('nothing covers the undo button', () => {
  test('on a phone, with a long course name, and the more menu stays clickable', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto('/');
    await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課' }).click();
    await page.getByRole('searchbox', { name: '搜課' }).fill('統計');
    await page.getByRole('button', { name: '加入課表：統計學' }).click();
    expect(await topElementIsUndo(page)).toBe('ok');
    await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '更多' }).click();
    const lastItem = page.getByRole('list', { name: '更多工具' }).getByRole('button').last();
    const box = (await lastItem.boundingBox())!;
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent, { x: box.x + box.width - 8, y: box.y + box.height / 2 });
    expect(hit).toContain('畢業缺口');
  });

  test('at a medium width while the AI orb panel is open', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop project only');
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto('/');
    // 小山面板打開時蓋在右邊的搜課上（聊天時看得到左邊課表的變化）；先加課再打開，確認「復原」仍沒被蓋住。
    await page.getByRole('searchbox', { name: '搜課' }).fill('統計');
    await page.getByRole('button', { name: '加入課表：統計學' }).click();
    await page.getByRole('button', { name: '小山', exact: true }).click();
    expect(await topElementIsUndo(page)).toBe('ok');
  });
});

test('buttons respond to hover and the tool rail keeps its rounded squares', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop only');
  await page.goto('/');
  const button = page.getByRole('button', { name: '多條件搜尋' });
  const before = await button.evaluate((element) => getComputedStyle(element).backgroundColor);
  await button.hover();
  await expect.poll(() => button.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(before);
  const railRadius = await page.getByRole('navigation', { name: '工具' }).getByRole('button', { name: '條件' }).evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
  expect(railRadius).toBe('16px');
});

test.describe('the buddy (小山)', () => {
  const orbEyes = (page: Page) => page.getByRole('button', { name: '小山', exact: true }).locator('.eyeR').getAttribute('d');
  const orbBody = (page: Page) => page.getByRole('button', { name: '小山', exact: true }).locator('.body').getAttribute('transform');

  test('moves on its own and holds still when asked (remembered after a reload)', async ({ page }) => {
    await page.goto('/');
    const first = await orbBody(page);
    await page.waitForTimeout(400);
    expect(await orbBody(page)).not.toBe(first);
    await page.getByRole('button', { name: '小山', exact: true }).click();
    await page.getByRole('button', { name: '讓小山安靜' }).click();
    await page.getByRole('button', { name: '關閉小山' }).click();
    const frozen = await orbBody(page);
    await page.waitForTimeout(400);
    expect(await orbBody(page)).toBe(frozen);
    await page.reload();
    await page.waitForTimeout(300);
    const afterReload = await orbBody(page);
    await page.waitForTimeout(400);
    expect(await orbBody(page)).toBe(afterReload);
  });

  test('switches the desktop right column cleanly without covering the timetable or leaving tool remnants, and aligns UndoToast to the left column', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop only: on a phone 小山 is a bottom tab');
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    const rail = page.getByRole('navigation', { name: '工具' });
    await expect(rail.getByRole('button', { name: '小山', exact: true })).toContainText('小山');
    await expect(rail.getByRole('button', { name: '課程搜尋' })).toContainText('搜尋');

    const timetable = page.locator('section[aria-labelledby="timetable-title"]');
    const timetableBox = (await timetable.boundingBox())!;
    await rail.getByRole('button', { name: '小山', exact: true }).click();
    const panel = page.getByRole('region', { name: '小山', exact: true });
    await expect(panel).toBeVisible();
    await expect(page.getByRole('searchbox', { name: '搜課' })).toBeHidden();
    const panelBox = (await panel.boundingBox())!;
    // 與左欄課表對齊且絕不重疊。
    expect(Math.abs(panelBox.y - timetableBox.y)).toBeLessThanOrEqual(2);
    expect(panelBox.x).toBeGreaterThanOrEqual(timetableBox.x + timetableBox.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // 點右側工具列其他分頁會自動收起小山；再切回小山後關閉則回到先前的工具。
    await rail.getByRole('button', { name: '條件' }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole('heading', { level: 2, name: /條件/ })).toBeVisible();
    await rail.getByRole('button', { name: '小山', exact: true }).click();
    await expect(panel).toBeVisible();
    await page.getByRole('button', { name: '關閉小山' }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole('heading', { level: 2, name: /條件/ })).toBeVisible();

    // 桌機 UndoToast 對齊左欄課表底部中央，不跨入右欄。
    await addCourse(page, '統計學');
    const toastPill = page.getByRole('status', { name: '最近的修改' }).locator('div').first();
    await expect(toastPill).toBeVisible();
    const toastBox = (await toastPill.boundingBox())!;
    expect(toastBox.x + toastBox.width).toBeLessThanOrEqual(timetableBox.x + timetableBox.width + 2);
  });

  test('does not move at all with reduced motion', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto('/');
    const eyes = await orbEyes(page), body = await orbBody(page);
    await page.waitForTimeout(600);
    expect(await orbEyes(page)).toBe(eyes);
    expect(await orbBody(page)).toBe(body);
    await context.close();
  });
});

// 稽核第三批（2026-11-01）：課卡面板（詳細資料、換一班）、小山提醒不擋操作、導覽依裝置換說法。
/** 元素中心點最上層是不是它自己（沒有被小山按鈕、泡泡或分頁列蓋住）。 */
const notCovered = (locator: ReturnType<Page['locator']>) => locator.evaluate((element) => {
  const rect = element.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
  return rect.bottom <= window.innerHeight && rect.top >= 0 && hit !== null && element.contains(hit) ? 'ok' : `covered by ${hit?.closest('button,[role]')?.getAttribute('aria-label') ?? hit?.textContent?.slice(0, 20)}`;
});

test.describe('timetable course panel', () => {
  test('a clashing card opens in view with its details, and swaps to the other section in one undoable step', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    const nav = page.getByRole('navigation', { name: '主要分頁' });
    if (isMobile) await nav.getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    await page.getByRole('searchbox', { name: '搜課' }).fill('900006001');
    await page.getByRole('button', { name: '加入課表：民法概要' }).click();
    if (isMobile) {
      await nav.getByRole('button', { name: '課表' }).click();
      await page.getByRole('list', { name: '每日行程' }).getByRole('button', { name: /民法概要/ }).click();
    } else {
      const grid = page.getByRole('grid', { name: '每週課表' });
      // 衝堂並排的兩張卡，課名完整看得到（不被截斷）。
      for (const title of ['統計學', '民法概要']) {
        const card = grid.getByRole('button', { name: new RegExp(`${title}.*衝堂`) });
        expect(await card.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
        await expect(card).toHaveAttribute('title', title);
      }
      await grid.getByRole('button', { name: /民法概要.*衝堂/ }).click();
    }
    const panel = page.getByRole('group', { name: '民法概要 的操作' });
    await expect(panel).toContainText('詹範例');
    await expect(panel).toContainText('法學院101');
    if (isMobile) {
      // 手機是從底部跳出的小卡：先看到老師、時間、教室和三顆按鈕，貼在底列上方；課號和連結在「更多」，別班在「換一班」。
      await expect(panel.getByTestId('course-facts')).toContainText('詹範例・');
      const bar = (await nav.boundingBox())!;
      await expect.poll(async () => { const box = (await panel.boundingBox())!; return Math.round(box.y + box.height - bar.y); }).toBeLessThanOrEqual(1);
      expect((await panel.boundingBox())!.y).toBeGreaterThan(page.viewportSize()!.height * 0.4);
      await expect(panel).not.toContainText('900006001');
      // 後面整頁都變暗，包含最上面的頂列（原本頂列沒變暗，像被切一刀）。
      expect(await page.evaluate(() => { const box = document.querySelector('header')!.getBoundingClientRect(); return document.elementFromPoint(box.width / 2, box.height / 2)?.hasAttribute('data-sheet-backdrop'); })).toBe(true);
      expect(await smallTargets(page)).toEqual([]);
      await panel.getByRole('button', { name: '更多' }).click();
    }
    await expect(panel).toContainText('900006001');
    await expect(panel.getByRole('link', { name: /在 Dcard 搜尋心得/ })).toHaveAttribute('href', /^https:\/\/www\.dcard\.tw\/search\?query=/);
    await expect(panel.getByRole('link', { name: /Google 搜尋/ })).toHaveAttribute('rel', 'noopener noreferrer');
    // 打開面板時小山的提醒泡泡讓開；面板捲進畫面，「換這班」沒被蓋住。
    await expect(page.getByRole('button', { name: /個衝堂，要我幫忙看看嗎？/ })).toHaveCount(0);
    // 點了之後面板自己捲進畫面：標題不被頂列、底部分頁列或小山蓋住。
    await expect.poll(() => notCovered(panel.getByRole('heading', { name: '民法概要' }))).toBe('ok');
    // 易用性審查 #7：桌機的面板在右欄，課表 1–8 節一直看得到，換班時看得到課換了位置。
    if (!isMobile) await expect(page.getByRole('grid', { name: '每週課表' }).locator('[data-period="8"]')).toBeInViewport();
    if (isMobile) await panel.getByRole('button', { name: '換一班' }).click();
    const swap = panel.getByRole('button', { name: '換這班：吳範例 週四 34' });
    await swap.scrollIntoViewIfNeeded();
    await expect.poll(() => notCovered(swap)).toBe('ok');
    await expectNoAxeViolations(page);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);

    await swap.click();
    const toast = page.getByRole('status', { name: '最近的修改' });
    await expect(toast).toContainText('已把「民法概要」換成吳範例 週四 34 那一班');
    if (!isMobile) await expect(page.getByRole('grid', { name: '每週課表' }).locator('[data-period="8"]')).toBeInViewport();
    // 手機：換完小卡自己收起來，看得到換好的課表。
    if (isMobile) await expect(panel).toHaveCount(0);
    // 換班不另存自動備案：方案列還是只有主方案（手機的方案列在「排課工具」面板裡）。
    await openTools(page);
    await expect(page.getByRole('group', { name: '方案' }).getByRole('button')).toHaveText(['主方案', '備案']);
    if (isMobile) await page.getByRole('button', { name: '關閉排課工具' }).click();
    if (!isMobile) await expect(page.getByRole('grid', { name: '每週課表' }).getByRole('button', { name: /衝堂/ })).toHaveCount(0);
    await toast.getByRole('button', { name: '復原' }).click();
    if (isMobile) await expect(page.getByRole('list', { name: '每日行程' })).toContainText('衝堂');
    else await expect(page.getByRole('grid', { name: '每週課表' }).getByRole('button', { name: /民法概要.*衝堂/ })).toBeVisible();
  });
});

test.describe('the conflict nudge', () => {
  test('folds into a dot, steps aside for the phone menu, and stays dismissed after a reload', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    const nav = page.getByRole('navigation', { name: '主要分頁' });
    if (isMobile) await nav.getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    await addCourse(page, '會計學');
    const bubble = page.getByRole('button', { name: '有 1 個衝堂，要我幫忙看看嗎？' });
    if (isMobile) {
      // 2026-11-18 手機改版：手機沒有提醒泡泡，改成「小山」分頁上的小點；打開小山就算看過，重新整理後不再亮。
      const tab = nav.getByRole('button', { name: '小山', exact: true });
      await expect(tab.locator('[data-nudge-dot]')).toBeVisible({ timeout: 20_000 });
      await expect(bubble).toHaveCount(0);
      await expect(tab).toHaveAccessibleDescription('有 1 個衝堂，要我幫忙看看嗎？');
      await nav.getByRole('button', { name: '更多' }).click();
      await expect.poll(() => notCovered(page.getByRole('list', { name: '更多工具' }).getByRole('button', { name: '條件' }))).toBe('ok');
      await nav.getByRole('button', { name: '更多' }).click();
      await page.reload();
      await expect(page.getByRole('banner')).toContainText('115-1');
      await expect(tab.locator('[data-nudge-dot]')).toBeVisible();
      await tab.click();
      await expect(page.getByRole('region', { name: '小山', exact: true })).toBeVisible();
      await expect(page.locator('[data-nudge-dot]')).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole('banner')).toContainText('115-1');
      await page.waitForTimeout(500);
      await expect(page.locator('[data-nudge-dot]')).toHaveCount(0);
      return;
    }
    await expect(bubble).toBeVisible();
    // 約 8 秒後收成按鈕上的小點。
    await expect(bubble).toHaveCount(0, { timeout: 12_000 });
    await expect(page.locator('[data-nudge-dot]')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('banner')).toContainText('115-1');
    await expect(bubble).toBeVisible();
    await page.getByRole('button', { name: '不用了，關掉提醒' }).click();
    await page.reload();
    await expect(page.getByRole('banner')).toContainText('115-1');
    await page.waitForTimeout(500);
    await expect(bubble).toHaveCount(0);
    await expect(page.locator('[data-nudge-dot]')).toHaveCount(0);
  });

  // 2026-11-18 手機改版（使用者核可）：頂列一行；小山固定站在底列上（不是浮在內容上，也不是要切過去的分頁），點了對話從下面滑出來。
  test('on a phone: one-row header, and 小山 standing on the bottom bar opens a sheet over the current page', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    const nav = page.getByRole('navigation', { name: '主要分頁' });
    for (const width of [360, 375, 390]) {
      await page.setViewportSize({ width, height: 700 });
      const header = (await page.getByRole('banner').boundingBox())!;
      expect(header.height, `header at ${width}`).toBeLessThanOrEqual(52);
      const label = (await page.getByRole('banner').getByText('非政大官方服務').boundingBox())!;
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.x + label.width, `label at ${width}`).toBeLessThanOrEqual(width);
      expect(label.height).toBeLessThan(24);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await nav.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent))).toEqual(['課表', '搜課', '小山', '更多']);
    // 沒有浮在畫面上的小山：「小山」只有分頁這一顆。
    await expect(page.getByRole('button', { name: '小山', exact: true })).toHaveCount(1);
    // 大標題收起來，課表往上移。
    await expect(page.getByRole('heading', { level: 2, name: /模擬課表/ })).toHaveCSS('position', 'absolute');

    // 搜課：第一張卡的「加入」不用捲就按得到（原本被浮動的小山蓋住）。
    await nav.getByRole('button', { name: '搜課' }).click();
    await page.getByRole('searchbox', { name: '搜課' }).fill('合成');
    const first = page.getByRole('button', { name: /^加入課表：/ }).first();
    await expect(first).toBeVisible();
    await expect.poll(() => notCovered(first)).toBe('ok');

    // 小山站在底列上：比分頁圖示大，只有頭頂凸出底列一點，壓不到上面的按鈕。
    const tab = nav.getByRole('button', { name: '小山', exact: true });
    const stand = (await tab.locator('[data-buddy-stand]').boundingBox())!;
    const bar = (await nav.boundingBox())!;
    expect(stand.width).toBeGreaterThanOrEqual(48);
    expect(bar.y - stand.y, 'how far 小山 sticks out above the bar').toBeLessThanOrEqual(24);
    expect(bar.y - stand.y).toBeGreaterThan(0);
    await expect.poll(() => notCovered(first)).toBe('ok');

    // 點小山：對話從下面滑出來蓋在目前這一頁上；「搜課」仍是目前頁面，底列一直按得到。
    await tab.click();
    const panel = page.getByRole('region', { name: '小山', exact: true });
    await expect(panel).toBeVisible();
    await expect(tab).toHaveAttribute('aria-expanded', 'true');
    await expect(nav.getByRole('button', { name: '搜課' })).toHaveAttribute('aria-current', 'page');
    // 點後面變暗的地方就收起來，回到原本那一頁、搜尋還在。
    // 頂列和面板之間露出來的那一條。
    await page.locator('[data-sheet-backdrop]').click({ position: { x: 20, y: 64 } });
    await expect(panel).toBeHidden();
    await expect(page.getByRole('searchbox', { name: '搜課' })).toHaveValue('合成');
    await tab.click();
    await expect(panel).toBeVisible();
    const navBox = (await nav.boundingBox())!;
    const headerBox = (await page.getByRole('banner').boundingBox())!;
    // 面板是滑出來的：等它停下來再量，底邊貼在底列上方、上邊在頂列下方。
    await expect.poll(async () => { const box = (await panel.boundingBox())!; return Math.round(box.y + box.height - navBox.y); }).toBeLessThanOrEqual(1);
    const panelBox = (await panel.boundingBox())!;
    expect(panelBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
    await expectNoAxeViolations(page);
    expect(await smallTargets(page)).toEqual([]);
    await expect.poll(() => notCovered(nav.getByRole('button', { name: '課表' }))).toBe('ok');
    await nav.getByRole('button', { name: '課表' }).click();
    await expect(panel).toBeHidden();
    await expect(nav.getByRole('button', { name: '課表' })).toHaveAttribute('aria-current', 'page');
  });

  test('on a phone, the last 加入 button in a long result list can scroll clear of the 小山 button', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto('/');
    await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課' }).click();
    await page.getByRole('searchbox', { name: '搜課' }).fill('合成');
    await expect(page.getByRole('article').nth(3)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = page.getByRole('button', { name: /^加入課表：/ }).last();
    await expect.poll(() => notCovered(last)).toBe('ok');
  });
});

test.describe('usage guide wording and periods', () => {
  test('usage guide speaks about the bottom tabs on a phone and lists the period times', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.getByRole('button', { name: '使用導覽' }).click();
    const guide = page.getByRole('dialog');
    await expect(guide.getByRole('heading', { name: '搜課與多條件搜尋' })).toBeVisible();
    if (isMobile) {
      await expect(guide).toContainText('底部「搜課」');
      await expect(guide).not.toContainText('左邊');
    } else {
      await expect(guide).toContainText('右邊「課程搜尋」');
    }
    await guide.getByRole('tab', { name: '圖例' }).click();
    const periods = guide.getByRole('table', { name: '政大節次與時間' });
    await expect(periods.getByRole('row')).toHaveCount(17);
    await expect(periods).toContainText('D13:10–14:00');
    await expect.poll(() => guide.evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
    await page.waitForTimeout(300);
    await expectNoAxeViolations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  });
});

// 易用性審查第 8–11 名（2026-11-01，使用者核可）。
test.describe('phone week strip, folding filters, marking results, plan differences', () => {
  const nav = (page: Page) => page.getByRole('navigation', { name: '主要分頁' });

  test('on a phone the search tab shows the week strip and the agenda finds courses for a free stretch', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await nav(page).getByRole('button', { name: '搜課' }).click();
    const strip = page.getByRole('button', { name: /^課表週覽/ });
    await expect(strip).toBeVisible();
    await addCourse(page, '統計學');
    await addCourse(page, '會計學');
    await expect(strip).toContainText('衝堂 1');
    await expect(page.locator('[data-cell="1-3"]')).toHaveAttribute('data-state', 'clash');
    expect(await smallTargets(page)).toEqual([]);
    await expectNoAxeViolations(page);
    await nav(page).getByRole('button', { name: '課表' }).click();
    const agenda = page.getByRole('list', { name: '每日行程' });
    await agenda.getByRole('button', { name: '找課：週二 整天' }).click();
    await expect(page.getByRole('button', { name: '清除空堂：週二 1–8 節' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '英文（一）' })).toBeVisible();
  });

  // 2026-11-18 手機改版（使用者看過對照圖核可，取代 11/02 的「收成一列、原地展開」）：
  // 課表貼齊螢幕、一直在第一屏；系級・方案・學分是一行摘要，點了從下面滑出「排課工具」面板；課表還空著時最上面先放系級那張卡。
  test('on a phone the timetable fills the screen, classes stand out, and the planning tools open as a sheet', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    // 第一次進站、課表是空的：系級那張卡直接在最上面，其他工具不佔位置。
    await expect(page.getByRole('combobox', { name: '系級' })).toBeVisible();
    await expect(page.getByRole('button', { name: '幫我排滿' })).toBeHidden();
    await page.getByRole('radio', { name: '大二' }).click();
    await nav(page).getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    await nav(page).getByRole('button', { name: '課表' }).click();
    // 有課之後：系級卡收起來，第一屏就是課表。
    const tools = toolsSummary(page);
    await expect(tools).toHaveAccessibleName(/^大二\s*，排課工具：/);
    await expect(tools).toHaveAttribute('aria-expanded', 'false');
    await expect(tools).toContainText('大二');
    await expect(tools).toContainText('3 學分（12–25）');
    await expect(page.getByRole('combobox', { name: '系級' })).toBeHidden();
    const viewport = page.viewportSize()!;
    const agenda = page.getByRole('list', { name: '每日行程' });
    expect((await agenda.boundingBox())!.y).toBeLessThan(viewport.height / 4);
    // 課是貼齊螢幕的卡片（至少九成寬），空堂是一行淡字、不是卡片。
    const classRow = agenda.locator('[data-agenda="class"]').first();
    expect((await classRow.boundingBox())!.width).toBeGreaterThanOrEqual(viewport.width * 0.9);
    await expect(classRow).toContainText('統計學');
    await expect(classRow).toContainText('學分');
    expect(await agenda.locator('li[data-agenda="free"]').first().evaluate((row) => getComputedStyle(row).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    expect(await smallTargets(page)).toEqual([]);
    await expectNoAxeViolations(page);
    // 點摘要：面板從下面滑出來，蓋在課表上；底列一直按得到；關掉回到課表。
    await tools.click();
    await expect(tools).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('combobox', { name: '系級' })).toBeVisible();
    await expect(page.getByRole('button', { name: '幫我排滿' })).toBeVisible();
    await expect(page.getByRole('button', { name: '標記選課結果' })).toBeVisible();
    const sheet = page.locator('#planning-tools');
    const bar = (await nav(page).boundingBox())!;
    await expect.poll(async () => { const box = (await sheet.boundingBox())!; return Math.round(box.y + box.height - bar.y); }).toBeLessThanOrEqual(1);
    await expectNoAxeViolations(page);
    expect(await smallTargets(page)).toEqual([]);
    await page.getByRole('button', { name: '關閉排課工具' }).click();
    await expect(page.getByRole('button', { name: '幫我排滿' })).toBeHidden();
    await expect(agenda).toBeVisible();
  });

  // 2026-11-18 手機改版（使用者看過對照圖核可）：搜尋結果一列一門課。原本一張卡 221px 高，一屏只看得到一門。
  test('on a phone search results are one row per course, with a round add button; the heart and code wait in the opened row', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'mobile only');
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    await nav(page).getByRole('button', { name: '搜課' }).click();
    await page.getByRole('searchbox', { name: '搜課' }).fill('學');
    const rows = page.getByRole('list', { name: '搜尋結果' }).getByRole('article');
    await expect(rows.nth(3)).toBeVisible();
    const viewport = page.viewportSize()!;
    const bar = (await nav(page).boundingBox())!;
    const boxes = await rows.evaluateAll((items) => items.slice(0, 6).map((item) => { const box = item.getBoundingClientRect(); return { width: box.width, height: box.height, bottom: box.bottom }; }));
    // 每一列貼齊螢幕、兩行（標籤多到換行時三行，不超過 90px 高）；第一屏（底列上方）至少整列看得到四門。
    for (const box of boxes) {
      expect(box.width).toBeGreaterThanOrEqual(viewport.width - 1);
      expect(box.height).toBeLessThanOrEqual(90);
    }
    expect(boxes.filter((box) => box.bottom <= bar.y).length).toBeGreaterThanOrEqual(4);
    // 底列不透明：捲到它後面的字不會透出來。
    expect(await nav(page).evaluate((element) => getComputedStyle(element).backgroundColor)).not.toMatch(/rgba|\/ 0?\.\d/);
    await expect(page.getByTestId('result-count')).toContainText(/^\d+ 門/);
    const first = rows.first();
    const add = (await first.getByRole('button', { name: /^加入課表：/ }).boundingBox())!;
    expect([Math.round(add.width), Math.round(add.height)]).toEqual([44, 44]);
    await expect(first.getByRole('button', { name: /^加入候選：/ })).toHaveCount(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    await expectNoAxeViolations(page);
    // 點一列：收藏、課號、上課時刻才出現。
    await first.getByRole('button', { name: /看詳細資料/ }).click();
    await expect(first.getByRole('button', { name: /^加入候選：/ })).toBeVisible();
    await expect(first.getByRole('region', { name: /詳細資料$/ })).toContainText('課號');
    expect(await smallTargets(page)).toEqual([]);
    await expectNoAxeViolations(page);
    // 加入之後那一列說「已在課表」，按鈕變成移出。
    await first.getByRole('button', { name: /^加入課表：/ }).click();
    await expect(first).toContainText('已在課表');
    await expect(first.getByRole('button', { name: /^移出課表：/ })).toBeVisible();
    // 常用條件在搜尋框下面一排：不用打字，點「通識」就列出通識課；再點一次取消。
    await page.getByRole('searchbox', { name: '搜課' }).fill('');
    const quick = page.getByRole('group', { name: '常用條件' });
    await quick.getByRole('button', { name: '通識' }).click();
    await expect(quick.getByRole('button', { name: '通識' })).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.first()).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    await expectNoAxeViolations(page);
    await quick.getByRole('button', { name: '通識' }).click();
    await expect(rows).toHaveCount(0);
  });

  test('chosen filters fold into removable chips, and the undo toast does not cover the first result', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    if (isMobile) await nav(page).getByRole('button', { name: '搜課' }).click();
    await page.getByRole('button', { name: '多條件搜尋' }).click();
    await page.getByRole('group', { name: '星期' }).getByRole('button', { name: '週一' }).click();
    await page.getByRole('button', { name: '加入課表：統計學' }).click();
    const chips = page.getByRole('group', { name: '已選條件' });
    await expect(chips).toBeVisible();
    await expect(page.getByRole('group', { name: '星期' })).toBeHidden();
    const toast = page.getByRole('status', { name: '最近的修改' }).locator('div').first();
    await expect(toast).toBeVisible();
    const first = (await page.getByRole('list', { name: '搜尋結果' }).locator('article').first().boundingBox())!;
    const toastBox = (await toast.boundingBox())!;
    expect(first.y + first.height <= toastBox.y || first.y >= toastBox.y + toastBox.height).toBe(true);
    // 捲到一半時，手機的週條（黏在頂列下）會蓋住捲到它下面的搜尋框，axe 會把「被蓋住一半」算成目標太小；回到頂端再檢查。
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectNoAxeViolations(page);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);
    await chips.getByRole('button', { name: '展開條件' }).click();
    await expect(page.getByRole('group', { name: '星期' }).getByRole('button', { name: '週一' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('marking results takes one screen, and a lost course is replaced by another section in one click', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    if (isMobile) await nav(page).getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    // 詹範例那班（一34）和統計學衝堂，初選沒選上；吳範例那班（四34）可以替補。
    await page.getByRole('searchbox', { name: '搜課' }).fill('900006001');
    await page.getByRole('button', { name: '加入課表：民法概要' }).click();
    if (isMobile) await nav(page).getByRole('button', { name: '課表' }).click();
    await openTools(page);
    await page.getByRole('button', { name: '標記選課結果' }).click();
    await page.getByRole('group', { name: '選上的課' }).getByText('民法概要').click();
    await page.getByRole('button', { name: '確定：選上 1 門、沒選上 1 門' }).click();
    const lost = page.getByRole('region', { name: '沒選上「民法概要」的替補' });
    await expect(lost.getByRole('button', { name: /^換這班：吳範例 週四 34/ })).toBeVisible();
    await expectNoAxeViolations(page);
    if (isMobile) expect(await smallTargets(page)).toEqual([]);
    await lost.getByRole('button', { name: /^換這班：吳範例/ }).click();
    await expect(lost).toContainText('已補上「民法概要」');
    if (isMobile) {
      await expect(page.getByRole('status', { name: '最近的修改' })).toBeEmpty();
      await page.getByRole('button', { name: '關閉排課工具' }).click();
    }
    await expect(page.getByRole('status', { name: '最近的修改' })).toContainText('已改選「民法概要」吳範例 週四 34 那一班');
  });

  test('a backup shows its differences from the main plan right away', async ({ page, isMobile }) => {
    await page.goto('/');
    await expect(page.getByRole('banner')).toContainText('115-1');
    if (isMobile) await nav(page).getByRole('button', { name: '搜課' }).click();
    await addCourse(page, '統計學');
    if (isMobile) await nav(page).getByRole('button', { name: '課表' }).click();
    await openTools(page);
    await page.getByRole('button', { name: '另存為新備案' }).click();
    if (isMobile) await page.getByRole('button', { name: '關閉排課工具' }).click();
    await addCourse(page, '英文（一）');
    if (isMobile) await nav(page).getByRole('button', { name: '課表' }).click();
    await openTools(page);
    const diff = page.getByRole('region', { name: '方案比較' });
    await expect(diff).toContainText('和「主方案」相比');
    await expect(diff).toContainText('英文（一）');
    await expectNoAxeViolations(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});


test('desktop grouped sections keep their open details and keyboard position after adding', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop grouping only');
  await page.goto('/');
  await page.getByRole('searchbox', { name: '搜課' }).fill('民法概要');
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: /民法概要.*看詳細資料/ }).click();
  const add = page.getByRole('button', { name: '加入課表：民法概要' });
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '移出課表：民法概要' })).toBeFocused();
  await expect(page.getByRole('region', { name: '民法概要 詳細資料' })).toBeVisible();
  await expect(page.getByRole('article')).toContainText('詹範例');
  await page.getByRole('button', { name: '還有 1 個班別' }).click();
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article').nth(1)).toContainText('吳範例');
  await expectNoAxeViolations(page);
});

test('a long undo message stays inside the timetable at tablet and desktop widths', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop columns only');
  for (const width of [800, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await addCourse(page, '統計學');
    await addCourse(page, '會計學');
    const left = (await page.locator('section[aria-labelledby="timetable-title"]').boundingBox())!;
    const toast = page.getByRole('status', { name: '最近的修改' });
    const pill = (await toast.locator(':scope > div').boundingBox())!;
    expect(pill.x).toBeGreaterThanOrEqual(left.x);
    expect(pill.x + pill.width).toBeLessThanOrEqual(left.x + left.width);
  }
});

test('the new layout keeps the original soft-relief look: raised panels and controls, inset fields, solid course blocks', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop material samples; shared controls are exercised by the mobile flows');
  await page.goto('/');
  await expect(page.getByRole('banner')).toContainText('115-1');
  const panel = page.locator('section[aria-labelledby="timetable-title"]');
  expect(await panel.evaluate((element) => getComputedStyle(element).boxShadow)).toContain('252, 252, 252');
  const searchField = page.getByRole('searchbox', { name: '搜課' }).locator('..');
  expect(await searchField.evaluate((element) => getComputedStyle(element).boxShadow)).toContain('inset');
  const settings = page.getByRole('button', { name: /^系級設定/ });
  const raisedShadow = await settings.evaluate((element) => getComputedStyle(element).boxShadow);
  expect(raisedShadow).toContain('252, 252, 252');
  expect(raisedShadow).not.toContain('inset');
  await settings.hover();
  await page.mouse.down();
  await expect.poll(() => settings.evaluate((element) => getComputedStyle(element).boxShadow)).toContain('inset');
  await page.mouse.up();
  await settings.click();
  await page.getByRole('searchbox', { name: '搜課' }).fill('統計學');
  const card = page.getByRole('article');
  expect(await card.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe('4px');
  await addCourse(page, '統計學');
  const course = page.getByRole('grid', { name: '每週課表' }).getByRole('button', { name: /統計學/ });
  const block = await course.evaluate((element) => { const style = getComputedStyle(element); return { shadow: style.boxShadow, left: style.borderLeftWidth }; });
  expect(block.shadow).toContain('inset');
  expect(block.left).not.toBe('3.5px');
  await expectNoAxeViolations(page);
});


test('phone agenda courses keep the original left bar and light shadow', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone agenda only');
  await page.goto('/');
  await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '搜課', exact: true }).click();
  await addCourse(page, '統計學');
  await page.getByRole('navigation', { name: '主要分頁' }).getByRole('button', { name: '課表', exact: true }).click();
  const course = page.getByRole('button', { name: /統計學.*234/ }).first();
  const agenda = await course.evaluate((element) => { const style = getComputedStyle(element); return { shadow: style.boxShadow, left: style.borderLeftWidth }; });
  expect(agenda.shadow).toContain('rgba(0, 0, 0, 0.08)');
  expect(agenda.left).toBe('4px');
  await expectNoAxeViolations(page);
});
