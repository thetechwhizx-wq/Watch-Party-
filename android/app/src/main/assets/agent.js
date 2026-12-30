// Runs inside every frame (main page + cross-origin video embed iframes) after sync.js.
(() => {
  if (window.__wpAgentLoaded) return;
  window.__wpAgentLoaded = true;

  const frameId = Math.random().toString(36).slice(2, 10);
  const host = (() => {
    try { return location.hostname || 'embed'; } catch { return 'embed'; }
  })();

  let sync = null;
  let current = null;
  let isActive = false; // Only the selected (largest/longest) video sends ctl to the room.
  let lastReportAt = 0;

  const post = m => {
    try {
      wpBridge.postMessage(JSON.stringify(m));
    } catch {
      // Ignore detached frame errors.
    }
  };

  function collectVideos(root = document, out = []) {
    try {
      for (const v of root.querySelectorAll('video')) out.push(v);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) collectVideos(el.shadowRoot, out);
      }
    } catch {
      // Ignore inaccessible shadow roots.
    }
    return out;
  }

  function videoArea(v) {
    try {
      const r = v.getBoundingClientRect();
      return (r.width || v.clientWidth || 0) * (r.height || v.clientHeight || 0);
    } catch {
      return 0;
    }
  }

  function reportVideo(v, force = false) {
    if (!v) return;
    const now = Date.now();
    if (!force && now - lastReportAt < 2500) return;
    lastReportAt = now;

    const dur = Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration) : 0;
    const cur = Number.isFinite(v.currentTime) && v.currentTime >= 0 ? Math.round(v.currentTime) : 0;
    post({
      t: 'hello',
      frameId,
      host,
      seconds: dur,
      time: cur,
      area: Math.round(videoArea(v)),
      paused: !!v.paused,
      ready: v.readyState || 0
    });
  }

  function ensureSync() {
    if (sync) return sync;
    sync = makeSync(
      m => {
        if (m.t === 'ping') {
          post({ ...m, frameId });
        } else if (m.t === 'ctl' && isActive) {
          post({ ...m, frameId });
        }
      },
      () => {
        post({ t: 'blocked', frameId, host });
      },
      {
        // Slightly gentler thresholds on streaming sites so they don't re-buffer constantly.
        hardDrift: 1.2,
        softDrift: 0.35,
        rateStep: 0.03,
        allowRateAdjust: true
      }
    );
    return sync;
  }

  wpBridge.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'open') {
      ensureSync().ping();
      if (current) reportVideo(current, true);
    } else if (m.t === 'active') {
      const nextActive = m.frameId === frameId;
      if (nextActive && !isActive) {
        isActive = true;
        if (current) {
          ensureSync().attach(current);
          ensureSync().ping();
        }
      } else {
        isActive = nextActive;
      }
    } else if (m.t === 'resync') {
      if (isActive && current) ensureSync().resync();
    } else if (m.t === 'pong' || m.t === 'state') {
      if (isActive) ensureSync().receive(m);
    }
  };

  // Periodically scan for the largest real video element (handles dynamic HLS players & ad swaps).
  setInterval(() => {
    const videos = collectVideos()
      .filter(v => (v.readyState > 0 || v.currentSrc) && videoArea(v) > 12000)
      .sort((a, b) => {
        const ad = Number.isFinite(a.duration) ? a.duration : 0;
        const bd = Number.isFinite(b.duration) ? b.duration : 0;
        // Prefer videos longer than 60s (movies/episodes) over short pre-roll ads.
        const aLong = ad > 60 ? 1 : 0;
        const bLong = bd > 60 ? 1 : 0;
        if (aLong !== bLong) return bLong - aLong;
        return videoArea(b) - videoArea(a);
      });

    const best = videos[0] || null;
    if (!best) {
      if (current && !current.isConnected) {
        current = null;
        isActive = false;
        post({ t: 'gone', frameId });
      }
      return;
    }

    if (best !== current) {
      current = best;
      ensureSync().attach(best);
      reportVideo(best, true);
      ensureSync().ping();
    } else {
      // Keep native app updated with real duration/time once HLS metadata finishes loading.
      reportVideo(best, false);
    }
  }, 1200);

  setInterval(() => {
    if (isActive) ensureSync().ping();
  }, 10000);
})();
