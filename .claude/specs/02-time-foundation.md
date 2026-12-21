# Spec: Time Foundation (data model and module skeleton)

## Status: Pending implementation

---

## Overview

Add the data layer for time planning: a `blocks` table, a work-hours setting, and a `src/time/` module that the later specs build on. No UI beyond a minimal debug-free hook; this spec makes later specs possible.

---

## Motivation

Time blindness and "what's next" both need a single, queryable timeline of things that happen at specific times. Meals, work, routines and tasks must live in the same shape so one Now/Next card can read them all. Putting this in its own module and tables keeps the meal code untouched.

---

## Scope

### In Scope
- `TimeBlock` type and Dexie `blocks` table (new schema version).
- Work-hours settings: weekday start/end (default 09:00–17:00 Mon–Fri) and per-day location tag (`office` | `remote` | unset).
- Pure helpers: which block is current/next at a given instant, time remaining, overlap detection.
- A `useTimeline(date)` hook returning the day's blocks, the current block and the next block, live-updating each minute.
- Backup/restore (`src/lib/backup.ts`) includes the new table.
- Meals appear on the timeline as derived (read-only) blocks from `MealLog`/batches, not copied.

### Out of Scope
- Any new screens (spec 03 and 04).
- Sync and calendar (specs 06, 07).
- Alerts and sounds (spec 08).

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/time/types.ts` | `TimeBlock`, `BlockKind`, `WorkDay` types |
| `src/time/blocks.ts` | Pure functions: `currentBlock`, `nextBlock`, `remainingMs`, `overlaps`, `sortBlocks` |
| `src/time/blocks.test.ts` | Unit tests for the above, including midnight, overlap, and back-to-back blocks |
| `src/time/blockEdit.ts` | Add, move, resize, complete, delete block (mirrors `kitchenEdit.ts` style, with undo) |
| `src/time/useTimeline.ts` | Live hook: blocks for a day plus current/next |
| `src/time/workHours.ts` | Default work hours and `isWorkTime(date)` |
| `src/time/mealBlocks.ts` | Derive read-only blocks from planned/logged meals |
| `src/time/foundation.test.tsx` | Dexie round-trip and hook test |

### Files to Modify

| File | Changes |
|------|---------|
| `src/db.ts` | New `blocks` table added to the schema from spec 01 |
| `src/types.ts` | `Settings` gains optional `workHours` |
| `src/lib/backup.ts` | Export and import `blocks` |
| `src/backup.test.tsx` | Cover blocks round-trip |

### Interfaces / Contracts

```ts
type BlockKind = 'event' | 'task' | 'routine' | 'meal' | 'free'
interface TimeBlock {
  id: string                 // uuid
  title: string
  kind: BlockKind
  start: number              // epoch ms
  durationMin: number        // the estimate
  actualStart?: number       // spec 09 learns from these
  actualEnd?: number
  done?: boolean
  location?: 'office' | 'remote'
  source: 'local' | 'google' | 'meal' // meal blocks are derived, never stored
  externalId?: string        // Google event id (spec 07)
  routineId?: string         // spec 05
  updatedAt: number          // needed by sync (spec 06)
}
```

Use string UUIDs from `newId()` (spec 01), the convention for the whole app. Dexie Cloud (spec 06) requires string primary keys.

### Dependencies

Spec 01 (string ids, fresh schema). Existing Dexie 4 database in `src/db.ts`. No new packages.

---

## Definition of Done

- [ ] `blocks` table exists in the schema and the database opens cleanly on a fresh install
- [ ] Helpers handle overlap, back-to-back, midnight-crossing and zero-block days
- [ ] `useTimeline` re-evaluates each minute without a reload
- [ ] Backups include blocks
- [ ] Meal blocks are derived and never written to the `blocks` table
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Schema change breaks the database open | Covered by the Dexie round-trip test; there is no live data to protect |
| Block `kind` list proves wrong | Keep it a string union in one place; adding a kind is a one-line change |
| Work hours as a background vs a block (open question) | Assumed: work hours are a setting that shades the timeline, not a block. Tasks are planned inside them. Revisit after using spec 03 |

---

## Tasks

- [ ] 1. Define `TimeBlock` and related types (`src/time/types.ts`)
- [ ] 2. Pure block helpers with tests (`blocks.ts`, `blocks.test.ts`)
- [ ] 3. Work-hours defaults and `isWorkTime` (`workHours.ts`, `types.ts` settings field)
- [ ] 4. Dexie `blocks` table and table to the schema (`db.ts`)
- [ ] 5. Block edit functions with undo (`blockEdit.ts`)
- [ ] 6. Derived meal blocks (`mealBlocks.ts`)
- [ ] 7. `useTimeline` hook and Dexie round-trip test (`useTimeline.ts`, `foundation.test.tsx`)
- [ ] 8. Backup export/import for blocks (`backup.ts`, `backup.test.tsx`)
