const NUTRIENT_FIELDS = {
  calories: ['calories', 'kcal', null],
  fatCalories: ['fatCalories', 'kcal', null],
  fat: ['totalFat', 'g', 78],
  saturatedFat: ['saturatedFat', 'g', 20],
  transFat: ['transFat', 'g', null],
  polyunsaturatedFat: ['polyunsaturatedFat', 'g', null],
  monounsaturatedFat: ['monounsaturatedFat', 'g', null],
  cholesterol: ['cholesterol', 'mg', 300],
  sodium: ['sodium', 'mg', 2300],
  carbs: ['totalCarb', 'g', 275],
  fiber: ['fiber', 'g', 28],
  sugar: ['sugars', 'g', null],
  addedSugar: ['addedSugars', 'g', 50],
  sugarAlcohol: ['sugarAlcohol', 'g', null],
  protein: ['protein', 'g', null],
  vitaminA: ['vitaminA', '%', null],
  vitaminC: ['vitaminC', '%', null],
  vitaminD: ['vitaminD', 'mcg', 20],
  calcium: ['calciumMgFor2018', 'mg', 1300],
  iron: ['ironMgFor2018', 'mg', 18],
  potassium: ['potassium', 'mg', 4700],
  caffeine: ['caffeine', 'mg', null],
};

export const ALLERGEN_FIELDS = [
  'gluten', 'milk', 'eggs', 'fish', 'shellfish', 'treeNuts', 'peanuts', 'wheat',
  'soy', 'meat', 'animalProducts', 'corn', 'seeds', 'sulfites', 'nitrates',
  'yeast', 'alcohol', 'artificialColoring', 'onion', 'garlic', 'msg',
  'crustaceanShellfish', 'molluscanShellfish', 'sesame', 'celery', 'mustard',
  'lupin', 'crossContact',
];

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const MAX_UNLIMITED_QUANTITY = 100;
const MAX_MEAL_ITEMS = 30;
const MAX_SERVINGS = 20;

export class CalculationError extends Error {}

export function decodeEntities(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (entity[0] === '#') {
        const code = entity[1]?.toLowerCase() === 'x'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
      }
      return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const cleanText = value => {
  const decoded = decodeEntities(value);
  return decoded || null;
};

const numeric = value => (Number.isFinite(value) && value >= 0 ? value : null);
const positive = value => Number.isFinite(value) && value > 0;
const round4 = value => Math.round(value * 10000) / 10000;
const round2 = value => Math.round(value * 100) / 100;

function roundStep(value, step) {
  const normalized = Number(Math.round(`${value}e4`) + 'e-4');
  return Math.round(normalized / step) * step;
}

export function fdaDisplay(nutrient, amount) {
  if (amount === null || !Number.isFinite(amount)) return null;
  if (nutrient === 'calories' || nutrient === 'fatCalories') {
    return amount < 5 ? 0 : roundStep(amount, amount <= 50 ? 5 : 10);
  }
  if (nutrient === 'fat' || nutrient === 'saturatedFat' || nutrient === 'transFat' ||
      nutrient === 'polyunsaturatedFat' || nutrient === 'monounsaturatedFat') {
    return amount < 0.5 ? 0 : roundStep(amount, amount < 5 ? 0.5 : 1);
  }
  if (nutrient === 'cholesterol') {
    if (amount < 2) return 0;
    if (amount <= 5) return '< 5';
    return roundStep(amount, 5);
  }
  if (nutrient === 'sodium' || nutrient === 'potassium') {
    return amount < 5 ? 0 : roundStep(amount, amount <= 140 ? 5 : 10);
  }
  if (nutrient === 'carbs' || nutrient === 'fiber' || nutrient === 'sugar' ||
      nutrient === 'addedSugar' || nutrient === 'sugarAlcohol' || nutrient === 'protein') {
    if (amount < 0.5) return 0;
    if (amount < 1) return '< 1';
    return roundStep(amount, 1);
  }
  return round2(amount);
}

function emptyAmounts(fill = 0) {
  return Object.fromEntries(Object.keys(NUTRIENT_FIELDS).map(name => [name, fill]));
}

function extractRawAmounts(row, calculated = false) {
  const nutrition = row?.nutrition;
  if (!nutrition || typeof nutrition !== 'object') return emptyAmounts(null);
  return Object.fromEntries(Object.entries(NUTRIENT_FIELDS).map(([name, [source]]) => {
    const key = calculated ? `calculated${source[0].toUpperCase()}${source.slice(1)}` : source;
    return [name, numeric(nutrition[key])];
  }));
}

function sumRawAmounts(rows) {
  if (!rows.length) return emptyAmounts(0);
  return Object.fromEntries(Object.keys(NUTRIENT_FIELDS).map(name => [
    name,
    rows.every(row => row[name] !== null) ? rows.reduce((total, row) => total + row[name], 0) : null,
  ]));
}

function scaleRawAmounts(values, factor) {
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [
    name,
    value === null ? null : value * factor,
  ]));
}

