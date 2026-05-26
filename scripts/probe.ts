import { search } from '../src/mercari.js';

const q = process.argv[2] ?? 'ママジーンズ';
const items = await search(q, 5);
console.log(`fetched ${items.length} items for "${q}"`);
items.slice(0, 5).forEach((i) =>
  console.log(`  ¥${i.price} ${i.status} ${i.condition ?? '?'} :: ${i.name.slice(0, 60)}`)
);
