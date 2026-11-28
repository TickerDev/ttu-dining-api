# TTU Dining API

An independent, unofficial Node.js API for the data Texas Tech Hospitality Services publishes. The service can be deployed from this directory alone on Cloudflare Workers or a standalone Node.js host.

## Deploy to Cloudflare Workers

From this directory, use Node.js 22 or newer and an authenticated Cloudflare account on the Workers Paid plan. The complete Cheerio collection uses more CPU than the Free plan's scheduled invocation budget is designed for.

```text
npm ci
npm test
npx wrangler deploy --dry-run
npx wrangler deploy
```

[wrangler.jsonc](wrangler.jsonc) defines the Worker, the `DINING_CACHE` KV binding, the `DINING_DATA` R2 binding, and a 30-minute Cron Trigger. Wrangler provisions the namespace on first deployment if the binding has no ID. Keep one scheduled collector per namespace.

The Cron Trigger collects the data and stores the validated snapshot in KV. API requests read KV and compute availability at request time. A failed source keeps its previous validated data, and a missed refresh leaves the snapshot available with a stale flag once it is more than 65 minutes old. Until the first successful collection reaches KV, the dining endpoints return `502` and `/health` continues to report process liveness. Worker logs record the source issues for each completed refresh.

### Private nutrition snapshot and food catalog

Keep Public Development URL and public custom domains disabled on the `ttu-dining-data` bucket. The Worker reads the fixed `data.json` key through its authenticated R2 binding during refresh and on demand for authorized catalog requests (cached in isolate memory with request deduplication). The binding works with a private bucket in the same Cloudflare account.

Private catalog access and enrichment are opt-in. Set the Worker's `DINING_NUTRITION_AUTHORIZED` environment variable to the string `true` only when you have permission to process the export and serve derived catalog/nutrition responses. Without it:

- The Worker skips reading R2 and withholds previously cached private `menuNutrition` values from `/api/dining`.
- All `/api/catalog/*` endpoints immediately return `403` without reading R2 or loading private data.

On standalone Node.js, `/api/catalog/*` is disabled by default (`403`) unless both `DINING_NUTRITION_AUTHORIZED=true` and `DINING_NUTRITION_FILE=/path/to/data.json` (plus optional `DINING_NUTRITION_OVERRIDES_FILE`) are explicitly set in the runtime environment.

When authorized, the private Nutritionix dataset serves as the primary structured food catalog for covered locations:

- Location and station hierarchies are built directly from `tags` and `tags[].children` (decoding HTML entities and preserving `inmOrder`), resolving food IDs against active `items` and `modifiers` (such as Campus Wide fountain beverages).
- Many-to-many relationships between food items and dining locations/stations are preserved across all placements.
- Templates, ingredient groups, modifiers, default selections, quantities (including fractional defaults), `divideEvenly` shared portions, named portions (`enablePortions`), and selection limits (`multipleSelect`, `maxAmount`, `disallowUserChange`) are resolved as rules without pre-generating combinations. Nutrition and allergen attribution are calculated on demand via `POST /api/catalog/calculate`.
- Existing matching logic (`lib/nutrition-matching.mjs`) enriches Nutritionix items with prices and menu metadata from scraped TTU menus where unambiguously matched, without requiring a scraped match for any Nutritionix item to appear.
- Scraped TTU menu items absent from Nutritionix are preserved under their dining location and section (`source: "ttu-menu"`), regardless of current daily availability or rotation week.
- Existing `/api/dining/*` endpoints keep full backward compatibility. Public location responses continue to include allowlisted `menuNutrition` and `menuNutritionMatch` on matched menu rows when authorized.

For verified matching exceptions, put a JSON array in the private bucket at `matching-overrides.json`. Each entry has `locationId`, `menuUrl`, `name`, `itemId`, and the public row’s `category`, `section`, and `rotation` where present. Set `portionVerified: true` only if the exact serving or item configuration was verified. Override entries and raw private files stay server-side.

The refresh logs a status and count without raw records. If R2 is unavailable, the scheduled refresh still publishes the TTU locations, schedules, and menus. The local `holy/` reference copy and private dataset remain Git-ignored and outside the Worker bundle.

## Run on Node.js

Use Node.js 22 or newer. From this directory:

```text
npm ci
npm test
npm run collect
npm run coverage
npm start
```