export function presentNutrition(values) {
  return Object.fromEntries(Object.entries(NUTRIENT_FIELDS).map(([name, [, unit, daily]]) => {
    const amount = numeric(values?.[name]);
    return [name, {
      amount: amount === null ? null : round4(amount),
      display: fdaDisplay(name, amount),
      unit,
      dailyValuePercent: amount !== null && daily ? round2((amount / daily) * 100) : null,
    }];
  }));
}

export function summarizeNutrition(values) {
  const pick = key => {
    const amount = numeric(values?.[key]);
    return amount === null ? null : round2(amount);
  };
  return {
    calories: pick('calories'),
    protein: pick('protein'),
    carbs: pick('carbs'),
    fat: pick('fat'),
    fiber: pick('fiber'),
    sodium: pick('sodium'),
    sugar: pick('sugar'),
  };
}

function trackedAllergenKeys(data) {
  const available = data?.availableAllergenFields;
  if (available && typeof available === 'object') {
    const enabled = ALLERGEN_FIELDS.filter(field => available[field] === 1);
    if (enabled.length) return enabled;
  }
  return ALLERGEN_FIELDS;
}

function aggregateAllergens(components, trackedFields) {
  const map = {};
  const contains = [];
  for (const field of trackedFields) {
    let hasOne = false;
    let hasUnknown = false;
    const sources = [];
    for (const component of components) {
      const presence = component?.record?.allergens?.[field]?.presence;
      if (presence === 1) {
        hasOne = true;
        if (component.name && !sources.includes(component.name)) {
          sources.push(component.name);
        }
      } else if (presence !== 0) {
        hasUnknown = true;
      }
    }
    let status;
    if (hasOne) {
      status = 'contains';
      contains.push(field);
    } else if (components.length === 0 || !hasUnknown) {
      status = 'doesNotContain';
    } else {
      status = 'unknown';
    }
    map[field] = { status, sources };
  }
  return { fields: map, contains };
}

function resolveSelectionConstraint(multipleSelect) {
  if (multipleSelect === 0) {
    return { selectionMode: 'single', maxSelections: 1 };
  }
  if (multipleSelect === 1) {
    return { selectionMode: 'multiple', maxSelections: null };
  }
  if (Number.isInteger(multipleSelect) && multipleSelect > 1) {
    return { selectionMode: 'multiple', maxSelections: multipleSelect };
  }
  return { selectionMode: 'multiple', maxSelections: null };
}

function isUnpopulatedStaticItem(item) {
  if (item.templateId !== null && item.templateId !== undefined) return false;
  if (item.zeroNutrition !== 1) return false;
  const raw = extractRawAmounts(item, false);
  return Object.values(raw).every(value => value === null || value === 0);
}

