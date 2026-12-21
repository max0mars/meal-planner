# Wall display on a Raspberry Pi

The display page is at `/#/display`. Any browser can show it. This guide makes a Pi show it on boot, with nobody touching it.

Not yet tried on real hardware: follow it once and fix any step that differs on your model.

## You need
Raspberry Pi 4 or 5 (a Pi 3 works), a good 32 GB or larger card, the official power supply, a monitor or 7" screen, and speakers or HDMI audio for the chime.

## Steps
1. **Image.** Raspberry Pi Imager, "Raspberry Pi OS (64-bit)" with desktop. In the settings dialog set the hostname, a user, **Wi-Fi** and "enable SSH".
2. **Auto-login.** `sudo raspi-config` → System Options → Boot / Auto Login → Desktop Autologin.
3. **No blanking.** `raspi-config` → Display Options → Screen Blanking → No.
4. **Autostart.** Copy `scripts/pi/autostart.example` to `~/.config/labwc/autostart` and put your app's address in. It runs Chromium with `--kiosk` and `--autoplay-policy=no-user-gesture-required`, which lets the chime play without a first touch.
5. **Audio.** Right-click the speaker icon (or `raspi-config` → System Options → Audio) and choose HDMI or headphones. Turn sound on in Settings → Warnings on the wall display.
6. **Watchdog.** The commented section at the bottom of the example restarts the browser within a minute if it dies.
7. **Power cuts.** Use a quality card and the official supply. For extra safety, `raspi-config` → Performance Options → Overlay File System makes the card read-only (turn it off when you want to change things).

## What the app does for you
- Keeps the screen on with the Wake Lock API where allowed (the OS settings above are the fallback).
- Asks Google for the calendar again when the screen wakes or Wi-Fi returns, and shows "Calendar may be out of date" if it cannot.
- Looks for a new version of the app every hour and reloads into it.
- Moves the picture a few pixels every minute and can dim overnight (Settings).

## Checks
- Reboot and pull the power: it should come back to the display by itself.
- Turn Wi-Fi off for a few minutes and back on: the "may be out of date" note should clear.
- Leave it for 24 hours: the screen should never sleep.

## Extra, not required: a "done" button
A GPIO button on pin 17 could press the Got-it button through a small Python script using `gpiozero` and `xdotool`. Not built into the app.
