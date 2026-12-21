# Capture inbox and routines

Remembering is the third core problem, so capture takes seconds with no categorising, and everything captured resurfaces when you plan.

## Capture

- A light-bulb button sits bottom-left on every screen (not while cooking a batch or on the wall display). One field; Enter saves and closes. A short "Captured. Undo" note follows. An empty capture saves nothing.
- Items live in the `inbox` table (`InboxItem`: `text`, `createdAt`, `status` of `open | planned | dropped`, and `later`). Database version 3.
- **Inbox page** (`/inbox`, linked from Settings and from the capture sheet): **Add to my day** asks how long and puts the item in the first free gap from now, or tomorrow if today is full (`placeInboxItem`, using the same placement as the plan); **Later** keeps it out of the way (a "Later" group, not offered when planning); **Drop** lets it go. Each can be undone. There are no counts in red and nothing is overdue.
- Open items you have not put off appear in the plan's flexible step under "From your inbox" and are marked planned when scheduled.

## Routines

- `Routine` (`routines` table): `title`, `durationMin`, `kind`, either `days` (weekdays, 0 is Sunday) or `everyNDays` counted from `anchor`, an optional `time`, and `active`. No days and no interval means every day.
- Due dates are worked out from dates, not hours, so the clocks changing never moves a day (`isDueOn`, `routinesDueOn` in `src/time/routines.ts`).
- Routines **with a set time** get their block made when a day is first opened (the Now card for today, the plan for any day): `materialiseRoutines(date)`. The block id is `routine:<routineId>:<date>`, so it is made once however many times it runs, even at once, and a block you skipped is never brought back.
- Routines **with no set time** are offered in the plan under "Routines for the day" and saved with the same id.
- **Skipping today** uses the card's Skip button (or `skipRoutineToday`): that day's block is marked skipped; the schedule is untouched, and the next due day is made as normal.
- Routines page (`/routines`, linked from Settings): add, edit, switch on or off, delete.

Both tables are in backups (a backup without them restores them empty).
