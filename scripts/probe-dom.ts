import { chromium } from 'playwright';

const q = process.argv[2] ?? 'ママジーンズ';
const url = `https://jp.mercari.com/search?keyword=${encodeURIComponent(q)}&status=on_sale`;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  viewport: { width: 1280, height: 900 },
  locale: 'ja-JP',
});
const page = await ctx.newPage();
console.log('loading', url);
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

// Give the SPA a chance to hydrate + fetch results
await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(2000);

const stats = await page.evaluate(() => {
  const counts: Record<string, number> = {};
  const sels = [
    '[data-testid="item-cell"]',
    'a[href*="/item/m"]',
    'li[data-testid]',
    '[data-location="search_result"]',
    'mer-item-thumbnail',
    '[class*="ItemGrid"]',
    '[class*="merListItem"]',
    '[class*="ItemList"] a',
  ];
  for (const s of sels) {
    counts[s] = document.querySelectorAll(s).length;
  }
  const firstItemLink = document.querySelector(
    'a[href*="/item/m"]'
  ) as HTMLAnchorElement | null;
  return {
    counts,
    title: document.title,
    h1: document.querySelector('h1')?.textContent ?? null,
    firstItemHref: firstItemLink?.href ?? null,
    firstItemOuter: firstItemLink?.closest('li, article, div[data-testid]')?.outerHTML?.slice(0, 800) ?? null,
  };
});

console.log(JSON.stringify(stats, null, 2));

await browser.close();
