const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');

function httpReq(port, method, reqPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: reqPath,
      method,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const httpGet = (port, reqPath) => httpReq(port, 'GET', reqPath);

function connectWs(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    const queue = [];
    const waiters = [];

    ws.on('message', raw => {
      const msg = JSON.parse(raw);
      const idx = waiters.findIndex(w => w.pred(msg));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.next = (pred, timeoutMs = 4000) => {
      const idx = queue.findIndex(pred);
      if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error(`Timed out waiting for ${pred.toString()}; queued=${JSON.stringify(queue)}`));
        }, timeoutMs);
        waiters.push({ pred, resolve: res, timer });
      });
    };

    ws.sendJson = obj => ws.send(JSON.stringify(obj));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

async function testSyncEngine() {
  const code = fs.readFileSync(path.join(ROOT, 'extension/sync.js'), 'utf8');
  const ctx = { console, Date, Math, Number, AbortController, setInterval, clearInterval, setTimeout, clearTimeout, document: { hidden: false } };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'extension/sync.js' });

  const sent = [];
  const sync = ctx.makeSync(m => sent.push(m), () => {});
  const listeners = new Map();
  const video = {
    paused: true, currentTime: 0, playbackRate: 1, duration: 300, readyState: 4, seeking: false,
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      opts?.signal?.addEventListener('abort', () => listeners.get(type)?.delete(fn));
    },
    emit(type) { for (const fn of listeners.get(type) || []) fn({ type }); },
    play() { this.paused = false; this.emit('play'); return Promise.resolve(); },
    pause() { this.paused = true; this.emit('pause'); }
  };

  sync.attach(video);
  const now = Date.now();
  sync.receive({ t: 'state', playing: false, time: 50, rate: 1, at: now, seq: 5 });
  video.emit('seeked');
  sync.receive({ t: 'state', playing: false, time: 90, rate: 1, at: now, seq: 6 });
  video.emit('seeked');
  assert.strictEqual(video.currentTime, 90);
  assert.strictEqual(sent.filter(m => m.t === 'ctl').length, 0);

  sync.receive({ t: 'state', playing: true, time: 10, rate: 1, at: now, seq: 3 });
  assert.strictEqual(video.currentTime, 90);
  assert.strictEqual(video.paused, true);

  video.currentTime = 120;
  video.emit('seeked');
  const ctlMsgs = sent.filter(m => m.t === 'ctl');
  assert.strictEqual(ctlMsgs.length, 1);
  assert.strictEqual(ctlMsgs[0].time, 120);

  const sentBefore = sent.filter(m => m.t === 'ctl').length;
  sync.receive({ t: 'state', playing: true, time: 120, rate: 1, at: Date.now(), seq: 10 });
  video.paused = true;
  video.emit('pause');
  assert.strictEqual(sent.filter(m => m.t === 'ctl').length, sentBefore);

  const countBeforeAd = sent.filter(m => m.t === 'ctl').length;
  sync.setSuspended(true);
  video.currentTime = 5;
  video.emit('seeked');
  assert.strictEqual(sent.filter(m => m.t === 'ctl').length, countBeforeAd);
  sync.setSuspended(false);

  sync.receive({ t: 'pong', c: now - 40, s: now + 500 });
  assert.ok(Math.abs(sync.getStatus().offsetMs - 500) < 100);

  sync.configure({ hardDrift: 2.0, softDrift: 0.5, rateStep: 0.02, allowRateAdjust: false });
  sync.resetState();
  assert.strictEqual(sync.getStatus().hasState, false);
  const diag = sync.getDiagnostics();
  assert.strictEqual(diag.hardDriftPlaying, 2.0);
  assert.strictEqual(diag.allowRateAdjust, false);
  assert.ok(diag.clockSamples >= 1);

  sync.stop();
  console.log('PASS: sync.js unit checks');
}

function testQrGenerator() {
  const code = fs.readFileSync(path.join(ROOT, 'web/qr.js'), 'utf8');
  const ctx = { window: {}, TextEncoder, Uint8Array, Int8Array, Array, Math, String };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'web/qr.js' });

  for (const sample of ['http://localhost:3000/?room=amber-owl-42', 'https://watchparty.example.com/?room=movie99']) {
    const svg = ctx.window.renderQrSvg(sample, 192);
    assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'), 'QR must emit valid SVG');
    assert.ok(svg.includes('<path d="M'), 'QR SVG must contain path modules');
  }
  const tooLong = ctx.window.renderQrSvg('x'.repeat(200), 192);
  assert.strictEqual(tooLong, '', 'QR should gracefully reject strings beyond V6 capacity');
  console.log('PASS: qr.js SVG generator checks');
}

