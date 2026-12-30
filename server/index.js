const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(__dirname, '..');

// Explicit allowlist of static files served by the HTTP server.
const STATIC_FILES = new Map([
  ['/', { rel: 'web/index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { rel: 'web/index.html', type: 'text/html; charset=utf-8' }],
  ['/styles.css', { rel: 'web/styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { rel: 'web/app.js', type: 'text/javascript; charset=utf-8' }],
  ['/manifest.json', { rel: 'web/manifest.json', type: 'application/manifest+json; charset=utf-8' }],
  ['/icon.svg', { rel: 'web/icon.svg', type: 'image/svg+xml' }],
  ['/sync.js', { rel: 'extension/sync.js', type: 'text/javascript; charset=utf-8' }]
]);

const rooms = new Map();

function safeId(bytes = 6) {
  return crypto.randomBytes(bytes).toString('hex');
}

function clean(value, maxLength) {
  return String(value ?? '').slice(0, maxLength);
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
    if (peer.ws !== excludeWs) {
      send(peer.ws, message);
    }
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
    room = {
      code,
      hostId: null,
      password: '',
      lockControls: false,
      autoPauseBuffer: false,
      peers: new Map(), // peerId -> { id, clientId, ws, name, kind, ready, inVoice, muted, fileDuration }
      state: null,
      video: null,
      videoMeta: null,
      queue: [], // [{ id, url, title, by }]
      subtitle: null, // { name, vtt, by }
      stream: null, // { hostId, hostName, mode, title, duration, canSeek, startedAt }
      seq: 0
    };
    rooms.set(code, room);
  }
  return room;
}

function canControl(room, peerId) {
  if (!room.lockControls) return true;
  return room.hostId === peerId;
}

function assignNextHost(room) {
  if (room.hostId && room.peers.has(room.hostId)) return;
  const first = room.peers.keys().next();
  room.hostId = first.done ? null : first.value;
}

function removePeerFromRoom(room, peerId, silent = false) {
  const existing = room.peers.get(peerId);
  if (!existing) return;
  room.peers.delete(peerId);

  const wasStreaming = room.stream && room.stream.hostId === peerId;
  if (wasStreaming && !silent) {
    room.stream = null;
    broadcast(room, {
      t: 'stream-stop',
      hostId: peerId,
      reason: `${existing.name} disconnected`
    });
  }

  if (room.peers.size > 0) {
    assignNextHost(room);
    broadcastPeers(room);
    if (!silent) {
      broadcast(room, {
        t: 'chat',
        name: '•',
        system: true,
        text: `${existing.name} left (${room.peers.size} connected)`
      });
    }
  } else {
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
  broadcast(room, {
    t: 'video',
    url,
    from: fromId,
    by: byName,
    meta: room.videoMeta || undefined
  });
}

const server = http.createServer((req, res) => {
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    res.writeHead(400);
    return res.end('Bad request');
  }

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
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    return res.end(JSON.stringify({ iceServers }));
  }

  if (pathname === '/health') {
    let totalPeers = 0;
    for (const r of rooms.values()) totalPeers += r.peers.size;
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    return res.end(
      JSON.stringify({
        status: 'ok',
        service: 'watch-party-server',
        rooms: rooms.size,
        peers: totalPeers,
        time: Date.now()
      })
    );
  }

  const entry = STATIC_FILES.get(pathname);
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not found');
  }

  const filePath = path.resolve(ROOT_DIR, entry.rel);
  if (!filePath.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('File not found');
  }

  res.writeHead(200, {
    'Content-Type': entry.type,
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(filePath).pipe(res);
});

// 256 KB accommodates shared .srt/.vtt subtitle files and WebRTC SDP payloads.
const wss = new WebSocketServer({
  server,
  maxPayload: 262144
});

// Periodically terminate dead/half-open mobile sockets so room counts stay accurate.
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch {}
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  }
}, 25000);

