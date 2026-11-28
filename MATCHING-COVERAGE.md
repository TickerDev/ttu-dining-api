# Menu-to-nutrition matching coverage

Baseline: public API snapshot at 2026-11-28T17:30:50.453Z. After: local replay of the new matcher against the exact same public inputs. This is not a production deployment result.

- Before: **38 / 796** menu rows linked (4.77%). After: **39 / 796** (4.90%). The new normalized match is Fresh Plate’s Beef & Broccoli Stir-Fry for Week 3. All 38 prior links were retained.
- The **401** nutrition rows come from six public TTU tables: 328 Fresh Plate rows, 40 The Corner rows, and 33 campus-wide seasonal soup rows. The Corner has no scraped menu rows. The soup document is campus-scoped and its records are not assigned to arbitrary individual locations.
- The separately reported **576** rows came from the private export; a prior local inspection counted 554 active rows. The live API snapshot had zero inline `menuNutrition` rows. The old private matcher was previously measured locally at 12 rows matched across three locations. That number was not part of the 38 public links or the 401 public rows.
- Direct private after-coverage is unknown. The local export was removed and Cloudflare authentication was unavailable, so the new private matcher was exercised with synthetic inputs only. The live API does not reveal whether a zero count resulted from deployment or ingestion state. The old implementation ignored tags, allowed only one mapped category/location per item, and required compact-key equality. Those are code limitations, not measured contributions to the private match gap.

## Public results by location

| Location | Menu rows | Before | After | Unmatched | Unmatched reasons |
| --- | ---: | ---: | ---: | ---: | --- |
| 23 at Sneed | 85 | 0 | 0 | 85 | no-source-at-location (85) |
| Boar's Head® Deli | 13 | 0 | 0 | 13 | no-source-at-location (13) |
| The Break | 10 | 0 | 0 | 10 | no-source-at-location (10) |
| Burkhart Cafe | 17 | 0 | 0 | 17 | no-source-at-location (17) |
| Chick-fil-A® | 0 | 0 | 0 | 0 | — |
| Chick-fil-A® | 0 | 0 | 0 | 0 | — |
| Chick-fil-A® | 0 | 0 | 0 | 0 | — |
| The Commons | 109 | 0 | 0 | 109 | no-source-at-location (109) |
| Day Break Coffee Roasters® | 0 | 0 | 0 | 0 | — |
| Einstein Bros® Bagels | 0 | 0 | 0 | 0 | — |
| Einstein Bros® Bagels | 0 | 0 | 0 | 0 | — |
| Fazoli's® | 0 | 0 | 0 | 0 | — |
| The Fresh Plate | 122 | 38 | 39 | 83 | ambiguous-match (6), no-name-match (76), rotation-conflict (1) |
| GhostRider | 73 | 0 | 0 | 73 | no-source-at-location (73) |
| The Market | 163 | 0 | 0 | 163 | no-source-at-location (163) |
| Ol'Red's | 84 | 0 | 0 | 84 | no-source-at-location (84) |
| Pizza Hut® | 0 | 0 | 0 | 0 | — |
| Raider Exchange | 49 | 0 | 0 | 49 | no-source-at-location (49) |
| Raider Pit BBQ | 23 | 0 | 0 | 23 | no-source-at-location (23) |
| Sam's Express | 0 | 0 | 0 | 0 | — |
| Sam's Express | 0 | 0 | 0 | 0 | — |
| Sam's Place | 48 | 0 | 0 | 48 | no-source-at-location (48) |
| Starbucks® | 0 | 0 | 0 | 0 | — |
| Starbucks® | 0 | 0 | 0 | 0 | — |
| SUB To Go | 0 | 0 | 0 | 0 | — |
| The Corner | 0 | 0 | 0 | 0 | — |
| **Total** | **796** | **38** | **39** | **757** | no-source-at-location (674), ambiguous-match (6), no-name-match (76), rotation-conflict (1) |

`no-source-at-location` means there was no scoped public nutrition document. `no-name-match` means the published names lacked an eligible identity match, which may reflect naming differences, absent recipes, or deliberate rejection of distinct variants. `ambiguous-match` means multiple candidates remained. `rotation-conflict` means the matching names belonged to incompatible published weeks. The [row-level report](MATCHING-UNMATCHED.csv) lists each unmatched public menu item and the reason.
