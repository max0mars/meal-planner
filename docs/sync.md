# Sync between devices (Dexie Cloud)

The phone, the computer and the wall display share one database through [Dexie Cloud](https://dexie.org/cloud/). The local database stays the source of truth: the app works fully offline and catches up when it is back online. Without a cloud address the app behaves exactly as before and Settings says "Sync is not set up for this copy of the app."

## What syncs

Everything you enter, in every table: foods (including ones you added), recipes, pantry, cooked portions, meal logs, batches, always-keep foods, shopping runs, sensitivities, settings, and the time tables (tasks, blocks, inbox, routines, saved weeks, the usual week of meals and its swaps, and which reminders were tapped). Only three settings stay on one device: wall screen, sound and volume. The starter foods and recipes have the same ids on every device (see [ids](ids.md)), so a second device that seeds them merges with the first instead of duplicating.

**Conflicts:** Dexie Cloud merges changes per field, and for two edits to the same field the later write wins. Every row also has an `updatedAt`, stamped by the app on each add and change.

## Current setup

- Hosted app: https://max0mars.github.io/meal-planner/ (GitHub Pages; the old Netlify site was https://meal-planner-max.netlify.app)
- Cloud database: https://z5zknhans.dexie.cloud (allowed origins: `https://max0mars.github.io` and `http://localhost:5173`, plus the old Netlify address)
- `VITE_DEXIE_CLOUD_URL` is set in `.github/workflows/deploy.yml` and in `.env.local`. Deploys happen automatically when `main` is pushed.

## One-time setup (needs your accounts)

1. **Host the app** at an HTTPS address (see [DEPLOY.md](../DEPLOY.md)). Netlify is the simplest. Note the final address.
2. **Create the cloud database.** In the project folder:
   ```
   npx dexie-cloud create
   ```
   It asks for your email, then writes `dexie-cloud.json` (the database address; safe to commit) and `dexie-cloud.key` (secret; already in `.gitignore`, never commit it).
3. **Allow your addresses.** Use the exact address of the hosted app, and `http://localhost:5173` for development:
   ```
   npx dexie-cloud whitelist https://your-app.netlify.app
   npx dexie-cloud whitelist http://localhost:5173
   ```
4. **Give the app the database address.** Copy the `dbUrl` from `dexie-cloud.json` and set it as `VITE_DEXIE_CLOUD_URL`:
   - for local development, in a file called `.env.local` (ignored by git): `VITE_DEXIE_CLOUD_URL=https://xxxxxxxx.dexie.cloud`
   - for the hosted app, in the host's environment variables (Netlify: Site configuration, Environment variables), then build and deploy again.
   The address is public by design: it is not a secret, and the data is protected by sign-in.
5. **Before the first sign-in, save a backup** (Settings, Your data, Save a backup). Nothing is at risk, but it is a good habit.

## Adding a device

Open the hosted address on the new device, go to Settings, Sync between devices, enter your email, then the one-time code you are sent. The data arrives within seconds. Install the app to the home screen (phone) or open it in the kiosk browser (Pi, see the kiosk guide).

A signed-in device stays signed in across restarts: the sign-in is kept in the browser's own storage. A kiosk therefore signs in once.

## If something goes wrong

- **"Sync ran into a problem":** the data is safe on the device. Tap Sync now. Check the address is on the allowed list (step 3) and the app was built with the right `VITE_DEXIE_CLOUD_URL`.
- **A device looks stale:** Sync now. If it is offline it shows "Offline" and catches up when it can.
- **Lost a device:** nothing is lost, as the data is in the cloud. Sign in on the new one. Sign out on the old one if you can; otherwise remove it from your Dexie Cloud account.
- **Starting over:** save a backup from a device that has the data, sign out, and restore the backup on the one you want to keep.
- Backups made before string ids (format 5 and earlier) cannot be restored.

## In the code

`src/lib/cloud.ts` (address, `useSyncStatus`, sign in and out), `src/db.ts` (the addon is loaded and configured only when an address is set; `requireAuth: false` keeps the app usable before sign-in), `src/components/SyncPanel.tsx`.
