const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const STORE_FILE = path.join(DATA_DIR, 'rooms.json');
const FEEDBACK_FILE = path.join(DATA_DIR, 'feedback.jsonl');
const PERSIST_ENABLED = process.env.DISABLE_PERSISTENCE !== '1';
const APP_VERSION = '4.0.0';

// Explicit allowlist of static files served by the HTTP server.
const STATIC_FILES = new Map([
  ['/', { rel: 'web/index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { rel: 'web/index.html', type: 'text/html; charset=utf-8' }],
  ['/feedback', { rel: 'web/feedback.html', type: 'text/html; charset=utf-8' }],
  ['/feedback.html', { rel: 'web/feedback.html', type: 'text/html; charset=utf-8' }],
  ['/privacy', { rel: 'web/privacy.html', type: 'text/html; charset=utf-8' }],
  ['/privacy.html', { rel: 'web/privacy.html', type: 'text/html; charset=utf-8' }],
  ['/styles.css', { rel: 'web/styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { rel: 'web/app.js', type: 'text/javascript; charset=utf-8' }],
  ['/qr.js', { rel: 'web/qr.js', type: 'text/javascript; charset=utf-8' }],
  ['/demo.js', { rel: 'web/demo.js', type: 'text/javascript; charset=utf-8' }],
  ['/lobby-bg.jpg', { rel: 'web/lobby-bg.jpg', type: 'image/jpeg', cache: 'public, max-age=86400' }],
  ['/manifest.json', { rel: 'web/manifest.json', type: 'application/manifest+json; charset=utf-8' }],
  ['/sw.js', { rel: 'web/sw.js', type: 'text/javascript; charset=utf-8', sw: true }],
  ['/icon.svg', { rel: 'web/icon.svg', type: 'image/svg+xml' }],
  ['/sync.js', { rel: 'extension/sync.js', type: 'text/javascript; charset=utf-8' }]
]);

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=()'
};

const VALID_THEMES = new Set(['obsidian', 'velvet', 'midnight', 'sepia']);
const VALID_STATUSES = new Set(['none', 'eating', 'brb', 'headphones', 'hyped']);
const VALID_VIBES = new Set(['none', 'cozy', 'hyped', 'mindblown', 'scared', 'laughing', 'sleepy']);
const VALID_SLOW_MODES = new Set([0, 3, 10, 30]);
const VALID_SFX = new Set(['dun', 'rimshot', 'pop', 'cheer', 'clap', 'buzzer', 'chime']);
const VALID_BINGO_PACKS = new Set(['action', 'horror', 'romcom']);
const RPS_CHOICES = new Set(['stone', 'paper', 'scissors']);
const RPS_DURATION_MS = 10000;
const TRIVIA_DURATION_MS = 10000;
const PERSIST_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const TRIVIA_BANK = [
  { q: 'Which film was the first non-English movie to win Best Picture at the Oscars?', opts: ['Roma', 'Parasite', 'Crouching Tiger', 'Life Is Beautiful'], ans: 1, cat: 'Awards' },
  { q: 'In The Matrix (1999), what color pill lets Neo see the real world?', opts: ['Blue', 'Red', 'Green', 'Gold'], ans: 1, cat: 'Sci-Fi' },
  { q: 'Who composed the iconic score for Interstellar and Inception?', opts: ['John Williams', 'Hans Zimmer', 'Howard Shore', 'Ennio Morricone'], ans: 1, cat: 'Music' },
  { q: 'Which Pixar movie features a house lifted by thousands of balloons?', opts: ['Inside Out', 'Up', 'Soul', 'Brave'], ans: 1, cat: 'Animation' },
  { q: 'What is the name of the fictional African nation in Black Panther?', opts: ['Latveria', 'Genosha', 'Wakanda', 'Sokovia'], ans: 2, cat: 'Action' },
  { q: 'In Spirited Away, what kind of creature is Haku revealed to be?', opts: ['Fox spirit', 'River dragon', 'Cat demon', 'Forest owl'], ans: 1, cat: 'Animation' },
  { q: 'Which director created both Jurassic Park and Schindler’s List in 1993?', opts: ['James Cameron', 'Steven Spielberg', 'Ridley Scott', 'Christopher Nolan'], ans: 1, cat: 'Classics' },
  { q: 'What object spins to test reality in Inception?', opts: ['Pocket watch', 'Metal top', 'Gold coin', 'Glass die'], ans: 1, cat: 'Sci-Fi' },
  { q: 'Which horror classic popularized the question "What’s your favorite scary movie?"', opts: ['Halloween', 'Scream', 'The Ring', 'A Nightmare on Elm Street'], ans: 1, cat: 'Horror' },
  { q: 'In Toy Story, what is the name of the kid who owns Woody and Buzz?', opts: ['Sid', 'Andy', 'Tommy', 'Billy'], ans: 1, cat: 'Animation' },
  { q: 'Which movie features the famous line "Here’s looking at you, kid"?', opts: ['Gone with the Wind', 'Casablanca', 'Citizen Kane', 'Sunset Blvd.'], ans: 1, cat: 'Classics' },
  { q: 'In The Lord of the Rings, where must the One Ring be destroyed?', opts: ['Mirkwood', 'Rivendell', 'Mount Doom', 'Helm’s Deep'], ans: 2, cat: 'Fantasy' },
  { q: 'What is the highest-grossing animated film studio behind Frozen?', opts: ['DreamWorks', 'Walt Disney Animation', 'Illumination', 'Laika'], ans: 1, cat: 'Animation' },
  { q: 'In Back to the Future, what speed must the DeLorean reach to time travel?', opts: ['65 mph', '77 mph', '88 mph', '99 mph'], ans: 2, cat: 'Sci-Fi' },
  { q: 'Which 2019 thriller introduced the Joker on a famous Bronx staircase?', opts: ['Logan', 'Joker', 'Taxi Driver', 'Se7en'], ans: 1, cat: 'Drama' },
  { q: 'Who voices Donkey in the Shrek movie series?', opts: ['Chris Rock', 'Eddie Murphy', 'Kevin Hart', 'Jack Black'], ans: 1, cat: 'Comedy' },
  { q: 'In Spider-Man: Into the Spider-Verse, who is the main young Spider-Man?', opts: ['Ben Reilly', 'Miles Morales', 'Miguel O’Hara', 'Peter Porker'], ans: 1, cat: 'Action' },
  { q: 'Which film introduced the term "bullet time" to modern cinema?', opts: ['Blade', 'The Matrix', 'Equilibrium', 'Minority Report'], ans: 1, cat: 'Sci-Fi' }
];

const rooms = new Map();
const persistedRooms = new Map();
const oembedCache = new Map(); // url -> { data, at }
const feedbackRate = new Map(); // ip -> { count, resetAt }
const joinRate = new Map(); // ip -> { count, resetAt }
let saveTimer = null;

// Password hashing (scrypt with random salt; constant-time compare).
function hashPassword(pwd) {
  const s = String(pwd || '');
  if (!s) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(s, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(attempt, stored) {
  if (!stored) return true;
  if (!attempt) return false;
  const parts = String(stored).split(':');
  if (parts.length !== 2) return false;
  try {
    const expected = Buffer.from(parts[1], 'hex');
    const actual = crypto.scryptSync(String(attempt), parts[0], 32);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function makeEmptyStats() {
  return {
    startedAt: Date.now(),
    messagesSent: 0,
    reactionsSent: 0,
    videosWatched: 0,
    peakPeers: 1,
    reactorCounts: {} // name -> count
  };
}

function serializeRoomForStore(r) {
  return {
    title: r.title || '',
    theme: VALID_THEMES.has(r.theme) ? r.theme : 'obsidian',
    lockControls: !!r.lockControls,
    autoPauseBuffer: !!r.autoPauseBuffer,
    slowModeSec: VALID_SLOW_MODES.has(r.slowModeSec) ? r.slowModeSec : 0,
    isPublic: !!r.isPublic,
    passwordHash: r.passwordHash || '',
    queue: r.queue.slice(0, 30),
    watchlist: r.watchlist.slice(0, 50),
    bookmarks: r.bookmarks.slice(-40),
    ratings: Array.isArray(r.ratings) ? r.ratings.slice(-50) : [],
    diary: Array.isArray(r.diary) ? r.diary.slice(-40) : [],
    rpsScores: r.rpsScores || {},
    triviaScores: r.triviaScores || {},
    polls: r.polls.slice(-10),
    predictions: r.predictions.slice(-10),
    chatHistory: r.chatHistory.slice(-60),
    pinnedMsg: r.pinnedMsg || null,
    bingo: Array.isArray(r.bingo) && r.bingo.length === 9 ? r.bingo.map(Boolean) : Array(9).fill(false),
    bingoPack: VALID_BINGO_PACKS.has(r.bingoPack) ? r.bingoPack : 'action',
    nights: Number(r.nights) > 0 ? Number(r.nights) : 1,
    stats: r.stats || makeEmptyStats(),
    updatedAt: Date.now()
  };
}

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
    for (const [code, r] of rooms.entries()) {
      persistedRooms.set(code, serializeRoomForStore(r));
    }
    const cutoff = Date.now() - PERSIST_TTL_MS;
    const entries = [...persistedRooms.entries()]
      .filter(([, v]) => !v.updatedAt || v.updatedAt >= cutoff)
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .slice(0, 120);
    const tmp = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries)), 'utf8');
    fs.renameSync(tmp, STORE_FILE);
  } catch (err) {
    console.warn('Could not save rooms store:', err.message);
  }
}

function scheduleSave() {
  if (!PERSIST_ENABLED) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushStore, 1200);
}

loadStore();

function safeId(bytes = 6) {
  return crypto.randomBytes(bytes).toString('hex');
}

function clean(value, maxLength) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, maxLength);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function cleanUrl(value) {
  const s = clean(value, 2000).trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

function cleanEmoji(value, fallback = '🍿') {
  const s = clean(value, 16).trim();
  return s || fallback;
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
    avatar: p.avatar || '',
    avatarColor: p.avatarColor || '',
    status: p.status || 'none',
    vibe: p.vibe || 'none',
    isHost: p.id === room.hostId,
    isCoHost: room.coHosts.has(p.id),
    ready: !!p.ready,
    handRaised: !!p.handRaised,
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
    coHosts: [...room.coHosts],
    title: room.title || '',
    theme: VALID_THEMES.has(room.theme) ? room.theme : 'obsidian',
    lockControls: !!room.lockControls,
    autoPauseBuffer: !!room.autoPauseBuffer,
    slowModeSec: VALID_SLOW_MODES.has(room.slowModeSec) ? room.slowModeSec : 0,
    isPublic: !!room.isPublic,
    hasPassword: !!room.passwordHash
  };
}

