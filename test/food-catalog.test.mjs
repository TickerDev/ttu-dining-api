import assert from 'node:assert/strict';
import { once } from 'node:events';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { createApp } from '../lib/app.mjs';
import { createFoodCatalog } from '../lib/food-catalog.mjs';
import { CalculationError, createCalculator, decodeEntities } from '../lib/nutrition-calculator.mjs';
import { createWorkerCatalogLoader } from '../lib/worker-store.mjs';

function makeNutrition(values = {}) {
  const base = {
    calories: 0, fatCalories: 0, totalFat: 0, saturatedFat: 0, transFat: 0,
    polyunsaturatedFat: 0, monounsaturatedFat: 0, cholesterol: 0, sodium: 0,
    totalCarb: 0, fiber: 0, sugars: 0, addedSugars: 0, sugarAlcohol: 0,
    protein: 0, vitaminA: 0, vitaminC: 0, vitaminD: 0, calcium: 0,
    calciumMgFor2018: 0, iron: 0, ironMgFor2018: 0, potassium: 0, caffeine: 0,
    servingUnitQuantity: 1, servingWeight: 0,
  };
  return { ...base, ...values };
}

function makeItemNutrition(calculated = {}, base = {}) {
  const full = makeNutrition(base);
  for (const [k, v] of Object.entries(makeNutrition(calculated))) {
    full[`calculated${k[0].toUpperCase()}${k.slice(1)}`] = v;
  }
  return full;
}

function makeAllergens(present = [], tracked = ['gluten', 'milk', 'soy', 'peanuts']) {
  const set = new Set(present);
  const all = {};
  for (const field of tracked) {
    all[field] = { presence: set.has(field) ? 1 : 0, description: '' };
  }
  all.corn = { presence: -1, description: '' };
  return all;
}

