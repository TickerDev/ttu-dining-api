import { foodName, portionCompatible, selectNutrition } from './nutrition-matching.mjs';
import { CalculationError, createCalculator, decodeEntities, presentNutrition, summarizeNutrition } from './nutrition-calculator.mjs';

const LOCATION_SUFFIX_RE = /\s*\((?:RE|SW|SM|SUB|Raider|Ol'?\s*Red'?s|Sneed|Murray|The\s+Market|Market|Commons|The\s+Commons|Fresh\s+Plate|Burkhart|Ghost\s*Rider|Choose\s+[^)]+)\)\s*$/i;
const DISH_PREFIX_RE = /^(burger|sandwich|flatbread\s+pizza|pizza|side|dessert|smoothie|entree|burrito\s+bowl|burrito|taco|quesadilla|nachos|salad|wrap|sub|bowl|wings?|tenders?|strips?|pasta|breakfast|beverage|coffee|drink|appetizer|snack|smart\s+choices)\s*-\s*/i;
const FORMAT_CONFLICTS = {
  burrito: /\b(?:bowl|bowls|taco|tacos|quesadilla|quesadillas|nachos|salad|salads|pizza|smoothie)\b/,
  'burrito bowl': /\b(?:burrito|burritos|taco|tacos|quesadilla|quesadillas|nachos|pizza|smoothie)\b/,
  taco: /\b(?:burrito|burritos|bowl|bowls|quesadilla|quesadillas|nachos|pizza|smoothie)\b/,
  quesadilla: /\b(?:burrito|burritos|bowl|bowls|taco|tacos|nachos|pizza|smoothie)\b/,
  nachos: /\b(?:burrito|burritos|bowl|bowls|taco|tacos|quesadilla|quesadillas|pizza|smoothie)\b/,
  pizza: /\b(?:burrito|taco|burger|salad|smoothie|sandwich)\b/,
  'flatbread pizza': /\b(?:burrito|taco|burger|salad|smoothie|sandwich)\b/,
  smoothie: /\b(?:burrito|taco|burger|salad|pizza|sandwich)\b/,
  salad: /\b(?:burrito|taco|burger|pizza|smoothie)\b/,
};

