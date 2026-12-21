# Spec: Quick Daily Plan

## Status: Pending implementation

---

## Overview

A two-minute flow, run the evening before or in the morning, that turns "I have no plan" into a ordered day on the timeline, so the next-action decision is already made before the moment it is needed.

---

## Motivation

The user starts tasks fine once a plan exists; the failure point is before the plan. This flow makes plan creation cheap: fixed things first, then flexible things suggested into the gaps, then confirm.

---

## Scope

### In Scope
- New route `/plan-day` (the old `/plan` route already redirects to `/cook`, so use a distinct path) with a three-step flow: **Fixed** (events, work location tag office/remote) then **Flexible** (pick tasks and durations) then **Review** (suggested order in the gaps, drag or nudge, confirm).
- Auto-placement: fit flexible tasks into free time outside work hours and around fixed blocks, with a default buffer between blocks.
- Meals included as suggested blocks at the user's existing `mealTimes`, skippable.
- Duration defaults per task from the last time it was used.
- "Plan tomorrow" prompt on the Now page in the evening, and "Plan today" if today is empty. Dismissible, never nagging.
- Re-plan: "Things changed" button that re-flows remaining blocks from the current time.

### Out of Scope
- Capture inbox and routines as plan sources (spec 05; this flow exposes a hook for them).
- Google events as fixed items (spec 07; they will arrive through the same timeline).

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/time/planDay.ts` | Pure placement: `placeBlocks(fixed, flexible, window, buffer)` returns an ordered list |
| `src/time/planDay.test.ts` | Gaps, overflow (more tasks than time), buffers, midnight |
| `src/time/reflow.ts` | Re-flow remaining blocks from now |
| `src/pages/PlanDay.tsx` | The three-step flow |
| `src/planDayFlow.test.tsx` | End-to-end flow test |

### Files to Modify

| File | Changes |
|------|---------|
| `src/App.tsx` | Add `/plan-day` route |
| `src/pages/Now.tsx` | Evening and empty-day prompt |
| `src/types.ts` / `src/db.ts` | Setting for planning-prompt time (optional field, no schema bump needed) |

### Interfaces / Contracts

```ts
placeBlocks(
  fixed: TimeBlock[],
  flexible: { title: string; durationMin: number; kind: BlockKind }[],
  window: { start: number; end: number },
  bufferMin: number,
): { placed: TimeBlock[]; overflow: typeof flexible }
```

Overflow items are offered "tomorrow" or "drop", never shown as failures.

### Dependencies

Specs 02 and 03.

---

## Definition of Done

- [ ] A full day can be planned in under two minutes with the defaults
- [ ] Overflow is handled gracefully and offered a destination
- [ ] Re-plan moves only future, unfinished blocks
- [ ] Prompts are dismissible and not repeated after dismissal that day
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Auto-placement feels wrong | Always show the Review step; every block can be nudged by 15 min or moved to the end |
| Planning itself becomes a task the user avoids | Keep defaults aggressive: one tap "looks good" |

---

## Tasks

- [ ] 1. Placement algorithm with tests (`planDay.ts`, `planDay.test.ts`)
- [ ] 2. Re-flow from now (`reflow.ts`)
- [ ] 3. Step 1 UI: fixed items and office/remote tag (`PlanDay.tsx`)
- [ ] 4. Step 2 UI: flexible tasks and durations
- [ ] 5. Step 3 UI: review, nudge, confirm
- [ ] 6. Route and Now-page prompts (`App.tsx`, `Now.tsx`)
- [ ] 7. "Things changed" re-plan action
- [ ] 8. Flow test (`planDayFlow.test.tsx`)
