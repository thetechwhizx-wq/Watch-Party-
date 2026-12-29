// Runs inside every frame of every page, after sync.js.
let sync, current;
const post = m => wpBridge.postMessage(JSON.stringify(m));
wpBridge.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.t === 'open') sync?.ping(); else sync?.receive(m);
};
const area = v => v.clientWidth * v.clientHeight;
setInterval(() => {
  if (current?.isConnected && !current.paused) return;
  const video = [...document.querySelectorAll('video')]
    .filter(v => v.readyState > 0 && area(v) > 20000).sort((a, b) => area(b) - area(a))[0];
  if (!video || video === current) return;
  current = video;
  sync ||= makeSync(post, () => {});
  sync.attach(video);
  post({ t: 'hello', seconds: Math.round(video.duration) || 0 });
  sync.ping();
}, 1000);
setInterval(() => sync?.ping(), 10000);
