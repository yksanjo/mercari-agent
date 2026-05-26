import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertNotKilled } from './kill.js';
import type { Item, Criteria, Spend } from './types.js';

export interface Caps {
  total_budget: number;
  max_per_item: number;
  max_per_hour: number;
  max_per_day: number;
}

export interface Policy extends Caps {
  currency: 'JPY';
  require_human_approval: boolean;
}

export class Budget {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.init();
    this.migrate();
  }

  /**
   * Idempotent forward migration for state.db. Add new columns here;
   * never drop or rename.
   */
  private migrate() {
    const cols = this.db
      .prepare("PRAGMA table_info('seen_items')")
      .all() as unknown as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('last_notified_at')) {
      this.db.exec('ALTER TABLE seen_items ADD COLUMN last_notified_at INTEGER');
    }
    if (!names.has('last_notified_price')) {
      this.db.exec('ALTER TABLE seen_items ADD COLUMN last_notified_price INTEGER');
    }
  }

  private init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS policy (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        total_budget INTEGER NOT NULL,
        max_per_item INTEGER NOT NULL,
        max_per_hour INTEGER NOT NULL,
        max_per_day INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'JPY',
        require_human_approval INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS criteria (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS seen_items (
        id TEXT PRIMARY KEY,
        criteria_id TEXT NOT NULL,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        last_price INTEGER NOT NULL,
        last_status TEXT NOT NULL,
        raw TEXT NOT NULL,
        last_notified_at INTEGER,
        last_notified_price INTEGER
      );

      CREATE TABLE IF NOT EXISTS spends (
        id TEXT PRIMARY KEY,
        item_id TEXT NOT NULL,
        criteria_id TEXT NOT NULL,
        amount INTEGER NOT NULL,
        status TEXT NOT NULL,
        reason TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_spends_created ON spends(created_at);
      CREATE INDEX IF NOT EXISTS idx_spends_status ON spends(status);

      CREATE TABLE IF NOT EXISTS scores (
        item_id TEXT NOT NULL,
        criteria_id TEXT NOT NULL,
        score REAL NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (item_id, criteria_id)
      );
    `);
  }

  setPolicy(p: Policy): void {
    const stmt = this.db.prepare(`
      INSERT INTO policy (id, total_budget, max_per_item, max_per_hour, max_per_day, currency, require_human_approval, created_at)
      VALUES (1, @total_budget, @max_per_item, @max_per_hour, @max_per_day, @currency, @require_human_approval, @created_at)
      ON CONFLICT(id) DO UPDATE SET
        total_budget = excluded.total_budget,
        max_per_item = excluded.max_per_item,
        max_per_hour = excluded.max_per_hour,
        max_per_day = excluded.max_per_day,
        currency = excluded.currency,
        require_human_approval = excluded.require_human_approval
    `);
    stmt.run({
      ...p,
      require_human_approval: p.require_human_approval ? 1 : 0,
      created_at: Date.now(),
    });
  }

  getPolicy(): Policy | null {
    const row = this.db.prepare('SELECT * FROM policy WHERE id = 1').get() as
      | (Omit<Policy, 'require_human_approval'> & { require_human_approval: number })
      | undefined;
    if (!row) return null;
    return { ...row, require_human_approval: !!row.require_human_approval };
  }

  upsertCriteria(c: Criteria): void {
    this.db
      .prepare(
        `INSERT INTO criteria (id, json, active, created_at) VALUES (?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, active = 1`
      )
      .run(c.id, JSON.stringify(c), Date.now());
  }

  listCriteria(): Criteria[] {
    const rows = this.db
      .prepare('SELECT json FROM criteria WHERE active = 1')
      .all() as unknown as { json: string }[];
    return rows.map((r) => JSON.parse(r.json) as Criteria);
  }

  hasSeenItem(itemId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM seen_items WHERE id = ?')
      .get(itemId);
    return !!row;
  }

  /**
   * v0.3: re-notify on price drops below the last-notified price.
   *   - never notified → notify
   *   - notified before at higher price + currently matches → notify (price dropped)
   *   - notified before at same-or-lower price → skip
   */
  shouldNotify(itemId: string, currentPrice: number): boolean {
    const row = this.db
      .prepare(
        'SELECT last_notified_at, last_notified_price FROM seen_items WHERE id = ?'
      )
      .get(itemId) as unknown as
      | { last_notified_at: number | null; last_notified_price: number | null }
      | undefined;
    if (!row || row.last_notified_at == null) return true;
    if (
      row.last_notified_price != null &&
      currentPrice < row.last_notified_price
    ) {
      return true;
    }
    return false;
  }

  recordNotified(itemId: string, price: number): void {
    this.db
      .prepare(
        'UPDATE seen_items SET last_notified_at = ?, last_notified_price = ? WHERE id = ?'
      )
      .run(Date.now(), price, itemId);
  }

  getScore(itemId: string, criteriaId: string): { score: number; reason: string } | null {
    const row = this.db
      .prepare(
        'SELECT score, reason FROM scores WHERE item_id = ? AND criteria_id = ?'
      )
      .get(itemId, criteriaId) as unknown as
      | { score: number; reason: string }
      | undefined;
    return row ?? null;
  }

  recordScore(
    itemId: string,
    criteriaId: string,
    score: { score: number; reason: string }
  ): void {
    this.db
      .prepare(
        `INSERT INTO scores (item_id, criteria_id, score, reason, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(item_id, criteria_id) DO UPDATE SET
           score = excluded.score,
           reason = excluded.reason,
           created_at = excluded.created_at`
      )
      .run(itemId, criteriaId, score.score, score.reason, Date.now());
  }

  recordSeen(item: Item, criteriaId: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO seen_items (id, criteria_id, first_seen, last_seen, last_price, last_status, raw)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           last_seen = excluded.last_seen,
           last_price = excluded.last_price,
           last_status = excluded.last_status,
           raw = excluded.raw`
      )
      .run(
        item.id,
        criteriaId,
        now,
        now,
        item.price,
        item.status,
        JSON.stringify(item)
      );
  }

  /**
   * Pre-spend authorization check. Pure function over DB state.
   * Never trust the LLM to enforce caps — this is the only place caps are checked.
   */
  authorize(amount: number): { ok: true } | { ok: false; reason: string } {
    assertNotKilled();
    const policy = this.getPolicy();
    if (!policy) return { ok: false, reason: 'no policy set' };

    if (amount <= 0) return { ok: false, reason: 'non-positive amount' };
    if (amount > policy.max_per_item) {
      return { ok: false, reason: `amount ${amount} > max_per_item ${policy.max_per_item}` };
    }

    const remaining = this.remainingBudget();
    if (amount > remaining) {
      return { ok: false, reason: `amount ${amount} > remaining ${remaining}` };
    }

    const hourSpent = this.spentSince(Date.now() - 60 * 60 * 1000);
    if (hourSpent + amount > policy.max_per_hour) {
      return { ok: false, reason: `would exceed max_per_hour (${hourSpent} + ${amount} > ${policy.max_per_hour})` };
    }

    const daySpent = this.spentSince(Date.now() - 24 * 60 * 60 * 1000);
    if (daySpent + amount > policy.max_per_day) {
      return { ok: false, reason: `would exceed max_per_day (${daySpent} + ${amount} > ${policy.max_per_day})` };
    }

    return { ok: true };
  }

  proposeSpend(itemId: string, criteriaId: string, amount: number): Spend {
    const id = randomUUID();
    const spend: Spend = {
      id,
      item_id: itemId,
      criteria_id: criteriaId,
      amount,
      status: 'proposed',
      created_at: Date.now(),
    };
    this.db
      .prepare(
        `INSERT INTO spends (id, item_id, criteria_id, amount, status, reason, created_at)
         VALUES (@id, @item_id, @criteria_id, @amount, @status, @reason, @created_at)`
      )
      .run({ ...spend, reason: null });
    return spend;
  }

  updateSpend(id: string, status: Spend['status'], reason?: string): void {
    this.db
      .prepare('UPDATE spends SET status = ?, reason = ? WHERE id = ?')
      .run(status, reason ?? null, id);
  }

  spentSince(since: number): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) AS total
           FROM spends
          WHERE status IN ('executed') AND created_at >= ?`
      )
      .get(since) as unknown as { total: number };
    return row.total;
  }

  totalSpent(): number {
    return this.spentSince(0);
  }

  remainingBudget(): number {
    const policy = this.getPolicy();
    if (!policy) return 0;
    return Math.max(0, policy.total_budget - this.totalSpent());
  }

  recentSpends(limit = 20): Spend[] {
    return this.db
      .prepare(
        'SELECT * FROM spends ORDER BY created_at DESC LIMIT ?'
      )
      .all(limit) as unknown as Spend[];
  }

  /**
   * Wipe transient state so the next watch tick re-notifies every match.
   * Keeps policy + criteria. Use between IRL demo conversations.
   */
  demoReset(): { seen: number; scores: number; spends: number } {
    const seen = this.db.prepare('DELETE FROM seen_items').run().changes;
    const scores = this.db.prepare('DELETE FROM scores').run().changes;
    const spends = this.db.prepare('DELETE FROM spends').run().changes;
    return { seen: Number(seen), scores: Number(scores), spends: Number(spends) };
  }
}
