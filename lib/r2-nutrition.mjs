import { key } from './html.mjs';

const maxBytes = 8 * 1024 * 1024;
const fields = {
  calories: 'calculatedCalories',
  protein: 'calculatedProtein',
  carbs: 'calculatedTotalCarb',
  fat: 'calculatedTotalFat',
  fiber: 'calculatedFiber',
  sodium: 'calculatedSodium',
  sugar: 'calculatedSugars',
};

// Category prefixes identify the location in the supplied export. Shared or
// ambiguous categories are omitted unless the prefix identifies one location.
const locationPrefixes = [
  ['the-market-stangel-murdough-hall', /^The Market\s*-/],
  ['the-commons-talkington-hall', /^The Commons\s*-/],
  ['23-at-sneed-sneed-hall', /^Sneed\s*-/],
  ['the-fresh-plate-wall-gates-hall', /^Fresh Plate\s*-/],
  ['raider-exchange-west-village', /^Raider Exchange\s*-/],
  ['olreds-wiggins-complex', /^Sam's West \/ Ol' Red's\s*-/],
  ['raider-pit-bbq-student-union-building', /^Student Union Building - Raider Pit BBQ$/],
  ['the-break-student-union-building', /^Student Union Building - The Break$/],
  ['sams-place-student-union-building', /^Student Union Building - Sam's Place /],
  ['boars-head-deli-student-union-building', /^Student Union Building - Boar's Head$/],
  ['burkhart-cafe-burkhart-center', /^Burkhart\s*-/],
];

function indexNutrition(data) {
  if (!Array.isArray(data?.categories) || !Array.isArray(data?.items)) {
    throw new Error('Invalid nutrition snapshot');
  }

  const categories = new Map();
  for (const category of data.categories) {
    if (category?.previewOnly !== 0 || !Array.isArray(category.items)) continue;
    const location = locationPrefixes.find(([, pattern]) => pattern.test(category.name))?.[0];
    if (location) categories.set(category.id, { location, items: new Set(category.items) });
  }

  const records = new Map();
  for (const item of data.items) {
    const category = categories.get(item?.categoryId);
    if (item?.isActive !== 1 || !category?.items.has(item.id) || typeof item.name !== 'string') continue;
    const match = `${category.location}:${key(item.name)}`;
    if (records.has(match) || item.zeroNutrition !== 0) {
      records.set(match, null);
      continue;
    }
    const nutrition = Object.fromEntries(Object.entries(fields).map(([field, source]) => {
      const value = item.nutrition?.[source];
      return [field, Number.isFinite(value) && value >= 0 ? value : null];
    }));
    // Rows without calculated values can carry all-zero placeholders.
    records.set(match, Object.values(nutrition).some(value => value > 0) ? nutrition : null);
  }
  return records;
}

export async function addR2Nutrition(bucket, dataset) {
  const object = await bucket.get('data.json');
  if (!object || object.size > maxBytes) {
    await object?.body?.cancel();
    throw new Error('Nutrition snapshot missing or too large');
  }

  const records = indexNutrition(await object.json());
  let matchedItems = 0;
  for (const location of dataset.locations) {
    for (const menu of location.menus ?? []) {
      for (const item of menu.items) {
        const nutrition = records.get(`${location.id}:${key(item.name)}`);
        if (!nutrition) continue;
        item.menuNutrition = nutrition;
        matchedItems++;
      }
    }
  }
  return matchedItems;
}
