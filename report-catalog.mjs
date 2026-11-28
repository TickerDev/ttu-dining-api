import { readFile } from 'node:fs/promises';
import { collect } from './lib/collect.mjs';
import { createFoodCatalog } from './lib/food-catalog.mjs';

const args = process.argv.slice(2);
const markdown = args.includes('--markdown');
const positional = args.filter(arg => !arg.startsWith('--'));
const [nutritionixPath, diningPath, overridesPath] = positional;

if (!nutritionixPath) {
  console.error('Usage: node report-catalog.mjs <authorized-data.json> [dining-or-cache.json] [overrides.json] [--markdown]');
  process.exit(1);
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function loadDining(path) {
  if (!path) return null;
  const raw = await readJson(path);
  if (Array.isArray(raw.locations)) return raw;
  if (raw.version === 1 && raw.sources && typeof raw.sources === 'object') {
    const data = await collect(async url => raw.sources[url]?.data ?? null);
    const times = Object.values(raw.sources).map(s => s?.retrievedAt).filter(Boolean).sort();
    return { ...data, checkedAt: times[times.length - 1] ?? null, stale: false };
  }
  throw new Error('Unrecognized dining snapshot format');
}

const nutritionix = await readJson(nutritionixPath);
const dining = await loadDining(diningPath);
const overrides = overridesPath ? await readJson(overridesPath) : [];
const catalog = createFoodCatalog(nutritionix, dining, overrides);
const report = catalog.coverage();

if (!markdown) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

const s = report.summary;
const lines = [
  '# TTU Dining Food Catalog Coverage Report',
  '',
  `Catalog generated from the private Nutritionix dataset (${report.generatedAt ?? 'timestamp unavailable'})` +
    (report.checkedAt ? ` enriched with the TTU Hospitality scraped snapshot (${report.checkedAt}).` : '.'),
  'All counts below are aggregate metrics only; no private raw dataset records or internal credentials are included.',
  '',
  '## Summary',
  '',
  '| Metric | Count |',
  '| --- | ---: |',
  `| Catalog locations (total) | ${s.locations} |`,
  `| Nutritionix dining locations | ${s.nutritionixDiningLocations} |`,
  `| Campus-wide collections | ${s.campusWideCollections} |`,
  `| Scraped-only locations with menus | ${s.scrapedOnlyLocations} |`,
  `| Total stations & sections | ${s.stations} |`,
  `| Nutritionix stations (from \`tags[].children\`) | ${s.nutritionixStations} |`,
  `| Preserved scraped-only menu sections | ${s.scrapedOnlyStations} |`,
  `| Unique food items (total) | ${s.uniqueFoodItems} |`,
  `| Nutritionix food items (in \`tags\` hierarchy) | ${s.nutritionixFoodItems} |`,
  `| — Nutritionix menu items | ${s.nutritionixMenuItems} |`,
  `| — Nutritionix modifier items (e.g., fountain beverages) | ${s.nutritionixModifierItems} |`,
  `| Preserved scraped-only TTU menu items | ${s.scrapedOnlyFoodItems} |`,
  `| Multi-location (many-to-many) food items | ${s.multiLocationFoodItems} |`,
  `| Customizable meals (total) | ${s.customizableMeals} |`,
  `| — Dynamic (editable customization groups) | ${s.dynamicMeals} |`,
  `| — Hybrid (multi-ingredient customizable defaults) | ${s.hybridMeals} |`,
  `| Static Nutritionix items | ${s.staticNutritionixItems} |`,
  `| Price-matched Nutritionix items (unique) | ${s.priceMatchedNutritionixItems} |`,
  `| Priced scraped-only TTU menu items | ${s.pricedScrapedOnlyItems} |`,
  `| Total priced catalog items | ${s.totalPricedCatalogItems} |`,
  `| Active Nutritionix items not linked to any tag | ${s.untaggedActiveNutritionixItems} |`,
  `| Unlinked TTU locations without scraped menus | ${s.unlinkedScrapedLocationsWithoutMenus} |`,
  '',
  '## Breakdown by catalog location',
  '',
  '| Location | Scope | Linked TTU dining IDs | Stations (Nix / Scraped) | Direct items | Unique items (Nix / Scraped) | Customizable | Price-matched (Nix / Scraped) |',
  '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
];

for (const loc of report.locations) {
  const linked = loc.diningLocationIds.length ? loc.diningLocationIds.map(id => `\`${id}\``).join(', ') : '—';
  lines.push(
    `| ${loc.name} | ${loc.scope} | ${linked} | ${loc.stations} (${loc.nutritionixStations} / ${loc.scrapedOnlyStations}) | ${loc.directItems} | ${loc.totalItems} (${loc.nutritionixItems} / ${loc.scrapedOnlyItems}) | ${loc.customizableItems} | ${loc.priceMatchedNutritionixItems + loc.pricedScrapedOnlyItems} (${loc.priceMatchedNutritionixItems} / ${loc.pricedScrapedOnlyItems}) |`
  );
}

lines.push(
  '',
  '## Notes',
  '',
  '- Location and station hierarchies are constructed directly from Nutritionix `tags` and `tags[].children` (decoding HTML entities and preserving `inmOrder`).',
  '- Many-to-many relationships are preserved: a food item appearing across multiple dining locations carries all location/station placements and per-location scraped price matches.',
  '- Customization combinations are never pre-generated; the catalog exposes group selection rules (`single` vs `multiple`, `maxSelections`, `maxQuantity`, `divideEvenly`, `portions`, `disallowUserChange`) and evaluates nutrition and allergens on demand via `POST /api/catalog/calculate`.',
  '- Scraped TTU menu items that do not match a Nutritionix record remain preserved in the catalog under their dining location and section, independent of current daily availability or rotation week.',
  '- Unlinked TTU dining locations with zero scraped menu items (e.g., national chains like Chick-fil-A, Starbucks, Einstein Bros, Pizza Hut, Fazoli\'s, Sam\'s Express, Day Break, SUB To Go, and The Corner) remain available on `/api/dining` with their hours, availability, and external links.',
);

console.log(lines.join('\n'));