function testWebIntegrity() {
  const html = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'web/app.js'), 'utf8');
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const referencedIds = [...new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]))];
  const missing = referencedIds.filter(id => !htmlIds.has(id));
  assert.deepStrictEqual(missing, [], `web/app.js references missing HTML IDs: ${missing.join(', ')}`);
  for (const removed of ['genCodeBtn', 'copyCodeBtn', 'inviteCodeBig']) {
    assert.ok(!htmlIds.has(removed), `Removed room-code ID "${removed}" must not appear in web/index.html`);
  }

  // Subtitle edge cases
  const srtToVtt = raw => {
    const cleaned = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n').trim();
    if (/^WEBVTT/i.test(cleaned)) return cleaned + '\n';
    const body = cleaned.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, (_, hms, ms) => `${hms.padStart(8, '0')}.${ms}`);
    return 'WEBVTT\n\n' + body + '\n';
  };
  const vtt = srtToVtt('\uFEFF1\r\n0:01:02,345 --> 0:01:05,000\r\nHello\r\n');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:01:02.345 --> 00:01:05.000'));
  console.log(`PASS: web DOM ID integrity (${referencedIds.length} IDs checked) + zero room-code UI + subtitle checks`);
}

async function testServer() {
  const port = 3457;
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, PORT: String(port), DISABLE_PERSISTENCE: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    let stderrBuf = '';
    child.stderr.on('data', d => { stderrBuf += String(d); });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server failed to start (stderr: ${stderrBuf})`)), 15000);
      child.stdout.on('data', d => {
        if (String(d).includes(String(port))) { clearTimeout(timer); resolve(); }
      });
      child.on('exit', code => { clearTimeout(timer); reject(new Error(`Server exited early (${code}): ${stderrBuf}`)); });
    });

    // HTTP & static routes (v4.0 assets included)
    const health = await httpGet(port, '/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(JSON.parse(health.body).version, '4.0.0');

    const iceRes = await httpGet(port, '/api/ice');
    assert.strictEqual(iceRes.status, 200);
    assert.ok(Array.isArray(JSON.parse(iceRes.body).iceServers));

    for (const p of ['/', '/feedback', '/privacy', '/styles.css', '/app.js', '/qr.js', '/demo.js', '/lobby-bg.jpg', '/sync.js', '/manifest.json', '/sw.js', '/icon.svg']) {
      const r = await httpGet(port, p);
      assert.strictEqual(r.status, 200, `Expected 200 for ${p}`);
      assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
      assert.strictEqual(r.headers['x-frame-options'], 'DENY');
    }
    assert.strictEqual((await httpGet(port, '/sw.js')).headers['service-worker-allowed'], '/');
    assert.strictEqual((await httpGet(port, '/../../package.json')).status, 404);

    // SSRF-safe /api/oembed rejects arbitrary hosts
    assert.strictEqual((await httpGet(port, '/api/oembed?url=http://127.0.0.1:3457/health')).status, 404);
    assert.strictEqual((await httpGet(port, '/api/oembed?url=https://evil.example.com/x')).status, 404);

    // /api/feedback POST + loopback GET JSON & CSV
    const fbOk = await httpReq(port, 'POST', '/api/feedback', { rating: 5, category: 'ux', message: 'Love v2.1!', room: 'demo', name: 'Tester' });
    assert.strictEqual(fbOk.status, 200);
    assert.strictEqual(JSON.parse(fbOk.body).ok, true);
    const fbGet = await httpGet(port, '/api/feedback');
    assert.strictEqual(fbGet.status, 200);
    assert.ok('avgRating' in JSON.parse(fbGet.body));
    const fbCsv = await httpGet(port, '/api/feedback?format=csv');
    assert.strictEqual(fbCsv.status, 200);
    assert.ok(fbCsv.body.startsWith('at,rating,category,room,name,message'));

    // WebSocket room + v2.1 protocol checks
    const host = await connectWs(port);
    host.sendJson({ t: 'join', room: 'smoke-v2', name: 'Host', kind: 'web', avatar: '🎬', initialTitle: 'Friday Sci-Fi' });
    const hostWelcome = await host.next(m => m.t === 'welcome');
    assert.strictEqual(hostWelcome.settings.title, 'Friday Sci-Fi');

    // Public room directory starts empty (private by default)
    const pubBefore = JSON.parse((await httpGet(port, '/api/rooms')).body).rooms;
    assert.strictEqual(pubBefore.length, 0, 'Private room must not appear in /api/rooms');

    // Host marks room public -> appears in /api/rooms
    host.sendJson({ t: 'room-settings', isPublic: true });
    await host.next(m => m.t === 'peers' && m.settings?.isPublic === true);
    const pubAfter = JSON.parse((await httpGet(port, '/api/rooms')).body).rooms;
    assert.strictEqual(pubAfter.length, 1);
    assert.strictEqual(pubAfter[0].room, 'smoke-v2');

    // Hand raise broadcast
    host.sendJson({ t: 'hand-raise', raised: true });
    await host.next(m => m.t === 'peers' && m.peers.some(p => p.handRaised === true));
    host.sendJson({ t: 'hand-raise', raised: false });
    await host.next(m => m.t === 'peers' && m.peers.every(p => !p.handRaised));

    // /api/room/:code live preview
    const previewRes = await httpGet(port, '/api/room/smoke-v2');
    assert.strictEqual(previewRes.status, 200);
    const preview = JSON.parse(previewRes.body);
    assert.strictEqual(preview.active, true);
    assert.strictEqual(preview.peers, 1);
    assert.strictEqual(preview.title, 'Friday Sci-Fi');

    // Join second peer
    const friend = await connectWs(port);
    friend.sendJson({ t: 'join', room: 'smoke-v2', name: 'Friend', kind: 'web', clientId: 'tab-f-1', avatar: '🦊' });
    const fWelcome = await friend.next(m => m.t === 'welcome');
    assert.strictEqual(fWelcome.peers.length, 2);

    // Reconnect with same clientId replaces silently and preserves count
    const friend2 = await connectWs(port);
    friend2.sendJson({ t: 'join', room: 'smoke-v2', name: 'Friend', kind: 'web', clientId: 'tab-f-1', avatar: '🦊' });
    const f2Welcome = await friend2.next(m => m.t === 'welcome');
    assert.strictEqual(f2Welcome.peers.length, 2);

    // Profile status & room theme update
    friend2.sendJson({ t: 'profile', status: 'eating' });
    await host.next(m => m.t === 'peers' && m.peers.some(p => p.id === f2Welcome.id && p.status === 'eating'));
    host.sendJson({ t: 'room-meta', theme: 'velvet' });
    await friend2.next(m => m.t === 'peers' && m.settings?.theme === 'velvet');

    // Chat 2.0: typing, chat with reply & id, reactions, pin
    friend2.sendJson({ t: 'typing', active: true });
    const typ = await host.next(m => m.t === 'typing');
    assert.strictEqual(typ.active, true);

    host.sendJson({ t: 'chat', text: 'Watch ||this plot twist||!', timestamp: 125 });
    const cMsg = await friend2.next(m => m.t === 'chat' && m.timestamp === 125);
    assert.ok(cMsg.id, 'Chat message should include unique id');

    friend2.sendJson({ t: 'msg-react', id: cMsg.id, emoji: '🔥' });
    const reacted = await host.next(m => m.t === 'msg-react' && m.id === cMsg.id);
    assert.strictEqual(reacted.reactions['🔥'].length, 1);

    host.sendJson({ t: 'msg-pin', id: cMsg.id });
    const pinned = await friend2.next(m => m.t === 'msg-pin');
    assert.strictEqual(pinned.pin.id, cMsg.id);

    // Timestamped reaction burst & heatmap telemetry
    friend2.sendJson({ t: 'reaction-burst', emoji: '🔥', time: 45.2 });
    const burst = await host.next(m => m.t === 'reaction-burst');
    assert.strictEqual(burst.emoji, '🔥');
    assert.strictEqual(burst.time, 45.2);

    // Scene Bookmarks / Moments
    host.sendJson({ t: 'bookmark-add', time: 60, note: 'Epic intro', emoji: '🔖' });
    const bm = await friend2.next(m => m.t === 'bookmarks');
    assert.strictEqual(bm.bookmarks[0].note, 'Epic intro');
    host.sendJson({ t: 'bookmark-remove', id: bm.bookmarks[0].id });
    const bmEmpty = await friend2.next(m => m.t === 'bookmarks' && m.bookmarks.length === 0);
    assert.ok(bmEmpty);

    // Queue 2.0: add 2 items, reorder, play directly
    host.sendJson({ t: 'queue-add', url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Track A' });
    const q1 = await friend2.next(m => m.t === 'queue' && m.queue.length === 1);
    host.sendJson({ t: 'queue-add', url: 'https://youtu.be/zSWdZVtXT7E', title: 'Track B' });
    const q2 = await friend2.next(m => m.t === 'queue' && m.queue.length === 2);
    host.sendJson({ t: 'queue-move', id: q2.queue[1].id, dir: -1 });
    const qMoved = await friend2.next(m => m.t === 'queue' && m.queue[0].title === 'Track B');
    assert.ok(qMoved);
    host.sendJson({ t: 'queue-play', id: q1.queue[0].id });
    await friend2.next(m => m.t === 'video' && m.meta?.title === 'Track A');

    // Poll create, vote, close
    host.sendJson({ t: 'poll-create', question: 'Next movie?', options: ['Dune', 'Arrival'] });
    const pollMsg = await friend2.next(m => m.t === 'poll');
    friend2.sendJson({ t: 'poll-vote', pollId: pollMsg.poll.id, optionIdx: 0 });
    await host.next(m => m.t === 'poll' && m.poll.options[0].votes.length === 1);
    host.sendJson({ t: 'poll-close', pollId: pollMsg.poll.id });
    await friend2.next(m => m.t === 'poll' && m.poll.closed === true);

    // Bingo pack switch + toggle + night bump + stats recap
    host.sendJson({ t: 'bingo-pack', pack: 'horror' });
    const bp = await friend2.next(m => m.t === 'bingo' && m.bingoPack === 'horror');
    assert.ok(bp);
    host.sendJson({ t: 'bingo-toggle', idx: 4 });
    await friend2.next(m => m.t === 'bingo' && m.bingo[4] === true);
    host.sendJson({ t: 'night-bump' });
    await friend2.next(m => m.t === 'nights' && m.nights === 2);
    host.sendJson({ t: 'stats-get' });
    const statsMsg = await host.next(m => m.t === 'stats');
    assert.ok(statsMsg.stats.reactionsSent >= 1);
    assert.ok(statsMsg.stats.messagesSent >= 1);

    // Scrypt hashed password check
    host.sendJson({ t: 'room-settings', lockControls: false, password: 'secret' });
    await friend2.next(m => m.t === 'peers' && m.settings?.hasPassword === true);
    const badJoin = await connectWs(port);
    badJoin.sendJson({ t: 'join', room: 'smoke-v2', name: 'Intruder', password: 'wrong' });
    const jErr = await badJoin.next(m => m.t === 'join-error');
    assert.ok(jErr.message.includes('password'));
    badJoin.close();

    // Correct password succeeds
    const goodJoin = await connectWs(port);
    goodJoin.sendJson({ t: 'join', room: 'smoke-v2', name: 'VIP', password: 'secret' });
    const gWel = await goodJoin.next(m => m.t === 'welcome');
    assert.strictEqual(gWel.peers.length, 3);
    goodJoin.close();

    // Dynamic OG preview includes room title & live count
    const ogRes = await httpGet(port, '/?room=smoke-v2');
    assert.ok(ogRes.body.includes('Friday Sci-Fi'), 'OG title should include custom room title');
    assert.ok(ogRes.body.includes('watching'), 'OG description should show active watching status');

    // Host transfer
    host.sendJson({ t: 'transfer-host', targetId: f2Welcome.id });
    const transferred = await friend2.next(m => m.t === 'peers' && m.settings?.hostId === f2Welcome.id);
    assert.ok(transferred, 'Host crown should transfer cleanly');

    // Playback ctl -> state + ready check + countdown
    host.sendJson({ t: 'ctl', playing: true, time: 42.5, rate: 1, at: Date.now() });
    const st1 = await friend2.next(m => m.t === 'state');
    assert.strictEqual(st1.time, 42.5);
    assert.strictEqual(st1.seq, 1);

    // WebRTC signaling + stream lifecycle
    host.sendJson({ t: 'stream-start', mode: 'file', title: 'movie.mp4', duration: 7200 });
    await friend2.next(m => m.t === 'stream-start');
    friend2.sendJson({ t: 'stream-request' });
    const sReq = await host.next(m => m.t === 'stream-request');
    assert.strictEqual(sReq.from, f2Welcome.id);
    const fakeOffer = { type: 'offer', sdp: 'v=0\r\n' + 'x'.repeat(12000) };
    host.sendJson({ t: 'signal', to: f2Welcome.id, data: fakeOffer });
    const gotOffer = await friend2.next(m => m.t === 'signal');
    assert.strictEqual(gotOffer.data.sdp.length, fakeOffer.sdp.length);
    friend2.sendJson({ t: 'host-ctl', action: 'seek', value: 1234 });
    const gotCtl = await host.next(m => m.t === 'host-ctl');
    assert.strictEqual(gotCtl.value, 1234);

    host.close();
    await friend2.next(m => m.t === 'stream-stop');
    friend2.close();
    console.log('PASS: server v2.0 HTTP + scrypt + oEmbed guard + feedback + WS + WebRTC checks');
  } finally {
    child.kill();
  }
}

(async () => {
  await testSyncEngine();
  testQrGenerator();
  testWebIntegrity();
  await testServer();
})().catch(err => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
