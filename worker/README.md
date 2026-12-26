# Calendar worker

(The Claude connector is a separate worker in `claude/`: see `docs/claude-connector.md`.)

A small Cloudflare Worker that sits between the app and Google Calendar. It keeps the Google refresh token, so the app (and the kiosk) never signs in to Google and nothing expires after a week.

Code: `calendar.ts` (`createHandler` is the testable core; tests in `src/worker.test.ts`).

## Endpoints

All need `Authorization: Bearer <APP_SECRET>`.

| Method and path | Does |
|---|---|
| `GET /calendars` | Lists calendars you can write to |
| `GET /events?calendarId=&from=&to=` | Events in a range (ms timestamps). With `syncToken=` returns only changes; a 410 means start again |
| `POST /events` | Creates an event, returns its id |
| `PATCH /events/:id` | Updates an event |
| `DELETE /events/:id` | Deletes an event |

## Secrets

Set with `wrangler secret put <NAME>`:

- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — from the OAuth client (see `docs/google-setup.md`)
- `GOOGLE_REFRESH_TOKEN` — from the one-time consent
- `APP_SECRET` — a long random string you make up; you paste the same one into Settings in the app
- `ALLOWED_ORIGIN` (optional) — your app's origin, to lock CORS down

## Deploy

1. `npm i -g wrangler` and `wrangler login`.
2. In a new folder, add a `wrangler.toml` with `name = "meal-planner-calendar"`, `main = "calendar.ts"` (a default export of `{ fetch }` is at the bottom of the file) and a recent `compatibility_date`.
3. Put the secrets above.
4. `wrangler deploy`. Copy the `*.workers.dev` URL into Settings → Calendar.
