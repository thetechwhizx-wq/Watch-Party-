# Watch Party (v2.3)

Watch movies, TV shows, YouTube, and streaming sites together in tight sync — transformed into a boutique cinema screening room with custom player controls, reaction heatmaps, scene bookmarks, an instant built-in Demo Reel, live public rooms, studio audio spectrum visualization, searchable subtitles, QR invites, and a tester feedback insights dashboard.

## What changed since v0.9

- **Boutique Cinema UI & Lobby (`/`):** Full-bleed atmospheric screening room hero artwork, live room preview before joining (`GET /api/room/:code`), visual 5×2 emoji avatar picker popover, memorable room codes (`amber-owl-42`), **4 selectable theater themes** (*Obsidian*, *Velvet*, *Midnight*, *35mm Sepia*), and **Happening Now** live public rooms directory (`GET /api/rooms`, opt-in only for open non-password rooms).
- **Zero-Scroll `100dvh` Theater Shell:** Single-line sticky topbar with clickable **Sync Health Popover** (RTT, clock offset, drift, mode, force re-sync) and `⋯` More menu; video stage, unified playback/voice dock, and a **persistent 4-tab right rail** (*Chat*, *Up Next*, *Play*, *People*).
- **Centered Empty-Stage Chooser + 90s Built-in Demo Reel:** All 4 screening choices live right inside the stage on join alongside a 1-click **Built-in Demo Reel** (*Midnight Projection*, HTML5 Canvas + ambient Web Audio chords) with full offline fallbacks for bookmarks, heatmap spikes, soundboard, bingo, and intermissions.
- **Custom Cinema Player Controls:** Crisp cross-platform SVG controls with seek bar hover preview, **reaction heatmap spikes**, **scene bookmark pins**, **Skip Intro (+85s / `S`)**, playback speed (`0.5×–2×`), **Picture & Fit tuning** (brightness, contrast, saturation, warmth, contain/cover, plus **21:9 CinemaScope & 4:3 Classic frame masks**), smooth radial **Ambilight glow**, PNG snapshots, and PiP.
- **Chat 2.0 + Slash Commands:** Unique message IDs, accurate `isMine` via `clientId`, hover action bar (emoji reactions, reply threads, pin message), inline `||spoiler||` blur-to-reveal, live **typing indicator**, clickable timestamp chips, **Chat Filter** (*All / Messages / Polls / Timestamps*), polls with **close/winner state**, blurred predictions, and **12 slash commands** with autocomplete popup (`/help`, `/shrug`, `/roll`, `/flip`, `/me`, `/time`, `/ready`, `/hand`, `/skip`, `/break`, `/theme`, `/clear`).
- **Up Next 2.0, Subtitle Search & Watch History:** SSRF-safe YouTube/Vimeo metadata lookup (`GET /api/oembed`), queue **reorder (`↑`/`↓`)**, **play directly**, **clear**, synced **Scene Moments / Bookmarks**, **Shared Watchlist** with 1-click **Poll room** button, **searchable subtitle cue browser** (click any quote to jump straight there!), and **Continue Watching** history shelf with progress bars.
- **People, Voice Studio & Visualizer:** Raise/lower hand (`H` key / button) with glowing amber badge, custom status chips, Host transfer crown, `Host locked` indicator pill for guests, **Live Audio Spectrum Visualizer** canvas inside the Audio Studio modal, custom dark pill toggles, **Copy Diagnostics Report**, and **Voice FX** (incl. *Sci-Fi Robot* ring-modulator).
- **Movie Night Extras & Recap PNG:** 3×3 Trope Bingo with **3 genre packs** (*Action*, *Horror*, *Rom-Com*), 6-cue synthesized Web Audio soundboard (`Dun-dun`, `Rimshot`, `Pop!`, `Cheer`, `Clap`, `Buzzer`), Snack Break timer, `Night #N` streak counter, and crisp exportable **Night Recap PNG card**.
- **QR Invites, Feedback Insights & PWA Share Target:** Zero-dependency SVG QR code modal (`web/qr.js`, works offline on LAN), `?` Keyboard Shortcuts cheatsheet, in-app **Feedback modal** (`POST /api/feedback`), standalone **Feedback Insights Dashboard** (`/feedback` with stats, category breakdown, search/filter, and **CSV export**, secured by `FEEDBACK_TOKEN` or localhost-only), and Android **PWA `share_target`** (`Share → Watch Party`).
- **Chrome Extension v2.1 & Shared Sync Engine:** Floating shadow-DOM pill upgraded with quick emoji reactions (`😂 🔥 ❤️`) and `Alt+Shift+S` instant re-sync; `extension/sync.js` now exposes `getDiagnostics()`.
- **Security & Persistence:** Salted `scrypt` password hashing with `crypto.timingSafeEqual`, full room state persistence (title, theme, `isPublic`, password hash, lock settings, bingo, bookmarks, pins, stats), per-action rate limits, and reconnect state preservation.

## Architecture

| Path | Job |
|---|---|
| `server/index.js` | Node.js + `ws` room server, scrypt auth, `/api/ice`, `/api/rooms`, `/api/room/:code`, SSRF-safe `/api/oembed`, `/api/feedback` (POST + protected GET/CSV), dynamic Open Graph previews, atomic JSON persistence |
| `extension/sync.js` | Shared playback sync & drift-correction engine with `getDiagnostics()` |
| `web/` | Zero-build dark cinema PWA (`index.html`, `feedback.html`, `styles.css`, `app.js`, `qr.js`, `demo.js`, `lobby-bg.jpg`, `icon.svg`, `manifest.json`, `sw.js`) |
| `extension/` | Chrome/Edge/Brave Manifest V3 extension (v2.1.0) for third-party sites |
| `android/` | Android WebView browser app with built-in sync agent & Wi-Fi LAN HTTP Range server |
| `test/smoke.js` | Automated sync engine, QR generator, DOM ID integrity (296 IDs), HTTP/security/feedback/public-rooms, and WebSocket/WebRTC tests |

## Run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000` (and `http://localhost:3000/feedback` for the local Feedback Insights Dashboard).

## Deploy on Render.com

1. Push to GitHub and create a **New → Web Service**.
2. Build command: `npm install` · Start command: `npm start`.
3. Optional environment variables:
   - `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` (recommended for 4G/5G/symmetric NATs)
   - `FEEDBACK_TOKEN` (protects `GET /api/feedback` and `/feedback` on public deployments)
   - `DISABLE_PERSISTENCE=1` (disables `data/rooms.json` and `data/feedback.jsonl`)

## Verify

```bash
npm test
```
