const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const STORE_FILE = path.join(DATA_DIR, 'rooms.json');
const PERSIST_ENABLED = process.env.DISABLE_PERSISTENCE !== '1';

// Explicit allowlist of static files served by the HTTP server.
const STATIC_FILES = new Map([
  ['/', { rel: 'web/index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { rel: 'web/index.html', type: 'text/html; charset=utf-8' }],
  ['/styles.css', { rel: 'web/styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { rel: 'web/app.js', type: 'text/javascript; charset=utf-8' }],
  ['/manifest.json', { rel: 'web/manifest.json', type: 'application/manifest+json; charset=utf-8' }],
  ['/sw.js', { rel: 'web/sw.js', type: 'text/javascript; charset=utf-8', sw: true }],
  ['/icon.svg', { rel: 'web/icon.svg', type: 'image/svg+xml' }],
  ['/sync.js', { rel: 'extension/sync.js', type: 'text/javascript; charset=utf-8' }]
]);

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY'
};
const PERSIST_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const rooms = new Map();
const persistedRooms = new Map(); // code -> { queue, watchlist, polls, chatHistory, updatedAt }
let saveTimer = null;

function loadStore() {
  if (!PERSIST_ENABLED) return;
  try {
    if (!fs.existsSync(STORE_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (raw && typeof raw === 'object') {
      const cutoff = Date.now() - PERSIST_TTL_MS;
      for (const [code, data] of Object.entries(raw)) {
        if (data && typeof data === 'object' && (!data.updatedAt || data.updatedAt >= cutoff)) {
          persistedRooms.set(code, data);
        }
      }
    }
  } catch (err) {
    console.warn('Could not load persisted rooms:', err.message);
  }
}

function flushStore() {
  if (!PERSIST_ENABLED) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    // Snapshot active rooms into persistedRooms map
    for (const [code, r] of rooms.entries()) {
      persistedRooms.set(code, {
        queue: r.queue.slice(0, 30),
        watchlist: r.watchlist.slice(0, 50),
        polls: r.polls.slice(-10),
        chatHistory: r.chatHistory.slice(-50),
        predictions: r.predictions.slice(-10),
        nights: r.nights || 1,
        updatedAt: Date.now()
      });
    }
    // Keep at most 100 most recent rooms within the 30-day TTL to bound disk usage
    const cutoff = Date.now() - PERSIST_TTL_MS;
    const entries = [...persistedRooms.entries()]
      .filter(([, v]) => !v.updatedAt || v.updatedAt >= cutoff)
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, 100);
    const obj = Object.fromEntries(entries);
    const tmp = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, STORE_FILE);
  } catch (err) {
    console.warn('Could not save rooms store:', err.message);
  }
}

function scheduleSave() {
  if (!PERSIST_ENABLED) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushStore, 1500);
}

loadStore();

function safeId(bytes = 6) {
  return crypto.randomBytes(bytes).toString('hex');
}

function clean(value, maxLength) {
  return String(value ?? '').slice(0, maxLength);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cleanUrl(value) {
  const s = clean(value, 2000).trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function send(ws, message) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(message));
  }
}

function broadcast(room, message, excludeWs = null) {
  for (const peer of room.peers.values()) {
    if (peer.ws !== excludeWs) send(peer.ws, message);
  }
}

function roomPeersSummary(room) {
  return [...room.peers.values()].map(p => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    isHost: p.id === room.hostId,
    ready: !!p.ready,
    inVoice: !!p.inVoice,
    muted: !!p.muted,
    headphones: !!p.headphones,
    fileDuration: Number.isFinite(p.fileDuration) && p.fileDuration > 0 ? p.fileDuration : 0,
    streaming: !!(room.stream && room.stream.hostId === p.id)
  }));
}

function roomSettingsSummary(room) {
  return {
    hostId: room.hostId,
    lockControls: !!room.lockControls,
    autoPauseBuffer: !!room.autoPauseBuffer,
    hasPassword: !!room.password
  };
}

function broadcastPeers(room) {
  broadcast(room, {
    t: 'peers',
    peers: roomPeersSummary(room),
    stream: room.stream,
    settings: roomSettingsSummary(room)
  });
}

