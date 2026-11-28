import { foodName, portionCompatible, selectNutrition } from './nutrition-matching.mjs';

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

function locationsFor(label, locations) {
  if (typeof label !== 'string') return [];
  const mapped = locationPrefixes.filter(([, pattern]) => pattern.test(label)).map(([id]) => id);
  if (mapped.length) return mapped;
  const labelName = foodName(label);
  const named = locations.filter(location => foodName(location.name) === labelName);
  // A tag named after a chain does not distinguish its campus branches.
  return named.length === 1 ? [named[0].id] : [];
}

function indexNutrition(data, locations) {
  if (!Array.isArray(data?.categories) || !Array.isArray(data?.items)) {
    throw new Error('Invalid nutrition snapshot');
  }

  const relationships = new Map();
  function add(ids, locationIds, station) {
    if (!Array.isArray(ids)) return;
    for (const id of ids) {
      if (!relationships.has(id)) relationships.set(id, new Map());
      const scoped = relationships.get(id);
      for (const location of locationIds) {
        if (!scoped.has(location)) scoped.set(location, new Set());
        if (station) scoped.get(location).add(station);
      }
    }
  }

  const previewItems = new Set();
  const previewCategories = new Set();
  for (const category of data.categories) {
    if (category?.previewOnly !== 0) {
      if (category) previewCategories.add(category.id);
      for (const id of Array.isArray(category?.items) ? category.items : []) previewItems.add(id);
      continue;
    }
    const station = foodName(category.name?.split(/\s*-\s*/).slice(1).join(' '));
    add(category.items, locationsFor(category.name, locations), station);
  }
  for (const tag of Array.isArray(data.tags) ? data.tags : []) {
    const locationsAtTag = locationsFor(tag?.name, locations);
    add(tag?.items, locationsAtTag, foodName(tag?.name?.split(/\s*-\s*/).slice(1).join(' ')));
    for (const child of Array.isArray(tag?.children) ? tag.children : []) {
      const explicit = locationsFor(child?.name, locations);
      add(child?.items, explicit.length ? explicit : locationsAtTag, foodName(child?.name));
    }
  }

  const records = new Map();
  const ids = new Set();
  const byId = new Map();
  const duplicateIds = new Set();
  for (const item of data.items) {
    if (!Number.isSafeInteger(item?.id)) continue;
    if (ids.has(item.id)) duplicateIds.add(item.id);
    ids.add(item.id);
  }
  for (const item of data.items) {
    if (!Number.isSafeInteger(item?.id) || duplicateIds.has(item.id) || item.isActive !== 1 ||
        previewItems.has(item.id) || previewCategories.has(item.categoryId) || typeof item.name !== 'string') continue;
    const nutrition = Object.fromEntries(Object.entries(fields).map(([field, source]) => {
      const value = item.nutrition?.[source];
      return [field, Number.isFinite(value) && value >= 0 ? value : null];
    }));
    const record = {
      name: item.name, normalized: foodName(item.name), servingSize: item.servingUnitName,
      nutrition: item.zeroNutrition === 0 && Object.values(nutrition).some(value => value > 0) ? nutrition : null,
    };
    if (!record.normalized) continue;
    byId.set(item.id, record);
    for (const [location, stations] of relationships.get(item.id) ?? []) {
      if (!records.has(location)) records.set(location, []);
      records.get(location).push({ ...record, stations });
    }
  }
  return { records, byId };
}

function verifiedOverride(overrides, location, menu, item, byId) {
  const entries = overrides.filter(entry => entry?.locationId === location.id && entry.menuUrl === menu.url &&
    entry.name === item.name && (entry.section ?? null) === (item.section ?? null) &&
    (entry.category ?? null) === (item.category ?? null) && (entry.rotation ?? null) === (item.rotation ?? null));
  if (!entries.length) return null;
  const entry = entries[0];
  const match = byId.get(entry.itemId);
  if (entries.length !== 1 || !match?.nutrition || (entry.portionVerified !== true && !portionCompatible(item, match))) {
    return { reason: 'invalid-override' };
  }
  return { match, method: 'verified', confidence: 1 };
}

export function matchR2Nutrition(data, dataset, overrides = []) {
  if (!Array.isArray(overrides)) throw new Error('Invalid nutrition overrides');
  const { records, byId } = indexNutrition(data, dataset.locations);
  return dataset.locations.flatMap(location => (location.menus ?? []).flatMap(menu => menu.items.map(item => {
    const candidates = records.get(location.id) ?? [];
    const stations = [item.section, item.category].map(foodName).filter(Boolean);
    const sameStation = candidate => stations.some(station => candidate.stations.has(station));
    const scoped = candidates.filter(sameStation);
    const result = verifiedOverride(overrides, location, menu, item, byId) ??
      selectNutrition(item, scoped.length ? scoped : candidates, { allowFuzzy: sameStation });
    const { match, method, confidence } = result;
    if (match?.nutrition) {
      item.menuNutrition = match.nutrition;
      item.menuNutritionMatch = { method, confidence };
    }
    return { locationId: location.id, menuUrl: menu.url, itemId: item.id, name: item.name,
      reason: match?.nutrition ? method : (match ? 'no-usable-nutrients' : result.reason) };
  })));
}

async function readObject(bucket, key, required) {
  const object = await bucket.get(key);
  if (!object && !required) return null;
  if (!object || object.size > maxBytes) {
    await object?.body?.cancel();
    throw new Error('Nutrition snapshot missing or too large');
  }
  return object.json();
}

export async function loadPrivateNutrition(bucket) {
  if (!bucket || typeof bucket.get !== 'function') {
    throw new Error('Private nutrition bucket is unavailable');
  }
  const data = await readObject(bucket, 'data.json', true);
  const overrides = await readObject(bucket, 'matching-overrides.json', false);
  return { data, overrides: overrides ?? [] };
}

export async function addR2Nutrition(bucket, dataset) {
  const { data, overrides } = await loadPrivateNutrition(bucket);
  return matchR2Nutrition(data, dataset, overrides).filter(row =>
    ['normalized', 'fuzzy', 'verified'].includes(row.reason)).length;
}