The collection commands write JSON to stdout and finish without opening a listening socket. The server defaults to `0.0.0.0:3001`. Set `HOST` and `PORT` to override these defaults. Deploy with `npm ci --omit=dev` and `npm start`. Keep the default `.cache/` directory on persistent storage or set `TTU_CACHE_FILE` to a writable path on a persistent volume. Use one collector instance per deployment to keep cache and upstream pacing coordinated.

The collector checks TTU's robots.txt and reads public HTML over HTTPS. It normalizes and deduplicates URLs within a refresh and issues one request at a time with a 500 ms pause after each response. Individual requests time out after 10 seconds. HTTP 429 and 503 trigger a pause that honors `Retry-After` with a minimum of one minute. Redirects and non-HTML pages surface as source issues.

Results are cached for 30 minutes and refresh on demand. Concurrent API requests share the refresh. Each failed source retains its last validated data and its original retrieval timestamp. The collector retries on the next request after a one-minute cooldown. The service atomically writes parsed source data to disk to retain it across restarts. A first collection can take tens of seconds. Run `npm run collect` before opening traffic to initialize the disk cache and check source issues. Both CLI commands exit with status 1 when any source is stale or unavailable.

## Coverage and matching audits

- See the [food catalog coverage report](CATALOG-COVERAGE.md) for location, station, unique food item, customizable meal, and price-matched item counts. To regenerate it locally from an authorized private export and a dining snapshot (or `.cache/dining-v1.json`), run `node report-catalog.mjs /path/to/data.json .cache/dining-v1.json --markdown`.
- See the [public menu-to-nutrition matching report](MATCHING-COVERAGE.md). To replay the comparison from captured public endpoint responses, run `node report-nutrition.mjs dining.json nutrition.json`. An optional third path accepts an authorized local copy of the private export, and an optional fourth path accepts private overrides. Keep private inputs and private audit results outside the repository.

## Endpoints

All responses are JSON. The API returns `400` with `{ error: string }` for invalid query parameters, malformed JSON, or invalid customization configurations; `403` for unauthorized `/api/catalog/*` requests; `404` for an unknown location, item, or route; `413` for oversized JSON bodies; and `502`/`503` when a required dataset or catalog source is unavailable.

### Public TTU Dining endpoints (backward-compatible)

| Method & Path | Successful response |
| --- | --- |
| `GET /health` | `{ status: "ok" }`. Process liveness independent of upstream status. |
| `GET /api/dining` | `DiningDataset` with embedded menus and schedule exceptions. |
| `GET /api/dining/:id` | `Location & { stale: boolean }`. Obtain IDs from the list. |
| `GET /api/dining/coverage` | `{ checkedAt: Timestamp, stale: boolean, issues: Issue[], locations: Coverage[] }`. See the [live-run coverage report](COVERAGE.md). |
| `GET /api/dining/nutrition` | `{ checkedAt: Timestamp, stale: boolean, nutritionix: Link \| null, documents: NutritionDocument[] }`. Resolves menu nutrition references by document URL and item ID. |
| `GET /api/dining/nutrition/fresh-plate` | `NutritionDocument & { stale: boolean }` for Fresh Plate's daily nutrition table. The nutrition collection also includes the separate weekly publications. |

### Food Catalog & Customization Calculator endpoints (authorization required)

Requires `DINING_NUTRITION_AUTHORIZED=true` (and `DINING_NUTRITION_FILE` on standalone Node.js). Returns `403` otherwise.

| Method & Path | Successful response |
| --- | --- |
| `GET /api/catalog` | `CatalogOverview` with all locations, stations (from Nutritionix `tags`/`children` plus preserved scraped sections), summary counts, and tracked allergen keys. |
| `GET /api/catalog/locations/:locationId` | `CatalogLocationDetail` resolving by catalog slug, Nutritionix `tagId`, or linked TTU `diningLocationId`. Includes `stations`, `directItems`, and resolved item summaries. |
| `GET /api/catalog/items` | Paginated item directory (`total`, `limit`, `offset`, `items`). Supports `?location=`, `?station=`, `?source=nutritionix\|ttu-menu`, `?customizable=true\|false`, `?priced=true\|false`, `?q=`, `?excludeAllergens=milk,peanuts`, `?limit=1..200`, `?offset=0+`. |
| `GET /api/catalog/items/:itemId` | `CatalogItemDetail` with full nutrition (`defaultNutrition`), allergen source map, many-to-many `placements` (with per-location scraped price matches), `defaultSelections`, and customization `groups` & constraints. |
| `POST /api/catalog/calculate` | On-demand meal nutrition and allergen calculation for 1–30 items (`{ items: MealConfiguration[] }`). Returns per-item calculated nutrition, serving weight, active selections (with `divideEvenlyFactor`), combined `totals`, and allergen attribution. |
| `GET /api/catalog/coverage` | `CatalogCoverageReport` with aggregate location, station, unique food item, customizable meal, and price-matched item counts plus per-location breakdown. |

