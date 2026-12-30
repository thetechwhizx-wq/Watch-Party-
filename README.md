# Watch Party (v0.9)

Watch movies, TV shows, YouTube, and streaming sites like Cinejoy together with tight playback sync, studio-processed movie loudness, built-in voice chat, and zero-build deployment.

## What's included

| Path | Job |
|---|---|
| `server/index.js` | Node.js + `ws` room server, playback conductor, peer list, WebRTC signaling relay, `/api/ice`, atomic JSON persistence (`data/rooms.json`, 30-day TTL), security headers, dynamic Open Graph room previews |
| `extension/sync.js` | Shared playback sync & drift-correction engine (reused by web, Chrome extension, and Android WebView) |
| `web/` | Mobile-first dark cinema PWA (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon.svg`) |
| `extension/` | Chrome/Edge/Brave Manifest V3 extension for syncing third-party sites (incl. cross-origin embeds like Cinejoy) |
| `android/` | Android WebView browser app with built-in sync agent, popup/ad-redirect shield, local Wi-Fi HTTP Range LAN server (`LanFileServer.kt`), and in-app GitHub Releases update check |
| `test/smoke.js` | Automated unit, DOM ID integrity, HTTP header/route, and full WebSocket protocol tests |

## 1. Run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## 2. Four ways to watch together

1. **Both Have the File (recommended — 100% original quality, zero buffer):**
   - Both friends tap **Both Have the File** and pick the same local file (`.mp4`/`.webm` recommended).
   - File duration mismatch warnings catch wrong cuts automatically.
   - Tip: drag & drop a video or `.srt`/`.vtt` subtitle file directly onto the stage on desktop.
   - Tip: use **Send Copy** (P2P WebRTC DataChannel, 64 KB chunks) to send a lossless copy of a movie/episode directly to a friend.
2. **Stream to Friend (only one person has it):**
   - Tap **Stream to Friend** and select your file. It streams peer-to-peer over WebRTC with two-way controls (`Play/Pause`, `-10s/+10s`, seek bar, speed) and adaptive congestion/CPU step-down.
   - On Android Wi-Fi, tap the status bar → **Share movie on Wi-Fi (LAN lossless)** to serve original quality via HTTP/1.1 `Range` (206 Partial Content).
3. **YouTube / Queue / Watchlist:**
   - Paste a YouTube, `.mp4`, `.webm`, or `.m3u8` (HLS) link. Includes synced **Up Next Queue**, **Shared Watchlist**, YouTube **ad detection + optional auto-pause**, and resume progress.
4. **Cinejoy / Sites:**
   - On desktop Chrome/Edge, click **Share browser tab** (check *"Also share tab audio"*).
   - On mobile, open the room in the **Watch Party Android APK** (browse any site, tap **Send Page**, or paste an invite link with optional room password).
   - On desktop third-party tabs without screen sharing, use the **Chrome Extension**.

## 3. Built-in Voice Chat & Studio Audio Mixer

- **Movie audio chain:** `highpass → lowshelf → dialogue presence EQ → compressor → boost up to 350% → brickwall limiter (-1 dB)`.
- **Presets:** *Normal*, *Loud & Clear*, *Night Mode*, and *Cinema Bass*.
- **Voice chat:** 48 kHz mono, 96 kbps Opus, echo cancellation / noise suppression / auto-gain toggles, live mic level meter + noise gate, **Friends Boost** (up to 300%), per-peer volume sliders & local mute, **Deafen**, **Push-to-Talk** (hold `V` or button), smooth **auto-ducking**, **Mic Test (Self-Hear)**, **Output Device** picker, **Diagnostics** readout, and **Voice FX** (*Normal*, *Walkie Radio*, *Deep Trailer*, *Chipmunk Bright*, *Sci-Fi Robot* ring-modulator).

## 4. Movie-Night Extras

- **Fun ▾ drawer:** Snack Break / Intermission timer, synthesized Web Audio soundboard (`Dun-dun`, `Rimshot`, `Pop!`, `Cheer`), blurred plot-twist predictions, synced 3×3 trope bingo + confetti, PNG scene snapshot card, `Night #N` streak counter, Lights Off dim mode, and 1 fps Ambilight glow.
- **Room controls & chat:** Host lock/auto-pause-on-buffer/room password/kick/clear chat, 3-2-1 countdown on all-ready, shared `.srt/.vtt` subtitles (style + `±0.5s` offset), timestamped chat moments, safe clickable URLs, quick polls, Picture-in-Picture, MediaSession controls, and PWA home-screen install.

## 5. Chrome / Edge / Brave Extension

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `extension/`.
2. Start playing the video on the page.
3. Click the **Watch Party Sync** icon, paste your room's invite link (and optional password), and choose the main video.

## 6. Deploy on Render.com

1. Push to GitHub.
2. Create a **New → Web Service** from the repo:
   - Build command: `npm install`
   - Start command: `npm start`
3. Optional environment variables for restrictive/symmetric NATs (4G/5G P2P streaming & voice):
   - `TURN_URL` (comma-separated `turn:` / `turns:` URLs)
   - `TURN_USERNAME`
   - `TURN_CREDENTIAL`
   - `DISABLE_PERSISTENCE=1` (optional; disables `data/rooms.json`)

`/api/ice` serves configured STUN/TURN servers automatically. Free-tier Render services sleep when idle (~20–30s cold start).

## 7. Android APK (GitHub Actions)

`.github/workflows/apk.yml` compiles `android/app/build/outputs/apk/debug/app-debug.apk` whenever `android/**` changes (or manually via **Actions → Build APK**). Version `0.9` (`versionCode = 9`).

## 8. Verification

`.github/workflows/test.yml` runs syntax checks on all JS files and `npm test` on every push/PR:

```bash
npm test
```
