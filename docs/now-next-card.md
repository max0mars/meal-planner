# Now / Next card

A card at the top of the Now page that always answers "what am I doing, and what is next?". It reads `useTimeline(today)` and never renders blank.

## States

1. **Something is on.** The block's title in large type, a shrinking bar and the time left in words ("12 min left"), and the next block with "starts in N min · 6:30 PM". Buttons: **Done** (the one primary button), **+5 min**, **+15 min**, **Skip**.
2. **Nothing on, something next.** "Next: title", when it starts, and **Start something**.
3. **Nothing planned.** "Free to choose", **Plan my day** (links to `/plan-day`), **Start something**, and your recent titles as one-tap chips.

A block that has run over its end (one you started yourself) stays on the card with "Running over, N min", an empty grey bar, and the same buttons. There is no red and no overdue wording.

Meals derived from your meal data (a batch cook you planned) show an **Open** link to `/cook` instead of Done: they are finished in the kitchen, not here.

Every action shows an undo note ("Marked Write report done. Undo"). The card is also the source of ad hoc blocks: **Start something** opens a sheet (name, 15 to 90 minutes) and the block starts this minute with an `actualStart`.

## Files

| File | Purpose |
|---|---|
| `src/time/NowNextCard.tsx` | The card and its actions |
| `src/time/CountdownBar.tsx` | The bar and its label. Reused by the wall display |
| `src/time/StartSheet.tsx` | The start-something sheet |
| `src/time/format.ts` | `minutesLabel`, `startsInLabel`, `durationLabel`, `clockLabel` (respects the 12h/24h setting) |
| `src/nowCard.test.tsx`, `src/time/format.test.ts` | Tests |

## Decisions

- `useTimeline` never reads the time as older than the data it loaded, so a block added this second is "now" immediately rather than "starting in 0 min" until the minute ticks.
- The Now page still marks its first meal suggestion as a primary button. When a block is on, there are two primary buttons on screen. Left alone for now: the suggestions are the answer when nothing is on.
