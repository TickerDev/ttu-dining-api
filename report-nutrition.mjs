import { readFile } from 'node:fs/promises';
import { matchNutritionItem } from './nutrition.mjs';
import { matchR2Nutrition } from './lib/r2-nutrition.mjs';

const [diningPath, nutritionPath, privatePath, overridePath] = process.argv.slice(2);
if (!diningPath || !nutritionPath) {
  console.error('Usage: node report-nutrition.mjs dining.json nutrition.json [authorized-private-export.json [private-overrides.json]]');
  process.exit(1);
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

const dining = await json(diningPath);
const { documents } = await json(nutritionPath);
const publicMatches = dining.locations.map(location => {
  const scoped = documents.filter(document => location.nutritionSources?.some(source => source.url === document.url));
  const rows = [];
  for (const menu of location.menus ?? []) {
    for (const item of menu.items) {
      const result = matchNutritionItem(item, scoped);
      rows.push({ menuUrl: menu.url, itemId: item.id, name: item.name,
        linkedBefore: Boolean(item.nutritionMatches?.length),
        linkedAfter: Boolean(result.links?.length), outcome: result.reason });
    }
  }
  return {
    id: location.id, name: location.name, menuRows: rows.length,
    linkedBefore: rows.filter(row => row.linkedBefore).length,
    linkedAfter: rows.filter(row => row.linkedAfter).length,
    rows,
  };
});

let privateAudit = null;
if (privatePath) {
  let data;
  let outcomes;
  try {
    data = await json(privatePath);
    outcomes = matchR2Nutrition(data, dining, overridePath ? await json(overridePath) : []);
  } catch {
    console.error('Could not read or match the private audit inputs.');
    process.exit(1);
  }
  privateAudit = {
    inputRecords: data.items.length,
    activeRecords: data.items.filter(item => item?.isActive === 1).length,
    outcomes,
  };
}

console.log(JSON.stringify({
  snapshot: dining.checkedAt, publicNutritionRecords: documents.reduce((sum, document) => sum + document.items.length, 0),
  privateAudit, locations: publicMatches,
}, null, 2));
