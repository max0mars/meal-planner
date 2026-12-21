# Spec: String Ids Across the App (clean schema)

## Status: Pending implementation

---

## Overview

Replace auto-increment numeric primary keys with string UUIDs in every table, using a fresh database, so the app is ready for Dexie Cloud sync without ever migrating live data.

---

## Motivation

Dexie Cloud does not support auto-increment keys, since two devices would generate colliding ids. There is no real user data yet, so the cheapest time to change this is now, before the time-planning tables are built on top. Doing it first means one key convention for the whole app and no second migration.

---

## Scope

### In Scope
- Every table that uses `++id` gets a string `id` generated client-side (`crypto.randomUUID()`), including the foreign-key fields that point at them (`ingredientId`, `recipeId`, `batchId`, and so on).
- A fresh Dexie database (new database name) with one clean schema version, because Dexie cannot change a primary key in an upgrade. The old database is left untouched, and a note in Settings offers to delete it.
- Audit and removal of tables and code that exist only for old-format backups, but only those the audit confirms are unused by current features. `leftovers` is in active use by the kitchen and Now pages and must stay.
- Seed data (ingredients, recipes, bases) assigned stable string ids so re-seeding is idempotent and cross-device safe.
- `updatedAt` on every synced table (needed for sync conflict handling in spec 06).
- Backup format bumped to a new version with string ids.
- All existing tests updated and passing.

