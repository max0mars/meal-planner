# Wall display and warnings

`/#/display` is a full-screen page for an always-on monitor. Setup for a Raspberry Pi is in `docs/pi-kiosk.md`.

## What it shows
`src/pages/Display.tsx`: the clock and date, what is on now with a big countdown bar, what is next (when, in how long, how long), and the rest of the day. No scrolling, no small controls, no tab bar or capture button (`App.tsx`). Type sizes scale with the screen (`.display*` in `App.css`).

## Warnings
- `src/time/alerts.ts` (pure): `allAlerts` and `dueAlerts(blocks, now, settings)`. A warning comes before each block starts (earlier by its `prepMin`, "time to get ready") and before it ends. Done, skipped, all-day and free blocks get none. A warning stays due for 3 minutes, so a slow tick or a woken screen doesn't lose it. Quiet hours (which may cross midnight) hold warnings back.
- `src/time/useAlerts.ts`: checks on every change and every 15 s, shows each warning once, plays the chime. The text stays on screen until tapped ("Got it").
- `src/time/chime.ts`: a two-note Web Audio chime, no sound file. Browsers lock audio until a touch, so the display shows "Tap to turn the chime on" while it is locked (the Pi kiosk flag avoids that).
- Settings → "Warnings on the wall display" (`AlertsPanel`): lead times (default 10 and 2 minutes), chime, quiet hours, dim hours. Settings are `Settings.alerts`.

## Staying up
Screen Wake Lock where allowed; the picture shifts a few pixels each minute and can dim in set hours; the calendar is asked again on wake and when Wi-Fi returns, with "Calendar may be out of date" if it can't be reached; the service worker is checked hourly and the page reloads into a new version.

## Not verified
On-device behaviour on a real Pi (boot, power loss, Wi-Fi drops, 24 hours awake) hasn't been tried. Tests: `alerts.test.ts`, `displayFlow.test.tsx`.