function getOrCreateRoom(code) {
  let room = rooms.get(code);
  if (!room) {
    const saved = persistedRooms.get(code) || {};
    room = {
      code,
      hostId: null,
      password: '',
      lockControls: false,
      autoPauseBuffer: false,
      peers: new Map(),
      state: null,
      video: null,
      videoMeta: null,
      queue: Array.isArray(saved.queue) ? saved.queue.slice(0, 30) : [],
      watchlist: Array.isArray(saved.watchlist) ? saved.watchlist.slice(0, 50) : [],
      polls: Array.isArray(saved.polls) ? saved.polls.slice(-10) : [],
      predictions: Array.isArray(saved.predictions) ? saved.predictions.slice(-10) : [],
      chatHistory: Array.isArray(saved.chatHistory) ? saved.chatHistory.slice(-50) : [],
      bingo: Array(9).fill(false),
      nights: Number(saved.nights) > 0 ? Number(saved.nights) : 1,
      intermissionUntil: 0,
      subtitle: null,
      stream: null,
      seq: 0
    };
    rooms.set(code, room);
  }
  return room;
}

function canControl(room, peerId) {
  return !room.lockControls || room.hostId === peerId;
}

function assignNextHost(room) {
  if (room.hostId && room.peers.has(room.hostId)) return;
  const first = room.peers.keys().next();
  room.hostId = first.done ? null : first.value;
}

function pushChat(room, msg) {
  if (!msg.system) {
    room.chatHistory.push(msg);
    if (room.chatHistory.length > 50) room.chatHistory.shift();
    scheduleSave();
  }
}

