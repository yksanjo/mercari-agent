import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { Item } from './types.js';
import { getBrowser, DEFAULT_CONTEXT_OPTIONS } from './mercari.js';
import { hasSession, STORAGE_STATE } from './auth.js';

const SHOT_DIR = join(homedir(), '.mercari-agent', 'screenshots');

export interface BuyResult {
  ok: boolean;
  txRef?: string;
  reason?: string;
  screenshot?: string;
}

/**
 * Three-layer safety:
 *   1. policy.require_human_approval=false   → cli will call this at all
 *   2. ENABLE_AUTOBUY=1                      → walk into the checkout flow
 *   3. CONFIRM_REAL_PURCHASES=1              → click the final 購入する button
 *
 * Without (3), this navigates all the way to the confirmation screen, takes
 * a screenshot, and stops — letting you visually verify the agent's
 * decision before authorizing real spend.
 *
 * Always re-verifies item is still on_sale and price unchanged before
 * proceeding. The original quote from search() may be stale.
 */
export async function executePurchase(item: Item): Promise<BuyResult> {
  if (process.env.ENABLE_AUTOBUY !== '1') {
    return { ok: false, reason: 'ENABLE_AUTOBUY not set' };
  }
  if (!hasSession()) {
    return {
      ok: false,
      reason: `no Mercari session — run \`mercari-agent login\` first (looked for ${STORAGE_STATE})`,
    };
  }

  const realPurchase = process.env.CONFIRM_REAL_PURCHASES === '1';
  mkdirSync(SHOT_DIR, { recursive: true });

  const browser = await getBrowser();
  const ctx = await browser.newContext({
    ...DEFAULT_CONTEXT_OPTIONS,
    storageState: STORAGE_STATE,
  });
  const page = await ctx.newPage();

  try {
    await page.goto(item.url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

    // verify the buy button is present (item still on_sale + not own listing)
    const buyBtn = page.locator('button:has-text("購入手続きへ")').first();
    const buyBtnVisible = await buyBtn.isVisible().catch(() => false);
    if (!buyBtnVisible) {
      const shot = join(SHOT_DIR, `${item.id}-unavailable-${Date.now()}.png`);
      await page.screenshot({ path: shot, fullPage: true });
      return { ok: false, reason: 'item not available for purchase', screenshot: shot };
    }

    // verify price unchanged vs the quote we authorized against
    const observed = await observePrice(page);
    if (observed !== null && observed !== item.price) {
      return {
        ok: false,
        reason: `price changed since match: quote ¥${item.price} → live ¥${observed}`,
      };
    }

    await buyBtn.click();
    await page.waitForLoadState('domcontentloaded', { timeout: 20000 });
    await page.waitForTimeout(800);

    // we're now on the confirm page — screenshot it for the audit log
    const confirmShot = join(SHOT_DIR, `${item.id}-confirm-${Date.now()}.png`);
    await page.screenshot({ path: confirmShot, fullPage: true });

    if (!realPurchase) {
      return {
        ok: false,
        reason: 'dry-run: stopped before final 購入する click (set CONFIRM_REAL_PURCHASES=1 to commit)',
        screenshot: confirmShot,
      };
    }

    // final commit — only with explicit env flag
    const confirmBtn = page.locator('button:has-text("購入する")').first();
    const confirmVisible = await confirmBtn.isVisible().catch(() => false);
    if (!confirmVisible) {
      return {
        ok: false,
        reason: 'final 購入する button not found — Mercari may have added a step',
        screenshot: confirmShot,
      };
    }
    await confirmBtn.click();
    await page.waitForLoadState('networkidle', { timeout: 30000 });

    const successShot = join(SHOT_DIR, `${item.id}-success-${Date.now()}.png`);
    await page.screenshot({ path: successShot, fullPage: true });
    return { ok: true, txRef: page.url(), screenshot: successShot };
  } catch (e) {
    const shot = join(SHOT_DIR, `${item.id}-error-${Date.now()}.png`);
    await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    return {
      ok: false,
      reason: e instanceof Error ? e.message : String(e),
      screenshot: shot,
    };
  } finally {
    await ctx.close();
  }
}

async function observePrice(page: import('playwright').Page): Promise<number | null> {
  // Mercari item page renders price in multiple places; the most stable is
  // the meta or the visible price tag. We scrape any string with "円".
  const text = await page.evaluate(() => {
    const candidates = [
      document.querySelector('[data-testid="price"]')?.textContent,
      document.querySelector('meta[property="product:price:amount"]')?.getAttribute('content'),
      document.querySelector('mer-price')?.getAttribute('value'),
      document.querySelector('[class*="price"]')?.textContent,
    ].filter(Boolean) as string[];
    return candidates[0] ?? '';
  });
  const m = text.match(/([\d,]+)/);
  if (!m) return null;
  const n = parseInt(m[1].replace(/,/g, ''), 10);
  return Number.isNaN(n) ? null : n;
}
