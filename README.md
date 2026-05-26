# mercari-agent

Scoped-budget shopping agent for Mercari JP.

You hand it a budget. It watches search criteria. It alerts you (or, when wired
up, auto-buys) under hard caps that an LLM cannot bypass.

## Trust model

- **The LLM never holds money.** The budget cap is enforced by deterministic
  code (`src/budget.ts`) against a sqlite-tracked balance. The LLM (if added
  later for style/fit matching) can only return `match: true/false` on items
  it sees — it cannot type an amount or address.
- **Auto-buy has three independent gates.** All must be ON for a real purchase
  to occur. Removing any one breaks the chain. See "Auto-buy" below.
- **Kill switch.** `mercari-agent stop` writes `~/.mercari-agent/STOP`. The
  watch loop checks for it every tick and refuses to authorize any spend
  while it exists. `mercari-agent resume` clears it.

## Auto-buy (v0.3, three-layer safety)

| layer | mechanism | what it controls | how to enable |
| --- | --- | --- | --- |
| 1 | `policy.require_human_approval` | watch loop calls `executePurchase` at all | `mercari-agent init --auto-approve` |
| 2 | `ENABLE_AUTOBUY=1` | buyer walks into Mercari checkout | env var |
| 3 | `CONFIRM_REAL_PURCHASES=1` | buyer clicks the final 購入する button | env var |

With layers 1+2 only, the buyer navigates to the confirmation screen, takes a
full-page screenshot to `~/.mercari-agent/screenshots/`, and stops. You inspect
the screenshots, decide if you trust the flow, then add layer 3.

Before any of this works:

```bash
npx mercari-agent login   # opens Chromium, you log in, session saved
npx mercari-agent session # confirms session is present
```

The session lives at `~/.mercari-agent/storage_state.json` and is git-ignored.
Refresh it whenever Mercari logs you out (every ~30 days typically).

Pre-purchase the buyer also re-verifies the item is still on sale and the
price has not changed from the authorized quote. If either drifted, the buy
is refused — no surprise spends from stale data.

## Caps (all in JPY)

- `total_budget` — hard ceiling. When `spent >= total`, watcher exits.
- `max_per_item` — per-purchase cap.
- `max_per_hour` / `max_per_day` — rolling-window caps.

Every spend has to pass `Budget.authorize()`, which is the only place caps are
checked.

## Quick start

```bash
npm install
npx playwright install chromium
cp .env.example .env  # optional: fill in TG creds (see Demo setup below)

# 1. set policy
npx mercari-agent init --budget 8000 --max-per-item 5000

# 2. register what to watch
npx mercari-agent add-criteria examples/mom-jeans.json

# 3. start watching (notify-only by default — alerts to stdout if no TG creds)
npx mercari-agent watch --interval 120

# state + audit
npx mercari-agent status

# panic button
npx mercari-agent stop
```

## Demo setup (Telegram, optional)

For IRL demos it's nicer to alert to a real TG chat than stdout. One-time:

1. DM `@BotFather` on Telegram → `/newbot` → name it `MercariAgentDemo` →
   save the token it gives you.
2. DM the new bot once (any message — has to be initiated from your side).
3. DM `@userinfobot` → save your numeric `chat_id`.
4. `cp .env.example .env` and fill in `TELEGRAM_BOT_TOKEN` and
   `TELEGRAM_CHAT_ID`.

Without these set, matches print to stdout — also fine for a desktop demo.

## Criteria DSL

JSON file with:

| field              | type       | notes                                                     |
| ------------------ | ---------- | --------------------------------------------------------- |
| `id`               | string     | unique slug                                               |
| `query`            | string     | Mercari keyword                                           |
| `price_min`        | number?    | JPY                                                       |
| `price_max`        | number?    | JPY                                                       |
| `brand_allow`      | string[]?  | case-insensitive match                                    |
| `brand_block`      | string[]?  |                                                           |
| `size_allow`       | string[]?  |                                                           |
| `condition`        | string[]?  | `new`, `like_new`, `good`, `fair`, `poor`                 |
| `exclude_keywords` | string[]?  | case-insensitive, matches anywhere in name                |
| `max_age_days`     | number?    | (not enforced in v0.1)                                    |
| `llm_min_score`    | number?    | 0-10. items must score >= to notify. needs ANTHROPIC_API_KEY |
| `llm_notes`        | string?    | extra guidance to Claude (e.g. "looks vintage, supple leather, not synthetic") |

## LLM scoring (v0.4)

For criteria where keyword filtering isn't expressive enough — "looks vintage,"
"supple leather not cracked," "not a knockoff" — set `llm_min_score`. Each
candidate that passes the keyword filter gets sent to `claude-haiku-4-5` with
its thumbnail and your `llm_notes`. Claude returns 0-10; items below threshold
are silently dropped.

Failure modes are intentional:
- No `ANTHROPIC_API_KEY` set: all candidates pass (notify-all)
- Claude errors / no thumbnail: candidate passes (notify-all)
- Better to over-notify than silently drop matches

Cached per `(item_id, criteria_id)` in `scores` table — Claude is called at
most once per item per criteria, even across watch loop restarts.

See `examples/vintage-coach-bag.json` for a working `llm_notes`.

## Architecture

```
[ search ] → mercari.ts (HTML scrape, no auth)
   ↓
[ filter ] → criteria.ts (pure matcher)
   ↓
[ authorize ] → budget.ts (caps + audit, sqlite)
   ↓
[ notify ]  → notifier.ts (Telegram or stdout)
   ↓
[ buy ]     → buyer.ts (playwright, opt-in, stubbed)
```

`kill.ts` is checked at the top of every authorize call.

## Roadmap

- v0.2: playwright purchase flow with `storage_state.json` (logged-in cookie jar)
- v0.3: LLM-graded match scoring for fuzzy criteria ("vintage feel", "looks comfy")
- v0.4: multi-source — Yahoo Auctions, Vinted, Mercari US
- v0.5: budget topped up via USDC on Solana (bridges to JPY off-chain)

## Scraper (v0.2)

`src/mercari.ts` drives a headless Chromium via Playwright. jp.mercari.com is
a JS-only SPA — items hydrate client-side, so a real browser is required.

**Selector lock-in** (verified 2026-05-25):

| field | source |
| --- | --- |
| item cell | `li[data-testid="item-cell"]` |
| id + url  | inner `a[href="/item/m…"]` |
| name + price | sibling `[role="img"]` aria-label = `"<name>の画像 <price>円"` |
| sold-out | any descendant with `class*="sold"` or `Sold` |

If Mercari changes the DOM, the failure mode is `search()` returning `[]`. To
debug, run:

```bash
npm run probe-dom -- "<query>"     # dumps counts by selector + first cell HTML
npm run probe -- "<query>"         # dumps the parsed Item[]
```

Both reuse the production `search()` flow.

`HEADFUL=1 npm run probe` shows the browser window — useful when iterating
on a captcha or new layout.

## Operating notes

- Poll slow. 60s+ between ticks. Don't get the IP rate-limited.
- DB lives at `~/.mercari-agent/state.db` (WAL mode). Safe to back up live.
- Browser is a singleton — re-used across watch ticks, closed on SIGINT/SIGTERM.
