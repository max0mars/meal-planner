# Eat-when-you-can: the redesign

This app is for people who find a weekly meal grid hard to keep up with: ADHD, executive dysfunction, irregular appetite, or energy that comes and goes. It doesn't ask "what's for Tuesday lunch?". It asks three smaller questions:

- What's the easiest thing I can eat right now?
- What do I have, and what should go first?
- When I do have energy, what's worth cooking, and how much?

The old model was a 7-day × breakfast/lunch/dinner grid, a planner that filled slots, and grocery trips tied to times. It has been replaced. Nothing is ever "missed", and nothing piles up as overdue.

> **Since then:** the app now opens on the day, not on food. The "Now" screen described here is Food → Eat now (`src/pages/Food.tsx`), and a usual week of meals was added on top of the portions ([usual-week](usual-week.md)). The rest still holds.

## Principles

1. **One primary button per screen.** Defaults are preselected, so the fastest path is tapping the big button.
2. **At most three suggestions** at a time. Everything else sits behind "Something else" or "More".
3. **Counted in portions, not slots.** Cooked food is tracked as portions. Plans count in "days of food ready", which is portions ÷ portions per day (2 by default).
4. **Neutral copy.** There are no streaks, no praise, no guilt, and no waste counters. Undo is always available.
5. **Forgiving recipes.** Bases are big, cheap and hard to get wrong. Flexible lines ("any mince", "any veg") let you swap ingredients. Remixes turn a base into something different with five minutes of work.
6. **Extras stay out of the way.**
   - Sensitivities still quietly filter every suggestion.
   - Calories and protein appear only if you turn them on.
   - Barcode and receipt scanning sit under **Add**.

## Information architecture

| Tab | Question | Contains |
|---|---|---|
| **Now** (home) | What can I eat right now? | Up to 3 suggestion cards, a "days of food ready" meter, rescue and drift prompts, Something else, and Settings (gear icon) |
| **Kitchen** | What do I have, what goes first? | Cooked food (portions), Use first, everything else by location, and Add (type, barcode, receipt) |
| **Cook** | I have energy: what do I make? | The active batch, bases (each with its remixes), zero-cook plates, your recipes, and the full library |
| **Shop** | What do I buy on this trip? | Three restock tiers, or the active run's checklist |

Settings holds daily targets (opt-in), portions per day, the eat nudge, foods and sensitivities, and backup.

Old routes redirect: `/today` → `/now`, `/plan` → `/cook`, `/shopping` → `/shop` and `/pantry` → `/kitchen`. Recipe detail and the editor are still reached from Cook.

## Core flows

### A. Low energy: "what do I eat?" (one tap)
Now shows, in order:
1. The **eat-first portion**: the cooked food closest to its eat-by date.
2. A **quick remix** of something you have cooked (15 minutes or less), preferring remixes whose extras you already have.
3. A **zero-cook plate** you can make from what's in the Kitchen.

**Eat one** logs the meal, reduces the portion count and shows an Undo toast. Nothing else is asked.

**Something else** lists:
- other portions
- other plates
- "Ate something else": a one-tap log, with optional numbers
- "Plans fell apart": rescue ideas

### B. Batch cook: setup and coasting
1. **Pick a base.** Three are suggested, ranked by how much of the base you already have and how much food that needs using it would use up.
2. **How many days of food?** Choose 2, 3 or 4 (default 3).
   - Portions = days × portions per day − portions you already have (at least 2).
   - Portions beyond what keeps in the fridge go in the freezer: "Makes 6, 2 for the freezer".
3. **Remix preview.** Day 1 is the base as it is; the following days rotate through its remixes. Tap a day to swap its remix. It is not a calendar.
4. **When?** Today, Tomorrow or Whenever (the default). "Whenever" has no date, so it can never be late.
5. **Shopping check.**
   - If you already have everything, the button is **Cook now**.
   - Otherwise it's **Make a shopping list**, which starts a Batch Cook Run in Shop.
6. **Cook mode.** One large step at a time. It ends with "How many portions?", prefilled.
   - Saving creates fridge and freezer portions.
   - The ingredients are taken out of the Kitchen.
7. **Coasting.** Now offers the portions and their remixes. A remix uses up one portion of the base, plus a few extras from the Kitchen.

### C. Shopping: restock tiers
Shop offers three tier cards. Each shows its item count, and one is marked **Recommended**:

| Tier | Contains | Recommended when |
|---|---|---|
| **Zero-Prep Essentials** | Your "always keep" foods that are below their keep level | Food is fine and nothing is planned |
| **3-Day Mini-Run** | Essentials, plus the extras for about 3 days of remixes and plates, covering whatever your portions don't | Less than about 1½ days of food is ready |
| **Batch Cook Run** | Essentials, plus the planned batch scaled to its portions, plus its remix extras | A batch is planned and still needs ingredients |