function fixtureDataset() {
  return {
    generatedAt: '2026-11-28T00:00:00Z',
    availableAllergenFields: { gluten: 1, milk: 1, soy: 1, peanuts: 1, corn: 0 },
    categories: [
      { id: 10, name: 'Raider Exchange - Grill', previewOnly: 0, items: [100, 101, 102, 103, 104] },
      { id: 11, name: 'Preview Only', previewOnly: 1, items: [999] },
    ],
    tags: [
      {
        id: 40988,
        name: 'Raider Exchange',
        inmOrder: 0,
        description: '',
        items: [100, 101, 102, 103, 104, 105],
        modifiers: [],
        itemsNotLinkedToSubcateg: [105],
        children: [
          { id: 46, name: 'Burgers &amp; Sandwiches', description: '', items: [100, 101], modifiers: [] },
          { id: 48, name: 'Salads &amp; Bowls', description: '', items: [102, 103], modifiers: [] },
          { id: 47, name: 'Flatbread Pizzas', description: '', items: [104], modifiers: [] },
        ],
      },
      {
        id: 43168,
        name: 'The Market',
        inmOrder: 1,
        description: '',
        items: [100],
        modifiers: [],
        itemsNotLinkedToSubcateg: [],
        children: [
          { id: 215, name: 'Red &amp; Black Grill', description: '', items: [100], modifiers: [] },
        ],
      },
      {
        id: 41865,
        name: 'Campus Wide - Fountain Beverages',
        inmOrder: 2,
        description: 'Offerings may vary',
        items: [],
        modifiers: [2001],
        itemsNotLinkedToSubcateg: [],
        children: [
          { id: 113, name: '16 oz', description: '', items: [], modifiers: [2001] },
        ],
      },
    ],
    templates: [
      {
        // Burger: locked patty group + single-select bread + unlimited toppings (maxAmount 0 & 2) + portioned sauce
        id: 500,
        name: 'Burger Template',
        items: [100],
        groups: [
          { id: 600, multiplier: 1 },
          { id: 601, multiplier: 1 },
          { id: 602, multiplier: 1 },
          { id: 603, multiplier: 1 },
        ],
      },
      {
        // Hybrid pizza: only locked group with >1 default modifiers (fractional 0.125 slice)
        id: 501,
        name: 'Pizza Slice Template',
        items: [104],
        groups: [{ id: 604, multiplier: 1 }],
      },
      {
        // Salad with divideEvenly base group + multi-select max 2 toppings
        id: 502,
        name: 'BYO Salad Template',
        items: [102, 103],
        groups: [
          { id: 605, multiplier: 1 },
          { id: 606, multiplier: 2 },
        ],
      },
      {
        // Static single-modifier item
        id: 503,
        name: 'Static Fries Template',
        items: [101],
        groups: [{ id: 607, multiplier: 1 }],
      },
      {
        // Condiments (no defaults, zeroNutrition: 1)
        id: 504,
        name: 'Condiments Template',
        items: [105],
        groups: [{ id: 602, multiplier: 1 }],
      },
    ],
    groups: [
      {
        id: 600, name: 'Patty (Hidden)', displayName: 'Patty (Hidden)',
        multipleSelect: 1, divideEvenly: 0, disallowUserChange: 1, enablePortions: 0, portions: [],
        modifiers: [{ id: 1001, multiplier: 1, maxAmount: 2 }],
      },
      {
        id: 601, name: 'Bread Choice', displayName: 'Choose Bread',
        multipleSelect: 0, divideEvenly: 0, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1002, multiplier: 1, maxAmount: 1 },
          { id: 1003, multiplier: 1, maxAmount: 1 },
        ],
      },
      {
        id: 602, name: 'Toppings', displayName: 'Add Toppings',
        multipleSelect: 1, divideEvenly: 0, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1004, multiplier: 1, maxAmount: 0 }, // 0 = unlimited!
          { id: 1005, multiplier: 0.5, maxAmount: 3 },
        ],
      },
      {
        id: 603, name: 'Sauce', displayName: 'Sauce Portion',
        multipleSelect: 0, divideEvenly: 0, disallowUserChange: 0, enablePortions: 1,
        portions: [
          { portionOrder: 1, name: 'Light', multiplier: 0.5, active: 1, selected: 0 },
          { portionOrder: 2, name: 'Regular', multiplier: 1, active: 1, selected: 1 },
          { portionOrder: 3, name: 'Extra', multiplier: 2, active: 1, selected: 0 },
          { portionOrder: 4, name: 'Disabled', multiplier: 5, active: 0, selected: 0 },
        ],
        modifiers: [{ id: 1006, multiplier: 1, maxAmount: 1 }],
      },
      {
        id: 604, name: 'Pizza Base (Hidden)', displayName: 'Pizza Base',
        multipleSelect: 1, divideEvenly: 0, disallowUserChange: 1, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1007, multiplier: 1, maxAmount: 1 },
          { id: 1008, multiplier: 1, maxAmount: 2 },
        ],
      },
      {
        id: 605, name: 'Salad Base', displayName: 'Choose a Base',
        multipleSelect: 3, divideEvenly: 1, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1009, multiplier: 1, maxAmount: 1 },
          { id: 1010, multiplier: 1, maxAmount: 1 },
        ],
      },
      {
        id: 606, name: 'Proteins', displayName: 'Choose up to 2 Proteins',
        multipleSelect: 2, divideEvenly: 0, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1011, multiplier: 1, maxAmount: 2 },
          { id: 1012, multiplier: 1, maxAmount: 2 },
          { id: 1013, multiplier: 1, maxAmount: 2 },
        ],
      },
      {
        id: 607, name: 'Fries (Hidden)', displayName: 'Fries',
        multipleSelect: 0, divideEvenly: 0, disallowUserChange: 1, enablePortions: 0, portions: [],
        modifiers: [{ id: 1014, multiplier: 1, maxAmount: 1 }],
      },
    ],
    modifiers: [
      { id: 1001, name: 'Beef Patty', isActive: 1, zeroNutrition: 0, servingUnitName: 'patty', nutrition: makeNutrition({ calories: 250, protein: 20, totalFat: 18, sodium: 300, servingWeight: 100 }), allergens: makeAllergens([]) },
      { id: 1002, name: 'Brioche Bun', isActive: 1, zeroNutrition: 0, servingUnitName: 'bun', nutrition: makeNutrition({ calories: 180, totalCarb: 32, protein: 6, servingWeight: 60 }), allergens: makeAllergens(['gluten', 'milk']) },
      { id: 1003, name: 'Gluten Free Bun', isActive: 1, zeroNutrition: 0, servingUnitName: 'bun', nutrition: makeNutrition({ calories: 210, totalCarb: 40, protein: 4, servingWeight: 70 }), allergens: makeAllergens([]) },
      { id: 1004, name: 'Cheddar Cheese', isActive: 1, zeroNutrition: 0, servingUnitName: 'slice', nutrition: makeNutrition({ calories: 80, totalFat: 6, protein: 5, servingWeight: 20 }), allergens: makeAllergens(['milk']) },
      { id: 1005, name: 'Pickle Chips', isActive: 1, zeroNutrition: 0, servingUnitName: 'oz', nutrition: makeNutrition({ calories: 20, sodium: 200, servingWeight: 30 }), allergens: makeAllergens([]) },
      { id: 1006, name: 'House Sauce', isActive: 1, zeroNutrition: 0, servingUnitName: 'tbsp', nutrition: makeNutrition({ calories: 100, totalFat: 10, servingWeight: 15 }), allergens: makeAllergens(['soy']) },
      { id: 1007, name: 'Pizza Crust', isActive: 1, zeroNutrition: 0, servingUnitName: 'crust', nutrition: makeNutrition({ calories: 800, totalCarb: 160, servingWeight: 400 }), allergens: makeAllergens(['gluten']) },
      { id: 1008, name: 'Mozzarella Blend', isActive: 1, zeroNutrition: 0, servingUnitName: 'cup', nutrition: makeNutrition({ calories: 400, totalFat: 32, protein: 24, servingWeight: 160 }), allergens: makeAllergens(['milk']) },
      { id: 1009, name: 'Romaine Lettuce', isActive: 1, zeroNutrition: 0, servingUnitName: 'cup', nutrition: makeNutrition({ calories: 20, fiber: 2, servingWeight: 100 }), allergens: makeAllergens([]) },
      { id: 1010, name: 'Baby Spinach', isActive: 1, zeroNutrition: 0, servingUnitName: 'cup', nutrition: makeNutrition({ calories: 40, fiber: 4, servingWeight: 100 }), allergens: makeAllergens([]) },
      { id: 1011, name: 'Grilled Chicken', isActive: 1, zeroNutrition: 0, servingUnitName: 'oz', nutrition: makeNutrition({ calories: 50, protein: 10, servingWeight: 30 }), allergens: makeAllergens([]) },
      { id: 1012, name: 'Tofu', isActive: 1, zeroNutrition: 0, servingUnitName: 'oz', nutrition: makeNutrition({ calories: 40, protein: 5, servingWeight: 30 }), allergens: makeAllergens(['soy']) },
      { id: 1013, name: 'Peanut Crumbles', isActive: 1, zeroNutrition: 0, servingUnitName: 'oz', nutrition: makeNutrition({ calories: 90, protein: 4, servingWeight: 15 }), allergens: makeAllergens(['peanuts']) },
      { id: 1014, name: 'French Fries', isActive: 1, zeroNutrition: 0, servingUnitName: 'serving', nutrition: makeNutrition({ calories: 320, totalFat: 15, totalCarb: 42, servingWeight: 120 }), allergens: makeAllergens([]) },
      { id: 2001, name: 'Cherry Cola, 16oz', isActive: 1, zeroNutrition: 0, servingUnitName: 'oz', nutrition: makeNutrition({ calories: 200, totalCarb: 54, sugars: 54, servingUnitQuantity: 16, servingWeight: 0 }), allergens: makeAllergens([]) },
    ],
    items: [
      {
        id: 100, name: 'Burger - Single Hamburger', categoryId: 10, templateId: 500, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'Burger', ingredientStatement: '', description: '',
        modifiers: [1001, 1002, 1003, 1004, 1005, 1006],
        defaultModifiers: [
          { id: 1001, quantity: 1, servingSize: 1, servingWeightGrams: 100 },
          { id: 1002, quantity: 1, servingSize: 1, servingWeightGrams: 60 },
        ],
        nutrition: makeItemNutrition({ calories: 430, protein: 26, totalFat: 18, totalCarb: 32, sodium: 300, servingWeight: 160 }),
        allergens: makeAllergens(['gluten', 'milk']),
      },
      {
        id: 101, name: 'Side - French Fries', categoryId: 10, templateId: 503, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'Serving', ingredientStatement: 'Potatoes, oil', description: '',
        modifiers: [1014],
        defaultModifiers: [{ id: 1014, quantity: 1, servingSize: 1, servingWeightGrams: 120 }],
        nutrition: makeItemNutrition({ calories: 320, totalFat: 15, totalCarb: 42, servingWeight: 120 }),
        allergens: makeAllergens([]),
      },
      {
        id: 102, name: 'Build Your Own Salad (RE)', categoryId: 10, templateId: 502, isActive: 1, zeroNutrition: 1,
        servingUnitName: 'Salad', ingredientStatement: '', description: '',
        modifiers: [1009, 1010, 1011, 1012, 1013],
        defaultModifiers: [],
        nutrition: makeItemNutrition({}),
        allergens: makeAllergens([]),
      },
      {
        id: 103, name: 'Unfinished Plate', categoryId: 10, templateId: null, isActive: 1, zeroNutrition: 1,
        servingUnitName: 'Plate', ingredientStatement: '', description: '',
        modifiers: [], defaultModifiers: [],
        nutrition: makeItemNutrition({}),
        allergens: makeAllergens([]),
      },
      {
        id: 104, name: 'Flatbread Pizza - Cheese (RE)', categoryId: 10, templateId: 501, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'Slice', ingredientStatement: '', description: 'One slice',
        modifiers: [1007, 1008],
        defaultModifiers: [
          { id: 1007, quantity: 0.125, servingSize: 1, servingWeightGrams: 50 },
          { id: 1008, quantity: 0.125, servingSize: 2, servingWeightGrams: 40 },
        ],
        nutrition: makeItemNutrition({ calories: 200, totalCarb: 20, totalFat: 8, protein: 6, servingWeight: 90 }),
        allergens: makeAllergens(['gluten', 'milk']),
      },
      {
        id: 105, name: 'Extra Condiments', categoryId: 10, templateId: 504, isActive: 1, zeroNutrition: 1,
        servingUnitName: 'Serving', ingredientStatement: '', description: '',
        modifiers: [1004, 1005],
        defaultModifiers: [],
        nutrition: makeItemNutrition({}),
        allergens: makeAllergens([]),
      },
      {
        id: 999, name: 'Hidden Preview Item', categoryId: 11, templateId: null, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'Item', ingredientStatement: '', description: '',
        modifiers: [], defaultModifiers: [],
        nutrition: makeItemNutrition({ calories: 999 }),
        allergens: makeAllergens([]),
      },
    ],
  };
}

