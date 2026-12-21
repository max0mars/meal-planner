# Time foundation

The data layer for time planning. Everything else (the Now/Next card, the daily plan, routines, the kiosk) reads one timeline made of the same kind of block. Code lives in `src/time/`.

## Blocks

`TimeBlock` (`src/time/types.ts`): `id`, `title`, `kind` (`event | task | routine | meal | free`), `start` (epoch ms), `durationMin`, optional `actualStart` / `actualEnd`, `done`, `skipped`, `location` (`office | remote`), `source` (`local | google | meal`), `externalId` (Google), `routineId`, `updatedAt`.

- Stored in the `blocks` table (database version 2). Ids are string UUIDs from `newId()`.
- **Meal blocks are derived and never stored** (`mealBlocks.ts`): meals you logged (shown as done, 20 minutes) and batch cooks you planned for a day (at your dinner time, as long as the recipe takes, linking to `/cook`). A batch with no day ("whenever") is not on the timeline.
- `skipped` leaves a block off the day without counting it as done. Free-time blocks, done blocks and skipped blocks are never "current" or "next".

## Helpers (`blocks.ts`, `workHours.ts`)

- `currentBlock(blocks, now)`: the block that has started and not ended; when several fit, the one that began last. A block you started yourself (it has an `actualStart`) stays current after its end until you finish it.
- `nextBlock(blocks, now, current)`, `remainingMs` (negative once over), `startsInMs`, `overlaps` (back to back is not an overlap), `sortBlocks`.
- `dayBounds(date)` uses local midnight to local midnight, so a 23 or 25 hour day is measured right. `blocksOnDay` includes a block that crosses midnight on both days.
- Work hours are a setting (`Settings.workHours`, by weekday, default Monday to Friday 09:00 to 17:00, with an optional office/remote tag per weekday). They shade the timeline and bound where tasks are planned; they are not blocks. `workWindow`, `isWorkTime`, `outsideWork`.

## Editing (`blockEdit.ts`)

`addBlock`, `moveBlock`, `resizeBlock`, `extendBlock`, `completeBlock`, `skipBlock`, `deleteBlock`. Each returns `{ id, undo }`. Undo writes the old row back; it is stamped as a new change, which is what lets sync carry it to other devices.

## Reading the timeline (`useTimeline.ts`)

`useTimeline(date)` returns `{ blocks, current, next, now }` (or null while loading). `useNow()` ticks at the start of each minute and when a sleeping tab comes back, so countdowns need no reload.

## Backups

`blocks` is part of the backup. A backup saved before blocks existed restores with none.
