// Runs inside every frame of every page inside the Android WebView, after sync.js.
(() => {
  let sync = null;
  let current = null;

  const post = m => {
    try {
      wpBridge.postMessage(JSON.stringify(m));
    } catch {
      // Ignore detached frame errors.
    }
  };

  wpBridge.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'open') sync?.ping();
    else if (m.t === 'pong' || m.t === 'state') sync?.receive(m);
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

  const area = v => {
    const r = v.getBoundingClientRect();
    return (r.width || v.clientWidth || 0) * (r.height || v.clientHeight || 0);
  };

  setInterval(() => {
    if (current && current.isConnected && !current.paused && area(current) > 20000) return;
    const video = collectVideos()
      .filter(v => v.readyState > 0 && area(v) > 20000)
      .sort((a, b) => area(b) - area(a))[0];

    if (!video || video === current) return;
    current = video;
    sync ||= makeSync(post, () => {});
    sync.attach(video);
    post({ t: 'hello', seconds: Number.isFinite(video.duration) ? Math.round(video.duration) : 0 });
    sync.ping();
  }, 1000);

  setInterval(() => sync?.ping(), 10000);
})();