### Schema

`Timestamp` is UTC ISO 8601. `Date` is a Chicago calendar day in `YYYY-MM-DD` format. `Time` is a Chicago wall clock in 24-hour `HH:MM` format. `24:00` indicates end-of-day midnight. When closing time is earlier than opening time, the interval extends into the following day. The fields below are present unless marked optional.

```ts
type Source = { url: string; retrievedAt: Timestamp }
type Link = { url: string; label: string | null }
type SourceStatus = "fresh" | "stale" | "unavailable"
type Issue = { url: string; status: "stale" | "unavailable"; message: string }
type Interval = { type: string; open: Time; close: Time }
type Weekday = "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday"
type Exception = {
  date: Date; title: string; kind: "holiday" | "temporary"
  allClosed: boolean; notice: string | null; source: Source
}
type Availability = {
  open: boolean | null
  basis: "regular" | "temporary" | "holiday" | null
  date: Date; time: Time; timezone: "America/Chicago"; asOf: Timestamp
}
type DiningDataset = {
  source: string; timezone: "America/Chicago"; scheduleType: "regular"
  updatedAt: Timestamp; checkedAt: Timestamp; count: number; stale: boolean
  locations: Location[]
  temporarySchedules: (Exception & {
    locations: { id: string; name: string; building: string | null; hours: Interval[] }[]
  })[]
  nutritionix: Link | null; nutritionIndexSource: Source | null
  exceptionsUnavailable: boolean
  sources: { url: string; retrievedAt: Timestamp | null; status: SourceStatus }[]
  issues: Issue[]
}
type Location = {
  id: string; name: string; building: string | null; anchor: string | null
  description: string | null; images: string[] | null; page: string | null
  detailSource: Source | null
  hours: Record<Weekday, Interval[]> | null; hoursSource: Source | null
  hoursNotes: string | null
  mealRates: { service: string; diningBucks: string; guestRate: string }[] | null
  exceptions: (Exception & { hours: Interval[] })[] | null
  menus: Menu[] | null; menuLinks: Link[] | null; externalLinks: Link[] | null
  nutritionSources: Source[] | null; availability: Availability
}
type Dietary = {
  vegan: boolean | null; vegetarian: boolean | null; glutenFree: boolean | null
  halal: boolean | null; kosher: boolean | null
}
type Menu = Source & { title: string | null; items: MenuItem[] }
type MenuItem = {
  id: string; name: string; category: string; section: string | null; caption: string | null
  description: string | null; price: string | null; priceCents: number | null
  priceUnit: string | null; days: Weekday[] | null; rotation: string | null
  availabilityText: string | null
  allergens: string | null; dietary: Dietary; ingredients: string | null
  menuNutrition?: Record<Nutrient, number | null>
  menuNutritionMatch?: { method: "normalized" | "fuzzy" | "verified"; confidence: number }
  nutritionMatches: { url: string; itemId: string; rotation: string | null; method?: "normalized" | "fuzzy"; confidence?: number }[] | null
}
type Nutrient = "calories" | "fat" | "carbs" | "fiber" | "protein" | "sodium" | "sugar"
type NutritionDocument = Source & {
  source: string; updatedAt: Timestamp; title: string; count: number; items: NutritionItem[]
}
type NutritionItem = {
  id: string; name: string; category: string | null; rotation: string | null
  servingSize: string | null; nutrition: Record<Nutrient, number | null>
  dietary: Dietary; allergens: string | null; ingredients: string | null; source: string
}
type Coverage = {
  id: string; name: string; building: string | null
  description: boolean; images: number; regularHours: boolean
  temporaryDates: number; holidayDates: number
  menuItems: number; pricedItems: number; rotationItems: number; mealRates: number
  matchedItems: number; nutritionItems: number; nutrients: Record<Nutrient, number>
  servingSize: number; menuAllergens: number; nutritionAllergens: number
  ingredients: number; dietary: number; externalLinks: Link[] | null
}
```

