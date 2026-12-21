# Quick daily plan

A two-minute flow that turns "I have no plan" into an ordered day on the timeline, so the decision about what to do next is already made.

## The flow (`/plan-day`, `?date=YYYY-MM-DD` for another day)

1. **Fixed.** Where you are working (office or remote, saved per date in `Settings.workLocations`), which meals to include (your usual `planSlots` start ticked, at your `mealTimes`), what is already on the day, and anything at a set time you want to add.
2. **Flexible.** What you would like to get done and how long each takes. The duration defaults to what that task took last time ("Last time this took 20 min.") and one tap overrides it. Recent tasks are offered as chips. Tasks put off from another day appear already on the list. A tick lets the plan use work hours too.
3. **Review.** Everything in time order, tasks placed in the gaps. Each task can be nudged 15 minutes earlier or later, or sent **To the end**; a task that overlaps something gets a calm note. **Looks good** saves it all as blocks and returns to Now.

Anything that does not fit is set aside with "No problem": **Tomorrow** (saved in `Settings.planCarryOver`, shown on that day's list) or **Drop**. It is never shown as a failure.

## Placement (`src/time/planDay.ts`)

`placeBlocks(fixed, flexible, window(s), bufferMin)` returns `{ placed, overflow }`. Each flexible item goes, in the order given, into the earliest gap it fits, starting on a tidy five minutes, followed by a buffer (10 minutes by default). Fixed blocks are never moved. `planWindows` gives the waking day (07:00 to 22:00) minus work hours, and starts from now when planning today.

## Things changed (`src/time/reflow.ts`)

The card on Now shows **Things changed** when tasks are still ahead. It re-places only tasks that are ahead of now, not started, not done, in the order they had; events, meals, routines and what you are in the middle of stay put. It is one change with one Undo. Tasks that no longer fit are left where they were and the note says so.

## Prompts (`src/time/PlanPrompt.tsx`, `planOffer.ts`)

On Now: "Want to plan tomorrow?" from 19:00 (`Settings.planPromptTime`), or "Nothing planned today yet" when today is empty. **Not now** records the day in `Settings.planPromptDismissed`, and a dismissed or already-planned day is never offered again.

## Hook for other sources

`usePlanSources()` (`src/time/planSources.ts`) returns lists of things the flexible step can offer. Today it holds recent tasks; the capture inbox adds itself there.
