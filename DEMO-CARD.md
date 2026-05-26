# Demo card

Pull this up on your phone during the conversation.

---

## Open with

> "I made an agent that watches Mercari for you. You tell it what you're hunting
> — a specific brand, size, item, budget — and it pings you the second something
> matches. Can I show you on something you'd actually want?"

If yes → run the 3 elicitation prompts. If hesitant → "no pressure, takes 60 seconds."

---

## 3 elicitation prompts (build their criteria live)

1. **"What's something you've been hunting on Mercari — or anywhere secondhand —
   that you keep checking back for?"**
   *(Looking for: specific item or category. If they say "nothing really" — note that, move on.)*

2. **"What's your ceiling? Like the most you'd pay before it stops being a deal?"**
   *(That's your `price_max`. Optional: floor too — sub-¥X probably means broken.)*

3. **"What's the dealbreaker — the one thing that makes you swipe past?"**
   *(That's your `exclude_keywords`. Things like: 「シミ」「破れ」「ジャンク」「キッズ」
   or specific brands they don't want.)*

Type their answers into a fresh JSON file as you go. Show them the file. It
should be 5-6 lines max. Don't overthink the format — they should feel it's
their criteria, not a software thing.

---

## After the demo runs (it'll find matches in ~30s)

**Watch their reaction at the moment matches appear.** This is the data point.

Then walk through the **5 follow-up questions** (full text in `VALIDATION.md`):

1. What would you *actually* want this to watch for you? *(specificity test)*
2. How often do you check Mercari for that today?
3. What if you missed it and it sold? *(intensity test)*
4. Trust it to buy, or only notify?
5. Free yes? Paid yes at ¥500/month?

Take notes. Don't argue with objections. Don't lead.

---

## Listen for (signals > stated answers)

- 📱 **Pulls out phone unprompted** to show a saved search → strong buy
- 💬 **"I missed a [thing] last week"** → pain memory, strong
- 🙋 **"Can it do X?"** → engagement, write down every X
- 😐 **"Cool"** + topic pivot → soft no, don't push
- 🤔 **"How does it pay?"** → trust gate, this is friction not value

---

## Don't say

- Anything about Solana, $SOAG, crypto, agents, AI — none of it lands
- "It's a side project" — undermines the demo
- "Would you use this?" — they'll lie nicely; ask about past behavior instead
- Any feature they didn't ask about — feature dumping kills the conversation

---

## After all 3 conversations

Tally Q1+Q2+Q5 yes-votes. Decide per `VALIDATION.md` decision matrix.
Update `memory/project_mercari_agent.md` with verdict.