`updatedAt` in the dining dataset is the weekly source's retrieval time. `checkedAt` marks the refresh attempt. `stale` on the dataset and location endpoints indicates a source issue anywhere in the dataset. See `sources` for individual source status. Serving size is the published text. Calories are kcal, sodium is mg, and other nutrients are grams. Menu prices preserve the source text. Exact USD prices also have integer cents, with a separate unit when TTU gives one. Variant or ambiguous prices retain their original text. A null value indicates unavailable or unconfirmed data. Empty hours arrays represent published closures.

Availability is calculated for each response from published schedules, with dated exceptions ahead of weekly hours. Opening is inclusive and closing is exclusive. A dated list that omits a location, an unavailable exception source without a cached copy, or missing weekly hours can produce `open: null`. This is a schedule estimate. Some special hours appear only in free-text notes. The Fall/Spring baseline has no machine-readable effective dates and should be checked against TTU during term transitions. `rotation` records TTU's rotation label. The source provides no verified calendar anchor to determine the active menu week.

Nutrition matching uses an exact normalized name within the corresponding dining location and filters out conflicting published rotation weeks. Multiple matching published records are returned as candidates. IDs inside menu and nutrition documents are scoped to the document and can change when TTU edits its rows. The API preserves published allergen wording and does not treat a blank allergen cell as an assurance of safety.

### Catalog & Calculator Schema

```ts
type NutrientValue = {
  amount: number | null;
  display: number | "< 1" | "< 5" | null; // FDA label rounding
  unit: string;
  dailyValuePercent: number | null;
}
type FullNutrition = Record<
  | "calories" | "fatCalories" | "fat" | "saturatedFat" | "transFat"
  | "polyunsaturatedFat" | "monounsaturatedFat" | "cholesterol" | "sodium"
  | "carbs" | "fiber" | "sugar" | "addedSugar" | "sugarAlcohol" | "protein"
  | "vitaminA" | "vitaminC" | "vitaminD" | "calcium" | "iron" | "potassium" | "caffeine",
  NutrientValue
>
type AllergenStatus = "contains" | "doesNotContain" | "unknown"
type AllergenReport = {
  fields: Record<string, { status: AllergenStatus; sources: string[] }>;
  contains: string[];
}
type ScrapedEnrichment = {
  diningLocationId: string; diningLocationName: string; menuUrl: string;
  scrapedItemId: string; scrapedName: string; section: string | null; category: string | null;
  description: string | null; price: string | null; priceCents: number | null; priceUnit: string | null;
  rotation: string | null; days: Weekday[] | null; availabilityText: string | null;
  match: { method: "normalized" | "section-normalized" | "prefix-normalized" | "fuzzy" | "verified"; confidence: number } | null;
}
type CatalogPlacement = {
  locationId: string; locationName: string; scope: "location" | "campus-wide";
  stationId: string | null; stationName: string | null;
  diningLocationIds: string[]; scrapedMatch: ScrapedEnrichment | null;
}
type CustomizationChoice = {
  modifierId: string; name: string; description: string | null; ingredientStatement: string | null;
  multiplier: number; effectiveMultiplier: number;
  maxQuantity: number | null; // null = unlimited (maxAmount === 0)
  isDefault: boolean; defaultQuantity: number; defaultServingSize: number; defaultServingWeightGrams: number | null;
  servingUnit: string | null; servingUnitQuantity: number | null; servingWeightGrams: number | null;
  allergens: AllergenReport; nutrition: FullNutrition; nutritionSummary: Record<Nutrient, number | null>;
}
type CustomizationGroup = {
  id: string; name: string; description: string | null;
  groupMultiplier: number; disallowUserChange: boolean;
  selectionMode: "single" | "multiple";
  maxSelections: number | null; // 1 for single, null for unlimited multiple, N for capped multiple
  divideEvenly: boolean; portionsEnabled: boolean;
  portions: { id: string; name: string; multiplier: number; isDefault: boolean }[];
  choices: CustomizationChoice[];
}
type CatalogItemDetail = {
  id: string; source: "nutritionix" | "ttu-menu"; recordKind: "item" | "modifier" | "scraped-menu-item";
  name: string; slug: string | null; description: string | null; ingredientStatement: string | null;
  categoryId: string | null; templateId: string | null;
  customizationType: "dynamic" | "hybrid" | "static"; isCustomizable: boolean;
  servingUnit: string | null; servingUnitQuantity: number | null; servingWeightGrams: number | null;
  defaultNutrition: FullNutrition | null; nutritionSummary: Record<Nutrient, number | null> | null;
  allergens: AllergenReport | null; allergensText?: string | null; dietary: Dietary | null;
  defaultSelections: {
    modifierId: string; groupId: string | null; name: string; quantity: number;
    servingSize: number; servingWeightGrams: number | null; locked: boolean; ingredientStatement: string | null;
  }[];
  groups: CustomizationGroup[];
  placements: CatalogPlacement[];
  price: string | null; priceCents: number | null; priceUnit: string | null;
  priceRange: { minCents: number; maxCents: number } | null;
}
type CalculateRequest = {
  items: {
    itemId: string;
    servings?: number; // > 0 and <= 20, default 1
    groups?: {
      groupId: string;
      choices: { modifierId: string; quantity?: number; portionId?: string }[];
    }[];
  }[];
}
```