### Out of Scope
- Sync itself (spec 06).
- Any time-planning tables (spec 02 onwards).
- Importing old numeric-id backups (see Open Questions).

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/lib/ids.ts` | `newId()` and `seedId(kind, key)` for deterministic seed ids |
| `src/lib/ids.test.ts` | Uniqueness and determinism tests |
| `docs/ids.md` | Short note on the id convention for future tables |

### Files to Modify

| File | Changes |
|------|---------|
| `src/db.ts` | New database name, single schema version, string keys, `updatedAt` indexes; remove the v1 to v4 chain |
| `src/types.ts` | All `id` and `*Id` fields become `string`; add `updatedAt` |
| `src/lib/seed.ts`, `seedBases.ts`, `seedRecipes.ts`, `seedFixes.ts`, `src/data/*.json` | Deterministic string ids; recipes reference ingredient ids by seed key |
| `src/lib/backup.ts`, `src/backup.test.tsx` | New backup version, string ids |
| `src/lib/migrateV4.ts`, `migrateV4.test.ts`, `legacyMeals.ts`, `legacyMeals.test.ts` | Remove only if the audit confirms nothing in current features needs them |
| All files in `src/lib/`, `src/pages/`, `src/components/` that create rows or pass ids | Stop relying on numeric auto-ids; type changes follow the compiler |
| All `*.test.ts(x)` | Fixtures and assertions use string ids |

### Interfaces / Contracts

```ts
newId(): string                          // crypto.randomUUID()
seedId(kind: string, key: string): string // stable, e.g. 'ing:chicken-thigh'
```

Every `add()` call must supply an `id`. A helper wrapper or lint check should prevent forgetting.

### Dependencies

None. This is the first spec. Run the TypeScript compiler (`tsc -b`) as the main safety net: changing the types first will surface every affected line.

---

## Definition of Done

- [ ] No table uses `++id` and no code assumes numeric ids
- [ ] `tsc -b` is clean
- [ ] The full existing test suite passes with string ids
- [ ] A fresh install seeds correctly, and seeding twice creates no duplicates
- [ ] Barcode, receipt, cook, shop and Now flows work manually on the new database
- [ ] Backup and restore round-trip with the new format
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Large mechanical refactor introduces subtle bugs (for example `id: 0` or falsy checks like `if (id)`, which were safe with numbers starting at 1 but behave differently with strings and empty strings) | Let the compiler drive; grep for truthiness checks on ids; rely on the existing flow tests |
| Route params are already strings, so some parsing code (`Number(params.id)`) now breaks silently | Audit every `useParams` use |
| Dexie cannot change primary keys in place | Use a new database name, not an upgrade |
| Open question: do you need old backups to import? | Assumed no, since there is no real data. If you want it, add an import shim that remaps numeric ids. Say so before task 6 |
| Unused-table audit removes something needed | Delete only tables with zero references outside migration code and tests; keep when in doubt |

---

## Tasks

- [x] 1. Audit: list every table, id field, foreign key, `useParams` id use, and legacy-only code; record findings at the end of this spec
- [ ] 2. Add `ids.ts` helpers with tests
- [ ] 3. Change types and `db.ts` to a fresh string-keyed schema (`types.ts`, `db.ts`)
- [ ] 4. Update seeding to deterministic ids (`seed*.ts`, `src/data/*.json`)
- [ ] 5. Fix row creation and id handling in `src/lib/` modules
- [ ] 6. Fix pages and components, including route params (`src/pages/`, `src/components/`)
- [ ] 7. Backup format and legacy-code removal (`backup.ts`, `migrateV4.ts`, `legacyMeals.ts`)
- [ ] 8. Update all tests and get the suite green
- [ ] 9. Manual pass through the main flows on a fresh database

---

## Audit Findings (task 1)

**Tables and keys** (`src/db.ts`)

| Table | Key today | Used by current features? | Plan |
|-------|-----------|---------------------------|------|
| `ingredients` | `++id` | Yes | String id; seed rows get deterministic ids |
| `pantryItems` | `++id` | Yes | String id; `ingredientId` becomes string |
| `recipes` | `++id` | Yes; already has a `seedId` string for shipped recipes | String id; reuse `seedId` as the deterministic id for seed recipes |
| `leftovers` | `++id` | Yes (`kitchenEdit`, `useKitchen`, `Kitchen`) | Keep; `recipeId` and `batchId` become strings |
| `mealLogs` | `++id` | Yes | Keep; `recipeId`, `leftoverId`, and the `usedPortions[].id` inside the record become strings |
| `batches` | `++id` | Yes | Keep; `recipeId` becomes string |
| `shopRuns` | `++id` | Yes | Keep; `items[].ingredientId` and `batchId` become strings |
| `staples` | `ingredientId` | Yes | Key becomes a string |
| `tagSensitivities` | `tag` (string) | Yes | No change |
| `settings` | fixed `1` | Yes | No change, since there is one row |
| `trips` | `++id` | **No references outside types, db and backup** | Remove table and `Trip` type |
| `mealPlan` | `++id` | Only legacy code: `legacyMeals.ts`, `migrateV4.ts`, `backup.ts`, and one line in `seedRecipes.ts:162` | Remove, along with `legacyMeals`, `migrateV4`, `main.tsx` call, and `foundation.test.ts` upgrade test. Decide the `seedRecipes.ts:162` dessert-removal helper in task 4 (see below) |

**Types with numeric ids** (`src/types.ts`): `Ingredient`, `PantryItem`, `RecipeIngredient.ingredientId` (and `anyOf` list), `Recipe` (`id`, `baseRecipeId`), `Leftover` (`id`, `recipeId`, `batchId`), `MealLog` (`id`, `recipeId`, `leftoverId`, `usedPortions[].id`), `Batch` (`id`, `recipeId`), `Staple`, `ShopRunItem`, `ShopRun`, `UsedPantry`, `Ingredient.usdaId` (external USDA id, which stays a number).

**`src/lib/plan.ts` is only partly legacy.** `shopping.ts` still imports `byDateThenSlot`, `foodsAsRecipe`, `foodsTitle` and `CookSession`; `batch.ts` and `restock.ts` import `CookSession`. The `MealPlanEntry` type goes with the `mealPlan` table, so plan.ts must be trimmed, not deleted, and each import re-checked.

**Places that will break silently (no compiler error)**
- `pages/RecipeDetail.tsx:32` `Number(id)` and `pages/RecipeEditor.tsx:12` `Number(id)`. Both turn a string id into `NaN`.
- `components/FoodChoice.tsx:43` `Number(e.target.value)` for a food picker.
- `pages/CookMode.tsx:17` reads `useParams().id`; check how it is converted.
- Four tiebreak sorts using `(a.id ?? 0) - (b.id ?? 0)` in `lib/batch.ts:77`, `lib/pantry.ts:72`, `lib/portions.ts:50`, `pages/Kitchen.tsx:76`. These become string subtraction and give `NaN`. Replace with a stable key, such as a `createdAt` timestamp (add where missing) or `localeCompare`.
- `components/RecipeForm.tsx:186` `initial?.id != null` and the `as number` casts on `.add()` results (`AddFoodSheet.tsx:99`). With string ids, rows must be given an `id` before `add`.
- About 82 non-null assertions `id!` that exist because `id` is optional on unsaved rows. They compile either way but each one marks a place that assumes an id exists.
- Also ~34 `.add` / `bulkAdd` call sites that need an id supplied.

**Seed data**
- `seed.ts:31` bulk-adds ingredients with no stable key; ingredients need a deterministic id (derive from name).
- `seedBases.ts:73` and `seedRecipes.ts:244` bulk-add recipes; each has a `seedId` already.
- `seedRecipes.ts` and `seedFixes.ts` contain fix-up passes that patch *existing installs* (`removeBaselineDesserts`, `refreshFromSources`, ingredient-link repairs). On a fresh database they are largely unnecessary. Candidates to delete in task 4, but they also make seeding re-runnable on a second device, so keep any that do that job.
- Recipe lines reference ingredients by numeric id, so the seed JSON and seed code must map to deterministic ingredient ids.

**Backup** (`lib/backup.ts`) lists `mealPlan` and imports `migrateToV4`; both go. Format version bumps.

**Conclusion:** the work is large but mechanical. Changing the types first lets the compiler list most affected lines. The silent cases above need a manual pass (task 5 and 6).
