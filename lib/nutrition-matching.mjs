const abbreviations = {
  veggies: 'vegetables', veggie: 'vegetable', bbq: 'barbecue', oz: 'ounce',
  ounces: 'ounce', grams: 'g', slices: 'slice', pieces: 'piece', pcs: 'piece',
  bagels: 'bagel',
};
const portions = /\b(\d+(?:\.\d+)?)\s*(ounce|g|ml|slice|piece|patty|patties|count|ct|ea)\b/g;
const variants = /^(?:small|medium|large|regular|kids|mini|jumbo|double|triple|grilled|fried|baked|roasted|smoked|crispy|spicy|vegan|gluten|without|plain)$/;

export function foodName(value) {
  return String(value ?? '').replace(/[®™©]/g, '').normalize('NFKD').replace(/\p{M}+/gu, '')
    .toLowerCase().replace(/[®™©'’]/g, '').replace(/\bw\s*\//g, ' with ')
    .replace(/&/g, ' and ').replace(/(\d)\s*(fl\.?\s*)?(oz|ml|g)\b/g, '$1 $2$3')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ').replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .trim().split(/\s+/).map(word => abbreviations[word] ?? word).join(' ');
}

export function portionCompatible(menu, candidate) {
  const menuName = foodName(menu.name);
  const candidateName = foodName(candidate.name);
  const quantities = value => Array.from(value.matchAll(portions), ([, amount, unit]) => `${Number(amount)} ${unit}`);
  const requested = quantities(menuName);
  const named = quantities(candidateName);
  const size = quantities(foodName(candidate.servingSize));
  // A trailing bare number may be a piece count or an item variant. Require
  // explicit equality or a verified mapping instead of scaling nutrients.
  const count = menuName.match(/\b(\d+)$/)?.[1];
  if (count && !candidateName.endsWith(` ${count}`) && !size.some(value => value.startsWith(`${count} `))) return false;
  if (requested.length && size.length && requested.some(value => !size.includes(value))) return false;
  return requested.every(value => named.includes(value) || size.includes(value));
}

function singleTypo(a, b) {
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1 ||
      variants.test(a) || variants.test(b) || !/^[a-z]+$/.test(a + b)) return false;
  let index = 0;
  while (index < a.length && a[index] === b[index]) index++;
  if (a.length === b.length) {
    return a.slice(index + 1) === b.slice(index + 1) ||
      (a[index] === b[index + 1] && a[index + 1] === b[index] && a.slice(index + 2) === b.slice(index + 2));
  }
  return a.length > b.length ? a.slice(index + 1) === b.slice(index) : b.slice(index + 1) === a.slice(index);
}

function similarName(left, right) {
  const a = left.split(' ');
  const b = right.split(' ');
  if (a.length < 2 || a.length !== b.length) return false;
  const differences = a.flatMap((word, index) => word === b[index] ? [] : [[word, b[index]]]);
  return differences.length === 1 && singleTypo(...differences[0]);
}

/** Scores rank evidence; they are not calibrated probabilities. */
export function selectNutrition(menu, candidates, { allowFuzzy = () => true } = {}) {
  if (!candidates.length) return { reason: 'no-source-at-location' };
  const name = foodName(menu.name);
  const withoutPortion = value => value.replace(portions, '').replace(/\s+/g, ' ').trim();
  const exact = candidates.filter(candidate => candidate.normalized === name ||
    (name !== withoutPortion(name) && withoutPortion(candidate.normalized) === withoutPortion(name)));
  const comparable = exact.length ? exact : candidates.filter(candidate =>
    allowFuzzy(candidate) && similarName(name, candidate.normalized));
  if (!comparable.length) return { reason: 'no-name-match' };
  const rotation = comparable.filter(candidate =>
    !menu.rotation || !candidate.rotation || foodName(menu.rotation) === foodName(candidate.rotation));
  if (!rotation.length) return { reason: 'rotation-conflict' };
  const compatible = rotation.filter(candidate => portionCompatible(menu, candidate));
  if (!compatible.length) return { reason: 'portion-conflict' };
  if (compatible.length > 1) return { reason: 'ambiguous-match' };
  return { match: compatible[0], method: exact.length ? 'normalized' : 'fuzzy', confidence: exact.length ? 0.98 : 0.9 };
}
