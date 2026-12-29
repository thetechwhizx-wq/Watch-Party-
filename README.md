# Watch Party (version 0.1)

## How it works
The server is a conductor: it remembers "playing or paused, at what position, since when".
Each person plays their own copy of the video. `extension/sync.js` keeps it on the conductor's beat.
It ignores events that already match the room, which prevents endless play/pause echoes.

| File | Job |
|---|---|
| server/index.js | rooms, chat, playback state |
| extension/sync.js | sync and drift correction (used by web and extension) |
| web/index.html | room page, file/link player, chat, reactions |
| extension/ | finds and controls videos on other sites |

## 1. Run on your laptop
Install Node.js 18+, open a terminal in this folder, then:

    npm install
    npm start

Open http://localhost:3000.
**Test:** open it in two windows, join the same room, load the same MP4 in both.
Play, pause and skip in one; the other should follow.

## 2. Install the extension
Open chrome://extensions, turn on Developer mode, click "Load unpacked", choose the `extension` folder.
**Test:** open a page with a video in two windows. In each, click the extension, enter the server and the same room code, pick the video.

## 3. Put it online (so your friend can join)
1. Create a GitHub repository and upload this folder (without node_modules).
2. On render.com choose New > Web Service and select the repository.
3. Build command `npm install`, start command `npm start`, then deploy.
4. Share your https://... address. Send your friend the `extension` folder too.

Free hosting may sleep when idle, so the first visit can be slow.
**Test:** join from your laptop and a phone on mobile data.

## Using it
- Files or direct links: open the site, join, share the invite link, both load the video.
- Other websites: both open the same page, then use the extension with the same server and room.
  Keep the site tab for video and the web app tab for chat.

## Common mistakes
- Using "localhost" as the server when your friend is elsewhere. Use the online address.
- Loading different cuts of a video. Compare the durations shown in chat.
- Editing the extension and not pressing Reload in chrome://extensions.
- After reloading the extension, also refresh the video page.

## Not included yet / limitations
- No accounts, database, watch history, host controls or passwords. Anyone with the room code can join.
- Phones can play YouTube links, direct video links and local files. They can't control other websites.
- YouTube sync is less precise than file sync, and ads can disrupt it.
- Plain JavaScript and `ws`, not Next.js, TypeScript and Socket.IO. No automated tests.
- Videos in players embedded from another domain may not be listed.
- DRM sites such as Netflix are unsupported and may show errors if you skip.
- Ads can disrupt sync. If a site swaps its video or you change page, pick it again.

## Test on phones (after putting it online)
Join from two phones. Paste a YouTube link on one: both should load it. Play, pause and skip from each.
Then lock one phone for 30 seconds and unlock it: it should catch up.

## Android app (syncs videos on other websites)
The app is a small browser. It adds `sync.js` to each page you open, and holds the server connection
itself so the website can't block it.

### Build the APK (no Android Studio needed)
1. Upload this whole folder to your GitHub repository, including `.github`. It is a hidden folder:
   if it's missing, use Add file > Create new file, name it `.github/workflows/apk.yml` and paste the contents.
2. Open the Actions tab, wait for "Build APK", and download `watch-party-apk` at the bottom of the run.
3. Unzip it, copy `app-debug.apk` to both phones and allow installing from that source.
   To install a newer build, uninstall the old one first.

### Use and test
1. Deploy the server first (step 3 above).
2. On both phones tap Room, enter the same https server address and code.
3. On one phone open a video page, then tap "Send page to friend".
4. Wait for "Video found" on both, then test play, pause and skip from each phone.
5. Test a plain MP4 page first, then the sites you care about.

### Limits
No chat box in the app yet. It syncs the largest video on the page. Ads, DRM sites and sites that
block in-app browsers or logins may not work. A page you visit could send playback commands to your room.