export function createCalculator(data) {
  if (!data || !Array.isArray(data.items)) {
    throw new Error('Invalid Nutritionix dataset');
  }

  const trackedAllergens = trackedAllergenKeys(data);
  const categories = new Map((data.categories ?? []).map(row => [row.id, row]));
  const templates = new Map((data.templates ?? []).map(row => [row.id, row]));
  const groups = new Map((data.groups ?? []).map(row => [row.id, row]));
  const modifiers = new Map((data.modifiers ?? []).map(row => [row.id, row]));

  const items = new Map();
  for (const item of data.items) {
    if (!Number.isSafeInteger(item?.id) || item.isActive !== 1) continue;
    const category = categories.get(item.categoryId);
    if (category && category.previewOnly !== 0) continue;
    items.set(item.id, item);
  }

  const activeModifiers = new Map();
  for (const mod of data.modifiers ?? []) {
    if (!Number.isSafeInteger(mod?.id) || mod.isActive !== 1) continue;
    activeModifiers.set(mod.id, mod);
  }

  function resolveRecord(id) {
    const numId = typeof id === 'number' ? id : (typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : null);
    if (numId === null) return null;
    if (items.has(numId)) return { kind: 'item', record: items.get(numId) };
    if (activeModifiers.has(numId)) return { kind: 'modifier', record: activeModifiers.get(numId) };
    return null;
  }

  function buildItemModel(entry) {
    const { kind, record } = entry;
    const name = cleanText(record.name) ?? String(record.id);

    if (kind === 'modifier') {
      const raw = extractRawAmounts(record, false);
      const sw = numeric(record.nutrition?.servingWeight);
      return {
        id: String(record.id),
        recordKind: 'modifier',
        name,
        slug: record.slug ?? null,
        description: cleanText(record.description),
        ingredientStatement: cleanText(record.ingredientStatement),
        categoryId: null,
        templateId: null,
        customizationType: 'static',
        isCustomizable: false,
        servingUnit: cleanText(record.servingUnitName),
        servingUnitQuantity: positive(record.nutrition?.servingUnitQuantity) ? round2(record.nutrition.servingUnitQuantity) : 1,
        servingWeightGrams: sw !== null && sw > 0 ? round2(sw) : null,
        rawDefaultNutrition: raw,
        defaultAllergens: aggregateAllergens([{ record, name }], trackedAllergens),
        defaultSelections: [],
        groups: [],
        rawGroups: [],
      };
    }

    const template = templates.get(record.templateId) ?? null;
    const defaultModifiers = Array.isArray(record.defaultModifiers) ? record.defaultModifiers : [];
    const defaultsById = new Map(defaultModifiers.map((dm, index) => [dm.id, { ...dm, order: index }]));

    const resolvedGroups = [];
    const defaultPlacementByModId = new Map();

    if (template && Array.isArray(template.groups)) {
      for (let groupIndex = 0; groupIndex < template.groups.length; groupIndex++) {
        const tg = template.groups[groupIndex];
        const group = groups.get(tg.id);
        if (!group) continue;
        const groupMultiplier = positive(tg.multiplier) ? tg.multiplier : 1;
        const disallowUserChange = group.disallowUserChange !== 0;
        const divideEvenly = Boolean(group.divideEvenly);
        const portionsEnabled = group.enablePortions === 1;
        const portions = portionsEnabled && Array.isArray(group.portions)
          ? group.portions
              .filter(p => p && p.active === 1 && positive(p.multiplier))
              .sort((a, b) => (a.portionOrder ?? 0) - (b.portionOrder ?? 0))
              .map(p => ({
                id: String(p.portionOrder),
                name: cleanText(p.name) ?? String(p.portionOrder),
                multiplier: p.multiplier,
                isDefault: p.selected === 1,
              }))
          : [];
        const { selectionMode, maxSelections } = resolveSelectionConstraint(group.multipleSelect);

        const choices = [];
        for (const gm of group.modifiers ?? []) {
          const mod = modifiers.get(gm.id);
          if (!mod || mod.isActive !== 1) continue;
          const choiceMultiplier = positive(gm.multiplier) ? gm.multiplier : 1;
          const def = defaultsById.get(gm.id) ?? null;
          const modName = cleanText(mod.name) ?? String(mod.id);
          const servingSize = def && positive(def.servingSize) ? def.servingSize : 1;
          const defaultQuantity = def && positive(def.quantity) ? def.quantity : 1;
          const baseServingUnitQty = numeric(mod.nutrition?.servingUnitQuantity) ?? 0;
          const baseServingWeight = numeric(mod.nutrition?.servingWeight) ?? 0;

          // Match app.js serving display rules (lines 4383-4387)
          const unitQty = def
            ? (baseServingUnitQty * servingSize * groupMultiplier * choiceMultiplier)
            : (baseServingUnitQty * groupMultiplier * choiceMultiplier);
          const servingWeightGrams = def && positive(def.servingWeightGrams)
            ? def.servingWeightGrams
            : (baseServingWeight * choiceMultiplier);

          const singleFactor = groupMultiplier * choiceMultiplier * servingSize * defaultQuantity;
          const modRaw = extractRawAmounts(mod, false);
          const contributionRaw = scaleRawAmounts(modRaw, singleFactor);

          const choice = {
            modifierId: String(mod.id),
            name: modName,
            description: cleanText(mod.description),
            ingredientStatement: cleanText(mod.ingredientStatement),
            multiplier: choiceMultiplier,
            effectiveMultiplier: round4(groupMultiplier * choiceMultiplier),
            maxQuantity: gm.maxAmount > 0 ? gm.maxAmount : null,
            isDefault: Boolean(def),
            defaultQuantity,
            defaultServingSize: servingSize,
            defaultServingWeightGrams: def && positive(def.servingWeightGrams) ? round2(def.servingWeightGrams) : null,
            servingUnit: cleanText(mod.servingUnitName),
            servingUnitQuantity: unitQty > 0 ? round2(unitQty) : null,
            servingWeightGrams: servingWeightGrams > 0 ? round2(servingWeightGrams) : null,
            allergens: aggregateAllergens([{ record: mod, name: modName }], trackedAllergens),
            nutrition: presentNutrition(contributionRaw),
            nutritionSummary: summarizeNutrition(contributionRaw),
            _mod: mod,
            _modRaw: modRaw,
            _rawServingWeight: baseServingWeight,
            _groupMultiplier: groupMultiplier,
          };
          choices.push(choice);
          if (def && !defaultPlacementByModId.has(mod.id)) {
            defaultPlacementByModId.set(mod.id, { groupId: String(group.id), groupIndex, disallowUserChange, choice });
          }
        }

        if (choices.length) {
          resolvedGroups.push({
            id: String(group.id),
            name: cleanText(group.displayName) ?? cleanText(group.name) ?? String(group.id),
            description: cleanText(group.description),
            groupIndex,
            groupMultiplier,
            disallowUserChange,
            selectionMode,
            maxSelections,
            divideEvenly,
            portionsEnabled,
            portions,
            choices,
          });
        }
      }
    }

    const hasEditableGroup = resolvedGroups.some(group => !group.disallowUserChange);
    let customizationType = 'static';
    if (template) {
      if (hasEditableGroup) customizationType = 'dynamic';
      else if (defaultModifiers.length > 1) customizationType = 'hybrid';
    }
    const isCustomizable = customizationType === 'dynamic' || customizationType === 'hybrid';

    const defaultSelections = defaultModifiers.map(dm => {
      const placed = defaultPlacementByModId.get(dm.id);
      const mod = placed?.choice?._mod ?? modifiers.get(dm.id);
      return {
        modifierId: String(dm.id),
        groupId: placed?.groupId ?? null,
        name: cleanText(mod?.name) ?? String(dm.id),
        quantity: positive(dm.quantity) ? dm.quantity : 1,
        servingSize: positive(dm.servingSize) ? dm.servingSize : 1,
        servingWeightGrams: positive(dm.servingWeightGrams) ? round2(dm.servingWeightGrams) : null,
        locked: placed ? placed.disallowUserChange : true,
        ingredientStatement: cleanText(mod?.ingredientStatement),
      };
    });

    // Compute default nutrition & allergens
    let rawDefaultNutrition;
    let defaultAllergens;
    let defaultServingWeight = positive(record.nutrition?.calculatedServingWeight)
      ? round2(record.nutrition.calculatedServingWeight)
      : (positive(record.nutrition?.servingWeight) ? round2(record.nutrition.servingWeight) : null);

    if (isUnpopulatedStaticItem(record)) {
      rawDefaultNutrition = emptyAmounts(null);
      defaultAllergens = aggregateAllergens([{ record, name }], trackedAllergens);
    } else if (template) {
      // Both static templated items and customizable items match calculated* defaults
      // Verify via direct modifier sum for customizable items so empty-default items cleanly produce 0s
      if (isCustomizable) {
        const evalResult = evaluateActiveGroups(resolvedGroups, buildDefaultSelectionMap(resolvedGroups, defaultModifiers));
        rawDefaultNutrition = evalResult.rawNutrition;
        defaultAllergens = evalResult.allergens;
        if (evalResult.servingWeightGrams > 0) defaultServingWeight = round2(evalResult.servingWeightGrams);
      } else {
        rawDefaultNutrition = extractRawAmounts(record, true);
        defaultAllergens = aggregateAllergens([{ record, name }], trackedAllergens);
      }
    } else {
      rawDefaultNutrition = extractRawAmounts(record, false);
      defaultAllergens = aggregateAllergens([{ record, name }], trackedAllergens);
    }

    return {
      id: String(record.id),
      recordKind: 'item',
      name,
      slug: record.slug ?? null,
      description: cleanText(record.description),
      ingredientStatement: cleanText(record.ingredientStatement),
      categoryId: record.categoryId !== null && record.categoryId !== undefined ? String(record.categoryId) : null,
      templateId: record.templateId !== null && record.templateId !== undefined ? String(record.templateId) : null,
      customizationType,
      isCustomizable,
      servingUnit: cleanText(record.servingUnitName) ?? (template ? null : 'Serving'),
      servingUnitQuantity: positive(record.nutrition?.servingUnitQuantity) ? round2(record.nutrition.servingUnitQuantity) : 1,
      servingWeightGrams: defaultServingWeight,
      rawDefaultNutrition,
      defaultAllergens,
      defaultSelections,
      groups: resolvedGroups.map(stripInternalGroup),
      rawGroups: resolvedGroups,
    };
  }

  function stripInternalGroup(group) {
    return {
      id: group.id,
      name: group.name,
      description: group.description,
      groupMultiplier: group.groupMultiplier,
      disallowUserChange: group.disallowUserChange,
      selectionMode: group.selectionMode,
      maxSelections: group.maxSelections,
      divideEvenly: group.divideEvenly,
      portionsEnabled: group.portionsEnabled,
      portions: group.portions,
      choices: group.choices.map(({ _mod, _modRaw, _rawServingWeight, _groupMultiplier, ...pub }) => pub),
    };
  }

  function buildDefaultSelectionMap(resolvedGroups, defaultModifiers) {
    const byGroup = new Map(resolvedGroups.map(g => [g.id, []]));
    const assigned = new Set();
    for (const group of resolvedGroups) {
      for (const choice of group.choices) {
        const modNumId = Number(choice.modifierId);
        if (assigned.has(modNumId)) continue;
        const def = defaultModifiers.find(dm => dm.id === modNumId);
        if (def) {
          assigned.add(modNumId);
          byGroup.get(group.id).push({
            choice,
            quantity: positive(def.quantity) ? def.quantity : 1,
            portionId: null,
            portionName: null,
          });
        }
      }
    }
    return byGroup;
  }

  function evaluateActiveGroups(resolvedGroups, selectionByGroup) {
    const contributions = [];
    const allergenComponents = [];
    const activeSelections = [];
    let totalServingWeight = 0;

    for (const group of resolvedGroups) {
      const selected = selectionByGroup.get(group.id) ?? [];
      let divideEvenlyFactor = 1;
      if (group.divideEvenly && selected.length > 1) {
        const sumQty = selected.reduce((acc, entry) => acc + entry.quantity, 0);
        if (sumQty > 0) divideEvenlyFactor = 1 / sumQty;
      }

      for (const entry of selected) {
        const { choice, quantity, portionId, portionName } = entry;
        const factor = divideEvenlyFactor * group.groupMultiplier * choice.multiplier * choice.defaultServingSize * quantity;
        const nutrientRow = scaleRawAmounts(choice._modRaw, factor);
        contributions.push(nutrientRow);

        const weightContribution = choice._rawServingWeight > 0
          ? (choice._rawServingWeight * factor)
          : 0;
        totalServingWeight += weightContribution;

        allergenComponents.push({ record: choice._mod, name: choice.name });
        activeSelections.push({
          groupId: group.id,
          groupName: group.name,
          modifierId: choice.modifierId,
          name: choice.name,
          quantity,
          portionId,
          portionName,
          divideEvenlyFactor: round4(divideEvenlyFactor),
          servingWeightGrams: weightContribution > 0 ? round2(weightContribution) : null,
          nutritionSummary: summarizeNutrition(nutrientRow),
        });
      }
    }

    return {
      rawNutrition: sumRawAmounts(contributions),
      allergens: aggregateAllergens(allergenComponents, trackedAllergens),
      allergenComponents,
      servingWeightGrams: totalServingWeight,
      activeSelections,
    };
  }

  const modelCache = new Map();
  function getItemModel(id) {
    const key = String(id);
    if (modelCache.has(key)) return modelCache.get(key);
    const entry = resolveRecord(key);
    if (!entry) return null;
    const model = buildItemModel(entry);
    modelCache.set(key, model);
    return model;
  }

  function itemDetails(id) {
    const model = getItemModel(id);
    if (!model) return null;
    return {
      id: model.id,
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
    };
  }

  function calculate(meals) {
    if (!Array.isArray(meals) || meals.length < 1 || meals.length > MAX_MEAL_ITEMS) {
      throw new CalculationError(`Supply between 1 and ${MAX_MEAL_ITEMS} meal items`);
    }

    const allAllergenComponents = [];
    const lines = meals.map(meal => {
      if (!meal || typeof meal !== 'object') {
        throw new CalculationError('Each meal entry must be an object');
      }
      const itemId = meal.itemId;
      const model = getItemModel(itemId);
      if (!model) {
        throw new CalculationError(`Unknown food item: ${String(itemId ?? '')}`);
      }

      const servings = meal.servings ?? 1;
      if (!positive(servings) || servings > MAX_SERVINGS) {
        throw new CalculationError(`Servings must be greater than 0 and at most ${MAX_SERVINGS}`);
      }

      const edits = meal.groups ?? [];
      if (!Array.isArray(edits)) {
        throw new CalculationError('groups must be an array');
      }

      if (!model.isCustomizable) {
        if (edits.length > 0) {
          throw new CalculationError(`Item "${model.name}" is static and does not support group customizations`);
        }
        const scaledValues = scaleRawAmounts(model.rawDefaultNutrition, servings);
        const recordEntry = resolveRecord(model.id);
        const component = { record: recordEntry.record, name: model.name };
        allAllergenComponents.push(component);
        return {
          itemId: model.id,
          name: model.name,
          customizationType: model.customizationType,
          servings,
          servingWeightGrams: model.servingWeightGrams !== null ? round2(model.servingWeightGrams * servings) : null,
          selections: model.defaultSelections.map(def => ({
            groupId: def.groupId,
            groupName: model.rawGroups.find(g => g.id === def.groupId)?.name ?? null,
            modifierId: def.modifierId,
            name: def.name,
            quantity: def.quantity,
            portionId: null,
            portionName: null,
            divideEvenlyFactor: 1,
            servingWeightGrams: def.servingWeightGrams,
            nutritionSummary: null,
          })),
          rawValues: scaledValues,
          nutrition: presentNutrition(scaledValues),
          nutritionSummary: summarizeNutrition(scaledValues),
          allergens: model.defaultAllergens,
          ingredientStatements: model.ingredientStatement ? [model.ingredientStatement] : [],
        };
      }

      const recordEntry = resolveRecord(model.id);
      const selectionByGroup = buildDefaultSelectionMap(model.rawGroups, recordEntry.record.defaultModifiers ?? []);
      const defaultIdsByGroup = new Map(
        model.rawGroups.map(g => [g.id, new Set((selectionByGroup.get(g.id) ?? []).map(entry => entry.choice.modifierId))])
      );
      const groupsById = new Map(model.rawGroups.map(g => [g.id, g]));
      const seenGroups = new Set();

      for (const edit of edits) {
        if (!edit || typeof edit !== 'object') {
          throw new CalculationError('Each group override must be an object');
        }
        const groupId = String(edit.groupId ?? '');
        const group = groupsById.get(groupId);
        if (!group) {
          throw new CalculationError(`Unknown customization group "${groupId}" for item "${model.name}"`);
        }
        if (seenGroups.has(groupId)) {
          throw new CalculationError(`Duplicate customization group "${groupId}"`);
        }
        seenGroups.add(groupId);

        if (!Array.isArray(edit.choices)) {
          throw new CalculationError(`Group "${group.name}" choices must be an array`);
        }
        if (group.maxSelections !== null && edit.choices.length > group.maxSelections) {
          throw new CalculationError(
            `Group "${group.name}" allows at most ${group.maxSelections} selection(s)`
          );
        }

        const nextSelected = [];
        const seenModifiers = new Set();
        const choiceById = new Map(group.choices.map(c => [c.modifierId, c]));
        const allowedDefaults = defaultIdsByGroup.get(groupId);

        for (const selection of edit.choices) {
          if (!selection || typeof selection !== 'object') {
            throw new CalculationError(`Invalid choice entry in group "${group.name}"`);
          }
          const modifierId = String(selection.modifierId ?? selection.id ?? '');
          const choice = choiceById.get(modifierId);
          if (!choice) {
            throw new CalculationError(`Unknown choice "${modifierId}" in group "${group.name}"`);
          }
          if (seenModifiers.has(modifierId)) {
            throw new CalculationError(`Duplicate choice "${choice.name}" in group "${group.name}"`);
          }
          if (group.disallowUserChange && !allowedDefaults.has(modifierId)) {
            throw new CalculationError(
              `Group "${group.name}" does not allow adding non-default ingredient "${choice.name}"`
            );
          }
          seenModifiers.add(modifierId);

          let quantity;
          let portionId = null;
          let portionName = null;

          if (group.portionsEnabled && group.portions.length > 0) {
            const portion = selection.portionId !== undefined && selection.portionId !== null
              ? group.portions.find(p => p.id === String(selection.portionId))
              : (group.portions.find(p => p.isDefault) ?? group.portions[0]);
            if (!portion) {
              throw new CalculationError(`Invalid portionId "${String(selection.portionId)}" for group "${group.name}"`);
            }
            quantity = portion.multiplier;
            portionId = portion.id;
            portionName = portion.name;
          } else {
            if (selection.portionId !== undefined && selection.portionId !== null) {
              throw new CalculationError(`Group "${group.name}" does not support named portions`);
            }
            quantity = selection.quantity ?? (choice.isDefault ? choice.defaultQuantity : 1);
            if (!positive(quantity)) {
              throw new CalculationError(`Quantity for "${choice.name}" must be a positive number`);
            }
            if (!Number.isInteger(quantity) && (!choice.isDefault || Math.abs(quantity - choice.defaultQuantity) > 1e-6)) {
              throw new CalculationError(`Quantity for "${choice.name}" must be a positive integer`);
            }
            const limit = choice.maxQuantity ?? MAX_UNLIMITED_QUANTITY;
            if (quantity > limit) {
              throw new CalculationError(`Quantity for "${choice.name}" exceeds maximum of ${limit}`);
            }
          }

          nextSelected.push({ choice, quantity, portionId, portionName });
        }

        selectionByGroup.set(groupId, nextSelected);
      }

      const evalResult = evaluateActiveGroups(model.rawGroups, selectionByGroup);
      const scaledValues = scaleRawAmounts(evalResult.rawNutrition, servings);
      allAllergenComponents.push(...evalResult.allergenComponents);

      const ingredientStatements = [...new Set(
        evalResult.allergenComponents
          .map(comp => cleanText(comp.record?.ingredientStatement))
          .filter(Boolean)
      )];

      return {
        itemId: model.id,
        name: model.name,
        customizationType: model.customizationType,
        servings,
        servingWeightGrams: evalResult.servingWeightGrams > 0 ? round2(evalResult.servingWeightGrams * servings) : null,
        selections: evalResult.activeSelections,
        rawValues: scaledValues,
        nutrition: presentNutrition(scaledValues),
        nutritionSummary: summarizeNutrition(scaledValues),
        allergens: evalResult.allergens,
        ingredientStatements,
      };
    });

    const totalRaw = sumRawAmounts(lines.map(line => line.rawValues));
    const totalServingWeight = lines.every(line => line.servingWeightGrams !== null)
      ? round2(lines.reduce((acc, line) => acc + line.servingWeightGrams, 0))
      : null;

    return {
      items: lines.map(({ rawValues, ...line }) => line),
      totals: presentNutrition(totalRaw),
      totalsSummary: summarizeNutrition(totalRaw),
      totalServingWeightGrams: totalServingWeight,
      allergens: aggregateAllergens(allAllergenComponents, trackedAllergens),
    };
  }

  return {
    trackedAllergens,
    resolveRecord,
    getItemModel,
    itemDetails,
    calculate,
    activeItemIds: () => [...items.keys()].map(String),
    activeModifierIds: () => [...activeModifiers.keys()].map(String),
  };
}
