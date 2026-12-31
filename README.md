# Watch Party (v2.0)

Watch movies, TV shows, YouTube, and streaming sites together in tight sync — now rebuilt with a boutique cinema theater interface, custom player controls with reaction heatmaps & scene bookmarks, an instant built-in Demo Reel, scannable QR invites, studio-processed voice chat, and night recap cards.

## What's new in v2.0

- **Redesigned Boutique Cinema UI & Lobby:** Full-bleed atmospheric screening room lobby, live room preview card before joining (`GET /api/room/:code`), visual emoji avatar picker, memorable room codes (`amber-owl-42`), and **4 selectable theater themes** (*Obsidian*, *Velvet*, *Midnight*, *35mm Sepia*).
- **Zero-Scroll `100dvh` Theater Shell:** Video stage, unified playback/voice dock, and a **persistent 4-tab right rail** (*Chat*, *Up Next*, *Play*, *People*) fit cleanly on desktop with zero layout jumps.
- **Centered Empty-Stage Chooser + Instant 90s Demo Reel:** No dead black box on join — all 4 screening options live right inside the stage, plus a 1-click **Built-in Demo Reel** (*Midnight Projection*) rendered on HTML5 Canvas with ambient Web Audio chords so anyone can test sync, controls, heatmaps, snapshots, and ambilight without hunting for a file.
- **Custom Cinema Player Controls:** Crisp cross-platform SVG controls with seek bar hover preview, **reaction heatmap spikes**, **scene bookmark pins**, playback speed (`0.5×–2×`), **Picture & Fit tuning** (brightness, contrast, saturation, warmth, contain/cover), smooth radial **Ambilight glow**, PNG snapshots, and PiP.
- **Chat 2.0:** Unique message IDs, accurate `isMine` highlighting via `clientId`, hover action bar (**emoji reactions**, **reply threads**, **pin message**), inline `||spoiler||` blur-to-reveal syntax, live **typing indicator**, clickable timestamp chips, polls with **close/winner state**, and blurred plot-twist predictions.
- **Up Next 2.0 & Scene Moments:** SSRF-safe YouTube/Vimeo metadata lookup (`GET /api/oembed`) pulls real video titles & thumbnails, queue **reorder (`↑`/`↓`)**, **play directly**, **clear**, synced **Scene Moments / Bookmarks** bar, and shared Watchlist.
- **Movie Night Extras & Recap PNG:** 3×3 Trope Bingo with **3 genre packs** (*Action*, *Horror*, *Rom-Com*), 6-cue synthesized Web Audio soundboard (`Dun-dun`, `Rimshot`, `Pop!`, `Cheer`, `Clap`, `Buzzer`), Snack Break timer, `Night #N` streak counter, and an exportable **Night Recap PNG card** with room stats.
- **QR Invite, Shortcuts & Tester Feedback:** Zero-dependency SVG QR code modal (`web/qr.js`, works offline on LAN!) with WhatsApp/Telegram share links, `?` Keyboard Shortcuts cheatsheet, clickable Sync Health popover (RTT, clock offset, drift, force re-sync), and built-in Feedback modal (`POST /api/feedback`).
- **Security & Persistence Hardening:** Salted `scrypt` password hashing with constant-time compare (`crypto.timingSafeEqual`), full room state persistence (title, theme, password hash, lock settings, bingo, bookmarks, pins, stats), per-action rate limits, reconnect state preservation, and host crown transfer.

## What's included

| Path | Job |
|---|---|
| `server/index.js` | Node.js + `ws` room server, scrypt auth, `/api/ice`, `/api/room/:code`, SSRF-safe `/api/oembed`, `/api/feedback`, dynamic Open Graph previews, atomic JSON persistence (`data/rooms.json`) |
| `extension/sync.js` | Shared playback sync & drift-correction engine (reused by web, Chrome extension, and Android WebView) |
| `web/index.html`, `styles.css`, `app.js` | Zero-build dark cinema PWA with custom controls, 4-tab rail, and modals |
| `web/qr.js` | Zero-dependency Byte-mode SVG QR code generator (Versions 1–6) |
| `web/demo.js` | Built-in 90s interactive HTML5 Canvas + Web Audio Demo Reel |
| `web/lobby-bg.jpg`, `icon.svg`, `sw.js` | Cinema hero artwork, brand mark, and v2.0 network-first Service Worker |
| `extension/` | Chrome/Edge/Brave Manifest V3 extension (v2.0.0) for third-party sites |
| `android/` | Android WebView browser app with built-in sync agent & Wi-Fi LAN HTTP Range server |
| `test/smoke.js` | Automated sync engine, QR generator, DOM ID integrity, HTTP/security, and WebSocket protocol tests |

## 1. Run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## 2. Four ways to watch together

1. **Both Have the File (recommended — 100% original quality, zero buffer):** Pick the same local `.mp4`/`.webm` file or drag & drop it (plus `.srt`/`.vtt` subtitles) directly onto the stage. Includes automatic duration mismatch detection and lossless **Send Copy** over P2P DataChannel.
2. **Stream to Friend:** Only one person needs the file. Streams peer-to-peer over WebRTC with two-way controls (`Play/Pause`, `-10s/+10s`, seek, speed), 1.2s jitter buffer, 4s ICE restart debounce, and adaptive congestion/CPU step-down.
3. **YouTube & Links:** Paste YouTube, `.mp4`, `.webm`, or `.m3u8` (HLS) links with automatic oEmbed title/thumbnail previews, synced **Up Next Queue**, **Shared Watchlist**, YouTube **ad auto-pause**, and resume progress.
4. **Streaming Sites:** Share a browser tab with audio on desktop Chrome/Edge, or paste the room invite / scan the QR code in the Chrome extension or Android APK.

## 3. Built-in Voice Chat & Studio Audio Mixer

- **Movie audio chain:** `highpass → lowshelf → dialogue presence EQ → compressor → boost up to 350% → brickwall limiter (-1 dB)`.
- **Presets:** *Normal*, *Loud & Clear*, *Night Mode*, and *Cinema Bass*.
- **Voice chat:** 48 kHz mono, 96 kbps Opus, echo cancellation / noise suppression / auto-gain switches, live mic level meter + noise gate threshold, **Friends Boost** (up to 300%), per-peer volume & mute, **Deafen**, **Push-to-Talk** (hold `V`), smooth **auto-ducking**, **Mic Test (Self-Hear)**, **Output Device** picker, **Copy Diagnostics Report**, and **Voice FX** (*Normal*, *Walkie Radio*, *Deep Trailer*, *Chipmunk Bright*, *Sci-Fi Robot*).

## 4. Deploy on Render.com

1. Push to GitHub and create a **New → Web Service**.
2. Build command: `npm install` · Start command: `npm start`.
3. Optional environment variables:
   - `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` (recommended for 4G/5G/symmetric NATs)
   - `DISABLE_PERSISTENCE=1` (disables `data/rooms.json` and `data/feedback.jsonl`)

## 5. Verification

```bash
npm test
```

Runs unit checks for `extension/sync.js`, SVG validation for `web/qr.js`, DOM ID integrity across all `web/*.js` references, HTTP security/route tests, scrypt auth, SSRF guards, and full WebSocket + WebRTC signaling tests.
