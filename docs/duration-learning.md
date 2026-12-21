# Learning how long things take

Real times are recorded and used to correct estimates. No scores, streaks or grades.

## Recording
The Now card shows **Start** for a planned task or routine that hasn't begun (`startBlock` stamps `actualStart`); **Done** stamps `actualEnd`. Things started from "Start something" already have a start.

## What counts (`src/time/durations.ts`)
- Only done, not skipped blocks with both times. An actual over 3x the estimate is taken as a forgotten Done tap and ignored.
- `suggestedDuration(title, blocks, routineId?)`: the median of the last 10 real times, to the nearest 5 minutes, once there are 3. Titles match ignoring case and spacing; a routine matches by id, so renaming it doesn't lose its history.
- `transitionEstimate`: the usual gap (1 to 60 minutes) between finishing one thing and starting the next, needing 5 gaps, between 5 and 30 minutes. It replaces the default 10-minute buffer in Plan Day and "Things changed" (`useTransitionBuffer`).

## Where it shows
- Plan Day, adding a task: "You usually take N min (from M times)". It is the default; choosing a duration overrides it. With too few samples it falls back to "Last time this took N min".
- Settings → "How long things take" (`/time-insights`): planned versus usual time per task, and how many times.

Tests: `durations.test.ts` and the Start/Done test in `nowCard.test.tsx`.