function roomStatsSummary(room) {
  const st = room.stats || makeEmptyStats();
  let topReactor = '';
  let topCount = 0;
  for (const [n, c] of Object.entries(st.reactorCounts || {})) {
    if (c > topCount) { topCount = c; topReactor = n; }
  }
  return {
    startedAt: st.startedAt,
    messagesSent: st.messagesSent || 0,
    reactionsSent: st.reactionsSent || 0,
    videosWatched: st.videosWatched || 0,
    peakPeers: Math.max(st.peakPeers || 1, room.peers.size),
    bookmarksCount: room.bookmarks.length,
    topReactor: topReactor ? { name: topReactor, count: topCount } : null,
    nights: room.nights || 1
  };
}

function broadcastPeers(room) {
  if (room.stats) room.stats.peakPeers = Math.max(room.stats.peakPeers || 1, room.peers.size);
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
    const stats = saved.stats && typeof saved.stats === 'object'
      ? { ...makeEmptyStats(), ...saved.stats, reactorCounts: saved.stats.reactorCounts && typeof saved.stats.reactorCounts === 'object' ? { ...saved.stats.reactorCounts } : {} }
      : makeEmptyStats();
    room = {
      code,
      title: clean(saved.title || '', 60),
      theme: VALID_THEMES.has(saved.theme) ? saved.theme : 'obsidian',
      hostId: null,
      coHosts: new Set(),
      passwordHash: typeof saved.passwordHash === 'string' ? saved.passwordHash : '',
      lockControls: !!saved.lockControls,
      autoPauseBuffer: !!saved.autoPauseBuffer,
      slowModeSec: VALID_SLOW_MODES.has(saved.slowModeSec) ? saved.slowModeSec : 0,
      isPublic: !!saved.isPublic,
      peers: new Map(),
      state: null,
      video: null,
      videoMeta: null,
      queue: Array.isArray(saved.queue) ? saved.queue.slice(0, 30) : [],
      watchlist: Array.isArray(saved.watchlist) ? saved.watchlist.slice(0, 50) : [],
      bookmarks: Array.isArray(saved.bookmarks) ? saved.bookmarks.slice(-40) : [],
      ratings: Array.isArray(saved.ratings) ? saved.ratings.slice(-50) : [],
      diary: Array.isArray(saved.diary) ? saved.diary.slice(-40) : [],
      rpsScores: saved.rpsScores && typeof saved.rpsScores === 'object' ? { ...saved.rpsScores } : {},
      triviaScores: saved.triviaScores && typeof saved.triviaScores === 'object' ? { ...saved.triviaScores } : {},
      heatmap: [], // recent { t: sec, e: emoji, at: ms } (capped at 120)
      polls: Array.isArray(saved.polls) ? saved.polls.slice(-10) : [],
      predictions: Array.isArray(saved.predictions) ? saved.predictions.slice(-10) : [],
      chatHistory: Array.isArray(saved.chatHistory) ? saved.chatHistory.slice(-60) : [],
      pinnedMsg: saved.pinnedMsg && typeof saved.pinnedMsg === 'object' ? saved.pinnedMsg : null,
      bingo: Array.isArray(saved.bingo) && saved.bingo.length === 9 ? saved.bingo.map(Boolean) : Array(9).fill(false),
      bingoPack: VALID_BINGO_PACKS.has(saved.bingoPack) ? saved.bingoPack : 'action',
      nights: Number(saved.nights) > 0 ? Number(saved.nights) : 1,
      intermissionUntil: 0,
      subtitle: null,
      stream: null,
      rps: null,
      rpsTimer: null,
      trivia: null,
      triviaTimer: null,
      lastTriviaIdx: -1,
      wheel: null,
      stats,
      seq: 0
    };
    rooms.set(code, room);
  }
  return room;
}

function slugifyRoomName(name) {
  const s = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || 'movie-night';
}

function makeUniqueRoomId(roomName) {
  const base = slugifyRoomName(roomName);
  if (!rooms.has(base) && !persistedRooms.has(base)) return base;
  for (let i = 0; i < 12; i++) {
    const candidate = `${base}-${safeId(2)}`;
    if (!rooms.has(candidate) && !persistedRooms.has(candidate)) return candidate;
  }
  return `${base}-${safeId(4)}`;
}

