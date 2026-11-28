import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import { env } from 'cloudflare:workers';
import { createApp } from './lib/app.mjs';
import { createWorkerCatalogLoader, getWorkerDiningData, refreshWorkerDiningData } from './lib/worker-store.mjs';

const getWorkerCatalog = createWorkerCatalogLoader();

const app = createApp({
  getDiningData: () => getWorkerDiningData(env.DINING_CACHE, Date.now(), env.DINING_NUTRITION_AUTHORIZED === 'true'),
  isCatalogAuthorized: () => env.DINING_NUTRITION_AUTHORIZED === 'true',
  getCatalogData: () => getWorkerCatalog(
    env.DINING_CACHE,
    env.DINING_DATA,
    Date.now(),
    env.DINING_NUTRITION_AUTHORIZED === 'true'
  ),
});
const handler = httpServerHandler(createServer(app));

export default {
  fetch(request, bindings, ctx) {
    return handler.fetch(request, bindings, ctx);
  },
  async scheduled(controller, bindings) {
    const bucket = bindings.DINING_NUTRITION_AUTHORIZED === 'true' ? bindings.DINING_DATA : undefined;
    const result = await refreshWorkerDiningData(bindings.DINING_CACHE, undefined, bucket);
    console.info({ event: 'dining_refresh', ...result });
  }
};
