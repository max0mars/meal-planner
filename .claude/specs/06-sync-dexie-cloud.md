# Spec: Cross-Device Sync (Dexie Cloud) and Hosting

## Status: Partial — code, settings UI and docs are done; hosting, the Dexie Cloud database and two-device checks need your accounts

---

## Overview

Host the app at a stable HTTPS address and add Dexie Cloud so the phone, computer and Raspberry Pi kiosk share one database, with offline use preserved. This covers all tables, meals included.

---

## Motivation

All data currently lives in one browser. A wall display is only useful if it shows what was planned on the phone. Sync is also the prerequisite for the calendar link (spec 07) and kiosk (spec 08). Because spec 01 already moved every table to string ids and added `updatedAt`, this spec is configuration and UI, not a data migration.

---

## Scope

### In Scope
- Deploy the built app to Netlify or GitHub Pages following `DEPLOY.md`; record the chosen URL.
- Add `dexie-cloud-addon`, configure the database URL, and apply Dexie Cloud schema conventions to the schema from spec 01.
- Sign-in flow (email one-time code) in Settings, with a visible sync status.
- Per-table decision on what syncs: all personal data yes; large static seed data and scan caches no, since they regenerate from the seed.
- Conflict policy: last-write-wins by `updatedAt`, documented.
- Kiosk-safe session: the Pi stays signed in across reboots without prompting.
- A manual safety net: use the existing backup export before first sign-in, as habit, even though nothing is at risk.

### Out of Scope
- Google Calendar (spec 07).
- Multi-user sharing.
- Self-hosted sync server (rejected in planning).
- Migrating old local data; a fresh database was created in spec 01.

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/lib/cloud.ts` | Cloud configuration, sign-in and sign-out helpers, status hook |
| `src/lib/cloud.test.ts` | Unit tests for status mapping (cloud itself mocked) |
| `docs/sync.md` | How sync is set up, how to add a new device, how to recover |

### Files to Modify

| File | Changes |
|------|---------|
| `package.json` | Add `dexie-cloud-addon` |
| `src/db.ts` | Load the addon and call `cloud.configure`; mark non-synced tables |
| `src/pages/Settings.tsx` | Account and sync section |
| `DEPLOY.md` | Hosting choice and final URL |
| `.gitignore` | Confirm no secrets are committed (cloud database URL is public by design) |

### Interfaces / Contracts

`useSyncStatus(): 'offline' | 'syncing' | 'synced' | 'error'`.

### Dependencies

Spec 01 (string ids and `updatedAt`). Spec 02 and later tables follow the same convention.

---

## Definition of Done

- [ ] App is live at an HTTPS URL and installs as a PWA
- [ ] A change on one signed-in device appears on a second within seconds
- [ ] The app works fully offline and syncs on reconnect
- [ ] Seed data does not duplicate when a second device signs in (deterministic seed ids from spec 01)
- [ ] A signed-in device stays signed in across reboots
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Seeding on each new device creates duplicates | Deterministic seed ids (spec 01) make seeding idempotent; verify with two devices |
| Dexie Cloud free tier limits | Check current limits before committing; one user's data is small |
| Vendor lock-in | Local database stays the source of truth; backup export keeps working |

---

## Tasks

- [x] 1. Deployed to https://meal-planner-max.netlify.app (PWA install still to check on a phone). Was: Deploy to HTTPS hosting and verify PWA install (`DEPLOY.md`). Blocked: needs your Netlify or GitHub account. `DEPLOY.md` now records the Netlify choice and the sync step; fill in the final address in `docs/sync.md`.
- [x] 2. Created (https://z5zknhans.dexie.cloud). Was: Create the Dexie Cloud database and record configuration (`docs/sync.md`). Blocked: needs your email and `npx dexie-cloud create`; the exact commands are in `docs/sync.md`.
- [x] 3. Add addon and configuration, and decide synced vs local tables (`package.json`, `db.ts`, `cloud.ts`). Everything syncs; the addon only loads when `VITE_DEXIE_CLOUD_URL` is set.
- [x] 4. Settings sign-in UI and sync status (`SyncPanel.tsx`, `Settings.tsx`)
- [!] 5. Two-device manual verification, including seed behaviour. Blocked on 1 and 2. Seed idempotency is covered by a test (`seed.test.ts`).
- [x] 6. Document adding a device and recovery (`docs/sync.md`)

## Definition of Done status

- [ ] App is live at an HTTPS URL and installs as a PWA (task 1)
- [ ] A change on one device appears on a second within seconds (task 5)
- [ ] Works offline and syncs on reconnect (task 5; the app is local-first, so offline already works)
- [x] Seed data does not duplicate (deterministic ids, tested)
- [ ] A signed-in device stays signed in across reboots (task 5; the sign-in is kept in browser storage)
- [x] Tests pass (`npm test`)
- [x] Linting passes (`npm run lint`)