// Match a room by human-friendly name + password (so users never need room codes).
function findRoomsByName(rawName) {
  const target = clean(rawName, 60).trim().toLowerCase();
  const targetSlug = slugifyRoomName(target);
  if (!target) return [];
  const activeMatches = [];
  const savedMatches = [];
  for (const [id, r] of rooms.entries()) {
    const title = (r.title || '').trim().toLowerCase();
    if (title === target || id.toLowerCase() === target || id === targetSlug) {
      activeMatches.push({ id, title: r.title || id, passwordHash: r.passwordHash, active: true, peers: r.peers.size });
    }
  }
  for (const [id, s] of persistedRooms.entries()) {
    if (rooms.has(id)) continue;
    const title = (s.title || '').trim().toLowerCase();
    if (title === target || id.toLowerCase() === target || id === targetSlug) {
      savedMatches.push({ id, title: s.title || id, passwordHash: s.passwordHash || '', active: false, peers: 0 });
    }
  }
  // Prefer active rooms with more peers first, then saved rooms.
  activeMatches.sort((a, b) => b.peers - a.peers);
  return [...activeMatches, ...savedMatches];
}

function serializeRps(room, reveal = false) {
  const rps = room.rps;
  if (!rps) return null;
  const pickedIds = [...rps.picks.keys()];
  const pickedNames = [...rps.picks.values()].map(p => p.name);
  const base = {
    id: rps.id,
    status: rps.status,
    startedBy: rps.startedBy,
    startedAt: rps.startedAt,
    endsAt: rps.endsAt,
    pickedIds,
    pickedNames,
    rpsScores: room.rpsScores || {},
    participantCount: Math.max(room.peers.size, pickedIds.length)
  };
  if (reveal || rps.status === 'result') {
    base.picks = [...rps.picks.values()];
    base.winners = rps.winners || [];
    base.winningChoice = rps.winningChoice || null;
    base.outcome = rps.outcome || 'none';
    base.headline = rps.headline || '';
  }
  return base;
}

function rpsBeats(a, b) {
  return (a === 'stone' && b === 'scissors')
    || (a === 'scissors' && b === 'paper')
    || (a === 'paper' && b === 'stone');
}

function resolveRps(room, roundId) {
  const rps = room.rps;
  if (!rps || rps.id !== roundId || rps.status !== 'picking') return;
  clearTimeout(room.rpsTimer);
  room.rpsTimer = null;
  rps.status = 'result';

  const entries = [...rps.picks.values()];
  if (entries.length === 0) {
    rps.outcome = 'none';
    rps.winners = [];
    rps.winningChoice = null;
    rps.headline = 'No one picked in time — play again!';
  } else if (entries.length === 1) {
    const only = entries[0];
    rps.outcome = 'win';
    rps.winners = [only];
    rps.winningChoice = only.choice;
    rps.headline = `${only.name} wins — they get to decide!`;
  } else {
    const distinct = [...new Set(entries.map(e => e.choice))];
    if (distinct.length !== 2) {
      rps.outcome = 'draw';
      rps.winners = [];
      rps.winningChoice = null;
      rps.headline = "It's a draw! Rematch?";
    } else {
      const [c1, c2] = distinct;
      const winChoice = rpsBeats(c1, c2) ? c1 : c2;
      const winners = entries.filter(e => e.choice === winChoice);
      rps.outcome = 'win';
      rps.winners = winners;
      rps.winningChoice = winChoice;
      const names = winners.map(w => w.name);
      rps.headline = names.length === 1
        ? `${names[0]} wins — they get to decide!`
        : `${names.join(' & ')} win — they get to decide!`;
    }
  }

  if (rps.outcome === 'win' && rps.winners.length) {
    room.rpsScores = room.rpsScores || {};
    for (const w of rps.winners) {
      room.rpsScores[w.name] = (room.rpsScores[w.name] || 0) + 1;
    }
    scheduleSave();
  }

  const payload = serializeRps(room, true);
  broadcast(room, { t: 'rps-result', rps: payload });
  broadcast(room, { t: 'chat', name: '•', system: true, text: `Stone · Paper · Scissors: ${rps.headline}` });
}

function serializeTrivia(room, reveal = false) {
  const tr = room.trivia;
  if (!tr) return null;
  const answeredIds = [...tr.answers.keys()];
  const answeredNames = [...tr.answers.values()].map(a => a.name);
  const base = {
    id: tr.id,
    status: tr.status,
    cat: tr.cat,
    q: tr.q,
    opts: tr.opts,
    startedBy: tr.startedBy,
    startedAt: tr.startedAt,
    endsAt: tr.endsAt,
    answeredIds,
    answeredNames,
    scores: room.triviaScores || {}
  };
  if (reveal || tr.status === 'result') {
    base.ans = tr.ans;
    base.answers = [...tr.answers.values()];
    base.winners = tr.winners || [];
    base.headline = tr.headline || '';
  }
  return base;
}

function resolveTrivia(room, roundId) {
  const tr = room.trivia;
  if (!tr || tr.id !== roundId || tr.status !== 'answering') return;
  clearTimeout(room.triviaTimer);
  room.triviaTimer = null;
  tr.status = 'result';
  room.triviaScores = room.triviaScores || {};
  const winners = [];
  for (const a of tr.answers.values()) {
    const rec = room.triviaScores[a.name] || { points: 0, streak: 0 };
    if (a.idx === tr.ans) {
      rec.streak = (rec.streak || 0) + 1;
      rec.points = (rec.points || 0) + 100 + Math.min(50, (rec.streak - 1) * 10);
      winners.push(a.name);
    } else {
      rec.streak = 0;
    }
    room.triviaScores[a.name] = rec;
  }
  tr.winners = winners;
  tr.headline = winners.length
    ? `${winners.join(', ')} nailed it!`
    : `Answer: ${tr.opts[tr.ans]}`;
  scheduleSave();
  broadcast(room, { t: 'trivia-result', trivia: serializeTrivia(room, true) });
  broadcast(room, { t: 'chat', name: '•', system: true, text: `Trivia: ${tr.headline} (${tr.opts[tr.ans]})` });
}

function isPrivileged(room, peerId) {
  return room.hostId === peerId || room.coHosts.has(peerId);
}

function canControl(room, peerId) {
  return !room.lockControls || isPrivileged(room, peerId);
}

function assignNextHost(room) {
  if (room.hostId && room.peers.has(room.hostId)) return;
  const first = room.peers.keys().next();
  room.hostId = first.done ? null : first.value;
  if (room.hostId) room.coHosts.delete(room.hostId);
}

function pushChat(room, msg) {
  if (!msg.system) {
    room.chatHistory.push(msg);
    if (room.chatHistory.length > 60) room.chatHistory.shift();
    if (room.stats) room.stats.messagesSent = (room.stats.messagesSent || 0) + 1;
    scheduleSave();
  }
}

function removePeerFromRoom(room, peerId, silent = false) {
  const existing = room.peers.get(peerId);
  if (!existing) return;
  room.peers.delete(peerId);
  room.coHosts.delete(peerId);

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
    clearTimeout(room.rpsTimer);
    clearTimeout(room.triviaTimer);
    room.rpsTimer = null;
    room.triviaTimer = null;
    persistedRooms.set(room.code, serializeRoomForStore(room));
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
    ? {
        title: clean(meta.title, 120),
        source: clean(meta.source, 24),
        thumb: cleanUrl(meta.thumb || ''),
        author: clean(meta.author || '', 80)
      }
    : null;
  room.state = null;
  room.heatmap = [];
  if (room.stats) room.stats.videosWatched = (room.stats.videosWatched || 0) + 1;
  scheduleSave();

  broadcastPeers(room);
  broadcast(room, { t: 'video', url, from: fromId, by: byName, meta: room.videoMeta || undefined });
  broadcast(room, { t: 'stats', stats: roomStatsSummary(room) });
}

