# Watch Party (v0.2)

Watch movies, TV shows, YouTube, and streaming sites like Cinejoy together with synchronized play, pause, skip, and speed control.

## What's included

| Path | Job |
|---|---|
| `server/index.js` | Node.js + `ws` room server, playback conductor, peer list, and WebRTC signaling relay |
| `extension/sync.js` | Shared playback sync & drift-correction engine (used by web, extension, and Android) |
| `web/` | Dark cinema web app (`index.html`, `styles.css`, `app.js`) |
| `extension/` | Chrome/Edge/Brave Manifest V3 extension for syncing third-party sites (incl. cross-origin embeds like Cinejoy) |
| `android/` | Android WebView browser app with built-in sync agent and popup blocker |

## 1. Run locally

Requires Node.js 18+.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## 2. Four ways to watch together

1. **Local movie — only ONE person has it downloaded (default):**
   - Open the **Local Movie** tab, keep *"Stream directly to friends"* checked, and pick your video file (`.mp4`, `.webm`, etc.).
   - It streams peer-to-peer over WebRTC directly to your friends—no download and no upload wait.
   - **Two-way control:** your friends get a synced control bar (`Play/Pause`, `-10s / +10s`, seek slider, speed) that controls the host's video for everyone.
   - Desktop Chrome, Edge, or Firefox is needed to **host** a file stream; friends can **watch** from any browser or phone.
2. **Local movie — both have the same file:**
   - Uncheck *"Stream directly to friends"* and both pick the same file for lossless original-quality sync using zero upload bandwidth.
3. **Share a tab / Cinejoy (no extension needed):**
   - Open the **Share Tab / Cinejoy** tab and click **Share browser tab or window**.
   - In Chrome/Edge, select the **Tab** running Cinejoy and check **"Also share tab audio"**.
4. **Links (YouTube, `.mp4`, `.webm`, `.m3u8` HLS):**
   - Paste the link into the **Link / YouTube** tab and click **Load for room**.

> Note: Screen/tab sharing requires `https://` (or `http://localhost`). Direct WebRTC P2P works over standard STUN servers; very strict corporate/symmetric NATs may need a TURN relay.

## 3. Chrome / Edge / Brave Extension (native Cinejoy sync)

1. Go to `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `extension/` folder.
2. Open the video page (start playback once so the embedded player loads).
3. Click the Watch Party Sync icon, paste your room's **Invite link** (from the web app's *Extension Sync* tab), and pick the top video.
4. A small floating status pill appears on the video with a one-click disconnect button.

## 4. Put it online (Render.com)

1. Push this folder (without `node_modules`) to GitHub.
2. On Render, create a **New → Web Service** from your repo:
   - Build command: `npm install`
   - Start command: `npm start`
3. Share your `https://...` URL (free tier sleeps when idle, so the first visit takes ~30s to wake).

## 5. Android APK (built via GitHub Actions)

`.github/workflows/apk.yml` builds `android/app/build/outputs/apk/debug/app-debug.apk` automatically when `android/**` changes (or manually from the **Actions → Build APK** tab).

## Verification

Check syntax and run the automated server + sync engine smoke tests:

```bash
npm test
```
