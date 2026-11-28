import { refreshSnapshot, staleSnapshot } from './snapshot.mjs';
import { addR2Nutrition, loadPrivateNutrition } from './r2-nutrition.mjs';
import { createFoodCatalog } from './food-catalog.mjs';
import { createUpstream } from './upstream.mjs';

const snapshotKey = 'dining-v1';
const maxSnapshotAge = 65 * 60 * 1000;
const defaultCatalogCacheMs = 15 * 60 * 1000;

export async function getWorkerDiningData(kv, now = Date.now(), authorized = false) {
  const snapshot = await kv.get(snapshotKey, 'json');
  if (snapshot?.version !== 1 || !snapshot.data) throw new Error('Dining snapshot is unavailable');
  const { data } = snapshot;
  if (!authorized) {
    for (const location of data.locations) {
      for (const menu of location.menus ?? []) {
        for (const item of menu.items) {
          delete item.menuNutrition;
          delete item.menuNutritionMatch;
        }
      }
    }
  }
  if (now - Date.parse(data.checkedAt) > maxSnapshotAge) {
    return staleSnapshot(data, 'Scheduled refresh is overdue');
  }
  return data;
}

export function createWorkerCatalogLoader({ ttlMs = defaultCatalogCacheMs } = {}) {
  let cached = null;
  let expiresAt = 0;
  let cachedCheckedAt = null;
  let pending = null;

  return async function getWorkerCatalog(kv, bucket, now = Date.now(), authorized = false) {
    if (!authorized) {
      throw new Error('Nutritionix catalog access is not authorized');
    }
    if (!bucket) {
      throw new Error('Private nutrition bucket is unavailable');
    }
    let diningData = null;
    if (kv) {
      try {
        diningData = await getWorkerDiningData(kv, now, true);
      } catch {
        // Catalog can still be served from Nutritionix if KV snapshot is not yet populated.
      }
    }
    const currentCheckedAt = diningData?.checkedAt ?? null;
    if (cached && now < expiresAt && cachedCheckedAt === currentCheckedAt) {
      return cached;
    }
    if (!pending) {
      pending = loadPrivateNutrition(bucket)
        .then(({ data, overrides }) => {
          const catalog = createFoodCatalog(data, diningData, overrides);
          cached = catalog;
          cachedCheckedAt = currentCheckedAt;
          expiresAt = Date.now() + ttlMs;
          return catalog;
        })
        .finally(() => {
          pending = null;
        });
    }
    return pending;
  };
}

export async function refreshWorkerDiningData(kv, beginRun = createUpstream(), bucket) {
  const previous = await kv.get(snapshotKey, 'json');
  const snapshot = await refreshSnapshot(beginRun, previous?.version === 1 ? previous.sources : undefined);
  let nutritionStatus = 'unavailable';
  let matchedItems = 0;
  if (bucket) {
    try {
      matchedItems = await addR2Nutrition(bucket, snapshot.data);
      nutritionStatus = 'loaded';
    } catch {
      // Keep serving published menus when optional private enrichment fails.
      // Do not log object bytes, parsing errors, or private storage metadata.
    }
  }
  await kv.put(snapshotKey, JSON.stringify(snapshot));
  return { locations: snapshot.data.count, issues: snapshot.data.issues, nutritionStatus, matchedItems };
}
