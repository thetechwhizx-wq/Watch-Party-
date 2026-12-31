# Watch Party (v4.0)

Watch movies, TV shows, YouTube, and streaming sites together in tight sync — an app-store-ready boutique cinema screening room across **Web**, **Chrome Extension**, and **Android APK** with zero room codes, smooth adaptive WebRTC streaming, **10s Stone · Paper · Scissors**, **10s Movie Trivia Blitz**, **Spin the Movie Wheel**, **Movie Ratings & Diary**, **Co-Host / Moderation**, **Slow Mode**, **Ambient Soundscapes**, **Privacy & Safety Center**, and automatic **GitHub Releases** APK publishing.

## Download Latest Android APK

- **Direct Download (Recommended):** Go to [**Releases → Latest (`v4.0`)**](https://github.com/thetechwhizx-wq/Watch-Party-/releases/latest) and download `watch-party-v4.0.apk`.
- **CI Artifact:** Go to **Actions → Build APK → latest run → `watch-party-apk`**.
- **Version:** `versionCode = 40` · `versionName = "4.0"` (custom adaptive cinema launcher icon + haptic feedback).

## What's New in v4.0 (22 New Features)

### Social & Party Games
1. **10s Movie Trivia Blitz** — Server-authoritative 18-question cinema trivia (`trivia-start`, `trivia-answer`, `trivia-result`) with hidden picks until reveal, early resolve, streak/points scoreboard, floating room-wide banner, offline practice mode, and `/trivia`.
2. **Spin the Movie Wheel** — Animated HTML5 Canvas roulette wheel with cubic ease-out spin, server-authoritative `crypto.randomInt` pick, one-tap **Load Watchlist**, Android native wheel dialog, and `/wheel`.
3. **RPS Room Leaderboard** — Persistent win counters tracked across rounds in `rpsScores` and shown as score pills.
4. **Rate Tonight's Movie (1–5★)** — Post ratings + mini-reviews that compute a live room average badge and save straight to the Movie Diary (`/rate`).
5. **Persistent Movie Diary** — Chronological screening log stored per room across server restarts with average star ratings, vote counts, and latest review notes.
6. **Mood / Vibe Pulse** — Quick emotional status pills (*Hyped*, *Cozy*, *Mind-Blown*, *Scared*, *Laughing*, *Sleepy*) synced across the People tab and Android.

### Moderation, Trust & App-Store Readiness
7. **Co-Host / Moderator Roles** — Hosts can promote/demote trusted peers (`cohost-toggle`) who can clear chat, delete messages, close polls, moderate rooms, and bypass slow mode.
8. **Chat Slow Mode** — Host-configurable anti-spam cooldown (`Off`, `3s`, `10s`, `30s`) enforced server-side with live `chat-error` feedback.
9. **Message Edit & Delete** — Senders can edit (`msg-edit`, marked *(edited)*) or delete their own messages; Hosts/Co-Hosts can remove any message (`msg-delete`).
10. **Local Mute-in-Chat** — One-tap per-peer chat hiding without kicking anyone from the room.
11. **User Safety Reporting** — Direct `⚑` report action wired into `POST /api/feedback` (`category: 'safety'`).
12. **Dedicated Privacy & Safety Policy (`/privacy`)** — Standalone store-ready privacy page + in-app **Privacy & Safety** modal explaining zero-account local storage, encryption, and safety controls.
13. **Auto-Published GitHub Releases APK** — `.github/workflows/apk.yml` triggers on `android/**`, `web/**`, `extension/sync.js`, and uploads `watch-party-v4.0.apk` to **both** Actions Artifacts and **Releases (`latest`)**.
14. **Adaptive Android Launcher Icon** — Custom cinema projector/gold-frame vector icon (`ic_launcher` + `ic_launcher_round`).

### Cinema Playback, Audio & Comfort
15. **Auto-Play Next 10s Countdown** — Polished overlay with **Play Now** and **Cancel** buttons when a queued video finishes.
16. **Scene Chapters (`[` / `]`)** — Instant jump to previous/next saved moment bookmark via buttons or keyboard shortcuts.
17. **Picture Zoom & Mirror Flip** — Fine zoom slider + horizontal flip toggle inside **Picture & Fit**.
18. **A–B Scene Loop** — Set Loop A / Loop B timestamps to replay favorite moments seamlessly.
19. **Subtitle Font & Position** — Choose *Sans / Serif / Mono* fonts and *Normal / Raised / High* vertical offset.
20. **Theater Ambient Soundscapes** — Zero-asset synthesized Web Audio *Rain*, *Fireplace*, and *Vinyl Crackle* mixer tracks with volume slider.
21. **Sleep Timer** — Auto-pause playback after 15 or 30 minutes (`/sleep 15`, `/sleep 0`) on both Web and Android.
22. **Export Room Summary (`.md`) & First-Time Onboarding** — One-click Markdown export of moments, ratings, diary, and watchlist; dismissible 3-step quick-start tip; join chime toggle; desktop bottom-right toasts; Android haptic feedback.

## Highlights from v3.0 & Earlier

- **Zero Room Codes:** Simple **Room Name + Password** lobby with Create/Join switch and invite links.
- **Smooth Adaptive WebRTC Streaming:** 30fps caps, per-sender bitrate/priority tuning, adaptive viewer jitter buffer, buffering retry overlay, and tuned `LanFileServer.kt` (`TCP_NODELAY`, 256 KB buffer).
- **10s Stone · Paper · Scissors Decider:** Secret picks until reveal, early resolve, multi-player winners, confetti & cheer SFX.
- **Boutique Cinema UI & Themes:** `lobby-bg.jpg` projector backdrop, 4 themes (*Obsidian*, *Velvet*, *Midnight*, *35mm Sepia*), Ambilight glow, Voice Studio spectrum visualizer, QR invites, Demo Reel, and `/feedback` Insights Dashboard.

## Architecture

| Path | Job |
|---|---|
| `server/index.js` | Node.js + `ws` server (v4.0.0), Co-Host/Slow Mode, Trivia Blitz, Movie Wheel, Ratings/Diary, 10s RPS, scrypt auth, `/privacy`, `/api/ice`, `/api/rooms`, `/api/oembed`, `/api/feedback`, JSON persistence |
| `extension/sync.js` | Shared playback sync & drift-correction engine with `getDiagnostics()` |
| `web/` | Zero-build dark cinema PWA (`index.html`, `privacy.html`, `feedback.html`, `styles.css`, `app.js`, `qr.js`, `demo.js`, `lobby-bg.jpg`, `icon.svg`, `manifest.json`, `sw.js`) |
| `extension/` | Chrome/Edge/Brave Manifest V3 extension (v4.0.0) with Trivia, Wheel & RPS overlay alerts |
| `android/` | Android WebView app (v4.0, `versionCode 40`) with adaptive vector icon, haptics, native RPS, Trivia Blitz, Movie Wheel, Ratings, Vibe Pulse, Sleep Timer, Share Summary, Privacy dialog & `LanFileServer` |
| `test/` | `smoke.js` + `integration.js` covering sync, QR, DOM IDs, `/privacy`, room-name/password routing, RPS, Co-Host, Slow Mode, message edit/delete, Trivia Blitz, Movie Wheel, Ratings/Diary, 5-user stress, persistence restart, and `FEEDBACK_TOKEN` |

## Run Locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000` (`/privacy` for Privacy & Safety, `/feedback` for Feedback Insights Dashboard).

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
