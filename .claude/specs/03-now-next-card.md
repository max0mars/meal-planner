# Spec: Now / Next Card with Visible Countdown

## Status: Pending implementation

---

## Overview

A card at the top of the existing Now page that always answers "what am I doing and what is next?", with the time left shown as a shrinking bar and a plain "N min left" label rather than only a clock time.

---

## Motivation

Time blindness: a clock time is abstract, remaining time is concrete. "Not knowing what to do next" must never produce a blank screen, so the card always has a state, including "nothing planned".

---

## Scope

### In Scope
- `NowNextCard` component showing current block, remaining time (bar + minutes), and next block with "starts in N min".
- Empty states: nothing now but something next; nothing planned at all (offers "Plan my day" link to spec 04 and a one-tap "Start something" list of recent block titles).
- Quick actions on the current block: Done, +5 / +15 min, Skip. All undoable.
- Ad hoc "Start now" block creation (title, duration) in two taps.
- Meal blocks from spec 02 show with a link into the existing eat/cook flows.
- Neutral copy: no overdue, no red, no guilt. A block that runs past its end shows "running over, N min" in a calm tone and offers +15 or Done.

### Out of Scope
- Planning a whole day (spec 04).
- Sound and full-screen alerts (spec 08).
- Calendar events (spec 07), which will appear automatically once present.

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/time/NowNextCard.tsx` | The card |
| `src/time/CountdownBar.tsx` | Shrinking bar and minutes label; reusable by the kiosk (spec 08) |
| `src/time/StartSheet.tsx` | "Start something now" sheet, reusing `components/Sheet.tsx` |
| `src/time/format.ts` | `minutesLabel(ms)`, `startsInLabel`, respects `timeFormat` setting |
| `src/time/format.test.ts` | Label tests |
| `src/nowCard.test.tsx` | Flow tests: running, over, empty, done with undo |

### Files to Modify

| File | Changes |
|------|---------|
| `src/pages/Now.tsx` | Render `NowNextCard` above the existing meal cards |
| `src/App.css` | Card and bar styles, using existing design tokens |

### Interfaces / Contracts

`NowNextCard` takes no props; it reads `useTimeline(today)` from spec 02 and calls `blockEdit` functions.

### Dependencies

Spec 02 (`useTimeline`, `blockEdit`).

---

## Definition of Done

- [ ] The card always shows one of: current block, next block, or the empty prompt, never nothing
- [ ] Bar and label update each minute without reload
- [ ] Done / +5 / +15 / Skip all work and show an undo note
- [ ] Running over end time shows neutral copy and no red or alarm styling
- [ ] Usable one-handed on a phone width and legible from a distance
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Card competes with the existing meal suggestions on the Now page | Card sits above; when a meal block is current, the meal flow is the primary action |
| Existing app promises "one primary button per screen" | The card's Done is the primary button; others are secondary |

---

## Tasks

- [ ] 1. Time formatting helpers with tests (`format.ts`, `format.test.ts`)
- [ ] 2. `CountdownBar` component and styles (`CountdownBar.tsx`, `App.css`)
- [ ] 3. `NowNextCard` with current/next/empty states (`NowNextCard.tsx`)
- [ ] 4. Done / extend / skip actions with undo
- [ ] 5. `StartSheet` for ad hoc blocks (`StartSheet.tsx`)
- [ ] 6. Mount on the Now page (`Now.tsx`)
- [ ] 7. Flow tests (`nowCard.test.tsx`)
