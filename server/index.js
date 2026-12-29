// The conductor: keeps each room's playback state. It never touches video.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const files = { '/': 'web/index.html', '/sync.js': 'extension/sync.js' };
const server = http.createServer((req, res) => {
  const file = files[req.url.split('?')[0]];
  if (!file) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': (file.endsWith('.js') ? 'text/javascript' : 'text/html') + '; charset=utf-8' });
  fs.createReadStream(path.join(__dirname, '..', file)).pipe(res);
});

const rooms = new Map(); // code -> { peers, state, seq }
const wss = new WebSocketServer({ server, maxPayload: 8192 });
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
const all = (room, m) => room.peers.forEach(p => send(p, m));
const clean = (s, n) => String(s ?? '').slice(0, n);

wss.on('connection', ws => {
  let room, code, name, count = 0;
  const reset = setInterval(() => (count = 0), 1000);
  ws.on('message', raw => {
    if (++count > 20) return; // rate limit
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    if (m.t === 'ping') return send(ws, { t: 'pong', c: m.c, s: Date.now() });
    if (m.t === 'join' && !room) {
      code = clean(m.room, 40); name = clean(m.name, 24) || 'Guest';
      if (!code) return;
      room = rooms.get(code) || { peers: new Set(), state: null, seq: 0 };
      rooms.set(code, room); room.peers.add(ws);
      if (room.video) send(ws, { t: 'video', url: room.video });
      if (room.state) send(ws, room.state);
      return all(room, { t: 'chat', name: '•', text: `${name} joined (${room.peers.size} connected)` });
    }
    if (!room) return;
    if (m.t === 'chat') return all(room, { t: 'chat', name, text: clean(m.text, 300) });
    if (m.t === 'video' && /^https?:\/\//.test(m.url)) {
      room.video = clean(m.url, 2000); room.state = null;
      return all(room, { t: 'video', url: room.video });
    }
    if (m.t === 'ctl' && Number.isFinite(m.time) && Number.isFinite(m.rate)) {
      const now = Date.now();
      room.state = { t: 'state', playing: !!m.playing, time: Math.max(0, m.time),
        rate: Math.min(4, Math.max(0.25, m.rate)),
        at: Math.abs(m.at - now) < 5000 ? m.at : now, seq: ++room.seq };
      all(room, room.state); // everyone, sender too, so all agree on the order
    }
  });
  ws.on('close', () => {
    clearInterval(reset);
    if (!room) return;
    room.peers.delete(ws);
    all(room, { t: 'chat', name: '•', text: `${name} left` });
    if (!room.peers.size) rooms.delete(code);
  });
});
server.listen(process.env.PORT || 3000, () => console.log('http://localhost:' + (process.env.PORT || 3000)));
