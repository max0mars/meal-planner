# The usual week of meals

Set once at Food → Usual week, then it repeats. `src/lib/usualWeek.ts` holds the logic.

- `usualMeals` has one row for each weekday and meal (`1:lunch`), with a choice and up to two backups.
- `mealPlans` has only what is different on one date: a swap, a skip, or that it was eaten. "Change it every week" writes to `usualMeals` instead.
- A choice is a recipe, a few words, "decide on the day", or **the weekly batch**, optionally eaten in one of its quick ways. Change the batch recipe and all of those meals change with it.
- The weekly cook is an ordinary batch with the id `weekly:<Monday>`, so it uses the same Cook screens. It makes enough for the meals until the next one.
- Portions are handed out in order. When there are none, that meal's first backup steps in.
- The "This week's meals" shopping list is the cook plus what is made on the day, minus the pantry. Backups are not shopped for.
- After the same meal is swapped three weeks running, the app asks once whether to change it.