function fixtureDining() {
  return {
    source: 'https://www.depts.ttu.edu/hospitality/dining_hours.php',
    checkedAt: new Date().toISOString(),
    stale: false,
    sources: [],
    issues: [],
    nutrition: [],
    temporarySchedules: [],
    locations: [
      {
        id: 'raider-exchange-west-village',
        name: 'Raider Exchange',
        building: 'West Village',
        description: 'West Village dining',
        hours: null,
        menus: [{
          url: 'https://www.depts.ttu.edu/hospitality/menus/re.php',
          items: [
            { id: 're-1', name: 'Hamburger', section: 'Hamburgers', category: 'Grill', price: '$6.49', priceCents: 649, priceUnit: null, days: null, rotation: null, allergens: null, dietary: {} },
            { id: 're-2', name: 'Cheese', section: 'Flatbread Pizza', category: 'Pizza', price: '$7.39', priceCents: 739, priceUnit: null, days: null, rotation: null, allergens: 'Milk, Wheat', dietary: {} },
            { id: 're-3', name: 'Cheese', section: 'Add-on Items', category: 'Extras', price: '$0.50', priceCents: 50, priceUnit: null, days: null, rotation: null, allergens: 'Milk', dietary: {} },
            { id: 're-4', name: 'Friday Fish Special', section: 'Specials', category: 'Daily', price: '$9.99', priceCents: 999, priceUnit: null, days: ['friday'], rotation: 'Week 2', allergens: 'Fish', dietary: {} },
          ],
        }],
      },
      {
        id: 'the-market-stangel-murdough-hall',
        name: 'The Market',
        building: 'Stangel/Murdough Hall',
        description: 'Food court',
        hours: null,
        menus: [{
          url: 'https://www.depts.ttu.edu/hospitality/menus/market.php',
          items: [
            { id: 'mk-1', name: 'Hamburger', section: 'Burgers', category: 'Grill', price: '$6.99', priceCents: 699, priceUnit: null, days: null, rotation: null, allergens: null, dietary: {} },
            { id: 'mk-2', name: 'Market Cookie', section: 'Bakery', category: 'Dessert', price: '$2.29', priceCents: 229, priceUnit: null, days: null, rotation: null, allergens: 'Wheat', dietary: {} },
          ],
        }],
      },
    ],
  };
}

