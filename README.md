# Pomo — Focus Timer & Work Tracker

A simple, local-first Pomodoro timer designed for both phone and desktop. No account, no cloud, and no build step required.

## Features

- **Wall-clock accurate Pomodoro timer**: Uses real timestamps so the timer stays accurate even if your phone locks or the browser tab sleeps. Persists running timers across reloads.
- **Work-time tracking**:
  - Automatically logs every completed focus block.
  - **Finish & Log** early after 30+ seconds so partial work is never lost.
  - **Manual time entry** (`+ Log Time`) plus edit/delete for any session.
  - **Today / Last 7 Days / Streak / All Time** stats, daily goal bar, and interactive 7-day bar chart.
  - Optional task labels with one-tap recent chips.
- **Mobile-first PWA**:
  - Installable via **Add to Home Screen** on iPhone and Android.
  - Screen Wake Lock option to prevent dimming while on a desk stand.
  - Synthesized Web Audio chime + vibration + optional notifications.
  - Light, Dark, and System themes.
- **Sync-ready local storage**:
  - Every session is stored locally in `localStorage` with a UUID, ISO timestamps, `updatedAt`, and soft-delete tombstones (`js/storage.js`).
  - Export/Import JSON performs an **idempotent merge by ID**, so you can already move history between phone and desktop without duplicates—and drop in a cloud sync adapter later without touching the UI.

## Running Locally

Start the zero-dependency Python server from this folder:

```bash
python3 serve.py
```

- **On your Mac**: Open `http://localhost:8080`
- **On your phone (same Wi-Fi)**: Open the `http://<your-mac-ip>:8080` URL printed in the terminal.

## Using on Your Phone (Even Away from Home)

1. **Quick Home Screen Shortcut (Local Wi-Fi)**:
   - **iPhone (Safari)**: Open the URL -> tap **Share** -> **Add to Home Screen**.
   - **Android (Chrome)**: Open the URL -> tap menu (`⋮`) -> **Add to Home screen** / **Install app**.
2. **Full Offline Phone App Anywhere (Recommended for Daily Mobile Use)**:
   - Because phone browsers enable offline Service Worker caching over **HTTPS**, host this static folder for free on **GitHub Pages**, **Cloudflare Pages**, or **Netlify Drop** (just drag this folder in).
   - Your work data still stays **100% local on your phone**—nothing is sent to any server—and once added to your Home Screen, it works offline anywhere (planes, cafes, without your Mac running).

## Future Cloud Sync Architecture

All persistence goes through `LocalStorageAdapter` in `js/storage.js`. Every session includes `id`, `startedAt`, `endedAt`, `durationSec`, `updatedAt`, and `deletedAt`. Adding mobile <-> desktop sync later only requires implementing a sync adapter that pushes/pulls changes using the same Last-Write-Wins merge logic already built into `importBackup()`.
