# TTU Dining Food Catalog Coverage Report

Catalog generated from the private Nutritionix dataset (2026-11-06T20:13:32+00:00) enriched with the TTU Hospitality scraped snapshot (2026-11-27T17:51:48.633Z).
All counts below are aggregate metrics only; no private raw dataset records or internal credentials are included.

## Summary

| Metric | Count |
| --- | ---: |
| Catalog locations (total) | 12 |
| Nutritionix dining locations | 9 |
| Campus-wide collections | 3 |
| Scraped-only locations with menus | 0 |
| Total stations & sections | 184 |
| Nutritionix stations (from `tags[].children`) | 67 |
| Preserved scraped-only menu sections | 117 |
| Unique food items (total) | 1199 |
| Nutritionix food items (in `tags` hierarchy) | 578 |
| — Nutritionix menu items | 527 |
| — Nutritionix modifier items (e.g., fountain beverages) | 51 |
| Preserved scraped-only TTU menu items | 621 |
| Multi-location (many-to-many) food items | 86 |
| Customizable meals (total) | 419 |
| — Dynamic (editable customization groups) | 324 |
| — Hybrid (multi-ingredient customizable defaults) | 95 |
| Static Nutritionix items | 159 |
| Price-matched Nutritionix items (unique) | 123 |
| Priced scraped-only TTU menu items | 502 |
| Total priced catalog items | 625 |
| Active Nutritionix items not linked to any tag | 27 |
| Unlinked TTU locations without scraped menus | 13 |

## Breakdown by catalog location

| Location | Scope | Linked TTU dining IDs | Stations (Nix / Scraped) | Direct items | Unique items (Nix / Scraped) | Customizable | Price-matched (Nix / Scraped) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Raider Exchange | location | `raider-exchange-west-village` | 14 (6 / 8) | 1 | 84 (53 / 31) | 50 | 48 (18 / 30) |
| The Market | location | `the-market-stangel-murdough-hall` | 37 (10 / 27) | 0 | 256 (122 / 134) | 85 | 164 (30 / 134) |
| The Commons | location | `the-commons-talkington-hall` | 25 (8 / 17) | 0 | 184 (108 / 76) | 83 | 109 (33 / 76) |
| Student Union Building | location | `sams-place-student-union-building`, `raider-pit-bbq-student-union-building`, `the-break-student-union-building`, `boars-head-deli-student-union-building`, `sub-to-go-student-union-building` | 20 (6 / 14) | 0 | 128 (63 / 65) | 48 | 93 (28 / 65) |
| Ol' Red's | location | `olreds-wiggins-complex` | 25 (9 / 16) | 1 | 162 (107 / 55) | 91 | 84 (29 / 55) |
| Sneed | location | `23-at-sneed-sneed-hall` | 25 (7 / 18) | 0 | 128 (59 / 69) | 49 | 85 (16 / 69) |
| Ghost Rider @ Murray Hall | location | `ghostrider-murray-hall` | 16 (7 / 9) | 0 | 110 (52 / 58) | 48 | 73 (15 / 58) |
| Fresh Plate | location | `the-fresh-plate-wall-gates-hall` | 9 (3 / 6) | 7 | 174 (56 / 118) | 35 | 0 (0 / 0) |
| Burkhart Cafe | location | `burkhart-cafe-burkhart-center` | 4 (2 / 2) | 0 | 24 (9 / 15) | 9 | 17 (2 / 15) |
| Campus Wide - Grab & Go Items | campus-wide | — | 4 (4 / 0) | 1 | 64 (64 / 0) | 58 | 0 (0 / 0) |
| Campus Wide - Fountain Beverages | campus-wide | — | 3 (3 / 0) | 0 | 51 (51 / 0) | 0 | 0 (0 / 0) |
| Campus Wide - Coffee | campus-wide | — | 2 (2 / 0) | 0 | 20 (20 / 0) | 20 | 0 (0 / 0) |

## Notes

- Location and station hierarchies are constructed directly from Nutritionix `tags` and `tags[].children` (decoding HTML entities and preserving `inmOrder`).
- Many-to-many relationships are preserved: a food item appearing across multiple dining locations carries all location/station placements and per-location scraped price matches.
- Customization combinations are never pre-generated; the catalog exposes group selection rules (`single` vs `multiple`, `maxSelections`, `maxQuantity`, `divideEvenly`, `portions`, `disallowUserChange`) and evaluates nutrition and allergens on demand via `POST /api/catalog/calculate`.
- Scraped TTU menu items that do not match a Nutritionix record remain preserved in the catalog under their dining location and section, independent of current daily availability or rotation week.
- Unlinked TTU dining locations with zero scraped menu items (e.g., national chains like Chick-fil-A, Starbucks, Einstein Bros, Pizza Hut, Fazoli's, Sam's Express, Day Break, SUB To Go, and The Corner) remain available on `/api/dining` with their hours, availability, and external links.