// Map Nutritionix top-level tag names (normalized) to TTU scraped dining location IDs.
// Multi-venue tags (e.g. Student Union Building) also resolve per-station mappings below.
const TAG_NAME_TO_DINING_IDS = [
  [/^raider exchange$/, ['raider-exchange-west-village']],
  [/^the market$/, ['the-market-stangel-murdough-hall']],
  [/^the commons$/, ['the-commons-talkington-hall']],
  [/^student union building$/, [
    'sams-place-student-union-building',
    'raider-pit-bbq-student-union-building',
    'the-break-student-union-building',
    'boars-head-deli-student-union-building',
    'sub-to-go-student-union-building',
  ]],
  [/^ol\s*red'?s$/, ['olreds-wiggins-complex']],
  [/^sneed$/, ['23-at-sneed-sneed-hall']],
  [/^ghost\s*rider/, ['ghostrider-murray-hall']],
  [/^fresh plate/, ['the-fresh-plate-wall-gates-hall']],
  [/^burkhart cafe$/, ['burkhart-cafe-burkhart-center']],
];

const SUB_STATION_TO_DINING_ID = [
  [/^sam'?s place/, 'sams-place-student-union-building'],
  [/^raider pit bbq/, 'raider-pit-bbq-student-union-building'],
  [/^the break/, 'the-break-student-union-building'],
  [/^boar'?s head deli/, 'boars-head-deli-student-union-building'],
  [/^hot grab/, 'sams-place-student-union-building'],
];

function slugify(value) {
  return decodeEntities(value)
    .toLowerCase()
    .replace(/['’®™©]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown';
}

function cleanTagTitle(name) {
  return decodeEntities(name).replace(/\s*\(Under Construction\)\s*/i, '').trim();
}

function resolveDiningLocationIds(tagName, diningLocations) {
  const normalized = foodName(cleanTagTitle(tagName));
  if (/^campus wide\b/.test(normalized)) return [];
  for (const [pattern, ids] of TAG_NAME_TO_DINING_IDS) {
    if (pattern.test(normalized)) {
      const present = ids.filter(id => diningLocations.some(loc => loc.id === id));
      return present.length ? present : ids;
    }
  }
  const exact = diningLocations.filter(loc => foodName(loc.name) === normalized);
  return exact.length === 1 ? [exact[0].id] : [];
}

function resolveStationDiningId(stationName, parentDiningIds) {
  if (parentDiningIds.length <= 1) return parentDiningIds[0] ?? null;
  const normalized = foodName(decodeEntities(stationName));
  for (const [pattern, id] of SUB_STATION_TO_DINING_ID) {
    if (pattern.test(normalized)) return id;
  }
  return null;
}

function stripLocationSuffixes(name) {
  let result = name.trim();
  while (LOCATION_SUFFIX_RE.test(result)) {
    result = result.replace(LOCATION_SUFFIX_RE, '').trim();
  }
  return result;
}

function scrapedCandidateForms(scrapedItem) {
  const base = foodName(scrapedItem.name);
  const forms = new Set([base]);
  const section = foodName(scrapedItem.section);
  const category = foodName(scrapedItem.category);
  if (section && !base.startsWith(section)) {
    forms.add(`${section} ${base}`);
    if (section.endsWith('s')) forms.add(`${section.slice(0, -1)} ${base}`);
  }
  if (category && !base.startsWith(category)) {
    forms.add(`${category} ${base}`);
    if (category.endsWith('s')) forms.add(`${category.slice(0, -1)} ${base}`);
  }
  return forms;
}

function matchScrapedMenuEntry(model, stationNames, scrapedPool, overrides, diningLocationIds) {
  if (!scrapedPool.length) return null;

  // 1. Verified overrides (if provided)
  if (overrides.length) {
    const locSet = new Set(diningLocationIds);
    const matches = overrides.filter(entry =>
      String(entry?.itemId) === model.id && locSet.has(entry.locationId)
    );
    if (matches.length === 1) {
      const ov = matches[0];
      const scraped = scrapedPool.find(row =>
        row.locationId === ov.locationId &&
        row.menuUrl === ov.menuUrl &&
        row.item.name === ov.name &&
        (row.item.section ?? null) === (ov.section ?? null) &&
        (row.item.category ?? null) === (ov.category ?? null) &&
        (row.item.rotation ?? null) === (ov.rotation ?? null)
      );
      if (scraped && (ov.portionVerified === true ||
          portionCompatible({ name: scraped.item.name }, { name: model.name, servingSize: model.servingUnit }))) {
        return { scraped, method: 'verified', confidence: 1 };
      }
    }
  }

  const exactNorm = foodName(model.name);
  const cleanName = stripLocationSuffixes(model.name);
  const cleanNorm = foodName(cleanName);
  const withoutPrefix = cleanName.replace(DISH_PREFIX_RE, '').trim();
  const withoutPrefixNorm = foodName(withoutPrefix);
  const singleNormalized = withoutPrefix.replace(/^single\s+/i, '').trim();
  const singleNorm = /^(?:hamburger|cheeseburger)$/i.test(singleNormalized) ? foodName(singleNormalized) : null;

  const portionOk = row => portionCompatible(
    { name: row.item.name },
    { name: model.name, servingSize: model.servingUnit }
  );

  // 2. Direct exact match using existing selectNutrition engine
  const selectCandidates = scrapedPool.map(row => ({
    row,
    name: row.item.name,
    normalized: foodName(row.item.name),
    servingSize: row.item.name,
    rotation: row.item.rotation,
    stations: new Set([row.item.section, row.item.category].map(foodName).filter(Boolean)),
  }));
  const normalizedStations = new Set(stationNames.map(foodName).filter(Boolean));
  const sameStation = candidate => [...normalizedStations].some(st => candidate.stations.has(st));

  const direct = selectNutrition({ name: model.name }, selectCandidates, { allowFuzzy: sameStation });
  if (direct.match) {
    return { scraped: direct.match.row, method: direct.method, confidence: direct.confidence };
  }

  // 3. Suffix-stripped exact match (e.g. "Breakfast Burrito (Raider)" -> "Breakfast Burrito")
  if (cleanNorm && cleanNorm !== exactNorm) {
    const cleanHits = scrapedPool.filter(row => foodName(row.item.name) === cleanNorm && portionOk(row));
    if (cleanHits.length === 1) {
      return { scraped: cleanHits[0], method: 'normalized', confidence: 0.96 };
    }
  }

  // 4. Section/category + item name exact match (e.g. "Flatbread Pizza - Cheese (RE)" <-> [Flatbread Pizza] "Cheese")
  const compoundTargets = new Set([exactNorm, cleanNorm].filter(Boolean));
  const compoundHits = scrapedPool.filter(row => {
    if (!portionOk(row)) return false;
    const forms = scrapedCandidateForms(row.item);
    return [...compoundTargets].some(target => forms.has(target));
  });
  if (compoundHits.length === 1) {
    return { scraped: compoundHits[0], method: 'section-normalized', confidence: 0.94 };
  }

  // 5. Prefix-stripped match (e.g. "Burger - Single Hamburger" -> "Hamburger", "Side - French Fries" -> "French Fries")
  // Guard against cross-dish collisions by rejecting ambiguous matches or conflicting dish-format sections.
  const prefixMatch = cleanName.match(DISH_PREFIX_RE);
  const dishPrefixKey = prefixMatch ? foodName(prefixMatch[1]) : null;
  const conflictPattern = dishPrefixKey ? FORMAT_CONFLICTS[dishPrefixKey] : null;
  const prefixTargets = new Set([withoutPrefixNorm, singleNorm].filter(t => t && t !== exactNorm && t !== cleanNorm));
  if (prefixTargets.size) {
    const prefixHits = scrapedPool.filter(row => {
      if (!portionOk(row)) return false;
      const scrapedNorm = foodName(row.item.name);
      if (!prefixTargets.has(scrapedNorm)) return false;
      if (conflictPattern) {
        const secNorm = foodName(row.item.section ?? '');
        if (secNorm && conflictPattern.test(secNorm)) return false;
      }
      return true;
    });
    if (prefixHits.length === 1) {
      return { scraped: prefixHits[0], method: 'prefix-normalized', confidence: 0.92 };
    }
  }

  return null;
}

function formatScrapedEnrichment(matchResult) {
  if (!matchResult) return null;
  const { scraped, method, confidence } = matchResult;
  const { item, locationId, locationName, menuUrl } = scraped;
  return {
    diningLocationId: locationId,
    diningLocationName: locationName,
    menuUrl,
    scrapedItemId: item.id,
    scrapedName: item.name,
    section: item.section ?? null,
    category: item.category ?? null,
    description: item.description ?? null,
    price: item.price ?? null,
    priceCents: item.priceCents ?? null,
    priceUnit: item.priceUnit ?? null,
    rotation: item.rotation ?? null,
    days: item.days ?? null,
    availabilityText: item.availabilityText ?? null,
    match: { method, confidence },
  };
}

function summarizePrice(placements) {
  const priced = placements.filter(p => p.scrapedMatch && p.scrapedMatch.price !== null);
  if (!priced.length) return { price: null, priceCents: null, priceUnit: null, priceRange: null };
  const uniquePrices = [...new Set(priced.map(p => p.scrapedMatch.price))];
  const cents = priced.map(p => p.scrapedMatch.priceCents).filter(c => Number.isInteger(c));
  const minCents = cents.length ? Math.min(...cents) : null;
  const maxCents = cents.length ? Math.max(...cents) : null;
  return {
    price: uniquePrices.length === 1 ? uniquePrices[0] : null,
    priceCents: minCents !== null && minCents === maxCents ? minCents : null,
    priceUnit: uniquePrices.length === 1 ? (priced[0].scrapedMatch.priceUnit ?? null) : null,
    priceRange: minCents !== null && maxCents !== null && minCents !== maxCents
      ? { minCents, maxCents }
      : null,
  };
}

function publicNutritionToRaw(menuNutrition) {
  if (!menuNutrition) return null;
  return {
    calories: menuNutrition.calories ?? null,
    fatCalories: null,
    fat: menuNutrition.fat ?? null,
    saturatedFat: null,
    transFat: null,
    polyunsaturatedFat: null,
    monounsaturatedFat: null,
    cholesterol: null,
    sodium: menuNutrition.sodium ?? null,
    carbs: menuNutrition.carbs ?? null,
    fiber: menuNutrition.fiber ?? null,
    sugar: menuNutrition.sugar ?? null,
    addedSugar: null,
    sugarAlcohol: null,
    protein: menuNutrition.protein ?? null,
    vitaminA: null,
    vitaminC: null,
    vitaminD: null,
    calcium: null,
    iron: null,
    potassium: null,
    caffeine: null,
  };
}

export function createFoodCatalog(nutritionixData, diningDataset = null, overrides = []) {
  if (!nutritionixData || !Array.isArray(nutritionixData.tags) || !Array.isArray(nutritionixData.items)) {
    throw new Error('Invalid Nutritionix dataset: expected tags and items arrays');
  }
  if (!Array.isArray(overrides)) {
    throw new Error('Invalid matching overrides');
  }

  const calculator = createCalculator(nutritionixData);
  const diningLocations = Array.isArray(diningDataset?.locations) ? diningDataset.locations : [];
  const diningById = new Map(diningLocations.map(loc => [loc.id, loc]));
  const publicNutritionDocs = new Map(
    (diningDataset?.nutrition ?? []).map(doc => [doc.url, new Map((doc.items ?? []).map(it => [it.id, it]))])
  );

  // Track which scraped menu rows have been matched to a Nutritionix item so unmatched rows are preserved.
  const matchedScrapedKeys = new Set();
  const scrapedKey = (locationId, menuUrl, itemId) => `${locationId}::${menuUrl}::${itemId}`;

  // Collect all scraped rows indexed by diningLocationId
  const scrapedByLocation = new Map();
  for (const loc of diningLocations) {
    const rows = [];
    for (const menu of loc.menus ?? []) {
      for (const item of menu.items ?? []) {
        rows.push({ locationId: loc.id, locationName: loc.name, menuUrl: menu.url, item });
      }
    }
    scrapedByLocation.set(loc.id, rows);
  }

  // Canonical food items keyed by item ID (string numeric for Nutritionix, "ttu-..." for scraped-only)
  const itemsById = new Map();
  const itemPlacements = new Map(); // itemId -> Placement[]
  const catalogLocations = [];
  const linkedDiningLocationIds = new Set();

  function ensureNutritionixItem(id) {
    const key = String(id);
    if (itemsById.has(key)) return itemsById.get(key);
    const model = calculator.getItemModel(key);
    if (!model) return null;
    const record = {
      id: model.id,
      source: 'nutritionix',
      recordKind: model.recordKind,
      name: model.name,
      slug: model.slug,
      description: model.description,
      ingredientStatement: model.ingredientStatement,
      categoryId: model.categoryId,
      templateId: model.templateId,
      customizationType: model.customizationType,
      isCustomizable: model.isCustomizable,
      servingUnit: model.servingUnit,
      servingUnitQuantity: model.servingUnitQuantity,
      servingWeightGrams: model.servingWeightGrams,
      defaultNutrition: presentNutrition(model.rawDefaultNutrition),
      nutritionSummary: summarizeNutrition(model.rawDefaultNutrition),
      allergens: model.defaultAllergens,
      defaultSelections: model.defaultSelections,
      groups: model.groups,
      placements: [],
      price: null,
      priceCents: null,
      priceUnit: null,
      priceRange: null,
      dietary: null,
      publicNutritionMatches: null,
      _model: model,
    };
    itemsById.set(key, record);
    itemPlacements.set(key, record.placements);
    return record;
  }

  // 1. Build locations and stations directly from tags and tags[].children
  const sortedTags = [...nutritionixData.tags].sort((a, b) => (a.inmOrder ?? 0) - (b.inmOrder ?? 0));
  const usedLocationSlugs = new Set();

  for (const tag of sortedTags) {
    const rawName = decodeEntities(tag.name ?? '');
    const displayName = cleanTagTitle(rawName);
    let locId = slugify(displayName);
    if (usedLocationSlugs.has(locId)) locId = `${locId}-${tag.id}`;
    usedLocationSlugs.add(locId);

    const scope = /^campus wide\b/i.test(displayName) ? 'campus-wide' : 'location';
    const diningIds = resolveDiningLocationIds(rawName, diningLocations);
    for (const dId of diningIds) linkedDiningLocationIds.add(dId);

    const children = Array.isArray(tag.children) ? tag.children : [];
    const childItemSet = new Set();
    const stations = [];
    const locationItemIds = new Set();
    const itemStationsAtLocation = new Map(); // itemId -> stationName[]

    // First gather stations from tag.children
    for (const child of children) {
      const stationName = decodeEntities(child.name ?? '');
      const stationId = `${locId}--${slugify(stationName)}-${child.id}`;
      const stationDiningId = resolveStationDiningId(stationName, diningIds);
      const rawIds = [...new Set([...(child.items ?? []), ...(child.modifiers ?? [])])];
      const resolvedIds = [];

      for (const rawId of rawIds) {
        const item = ensureNutritionixItem(rawId);
        if (!item) continue;
        resolvedIds.push(item.id);
        childItemSet.add(item.id);
        locationItemIds.add(item.id);
        if (!itemStationsAtLocation.has(item.id)) itemStationsAtLocation.set(item.id, []);
        itemStationsAtLocation.get(item.id).push({ stationId, stationName, stationDiningId });
      }

      resolvedIds.sort((a, b) => itemsById.get(a).name.localeCompare(itemsById.get(b).name, undefined, { numeric: true, sensitivity: 'base' }));
      stations.push({
        id: stationId,
        tagId: String(child.id),
        name: stationName,
        description: decodeEntities(child.description ?? '') || null,
        source: 'nutritionix',
        diningLocationId: stationDiningId,
        itemIds: resolvedIds,
      });
    }

    // Gather direct items attached to the parent tag outside child stations
    const parentRawIds = [...new Set([
      ...(tag.items ?? []),
      ...(tag.modifiers ?? []),
      ...(tag.itemsNotLinkedToSubcateg ?? []),
    ])];
    const directItemIds = [];
    for (const rawId of parentRawIds) {
      const item = ensureNutritionixItem(rawId);
      if (!item) continue;
      locationItemIds.add(item.id);
      if (!childItemSet.has(item.id)) {
        directItemIds.push(item.id);
      }
    }
    directItemIds.sort((a, b) => itemsById.get(a).name.localeCompare(itemsById.get(b).name, undefined, { numeric: true, sensitivity: 'base' }));

    // Match Nutritionix items at this location against scraped TTU menus to enrich with prices/metadata
    for (const itemId of locationItemIds) {
      const item = itemsById.get(itemId);
      const stationEntries = itemStationsAtLocation.get(itemId) ?? [{ stationId: null, stationName: null, stationDiningId: diningIds[0] ?? null }];
      const stationNames = stationEntries.map(s => s.stationName).filter(Boolean);

      const scopedDiningIds = [...new Set(stationEntries.map(s => s.stationDiningId).filter(Boolean))];
      const effectiveDiningIds = scopedDiningIds.length ? scopedDiningIds : diningIds;
      const scrapedPool = effectiveDiningIds.flatMap(dId => scrapedByLocation.get(dId) ?? []);

      const matchResult = matchScrapedMenuEntry(item._model, stationNames, scrapedPool, overrides, effectiveDiningIds);
      const scrapedEnrichment = formatScrapedEnrichment(matchResult);
      if (matchResult) {
        matchedScrapedKeys.add(scrapedKey(
          matchResult.scraped.locationId,
          matchResult.scraped.menuUrl,
          matchResult.scraped.item.id
        ));
      }

      for (const st of stationEntries) {
        item.placements.push({
          locationId: locId,
          locationName: displayName,
          scope,
          stationId: st.stationId,
          stationName: st.stationName,
          diningLocationIds: st.stationDiningId ? [st.stationDiningId] : effectiveDiningIds,
          scrapedMatch: scrapedEnrichment,
        });
      }
    }

    const diningMeta = diningIds.length === 1 ? diningById.get(diningIds[0]) : null;
    const sortedLocItemIds = [...locationItemIds].sort((a, b) =>
      itemsById.get(a).name.localeCompare(itemsById.get(b).name, undefined, { numeric: true, sensitivity: 'base' })
    );

    catalogLocations.push({
      id: locId,
      tagId: String(tag.id),
      name: displayName,
      rawName,
      description: decodeEntities(tag.description ?? '') || diningMeta?.description || null,
      building: diningMeta?.building ?? null,
      scope,
      source: 'nutritionix',
      diningLocationIds: diningIds,
      stations,
      directItemIds,
      itemIds: sortedLocItemIds,
    });
  }

  // 2. Preserve scraped TTU menu items that were NOT matched to any Nutritionix item
  const catalogLocByDiningId = new Map();
  for (const loc of catalogLocations) {
    for (const dId of loc.diningLocationIds) {
      if (!catalogLocByDiningId.has(dId)) catalogLocByDiningId.set(dId, loc);
    }
  }

  for (const diningLoc of diningLocations) {
    const scrapedRows = scrapedByLocation.get(diningLoc.id) ?? [];
    const unmatchedRows = scrapedRows.filter(
      row => !matchedScrapedKeys.has(scrapedKey(row.locationId, row.menuUrl, row.item.id))
    );
    if (!unmatchedRows.length) continue;

    let targetLoc = catalogLocByDiningId.get(diningLoc.id);
    if (!targetLoc) {
      let locId = slugify(diningLoc.name);
      if (usedLocationSlugs.has(locId)) locId = diningLoc.id;
      usedLocationSlugs.add(locId);
      targetLoc = {
        id: locId,
        tagId: null,
        name: diningLoc.name,
        rawName: diningLoc.name,
        description: diningLoc.description ?? null,
        building: diningLoc.building ?? null,
        scope: 'location',
        source: 'ttu-menu',
        diningLocationIds: [diningLoc.id],
        stations: [],
        directItemIds: [],
        itemIds: [],
      };
      catalogLocations.push(targetLoc);
      catalogLocByDiningId.set(diningLoc.id, targetLoc);
    }

    // Group unmatched scraped items by section/category (prefixed with venue name when multi-venue like SUB)
    const sectionBuckets = new Map();
    const isMultiVenue = targetLoc.diningLocationIds.length > 1;

    for (const row of unmatchedRows) {
      const scrapedItem = row.item;
      const baseSection = scrapedItem.section || scrapedItem.category || 'Menu';
      const sectionLabel = isMultiVenue && !foodName(baseSection).includes(foodName(diningLoc.name))
        ? `${diningLoc.name} - ${baseSection}`
        : baseSection;
      const stationSlug = `${targetLoc.id}--ttu-${slugify(sectionLabel)}`;

      // Look up best available nutrition (menuNutrition or first linked public nutrition row)
      let rawNutr = publicNutritionToRaw(scrapedItem.menuNutrition);
      let servingSize = null;
      if (!rawNutr && Array.isArray(scrapedItem.nutritionMatches) && scrapedItem.nutritionMatches.length === 1) {
        const ref = scrapedItem.nutritionMatches[0];
        const pubItem = publicNutritionDocs.get(ref.url)?.get(ref.itemId);
        if (pubItem?.nutrition) {
          rawNutr = publicNutritionToRaw(pubItem.nutrition);
          servingSize = pubItem.servingSize ?? null;
        }
      }

      const id = `ttu-${diningLoc.id}-${scrapedItem.id}`;
      const placement = {
        locationId: targetLoc.id,
        locationName: targetLoc.name,
        scope: targetLoc.scope,
        stationId: stationSlug,
        stationName: sectionLabel,
        diningLocationIds: [diningLoc.id],
        scrapedMatch: {
          diningLocationId: diningLoc.id,
          diningLocationName: diningLoc.name,
          menuUrl: row.menuUrl,
          scrapedItemId: scrapedItem.id,
          scrapedName: scrapedItem.name,
          section: scrapedItem.section ?? null,
          category: scrapedItem.category ?? null,
          description: scrapedItem.description ?? null,
          price: scrapedItem.price ?? null,
          priceCents: scrapedItem.priceCents ?? null,
          priceUnit: scrapedItem.priceUnit ?? null,
          rotation: scrapedItem.rotation ?? null,
          days: scrapedItem.days ?? null,
          availabilityText: scrapedItem.availabilityText ?? null,
          match: null,
        },
      };

      const itemRecord = {
        id,
        source: 'ttu-menu',
        recordKind: 'scraped-menu-item',
        name: scrapedItem.name,
        slug: slugify(scrapedItem.name),
        description: scrapedItem.description ?? null,
        ingredientStatement: scrapedItem.ingredients ?? null,
        categoryId: null,
        templateId: null,
        customizationType: 'static',
        isCustomizable: false,
        servingUnit: servingSize,
        servingUnitQuantity: null,
        servingWeightGrams: null,
        defaultNutrition: rawNutr ? presentNutrition(rawNutr) : null,
        nutritionSummary: rawNutr ? summarizeNutrition(rawNutr) : null,
        allergens: null,
        allergensText: scrapedItem.allergens ?? null,
        dietary: scrapedItem.dietary ?? null,
        publicNutritionMatches: scrapedItem.nutritionMatches ?? null,
        defaultSelections: [],
        groups: [],
        placements: [placement],
        price: scrapedItem.price ?? null,
        priceCents: scrapedItem.priceCents ?? null,
        priceUnit: scrapedItem.priceUnit ?? null,
        priceRange: null,
        _rawNutrition: rawNutr,
      };

      itemsById.set(id, itemRecord);
      if (!sectionBuckets.has(stationSlug)) {
        sectionBuckets.set(stationSlug, {
          id: stationSlug,
          tagId: null,
          name: sectionLabel,
          description: null,
          source: 'ttu-menu',
          diningLocationId: diningLoc.id,
          itemIds: [],
        });
      }
      sectionBuckets.get(stationSlug).itemIds.push(id);
      targetLoc.itemIds.push(id);
    }

    for (const station of sectionBuckets.values()) {
      targetLoc.stations.push(station);
    }
  }

  // Finalize summarized price fields on all Nutritionix items
  for (const item of itemsById.values()) {
    if (item.source === 'nutritionix') {
      Object.assign(item, summarizePrice(item.placements));
    }
  }

  function toItemSummary(item) {
    return {
      id: item.id,
      source: item.source,
      recordKind: item.recordKind,
      name: item.name,
      customizationType: item.customizationType,
      isCustomizable: item.isCustomizable,
      servingUnit: item.servingUnit,
      servingWeightGrams: item.servingWeightGrams,
      nutritionSummary: item.nutritionSummary,
      containsAllergens: item.allergens ? item.allergens.contains : null,
      allergensText: item.allergensText ?? null,
      price: item.price,
      priceCents: item.priceCents,
      priceUnit: item.priceUnit,
      priceRange: item.priceRange,
      locations: [...new Set(item.placements.map(p => p.locationId))],
      groupCount: item.groups.filter(g => !g.disallowUserChange).length,
    };
  }

  function toItemDetail(item) {
    const { _model, _rawNutrition, ...pub } = item;
    return pub;
  }

  function overview() {
    return {
      generatedAt: nutritionixData.generatedAt ?? null,
      checkedAt: diningDataset?.checkedAt ?? null,
      stale: diningDataset?.stale ?? false,
      availableAllergens: calculator.trackedAllergens,
      summary: coverage().summary,
      locations: catalogLocations.map(loc => ({
        id: loc.id,
        tagId: loc.tagId,
        name: loc.name,
        building: loc.building,
        description: loc.description,
        scope: loc.scope,
        source: loc.source,
        diningLocationIds: loc.diningLocationIds,
        stationCount: loc.stations.length,
        itemCount: loc.itemIds.length,
        nutritionixItemCount: loc.itemIds.filter(id => itemsById.get(id)?.source === 'nutritionix').length,
        scrapedOnlyItemCount: loc.itemIds.filter(id => itemsById.get(id)?.source === 'ttu-menu').length,
        stations: loc.stations.map(st => ({
          id: st.id,
          tagId: st.tagId,
          name: st.name,
          description: st.description,
          source: st.source,
          diningLocationId: st.diningLocationId,
          itemCount: st.itemIds.length,
        })),
      })),
    };
  }

  function getLocation(locationId) {
    const loc = catalogLocations.find(entry =>
      entry.id === locationId ||
      (entry.tagId && entry.tagId === locationId) ||
      entry.diningLocationIds.includes(locationId)
    );
    if (!loc) return null;
    return {
      id: loc.id,
      tagId: loc.tagId,
      name: loc.name,
      building: loc.building,
      description: loc.description,
      scope: loc.scope,
      source: loc.source,
      diningLocationIds: loc.diningLocationIds,
      directItems: loc.directItemIds.map(id => toItemSummary(itemsById.get(id))),
      stations: loc.stations.map(st => ({
        id: st.id,
        tagId: st.tagId,
        name: st.name,
        description: st.description,
        source: st.source,
        diningLocationId: st.diningLocationId,
        itemCount: st.itemIds.length,
        items: st.itemIds.map(id => toItemSummary(itemsById.get(id))),
      })),
      totalItems: loc.itemIds.length,
    };
  }

  function listItems({
    location,
    station,
    source,
    customizable,
    priced,
    q,
    excludeAllergens,
    limit = 50,
    offset = 0,
  } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) {
      throw new Error('Invalid pagination: limit must be 1-200 and offset >= 0');
    }

    const excluded = Array.isArray(excludeAllergens)
      ? excludeAllergens.filter(Boolean)
      : (typeof excludeAllergens === 'string' && excludeAllergens.trim()
          ? excludeAllergens.split(',').map(s => s.trim()).filter(Boolean)
          : []);
    const queryNorm = typeof q === 'string' && q.trim() ? foodName(q) : null;

    const matchedLoc = location
      ? catalogLocations.find(l => l.id === location || l.tagId === location || l.diningLocationIds.includes(location))
      : null;

    const results = [];
    for (const item of itemsById.values()) {
      if (source && item.source !== source) continue;
      if (customizable !== undefined && item.isCustomizable !== customizable) continue;
      if (priced !== undefined) {
        const hasPrice = item.price !== null || item.priceRange !== null;
        if (hasPrice !== priced) continue;
      }
      if (location) {
        if (!matchedLoc) continue;
        if (!item.placements.some(p => p.locationId === matchedLoc.id)) continue;
      }
      if (station && !item.placements.some(p => p.stationId === station)) continue;
      if (queryNorm && !foodName(item.name).includes(queryNorm)) continue;
      if (excluded.length) {
        if (!item.allergens) continue;
        const hitsExcluded = excluded.some(field => item.allergens.fields[field]?.status === 'contains');
        if (hitsExcluded) continue;
      }
      results.push(item);
    }

    results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return {
      total: results.length,
      limit,
      offset,
      items: results.slice(offset, offset + limit).map(toItemSummary),
    };
  }

  function getItem(itemId) {
    const key = String(itemId ?? '');
    if (itemsById.has(key)) return toItemDetail(itemsById.get(key));
    // Also allow resolving active untagged Nutritionix records directly by numeric ID
    const detail = calculator.itemDetails(key);
    if (!detail) return null;
    return {
      ...detail,
      source: 'nutritionix',
      placements: [],
      price: null,
      priceCents: null,
      priceUnit: null,
      priceRange: null,
      dietary: null,
      publicNutritionMatches: null,
    };
  }

  function coverage() {
    const allItems = [...itemsById.values()];
    const nixItems = allItems.filter(i => i.source === 'nutritionix');
    const scrapedOnlyItems = allItems.filter(i => i.source === 'ttu-menu');
    const customizableItems = nixItems.filter(i => i.isCustomizable);
    const dynamicItems = nixItems.filter(i => i.customizationType === 'dynamic');
    const hybridItems = nixItems.filter(i => i.customizationType === 'hybrid');
    const staticNixItems = nixItems.filter(i => i.customizationType === 'static');
    const multiLocationItems = nixItems.filter(i => new Set(i.placements.map(p => p.locationId)).size > 1);
    const priceMatchedNixItems = nixItems.filter(i => i.price !== null || i.priceRange !== null);
    const scrapedMatchedNixItems = nixItems.filter(i => i.placements.some(p => p.scrapedMatch !== null));
    const pricedScrapedOnlyItems = scrapedOnlyItems.filter(i => i.price !== null);
    const totalStations = catalogLocations.reduce((acc, loc) => acc + loc.stations.length, 0);
    const nixStations = catalogLocations.reduce(
      (acc, loc) => acc + loc.stations.filter(s => s.source === 'nutritionix').length,
      0
    );
    const scrapedOnlyStations = totalStations - nixStations;

    const totalActiveDatasetItems = calculator.activeItemIds().length;
    const taggedNixRegularItems = nixItems.filter(i => i.recordKind === 'item').length;
    const taggedNixModifierItems = nixItems.filter(i => i.recordKind === 'modifier').length;

    const locations = catalogLocations.map(loc => {
      const locItems = loc.itemIds.map(id => itemsById.get(id)).filter(Boolean);
      const locNix = locItems.filter(i => i.source === 'nutritionix');
      const locScraped = locItems.filter(i => i.source === 'ttu-menu');
      const locCustomizable = locNix.filter(i => i.isCustomizable);
      const locPriceMatched = locNix.filter(i =>
        i.placements.some(p => p.locationId === loc.id && p.scrapedMatch && p.scrapedMatch.price !== null)
      );
      const locScrapedPriced = locScraped.filter(i => i.price !== null);
      return {
        id: loc.id,
        name: loc.name,
        scope: loc.scope,
        source: loc.source,
        diningLocationIds: loc.diningLocationIds,
        stations: loc.stations.length,
        nutritionixStations: loc.stations.filter(s => s.source === 'nutritionix').length,
        scrapedOnlyStations: loc.stations.filter(s => s.source === 'ttu-menu').length,
        directItems: loc.directItemIds.length,
        totalItems: locItems.length,
        nutritionixItems: locNix.length,
        scrapedOnlyItems: locScraped.length,
        customizableItems: locCustomizable.length,
        priceMatchedNutritionixItems: locPriceMatched.length,
        pricedScrapedOnlyItems: locScrapedPriced.length,
      };
    });

    const unlinkedDiningLocations = diningLocations
      .filter(loc => !linkedDiningLocationIds.has(loc.id) && !catalogLocByDiningId.has(loc.id))
      .map(loc => ({ id: loc.id, name: loc.name, building: loc.building }));

    return {
      generatedAt: nutritionixData.generatedAt ?? null,
      checkedAt: diningDataset?.checkedAt ?? null,
      summary: {
        locations: catalogLocations.length,
        nutritionixDiningLocations: catalogLocations.filter(l => l.source === 'nutritionix' && l.scope === 'location').length,
        campusWideCollections: catalogLocations.filter(l => l.scope === 'campus-wide').length,
        scrapedOnlyLocations: catalogLocations.filter(l => l.source === 'ttu-menu').length,
        stations: totalStations,
        nutritionixStations: nixStations,
        scrapedOnlyStations,
        uniqueFoodItems: allItems.length,
        nutritionixFoodItems: nixItems.length,
        nutritionixMenuItems: taggedNixRegularItems,
        nutritionixModifierItems: taggedNixModifierItems,
        untaggedActiveNutritionixItems: Math.max(0, totalActiveDatasetItems - taggedNixRegularItems),
        scrapedOnlyFoodItems: scrapedOnlyItems.length,
        multiLocationFoodItems: multiLocationItems.length,
        customizableMeals: customizableItems.length,
        dynamicMeals: dynamicItems.length,
        hybridMeals: hybridItems.length,
        staticNutritionixItems: staticNixItems.length,
        priceMatchedNutritionixItems: priceMatchedNixItems.length,
        scrapedMatchedNutritionixItems: scrapedMatchedNixItems.length,
        pricedScrapedOnlyItems: pricedScrapedOnlyItems.length,
        totalPricedCatalogItems: priceMatchedNixItems.length + pricedScrapedOnlyItems.length,
        unlinkedScrapedLocationsWithoutMenus: unlinkedDiningLocations.length,
      },
      locations,
      unlinkedScrapedLocationsWithoutMenus: unlinkedDiningLocations,
    };
  }

  function calculate(meals) {
    if (!Array.isArray(meals) || meals.length < 1 || meals.length > 30) {
      throw new CalculationError('Supply between 1 and 30 meal items');
    }
    const hasScraped = meals.some(m => typeof m?.itemId === 'string' && m.itemId.startsWith('ttu-'));
    if (!hasScraped) return calculator.calculate(meals);

    // Mixed or scraped-only calculation: delegate Nutritionix entries to calculator and scale scraped entries statically.
    const nixMeals = [];
    const nixIndices = [];
    const results = new Array(meals.length);

    meals.forEach((meal, idx) => {
      if (!meal || typeof meal !== 'object') {
        throw new CalculationError('Each meal entry must be an object');
      }
      if (typeof meal.itemId === 'string' && meal.itemId.startsWith('ttu-')) {
        const scraped = itemsById.get(meal.itemId);
        if (!scraped) throw new CalculationError(`Unknown food item: ${meal.itemId}`);
        const servings = meal.servings ?? 1;
        if (!Number.isFinite(servings) || servings <= 0 || servings > 20) {
          throw new CalculationError('Servings must be greater than 0 and at most 20');
        }
        if (Array.isArray(meal.groups) && meal.groups.length > 0) {
          throw new CalculationError(`Item "${scraped.name}" is static and does not support group customizations`);
        }
        const raw = scraped._rawNutrition
          ? Object.fromEntries(Object.entries(scraped._rawNutrition).map(([k, v]) => [k, v === null ? null : v * servings]))
          : null;
        results[idx] = {
          line: {
            itemId: scraped.id,
            name: scraped.name,
            customizationType: 'static',
            servings,
            servingWeightGrams: null,
            selections: [],
            nutrition: raw ? presentNutrition(raw) : null,
            nutritionSummary: raw ? summarizeNutrition(raw) : null,
            allergens: null,
            allergensText: scraped.allergensText ?? null,
            ingredientStatements: scraped.ingredientStatement ? [scraped.ingredientStatement] : [],
          },
          raw,
        };
      } else {
        nixMeals.push(meal);
        nixIndices.push(idx);
      }
    });

    const nixCalc = nixMeals.length ? calculator.calculate(nixMeals) : null;
    if (nixCalc) {
      nixCalc.items.forEach((line, i) => {
        const raw = Object.fromEntries(Object.entries(line.nutrition).map(([k, v]) => [k, v.amount]));
        results[nixIndices[i]] = { line, raw };
      });
    }

    const nutrientKeys = Object.keys(presentNutrition({}));
    const totalRaw = Object.fromEntries(nutrientKeys.map(key => {
      const vals = results.map(r => r.raw?.[key] ?? null);
      return [key, vals.every(v => v !== null) ? vals.reduce((a, b) => a + b, 0) : null];
    }));
    const totalServingWeight = results.every(r => r.line.servingWeightGrams !== null)
      ? Math.round(results.reduce((a, r) => a + r.line.servingWeightGrams, 0) * 100) / 100
      : null;

    return {
      items: results.map(r => r.line),
      totals: presentNutrition(totalRaw),
      totalsSummary: summarizeNutrition(totalRaw),
      totalServingWeightGrams: totalServingWeight,
      allergens: nixCalc ? nixCalc.allergens : null,
    };
  }

  return {
    calculator,
    overview,
    getLocation,
    listItems,
    getItem,
    calculate,
    coverage,
  };
}
