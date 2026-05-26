import { chromium } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { DEFAULT_CONTEXT_OPTIONS } from './mercari.js';

const ROOT = join(homedir(), '.mercari-agent');
export const STORAGE_STATE = join(ROOT, 'storage_state.json');

export function hasSession(): boolean {
  return existsSync(STORAGE_STATE);
}

/**
 * Open a HEADFUL Chromium, navigate to Mercari login, let the user log in
 * (including 2FA if needed), then save the session cookies to STORAGE_STATE.
 *
 * Always headful — even with HEADFUL=0 in env — because the user has to see
 * the page to type credentials.
 */
export async function login(): Promise<string> {
  mkdirSync(ROOT, { recursive: true });

  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({ ...DEFAULT_CONTEXT_OPTIONS });
  const page = await ctx.newPage();

  await page.goto('https://jp.mercari.com/login', {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });

  console.log('');
  console.log('  → A Chromium window just opened. Log into Mercari there.');
  console.log('  → Solve any 2FA. Wait for the home page to load.');
  console.log('  → Then return here and press ENTER to save the session.');
  console.log('');

  process.stdin.resume();
  await new Promise<void>((resolve) => {
    process.stdin.once('data', () => resolve());
  });
  process.stdin.pause();

  await ctx.storageState({ path: STORAGE_STATE });
  await browser.close();

  return STORAGE_STATE;
}
