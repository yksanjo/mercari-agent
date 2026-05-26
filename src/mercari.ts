import { chromium, type Browser, type BrowserContext } from 'playwright';
import type { Item } from './types.js';

/**
 * Mercari JP search via Playwright.
 *
 * Why Playwright: jp.mercari.com is a JS-only SPA shell. The initial HTML
 * payload contains no items — they hydrate client-side via authed XHR.
 * A real browser is required to read the search results.
 *
 * Selector lock-in (verified 2026-05-25):
 *   - `li[data-testid="item-cell"]`     → search result cell
 *   - cell inner anchor `href="/item/m…"` → item id + url
 *   - `figure` aria-label `"<name>の画像 <price>円"` → name + price
 *   - presence of `[class*="sold"]`     → sold_out
 *
 * If Mercari changes these, run `scripts/probe-dom.ts` and update.
 */

const SEARCH_BASE = 'https://jp.mercari.com/search';

export const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export const DEFAULT_CONTEXT_OPTIONS = {
  userAgent: UA,
  viewport: { width: 1280, height: 900 },
  locale: 'ja-JP',
  timezoneId: 'Asia/Tokyo',
} as const;

let browser: Browser | null = null;

export async function getBrowser(headless = true): Promise<Browser> {
  if (browser && browser.isConnected()) return browser;
  browser = await chromium.launch({
    headless: headless && process.env.HEADFUL !== '1',
  });
  return browser;
}

async function newContext(): Promise<BrowserContext> {
  const b = await getBrowser();
  return b.newContext(DEFAULT_CONTEXT_OPTIONS);
}

export async function closeBrowser(): Promise<void> {
  if (browser) {
    try {
      await browser.close();
    } catch {
      // best-effort
    }
    browser = null;
  }
}

export async function search(query: string, limit = 30): Promise<Item[]> {
  const ctx = await newContext();
  const page = await ctx.newPage();
  const url =
    `${SEARCH_BASE}?keyword=${encodeURIComponent(query)}` +
    `&status=on_sale&order=desc&sort=created_time`;

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page
      .waitForSelector('li[data-testid="item-cell"]', { timeout: 15000 })
      .catch(() => {
        /* fall through — extractor will return [] */
      });
    // small settle so lazy thumbnails populate src
    await page.waitForTimeout(800);

    const raw = await page.evaluate((max: number) => {
      const out: Array<{
        id: string;
        name: string;
        price: number;
        thumbnail?: string;
        url: string;
        status: 'on_sale' | 'sold_out';
      }> = [];
      const cells = document.querySelectorAll('li[data-testid="item-cell"]');
      for (let i = 0; i < cells.length && out.length < max; i++) {
        const cell = cells[i] as HTMLElement;
        const anchor = cell.querySelector('a[href*="/item/"]') as
          | HTMLAnchorElement
          | null;
        if (!anchor) continue;
        const href = anchor.getAttribute('href') ?? '';
        const idMatch = href.match(/\/item\/([a-z0-9]+)/i);
        if (!idMatch) continue;
        const id = idMatch[1];
        const itemUrl = href.startsWith('http')
          ? href
          : `https://jp.mercari.com${href}`;

        // Mercari encodes name+price in the thumbnail container aria-label:
        //   "<name>の画像 <price>円 US$X.XX"
        const labelled = cell.querySelector(
          '[role="img"][aria-label*="円"]'
        ) as HTMLElement | null;
        const aria = labelled?.getAttribute('aria-label') ?? '';
        const priceMatch = aria.match(/([\d,]+)円/);
        const price = priceMatch
          ? parseInt(priceMatch[1].replace(/,/g, ''), 10)
          : 0;
        const nameMatch = aria.match(/^(.+?)の画像/);
        const name = nameMatch ? nameMatch[1].trim() : '';

        const img = cell.querySelector('img') as HTMLImageElement | null;
        const thumbnail = img?.src;

        const soldOut =
          !!cell.querySelector('[class*="sold"], [class*="Sold"]') ||
          /sold/i.test(cell.textContent ?? '');

        out.push({
          id,
          name,
          price,
          thumbnail,
          url: itemUrl,
          status: soldOut ? 'sold_out' : 'on_sale',
        });
      }
      return out;
    }, limit);

    const now = Date.now();
    return raw.map((r) => ({ ...r, seen_at: now }));
  } finally {
    await ctx.close();
  }
}