#### Customization calculation rules

Each selected modifier contributes `divideEvenlyFactor * groupMultiplier * choice.multiplier * servingSize * quantity * modifier.nutrition[field]`, summed across all active modifiers and scaled by `servings`:

- **Group overrides**: Omitted groups retain the item's `defaultSelections`. Supplying a group replaces that group's selections (`choices: []` clears it). Locked groups (`disallowUserChange: true`) forbid adding non-default ingredients while still allowing default removal or default quantity adjustment (matching `hybrid` and `dynamic` review behavior).
- **Selection limits**: `selectionMode: "single"` (`multipleSelect === 0`) allows at most 1 choice; `selectionMode: "multiple"` allows unlimited choices when `maxSelections === null` (`multipleSelect === 1`) or up to `maxSelections` when `multipleSelect > 1`.
- **Quantities & portions**: `maxQuantity === null` (`maxAmount === 0`) permits up to 100 units; otherwise `quantity <= maxQuantity`. When `portionsEnabled: true`, pass `portionId` from the group's active `portions` to scale by `portion.multiplier`.
- **Shared portions (`divideEvenly`)**: When `divideEvenly: true` and more than one choice is selected in that group, each choice's `divideEvenlyFactor` is `1 / sum(selected.quantity)`.
- **Allergens**: For `dynamic` and `hybrid` items, allergen presence is computed from all currently active modifiers with ingredient-level source attribution (`sources`). For `static` items, allergen presence comes directly from the item record.

## Sources and collection scope

- [TTU Hospitality Services](https://www.depts.ttu.edu/hospitality/index.php) supplies the directory, location detail pages and their linked restaurant menus.
- [TTU Fall & Spring Dining Hours](https://www.depts.ttu.edu/hospitality/dining_hours.php) supplies weekly intervals. [TTU Temporary Dining Hours](https://www.depts.ttu.edu/hospitality/Dining-Hours-Temporary.php) supplies published dated schedules such as Thanksgiving and finals. Other channels and inactive seasonal pages are outside the active schedule calculation.
- [TTU Smart Choices](https://www.depts.ttu.edu/hospitality/smartchoices/nutrition.php) links structured campus nutrition tables and external national-brand calculators. Seasonal Soups remains a campus-wide nutrition document. It has no verified individual dining-location assignment.
- TTU embeds the [Nutritionix calculator](https://restaurant.nutritionix.com/texas-tech-university/landing). The API publishes this reference and TTU's national-brand links. Nutritionix requires application credentials and restricts scheduled server requests and caching without written agreement, so its data is outside the automated collector. Brand links may show general chain data and may vary by market. [Nutritionix authentication](https://developer.nutritionix.com/docs/v2/authentication) · [Nutritionix API terms](https://developer.nutritionix.com/signup).

The parsers validate required headings, table shapes, weekday coverage and date/time values. Structure errors appear in `issues` and keep the previous source document available. Saved TTU HTML excerpts exercise parsers and cached fallback without fetching live URLs in tests.
