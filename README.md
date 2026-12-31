# Watch Party (v3.0)

Watch movies, TV shows, YouTube, and streaming sites together in tight sync — transformed into a boutique cinema screening room across **Web**, **Chrome Extension**, and **Android APK** with zero room codes, smooth adaptive WebRTC streaming, a live 10-second **Stone · Paper · Scissors** movie decider, custom player controls, reaction heatmaps, scene bookmarks, an instant built-in Demo Reel, studio audio spectrum visualization, QR invites, and a tester feedback insights dashboard.

## What changed in v3.0

- **Zero Room Codes — Room Name + Password:** Removed exposed room code inputs, generators, and copy-code clutter across the **Web app**, **Chrome extension**, and **Android APK**. Create or join rooms with a simple **Room Name + Password** (with automatic disambiguation when two rooms share a name, invite-link routing under the hood, and rate-limited join attempts).
- **Clearer, Effortless UI/UX Redesign:** New **Create Room | Join Room** segmented switch in the lobby with plain-language labels, unambiguous placeholders, and a public listing toggle; cleaner topbar showing only the Room Name; clear `Time` label in chat; and quick **Who picks? (10s)** + **Watch 90s Demo Reel** buttons right inside the empty stage.
- **Stream Buffering Fix (WebRTC + LAN):**
  - Host `captureStream(30)` (24fps on mobile) and screen share capped at 30fps so 60fps/4K files don't choke the encoder.
  - Per-sender `maxFramerate`, `priority: 'high'`, `networkPriority: 'high'`, audio bitrate cap, and safe SDP `b=AS:` / `x-google-start-bitrate` bandwidth tuning.
  - Viewer `iceCandidatePoolSize: 4`, adaptive `jitterBufferTarget` (750ms → 1500ms on Wi-Fi hiccups, recovers back down when clean), `disableRemotePlayback`, and a clean **Buffering overlay** with **Retry Connection** and hint to use *Both Have the File*.
  - Bidirectional host quality recovery (steps down promptly on congestion/CPU limits and recovers smoothly after sustained healthy ticks) + relay warning toast + host background-tab warning.
  - Android `LanFileServer.kt` tuned with `TCP_NODELAY`, `256 KB` send buffer, `128 KB` read/write buffer, and `Cache-Control: no-store`.
- **Stone · Paper · Scissors (10s Decider):** Server-authoritative 10-second countdown game (`rps-start`, `rps-pick`, `rps`, `rps-result`) with **secret picks until reveal**, early reveal when all connected players lock in, 2-player and N-player win/draw logic, dramatic reveal + confetti + cheer SFX announcing **`"[Winner] wins — they get to decide!"`**, floating room-wide banner when started from another tab, `/rps` slash command, and offline **vs House Bot** practice mode.
- **Full Android APK v3.0 Parity (`versionCode = 30`, `versionName = "3.0"`):** Redesigned cinema home screen, **Room Name + Password** dialog, native **10s Stone · Paper · Scissors** dialog (`CountDownTimer`), incoming **`ACTION_SEND` share target** (share YouTube/invite links straight into the APK!), native **Raise Hand**, **Quick Emoji Reactions**, slash commands (`/roll`, `/flip`, `/shrug`, `/rps`, `/hand`), Android **Share Invite Sheet**, **Demo Reel**, and **Feedback Insights** shortcuts.
- **Chrome Extension v3.0:** Room Name + Password join UI, silent invite-link room ID parsing, quick emoji reactions, `Alt+Shift+S` re-sync, and live **Stone · Paper · Scissors** overlay alerts.

## Earlier highlights (v2.0–v2.3)

- **Boutique Cinema UI & Themes:** Full-bleed projector-beam screening room backdrop (`web/lobby-bg.jpg`), live room preview, emoji avatar picker, **4 theater themes** (*Obsidian*, *Velvet*, *Midnight*, *35mm Sepia*), and **Happening Now** public rooms directory (`GET /api/rooms`).
- **Custom Cinema Controls & Audio Studio:** Seek hover preview, reaction heatmap spikes, scene bookmark pins, **Skip Intro (+85s / `S`)**, **Picture & Fit tuning** + **21:9 CinemaScope & 4:3 Classic masks**, radial **Ambilight glow**, PNG snapshots, **Voice Studio** with live spectrum visualizer, noise gate, dialogue clarity EQ, auto-ducking, and Voice FX.
- **Chat 2.0, Up Next & Extras:** Reactions, reply threads, pins, `||spoiler||`, typing indicators, chat filters, polls with close/winner state, blurred predictions, 12+ slash commands, queue reorder, searchable `.srt/.vtt` cue browser, Continue Watching history, 3×3 Trope Bingo (3 genre packs), soundboard, Snack Break timer, **Night Recap PNG**, QR invites, and `/feedback` Insights Dashboard with CSV export (`FEEDBACK_TOKEN` guarded).

## Architecture

| Path | Job |
|---|---|
| `server/index.js` | Node.js + `ws` server (v3.0.0), Room Name + Password resolution, scrypt auth, 10s RPS engine, `/api/ice`, `/api/rooms`, `/api/room/:id`, SSRF-safe `/api/oembed`, `/api/feedback`, OG previews, JSON persistence |
| `extension/sync.js` | Shared playback sync & drift-correction engine with `getDiagnostics()` |
| `web/` | Zero-build dark cinema PWA (`index.html`, `feedback.html`, `styles.css`, `app.js`, `qr.js`, `demo.js`, `lobby-bg.jpg`, `icon.svg`, `manifest.json`, `sw.js`) |
| `extension/` | Chrome/Edge/Brave Manifest V3 extension (v3.0.0) |
| `android/` | Android WebView app (v3.0, `versionCode 30`) with native RPS, share target & tuned `LanFileServer` |
| `test/` | `smoke.js` + `integration.js` covering sync, QR, 321 DOM IDs, room-name/password routing, RPS 10s engine, 5-user stress, persistence restart, and `FEEDBACK_TOKEN` |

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
npm run test:all
```

Android APKs are built in GitHub Actions via `.github/workflows/apk.yml` when `android/**` is pushed.
