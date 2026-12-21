# Spec: Live Google Calendar Integration

## Status: Pending implementation

---

## Overview

A live two-way link to the user's personal Google Calendar. Events are read on demand and shown on the timeline without being copied into the database as the source of truth. Blocks created in the app write back as real events and later edits update the same event.

---

## Motivation

A previous export-based attempt went stale whenever plans changed. A live link removes the stale-copy problem: Google is the source of truth for events, the app is the source for planning.

---

## Scope

### In Scope
- Google Cloud project and OAuth consent (personal account, test mode is sufficient).
- A small serverless function that holds the long-lived refresh token and exposes: list events for a range, create, update, delete. Authenticated by the user's Dexie Cloud identity or a shared secret.
- Client module that fetches events for the visible range and merges them into `useTimeline` as `source: 'google'` blocks, refreshed on focus, on interval and on kiosk wake.
- Write-back: blocks of kind `event` or `task` created locally get a Google event; `externalId` stored; later edits patch it; completing or deleting is handled.
- Use Google sync tokens (incremental sync) to keep refreshes cheap.
- Calendar choice (primary or a dedicated "Planner" calendar) in Settings.

### Out of Scope
- Outlook or work calendars.
- Invites and attendees.
- Recurring-event editing beyond reading expanded instances.

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `worker/calendar.ts` | Serverless function (Cloudflare Worker or Netlify Function): token refresh, proxy to Calendar API |
| `worker/README.md` | Deploy steps and secrets list |
| `src/time/googleCalendar.ts` | Client: fetch, map events to `TimeBlock`, write-back |
| `src/time/googleCalendar.test.ts` | Mapping tests: all-day, timezone, cancelled, recurring instances |
| `docs/google-setup.md` | Exact console click-path for the OAuth setup |

### Files to Modify

| File | Changes |
|------|---------|
| `src/time/useTimeline.ts` | Merge Google blocks, de-duplicated by `externalId` |
| `src/time/blockEdit.ts` | Call write-back on create/move/resize/delete when linked |
| `src/pages/Settings.tsx` | Connect, disconnect, choose calendar |

### Interfaces / Contracts

```
GET  /events?from=&to=&syncToken=   -> { events: GCalEvent[], nextSyncToken }
POST /events                         -> { id }
PATCH /events/:id
DELETE /events/:id
```

### Dependencies

Spec 06 (identity and hosting), spec 02 (`externalId`).

---

## Definition of Done

- [ ] Moving a meeting in Google updates the app on next refresh with no manual step
- [ ] A block planned in the app appears in Google, and editing it in the app updates the same event
- [ ] Deleting on either side removes it on the other
- [ ] All-day events and timezones display correctly
- [ ] The kiosk keeps working for a week without re-authenticating
- [ ] Works offline using the last fetched events, marked as possibly stale
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Refresh token expires (Google "testing" status tokens expire after 7 days) | Publish the OAuth app to "In production" for personal use, or handle re-consent; decide at task 1 |
| Secrets leak | Token only in the worker's environment, never in the client or repo |
| Write-back conflicts | Google wins on events it owns; local edits to a changed event refetch first |

---

## Tasks

- [ ] 1. Google Cloud project, OAuth and token strategy (`docs/google-setup.md`)
- [ ] 2. Serverless function: auth and read endpoint (`worker/calendar.ts`)
- [ ] 3. Write endpoints: create, update, delete
- [ ] 4. Client fetch and event-to-block mapping with tests (`googleCalendar.ts`)
- [ ] 5. Merge into the timeline (`useTimeline.ts`)
- [ ] 6. Write-back from block edits (`blockEdit.ts`)
- [ ] 7. Incremental sync and refresh triggers
- [ ] 8. Settings connect/choose-calendar UI (`Settings.tsx`)
- [ ] 9. Deploy worker and document (`worker/README.md`)
