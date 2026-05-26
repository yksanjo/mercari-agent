# Validation gate (originally drafted before v0.3)

> **Note (2026-05-25):** v0.3 — auto-buy with three-layer safety gates,
> `mercari-agent login`, price-drop re-notify — was shipped *ahead* of the
> interviews below, per explicit user override of the
> "Conversion is the bottleneck" rule.
>
> The interviews still matter. Code does not validate demand; people do. The
> only thing that changed is that the demo you show during the conversation
> is now feature-complete enough to *actually buy something* in front of them
> (with `CONFIRM_REAL_PURCHASES=1`) instead of just notifying. That's a more
> persuasive demo — and a higher-stakes interview question.

# Validation gate — before v0.4

Goal: 3 in-person conversations with Tokyo-based women this week. Determine
whether anyone will say "yes, watch X for me" before another line of code is
written. Cost: ~30 min × 3 = 90 min of your time. Output: a build/kill decision
on v0.3 (auto-buy via Playwright).

This file exists because the conversion-bottleneck rule (your memory, set
2026-05-25) directly applies: this build has zero warm distribution. The cost
of validating with three real people is hours; the cost of guessing wrong and
shipping v0.3 anyway is a week.

---

## Pitch (one paragraph)

> I made an agent that watches Mercari for you. You tell it what you're hunting —
> a specific size, brand, item — and a budget. It checks every minute and pings
> you the second something matches. Right now it alerts you and you click to
> buy; later it can buy for you under a cap you set. I'm trying to figure out
> if this is useful enough to keep building. Can I show you how it works on
> something you'd actually buy?

If they say yes, ask what they'd want watched. Build a criteria JSON live in
front of them (use the existing examples/ as templates). Run
`npx mercari-agent watch --once`. Show real matches on the screen.

---

## 60-second demo runbook

**Before the conversation (2 min, once per person):**

```bash
# fresh state so the demo finds new matches, not old ones
cd ~/mercari-agent && npx mercari-agent demo-reset

# confirm policy is set + TG works (or stdout is fine)
npx mercari-agent status
```

**During the conversation:**

1. Pull up `DEMO-CARD.md` on your phone.
2. Run the 3 elicitation prompts. Type their answers into `/tmp/her.json` as
   you talk — keep it visible on your screen so they see what's happening:
   ```json
   {
     "id": "her-demo",
     "query": "<what they said in Q1>",
     "price_max": <Q2 ceiling>,
     "exclude_keywords": ["<Q3 dealbreaker>"]
   }
   ```
3. Register and run:
   ```bash
   npx mercari-agent add-criteria /tmp/her.json
   npx mercari-agent watch --once
   ```
4. **Stop talking when matches appear.** Let them read the list. Watch their
   face. The reaction at this moment is the data.
5. After ~10s of silence: *"This would keep running in the background and
   ping you the moment something new matches."*
6. Now run the 5 follow-up questions from `DEMO-CARD.md`.

**Between conversations:**

```bash
npx mercari-agent demo-reset  # wipe state, ready for next person
```

---

## The 5 questions (don't skip any)

Run these after the demo. Take notes. Don't lead. If they go quiet, wait.

1. **What would you actually want this to watch for you?**
   - You want a concrete item, brand, or category. Not "fashion stuff."
   - If they can't name something specific in 30 seconds → the wedge isn't here for them.

2. **How often do you check Mercari today for that thing?**
   - If "I don't really check" or "I just buy retail" → no existing pain.
   - If "daily" or "I have saved searches" → existing pain, opportunity.

3. **What would you do if you missed it and it sold to someone else?**
   - "Whatever, I'll find another" → low intensity, won't pay.
   - "I'd be annoyed" or "this happened to me with X" → intensity exists.

4. **Would you trust the agent to actually buy it for you, or only notify?**
   - "Only notify" → auto-buy is unnecessary; v0.3 isn't the wedge, polish is.
   - "Buy it if it's under ¥X" → auto-buy is the unlock.

5. **If this was free, would you use it? If it was ¥500/month, would you pay?**
   - Both "no" → not your customer.
   - Free yes, paid no → either price wrong or value wrong.
   - Paid yes → strong signal.

---

## What to listen for (signals > stated answers)

- **They pull out their phone unprompted to show you a saved search.** Strong
  buy. Existing behavior to displace.
- **They describe a specific miss** ("I lost a [item] last week to someone
  faster"). Pain memory. Strong.
- **They ask "can it do X" where X is a feature you don't have.** Engagement.
  Track every X — those are the v0.3 priorities, not auto-buy.
- **They politely say "cool" and pivot the topic.** Soft no. Don't push.
- **They ask "but how does it pay?"** Trust gate. Auto-buy adds friction here,
  not value, unless they specifically asked for it in Q4.

---

## Decision matrix

| 0/3 yes on Q1+Q2+Q5 | KILL — wrong wedge entirely. mercari-agent stays at v0.2 as a personal tool. Memory: log what they said they actually want. |
| 1/3 yes              | WEAK — one data point, could be politeness. Run 2 more conversations before committing. |
| 2/3 yes              | BUILD — v0.3 = polish notify-only flow (better search filters, criteria templates), NOT auto-buy. |
| 3/3 yes + Q4 auto-buy signal | BUILD AUTO-BUY — v0.3 = Playwright purchase with `storage_state.json`. |

---

## What NOT to do during the interview

- Don't pitch a feature they didn't ask about. ("It could also do X!")
- Don't argue with their objection. Write it down.
- Don't ask "would you use this?" — they'll lie nicely. Ask about past behavior.
- Don't demo all three example criteria. Demo *theirs*, the one they named.

---

## After the 3 conversations

Update the memory file `memory/project_mercari_agent.md` with:
- What each person said they'd watch for (the wedge candidates)
- Did anyone hit Q5 paid-yes? Who? Why?
- Pivot, kill, or build verdict.

Then decide. If build: come back here and we ship v0.3 from the validated brief,
not the guessed one.
