#!/usr/bin/env -S npx tsx
import 'dotenv/config';
import { Command } from 'commander';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { Budget, type Policy } from './budget.js';
import { loadCriteria, matches } from './criteria.js';
import { search, closeBrowser } from './mercari.js';
import { Notifier } from './notifier.js';
import { executePurchase } from './buyer.js';
import { killSwitchActive, killFilePath } from './kill.js';
import { login, hasSession, STORAGE_STATE } from './auth.js';
import { scoreItem } from './scorer.js';

const ROOT = join(homedir(), '.mercari-agent');
const DB = join(ROOT, 'state.db');

function budget(): Budget {
  return new Budget(DB);
}

function notifier(): Notifier {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return new Notifier();
  return new Notifier({ token, chatId });
}

const program = new Command();
program.name('mercari-agent').description('scoped-budget mercari shopper').version('0.1.0');

program
  .command('init')
  .description('set the budget + caps')
  .requiredOption('--budget <jpy>', 'total budget in JPY (hard cap)', (v) => parseInt(v, 10))
  .option('--max-per-item <jpy>', 'max per single purchase', (v) => parseInt(v, 10))
  .option('--max-per-hour <jpy>', 'max spend per rolling hour', (v) => parseInt(v, 10))
  .option('--max-per-day <jpy>', 'max spend per rolling day', (v) => parseInt(v, 10))
  .option('--auto-approve', 'allow auto-buy without TG approval (still capped)', false)
  .action((opts) => {
    const total = opts.budget;
    const policy: Policy = {
      total_budget: total,
      max_per_item: opts.maxPerItem ?? Math.min(total, 10_000),
      max_per_hour: opts.maxPerHour ?? Math.min(total, 20_000),
      max_per_day: opts.maxPerDay ?? total,
      currency: 'JPY',
      require_human_approval: !opts.autoApprove,
    };
    const b = budget();
    b.setPolicy(policy);
    console.log('policy set:', policy);
    console.log('db:', DB);
  });

program
  .command('add-criteria <path>')
  .description('register a JSON criteria file (see examples/)')
  .action((path: string) => {
    const c = loadCriteria(path);
    const b = budget();
    b.upsertCriteria(c);
    console.log(`criteria "${c.id}" registered:`, c);
  });

program
  .command('list-criteria')
  .description('show registered criteria')
  .action(() => {
    const b = budget();
    for (const c of b.listCriteria()) console.log(JSON.stringify(c, null, 2));
  });

program
  .command('status')
  .description('show budget + recent spends')
  .action(() => {
    const b = budget();
    const policy = b.getPolicy();
    if (!policy) {
      console.log('no policy set. run `init` first.');
      return;
    }
    console.log('policy:', policy);
    console.log('total spent:', b.totalSpent());
    console.log('remaining:', b.remainingBudget());
    console.log('kill switch:', killSwitchActive() ? 'ACTIVE' : 'off');
    console.log('recent spends:');
    for (const s of b.recentSpends(10)) console.log(' ', s);
  });

program
  .command('stop')
  .description('engage kill switch (halts watch loop)')
  .action(() => {
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(killFilePath(), `${new Date().toISOString()}\n`);
    console.log('kill switch engaged at', killFilePath());
  });

program
  .command('resume')
  .description('remove kill switch file')
  .action(() => {
    if (existsSync(killFilePath())) {
      unlinkSync(killFilePath());
      console.log('kill switch cleared');
    } else {
      console.log('kill switch was not engaged');
    }
  });

program
  .command('login')
  .description('open Chromium, log into Mercari, save session for auto-buy')
  .action(async () => {
    const path = await login();
    console.log(`session saved to ${path}`);
  });

program
  .command('session')
  .description('show session status')
  .action(() => {
    if (hasSession()) console.log(`session present: ${STORAGE_STATE}`);
    else console.log(`no session — run \`mercari-agent login\``);
  });

program
  .command('demo-reset')
  .description('wipe seen_items + scores + spends + STOP. keeps policy + criteria.')
  .action(() => {
    const b = budget();
    const r = b.demoReset();
    if (existsSync(killFilePath())) unlinkSync(killFilePath());
    console.log(
      `reset: ${r.seen} seen, ${r.scores} scores, ${r.spends} spends cleared. STOP cleared.`
    );
    console.log('next `watch` will re-notify every match. ready for demo.');
  });

program
  .command('watch')
  .description('poll Mercari for matches against all active criteria')
  .option('--interval <sec>', 'poll interval seconds', (v) => parseInt(v, 10), 60)
  .option('--once', 'single pass and exit', false)
  .action(async (opts) => {
    const b = budget();
    const n = notifier();
    const policy = b.getPolicy();
    if (!policy) {
      console.error('no policy set. run `init` first.');
      process.exit(1);
    }
    const list = b.listCriteria();
    if (list.length === 0) {
      console.error('no criteria registered. run `add-criteria <path>` first.');
      process.exit(1);
    }
    console.log(`watching ${list.length} criteria; interval ${opts.interval}s`);
    console.log(`remaining budget: ¥${b.remainingBudget().toLocaleString()}`);

    const tick = async () => {
      if (killSwitchActive()) {
        console.log('kill switch active — skipping tick');
        return;
      }
      if (b.remainingBudget() <= 0) {
        console.log('budget exhausted — stopping');
        process.exit(0);
      }
      for (const c of b.listCriteria()) {
        try {
          const items = await search(c.query, 30);
          for (const item of items) {
            b.recordSeen(item, c.id);

            const decision = matches(item, c);
            if (!decision.match) continue;
            if (!b.shouldNotify(item.id, item.price)) continue;

            const score = await scoreItem(item, c, b);
            if (
              c.llm_min_score != null &&
              score.score < c.llm_min_score &&
              score.source !== 'error' &&
              score.source !== 'skip'
            ) {
              console.log(
                `[${c.id}] LLM rejected ¥${item.price}: score=${score.score} (${score.reason})`
              );
              continue;
            }

            const auth = b.authorize(item.price);
            if (!auth.ok) {
              console.log(`[${c.id}] match but denied: ${auth.reason}`);
              continue;
            }

            console.log(
              `[${c.id}] MATCH ¥${item.price} score=${score.score}: ${item.name}`
            );
            await n.match(item, c, b.remainingBudget(), score);
            b.recordNotified(item.id, item.price);

            if (policy.require_human_approval) continue; // notify-only

            const spend = b.proposeSpend(item.id, c.id, item.price);
            const result = await executePurchase(item);
            if (result.ok) {
              b.updateSpend(spend.id, 'executed', result.txRef);
              await n.executed(item, item.price, b.remainingBudget());
            } else {
              b.updateSpend(spend.id, 'failed', result.reason);
              await n.error('auto-buy failed', result.reason ?? 'unknown');
            }
          }
        } catch (e) {
          console.error(`[${c.id}] tick error:`, e);
          await n.error(`watch ${c.id}`, e);
        }
      }
    };

    await tick();
    if (opts.once) {
      await closeBrowser();
      return;
    }
    const handle = setInterval(tick, opts.interval * 1000);
    const shutdown = async () => {
      clearInterval(handle);
      await closeBrowser();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

program.parseAsync().catch(async (e) => {
  console.error(e);
  await closeBrowser();
  process.exit(1);
});
