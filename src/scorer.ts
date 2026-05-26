import Anthropic from '@anthropic-ai/sdk';
import type { Item, Criteria } from './types.js';
import type { Budget } from './budget.js';

const MODEL = 'claude-haiku-4-5-20251001';

export interface Score {
  score: number; // 0-10
  reason: string;
  source: 'cache' | 'llm' | 'skip' | 'error';
}

let client: Anthropic | null = null;
function getClient(): Anthropic | null {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client = new Anthropic();
  return client;
}

/**
 * Score an item against criteria using Claude vision.
 *
 * Hot path: keyword filter passes → scoreItem → only notify if score >= threshold.
 * Cached per (item, criteria) tuple — Claude is called at most once per pair.
 *
 * Fails open: if no API key, no thumbnail, or Claude errors, returns score=10
 * with `source: 'skip'` or `'error'` so the watch loop still notifies. We'd
 * rather over-notify than silently drop matches.
 */
export async function scoreItem(
  item: Item,
  criteria: Criteria,
  budget: Budget
): Promise<Score> {
  if (criteria.llm_min_score == null) {
    return { score: 10, reason: 'no LLM scoring configured', source: 'skip' };
  }

  const cached = budget.getScore(item.id, criteria.id);
  if (cached) return { ...cached, source: 'cache' };

  if (!item.thumbnail) {
    return { score: 10, reason: 'no thumbnail to evaluate', source: 'skip' };
  }

  const c = getClient();
  if (!c) {
    return {
      score: 10,
      reason: 'ANTHROPIC_API_KEY not set — passing through',
      source: 'error',
    };
  }

  try {
    const imgResp = await fetch(item.thumbnail);
    if (!imgResp.ok) throw new Error(`thumbnail fetch ${imgResp.status}`);
    const buf = Buffer.from(await imgResp.arrayBuffer());
    const contentType = imgResp.headers.get('content-type') ?? 'image/jpeg';
    const mediaType = normalizeMediaType(contentType);

    const prompt = buildPrompt(item, criteria);

    const msg = await c.messages.create({
      model: MODEL,
      max_tokens: 256,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: mediaType,
                data: buf.toString('base64'),
              },
            },
            { type: 'text', text: prompt },
          ],
        },
      ],
    });

    const text = msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n');
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { score: 10, reason: `claude returned no JSON: ${text.slice(0, 120)}`, source: 'error' };
    }
    const parsed = JSON.parse(jsonMatch[0]) as { score?: number; reason?: string };
    const score = typeof parsed.score === 'number' ? parsed.score : 5;
    const reason = typeof parsed.reason === 'string' ? parsed.reason : '';
    const result: Omit<Score, 'source'> = { score, reason };
    budget.recordScore(item.id, criteria.id, result);
    return { ...result, source: 'llm' };
  } catch (e) {
    return {
      score: 10,
      reason: `LLM error: ${e instanceof Error ? e.message : String(e)}`,
      source: 'error',
    };
  }
}

function buildPrompt(item: Item, c: Criteria): string {
  const notes = c.llm_notes ?? c.notes ?? '(no extra notes)';
  return `You are evaluating a Mercari item for a specific buyer.

Buyer is searching: "${c.query}"
Buyer's notes: ${notes}
Item title: ${item.name}
Item price: ¥${item.price.toLocaleString()}

Rate 0-10 how well this item matches the buyer's intent based on the image and title.
Be strict — most items should be 4-7. Reserve 8-10 for exceptional matches that
look exactly like what the buyer described. Use 0-3 for items that don't match
the category at all.

Consider: visible condition, style fit, authenticity signals (for branded items),
and whether the photo gives enough information to judge.

Reply with ONLY valid JSON. No prose, no markdown:
{"score": N, "reason": "one short sentence — what made it that score"}`;
}

function normalizeMediaType(
  contentType: string
): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' {
  const ct = contentType.toLowerCase();
  if (ct.includes('png')) return 'image/png';
  if (ct.includes('gif')) return 'image/gif';
  if (ct.includes('webp')) return 'image/webp';
  return 'image/jpeg';
}
