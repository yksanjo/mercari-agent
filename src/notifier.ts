import TelegramBot from 'node-telegram-bot-api';
import type { Item, Criteria } from './types.js';
import type { Score } from './scorer.js';

export interface NotifierConfig {
  token: string;
  chatId: string;
}

export class Notifier {
  private bot: TelegramBot;
  private chatId: string;
  private enabled: boolean;

  constructor(cfg?: NotifierConfig) {
    if (!cfg) {
      this.enabled = false;
      // dummy bot — never used
      this.bot = new TelegramBot('0:dummy', { polling: false });
      this.chatId = '';
      return;
    }
    this.enabled = true;
    this.bot = new TelegramBot(cfg.token, { polling: false });
    this.chatId = cfg.chatId;
  }

  async match(
    item: Item,
    c: Criteria,
    remainingBudget: number,
    score?: Score
  ): Promise<void> {
    const lines = [
      `🛒 *Match* for \`${c.id}\``,
      `*${escape(item.name)}*`,
      `¥${item.price.toLocaleString()} · ${item.condition ?? '?'} · ${escape(item.brand ?? '?')}`,
    ];
    if (score && score.source !== 'skip') {
      const tag = score.source === 'llm' ? '🤖' : score.source === 'cache' ? '💾' : '⚠️';
      lines.push(`${tag} score *${score.score}/10* — ${escape(score.reason)}`);
    }
    lines.push(`remaining: ¥${remainingBudget.toLocaleString()}`);
    lines.push(item.url);
    await this.send(lines.join('\n'));
  }

  async denied(reason: string, item: Item): Promise<void> {
    await this.send(
      `🚫 *Denied* ${escape(item.name)} — ${escape(reason)}\n${item.url}`
    );
  }

  async executed(item: Item, amount: number, remainingBudget: number): Promise<void> {
    await this.send(
      [
        `✅ *Bought* ${escape(item.name)}`,
        `¥${amount.toLocaleString()} · remaining ¥${remainingBudget.toLocaleString()}`,
        item.url,
      ].join('\n')
    );
  }

  async error(label: string, err: unknown): Promise<void> {
    const msg = err instanceof Error ? err.message : String(err);
    await this.send(`⚠️ ${escape(label)}: ${escape(msg)}`);
  }

  private async send(text: string): Promise<void> {
    if (!this.enabled) {
      console.log('[notifier]', text);
      return;
    }
    try {
      await this.bot.sendMessage(this.chatId, text, {
        parse_mode: 'Markdown',
        disable_web_page_preview: false,
      });
    } catch (e) {
      console.error('[notifier] send failed:', e);
    }
  }
}

function escape(s: string): string {
  return s.replace(/([_*`\[\]])/g, '\\$1');
}
