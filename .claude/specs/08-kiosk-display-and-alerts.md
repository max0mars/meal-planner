# Spec: Kiosk Display Mode, Alerts and Raspberry Pi Setup

## Status: Pending implementation

---

## Overview

A glanceable full-screen display mode for an always-on monitor, with transition warnings and sound, plus documented setup for a Raspberry Pi that boots straight into it.

---

## Motivation

A wall display makes time visible without opening anything, and an always-on device solves the problem that web apps cannot reliably notify when closed.

---

## Scope

### In Scope
- Route `/display`: very large current block, countdown bar, next block, a day strip showing remaining blocks, and a clock. High contrast, readable at 2–3 m, no scrolling, no small controls required.
- Burn-in and sleep handling: slow pixel shift, optional dim period (for example overnight).
- Transition warnings: configurable lead times (for example 10 and 2 minutes before a block ends or before leaving for a fixed event), including travel and prep time per event.
- Alert delivery: on-screen takeover and a soft chime using Web Audio; optional per-kind sounds; quiet hours.
- Acknowledge by tap, or by keyboard or touch on the Pi.
- Keep-awake: Screen Wake Lock where available and a documented OS-level fallback.
- Auto-recovery: reload on updates and on lost connection; show a "last updated" indicator.
- Pi guide: hardware list, imaging, Wi-Fi, kiosk autostart (`labwc` autostart with Chromium `--kiosk`), disabling screen blanking, auto-login, read-only tips, audio output, and a watchdog restart.
- Optional appendix: GPIO "done" button and status LED (Python script), clearly marked as an extra.

### Out of Scope
- Push notifications to phone.
- Native app.

---

## Technical Design

### Files to Create

| File | Purpose |
|------|---------|
| `src/pages/Display.tsx` | The display layout |
| `src/time/alerts.ts` | Pure scheduler: given timeline and settings, produces due alerts |
| `src/time/alerts.test.ts` | Lead times, quiet hours, de-duplication, snooze |
| `src/time/useAlerts.ts` | Timer hook and acknowledgement state |
| `src/time/chime.ts` | Web Audio chime (no audio file needed) |
| `src/displayFlow.test.tsx` | Render and alert-takeover test |
| `docs/pi-kiosk.md` | Full Raspberry Pi setup guide |
| `scripts/pi/autostart.example` | Example autostart and systemd watchdog files |

### Files to Modify

| File | Changes |
|------|---------|
| `src/App.tsx` | `/display` route, hidden bottom nav in display mode |
| `src/pages/Settings.tsx` | Alert lead times, quiet hours, sound choice, display dimming |
| `src/App.css` | Display typography and layout |
| `vite.config.ts` | Ensure update checks and caching suit an unattended device |

### Interfaces / Contracts

```ts
interface Alert { id: string; blockId: string; at: number; leadMin: number; text: string }
dueAlerts(blocks: TimeBlock[], now: number, settings): Alert[]
```

### Dependencies

Specs 02–03 required; 06 required for the display to reflect phone changes; 07 optional but expected.

---

## Definition of Done

- [ ] `/display` is legible from across a room at 1080p and on a 7" screen
- [ ] A warning fires once per configured lead time, with sound, and respects quiet hours
- [ ] Browsers' autoplay rules handled: a first interaction unlocks audio, and the display shows when audio is locked
- [ ] The Pi boots to `/display` unattended and recovers from power loss and Wi-Fi drops
- [ ] The display stays on for 24 hours with no sleep or blanking
- [ ] Tests pass (`npm test`)
- [ ] Linting passes (`npm run lint`)

---

## Risks and Open Questions

| Risk | Mitigation |
|------|-----------|
| Browser autoplay blocks the chime on a kiosk with no interaction | Chromium flag `--autoplay-policy=no-user-gesture-required` in the kiosk command |
| Alerts feel stressful for an anxious or overwhelmed user | Gentle tone, text-first, adjustable, and easy global mute |
| Pi SD card corruption from power cuts | Documented mitigations: good card, read-only overlay option |
| Hardware not yet bought | Software tasks 1–6 work in any browser; Pi tasks follow |

---

## Tasks

- [ ] 1. Alert scheduler with tests (`alerts.ts`, `alerts.test.ts`)
- [ ] 2. Chime and audio unlock (`chime.ts`)
- [ ] 3. Alert hook and takeover UI (`useAlerts.ts`)
- [ ] 4. Display page layout (`Display.tsx`, `App.css`)
- [ ] 5. Wake lock, dimming, burn-in shift
- [ ] 6. Alert and display settings (`Settings.tsx`)
- [ ] 7. Auto-recovery and update behaviour (`vite.config.ts`)
- [ ] 8. Display flow test (`displayFlow.test.tsx`)
- [ ] 9. Pi setup guide and example files (`docs/pi-kiosk.md`, `scripts/pi/`)
- [ ] 10. On-device verification on the real Pi
