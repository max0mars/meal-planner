# Capture inbox and routines

Remembering is the third core problem, so capture takes seconds with no categorising, and everything captured resurfaces when you plan.

## Capture

- A light-bulb button sits bottom-left on the food and settings screens. Today and Week have their own **Add**, where "Just keep the thought" does the same. An empty capture saves nothing.
- Items live in the `inbox` table (`InboxItem`: `text`, `createdAt`, `status` of `open | planned | dropped`, and `later`).
- **Inbox page** (`/inbox`, from Settings): **Add to my day** opens the usual Add sheet with the name filled in; **Later** keeps it out of the way; **Drop** lets it go. Each can be undone.
- Open items you have not put off are offered as tiles in the Add sheet.

## Routines

- `Routine` (`routines` table): `title`, `durationMin`, `kind`, either `days` (weekdays, 0 is Sunday) or `everyNDays` counted from `anchor`, an exact `time` or a `part` of the day, `important`, and `active`. No days and no interval means every day.
- Due dates are worked out from dates, not hours, so the clocks changing never moves a day (`isDueOn` in `src/time/routines.ts`).
- A routine with a time or a part of the day **shows on every day it is due, with nothing stored** (`buildDay.ts`), so it is the same on every screen. Starting, finishing, skipping or changing one saves a block for that day only, with the id `routine:<routineId>:<date>`.
- A routine with neither is offered as a tile when you add things.
- Routines page (`/routines`, from Settings): add, edit, switch on or off, delete.

Both tables are in backups.
