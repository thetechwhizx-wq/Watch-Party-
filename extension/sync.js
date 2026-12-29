// Shared by the web player and the extension.
function makeSync(send, onBlocked) {
  let v, state, offset = 0, best = Infinity, selfSeek = false, blocked = false, abort;
  const now = () => Date.now() + offset; // server's clock, not ours
  const expected = () => state.time + (state.playing ? Math.max(0, now() - state.at) / 1000 * state.rate : 0);
  const seek = t => { selfSeek = true; v.currentTime = t; };
  const ended = () => Number.isFinite(v.duration) && expected() >= v.duration - 0.2;

  function play() {
    v.play().catch(e => { if (e.name === 'NotAllowedError') { blocked = true; onBlocked(); } });
  }
  function apply() {
    if (!v || !state || v.readyState < 1) return;
    v.playbackRate = state.rate;
    const t = Math.min(expected(), v.duration || Infinity);
    if (Math.abs(v.currentTime - t) > (state.playing ? 0.5 : 0.15)) seek(t);
    if (state.playing && v.paused && !ended()) play();
    else if (!state.playing && !v.paused) v.pause();
  }
  function local(e) {
    if (e.type === 'seeked' && selfSeek) { selfSeek = false; return; }
    if (v.readyState < 1 || (e.type === 'pause' && document.hidden)) return;
    if (blocked && e.type === 'play') { blocked = false; return apply(); }
    const playing = !v.paused;
    // If we already match the room, this event was caused by us: don't echo it.
    if (state && state.playing === playing && Math.abs(v.currentTime - expected()) < 0.7 &&
        Math.abs(v.playbackRate / state.rate - 1) < 0.1) return;
    state = { playing, time: v.currentTime, rate: v.playbackRate, at: now(), seq: state?.seq || 0 };
    send({ t: 'ctl', ...state });
  }
  const timer = setInterval(() => { // drift correction
    if (!v || !state?.playing || blocked || v.seeking || v.readyState < 3 || ended()) return;
    if (v.paused) return document.hidden ? undefined : play();
    const d = expected() - v.currentTime;
    if (Math.abs(d) > 0.5) seek(expected());
    else v.playbackRate = state.rate * (Math.abs(d) > 0.15 ? (d > 0 ? 1.05 : 0.95) : 1);
  }, 1000);

  return {
    attach(video) {
      abort?.abort(); abort = new AbortController(); v = video;
      for (const type of ['play', 'pause', 'seeked', 'ratechange'])
        v.addEventListener(type, local, { signal: abort.signal });
      v.addEventListener('loadedmetadata', apply, { signal: abort.signal });
      apply();
    },
    receive(m) {
      if (m.t === 'pong') {
        const rtt = Date.now() - m.c;
        if (rtt < best) { best = rtt; offset = m.s + rtt / 2 - Date.now(); apply(); }
      } else if (m.t === 'state') { state = m; apply(); }
    },
    ping() { send({ t: 'ping', c: Date.now() }); },
    resync() { selfSeek = false; apply(); },
    stop() { clearInterval(timer); abort?.abort(); }
  };
}