- Shared ingredients are merged.
- Optional foods (honey, chia, the onion "if you have one") are never put on a list. They are a reason to use what you have, not a reason to buy.
- What you already have (still in date when it's needed) is subtracted.
- Each row shows the amount, why it's there ("for Big-pot chili", "keep stocked") and a **Use first** flag for food that lasts 5 days or less in the fridge.
- Use-first rows say **"Buy small"**. You only need the amount shown, so you don't buy a big pack that goes off.

Choosing a tier saves a **snapshot list**, so it never changes while you shop. Tap a row to tick it. **Done shopping** puts everything ticked into the Kitchen with its use-by dates. Unticked items are dropped; the next run works them out again.

### D. Rescue and drift
- **Portion near its eat-by date** (today or tomorrow): its card offers **Freeze** next to **Eat one**. Freezing moves the portion to the freezer and gives it 60 more days.
- **Portion past its eat-by date:** "Still good?", with **Keep** (2 more days) or **Toss**. Neutral, one tap.
- **Planned batch whose day has passed:** "Chili is still waiting".
  - **Cook today**
  - **Later**: clears the date, with no date picker.
  - **Not happening**: drops the batch and shows rescue ideas for what you bought.
- **Plans fell apart** (always available from Now):
  - Ranks remixes, plates and low-effort bases by how much use-first food they use up and how little they need bought.
  - Says "Nothing to buy" when that's true.

## Key UI states

| Screen | State | What shows |
|---|---|---|
| Now | First run (no staples, no portions, empty kitchen) | Three-step setup: tick the foods you like to keep, pick a base you'd cook, done. It then offers an Essentials run. |
| Now | Coasting | Meter: "About 3 days of food ready" |
| Now | Running low (≤ 1 day ready, no batch planned) | One card: "Food runs low soon", with **Plan a batch** and **3-day mini-run** |
| Now | Rescue | Expiring or expired portions go to the top, with Freeze, Keep and Toss |
| Now | Batch waiting | The batch's day has passed: Cook today, Later, Not happening |
| Now | Nudge (opt-in) | "It's been 5 hours", with the zero-effort option first |
| Now | Just ate | Toast "Logged ___", with Undo |
| Kitchen | — | Cooked food (Eat one, Freeze or Thaw, Toss), then Use first, then everything else (collapsed). One **+ Add**. |
| Shop | No run | Three tier cards |
| Shop | Active run | Checklist by aisle, showing "8 of 14" |
| Shop | All ticked | **Done shopping: put it in the kitchen** |
| Cook | — | Active batch card (Needs shopping, or Ready: Cook now), then Bases, Plates, Your recipes, All recipes |

## Data model (Dexie version 4)

- **Recipe** gains:
  - `role`: base, remix or plate. A missing role means a library recipe.
  - `effort` (1–3)
  - `activeMinutes`
  - `keepsDays`
  - `freezes`
  - `baseRecipeId` and `portionsUsed`, on remixes

  Swaps use the existing flexible lines (`anyOf`, `anyCategory`).
- **Leftover** (now portions) gains `name`, `batchId`, `portionsTotal` and `location` (fridge or freezer).
- **New tables:**
  - `batches`: `{ recipeId, portions, coastDays, plannedFor?, status, remixPlan }`
  - `staples`: `{ ingredientId, keepQty, unit }`
  - `shopRuns`: `{ tier, createdOn, status, items[] }`
- **mealLogs** gains `at`, `kind`, `label`, and an undo record of what was taken.
- **Settings** gains `portionsPerDay` (2), `coastDays` (3), `showNutrition` (off), `eatNudgeHours` (off) and `onboarded`.
- **Migration:**
  - Planned meals from today on become planned batches, one per cook.
  - Meals already made, along with their later leftover meals, become fridge portions.
  - Meals made in the past become log entries.
  - The `mealPlan` and `trips` tables stay, so old backups still restore.

## MVP scope

**In:**
- The four-tab structure
- Now cards and states
- Portions (fridge and freezer)
- Batch setup, cook mode and the remix plan
- The three restock tiers, with snapshot lists, staples, use-first flags and the buy-small note
- Rescue and drift prompts
- Migration of existing data
- A curated set of about 10 bases, 30 remixes and 8 plates
- Opt-in nutrition and eat nudge (in the app only)

**Later:**
- Push notifications
- Pack sizes and prices
- Store-specific aisle order
- Calendar export
- Shared or household lists
- Energy check-ins
- Imported recipes turned into bases automatically
- One-off items typed into a shopping run
