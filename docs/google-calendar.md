# Google Calendar

Your calendar's events show on Now, Next and the day plan, and blocks you make for yourself are written back.

## How it fits together
- `worker/calendar.ts` — proxy holding the Google refresh token; Bearer `APP_SECRET`. See `worker/README.md`, `docs/google-setup.md`.
- `src/time/googleCalendar.ts` — client, event↔block mapping, local copy (localStorage, with sync token), write-back outbox, `reconcileLinked`.
- `src/time/calendarStore.ts` / `CalendarSync.tsx` — shared store; refreshes on mount, tab focus, coming online and every 5 minutes.
- `src/time/writeBack.ts` — `blockEdit`, reflow and the day plan call `blockChanged` / `blockDeleted`; the registry keeps them free of calendar code.
- `useTimeline` merges the copy in (`mergeCalendar`) and returns `stale`; the Now card says the calendar may be out of date.
- Settings → Calendar (`CalendarPanel`) connects, picks a calendar, refreshes, disconnects.

## Behaviour
- All-day events are shown but never "now" or "next". Times keep their real moment across timezones. Cancelled events are dropped; each occurrence of a repeating event is its own block.
- Only your own events and tasks go to Google (not meals, routines or free time). Edits patch the same event; skip/delete removes it; a 404 recreates it.
- Offline: changes queue in the outbox; the last copy is used and marked possibly stale.
- Changes in Google flow to linked blocks; a linked block is only removed when the copy is newer than the block, so a just-sent event isn't deleted early.

## Not verified
Live use needs your Google Cloud project and a deployed worker. Everything else is covered by `src/worker.test.ts` and `src/time/googleCalendar.test.ts`.
