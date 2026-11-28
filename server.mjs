import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createApp as createExpressApp } from './lib/app.mjs';
import { createFoodCatalog } from './lib/food-catalog.mjs';
import { createDiningService } from './lib/service.mjs';

function createLocalCatalogLoader(getDiningData) {
  let cached = null;
  let cachedCheckedAt = null;
  let pending = null;

  return async function getLocalCatalog() {
    if (process.env.DINING_NUTRITION_AUTHORIZED !== 'true' || !process.env.DINING_NUTRITION_FILE) {
      throw new Error('Nutritionix catalog access is not authorized');
    }
    let diningData = null;
    try {
      diningData = await getDiningData();
    } catch {
      // Serve Nutritionix catalog even if TTU dining cache is unavailable.
    }
    const checkedAt = diningData?.checkedAt ?? null;
    if (cached && cachedCheckedAt === checkedAt) return cached;
    if (!pending) {
      pending = (async () => {
        const raw = JSON.parse(await readFile(process.env.DINING_NUTRITION_FILE, 'utf8'));
        const overrides = process.env.DINING_NUTRITION_OVERRIDES_FILE
          ? JSON.parse(await readFile(process.env.DINING_NUTRITION_OVERRIDES_FILE, 'utf8'))
          : [];
        const catalog = createFoodCatalog(raw, diningData, overrides);
        cached = catalog;
        cachedCheckedAt = checkedAt;
        return catalog;
      })().finally(() => {
        pending = null;
      });
    }
    return pending;
  };
}

export function createApp({
  getDiningData = createDiningService(),
  getCatalogData,
  isCatalogAuthorized,
  now,
} = {}) {
  const authorized = isCatalogAuthorized ?? (() =>
    process.env.DINING_NUTRITION_AUTHORIZED === 'true' && Boolean(process.env.DINING_NUTRITION_FILE)
  );
  const catalogLoader = getCatalogData ?? createLocalCatalogLoader(getDiningData);
  return createExpressApp({
    getDiningData,
    getCatalogData: catalogLoader,
    isCatalogAuthorized: authorized,
    now,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  createApp().listen(port, process.env.HOST ?? '0.0.0.0', () => {
    console.log(`TTU Dining API listening on port ${port}`);
  });
}
