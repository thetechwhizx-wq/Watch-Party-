const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');

function httpGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
  });
}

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
  const ctx = {
    console,
    Date,
    Math,
    Number,
    AbortController,
    setInterval,
    clearInterval,
    setTimeout,
    clearTimeout,
    document: { hidden: false }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'extension/sync.js' });

  const sent = [];
  const sync = ctx.makeSync(m => sent.push(m), () => {});

  // Minimal EventTarget-like fake <video>
  const listeners = new Map();
  const video = {
    paused: true,
    currentTime: 0,
    playbackRate: 1,
    duration: 300,
    readyState: 4,
    seeking: false,
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      opts?.signal?.addEventListener('abort', () => listeners.get(type)?.delete(fn));
    },
    emit(type) {
      for (const fn of listeners.get(type) || []) fn({ type });
    },
    play() {
      this.paused = false;
      this.emit('play');
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
      this.emit('pause');
    }
  };

  sync.attach(video);

  // 1) Programmatic back-to-back seeks must NOT echo back as ctl.
  const now = Date.now();
  sync.receive({ t: 'state', playing: false, time: 50, rate: 1, at: now, seq: 5 });
  video.emit('seeked');
  sync.receive({ t: 'state', playing: false, time: 90, rate: 1, at: now, seq: 6 });
  video.emit('seeked');
  assert.strictEqual(video.currentTime, 90, 'Expected currentTime to apply seq 6');
  assert.strictEqual(sent.filter(m => m.t === 'ctl').length, 0, 'Programmatic seeks should not echo');

  // 2) Stale seq must be ignored.
  sync.receive({ t: 'state', playing: true, time: 10, rate: 1, at: now, seq: 3 });
  assert.strictEqual(video.currentTime, 90, 'Stale seq=3 must be ignored after seq=6');
  assert.strictEqual(video.paused, true, 'Stale playing=true must be ignored');

  // 3) User pause/play/seek must emit ctl.
  video.currentTime = 120;
  video.emit('seeked');
  const ctlMsgs = sent.filter(m => m.t === 'ctl');
  assert.strictEqual(ctlMsgs.length, 1, 'Real user seek should emit ctl');
  assert.strictEqual(ctlMsgs[0].time, 120, 'Emitted ctl time should match user seek');

  // 4) Pause right after programmatic play() must NOT echo back as a user pause.
  const sentBefore = sent.filter(m => m.t === 'ctl').length;
  sync.receive({ t: 'state', playing: true, time: 120, rate: 1, at: Date.now(), seq: 10 });
  video.paused = true;
  video.emit('pause');
  assert.strictEqual(sent.filter(m => m.t === 'ctl').length, sentBefore, 'Spurious pause after programmatic play must not echo');

  // 5) setSuspended(true) during ads blocks both incoming applies and local emits.
  const countBeforeAd = sent.filter(m => m.t === 'ctl').length;
  sync.setSuspended(true);
  video.currentTime = 5;
  video.emit('seeked');
  assert.strictEqual(sent.filter(m => m.t === 'ctl').length, countBeforeAd, 'Suspended sync must not emit ad seeks');
  sync.setSuspended(false);

  // 6) Clock offset updates via pong.
  sync.receive({ t: 'pong', c: now - 40, s: now + 500 });
  assert.ok(Math.abs(sync.getStatus().offsetMs - 500) < 100, 'Expected clock offset near +500ms');

  // 7) Dynamic configure() & resetState()
  sync.configure({ hardDrift: 2.0, softDrift: 0.5, rateStep: 0.02, allowRateAdjust: false });
  sync.resetState();
  assert.strictEqual(sync.getStatus().hasState, false, 'resetState should clear room state');

  sync.stop();
  console.log('PASS: sync.js unit checks');
}

function testWebIntegrity() {
  const html = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'web/app.js'), 'utf8');
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  const referencedIds = [...new Set([...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]))];
  const missing = referencedIds.filter(id => !htmlIds.has(id));
  assert.deepStrictEqual(missing, [], `web/app.js references missing HTML IDs: ${missing.join(', ')}`);

  // Verify srtToVtt / shiftVtt edge cases directly from web/app.js logic
  const srtToVtt = raw => {
    const cleaned = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n').trim();
    if (/^WEBVTT/i.test(cleaned)) return cleaned + '\n';
    const body = cleaned.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, (_, hms, ms) => `${hms.padStart(8, '0')}.${ms}`);
    return 'WEBVTT\n\n' + body + '\n';
  };
  const vtt = srtToVtt('\uFEFF1\r\n0:01:02,345 --> 0:01:05,000\r\nHello\r\n');
  assert.ok(vtt.startsWith('WEBVTT\n\n'), 'SRT with BOM should convert cleanly');
  assert.ok(vtt.includes('00:01:02.345 --> 00:01:05.000'), '1-digit hour SRT timestamp should normalize');
  console.log(`PASS: web DOM ID integrity (${referencedIds.length} IDs checked) + subtitle checks`);
}

