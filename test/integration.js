const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');

function httpGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath, headers }, res => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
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
      } else queue.push(msg);
    });
    ws.next = (pred, timeoutMs = 5000) => {
      const idx = queue.findIndex(pred);
      if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${pred}`)), timeoutMs);
        waiters.push({ pred, resolve: res, timer });
      });
    };
    ws.sendJson = obj => ws.send(JSON.stringify(obj));
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

function startServer(port, extraEnv = {}) {
  const child = spawn(process.execPath, [path.join(ROOT, 'server/index.js')], {
    env: { ...process.env, PORT: String(port), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.on('data', d => { stderr += String(d); });
    const timer = setTimeout(() => reject(new Error(`Server start timeout: ${stderr}`)), 15000);
    child.stdout.on('data', d => {
      if (String(d).includes(String(port))) { clearTimeout(timer); resolve(child); }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${stderr}`)); });
  });
}

async function testFeedbackTokenAuth() {
  const port = 3461;
  const child = await startServer(port, { DISABLE_PERSISTENCE: '1', FEEDBACK_TOKEN: 'topsecret123' });
  try {
    const noTok = await httpGet(port, '/api/feedback');
    assert.strictEqual(noTok.status, 403, 'GET /api/feedback without token must be 403 when FEEDBACK_TOKEN is set');
    const badTok = await httpGet(port, '/api/feedback?token=wrong');
    assert.strictEqual(badTok.status, 403, 'GET /api/feedback with wrong token must be 403');
    const okBearer = await httpGet(port, '/api/feedback', { Authorization: 'Bearer topsecret123' });
    assert.strictEqual(okBearer.status, 200, 'GET /api/feedback with valid Bearer token must succeed');
    const okQuery = await httpGet(port, '/api/feedback?token=topsecret123');
    assert.strictEqual(okQuery.status, 200, 'GET /api/feedback with valid query token must succeed');
    console.log('PASS: FEEDBACK_TOKEN auth guard checks');
  } finally {
    child.kill();
  }
}

async function testFiveUserRoomStress() {
  const port = 3462;
  const child = await startServer(port, { DISABLE_PERSISTENCE: '1' });
  try {
    const names = ['Maya', 'Leo', 'Sam', 'Aria', 'Dev'];
    const clients = await Promise.all(names.map(() => connectWs(port)));
    const welcomes = [];
    for (let i = 0; i < clients.length; i++) {
      clients[i].sendJson({ t: 'join', room: 'party-5', name: names[i], kind: 'web', clientId: `cid-${i}`, avatar: '🍿' });
      welcomes.push(await clients[i].next(m => m.t === 'welcome'));
    }
    assert.strictEqual(welcomes[4].peers.length, 5, 'All 5 users should be connected');

    // Parallel chat + reactions + hand raise + bingo
    clients[0].sendJson({ t: 'room-settings', isPublic: true, title: 'Big 5-Friend Marathon' });
    await clients[4].next(m => m.t === 'peers' && m.settings?.title === 'Big 5-Friend Marathon');

    clients[1].sendJson({ t: 'hand-raise', raised: true });
    await clients[0].next(m => m.t === 'peers' && m.peers.some(p => p.name === 'Leo' && p.handRaised));

    clients[2].sendJson({ t: 'poll-create', question: 'Best genre?', options: ['Sci-Fi', 'Horror', 'Comedy'] });
    const poll = await clients[0].next(m => m.t === 'poll');
    for (let i = 0; i < 5; i++) {
      clients[i].sendJson({ t: 'poll-vote', pollId: poll.poll.id, optionIdx: i % 3 });
      clients[i].sendJson({ t: 'reaction-burst', emoji: '🔥', time: 10 + i * 5 });
      clients[i].sendJson({ t: 'chat', text: `Hello from ${names[i]}!` });
    }
    await clients[0].next(m => m.t === 'poll' && m.poll.options.reduce((s, o) => s + o.votes.length, 0) === 5);

    // Wait briefly for stats accumulation
    await new Promise(r => setTimeout(r, 120));
    clients[0].sendJson({ t: 'stats-get' });
    const stats = await clients[0].next(m => m.t === 'stats');
    assert.strictEqual(stats.stats.peakPeers, 5, 'peakPeers should track all 5 users');
    assert.ok(stats.stats.messagesSent >= 5, 'messagesSent should count all 5 messages');
    assert.ok(stats.stats.reactionsSent >= 5, 'reactionsSent should count all 5 bursts');

    // Public directory shows 5 live peers
    const pub = JSON.parse((await httpGet(port, '/api/rooms')).body).rooms;
    assert.strictEqual(pub.length, 1);
    assert.strictEqual(pub[0].peers, 5);

    // Host transfer + disconnect
    clients[0].sendJson({ t: 'transfer-host', targetId: welcomes[3].id });
    await clients[3].next(m => m.t === 'peers' && m.settings?.hostId === welcomes[3].id);

    for (const c of clients) c.close();
    console.log('PASS: 5-user concurrent room stress test');
  } finally {
    child.kill();
  }
}

