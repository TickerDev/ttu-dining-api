import { refreshSnapshot, staleSnapshot } from './snapshot.mjs';
import { addR2Nutrition } from './r2-nutrition.mjs';
import { createUpstream } from './upstream.mjs';

const snapshotKey = 'dining-v1';
const maxSnapshotAge = 65 * 60 * 1000;

export async function getWorkerDiningData(kv, now = Date.now()) {
  const snapshot = await kv.get(snapshotKey, 'json');
  if (snapshot?.version !== 1 || !snapshot.data) throw new Error('Dining snapshot is unavailable');
  const { data } = snapshot;
  if (now - Date.parse(data.checkedAt) > maxSnapshotAge) {
    return staleSnapshot(data, 'Scheduled refresh is overdue');
  }
  return data;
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
