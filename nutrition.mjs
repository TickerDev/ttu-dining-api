import { cells, clean, document, key, requireStructure, sourceOf } from './lib/html.mjs';
import { foodName, selectNutrition } from './lib/nutrition-matching.mjs';
import { blankDietary } from './lib/menu.mjs';

export const nutrientFields = {
  calories: ['calories', 'calorieskcal', 'energykcal'],
  fat: ['fatg', 'totalfatg'], carbs: ['carbsg', 'carbohydratesg', 'totalcarbohydrateg'],
  fiber: ['fiberg', 'fiber', 'dietaryfiberg'], protein: ['proteing'],
  sodium: ['sodiummg'], sugar: ['sugarg', 'sugarsg', 'totalsugarsg']
};

function number(value) {
  if (!value || /^(?:[-–—]+|n\/?a)$/i.test(value)) return null;
  const normalized = value.replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(normalized) || !Number.isFinite(Number(normalized))) return null;
  return Number(normalized);
}

function boolean(value) {
  if (/^(yes|true|✓|✔|x)$/i.test(value ?? '')) return true;
  if (/^(no|false)$/i.test(value ?? '')) return false;
  return null;
}

export function parseNutrition(page) {
  const $ = document(page);
  const title = clean($('main h1').first().text());
  const rotation = title?.match(/\bWeek \d+\b/i)?.[0] ?? null;
  const items = [];
  $('main table').each((_, table) => {
    const el = $(table);
    const headers = cells($, el.find('thead tr').first()).map(key);
    requireStructure(headers.includes('item') && nutrientFields.calories.some(field => headers.includes(field)),
      'nutrition item or calorie column missing');
    let category = null;
    el.find('tbody tr').each((_, row) => {
      const columns = $(row).children('td,th');
      const values = cells($, row);
      if (columns.length === 1 && Number(columns.attr('colspan')) === headers.length && values[0]) {
        category = values[0];
        return;
      }
      requireStructure(values.length === headers.length, `unexpected nutrition row width in ${title}`);
      const data = Object.fromEntries(headers.map((header, index) => [header, clean(values[index])]));
      requireStructure(data.item, `missing nutrition item in ${title}`);
      items.push({ id: String(items.length + 1), name: data.item, category, rotation,
        servingSize: data.servingsize ?? data.serving ?? null,
        nutrition: Object.fromEntries(Object.entries(nutrientFields).map(([field, aliases]) =>
          [field, number(data[aliases.find(alias => alias in data)])])),
        dietary: Object.fromEntries(Object.keys(blankDietary()).map(field => [field, boolean(data[key(field)])])),
        allergens: data.allergens ?? data.allergycontains ?? null,
        ingredients: data.ingredients ?? null, source: page.url });
    });
  });
  requireStructure(title && items.length && items.some(item => item.nutrition.calories !== null), 'no usable nutrition records');
  return { ...sourceOf(page), source: page.url, updatedAt: page.retrievedAt, title, count: items.length, items };
}

function nutritionCandidates(documents) {
  return documents.flatMap(document => document.items.map(record => ({
    ...record, normalized: foodName(record.name),
    link: { url: document.url, itemId: record.id, rotation: record.rotation },
  })));
}

export function matchNutritionItem(item, documents) {
  return matchItem(item, nutritionCandidates(documents));
}

function matchItem(item, candidates) {
  // Keep legacy references intact, including multiple published choices.
  const existing = (item.nutritionMatches ?? candidates
    .filter(record => key(record.name) === key(item.name) &&
      (!item.rotation || !record.rotation || key(item.rotation) === key(record.rotation)))
    .map(record => record.link));
  if (existing.length) return { links: existing, reason: 'existing-link' };
  const result = selectNutrition(item, candidates);
  return result.match ? {
    links: [{ ...result.match.link, method: result.method, confidence: result.confidence }],
    reason: result.method,
  } : { links: null, reason: result.reason };
}

export function matchNutrition(menu, documents) {
  const candidates = nutritionCandidates(documents);
  return { ...menu, items: menu.items.map(item => ({
    ...item, nutritionMatches: matchItem(item, candidates).links,
  })) };
}
