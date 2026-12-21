# String ids and the fresh database

Every table uses a string `id`, so two devices can add rows without clashing when they sync (Dexie Cloud does not allow auto-increment keys).

## The convention

- **Your own rows** get a random id from `newId()` (`src/lib/ids.ts`). The database does this for you: a row added without an `id` is given one by the `creating` hook in `src/db.ts`.
- **Rows that ship with the app** (foods, starter recipes, bases, remixes, plates) get a stable id, the same on every device. Foods use `seedId('ing', name)`, such as `ing:chicken-thigh`. Recipes use their own `seedId` (`themealdb:53039`, `base:taco-mince`). Seeding twice, or on a second device, writes the same rows instead of copies.
- Every synced table has an `updatedAt` (ms). The database sets it on each add and change, and a restored backup keeps the value it was saved with. Sync uses it to settle conflicts: the latest write wins.
- `Settings` is the one row with the id `'settings'`.
- Route parameters are already strings. Never wrap an id in `Number()`, and use `id != null` rather than a truthiness test.
- A new table: give it `id` as its primary key, `updatedAt?: number` in its type, and an entry in `SYNCED_TABLES` in `src/db.ts`.

## The fresh database

Dexie cannot change a primary key in an upgrade, so the app now opens a database called `meal-planner-2` with a single schema version. The old `meal-planner` database is left alone. Settings → Your data shows a note with a button to delete it, while it still exists.

## What was removed

- The `mealPlan` and `trips` tables, `migrateV4.ts` and `legacyMeals.ts`: nothing in the current app used them. `plan.ts` keeps only what shopping and restocking still need (`byDateThenSlot`, `CookSession`, `foodsTitle`, `foodsAsRecipe`).
- The fix-up passes that patched installs from earlier releases (`seedFixes.ts` and the upgrade steps in `seedRecipes.ts`). The seed files already hold the corrected data, so a fresh install needs none of them.
- Backups made before this change (format 5 and earlier) cannot be restored; the app says so. The backup format is now version 6.

## Things that behave differently

- Tables read in id order, not insertion order. Where the order mattered it is now explicit: tied sorts use `id.localeCompare`, and the "serve with rice" hint picks foods in the order of its own list, so "rice" is always white rice.
