# Spec: Duration Learning

## Status: Pending implementation

---

## Overview

Record how long things actually take and use the real figures to correct future estimates, so plans stop being optimistic.

---

## Motivation

People with time blindness usually underestimate durations. The plan is only trustworthy if its numbers come from observed reality, not hope.

---

## Scope

### In Scope
- Capture `actualStart` and `actualEnd` when a block is started and completed from the Now card.
- Per-title (and per-routine) duration history; the suggested estimate is a robust average (median or trimmed mean) of recent actuals.
- In Plan Day, show "you usually take N min" and default to it, with a gentle one-tap override.
- A small insights view: estimate versus actual per task, with neutral copy.
- A transition-time estimate (time between blocks) learned the same way, feeding the buffer in spec 04.
- Respect minimum sample size (for example 3) before overriding the user's estimate.

### Out of Scope
- Cloud analytics, machine learning models, or sharing data.
- Judgement-style scoring, streaks or "accuracy" grades.

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/time/durations.ts` | `suggestedDuration(title, history)`, outlier handling, transition estimate |
| `src/time/durations.test.ts` | Median, outliers, small samples, abandoned blocks |
| `src/pages/TimeInsights.tsx` | Estimate versus actual view |

### Files to Modify

| File | Changes |
|------|---------|
| `src/time/blockEdit.ts` | Record actuals on start and done |
| `src/time/NowNextCard.tsx` | "Start" action that stamps `actualStart` |
| `src/pages/PlanDay.tsx` | Use suggested durations |
| `src/time/planDay.ts` | Learned transition buffer |
| `src/App.tsx` | Insights route |

### Interfaces / Contracts

```ts
suggestedDuration(title: string, blocks: TimeBlock[]): { minutes: number; samples: number } | null
```

### Dependencies

Specs 02–04.

---

## Definition of Done

- [ ] Starting and finishing a block records real times, and skipping or abandoning does not pollute history
- [ ] After enough samples the planner proposes the learned duration, clearly labelled
- [ ] The user can always override, and a manual override is respected
- [ ] Insights page uses neutral wording, with no scores or streaks
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| User forgets to tap start or done, producing bad data | Ignore implausible actuals (for example more than 3x the estimate) and let the user dismiss a block's data |
| Title matching is fuzzy ("email" vs "emails") | Normalise case and whitespace now; consider routine and task ids for stable grouping |

---

## Tasks

- [ ] 1. Duration suggestion logic with tests (`durations.ts`, `durations.test.ts`)
- [ ] 2. Record actuals on start and done (`blockEdit.ts`, `NowNextCard.tsx`)
- [ ] 3. Use suggestions in Plan Day (`PlanDay.tsx`)
- [ ] 4. Learned transition buffer (`planDay.ts`)
- [ ] 5. Insights page and route (`TimeInsights.tsx`, `App.tsx`)