async function request(app, method, path, body) {
  const chunks = [];
  const payload = body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
  const socket = new Duplex({
    read() {},
    write(chunk, encoding, done) {
      chunks.push(chunk);
      done();
    },
  });
  const req = new IncomingMessage(socket);
  req.url = path;
  req.method = method;
  req.headers = { host: 'localhost' };
  if (payload !== null) {
    req.headers['content-type'] = 'application/json';
    req.headers['content-length'] = String(Buffer.byteLength(payload));
  }
  req.httpVersionMajor = 1;
  req.httpVersionMinor = 1;
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  const finished = once(res, 'finish');
  app(req, res);
  if (payload !== null) {
    req.emit('data', Buffer.from(payload));
    req.emit('end');
  }
  await finished;
  socket.destroy();
  const raw = Buffer.concat(chunks).toString();
  const splitIdx = raw.indexOf('\r\n\r\n');
  return [res.statusCode, JSON.parse(raw.slice(splitIdx + 4))];
}

test('calculator enforces Nutritionix selection rules, divideEvenly, portions, fractional defaults and allergen attribution', () => {
  const calc = createCalculator(fixtureDataset());

  // HTML entity decoding helper
  assert.equal(decodeEntities('Salads &amp; Smart Choices &quot;Fresh&quot;'), 'Salads & Smart Choices "Fresh"');

  // Dynamic burger: swap single-select bread (removes gluten/milk from Brioche Bun), add 3x unlimited cheese, light sauce portion
  const burger = calc.itemDetails('100');
  assert.equal(burger.customizationType, 'dynamic');
  assert.equal(burger.isCustomizable, true);
  assert.equal(burger.defaultNutrition.calories.amount, 430);
  assert.deepEqual(burger.allergens.contains, ['gluten', 'milk']);
  assert.deepEqual(burger.allergens.fields.gluten.sources, ['Brioche Bun']);

  const breadGroup = burger.groups.find(g => g.id === '601');
  const toppingsGroup = burger.groups.find(g => g.id === '602');
  const sauceGroup = burger.groups.find(g => g.id === '603');
  assert.equal(breadGroup.selectionMode, 'single');
  assert.equal(breadGroup.maxSelections, 1);
  assert.equal(toppingsGroup.selectionMode, 'multiple');
  assert.equal(toppingsGroup.maxSelections, null);
  assert.equal(toppingsGroup.choices.find(c => c.modifierId === '1004').maxQuantity, null); // maxAmount 0 -> unlimited
  assert.equal(sauceGroup.portionsEnabled, true);
  assert.equal(sauceGroup.portions.length, 3); // inactive portion excluded

  const customized = calc.calculate([{
    itemId: '100',
    groups: [
      { groupId: '601', choices: [{ modifierId: '1003' }] }, // Gluten Free Bun (210)
      { groupId: '602', choices: [{ modifierId: '1004', quantity: 2 }, { modifierId: '1005', quantity: 2 }] }, // 2*80 + 2*0.5*20 = 180
      { groupId: '603', choices: [{ modifierId: '1006', portionId: '1' }] }, // Light (0.5 * 100 = 50)
    ],
  }]);
  // 250 (locked patty) + 210 (GF bun) + 160 (2x cheese) + 20 (2x 0.5x pickles) + 50 (light sauce) = 690
  assert.equal(customized.totals.calories.amount, 690);
  assert.equal(customized.totals.calories.display, 690);
  assert.deepEqual(customized.allergens.contains, ['milk', 'soy']);
  assert.equal(customized.allergens.fields.gluten.status, 'doesNotContain');
  assert.deepEqual(customized.allergens.fields.milk.sources, ['Cheddar Cheese']);
  assert.deepEqual(customized.allergens.fields.soy.sources, ['House Sauce']);

  // Single-select group rejects >1 choice
  assert.throws(() => calc.calculate([{
    itemId: '100',
    groups: [{ groupId: '601', choices: [{ modifierId: '1002' }, { modifierId: '1003' }] }],
  }]), CalculationError);

  // Locked group rejects adding non-default choices, but hybrid pizza allows removing default cheese
  const pizza = calc.itemDetails('104');
  assert.equal(pizza.customizationType, 'hybrid');
  assert.equal(pizza.defaultNutrition.calories.amount, 200); // 0.125*800 + 0.125*2*400 = 100 + 100
  const noCheesePizza = calc.calculate([{
    itemId: '104',
    groups: [{ groupId: '604', choices: [{ modifierId: '1007' }] }],
  }]);
  assert.equal(noCheesePizza.totals.calories.amount, 100);
  assert.deepEqual(noCheesePizza.allergens.contains, ['gluten']);

  // divideEvenly + groupMultiplier=2 on Build Your Own Salad (zeroNutrition: 1)
  const saladDefault = calc.calculate([{ itemId: '102' }]);
  assert.equal(saladDefault.totals.calories.amount, 0);
  const saladCustom = calc.calculate([{
    itemId: '102',
    groups: [
      { groupId: '605', choices: [{ modifierId: '1009' }, { modifierId: '1010' }] }, // (20 + 40) * 0.5 = 30
      { groupId: '606', choices: [{ modifierId: '1011', quantity: 1 }, { modifierId: '1012', quantity: 1 }] }, // (50 + 40) * 2 = 180
    ],
  }]);
  assert.equal(saladCustom.totals.calories.amount, 210);
  assert.equal(saladCustom.items[0].selections[0].divideEvenlyFactor, 0.5);

  // maxSelections=2 rejects 3 proteins
  assert.throws(() => calc.calculate([{
    itemId: '102',
    groups: [{ groupId: '606', choices: [{ modifierId: '1011' }, { modifierId: '1012' }, { modifierId: '1013' }] }],
  }]), CalculationError);

  // Unpopulated static item without template returns null nutrients instead of fabricating zeros
  const unfinished = calc.itemDetails('103');
  assert.equal(unfinished.defaultNutrition.calories.amount, null);

  // Modifier-backed fountain beverage resolves as static item
  const cola = calc.itemDetails('2001');
  assert.equal(cola.recordKind, 'modifier');
  assert.equal(cola.defaultNutrition.calories.amount, 200);
  assert.equal(calc.calculate([{ itemId: '2001', servings: 2 }]).totals.calories.amount, 400);
});