async function testPersistenceAcrossRestart() {
  const port = 3463;
  const dataFile = path.join(ROOT, 'data/rooms.json');
  const hadExisting = fs.existsSync(dataFile);
  const backup = hadExisting ? fs.readFileSync(dataFile, 'utf8') : null;
  const testCode = `persist-check-${Date.now()}`;

  try {
    const child1 = await startServer(port);
    const c1 = await connectWs(port);
    c1.sendJson({ t: 'join', room: testCode, name: 'Keeper', initialTitle: 'Persisted Theater' });
    await c1.next(m => m.t === 'welcome');
    c1.sendJson({ t: 'room-settings', isPublic: true, lockControls: true, autoPauseBuffer: true, theme: 'sepia', password: 'pw123' });
    c1.sendJson({ t: 'watchlist-add', title: 'Blade Runner 2049' });
    c1.sendJson({ t: 'bookmark-add', time: 185, note: 'Neon city reveal', emoji: '🔖' });
    c1.sendJson({ t: 'bingo-pack', pack: 'romcom' });
    c1.sendJson({ t: 'bingo-toggle', idx: 2 });
    c1.sendJson({ t: 'night-bump' });
    await c1.next(m => m.t === 'nights' && m.nights === 2);
    c1.close();
    // Wait for graceful SIGTERM flush
    await new Promise(resolve => { child1.on('exit', resolve); child1.kill('SIGTERM'); });

    // Restart fresh server process and rejoin with password
    const child2 = await startServer(port);
    try {
      const bad = await connectWs(port);
      bad.sendJson({ t: 'join', room: testCode, name: 'Wrong', password: 'nope' });
      const err = await bad.next(m => m.t === 'join-error');
      assert.ok(err.message.includes('password'), 'Hashed password must survive server restart');
      bad.close();

      const good = await connectWs(port);
      good.sendJson({ t: 'join', room: testCode, name: 'Keeper', password: 'pw123' });
      const wel = await good.next(m => m.t === 'welcome');
      assert.strictEqual(wel.settings.title, 'Persisted Theater');
      assert.strictEqual(wel.settings.theme, 'sepia');
      assert.strictEqual(wel.settings.lockControls, true);
      assert.strictEqual(wel.settings.autoPauseBuffer, true);
      assert.strictEqual(wel.settings.isPublic, true);
      assert.strictEqual(wel.watchlist[0].title, 'Blade Runner 2049');
      assert.strictEqual(wel.bookmarks[0].note, 'Neon city reveal');
      assert.strictEqual(wel.bingoPack, 'romcom');
      assert.strictEqual(wel.bingo[2], true);
      assert.strictEqual(wel.nights, 2);
      good.close();
      console.log('PASS: full room state & scrypt password persistence across restart');
    } finally {
      child2.kill('SIGTERM');
    }
  } finally {
    if (hadExisting && backup !== null) fs.writeFileSync(dataFile, backup, 'utf8');
    else if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
}

async function testRoomNameJoinAndRps() {
  const port = 3464;
  const child = await startServer(port, { DISABLE_PERSISTENCE: '1' });
  try {
    // 1. Two separate rooms created with identical name "Movie Night" & distinct passwords
    const a1 = await connectWs(port);
    a1.sendJson({ t: 'join', action: 'create', roomName: 'Movie Night', name: 'Alice', password: 'cats', initialPassword: 'cats' });
    const a1Wel = await a1.next(m => m.t === 'welcome');
    assert.strictEqual(a1Wel.settings.title, 'Movie Night');

    const b1 = await connectWs(port);
    b1.sendJson({ t: 'join', action: 'create', roomName: 'Movie Night', name: 'Bob', password: 'dogs', initialPassword: 'dogs' });
    const b1Wel = await b1.next(m => m.t === 'welcome');
    assert.notStrictEqual(a1Wel.room, b1Wel.room, 'Distinct rooms with same name must get unique internal IDs');

    // 2. Join by Room Name + Password routes cleanly to the right room!
    const a2 = await connectWs(port);
    a2.sendJson({ t: 'join', action: 'join', roomName: 'movie night', name: 'Aiden', password: 'cats' });
    const a2Wel = await a2.next(m => m.t === 'welcome');
    assert.strictEqual(a2Wel.room, a1Wel.room, 'Joining by name+password should match Alice’s room');

    // 3. Explicit join for nonexistent room name returns helpful error
    const missing = await connectWs(port);
    missing.sendJson({ t: 'join', action: 'join', roomName: 'No Such Screening Room' });
    const mErr = await missing.next(m => m.t === 'join-error');
    assert.ok(mErr.message.includes('No room named'), 'Missing room name join must return clear error');
    missing.close();

    // 4. Wrong password rejected
    const badPwd = await connectWs(port);
    badPwd.sendJson({ t: 'join', action: 'join', roomName: 'Movie Night', name: 'Eve', password: 'wrong' });
    const pErr = await badPwd.next(m => m.t === 'join-error');
    assert.ok(pErr.message.toLowerCase().includes('password'), 'Wrong password must be rejected');
    badPwd.close();

    // 5. Stone · Paper · Scissors 2-player win (hidden picks + early reveal!)
    a1.sendJson({ t: 'rps-start' });
    const startMsg = await a2.next(m => m.t === 'rps' && m.rps.status === 'picking');
    assert.ok(startMsg.rps.endsAt - startMsg.rps.startedAt === 10000, 'RPS round must have a 10s pick window');
    assert.strictEqual(startMsg.rps.picks, undefined, 'Picks must stay hidden before reveal');

    a1.sendJson({ t: 'rps-pick', choice: 'stone' });
    const midMsg = await a2.next(m => m.t === 'rps' && m.rps.pickedNames.includes('Alice'));
    assert.strictEqual(midMsg.rps.picks, undefined, 'Opponent choice must remain secret while picking');

    a2.sendJson({ t: 'rps-pick', choice: 'scissors' });
    const resWin = await a1.next(m => m.t === 'rps-result');
    assert.strictEqual(resWin.rps.outcome, 'win');
    assert.strictEqual(resWin.rps.winners[0].name, 'Alice');
    assert.ok(resWin.rps.headline.includes('Alice wins') && resWin.rps.headline.includes('decide'));

    // 6. 2-player draw
    a1.sendJson({ t: 'rps-start' });
    await a2.next(m => m.t === 'rps' && m.rps.status === 'picking');
    a1.sendJson({ t: 'rps-pick', choice: 'paper' });
    a2.sendJson({ t: 'rps-pick', choice: 'paper' });
    const resDraw = await a1.next(m => m.t === 'rps-result');
    assert.strictEqual(resDraw.rps.outcome, 'draw');

    // 7. 3-player multi-winner (2 stone vs 1 scissors)
    const a3 = await connectWs(port);
    a3.sendJson({ t: 'join', action: 'join', roomName: 'Movie Night', name: 'Cara', password: 'cats' });
    await a3.next(m => m.t === 'welcome');
    a1.sendJson({ t: 'rps-start' });
    await a3.next(m => m.t === 'rps' && m.rps.status === 'picking');
    a1.sendJson({ t: 'rps-pick', choice: 'stone' });
    a2.sendJson({ t: 'rps-pick', choice: 'stone' });
    a3.sendJson({ t: 'rps-pick', choice: 'scissors' });
    const resMulti = await a3.next(m => m.t === 'rps-result');
    assert.strictEqual(resMulti.rps.outcome, 'win');
    assert.strictEqual(resMulti.rps.winners.length, 2, 'Both Stone pickers should win together');

    a1.close(); a2.close(); a3.close(); b1.close();
    console.log('PASS: room name+password routing & Stone·Paper·Scissors 10s game tests');
  } finally {
    child.kill();
  }
}

async function testV4Features() {
  const port = 3465;
  const child = await startServer(port, { DISABLE_PERSISTENCE: '1' });
  try {
    const host = await connectWs(port);
    host.sendJson({ t: 'join', action: 'create', roomName: 'V4 Cinema', name: 'Host', avatar: '🎬' });
    const hWel = await host.next(m => m.t === 'welcome');

    const mod = await connectWs(port);
    mod.sendJson({ t: 'join', action: 'join', roomName: 'V4 Cinema', name: 'Mod', avatar: '🛡️' });
    const mWel = await mod.next(m => m.t === 'welcome');

    const guest = await connectWs(port);
    guest.sendJson({ t: 'join', action: 'join', roomName: 'V4 Cinema', name: 'Guest', avatar: '🍿' });
    const gWel = await guest.next(m => m.t === 'welcome');

    // 1. Vibe Pulse
    guest.sendJson({ t: 'profile', vibe: 'hyped' });
    await host.next(m => m.t === 'peers' && m.peers.some(p => p.id === gWel.id && p.vibe === 'hyped'));

    // 2. Co-Host / Moderator promotion + privileged clear/poll-close
    host.sendJson({ t: 'cohost-toggle', targetId: mWel.id });
    await mod.next(m => m.t === 'peers' && m.peers.some(p => p.id === mWel.id && p.isCoHost === true));

    // 3. Slow Mode cooldown enforced for regular guest, bypassed by Co-Host
    host.sendJson({ t: 'room-settings', slowModeSec: 3 });
    await guest.next(m => m.t === 'peers' && m.settings?.slowModeSec === 3);

    guest.sendJson({ t: 'chat', text: 'First message' });
    const firstMsg = await host.next(m => m.t === 'chat' && m.text === 'First message');
    guest.sendJson({ t: 'chat', text: 'Too fast!' });
    const slowErr = await guest.next(m => m.t === 'chat-error');
    assert.ok(slowErr.message.toLowerCase().includes('slow mode'), 'Slow mode must reject rapid guest messages');

    mod.sendJson({ t: 'chat', text: 'Mod msg 1' });
    await host.next(m => m.t === 'chat' && m.text === 'Mod msg 1');
    mod.sendJson({ t: 'chat', text: 'Mod msg 2' });
    await host.next(m => m.t === 'chat' && m.text === 'Mod msg 2');

    // 4. Edit & Delete chat messages
    guest.sendJson({ t: 'msg-edit', id: firstMsg.id, text: 'Edited message!' });
    const edited = await host.next(m => m.t === 'msg-edit' && m.id === firstMsg.id);
    assert.strictEqual(edited.text, 'Edited message!');
    assert.strictEqual(edited.edited, true, 'Edited message must carry edited: true flag');

    mod.sendJson({ t: 'msg-delete', id: firstMsg.id });
    const deleted = await guest.next(m => m.t === 'msg-delete' && m.id === firstMsg.id);
    assert.strictEqual(deleted.id, firstMsg.id);

    // Co-host can clear chat & close poll
    mod.sendJson({ t: 'chat-clear' });
    await guest.next(m => m.t === 'chat-clear');

    // 5. Trivia Blitz (10s, secret answers until reveal, points tracking)
    host.sendJson({ t: 'trivia-start' });
    const trStart = await guest.next(m => m.t === 'trivia' && m.trivia?.status === 'answering');
    assert.strictEqual(trStart.trivia.ans, undefined, 'Correct answer must stay hidden while answering');
    assert.strictEqual(trStart.trivia.opts.length, 4);
    host.sendJson({ t: 'trivia-answer', idx: 0 });
    mod.sendJson({ t: 'trivia-answer', idx: 1 });
    guest.sendJson({ t: 'trivia-answer', idx: 2 });
    const trRes = await host.next(m => m.t === 'trivia-result');
    assert.ok(typeof trRes.trivia.ans === 'number', 'Result must reveal correct answer index');
    assert.ok(trRes.trivia.scores && typeof trRes.trivia.scores === 'object', 'Result must include trivia scoreboard');

    // 6. Spin the Movie Wheel (server-authoritative pick)
    host.sendJson({ t: 'wheel-spin', options: ['Dune', 'Interstellar', 'Arrival'] });
    const wheel = await guest.next(m => m.t === 'wheel-result');
    assert.ok(['Dune', 'Interstellar', 'Arrival'].includes(wheel.wheel.winner));
    assert.strictEqual(wheel.wheel.options[wheel.wheel.winIdx], wheel.wheel.winner);

    // 7. Rate Movie & Persistent Movie Diary
    host.sendJson({ t: 'rate-submit', stars: 5, movieTitle: 'Dune Part Two', note: 'Mind-blowing sound!' });
    const r1 = await guest.next(m => m.t === 'ratings' && m.diary.length === 1);
    assert.strictEqual(r1.diary[0].avgRating, 5);
    guest.sendJson({ t: 'rate-submit', stars: 4, movieTitle: 'Dune Part Two', note: 'Loved the visuals' });
    const r2 = await host.next(m => m.t === 'ratings' && m.diary[0].votes === 2);
    assert.strictEqual(r2.diary[0].avgRating, 4.5);

    // 8. Safety Report feedback category
    const safetyPost = await new Promise((resolve, reject) => {
      const payload = JSON.stringify({ rating: 3, category: 'safety', message: 'Test safety report', room: 'V4 Cinema', name: 'Guest' });
      const req = http.request({
        host: '127.0.0.1', port, path: '/api/feedback', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      }, res => {
        let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d }));
      });
      req.on('error', reject); req.write(payload); req.end();
    });
    assert.strictEqual(safetyPost.status, 200);
    assert.strictEqual(JSON.parse(safetyPost.body).ok, true);

    host.close(); mod.close(); guest.close();
    console.log('PASS: v4.0 Co-Host, Slow Mode, msg edit/delete, Trivia Blitz, Movie Wheel, Ratings/Diary & Safety Report tests');
  } finally {
    child.kill();
  }
}

(async () => {
  await testFeedbackTokenAuth();
  await testFiveUserRoomStress();
  await testPersistenceAcrossRestart();
  await testRoomNameJoinAndRps();
  await testV4Features();
})().catch(err => {
  console.error('INTEGRATION TEST FAILED:', err);
  process.exit(1);
});