// SSRF-safe oEmbed metadata lookup strictly allowlisted to YouTube / Vimeo.
function fetchJsonHttps(urlStr, timeoutMs = 3500) {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, { timeout: timeoutMs, headers: { 'User-Agent': 'WatchParty/2.0' } }, res => {
      if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      let raw = '';
      res.on('data', chunk => {
        raw += chunk;
        if (raw.length > 65536) { req.destroy(); reject(new Error('Response too large')); }
      });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (err) { reject(err); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.on('error', reject);
  });
}

async function resolveOembed(rawUrl) {
  const safe = cleanUrl(rawUrl);
  if (!safe) return null;
  let parsed;
  try { parsed = new URL(safe); } catch { return null; }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const cached = oembedCache.get(safe);
  if (cached && Date.now() - cached.at < 3600000) return cached.data;

  let endpoint = null;
  let fallback = null;
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    const ytMatch = safe.match(/(?:youtu\.be\/|[?&]v=|shorts\/|live\/|embed\/)([\w-]{11})/);
    const vid = ytMatch ? ytMatch[1] : null;
    if (!vid) return null;
    const canonical = `https://www.youtube.com/watch?v=${vid}`;
    endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;
    fallback = { title: `YouTube (${vid})`, author: 'YouTube', thumb: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, provider: 'YouTube' };
  } else if (host === 'vimeo.com') {
    endpoint = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(safe)}`;
    fallback = { title: 'Vimeo video', author: 'Vimeo', thumb: '', provider: 'Vimeo' };
  } else {
    return null;
  }

  let data = fallback;
  try {
    const res = await fetchJsonHttps(endpoint);
    if (res && typeof res === 'object') {
      data = {
        title: clean(res.title || fallback.title, 120),
        author: clean(res.author_name || fallback.author, 80),
        thumb: cleanUrl(res.thumbnail_url || fallback.thumb || ''),
        provider: clean(res.provider_name || fallback.provider, 40)
      };
    }
  } catch {
    // Graceful fallback if offline or oEmbed temporarily unreachable.
  }
  if (oembedCache.size > 200) {
    const oldest = oembedCache.keys().next().value;
    oembedCache.delete(oldest);
  }
  oembedCache.set(safe, { data, at: Date.now() });
  return data;
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) { req.destroy(); reject(new Error('Payload too large')); }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function getRoomPreview(code) {
  const safeCode = clean(code, 48).trim();
  if (!safeCode) return null;
  const active = rooms.get(safeCode);
  if (active) {
    const videoTitle = active.stream?.title || active.videoMeta?.title || (active.video ? 'Shared video' : '');
    return {
      exists: true,
      active: active.peers.size > 0,
      room: safeCode,
      title: active.title || '',
      theme: active.theme || 'obsidian',
      peers: active.peers.size,
      videoTitle,
      hasPassword: !!active.passwordHash,
      lockControls: !!active.lockControls,
      nights: active.nights || 1
    };
  }
  const saved = persistedRooms.get(safeCode);
  if (saved) {
    return {
      exists: true,
      active: false,
      room: safeCode,
      title: saved.title || '',
      theme: saved.theme || 'obsidian',
      peers: 0,
      videoTitle: '',
      hasPassword: !!saved.passwordHash,
      lockControls: !!saved.lockControls,
      nights: saved.nights || 1
    };
  }
  return { exists: false, active: false, room: safeCode, peers: 0, hasPassword: false };
}

const server = http.createServer(async (req, res) => {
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

  if (pathname.startsWith('/api/room/') && req.method === 'GET') {
    let code = '';
    try { code = decodeURIComponent(pathname.slice('/api/room/'.length)); } catch { code = ''; }
    const preview = getRoomPreview(code);
    if (!preview) {
      res.writeHead(400, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Invalid room name' }));
    }
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(preview));
  }

  if (pathname === '/api/oembed' && req.method === 'GET') {
    const targetUrl = reqUrl.searchParams.get('url') || '';
    const data = await resolveOembed(targetUrl);
    if (!data) {
      res.writeHead(404, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Unsupported URL' }));
    }
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    return res.end(JSON.stringify(data));
  }

  if (pathname === '/api/feedback' && req.method === 'POST') {
    const ip = req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const bucket = feedbackRate.get(ip) || { count: 0, resetAt: now + 60000 };
    if (now > bucket.resetAt) { bucket.count = 0; bucket.resetAt = now + 60000; }
    if (++bucket.count > 10) {
      res.writeHead(429, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Too many submissions. Please wait a minute.' }));
    }
    feedbackRate.set(ip, bucket);
    try {
      const body = await readJsonBody(req, 4096);
      const rating = Math.min(5, Math.max(1, Math.round(Number(body.rating) || 0)));
      const message = clean(body.message || '', 800).trim();
      const category = ['feature', 'bug', 'ux', 'safety', 'other'].includes(body.category) ? body.category : 'other';
      const room = clean(body.room || '', 48).trim();
      const name = clean(body.name || 'Anonymous', 32).trim();
      if (!message && !rating) {
        res.writeHead(400, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'Please include a rating or comment.' }));
      }
      if (PERSIST_ENABLED) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const line = JSON.stringify({ at: new Date().toISOString(), rating, category, room, name, message }) + '\n';
        fs.appendFileSync(FEEDBACK_FILE, line, 'utf8');
      }
      res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: err.message }));
    }
  }

  if (pathname === '/api/rooms' && req.method === 'GET') {
    const publicRooms = [];
    for (const r of rooms.values()) {
      if (!r.isPublic || r.passwordHash || r.peers.size === 0) continue;
      const videoTitle = r.stream?.title || r.videoMeta?.title || (r.video ? 'Shared video' : '');
      publicRooms.push({
        room: r.code,
        title: r.title || `Room ${r.code}`,
        theme: r.theme || 'obsidian',
        peers: r.peers.size,
        videoTitle,
        nights: r.nights || 1
      });
    }
    publicRooms.sort((a, b) => b.peers - a.peers);
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ rooms: publicRooms.slice(0, 20) }));
  }

  if (pathname === '/api/feedback' && req.method === 'GET') {
    const ip = req.socket?.remoteAddress || '';
    const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const token = process.env.FEEDBACK_TOKEN || '';
    const authHeader = req.headers.authorization || '';
    const queryTok = reqUrl.searchParams.get('token') || '';
    const tokOk = token && (authHeader === `Bearer ${token}` || queryTok === token);
    if (!tokOk && !(isLocal && !token)) {
      res.writeHead(403, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ error: 'Feedback summary requires localhost or FEEDBACK_TOKEN.' }));
    }
    let entries = [];
    try {
      if (fs.existsSync(FEEDBACK_FILE)) {
        const lines = fs.readFileSync(FEEDBACK_FILE, 'utf8').split('\n').filter(Boolean);
        entries = lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      }
    } catch {}
    if (reqUrl.searchParams.get('format') === 'csv') {
      const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = ['at,rating,category,room,name,message', ...entries.map(e => [e.at, e.rating, e.category, e.room, e.name, e.message].map(esc).join(','))].join('\n');
      res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="watchparty-feedback.csv"' });
      return res.end(csv);
    }
    const byCategory = {};
    let sum = 0, rated = 0;
    for (const e of entries) {
      byCategory[e.category || 'other'] = (byCategory[e.category || 'other'] || 0) + 1;
      if (Number(e.rating) > 0) { sum += Number(e.rating); rated++; }
    }
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({
      count: entries.length,
      avgRating: rated ? Math.round((sum / rated) * 100) / 100 : 0,
      byCategory,
      entries: entries.slice(-50).reverse()
    }));
  }

  if (pathname === '/health') {
    let totalPeers = 0;
    for (const r of rooms.values()) totalPeers += r.peers.size;
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ status: 'ok', version: APP_VERSION, service: 'watch-party-server', rooms: rooms.size, peers: totalPeers, time: Date.now() }));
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
        const preview = getRoomPreview(roomParam);
        const safeRoom = escapeHtml(preview?.title || roomParam);
        const titleStr = `Watch Party — ${safeRoom}`;
        const descStr = preview?.active
          ? `${preview.peers} friend${preview.peers === 1 ? '' : 's'} watching${preview.videoTitle ? ` ${escapeHtml(preview.videoTitle)}` : ''} right now. Join in tight sync!`
          : 'Watch movies, YouTube, and streams together in tight sync with voice chat.';
        html = html
          .replace(/content="Watch Party"/g, () => `content="${titleStr}"`)
          .replace(/<title>Watch Party[^<]*<\/title>/, () => `<title>${titleStr}</title>`)
          .replace(/property="og:description" content="[^"]*"/, () => `property="og:description" content="${descStr}"`);
        res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': entry.type, 'Cache-Control': 'no-cache' });
        return res.end(html);
      } catch {}
    }
  }

  const extra = entry.sw ? { 'Service-Worker-Allowed': '/' } : {};
  res.writeHead(200, { ...SEC_HEADERS, ...extra, 'Content-Type': entry.type, 'Cache-Control': entry.cache || 'no-cache' });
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

wss.on('connection', (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const clientIp = req?.socket?.remoteAddress || 'unknown';

  const peerId = safeId(6);
  let room = null;
  let peer = null;
  let closed = false;

  const counts = { general: 0, chat: 0, signal: 0, ctl: 0, sfx: 0, typing: 0, react: 0 };
  const resetTimer = setInterval(() => {
    counts.general = 0; counts.chat = 0; counts.signal = 0;
    counts.ctl = 0; counts.sfx = 0; counts.typing = 0; counts.react = 0;
  }, 1000);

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
      const now = Date.now();
      const jBucket = joinRate.get(clientIp) || { count: 0, resetAt: now + 60000 };
      if (now > jBucket.resetAt) { jBucket.count = 0; jBucket.resetAt = now + 60000; }
      if (++jBucket.count > 25) {
        return send(ws, { t: 'join-error', message: 'Too many join attempts. Please wait a minute.' });
      }
      joinRate.set(clientIp, jBucket);

      const action = message.action === 'create' ? 'create' : (message.action === 'join' ? 'join' : 'auto');
      const requestedName = clean(message.roomName || message.initialTitle || '', 60).trim();
      let code = clean(message.room, 48).trim();
      const name = clean(message.name, 28).trim() || 'Guest';
      const rawKind = clean(message.kind, 16).trim();
      const kind = ['web', 'extension', 'android'].includes(rawKind) ? rawKind : 'web';
      const clientId = clean(message.clientId, 48).trim();
      const attemptPwd = clean(message.password, 64);
      const avatar = clean(message.avatar, 12).trim();
      const avatarColor = /^#[0-9a-fA-F]{6}$|^hsl\(\d{1,3}\s+\d{1,3}%\s+\d{1,3}%\)$/.test(clean(message.avatarColor, 32))
        ? clean(message.avatarColor, 32) : '';

      let matchedByName = false;
      if (!code && requestedName) {
        if (action === 'create') {
          code = makeUniqueRoomId(requestedName);
        } else {
          const matches = findRoomsByName(requestedName);
          if (matches.length === 0) {
            if (action === 'join') {
              return send(ws, { t: 'join-error', message: `No room named "${requestedName}" found. Check spelling or ask for an invite link.` });
            }
            code = slugifyRoomName(requestedName);
          } else {
            // If multiple rooms share the same name, pick one matching the supplied password.
            const pwdMatch = matches.find(m => !m.passwordHash || verifyPassword(attemptPwd, m.passwordHash));
            code = pwdMatch ? pwdMatch.id : matches[0].id;
            matchedByName = true;
          }
        }
      } else if (!code && action === 'create') {
        code = makeUniqueRoomId('Movie Night');
      }
      if (!code) {
        return send(ws, { t: 'join-error', message: 'Enter a room name to continue.' });
      }

      const targetRoom = getOrCreateRoom(code);

      let replacedExisting = false;
      let wasHost = false;
      let prevState = null;
      if (clientId) {
        for (const [oldId, oldPeer] of [...targetRoom.peers.entries()]) {
          if (oldPeer.clientId === clientId && oldId !== peerId) {
            replacedExisting = true;
            if (targetRoom.hostId === oldId) wasHost = true;
            prevState = {
              ready: oldPeer.ready,
              inVoice: oldPeer.inVoice,
              muted: oldPeer.muted,
              headphones: oldPeer.headphones,
              fileDuration: oldPeer.fileDuration,
              status: oldPeer.status
            };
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

      if (!replacedExisting && targetRoom.passwordHash && !verifyPassword(attemptPwd, targetRoom.passwordHash)) {
        send(ws, { t: 'join-error', message: matchedByName ? 'Wrong password for this room. Check with the host.' : 'Wrong room password. Ask the host for the password.' });
        return;
      }

      room = targetRoom;
      peer = {
        id: peerId,
        clientId,
        ws,
        name,
        kind,
        avatar,
        avatarColor,
        status: prevState?.status || 'none',
        vibe: 'none',
        lastChatAt: 0,
        replaced: false,
        ready: prevState?.ready || false,
        inVoice: false, // fresh socket must re-negotiate WebRTC voice
        muted: false,
        headphones: prevState?.headphones || false,
        fileDuration: prevState?.fileDuration || 0
      };
      room.peers.set(peerId, peer);
      if (!room.hostId || wasHost) room.hostId = peerId;
      // Optional password, title, and visibility set by room creator when joining a brand new room.
      if (!replacedExisting && room.peers.size === 1) {
        if (!room.passwordHash && typeof message.initialPassword === 'string' && message.initialPassword.trim()) {
          room.passwordHash = hashPassword(clean(message.initialPassword, 64));
          scheduleSave();
        }
        if (!room.title && requestedName) {
          room.title = requestedName;
          scheduleSave();
        }
        if (typeof message.isPublic === 'boolean' && !room.passwordHash && message.isPublic) {
          room.isPublic = true;
          scheduleSave();
        }
      }

      send(ws, {
        t: 'welcome',
        id: peerId,
        room: code,
        peers: roomPeersSummary(room),
        settings: roomSettingsSummary(room),
        queue: room.queue,
        watchlist: room.watchlist,
        bookmarks: room.bookmarks,
        ratings: room.ratings.slice(-50),
        diary: room.diary.slice(-40),
        rpsScores: room.rpsScores || {},
        trivia: room.trivia ? serializeTrivia(room, room.trivia.status === 'result') : null,
        triviaScores: room.triviaScores || {},
        wheel: room.wheel || null,
        heatmap: room.heatmap.slice(-120),
        polls: room.polls,
        predictions: room.predictions,
        bingo: room.bingo,
        bingoPack: room.bingoPack,
        nights: room.nights || 1,
        pinnedMsg: room.pinnedMsg,
        stats: roomStatsSummary(room),
        intermissionUntil: room.intermissionUntil > Date.now() ? room.intermissionUntil : 0,
        chatHistory: room.chatHistory.slice(-40),
        subtitle: room.subtitle ? { name: room.subtitle.name, by: room.subtitle.by, vtt: room.subtitle.vtt } : null,
        stream: room.stream,
        rps: room.rps ? serializeRps(room, room.rps.status === 'result') : null,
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

    if (type === 'profile') {
      if (typeof message.name === 'string' && message.name.trim()) {
        peer.name = clean(message.name, 28).trim();
        if (room.stream && room.stream.hostId === peerId) room.stream.hostName = peer.name;
      }
      if (typeof message.avatar === 'string') peer.avatar = clean(message.avatar, 12).trim();
      if (typeof message.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$|^hsl\(\d{1,3}\s+\d{1,3}%\s+\d{1,3}%\)$/.test(message.avatarColor)) {
        peer.avatarColor = clean(message.avatarColor, 32);
      }
      if (typeof message.status === 'string' && VALID_STATUSES.has(message.status)) {
        peer.status = message.status;
      }
      if (typeof message.vibe === 'string' && VALID_VIBES.has(message.vibe)) {
        peer.vibe = message.vibe;
      }
      broadcastPeers(room);
      return;
    }

    if (type === 'room-settings') {
      if (room.hostId !== peerId) return;
      if (typeof message.lockControls === 'boolean') room.lockControls = message.lockControls;
      if (typeof message.autoPauseBuffer === 'boolean') room.autoPauseBuffer = message.autoPauseBuffer;
      if (typeof message.isPublic === 'boolean') room.isPublic = message.isPublic;
      if (message.slowModeSec !== undefined && VALID_SLOW_MODES.has(Number(message.slowModeSec))) {
        room.slowModeSec = Number(message.slowModeSec);
      }
      if (typeof message.password === 'string') {
        const trimmed = clean(message.password, 64);
        room.passwordHash = trimmed ? hashPassword(trimmed) : '';
      }
      if (typeof message.title === 'string') room.title = clean(message.title, 60).trim();
      if (typeof message.theme === 'string' && VALID_THEMES.has(message.theme)) room.theme = message.theme;
      scheduleSave();
      broadcastPeers(room);
      broadcast(room, { t: 'chat', name: '•', system: true, text: `Room settings updated by ${peer.name}.` });
      return;
    }

    if (type === 'hand-raise') {
      peer.handRaised = !!message.raised;
      broadcastPeers(room);
      if (peer.handRaised) {
        broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} raised their hand` });
      }
      return;
    }

    if (type === 'room-meta') {
      if (!canControl(room, peerId)) return;
      if (typeof message.title === 'string') room.title = clean(message.title, 60).trim();
      if (typeof message.theme === 'string' && VALID_THEMES.has(message.theme)) room.theme = message.theme;
      scheduleSave();
      broadcastPeers(room);
      return;
    }

    if (type === 'transfer-host') {
      if (room.hostId !== peerId) return;
      const targetId = clean(message.targetId, 32);
      const target = room.peers.get(targetId);
      if (!target || targetId === peerId) return;
      room.hostId = targetId;
      room.coHosts.delete(targetId);
      broadcastPeers(room);
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} made ${target.name} the host.` });
      return;
    }

    if (type === 'cohost-toggle') {
      if (room.hostId !== peerId) return;
      const targetId = clean(message.targetId, 32);
      const target = room.peers.get(targetId);
      if (!target || targetId === peerId) return;
      const added = !room.coHosts.has(targetId);
      if (added) room.coHosts.add(targetId); else room.coHosts.delete(targetId);
      broadcastPeers(room);
      broadcast(room, { t: 'chat', name: '•', system: true, text: added ? `${target.name} is now a Co-Host.` : `${target.name} is no longer a Co-Host.` });
      return;
    }

    if (type === 'kick') {
      if (!isPrivileged(room, peerId)) return;
      const targetId = clean(message.targetId, 32);
      if (!targetId || targetId === peerId || targetId === room.hostId) return;
      const target = room.peers.get(targetId);
      if (!target) return;
      send(target.ws, { t: 'kicked', byName: peer.name });
      target.replaced = true;
      removePeerFromRoom(room, targetId, false);
      try { target.ws.close(); } catch {}
      return;
    }

    if (type === 'chat-clear') {
      if (!isPrivileged(room, peerId)) return;
      room.chatHistory = [];
      room.pinnedMsg = null;
      scheduleSave();
      broadcast(room, { t: 'chat-clear', byName: peer.name });
      return;
    }

    if (type === 'typing') {
      if (++counts.typing > 6) return;
      broadcast(room, { t: 'typing', from: peerId, name: peer.name, active: !!message.active }, ws);
      return;
    }

    if (type === 'chat') {
      if (++counts.chat > 15) return;
      const text = clean(message.text, 400).trim();
      if (!text) return;
      if (room.slowModeSec > 0 && !isPrivileged(room, peerId)) {
        const waitMs = peer.lastChatAt + room.slowModeSec * 1000 - Date.now();
        if (waitMs > 0) {
          return send(ws, { t: 'chat-error', message: `Slow mode is on — wait ${Math.ceil(waitMs / 1000)}s.` });
        }
      }
      peer.lastChatAt = Date.now();
      const payload = {
        t: 'chat',
        id: safeId(5),
        from: peerId,
        clientId: peer.clientId || '',
        name: peer.name,
        avatar: peer.avatar || '',
        avatarColor: peer.avatarColor || '',
        text,
        reactions: {},
        at: Date.now()
      };
      if (Number.isFinite(message.timestamp) && message.timestamp >= 0) payload.timestamp = Math.round(message.timestamp);
      if (message.replyTo && typeof message.replyTo === 'object') {
        const rid = clean(message.replyTo.id, 20);
        const rname = clean(message.replyTo.name, 28);
        const rtext = clean(message.replyTo.text, 100);
        if (rid && rtext) payload.replyTo = { id: rid, name: rname, text: rtext };
      }
      pushChat(room, payload);
      return broadcast(room, payload);
    }

    if (type === 'msg-edit') {
      const msgId = clean(message.id, 20);
      const nextText = clean(message.text, 400).trim();
      if (!msgId || !nextText) return;
      const target = room.chatHistory.find(m => m.id === msgId);
      if (!target) return;
      if (target.from !== peerId && !(peer.clientId && target.clientId === peer.clientId)) return;
      target.text = nextText;
      target.edited = true;
      scheduleSave();
      broadcast(room, { t: 'msg-edit', id: msgId, text: nextText, edited: true });
      return;
    }

    if (type === 'msg-delete') {
      const msgId = clean(message.id, 20);
      if (!msgId) return;
      const idx = room.chatHistory.findIndex(m => m.id === msgId);
      if (idx < 0) return;
      const target = room.chatHistory[idx];
      const mine = target.from === peerId || (peer.clientId && target.clientId === peer.clientId);
      if (!mine && !isPrivileged(room, peerId)) return;
      room.chatHistory.splice(idx, 1);
      if (room.pinnedMsg?.id === msgId) { room.pinnedMsg = null; broadcast(room, { t: 'msg-pin', pin: null }); }
      scheduleSave();
      broadcast(room, { t: 'msg-delete', id: msgId });
      return;
    }

    if (type === 'msg-react') {
      if (++counts.react > 15) return;
      const msgId = clean(message.id, 20);
      const emoji = cleanEmoji(message.emoji, '');
      if (!msgId || !emoji) return;
      const target = room.chatHistory.find(m => m.id === msgId);
      if (!target) return;
      if (!target.reactions || typeof target.reactions !== 'object') target.reactions = {};
      const list = Array.isArray(target.reactions[emoji]) ? target.reactions[emoji] : [];
      const key = peer.clientId || peerId;
      const idx = list.indexOf(key);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(key);
      if (list.length) target.reactions[emoji] = list;
      else delete target.reactions[emoji];
      scheduleSave();
      broadcast(room, { t: 'msg-react', id: msgId, reactions: target.reactions });
      return;
    }

    if (type === 'msg-pin') {
      const msgId = clean(message.id, 20);
      if (!msgId) {
        if (room.hostId !== peerId) return;
        room.pinnedMsg = null;
        scheduleSave();
        broadcast(room, { t: 'msg-pin', pin: null });
        return;
      }
      const target = room.chatHistory.find(m => m.id === msgId);
      if (!target) return;
      room.pinnedMsg = { id: target.id, name: target.name, text: target.text, by: peer.name };
      scheduleSave();
      broadcast(room, { t: 'msg-pin', pin: room.pinnedMsg });
      return;
    }

    // Timestamped emoji reaction bursts for floating overlay + timeline heatmap
    if (type === 'reaction-burst') {
      if (++counts.react > 15) return;
      const emoji = cleanEmoji(message.emoji, '🔥');
      const vidTime = Number.isFinite(message.time) && message.time >= 0 ? Math.round(message.time * 10) / 10 : null;
      if (room.stats) {
        room.stats.reactionsSent = (room.stats.reactionsSent || 0) + 1;
        room.stats.reactorCounts = room.stats.reactorCounts || {};
        room.stats.reactorCounts[peer.name] = (room.stats.reactorCounts[peer.name] || 0) + 1;
      }
      if (vidTime !== null) {
        room.heatmap.push({ t: vidTime, e: emoji, at: Date.now() });
        if (room.heatmap.length > 120) room.heatmap.shift();
      }
      broadcast(room, { t: 'reaction-burst', from: peerId, name: peer.name, emoji, time: vidTime });
      return;
    }

    // Synced Scene Bookmarks / Moments
    if (type === 'bookmark-add') {
      const time = Number(message.time);
      if (!Number.isFinite(time) || time < 0) return;
      const note = clean(message.note, 80).trim() || 'Favorite moment';
      const emoji = cleanEmoji(message.emoji, '🔖');
      const bm = { id: safeId(4), time: Math.round(time), note, emoji, by: peer.name, at: Date.now() };
      room.bookmarks.push(bm);
      room.bookmarks.sort((a, b) => a.time - b.time);
      if (room.bookmarks.length > 40) room.bookmarks.shift();
      scheduleSave();
      broadcast(room, { t: 'bookmarks', bookmarks: room.bookmarks });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} bookmarked "${note}"` });
      return;
    }

    if (type === 'bookmark-remove') {
      const id = clean(message.id, 16);
      room.bookmarks = room.bookmarks.filter(b => b.id !== id);
      scheduleSave();
      broadcast(room, { t: 'bookmarks', bookmarks: room.bookmarks });
      return;
    }

    // Quick "What to Watch?" Polls
    if (type === 'poll-create') {
      const question = clean(message.question, 140).trim();
      const rawOpts = Array.isArray(message.options) ? message.options : [];
      const options = rawOpts.map(o => clean(o, 60).trim()).filter(Boolean).slice(0, 4);
      if (!question || options.length < 2) return;
      const poll = {
        id: safeId(4),
        question,
        by: peer.name,
        byId: peerId,
        closed: false,
        options: options.map(label => ({ label, votes: [] })),
        createdAt: Date.now()
      };
      room.polls.push(poll);
      if (room.polls.length > 10) room.polls.shift();
      scheduleSave();
      broadcast(room, { t: 'poll', poll });
      return;
    }

    if (type === 'poll-vote') {
      const poll = room.polls.find(p => p.id === clean(message.pollId, 16));
      const idx = Number(message.optionIdx);
      if (!poll || poll.closed || !Number.isInteger(idx) || idx < 0 || idx >= poll.options.length) return;
      for (const opt of poll.options) opt.votes = opt.votes.filter(v => v !== peerId);
      poll.options[idx].votes.push(peerId);
      scheduleSave();
      broadcast(room, { t: 'poll', poll });
      return;
    }

    if (type === 'poll-close') {
      const poll = room.polls.find(p => p.id === clean(message.pollId, 16));
      if (!poll) return;
      if (!isPrivileged(room, peerId) && poll.byId !== peerId) return;
      poll.closed = true;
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
      room.watchlist.push({
        id: safeId(4),
        title: title || url,
        url,
        thumb: cleanUrl(message.thumb || ''),
        by: peer.name,
        watched: false
      });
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
      const title = clean(message.title, 120).trim() || url;
      const thumb = cleanUrl(message.thumb || '');
      const author = clean(message.author || '', 80);
      room.queue.push({ id: safeId(4), url, title, thumb, author, by: peer.name });
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} queued "${title}"` });
      return;
    }

    if (type === 'queue-move') {
      if (!canControl(room, peerId)) return;
      const id = clean(message.id, 16);
      const dir = Number(message.dir);
      const idx = room.queue.findIndex(q => q.id === id);
      if (idx < 0 || (dir !== -1 && dir !== 1)) return;
      const target = idx + dir;
      if (target < 0 || target >= room.queue.length) return;
      [room.queue[idx], room.queue[target]] = [room.queue[target], room.queue[idx]];
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
      return;
    }

    if (type === 'queue-play') {
      if (!canControl(room, peerId)) return;
      const id = clean(message.id, 16);
      const idx = room.queue.findIndex(q => q.id === id);
      if (idx < 0) return;
      const [item] = room.queue.splice(idx, 1);
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
      loadRoomVideo(room, item.url, peer.name, peerId, { title: item.title, source: 'queue', thumb: item.thumb, author: item.author });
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
      loadRoomVideo(room, next.url, peer.name, peerId, { title: next.title, source: 'queue', thumb: next.thumb, author: next.author });
      return;
    }

    if (type === 'queue-clear') {
      if (!canControl(room, peerId)) return;
      room.queue = [];
      scheduleSave();
      broadcast(room, { t: 'queue', queue: room.queue });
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

    if (type === 'stats-get') {
      return send(ws, { t: 'stats', stats: roomStatsSummary(room) });
    }

    // Fun feature: Intermission / Snack Break countdown
    if (type === 'intermission') {
      const minutes = Math.min(30, Math.max(0, Number(message.minutes) || 0));
      room.intermissionUntil = minutes > 0 ? Date.now() + minutes * 60000 : 0;
      broadcast(room, { t: 'intermission', until: room.intermissionUntil, minutes, byName: peer.name });
      return;
    }

    // Fun feature: Soundboard synthesized cue relay (rate-limited)
    if (type === 'sfx') {
      if (++counts.sfx > 3) return;
      const name = clean(message.name, 20);
      if (!VALID_SFX.has(name)) return;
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

    // Fun feature: Synced 3x3 Movie Trope Bingo board (with genre packs)
    if (type === 'bingo-toggle') {
      const idx = Number(message.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx > 8) return;
      room.bingo[idx] = !room.bingo[idx];
      scheduleSave();
      broadcast(room, { t: 'bingo', bingo: room.bingo, bingoPack: room.bingoPack, byName: peer.name, idx });
      return;
    }

    if (type === 'bingo-pack') {
      const pack = clean(message.pack, 16);
      if (!VALID_BINGO_PACKS.has(pack)) return;
      room.bingoPack = pack;
      room.bingo = Array(9).fill(false);
      scheduleSave();
      broadcast(room, { t: 'bingo', bingo: room.bingo, bingoPack: room.bingoPack, byName: peer.name, reset: true });
      return;
    }

    if (type === 'bingo-reset') {
      room.bingo = Array(9).fill(false);
      scheduleSave();
      broadcast(room, { t: 'bingo', bingo: room.bingo, bingoPack: room.bingoPack, byName: peer.name, reset: true });
      return;
    }

    // Fun feature: Movie night streak bump
    if (type === 'night-bump') {
      room.nights = (room.nights || 1) + 1;
      scheduleSave();
      broadcast(room, { t: 'nights', nights: room.nights });
      broadcast(room, { t: 'stats', stats: roomStatsSummary(room) });
      return;
    }

    // Fun feature: Stone · Paper · Scissors (10s countdown decider)
    if (type === 'rps-start') {
      clearTimeout(room.rpsTimer);
      room.rpsTimer = null;
      const roundId = safeId(4);
      const now = Date.now();
      room.rps = {
        id: roundId,
        status: 'picking',
        startedBy: peer.name,
        startedAt: now,
        endsAt: now + RPS_DURATION_MS,
        picks: new Map(),
        winners: [],
        winningChoice: null,
        outcome: null,
        headline: ''
      };
      room.rpsTimer = setTimeout(() => resolveRps(room, roundId), RPS_DURATION_MS + 100);
      broadcast(room, { t: 'rps', rps: serializeRps(room, false) });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} started Stone · Paper · Scissors — 10s to pick!` });
      return;
    }

    if (type === 'rps-pick') {
      const rps = room.rps;
      if (!rps || rps.status !== 'picking') return;
      if (Date.now() > rps.endsAt + 200) return resolveRps(room, rps.id);
      const choice = clean(message.choice, 16).toLowerCase();
      if (!RPS_CHOICES.has(choice)) return;
      rps.picks.set(peerId, { id: peerId, name: peer.name, choice });
      broadcast(room, { t: 'rps', rps: serializeRps(room, false) });
      // Auto-reveal immediately once every connected player (>=2) has locked in a pick!
      if (room.peers.size >= 2 && rps.picks.size >= room.peers.size) {
        resolveRps(room, rps.id);
      }
      return;
    }

    // Fun feature: Live Movie Trivia Blitz (10s countdown + scoreboard)
    if (type === 'trivia-start') {
      clearTimeout(room.triviaTimer);
      room.triviaTimer = null;
      let idx = Math.floor(Math.random() * TRIVIA_BANK.length);
      if (TRIVIA_BANK.length > 1 && idx === room.lastTriviaIdx) idx = (idx + 1) % TRIVIA_BANK.length;
      room.lastTriviaIdx = idx;
      const item = TRIVIA_BANK[idx];
      const roundId = safeId(4);
      const now = Date.now();
      room.trivia = {
        id: roundId,
        status: 'answering',
        cat: item.cat,
        q: item.q,
        opts: item.opts,
        ans: item.ans,
        startedBy: peer.name,
        startedAt: now,
        endsAt: now + TRIVIA_DURATION_MS,
        answers: new Map(),
        winners: [],
        headline: ''
      };
      room.triviaTimer = setTimeout(() => resolveTrivia(room, roundId), TRIVIA_DURATION_MS + 100);
      broadcast(room, { t: 'trivia', trivia: serializeTrivia(room, false) });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} started Movie Trivia (${item.cat}) — 10s to answer!` });
      return;
    }

    if (type === 'trivia-answer') {
      const tr = room.trivia;
      if (!tr || tr.status !== 'answering') return;
      if (Date.now() > tr.endsAt + 200) return resolveTrivia(room, tr.id);
      const idx = Number(message.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
      tr.answers.set(peerId, { id: peerId, name: peer.name, idx });
      broadcast(room, { t: 'trivia', trivia: serializeTrivia(room, false) });
      if (room.peers.size >= 2 && tr.answers.size >= room.peers.size) {
        resolveTrivia(room, tr.id);
      }
      return;
    }

    // Fun feature: Synced Spin the Movie Wheel (server picks authoritative slice so all peers land identically)
    if (type === 'wheel-spin') {
      const rawOpts = Array.isArray(message.options) ? message.options : [];
      const options = rawOpts.map(o => clean(o, 48).trim()).filter(Boolean).slice(0, 12);
      if (options.length < 2) return;
      const winIdx = crypto.randomInt(0, options.length);
      const extraTurns = 5 + crypto.randomInt(0, 3);
      const spin = {
        id: safeId(4),
        options,
        winIdx,
        winner: options[winIdx],
        extraTurns,
        by: peer.name,
        at: Date.now()
      };
      room.wheel = spin;
      broadcast(room, { t: 'wheel-result', wheel: spin });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} spun the Movie Wheel → "${spin.winner}"!` });
      return;
    }

    // Fun feature: Movie Night Rate & Review + Persistent Room Diary
    if (type === 'rate-submit') {
      const stars = Math.min(5, Math.max(1, Math.round(Number(message.stars) || 0)));
      const movieTitle = clean(message.movieTitle || room.videoMeta?.title || room.stream?.title || 'Movie Night', 100).trim();
      const note = clean(message.note || '', 180).trim();
      if (!stars) return;
      const entry = { id: safeId(4), movieTitle, by: peer.name, stars, note, at: Date.now() };
      room.ratings.push(entry);
      if (room.ratings.length > 50) room.ratings.shift();

      // Update Room Diary aggregate for this movie title
      const match = room.diary.find(d => d.title.toLowerCase() === movieTitle.toLowerCase());
      const sameTitleRatings = room.ratings.filter(r => r.movieTitle.toLowerCase() === movieTitle.toLowerCase());
      const avg = Math.round((sameTitleRatings.reduce((s, r) => s + r.stars, 0) / Math.max(1, sameTitleRatings.length)) * 10) / 10;
      if (match) {
        match.avgRating = avg;
        match.votes = sameTitleRatings.length;
        match.at = Date.now();
        if (note) match.lastNote = `${peer.name}: ${note}`;
      } else {
        room.diary.unshift({ id: safeId(4), title: movieTitle, avgRating: avg, votes: sameTitleRatings.length, by: peer.name, lastNote: note ? `${peer.name}: ${note}` : '', at: Date.now() });
        if (room.diary.length > 40) room.diary.pop();
      }
      scheduleSave();
      broadcast(room, { t: 'ratings', ratings: room.ratings.slice(-50), diary: room.diary.slice(-40), latest: entry });
      broadcast(room, { t: 'chat', name: '•', system: true, text: `${peer.name} rated "${movieTitle}" ${'★'.repeat(stars)}${note ? ` — "${note}"` : ''}` });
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
      room.video = null; room.videoMeta = null; room.state = null; room.heatmap = [];
      room.stream = { hostId: peerId, hostName: peer.name, mode, title, duration, canSeek: mode === 'file', startedAt: Date.now() };
      if (room.stats) room.stats.videosWatched = (room.stats.videosWatched || 0) + 1;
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
  console.log(`Watch Party v${APP_VERSION} server running on http://localhost:${PORT}`);
});
server.on('error', err => console.error('HTTP server error:', err));

const shutdown = () => {
  for (const r of rooms.values()) {
    clearTimeout(r.rpsTimer);
    clearTimeout(r.triviaTimer);
    r.rpsTimer = null;
    r.triviaTimer = null;
  }
  flushStore();
  clearInterval(heartbeatInterval);
  try { wss.close(); } catch {}
  try { server.close(() => process.exit(0)); } catch { process.exit(0); }
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
