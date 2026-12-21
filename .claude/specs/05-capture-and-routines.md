# Spec: Capture Inbox and Routines

## Status: Pending implementation

---

## Overview

An always-reachable one-field capture button for stray thoughts, an inbox that feeds the daily plan, and recurring routines (medication, chores, bills) that generate blocks automatically.

---

## Motivation

Remembering is the third core problem. Capture must take seconds with no categorising, and anything captured must resurface in the plan, otherwise the inbox becomes a graveyard. Routines remove the need to remember repeating things at all.

---

## Scope

### In Scope
- `InboxItem` table (text, createdAt, status: open or planned or dropped).
- Floating capture button on every page opening a one-field sheet; Enter saves and closes.
- Inbox list with "Add to my day" (opens duration pick, places via spec 04), "Later", "Drop".
- Inbox items appear as a source in the Plan Day flexible step.
- Routines: title, duration, days of week or interval, time-of-day (fixed time, or "after X" later), kind. A generator creates that day's routine blocks when the day is first opened or planned. Idempotent.
- Routine skip for today without affecting the schedule.

### Out of Scope
- Voice capture, share-target capture (possible later).
- Natural-language date parsing.

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/time/inbox.ts` | Add, plan, drop inbox items |
| `src/time/routines.ts` | `routinesDueOn(date)` pure function and `materialiseRoutines(date)` |
| `src/time/routines.test.ts` | Weekday, interval, DST, idempotency |
| `src/time/CaptureButton.tsx` | Floating button and sheet |
| `src/pages/Inbox.tsx` | Inbox list |
| `src/pages/Routines.tsx` | Routine editor |
| `src/captureFlow.test.tsx` | Capture to plan flow |

### Files to Modify

| File | Changes |
|------|---------|
| `src/db.ts` | `inbox` and `routines` tables (added to the schema), string UUID keys |
| `src/types.ts` | Types for both |
| `src/App.tsx` | Mount `CaptureButton`, add `/inbox`, `/routines` routes |
| `src/pages/PlanDay.tsx` | Inbox as a task source |
| `src/lib/backup.ts` | Include new tables |

### Interfaces / Contracts

```ts
interface InboxItem { id: string; text: string; createdAt: number; status: 'open'|'planned'|'dropped'; updatedAt: number }
interface Routine { id: string; title: string; durationMin: number; kind: BlockKind;
  days?: number[]; everyNDays?: number; anchor: string; time?: string; active: boolean; updatedAt: number }
```

### Dependencies

Specs 02 and 04.

---

## Definition of Done

- [ ] Capture takes at most two taps and never needs a category
- [ ] Open inbox items show in the plan flow and can be scheduled
- [ ] Routine blocks appear exactly once per due day, even if generation runs twice
- [ ] Skipping a routine today does not change future days
- [ ] Backups include inbox and routines
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Inbox grows and becomes guilt-inducing | No counts shown in red; "Later" is a valid destination; no overdue state |
| Capture button covers other UI | Position tested against existing sheets and the bottom nav |

---

## Tasks

- [ ] 1. Types and schema (`types.ts`, `db.ts`)
- [ ] 2. Inbox functions (`inbox.ts`)
- [ ] 3. Routine due-date logic with tests (`routines.ts`, `routines.test.ts`)
- [ ] 4. Idempotent routine materialisation
- [ ] 5. Capture button and sheet (`CaptureButton.tsx`, `App.tsx`)
- [ ] 6. Inbox page (`Inbox.tsx`)
- [ ] 7. Routine editor page (`Routines.tsx`)
- [ ] 8. Plan Day integration (`PlanDay.tsx`)
- [ ] 9. Backup support and flow test (`backup.ts`, `captureFlow.test.tsx`)
