# Planning the day and the week

The app is for one person who loses track of time. It picks times so you don't have to, and it never calls anything overdue.

## Two kinds of thing
- **Loose tasks** (`tasks` table) have a day and maybe a part of it (morning, afternoon, evening, night), or just a week. They have **no saved time**. `src/time/schedule.ts` works times out each time the day is shown. The same data always gives the same times, so every screen agrees and nothing has to be synced when they shift.
- **Blocks** (`blocks` table) have a real time: appointments, pinned tasks, and anything started or done. They never move by themselves.

Starting, finishing or pinning a loose task turns it into a block with the same id. Letting go of a pin, or moving it, turns it back (`src/time/taskEdit.ts`). A block whose time you did not choose has `auto: true` and is not sent to Google Calendar.

## How times are picked
Around blocks, meals and work (work is allowed with "OK during work"), in the order they were added, with the usual gap between. A task you have not started slides along in 15-minute steps. A full part spills into the next and says so. A full day offers another day.

`src/time/buildDay.ts` puts a day together: blocks, routines, work, calendar, meals and loose tasks.

## Screens
- **Today** (`/today`): the clock, Now, Next, the rest. Start, Done, More time, Not today. Everything can be undone.
- **Week** (`/week`): tap Add on a day, or keep something for "Sometime this week". On a computer: drag between days, "Show hours" to drag to an exact time, and saved weeks.
- **The night before** (`/check`): what was left goes to tomorrow, later this week, or away.

It offers the night check from 9 PM and the week from Sunday 6 PM. Settings changes both.