test('food catalog builds tags/children hierarchy, preserves many-to-many & scraped-only items, and enriches prices', () => {
  const catalog = createFoodCatalog(fixtureDataset(), fixtureDining());
  const overview = catalog.overview();

  // 3 locations built from tags (2 dining locations + 1 campus-wide)
  assert.equal(overview.locations.length, 3);
  const re = catalog.getLocation('raider-exchange');
  assert.equal(re.stations[0].name, 'Burgers & Sandwiches'); // HTML entity decoded
  assert.equal(re.directItems.length, 1); // Extra Condiments (parent-only direct item)
  assert.equal(re.directItems[0].id, '105');

  // Many-to-many preservation: Burger (100) appears at Raider Exchange ($6.49) and The Market ($6.99)
  const burger = catalog.getItem('100');
  assert.equal(burger.placements.length, 2);
  assert.deepEqual(burger.priceRange, { minCents: 649, maxCents: 699 });
  assert.equal(burger.placements.find(p => p.locationId === 'raider-exchange').scrapedMatch.price, '$6.49');
  assert.equal(burger.placements.find(p => p.locationId === 'the-market').scrapedMatch.price, '$6.99');

  // Section-normalized match: Flatbread Pizza - Cheese (RE) matches [Flatbread Pizza] Cheese ($7.39), NOT [Add-on Items] Cheese ($0.50)
  const pizza = catalog.getItem('104');
  assert.equal(pizza.price, '$7.39');
  assert.equal(pizza.placements[0].scrapedMatch.section, 'Flatbread Pizza');

  // Unmatched scraped items are preserved without filtering by daily availability (Friday Fish Special + Add-on Cheese + Market Cookie)
  const scrapedOnly = catalog.listItems({ source: 'ttu-menu' });
  assert.equal(scrapedOnly.total, 3);
  assert.ok(scrapedOnly.items.some(i => i.name === 'Friday Fish Special'));
  assert.ok(scrapedOnly.items.some(i => i.name === 'Cheese' && i.price === '$0.50'));
  assert.ok(scrapedOnly.items.some(i => i.name === 'Market Cookie'));

  // Nutritionix items appear even with no scraped match (French Fries, BYO Salad, Cherry Cola)
  assert.ok(catalog.getItem('101'));
  assert.ok(catalog.getItem('102'));
  assert.ok(catalog.getItem('2001'));

  // Preview-only item is excluded
  assert.equal(catalog.getItem('999'), null);

  // Allergen exclusion filter works
  const milkFree = catalog.listItems({ source: 'nutritionix', excludeAllergens: 'milk' });
  assert.ok(!milkFree.items.some(i => i.id === '100'));
  assert.ok(milkFree.items.some(i => i.id === '101'));

  // Coverage report reflects exact structure
  const cov = catalog.coverage();
  assert.equal(cov.summary.locations, 3);
  assert.equal(cov.summary.nutritionixFoodItems, 7);
  assert.equal(cov.summary.scrapedOnlyFoodItems, 3);
  assert.equal(cov.summary.uniqueFoodItems, 10);
  assert.equal(cov.summary.multiLocationFoodItems, 1);
  assert.equal(cov.summary.priceMatchedNutritionixItems, 2);
});

