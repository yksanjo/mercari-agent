import { readFileSync } from 'node:fs';
import type { Criteria, Item, Decision } from './types.js';

export function loadCriteria(path: string): Criteria {
  const raw = JSON.parse(readFileSync(path, 'utf-8'));
  if (!raw.id || typeof raw.id !== 'string') {
    throw new Error('criteria: missing "id"');
  }
  if (!raw.query || typeof raw.query !== 'string') {
    throw new Error('criteria: missing "query"');
  }
  return raw as Criteria;
}

export function matches(item: Item, c: Criteria): Decision {
  const reasons: string[] = [];

  if (c.price_min !== undefined && item.price < c.price_min) {
    return { match: false, reasons: [`price ${item.price} < min ${c.price_min}`] };
  }
  if (c.price_max !== undefined && item.price > c.price_max) {
    return { match: false, reasons: [`price ${item.price} > max ${c.price_max}`] };
  }

  const lowerName = item.name.toLowerCase();

  if (c.exclude_keywords?.length) {
    const hit = c.exclude_keywords.find((k) => lowerName.includes(k.toLowerCase()));
    if (hit) return { match: false, reasons: [`contains excluded keyword "${hit}"`] };
  }

  if (c.brand_block?.length && item.brand) {
    const blocked = c.brand_block.find(
      (b) => item.brand!.toLowerCase() === b.toLowerCase()
    );
    if (blocked) return { match: false, reasons: [`brand "${blocked}" blocked`] };
  }

  if (c.brand_allow?.length) {
    const ok = item.brand
      ? c.brand_allow.some((b) => item.brand!.toLowerCase() === b.toLowerCase())
      : false;
    if (!ok) {
      return {
        match: false,
        reasons: [`brand "${item.brand ?? '?'}" not in allow list`],
      };
    }
    reasons.push(`brand "${item.brand}" ok`);
  }

  if (c.size_allow?.length) {
    const ok = item.size
      ? c.size_allow.some((s) => item.size!.toLowerCase() === s.toLowerCase())
      : false;
    if (!ok) {
      return {
        match: false,
        reasons: [`size "${item.size ?? '?'}" not in allow list`],
      };
    }
    reasons.push(`size "${item.size}" ok`);
  }

  if (item.status !== 'on_sale') {
    return { match: false, reasons: [`status "${item.status}" not on_sale`] };
  }

  reasons.push(`price ${item.price} within band`);
  return { match: true, reasons };
}
