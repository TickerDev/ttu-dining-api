import express from 'express';
import cors from 'cors';
import { availability } from './availability.mjs';
import { freshDaily } from './collect.mjs';
import { coverage } from './coverage.mjs';
import { CalculationError } from './nutrition-calculator.mjs';

function parseOptionalBoolean(value, name) {
  if (value === undefined) return undefined;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  throw new CalculationError(`Query parameter "${name}" must be "true" or "false"`);
}

function parseOptionalNonNegInt(value, fallback, name) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new CalculationError(`Query parameter "${name}" must be a non-negative integer`);
  }
  return Number(value);
}

export function createApp({
  getDiningData,
  getCatalogData,
  isCatalogAuthorized = () => false,
  now = () => new Date(),
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  function route(path, send) {
    app.get(path, async (req, res, next) => {
      let data;
      try {
        data = await getDiningData();
      } catch {
        return res.status(502).json({ error: 'Unable to retrieve TTU dining information' });
      }
      try {
        return send(req, res, data);
      } catch (error) {
        return next(error);
      }
    });
  }

  function catalogRoute(method, path, send, middlewares = []) {
    app[method](
      path,
      (req, res, next) => {
        if (!isCatalogAuthorized(req)) {
          return res.status(403).json({ error: 'Nutritionix catalog access is not authorized' });
        }
        if (typeof getCatalogData !== 'function') {
          return res.status(503).json({ error: 'Food catalog service is not configured' });
        }
        return next();
      },
      ...middlewares,
      async (req, res, next) => {
        let catalog;
        try {
          catalog = await getCatalogData();
        } catch {
          return res.status(502).json({ error: 'Unable to load food catalog' });
        }
        try {
          return send(req, res, catalog);
        } catch (error) {
          if (error instanceof CalculationError) {
            return res.status(400).json({ error: error.message });
          }
          return next(error);
        }
      }
    );
  }

  function current(location, data, instant) {
    return {
      ...location,
      availability: availability(
        location,
        instant,
        data.exceptionsUnavailable,
        new Set(data.temporarySchedules.map(schedule => schedule.date))
      ),
    };
  }

  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  // Existing TTU Dining endpoints (preserved for backward compatibility)
  route('/api/dining', (req, res, data) => {
    const instant = now();
    const { nutrition, ...summary } = data;
    res.json({ ...summary, locations: data.locations.map(location => current(location, data, instant)) });
  });
  route('/api/dining/coverage', (req, res, data) => {
    res.json({ checkedAt: data.checkedAt, stale: data.stale, issues: data.issues, locations: coverage(data) });
  });
  route('/api/dining/nutrition', (req, res, data) => {
    res.json({ checkedAt: data.checkedAt, stale: data.stale, nutritionix: data.nutritionix, documents: data.nutrition });
  });
  route('/api/dining/nutrition/fresh-plate', (req, res, data) => {
    const document = data.nutrition.find(record => record.url === freshDaily);
    if (!document) return res.status(502).json({ error: 'Unable to retrieve Fresh Plate nutrition information' });
    res.json({ ...document, stale: data.sources.find(source => source.url === freshDaily)?.status === 'stale' });
  });
  route('/api/dining/:id', (req, res, data) => {
    const location = data.locations.find(location => location.id === req.params.id);
    if (!location) return res.status(404).json({ error: 'Dining location not found' });
    res.json({ ...current(location, data, now()), stale: data.stale });
  });

  // Nutritionix-primary Food Catalog & Customization Calculator endpoints (authorization-gated)
  catalogRoute('get', '/api/catalog', (req, res, catalog) => {
    res.json(catalog.overview());
  });

  catalogRoute('get', '/api/catalog/coverage', (req, res, catalog) => {
    res.json(catalog.coverage());
  });

  catalogRoute('get', '/api/catalog/locations/:locationId', (req, res, catalog) => {
    const location = catalog.getLocation(req.params.locationId);
    if (!location) return res.status(404).json({ error: 'Catalog location not found' });
    res.json(location);
  });

  catalogRoute('get', '/api/catalog/items', (req, res, catalog) => {
    const { location, station, source, q, excludeAllergens } = req.query;
    if (source !== undefined && source !== 'nutritionix' && source !== 'ttu-menu') {
      throw new CalculationError('Query parameter "source" must be "nutritionix" or "ttu-menu"');
    }
    const customizable = parseOptionalBoolean(req.query.customizable, 'customizable');
    const priced = parseOptionalBoolean(req.query.priced, 'priced');
    const limit = parseOptionalNonNegInt(req.query.limit, 50, 'limit');
    const offset = parseOptionalNonNegInt(req.query.offset, 0, 'offset');
    if (limit < 1 || limit > 200) {
      throw new CalculationError('Query parameter "limit" must be between 1 and 200');
    }
    res.json(catalog.listItems({
      location: typeof location === 'string' ? location : undefined,
      station: typeof station === 'string' ? station : undefined,
      source,
      customizable,
      priced,
      q: typeof q === 'string' ? q : undefined,
      excludeAllergens: typeof excludeAllergens === 'string' ? excludeAllergens : undefined,
      limit,
      offset,
    }));
  });

  catalogRoute('get', '/api/catalog/items/:itemId', (req, res, catalog) => {
    const item = catalog.getItem(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Food item not found' });
    res.json(item);
  });

  catalogRoute(
    'post',
    '/api/catalog/calculate',
    (req, res, catalog) => {
      const body = req.body;
      const items = Array.isArray(body) ? body : (body?.items ?? body?.meals);
      if (!Array.isArray(items)) {
        throw new CalculationError('Request body must include an "items" array');
      }
      res.json(catalog.calculate(items));
    },
    [express.json({ limit: '64kb' })]
  );

  // Handle malformed JSON bodies cleanly without leaking internals
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body too large' });
    }
    return next(err);
  });

  app.use((req, res) => res.status(404).json({ error: 'Endpoint not found' }));
  return app;
}
