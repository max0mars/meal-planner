# Reminders

`src/time/alerts.ts` works out what is due. `Reminders.tsx` shows it on every screen of the app.

- **Important** (appointments, meals, leaving for work, "Don't let me forget"): a chime, then the words read out, again every 3 minutes until tapped. It fills a wall screen, and is a bar at the top anywhere else. Unanswered, it stops after a while (90 minutes for a meal).
- **Everything else**: one chime and a bar.
- **"What are you doing now?"**: when nothing has been started for 45 minutes, outside work and appointments. Rest is an answer.
- Tapping one saves its id in `acks`, which syncs, so it clears on every screen.
- Quiet from 11 PM to 7 AM.

Sound, volume and "This is a wall screen" belong to one device and don't sync (`src/lib/device.ts`). The app has to be open: there are no phone notifications.
