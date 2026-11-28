import assert from 'node:assert/strict';
import test from 'node:test';
import { foodName, selectNutrition } from '../lib/nutrition-matching.mjs';
import { matchR2Nutrition } from '../lib/r2-nutrition.mjs';
import { getWorkerDiningData } from '../lib/worker-store.mjs';

const candidate = (name, servingSize, rotation) => ({ name, normalized: foodName(name), servingSize, rotation });

test('food normalization, guarded fuzzy matching and portion comparison', () => {
  assert.equal(foodName('  Café™ W/ BBQ  '), 'cafe with barbecue');
  const food = candidate('Chicken Sandwich', '4oz');
  assert.equal(selectNutrition({ name: 'Chikcen Sandwich' }, [food]).method, 'fuzzy');
  assert.equal(selectNutrition({ name: 'Chicken Sandwich 4 oz' }, [food]).method, 'normalized');
  assert.equal(selectNutrition({ name: 'Chicken Sandwich 8 oz' }, [food]).reason, 'portion-conflict');
  assert.equal(selectNutrition({ name: 'Chicken Sandwich 2 oz' }, [
    candidate('Chicken Sandwich 12 oz'),
  ]).reason, 'portion-conflict');
  assert.equal(selectNutrition({ name: 'Grilled Chicken Sandwich' }, [food]).reason, 'no-name-match');
  assert.equal(selectNutrition({ name: 'Chicken Sandwich' }, [food, candidate('Chicken Sandwich', '8 oz')]).reason, 'ambiguous-match');
  assert.equal(selectNutrition({ name: 'Chicken Sandwich', rotation: 'Week 1' }, [
    candidate('Chicken Sandwich', '4 oz', 'Week 2'),
  ]).reason, 'rotation-conflict');
});

test('private tag membership relates one item to multiple locations, and scoped overrides remain private', () => {
  const locations = ['the-market-stangel-murdough-hall', 'the-commons-talkington-hall'].map(id => ({
    id, menus: [{ url: 'https://example.test/menu', items: [
      { id: 'public-1', name: 'Veggie Sandwich', category: 'Lunch' },
      { id: 'public-2', name: 'House Sandwich', category: 'Lunch' },
    ] }],
  }));
  const data = {
    categories: [],
    tags: [
      { name: 'The Market - Lunch', items: [42] },
      { name: 'The Commons - Lunch', children: [{ name: 'Lunch', items: [42] }] },
    ],
    items: [{
      id: 42, name: 'Vegetable Sandwich', isActive: 1, zeroNutrition: 0,
      nutrition: { calculatedCalories: 250 },
    }],
  };
  const [market, commons] = locations;
  const overrides = [{
    locationId: market.id, menuUrl: market.menus[0].url, name: 'House Sandwich',
    category: 'Lunch', itemId: 42, portionVerified: true,
  }];
  assert.deepEqual(matchR2Nutrition(data, { locations }, overrides).map(row => row.reason),
    ['normalized', 'verified', 'normalized', 'no-name-match']);
  assert.equal(commons.menus[0].items[0].menuNutrition.calories, 250);
  assert.equal(market.menus[0].items[1].menuNutritionMatch.confidence, 1);
  assert.doesNotMatch(JSON.stringify(locations), /\b42\b|portionVerified/);
});

test('the read path suppresses previously cached private projections without authorization', async () => {
  const data = { checkedAt: new Date().toISOString(), locations: [{ menus: [{ items: [{
    menuNutrition: { calories: 250 }, menuNutritionMatch: { confidence: 0.98 },
    nutritionMatches: [{ url: 'https://example.test/public', itemId: '1' }],
  }] }] }] };
  const kv = { get: async () => ({ version: 1, data: structuredClone(data) }) };
  const item = (await getWorkerDiningData(kv)).locations[0].menus[0].items[0];
  assert.equal(item.menuNutrition, undefined);
  assert.equal(item.menuNutritionMatch, undefined);
  assert.equal(item.nutritionMatches.length, 1);
  assert.equal((await getWorkerDiningData(kv, Date.now(), true)).locations[0].menus[0].items[0].menuNutrition.calories, 250);
});
