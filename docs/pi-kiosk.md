# Wall screens on a Raspberry Pi

The wall screen is the same app as everywhere else. Opening `/#/display` once turns on "This is a wall screen" for that device and goes to Today. This guide makes a Pi show it on boot. Use the same steps for each screen: they can be on different networks.

Not yet tried on real hardware: follow it once and fix any step that differs on your model.

## You need
Raspberry Pi 4 or 5 (a Pi 3 works), a good 32 GB or larger card, the official power supply, a touchscreen (a full HD one on its side suits the layout best), and speakers or HDMI audio for the chime.

## Steps
1. **Image.** Raspberry Pi Imager, "Raspberry Pi OS (64-bit)" with desktop. In the settings dialog set the hostname, a user, **Wi-Fi** and "enable SSH".
2. **Auto-login.** `sudo raspi-config` → System Options → Boot / Auto Login → Desktop Autologin.
3. **No blanking.** `raspi-config` → Display Options → Screen Blanking → No.
4. **Autostart.** Copy `scripts/pi/autostart.example` to `~/.config/labwc/autostart` and put your app's address in. For a portrait screen keep `--transform 90` (or 270); for a landscape one delete it. If touches land in the wrong place after turning the picture, map the touchscreen to the output in `~/.config/labwc/rc.xml`: `<touch deviceName="NAME" mapToOutput="HDMI-A-1" />` (`libinput list-devices` gives the name). It runs Chromium with `--kiosk` and `--autoplay-policy=no-user-gesture-required`, which lets the chime play without a first touch.
5. **Audio.** Right-click the speaker icon (or `raspi-config` → System Options → Audio) and choose HDMI or headphones. For spoken reminders: `sudo apt install speech-dispatcher espeak-ng`, then restart. In the app, Settings → This device → Try it.
6. **Sync.** On each screen, Settings → Sync → sign in with the same email. A code comes by email. See `sync.md`.
7. **Watchdog.** The commented section at the bottom of the example restarts the browser within a minute if it dies.
8. **Power cuts.** Use a quality card and the official supply. For extra safety, `raspi-config` → Performance Options → Overlay File System makes the card read-only (turn it off when you want to change things).

## What the app does for you
- Keeps the screen on with the Wake Lock API where allowed (the OS settings above are the fallback).
- Shows its own keyboard when you tap a text box, and goes back to Today after 3 minutes untouched (not while cooking or shopping).
- Asks Google for the calendar again when the screen wakes or Wi-Fi returns, and says so on Today if it cannot.
- Looks for a new version of the app every hour and reloads into it.
- Moves the picture a few pixels every minute and dims from 11 PM to 7 AM. A touch brightens it for a minute.

## Checks
- Reboot and pull the power: it should come back to Today by itself, still signed in.
- Turn Wi-Fi off for a few minutes and back on: the note about the calendar should clear.
- Tap a reminder on one screen: it should clear on the others within a few seconds.
- Leave it for 24 hours: the screen should never sleep.

## Extra, not required: a "done" button
A GPIO button on pin 17 could press the Got-it button through a small Python script using `gpiozero` and `xdotool`. Not built into the app.