wss.on('close', () => clearInterval(heartbeatInterval));

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const peerId = safeId(6);
  let room = null;
  let peer = null;
  let closed = false;

  const counts = { general: 0, signal: 0, ctl: 0 };
  const resetTimer = setInterval(() => {
    counts.general = 0;
    counts.signal = 0;
    counts.ctl = 0;
  }, 1000);

  ws.on('message', raw => {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;

    const type = message.t;

    // Heartbeat
    if (type === 'ping') {
      if (++counts.general > 40) return;
      return send(ws, { t: 'pong', c: message.c, s: Date.now() });
    }

    // Join room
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

      // Deduplicate reconnects from the exact same tab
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

      // Enforce room password for genuinely new joiners (skip when replacing own socket)
      if (!replacedExisting && targetRoom.password && attemptPwd !== targetRoom.password) {
        send(ws, { t: 'join-error', message: 'Wrong room password. Ask the host for the password.' });
        return;
      }

      room = targetRoom;
      peer = { id: peerId, clientId, ws, name, kind, replaced: false, ready: false, inVoice: false, muted: false, fileDuration: 0 };
      room.peers.set(peerId, peer);

      if (!room.hostId || wasHost) {
        room.hostId = peerId;
      }

      send(ws, {
        t: 'welcome',
        id: peerId,
        room: code,
        peers: roomPeersSummary(room),
        settings: roomSettingsSummary(room),
        queue: room.queue,
        subtitle: room.subtitle ? { name: room.subtitle.name, by: room.subtitle.by, vtt: room.subtitle.vtt } : null,
        stream: room.stream,
        video: room.video,
        videoMeta: room.videoMeta,
        state: room.state
      });

      // Backwards-compatible replay for legacy extension / Android clients
      if (room.video) {
        send(ws, { t: 'video', url: room.video, meta: room.videoMeta || undefined });
      }
      if (room.state) {
        send(ws, room.state);
      }

      broadcastPeers(room);
      if (!replacedExisting) {
        broadcast(room, {
          t: 'chat',
          name: '•',
          system: true,
          text: `${name} joined (${room.peers.size} connected)`
        });
      }
      return;
    }

    if (!room || !peer) return;

    // Rename
    if (type === 'rename') {
      if (++counts.general > 10) return;
      const nextName = clean(message.name, 28).trim();
      if (!nextName) return;
      peer.name = nextName;
      if (room.stream && room.stream.hostId === peerId) room.stream.hostName = nextName;
      broadcastPeers(room);
      return;
    }

    // Host room settings (playback lock, auto-pause on buffer, optional password)
    if (type === 'room-settings') {
      if (++counts.general > 10) return;
      if (room.hostId !== peerId) return;
      if (typeof message.lockControls === 'boolean') room.lockControls = message.lockControls;
      if (typeof message.autoPauseBuffer === 'boolean') room.autoPauseBuffer = message.autoPauseBuffer;
      if (typeof message.password === 'string') room.password = clean(message.password, 64);
      broadcastPeers(room);
      send(ws, { t: 'chat', name: '•', system: true, text: 'Room settings updated.' });
      return;
    }

    // Host kick peer
    if (type === 'kick') {
      if (++counts.general > 10) return;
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

    // Chat (supports optional clickable video timestamp moment!)
    if (type === 'chat') {
      if (++counts.general > 20) return;
      const text = clean(message.text, 400).trim();
      if (!text) return;
      const payload = {
        t: 'chat',
        from: peerId,
        name: peer.name,
        text,
        at: Date.now()
      };
      if (Number.isFinite(message.timestamp) && message.timestamp >= 0) {
        payload.timestamp = Math.round(message.timestamp);
      }
      return broadcast(room, payload);
    }

    // Shared video URL
    if (type === 'video') {
      if (++counts.general > 20) return;
      if (!canControl(room, peerId)) return;
      const url = cleanUrl(message.url);
      if (!url) return;
      return loadRoomVideo(room, url, peer.name, peerId, message.meta);
    }

    if (type === 'video-clear') {
      if (++counts.general > 10) return;
      if (!canControl(room, peerId)) return;
      room.video = null;
      room.videoMeta = null;
      room.state = null;
      broadcast(room, { t: 'video-clear', from: peerId, by: peer.name });
      return;
    }

    // Synced Queue / Playlist ("Up Next")
    if (type === 'queue-add') {
      if (++counts.general > 20) return;
      const url = cleanUrl(message.url);
      if (!url || room.queue.length >= 30) return;
      const title = clean(message.title, 100).trim() || url;
      room.queue.push({ id: safeId(4), url, title, by: peer.name });
      broadcast(room, { t: 'queue', queue: room.queue });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} queued "${title}"` });
      return;
    }

    if (type === 'queue-remove') {
      if (++counts.general > 20) return;
      if (!canControl(room, peerId)) return;
      const id = clean(message.id, 16);
      room.queue = room.queue.filter(q => q.id !== id);
      broadcast(room, { t: 'queue', queue: room.queue });
      return;
    }

    if (type === 'queue-next') {
      if (++counts.general > 10) return;
      if (!canControl(room, peerId)) return;
      const next = room.queue.shift();
      if (!next) return;
      broadcast(room, { t: 'queue', queue: room.queue });
      loadRoomVideo(room, next.url, peer.name, peerId, { title: next.title, source: 'queue' });
      return;
    }

    // Shared .srt / .vtt subtitles (only one person needs to pick the subtitle file!)
    if (type === 'subtitle-share') {
      if (++counts.general > 5) return;
      const subName = clean(message.name, 100).trim() || 'Subtitles';
      const vtt = clean(message.vtt, 220000);
      if (!vtt.startsWith('WEBVTT')) return;
      room.subtitle = { name: subName, vtt, by: peer.name };
      broadcast(room, { t: 'subtitle', name: subName, vtt, by: peer.name, from: peerId });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} shared subtitles: ${subName}` });
      return;
    }

    // Ready check toggle — auto-triggers shared 3-2-1 countdown when everyone (>=2) is ready!
    if (type === 'ready') {
      if (++counts.general > 15) return;
      peer.ready = !!message.ready;
      broadcastPeers(room);
      const list = [...room.peers.values()];
      if (peer.ready && list.length >= 2 && list.every(p => p.ready)) {
        // Reset ready flags right after firing countdown
        for (const p of list) p.ready = false;
        broadcastPeers(room);
        broadcast(room, { t: 'countdown', seconds: 3, startAt: Date.now() + 3100, byName: 'Everyone' });
      }
      return;
    }

    // Manual 3-2-1 countdown trigger
    if (type === 'countdown') {
      if (++counts.general > 6) return;
      if (!canControl(room, peerId)) return;
      broadcast(room, { t: 'countdown', seconds: 3, startAt: Date.now() + 3100, byName: peer.name });
      return;
    }

    // Local file duration report
    if (type === 'file-info') {
      if (++counts.general > 15) return;
      peer.fileDuration = Number.isFinite(message.duration) && message.duration > 0 ? Math.round(message.duration) : 0;
      broadcastPeers(room);
      return;
    }

    // Ad / buffering notification
    if (type === 'peer-status') {
      if (++counts.general > 20) return;
      const status = clean(message.status, 16);
      if (!['ad', 'buffering', 'ok'].includes(status)) return;
      broadcast(room, {
        t: 'peer-status',
        from: peerId,
        byName: peer.name,
        status,
        active: !!message.active
      }, ws);
      return;
    }

    // Voice Chat presence
    if (type === 'voice-state') {
      if (++counts.general > 20) return;
      const joined = !!message.inVoice;
      const wasInVoice = peer.inVoice;
      peer.inVoice = joined;
      peer.muted = !!message.muted;
      broadcastPeers(room);
      if (joined && !wasInVoice) broadcast(room, { t: 'voice-joined', from: peerId, byName: peer.name }, ws);
      else if (!joined && wasInVoice) broadcast(room, { t: 'voice-left', from: peerId, byName: peer.name }, ws);
      return;
    }

    // Dedicated Voice Chat WebRTC signaling
    if (type === 'voice-signal') {
      if (++counts.signal > 150) return;
      const to = clean(message.to, 32);
      const target = room.peers.get(to);
      if (!target || target.id === peerId || !message.data || typeof message.data !== 'object') return;
      send(target.ws, { t: 'voice-signal', from: peerId, data: message.data });
      return;
    }

    // Playback synchronization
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

    // WebRTC stream lifecycle
    if (type === 'stream-start') {
      if (++counts.general > 10) return;
      const mode = message.mode === 'screen' ? 'screen' : 'file';
      const title = clean(message.title, 140).trim() || (mode === 'screen' ? 'Shared Screen' : 'Local Video');
      const duration = Number.isFinite(message.duration) && message.duration > 0 ? message.duration : 0;

      room.video = null;
      room.videoMeta = null;
      room.state = null;
      room.stream = {
        hostId: peerId,
        hostName: peer.name,
        mode,
        title,
        duration,
        canSeek: mode === 'file',
        startedAt: Date.now()
      };

      broadcastPeers(room);
      broadcast(room, { t: 'stream-start', stream: room.stream });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} started streaming "${title}"` });
      return;
    }

    if (type === 'stream-stop') {
      if (++counts.general > 10) return;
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
      send(host.ws, {
        t: 'host-ctl',
        from: peerId,
        by: peer.name,
        action,
        value: Number.isFinite(message.value) ? message.value : undefined
      });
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
      const to = clean(message.to, 32);
      const target = room.peers.get(to);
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

  ws.on('error', err => {
    console.error('WebSocket error:', err.message);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Watch Party server running on http://localhost:${PORT}`);
});

server.on('error', err => {
  console.error('HTTP server error:', err);
});
