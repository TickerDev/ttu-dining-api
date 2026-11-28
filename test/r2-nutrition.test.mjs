import assert from 'node:assert/strict';
import test from 'node:test';
import { addR2Nutrition } from '../lib/r2-nutrition.mjs';

test('R2 enrichment publishes only allowlisted numbers on uniquely matched public menu rows', async () => {
  const data = {
    categories: [
      { id: 1, name: 'The Market - Breakfast', previewOnly: 0, items: [1, 2, 3, 4] },
      { id: 2, name: 'The Market - Preview', previewOnly: 1, items: [5] },
    ],
    items: [
      { id: 1, name: 'Egg & Cheese', categoryId: 1, isActive: 1, zeroNutrition: 0,
        ingredientStatement: 'private', nutrition: { calculatedCalories: 300, calculatedSugars: 0, calculatedFiber: -1, privateField: 99 } },
      { id: 2, name: 'Internal Item', categoryId: 1, isActive: 1, zeroNutrition: 0, nutrition: { calculatedCalories: 200 } },
      { id: 3, name: 'Duplicate', categoryId: 1, isActive: 1, zeroNutrition: 0, nutrition: { calculatedCalories: 100 } },
      { id: 4, name: 'Duplicate', categoryId: 1, isActive: 1, zeroNutrition: 0, nutrition: { calculatedCalories: 500 } },
      { id: 5, name: 'Preview', categoryId: 2, isActive: 1, zeroNutrition: 0, nutrition: { calculatedCalories: 500 } },
    ],
  };
  const dataset = { locations: [
    { id: 'the-market-stangel-murdough-hall', menus: [{ items: [{ name: 'Egg & Cheese' }, { name: 'Duplicate' }, { name: 'Preview' }] }] },
    { id: 'the-commons-talkington-hall', menus: [{ items: [{ name: 'Egg & Cheese' }] }] },
  ] };
  const bucket = { get: async key => {
    if (key === 'matching-overrides.json') return null;
    assert.equal(key, 'data.json');
    return { size: JSON.stringify(data).length, json: async () => data };
  } };
  assert.equal(await addR2Nutrition(bucket, dataset), 1);
  const [match, ...others] = dataset.locations[0].menus[0].items;
  assert.deepEqual(match.menuNutrition, { calories: 300, protein: null, carbs: null, fat: null, fiber: null, sodium: null, sugar: 0 });
  assert.ok(others.every(item => !item.menuNutrition));
  assert.equal(dataset.locations[1].menus[0].items[0].menuNutrition, undefined);
  assert.doesNotMatch(JSON.stringify(dataset), /private|Internal Item|categoryId/);
});

test('missing and oversized objects fail without parsing or returning data', async () => {
  await assert.rejects(addR2Nutrition({ get: async () => null }, {}), /missing or too large/);
  await assert.rejects(addR2Nutrition({ get: async () => ({
    size: 10 * 1024 * 1024, json: () => assert.fail('oversized object parsed'),
  }) }, {}), /missing or too large/);
});