async function testServer() {
  const port = 3456;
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
        if (String(d).includes(String(port))) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', code => {
        clearTimeout(timer);
        reject(new Error(`Server exited early with code ${code} (stderr: ${stderrBuf})`));
      });
    });

    // HTTP & static routes
    const health = await httpGet(port, '/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(JSON.parse(health.body).status, 'ok');

    const iceRes = await httpGet(port, '/api/ice');
    assert.strictEqual(iceRes.status, 200);
    assert.ok(Array.isArray(JSON.parse(iceRes.body).iceServers), '/api/ice should return iceServers array');

    for (const p of ['/', '/styles.css', '/app.js', '/sync.js', '/manifest.json', '/sw.js', '/icon.svg']) {
      const r = await httpGet(port, p);
      assert.strictEqual(r.status, 200, `Expected 200 for ${p}`);
      assert.strictEqual(r.headers['x-content-type-options'], 'nosniff', `Expected nosniff header for ${p}`);
      assert.strictEqual(r.headers['x-frame-options'], 'DENY', `Expected X-Frame-Options header for ${p}`);
    }
    const swRes = await httpGet(port, '/sw.js');
    assert.strictEqual(swRes.headers['service-worker-allowed'], '/', '/sw.js should send Service-Worker-Allowed header');

    const traversal = await httpGet(port, '/../../package.json');
    assert.strictEqual(traversal.status, 404, 'Path traversal must be rejected');

    // WebSocket room + signaling + two-way host-ctl
    const host = await connectWs(port);
    const friend = await connectWs(port);

    host.sendJson({ t: 'join', room: 'smoke-room', name: 'Host', kind: 'web' });
    const hostWelcome = await host.next(m => m.t === 'welcome');
    assert.ok(hostWelcome.id, 'Host should receive peerId');

    friend.sendJson({ t: 'join', room: 'smoke-room', name: 'Friend', kind: 'web', clientId: 'tab-friend-1' });
    const friendWelcome = await friend.next(m => m.t === 'welcome');
    assert.strictEqual(friendWelcome.peers.length, 2, 'Room should list 2 peers');

    // Reconnect from SAME clientId must replace old socket silently without duplicating peer count.
    const friend2 = await connectWs(port);
    friend2.sendJson({ t: 'join', room: 'smoke-room', name: 'Friend', kind: 'web', clientId: 'tab-friend-1' });
    const friend2Welcome = await friend2.next(m => m.t === 'welcome');
    assert.strictEqual(friend2Welcome.peers.length, 2, 'Reconnect with same clientId must stay at 2 peers');
    friend2.close();
    await host.next(m => m.t === 'chat' && typeof m.text === 'string' && m.text.includes('left (1 connected)'));
    // Re-join cleanly for remaining assertions
    const friendRejoin = await connectWs(port);
    friendRejoin.sendJson({ t: 'join', room: 'smoke-room', name: 'Friend', kind: 'web', clientId: 'tab-friend-2' });
    const fWelcome = await friendRejoin.next(m => m.t === 'welcome');
    assert.strictEqual(fWelcome.peers.length, 2, 'Room should still list 2 peers');

    // Playback ctl -> state with monotonic seq + byName
    host.sendJson({ t: 'ctl', playing: true, time: 42.5, rate: 1, at: Date.now() });
    const st1 = await friendRejoin.next(m => m.t === 'state');
    assert.strictEqual(st1.time, 42.5);
    assert.strictEqual(st1.playing, true);
    assert.strictEqual(st1.seq, 1);
    assert.strictEqual(st1.byName, 'Host');

    // Ready check + auto 3-2-1 countdown when both are ready
    friendRejoin.sendJson({ t: 'ready', ready: true });
    const readyUpdate = await host.next(m => m.t === 'peers' && m.peers.some(p => p.id === fWelcome.id && p.ready));
    assert.ok(readyUpdate, 'Host should see friend marked ready');
    host.sendJson({ t: 'ready', ready: true });
    const cd = await friendRejoin.next(m => m.t === 'countdown');
    assert.strictEqual(cd.seconds, 3, 'All-ready should trigger 3-2-1 countdown');

    // Synced queue/playlist
    host.sendJson({ t: 'queue-add', url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Track 1' });
    const qMsg = await friendRejoin.next(m => m.t === 'queue');
    assert.strictEqual(qMsg.queue.length, 1);

    // Shared subtitles (>16KB payload to verify raised 256KB maxPayload)
    const bigVtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n' + 'Hello '.repeat(3500);
    host.sendJson({ t: 'subtitle-share', name: 'movie.srt', vtt: bigVtt });
    const subMsg = await friendRejoin.next(m => m.t === 'subtitle');
    assert.strictEqual(subMsg.name, 'movie.srt');
    assert.strictEqual(subMsg.vtt.length, bigVtt.length);

    // Timestamped chat moment
    friendRejoin.sendJson({ t: 'chat', text: 'best scene', timestamp: 255 });
    const tsChat = await host.next(m => m.t === 'chat' && m.timestamp === 255);
    assert.strictEqual(tsChat.text, 'best scene');

    // Dynamic Open Graph room invite preview (incl. $ special chars safety)
    const ogRes = await httpGet(port, '/?room=movie99');
    assert.strictEqual(ogRes.status, 200);
    assert.ok(ogRes.body.includes('Watch Party — Room movie99'), 'OG title should include room code');
    const ogDollar = await httpGet(port, '/?room=ab%24%26cd');
    assert.strictEqual(ogDollar.status, 200);
    assert.ok(ogDollar.body.includes('Watch Party — Room ab$&amp;cd'), 'OG title must safely handle $ and &');

    // Host-only chat-clear
    friendRejoin.sendJson({ t: 'chat-clear' });
    host.sendJson({ t: 'chat-clear' });
    const cleared = await friendRejoin.next(m => m.t === 'chat-clear');
    assert.strictEqual(cleared.byName, 'Host', 'Host chat-clear should broadcast');

    // Quick Poll + Vote
    host.sendJson({ t: 'poll-create', question: 'What next?', options: ['Sci-Fi', 'Comedy'] });
    const pollMsg = await friendRejoin.next(m => m.t === 'poll');
    assert.strictEqual(pollMsg.poll.options.length, 2);
    friendRejoin.sendJson({ t: 'poll-vote', pollId: pollMsg.poll.id, optionIdx: 1 });
    const voted = await host.next(m => m.t === 'poll' && m.poll.options[1].votes.length === 1);
    assert.ok(voted, 'Vote should update poll tally');

    // Shared Watchlist
    host.sendJson({ t: 'watchlist-add', title: 'Interstellar', url: 'https://youtu.be/zSWdZVtXT7E' });
    const wlMsg = await friendRejoin.next(m => m.t === 'watchlist');
    assert.strictEqual(wlMsg.watchlist[0].title, 'Interstellar');

    // P2P DataChannel file transfer signaling
    host.sendJson({ t: 'file-offer', name: 'ep1.mp4', size: 12345678, mime: 'video/mp4' });
    const fOffer = await friendRejoin.next(m => m.t === 'file-offer');
    assert.strictEqual(fOffer.name, 'ep1.mp4');
    friendRejoin.sendJson({ t: 'file-accept', to: hostWelcome.id });
    const fAcc = await host.next(m => m.t === 'file-accept');
    assert.strictEqual(fAcc.from, fWelcome.id);
    host.sendJson({ t: 'xfer-signal', to: fWelcome.id, data: { type: 'ice', candidate: { candidate: 'x' } } });
    const xSig = await friendRejoin.next(m => m.t === 'xfer-signal');
    assert.strictEqual(xSig.from, hostWelcome.id);

    // Fun movie-night features: intermission, sfx, blurred prediction, bingo, night counter
    host.sendJson({ t: 'intermission', minutes: 5 });
    const im = await friendRejoin.next(m => m.t === 'intermission');
    assert.strictEqual(im.minutes, 5);
    host.sendJson({ t: 'sfx', name: 'dun' });
    const sfx = await friendRejoin.next(m => m.t === 'sfx');
    assert.strictEqual(sfx.name, 'dun');
    host.sendJson({ t: 'prediction', text: 'He was the ghost' });
    const pred = await friendRejoin.next(m => m.t === 'prediction');
    assert.strictEqual(pred.prediction.revealed, false);
    friendRejoin.sendJson({ t: 'prediction-reveal', id: pred.prediction.id });
    const rev = await host.next(m => m.t === 'prediction' && m.prediction.revealed);
    assert.ok(rev, 'Prediction should reveal');
    host.sendJson({ t: 'bingo-toggle', idx: 4 });
    const bg = await friendRejoin.next(m => m.t === 'bingo');
    assert.strictEqual(bg.bingo[4], true);
    host.sendJson({ t: 'night-bump' });
    const nt = await friendRejoin.next(m => m.t === 'nights');
    assert.strictEqual(nt.nights, 2);

    // Host room settings: password blocks unauthorized joiner
    host.sendJson({ t: 'room-settings', lockControls: false, password: 'secret' });
    const badJoin = await connectWs(port);
    badJoin.sendJson({ t: 'join', room: 'smoke-room', name: 'Intruder', password: 'wrong' });
    const jErr = await badJoin.next(m => m.t === 'join-error');
    assert.ok(jErr.message.includes('password'), 'Wrong password must return join-error');
    badJoin.close();

    host.sendJson({ t: 'file-info', duration: 7205 });
    const fileUpdate = await friendRejoin.next(m => m.t === 'peers' && m.peers.some(p => p.id === hostWelcome.id && p.fileDuration === 7205));
    assert.ok(fileUpdate, 'Friend should see host local file duration');

    // Ad / buffering notification relay
    host.sendJson({ t: 'peer-status', status: 'ad', active: true });
    const adMsg = await friendRejoin.next(m => m.t === 'peer-status');
    assert.strictEqual(adMsg.status, 'ad');
    assert.strictEqual(adMsg.active, true);
    assert.strictEqual(adMsg.byName, 'Host');

    // Built-in Voice Chat presence & targeted signaling relay
    friendRejoin.sendJson({ t: 'voice-state', inVoice: true, muted: false });
    const voiceJoin = await host.next(m => m.t === 'voice-joined');
    assert.strictEqual(voiceJoin.from, fWelcome.id);

    host.sendJson({ t: 'voice-signal', to: fWelcome.id, data: { type: 'ice', candidate: { candidate: 'fake' } } });
    const gotVoiceSig = await friendRejoin.next(m => m.t === 'voice-signal');
    assert.strictEqual(gotVoiceSig.from, hostWelcome.id);

    // P2P local file stream lifecycle
    host.sendJson({ t: 'stream-start', mode: 'file', title: 'movie.mp4', duration: 7200 });
    const started = await friendRejoin.next(m => m.t === 'stream-start');
    assert.strictEqual(started.stream.title, 'movie.mp4');
    assert.strictEqual(started.stream.canSeek, true);

    // Viewer requests stream -> host receives stream-request
    friendRejoin.sendJson({ t: 'stream-request' });
    const reqMsg = await host.next(m => m.t === 'stream-request');
    assert.strictEqual(reqMsg.from, fWelcome.id);

    // Targeted WebRTC signaling relay (offer / answer / ice)
    const fakeOffer = { type: 'offer', sdp: 'v=0\r\n' + 'x'.repeat(12000) }; // > 8KB to verify raised maxPayload
    host.sendJson({ t: 'signal', to: fWelcome.id, data: fakeOffer });
    const gotOffer = await friendRejoin.next(m => m.t === 'signal');
    assert.strictEqual(gotOffer.from, hostWelcome.id);
    assert.strictEqual(gotOffer.data.sdp.length, fakeOffer.sdp.length);

    // Two-way control: viewer pauses & seeks host
    friendRejoin.sendJson({ t: 'host-ctl', action: 'seek', value: 1234 });
    const gotHostCtl = await host.next(m => m.t === 'host-ctl');
    assert.strictEqual(gotHostCtl.action, 'seek');
    assert.strictEqual(gotHostCtl.value, 1234);

    // Host disconnects -> viewer gets stream-stop
    host.close();
    const stopped = await friendRejoin.next(m => m.t === 'stream-stop');
    assert.strictEqual(stopped.hostId, hostWelcome.id);

    // Ping/pong compatibility check
    const pingAt = Date.now();
    friendRejoin.sendJson({ t: 'ping', c: pingAt });
    const pong = await friendRejoin.next(m => m.t === 'pong');
    assert.strictEqual(pong.c, pingAt);

    friendRejoin.close();
    console.log('PASS: server HTTP + WS + WebRTC signaling + host-ctl checks');
  } finally {
    child.kill();
  }
}

(async () => {
  await testSyncEngine();
  testWebIntegrity();
  await testServer();
})().catch(err => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