function removePeerFromRoom(room, peerId, silent = false) {
  const existing = room.peers.get(peerId);
  if (!existing) return;
  room.peers.delete(peerId);

  const wasStreaming = room.stream && room.stream.hostId === peerId;
  if (wasStreaming && !silent) {
    room.stream = null;
    broadcast(room, { t: 'stream-stop', hostId: peerId, reason: `${existing.name} disconnected` });
  }

  if (room.peers.size > 0) {
    assignNextHost(room);
    broadcastPeers(room);
    if (!silent) {
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${existing.name} left (${room.peers.size} connected)` });
    }
  } else {
    persistedRooms.set(room.code, {
      queue: room.queue.slice(0, 30),
      watchlist: room.watchlist.slice(0, 50),
      polls: room.polls.slice(-10),
      predictions: room.predictions.slice(-10),
      chatHistory: room.chatHistory.slice(-50),
      nights: room.nights || 1,
      updatedAt: Date.now()
    });
    scheduleSave();
    rooms.delete(room.code);
  }
}

function loadRoomVideo(room, url, byName, fromId, meta = null) {
  if (room.stream) {
    const oldHost = room.stream.hostName;
    room.stream = null;
    broadcast(room, { t: 'stream-stop', hostId: null, reason: `${byName} switched to a link`, prevHost: oldHost });
  }
  room.video = url;
  room.videoMeta = meta && typeof meta === 'object'
    ? { title: clean(meta.title, 120), source: clean(meta.source, 24) }
    : null;
  room.state = null;

  broadcastPeers(room);
  broadcast(room, { t: 'video', url, from: fromId, by: byName, meta: room.videoMeta || undefined });
}

const server = http.createServer((req, res) => {
  let reqUrl;
  try {
    reqUrl = new URL(req.url, 'http://localhost');
  } catch {
    res.writeHead(400);
    return res.end('Bad request');
  }
  const pathname = reqUrl.pathname;

  if (pathname === '/api/ice') {
    const iceServers = [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      { urls: ['stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] }
    ];
    if (process.env.TURN_URL) {
      const turn = { urls: process.env.TURN_URL.split(',').map(s => s.trim()).filter(Boolean) };
      if (process.env.TURN_USERNAME) turn.username = process.env.TURN_USERNAME;
      if (process.env.TURN_CREDENTIAL) turn.credential = process.env.TURN_CREDENTIAL;
      iceServers.push(turn);
    }
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ iceServers }));
  }

  if (pathname === '/health') {
    let totalPeers = 0;
    for (const r of rooms.values()) totalPeers += r.peers.size;
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ status: 'ok', service: 'watch-party-server', rooms: rooms.size, peers: totalPeers, time: Date.now() }));
  }

  const entry = STATIC_FILES.get(pathname);
  if (!entry) {
    res.writeHead(404, { ...SEC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const filePath = path.resolve(ROOT_DIR, entry.rel);
  if (!filePath.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.writeHead(404, { ...SEC_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('File not found');
  }

  // Dynamic Open Graph title/description for WhatsApp/Discord room invite previews.
  if (pathname === '/' || pathname === '/index.html') {
    const roomParam = clean(reqUrl.searchParams.get('room') || '', 48).trim();
    if (roomParam) {
      try {
        let html = fs.readFileSync(filePath, 'utf8');
        const safeRoom = escapeHtml(roomParam);
        html = html
          .replace(/content="Watch Party"/g, () => `content="Watch Party — Room ${safeRoom}"`)
          .replace(/<title>Watch Party<\/title>/, () => `<title>Watch Party — Room ${safeRoom}</title>`);
        res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': entry.type, 'Cache-Control': 'no-cache' });
        return res.end(html);
      } catch {}
    }
  }

  const extra = entry.sw ? { 'Service-Worker-Allowed': '/' } : {};
  res.writeHead(200, { ...SEC_HEADERS, ...extra, 'Content-Type': entry.type, 'Cache-Control': 'no-cache' });
  fs.createReadStream(filePath).pipe(res);
});

// 256 KB accommodates shared .srt/.vtt subtitle files and WebRTC SDP payloads.
const wss = new WebSocketServer({ server, maxPayload: 262144 });

const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { try { ws.terminate(); } catch {} continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

wss.on('close', () => { clearInterval(heartbeatInterval); flushStore(); });

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const peerId = safeId(6);
  let room = null;
  let peer = null;
  let closed = false;

  const counts = { general: 0, chat: 0, signal: 0, ctl: 0 };
  const resetTimer = setInterval(() => { counts.general = 0; counts.chat = 0; counts.signal = 0; counts.ctl = 0; }, 1000);

  ws.on('message', raw => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (!message || typeof message !== 'object') return;
    const type = message.t;

    if (type === 'ping') {
      if (++counts.general > 60) return;
      return send(ws, { t: 'pong', c: message.c, s: Date.now() });
    }

    if (type === 'join') {
      if (room) return;
      const code = clean(message.room, 48).trim();
      if (!code) return;

      const name = clean(message.name, 28).trim() || 'Guest';
      const rawKind = clean(message.kind, 16).trim();
      const kind = ['web', 'extension', 'android'].includes(rawKind) ? rawKind : 'web';
      const clientId = clean(message.clientId, 48).trim();
      const attemptPwd = clean(message.password, 64);

      const targetRoom = getOrCreateRoom(code);

      let replacedExisting = false;
      let wasHost = false;
      if (clientId) {
        for (const [oldId, oldPeer] of [...targetRoom.peers.entries()]) {
          if (oldPeer.clientId === clientId && oldId !== peerId) {
            replacedExisting = true;
            if (targetRoom.hostId === oldId) wasHost = true;
            if (targetRoom.stream && targetRoom.stream.hostId === oldId) {
              targetRoom.stream.hostId = peerId;
              targetRoom.stream.hostName = name;
            }
            oldPeer.replaced = true;
            targetRoom.peers.delete(oldId);
            try { oldPeer.ws.close(); } catch {}
          }
        }
      }

      if (!replacedExisting && targetRoom.password && attemptPwd !== targetRoom.password) {
        send(ws, { t: 'join-error', message: 'Wrong room password. Ask the host for the password.' });
        return;
      }

      room = targetRoom;
      peer = { id: peerId, clientId, ws, name, kind, replaced: false, ready: false, inVoice: false, muted: false, headphones: false, fileDuration: 0 };
      room.peers.set(peerId, peer);
      if (!room.hostId || wasHost) room.hostId = peerId;

      send(ws, {
        t: 'welcome',
        id: peerId,
        room: code,
        peers: roomPeersSummary(room),
        settings: roomSettingsSummary(room),
        queue: room.queue,
        watchlist: room.watchlist,
        polls: room.polls,
        predictions: room.predictions,
        bingo: room.bingo,
        nights: room.nights || 1,
        intermissionUntil: room.intermissionUntil > Date.now() ? room.intermissionUntil : 0,
        chatHistory: room.chatHistory.slice(-25),
        subtitle: room.subtitle ? { name: room.subtitle.name, by: room.subtitle.by, vtt: room.subtitle.vtt } : null,
        stream: room.stream,
        video: room.video,
        videoMeta: room.videoMeta,
        state: room.state
      });

      if (room.video) send(ws, { t: 'video', url: room.video, meta: room.videoMeta || undefined });
      if (room.state) send(ws, room.state);

      broadcastPeers(room);
      if (!replacedExisting) {
        broadcast(room, { t: 'chat', name: '•', system: true, text: `${name} joined (${room.peers.size} connected)` });
      }
      return;
    }

    if (!room || !peer) return;

    // Unified general burst limit (keeps normal bursts working while blocking floods).
    const isHighRate = type === 'signal' || type === 'voice-signal' || type === 'xfer-signal' || type === 'ctl' || type === 'stream-status' || type === 'host-ctl' || type === 'stream-request';
    if (!isHighRate && ++counts.general > 80) return;

    if (type === 'rename') {
      const nextName = clean(message.name, 28).trim();
      if (!nextName) return;
      peer.name = nextName;
      if (room.stream && room.stream.hostId === peerId) room.stream.hostName = nextName;
      broadcastPeers(room);
      return;
    }

    if (type === 'room-settings') {
      if (room.hostId !== peerId) return;
      if (typeof message.lockControls === 'boolean') room.lockControls = message.lockControls;
      if (typeof message.autoPauseBuffer === 'boolean') room.autoPauseBuffer = message.autoPauseBuffer;
      if (typeof message.password === 'string') room.password = clean(message.password, 64);
      broadcastPeers(room);
      send(ws, { t: 'chat', name: '•', system: true, text: 'Room settings updated.' });
      return;
    }

    if (type === 'kick') {
      if (room.hostId !== peerId) return;
      const targetId = clean(message.targetId, 32);
      if (!targetId || targetId === peerId) return;
      const target = room.peers.get(targetId);
      if (!target) return;
      send(target.ws, { t: 'kicked', byName: peer.name });
      target.replaced = true;
      removePeerFromRoom(room, targetId, false);
      try { target.ws.close(); } catch {}
      return;
    }

    if (type === 'chat-clear') {
      if (room.hostId !== peerId) return;
      room.chatHistory = [];
      scheduleSave();
      broadcast(room, { t: 'chat-clear', byName: peer.name });
      return;
    }

    if (type === 'chat') {
      if (++counts.chat > 15) return;
      const text = clean(message.text, 400).trim();
      if (!text) return;
      const payload = { t: 'chat', from: peerId, name: peer.name, text, at: Date.now() };
      if (Number.isFinite(message.timestamp) && message.timestamp >= 0) payload.timestamp = Math.round(message.timestamp);
      pushChat(room, payload);
      return broadcast(room, payload);
    }

    // Quick "What to Watch?" Polls
    if (type === 'poll-create') {
      const question = clean(message.question, 140).trim();
      const rawOpts = Array.isArray(message.options) ? message.options : [];
      const options = rawOpts.map(o => clean(o, 60).trim()).filter(Boolean).slice(0, 4);
      if (!question || options.length < 2) return;
      const poll = { id: safeId(4), question, by: peer.name, options: options.map(label => ({ label, votes: [] })), createdAt: Date.now() };
      room.polls.push(poll);
      if (room.polls.length > 10) room.polls.shift();
      scheduleSave();
      broadcast(room, { t: 'poll', poll });
      return;
    }

    if (type === 'poll-vote') {
      const poll = room.polls.find(p => p.id === clean(message.pollId, 16));
      const idx = Number(message.optionIdx);
      if (!poll || !Number.isInteger(idx) || idx < 0 || idx >= poll.options.length) return;
      for (const opt of poll.options) opt.votes = opt.votes.filter(v => v !== peerId);
      poll.options[idx].votes.push(peerId);
      scheduleSave();
      broadcast(room, { t: 'poll', poll });
      return;
    }

    // Shared Watchlist ("Watch Later")
    if (type === 'watchlist-add') {
      const title = clean(message.title, 100).trim();
      const url = cleanUrl(message.url);
      if (!title && !url) return;
      if (room.watchlist.length >= 50) return;
      room.watchlist.push({ id: safeId(4), title: title || url, url, by: peer.name, watched: false });
      scheduleSave();
      broadcast(room, { t: 'watchlist', watchlist: room.watchlist });
      return;
    }

    if (type === 'watchlist-toggle') {
      const item = room.watchlist.find(w => w.id === clean(message.id, 16));
      if (!item) return;
      item.watched = !item.watched;
      scheduleSave();
      broadcast(room, { t: 'watchlist', watchlist: room.watchlist });
      return;
    }

    if (type === 'watchlist-remove') {
      room.watchlist = room.watchlist.filter(w => w.id !== clean(message.id, 16));
      scheduleSave();
      broadcast(room, { t: 'watchlist', watchlist: room.watchlist });
      return;
    }

    if (type === 'video') {
      if (!canControl(room, peerId)) return;
      const url = cleanUrl(message.url);
      if (!url) return;
      return loadRoomVideo(room, url, peer.name, peerId, message.meta);
    }

    if (type === 'video-clear') {
      if (!canControl(room, peerId)) return;
      room.video = null; room.videoMeta = null; room.state = null;
      broadcast(room, { t: 'video-clear', from: peerId, by: peer.name });
      return;
    }

    if (type === 'queue-add') {
      const url = cleanUrl(message.url);
      if (!url || room.queue.length >= 30) return;
      const title = clean(message.title, 100).trim() || url;
      room.queue.push({ id: safeId(4), url, title, by: peer.name });
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} queued "${title}"` });
      return;
    }

    if (type === 'queue-remove') {
      if (!canControl(room, peerId)) return;
      room.queue = room.queue.filter(q => q.id !== clean(message.id, 16));
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
      return;
    }

    if (type === 'queue-next') {
      if (!canControl(room, peerId)) return;
      const next = room.queue.shift();
      if (!next) return;
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
      loadRoomVideo(room, next.url, peer.name, peerId, { title: next.title, source: 'queue' });
      return;
    }

    if (type === 'subtitle-share') {
      const subName = clean(message.name, 100).trim() || 'Subtitles';
      const vtt = clean(message.vtt, 220000);
      if (!vtt.startsWith('WEBVTT')) return;
      room.subtitle = { name: subName, vtt, by: peer.name };
      broadcast(room, { t: 'subtitle', name: subName, vtt, by: peer.name, from: peerId });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} shared subtitles: ${subName}` });
      return;
    }

    if (type === 'ready') {
      peer.ready = !!message.ready;
      broadcastPeers(room);
      const list = [...room.peers.values()];
      if (peer.ready && list.length >= 2 && list.every(p => p.ready)) {
        for (const p of list) p.ready = false;
        broadcastPeers(room);
        broadcast(room, { t: 'countdown', seconds: 3, startAt: Date.now() + 3100, byName: 'Everyone' });
      }
      return;
    }

    if (type === 'countdown') {
      if (!canControl(room, peerId)) return;
      broadcast(room, { t: 'countdown', seconds: 3, startAt: Date.now() + 3100, byName: peer.name });
      return;
    }

    if (type === 'file-info') {
      peer.fileDuration = Number.isFinite(message.duration) && message.duration > 0 ? Math.round(message.duration) : 0;
      broadcastPeers(room);
      return;
    }

    // Fun feature: Intermission / Snack Break countdown
    if (type === 'intermission') {
      const minutes = Math.min(30, Math.max(0, Number(message.minutes) || 0));
      room.intermissionUntil = minutes > 0 ? Date.now() + minutes * 60000 : 0;
      broadcast(room, { t: 'intermission', until: room.intermissionUntil, minutes, byName: peer.name });
      return;
    }

    // Fun feature: Soundboard synthesized cue relay
    if (type === 'sfx') {
      const name = clean(message.name, 20);
      if (!['dun', 'rimshot', 'pop', 'cheer'].includes(name)) return;
      broadcast(room, { t: 'sfx', name, byName: peer.name });
      return;
    }

    // Fun feature: Blurred plot-twist prediction cards
    if (type === 'prediction') {
      const text = clean(message.text, 200).trim();
      if (!text) return;
      const pred = { id: safeId(4), by: peer.name, text, revealed: false, at: Date.now() };
      room.predictions.push(pred);
      if (room.predictions.length > 10) room.predictions.shift();
      scheduleSave();
      broadcast(room, { t: 'prediction', prediction: pred });
      return;
    }

    if (type === 'prediction-reveal') {
      const pred = room.predictions.find(p => p.id === clean(message.id, 16));
      if (!pred) return;
      pred.revealed = true;
      scheduleSave();
      broadcast(room, { t: 'prediction', prediction: pred });
      return;
    }

    // Fun feature: Synced 3x3 Movie Trope Bingo board
    if (type === 'bingo-toggle') {
      const idx = Number(message.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx > 8) return;
      room.bingo[idx] = !room.bingo[idx];
      broadcast(room, { t: 'bingo', bingo: room.bingo, byName: peer.name, idx });
      return;
    }

    if (type === 'bingo-reset') {
      room.bingo = Array(9).fill(false);
      broadcast(room, { t: 'bingo', bingo: room.bingo, byName: peer.name, reset: true });
      return;
    }

    // Fun feature: Movie night streak bump
    if (type === 'night-bump') {
      room.nights = (room.nights || 1) + 1;
      scheduleSave();
      broadcast(room, { t: 'nights', nights: room.nights });
      return;
    }

    // Background P2P Episode Transfer (WebRTC DataChannel signaling)
    if (type === 'file-offer') {
      const name = clean(message.name, 160).trim() || 'movie.mp4';
      const rawSize = Number(message.size);
      const size = Number.isFinite(rawSize) && rawSize > 0 ? Math.min(rawSize, 50 * 1024 * 1024 * 1024) : 0;
      const mime = clean(message.mime, 80) || 'video/mp4';
      broadcast(room, { t: 'file-offer', from: peerId, byName: peer.name, name, size, mime }, ws);
      return;
    }

    if (type === 'file-accept') {
      const target = room.peers.get(clean(message.to, 32));
      if (!target || target.id === peerId) return;
      send(target.ws, { t: 'file-accept', from: peerId, byName: peer.name });
      return;
    }

    if (type === 'xfer-signal') {
      if (++counts.signal > 150) return;
      const target = room.peers.get(clean(message.to, 32));
      if (!target || target.id === peerId || !message.data || typeof message.data !== 'object') return;
      send(target.ws, { t: 'xfer-signal', from: peerId, data: message.data });
      return;
    }

    if (type === 'peer-status') {
      const status = clean(message.status, 16);
      if (!['ad', 'buffering', 'ok'].includes(status)) return;
      broadcast(room, { t: 'peer-status', from: peerId, byName: peer.name, status, active: !!message.active }, ws);
      return;
    }

    if (type === 'voice-state') {
      const joined = !!message.inVoice;
      const wasInVoice = peer.inVoice;
      peer.inVoice = joined;
      peer.muted = !!message.muted;
      if (typeof message.headphones === 'boolean') peer.headphones = message.headphones;
      broadcastPeers(room);
      if (joined && !wasInVoice) broadcast(room, { t: 'voice-joined', from: peerId, byName: peer.name }, ws);
      else if (!joined && wasInVoice) broadcast(room, { t: 'voice-left', from: peerId, byName: peer.name }, ws);
      return;
    }

    if (type === 'voice-signal') {
      if (++counts.signal > 150) return;
      const target = room.peers.get(clean(message.to, 32));
      if (!target || target.id === peerId || !message.data || typeof message.data !== 'object') return;
      send(target.ws, { t: 'voice-signal', from: peerId, data: message.data });
      return;
    }

    if (type === 'ctl') {
      if (++counts.ctl > 30) return;
      if (!canControl(room, peerId)) return;
      if (!Number.isFinite(message.time) || !Number.isFinite(message.rate)) return;
      const now = Date.now();
      room.state = {
        t: 'state',
        playing: !!message.playing,
        time: Math.max(0, message.time),
        rate: Math.min(4, Math.max(0.25, message.rate)),
        at: Number.isFinite(message.at) && Math.abs(message.at - now) < 5000 ? message.at : now,
        seq: ++room.seq,
        by: peerId,
        byName: peer.name
      };
      return broadcast(room, room.state);
    }

    if (type === 'stream-start') {
      const mode = message.mode === 'screen' ? 'screen' : 'file';
      const title = clean(message.title, 140).trim() || (mode === 'screen' ? 'Shared Screen' : 'Local Video');
      const duration = Number.isFinite(message.duration) && message.duration > 0 ? message.duration : 0;
      room.video = null; room.videoMeta = null; room.state = null;
      room.stream = { hostId: peerId, hostName: peer.name, mode, title, duration, canSeek: mode === 'file', startedAt: Date.now() };
      broadcastPeers(room);
      broadcast(room, { t: 'stream-start', stream: room.stream });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} started streaming "${title}"` });
      return;
    }

    if (type === 'stream-stop') {
      if (!room.stream || room.stream.hostId !== peerId) return;
      const title = room.stream.title;
      room.stream = null;
      broadcastPeers(room);
      broadcast(room, { t: 'stream-stop', hostId: peerId, reason: `${peer.name} stopped streaming` });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} stopped streaming "${title}"` });
      return;
    }

    if (type === 'stream-status') {
      if (++counts.ctl > 10) return;
      if (!room.stream || room.stream.hostId !== peerId) return;
      const payload = {
        t: 'stream-status',
        hostId: peerId,
        playing: !!message.playing,
        time: Math.max(0, Number(message.time) || 0),
        duration: Math.max(0, Number(message.duration) || room.stream.duration || 0),
        rate: Math.min(4, Math.max(0.25, Number(message.rate) || 1)),
        at: Date.now()
      };
      if (payload.duration > 0) room.stream.duration = payload.duration;
      return broadcast(room, payload, ws);
    }

    if (type === 'host-ctl') {
      if (++counts.ctl > 25) return;
      if (!room.stream || !canControl(room, peerId)) return;
      const host = room.peers.get(room.stream.hostId);
      if (!host) return;
      const action = clean(message.action, 16);
      if (!['play', 'pause', 'toggle', 'seek', 'seekBy', 'rate'].includes(action)) return;
      send(host.ws, { t: 'host-ctl', from: peerId, by: peer.name, action, value: Number.isFinite(message.value) ? message.value : undefined });
      return;
    }

    if (type === 'stream-request') {
      if (++counts.signal > 20) return;
      if (!room.stream) return;
      const host = room.peers.get(room.stream.hostId);
      if (!host || host.id === peerId) return;
      send(host.ws, { t: 'stream-request', from: peerId, by: peer.name, iceRestart: !!message.iceRestart });
      return;
    }

    if (type === 'signal') {
      if (++counts.signal > 150) return;
      const target = room.peers.get(clean(message.to, 32));
      if (!target || target.id === peerId || !message.data || typeof message.data !== 'object') return;
      send(target.ws, { t: 'signal', from: peerId, data: message.data });
    }
  });

  ws.on('close', () => {
    if (closed) return;
    closed = true;
    clearInterval(resetTimer);
    if (!room || !peer || peer.replaced) return;
    removePeerFromRoom(room, peerId, false);
  });

  ws.on('error', err => console.error('WebSocket error:', err.message));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Watch Party server running on http://localhost:${PORT}`);
});
server.on('error', err => console.error('HTTP server error:', err));

const shutdown = () => {
  flushStore();
  clearInterval(heartbeatInterval);
  try { wss.close(); } catch {}
  try { server.close(() => process.exit(0)); } catch { process.exit(0); }
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