test('HTTP catalog routes enforce authorization and expose catalog, items, calculation and coverage alongside legacy routes', async () => {
  const dining = fixtureDining();
  const catalog = createFoodCatalog(fixtureDataset(), dining);
  let catalogReads = 0;

  // Unauthorized app must reject all /api/catalog/* requests with 403 and never touch catalog loader
  const unauthorizedApp = createApp({
    getDiningData: async () => dining,
    getCatalogData: async () => {
      catalogReads++;
      return catalog;
    },
    isCatalogAuthorized: () => false,
  });
  assert.equal((await request(unauthorizedApp, 'GET', '/health'))[0], 200);
  assert.equal((await request(unauthorizedApp, 'GET', '/api/dining'))[0], 200);
  assert.equal((await request(unauthorizedApp, 'GET', '/api/catalog'))[0], 403);
  assert.equal((await request(unauthorizedApp, 'GET', '/api/catalog/coverage'))[0], 403);
  assert.equal((await request(unauthorizedApp, 'GET', '/api/catalog/locations/raider-exchange'))[0], 403);
  assert.equal((await request(unauthorizedApp, 'GET', '/api/catalog/items'))[0], 403);
  assert.equal((await request(unauthorizedApp, 'GET', '/api/catalog/items/100'))[0], 403);
  assert.equal((await request(unauthorizedApp, 'POST', '/api/catalog/calculate', { items: [{ itemId: '100' }] }))[0], 403);
  assert.equal(catalogReads, 0);

  // Authorized app serves all catalog & calculator routes
  const app = createApp({
    getDiningData: async () => dining,
    getCatalogData: async () => catalog,
    isCatalogAuthorized: () => true,
  });

  const [ovStatus, ovBody] = await request(app, 'GET', '/api/catalog');
  assert.equal(ovStatus, 200);
  assert.equal(ovBody.locations.length, 3);

  const [locStatus, locBody] = await request(app, 'GET', '/api/catalog/locations/raider-exchange');
  assert.equal(locStatus, 200);
  assert.equal(locBody.id, 'raider-exchange');

  assert.equal((await request(app, 'GET', '/api/catalog/locations/nonexistent'))[0], 404);

  const [itemsStatus, itemsBody] = await request(app, 'GET', '/api/catalog/items?customizable=true&priced=true');
  assert.equal(itemsStatus, 200);
  assert.equal(itemsBody.total, 2);

  assert.equal((await request(app, 'GET', '/api/catalog/items?limit=999'))[0], 400);
  assert.equal((await request(app, 'GET', '/api/catalog/items/does-not-exist'))[0], 404);

  const [itemStatus, itemBody] = await request(app, 'GET', '/api/catalog/items/100');
  assert.equal(itemStatus, 200);
  assert.equal(itemBody.groups.length, 4);

  const [calcStatus, calcBody] = await request(app, 'POST', '/api/catalog/calculate', {
    items: [
      { itemId: '100', servings: 1 },
      { itemId: '2001', servings: 1 },
    ],
  });
  assert.equal(calcStatus, 200);
  assert.equal(calcBody.totals.calories.amount, 630);

  // Malformed JSON & invalid constraints return 400
  assert.equal((await request(app, 'POST', '/api/catalog/calculate', '{bad json'))[0], 400);
  assert.equal((await request(app, 'POST', '/api/catalog/calculate', { items: [{ itemId: '101', groups: [{ groupId: '607', choices: [] }] }] }))[0], 400);

  const [covStatus, covBody] = await request(app, 'GET', '/api/catalog/coverage');
  assert.equal(covStatus, 200);
  assert.equal(covBody.summary.uniqueFoodItems, 10);
});

test('worker catalog loader blocks unauthorized access and deduplicates authorized R2 reads', async () => {
  const loader = createWorkerCatalogLoader({ ttlMs: 60_000 });
  let r2Calls = 0;
  const raw = fixtureDataset();
  const dining = fixtureDining();
  const kv = { get: async () => ({ version: 1, data: structuredClone(dining) }) };
  const bucket = {
    get: async key => {
      if (key === 'matching-overrides.json') return null;
      r2Calls++;
      return { size: JSON.stringify(raw).length, json: async () => raw };
    },
  };

  await assert.rejects(loader(kv, bucket, Date.now(), false), /not authorized/);
  assert.equal(r2Calls, 0);

  const [a, b] = await Promise.all([
    loader(kv, bucket, Date.now(), true),
    loader(kv, bucket, Date.now(), true),
  ]);
  assert.equal(a, b);
  assert.equal(r2Calls, 1);
  assert.equal(a.coverage().summary.uniqueFoodItems, 10);
});
