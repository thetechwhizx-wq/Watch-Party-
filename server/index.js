
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;

const files = {
    '/': 'web/index.html',
    '/sync.js': 'extension/sync.js'
};

// HTTP server
const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;

    // Health check
    if (pathname === '/health') {
        res.writeHead(200, {
            'Content-Type': 'application/json'
        });

        return res.end(JSON.stringify({
            status: 'ok',
            service: 'watch-party-server',
            rooms: rooms.size,
            time: Date.now()
        }));
    }

    const file = files[pathname];

    if (!file) {
        res.writeHead(404);
        return res.end('Not found');
    }

    const filePath = path.join(__dirname, '..', file);

    if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end('File not found');
    }

    res.writeHead(200, {
        'Content-Type': file.endsWith('.js')
            ? 'text/javascript; charset=utf-8'
            : 'text/html; charset=utf-8'
    });

    fs.createReadStream(filePath).pipe(res);
});

// WebSocket server
const wss = new WebSocketServer({
    server,
    maxPayload: 8192
});

// Room storage
const rooms = new Map();

const send = (ws, message) => {
    if (ws.readyState === 1) {
        ws.send(JSON.stringify(message));
    }
};

const broadcast = (room, message) => {
    room.peers.forEach(peer => send(peer, message));
};

const clean = (value, maxLength) =>
    String(value ?? '').slice(0, maxLength);

// WebSocket connections
wss.on('connection', ws => {
    let room = null;
    let code = null;
    let name = 'Guest';
    let messageCount = 0;
    let closed = false;

    const reset = setInterval(() => {
        messageCount = 0;
    }, 1000);

    ws.on('message', raw => {
        if (++messageCount > 20) return;

        let message;

        try {
            message = JSON.parse(raw);
        } catch {
            return;
        }

        if (!message || typeof message !== 'object') return;

        // Heartbeat
        if (message.t === 'ping') {
            return send(ws, {
                t: 'pong',
                c: message.c,
                s: Date.now()
            });
        }

        // Join room
        if (message.t === 'join') {
            if (room) return;

            code = clean(message.room, 40).trim();
            name = clean(message.name, 24).trim() || 'Guest';

            if (!code) return;

            room = rooms.get(code);

            if (!room) {
                room = {
                    peers: new Set(),
                    state: null,
                    video: null,
                    seq: 0
                };

                rooms.set(code, room);
            }

            room.peers.add(ws);

            // Send current room state to newcomer
            if (room.video) {
                send(ws, {
                    t: 'video',
                    url: room.video
                });
            }

            if (room.state) {
                send(ws, room.state);
            }

            broadcast(room, {
                t: 'chat',
                name: '•',
                text: `${name} joined (${room.peers.size} connected)`
            });

            return;
        }

        if (!room) return;

        // Chat
        if (message.t === 'chat') {
            return broadcast(room, {
                t: 'chat',
                name,
                text: clean(message.text, 300)
            });
        }

        // Share video URL
        if (message.t === 'video') {
            const url = clean(message.url, 2000);

            if (!/^https?:\/\//i.test(url)) return;

            room.video = url;
            room.state = null;

            return broadcast(room, {
                t: 'video',
                url
            });
        }

        // Playback synchronization
        if (message.t === 'ctl') {
            if (
                !Number.isFinite(message.time) ||
                !Number.isFinite(message.rate)
            ) {
                return;
            }

            const now = Date.now();

            room.state = {
                t: 'state',
                playing: !!message.playing,
                time: Math.max(0, message.time),
                rate: Math.min(4, Math.max(0.25, message.rate)),
                at: Number.isFinite(message.at) &&
                    Math.abs(message.at - now) < 5000
                    ? message.at
                    : now,
                seq: ++room.seq
            };

            return broadcast(room, room.state);
        }
    });

    // Connection closed
    ws.on('close', () => {
        if (closed) return;
        closed = true;

        clearInterval(reset);

        if (!room) return;

        room.peers.delete(ws);

        if (room.peers.size > 0) {
            broadcast(room, {
                t: 'chat',
                name: '•',
                text: `${name} left (${room.peers.size} connected)`
            });
        } else {
            rooms.delete(code);
        }
    });

    ws.on('error', error => {
        console.error('WebSocket error:', error.message);
    });
});

// Server startup
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Watch Party server running on port ${PORT}`);
});

server.on('error', error => {
    console.error('HTTP server error:', error);
});
