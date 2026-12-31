(() => {
  if (window.__wpController) {
    // Allow re-configuring an already injected frame cleanly.
    return;
  }

  let port = null;
  let sync = null;
  let activeVideo = null;
  let activeCfg = null;
  let stopped = false;
  let reconnectTimer = null;
  let pingTimer = null;
  let watchTimer = null;
  let overlayHost = null;
  let overlayText = null;

  function findAllVideos(root = document, out = []) {
    try {
      for (const el of root.querySelectorAll('video')) out.push(el);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) findAllVideos(el.shadowRoot, out);
      }
    } catch {
      // Ignore inaccessible nodes.
    }
    return out;
  }

  function pickBestVideo(preferredIndex = -1) {
    const videos = findAllVideos();
    if (!videos.length) return null;
    if (preferredIndex >= 0 && videos[preferredIndex]) {
      return videos[preferredIndex];
    }
    const area = v => {
      const r = v.getBoundingClientRect();
      return (r.width || v.clientWidth || 0) * (r.height || v.clientHeight || 0);
    };
    return videos
      .filter(v => v.readyState > 0 || area(v) > 10000)
      .sort((a, b) => area(b) - area(a))[0] || videos[0];
  }

  function ensureOverlay() {
    if (overlayHost && overlayHost.isConnected) return;
    overlayHost = document.createElement('div');
    overlayHost.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483647;font-family:system-ui,sans-serif;';
    const shadow = overlayHost.attachShadow({ mode: 'closed' });

    const pill = document.createElement('div');
    pill.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:8px',
      'background:rgba(11,13,18,0.92)',
      'color:#f4f6fa',
      'border:1px solid rgba(245,196,81,0.45)',
      'border-radius:999px',
      'padding:6px 12px',
      'font-size:12px',
      'font-weight:600',
      'box-shadow:0 8px 24px rgba(0,0,0,0.45)'
    ].join(';');

    const dot = document.createElement('span');
    dot.style.cssText = 'width:8px;height:8px;border-radius:999px;background:#2dd4a0;flex:none;';
    dot.id = 'wp-dot';

    overlayText = document.createElement('span');
    overlayText.textContent = 'Watch Party: Connecting…';

    const reactWrap = document.createElement('span');
    reactWrap.style.cssText = 'display:inline-flex;gap:3px;margin-left:2px;';
    for (const em of ['😂', '🔥', '❤️']) {
      const rb = document.createElement('button');
      rb.textContent = em;
      rb.title = `Send ${em} reaction`;
      rb.style.cssText = 'border:0;background:rgba(255,255,255,0.08);border-radius:999px;font-size:12px;line-height:1;cursor:pointer;padding:3px 5px;';
      rb.onclick = () => {
        if (port && !stopped) {
          try { port.postMessage({ t: 'reaction-burst', emoji: em, time: activeVideo?.currentTime || 0 }); } catch {}
        }
      };
      reactWrap.append(rb);
    }

    const resyncBtn = document.createElement('button');
    resyncBtn.textContent = '↻';
    resyncBtn.title = 'Re-sync now (Alt+Shift+S)';
    resyncBtn.style.cssText = 'border:0;background:transparent;color:#f5c451;font-size:14px;line-height:1;cursor:pointer;padding:0 3px;';
    resyncBtn.onclick = () => sync?.resync();

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '×';
    closeBtn.title = 'Disconnect Watch Party';
    closeBtn.style.cssText = 'border:0;background:transparent;color:#98a2b7;font-size:16px;line-height:1;cursor:pointer;padding:0 2px;';
    closeBtn.onclick = () => disconnect();

    pill.append(dot, overlayText, reactWrap, resyncBtn, closeBtn);
    shadow.append(pill);
    overlayHost._dot = dot;
    document.documentElement.append(overlayHost);
  }

  document.addEventListener('keydown', e => {
    if (!stopped && e.altKey && e.shiftKey && e.key.toLowerCase() === 's') {
      sync?.resync();
      setOverlay(`Re-synced (${activeCfg?.room || ''})`, '#2dd4a0');
    }
  });

  function setOverlay(text, color = '#3dd68c') {
    if (!overlayHost || !overlayHost.isConnected) ensureOverlay();
    overlayText.textContent = `Watch Party: ${text}`;
    overlayHost._dot.style.background = color;
  }

  function removeOverlay() {
    if (overlayHost) {
      overlayHost.remove();
      overlayHost = null;
      overlayText = null;
    }
  }

  function disconnect() {
    stopped = true;
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
    clearInterval(watchTimer);
    reconnectTimer = pingTimer = watchTimer = null;
    if (port) {
      try {
        port.postMessage({ stop: true });
        port.disconnect();
      } catch {}
      port = null;
    }
    sync?.stop();
    sync = null;
    activeVideo = null;
    activeCfg = null;
    removeOverlay();
  }

  function connectSocket() {
    if (stopped || !activeCfg) return;
    clearTimeout(reconnectTimer);
    if (port) {
      try { port.disconnect(); } catch {}
      port = null;
    }

    setOverlay('Connecting…', '#f59e0b');
    const localPort = chrome.runtime.connect();
    port = localPort;

    let peerCount = 0;
    const renderExtStatus = (extra = '') => {
      const cnt = peerCount > 0 ? ` · ${peerCount} in room` : '';
      setOverlay(`${activeCfg.room}${cnt}${extra}`, '#2dd4a0');
    };

    localPort.onMessage.addListener(m => {
      if (stopped || localPort !== port) return;
      if (m.t === 'open') {
        renderExtStatus();
        sync?.ping();
      } else if (m.t === 'peers' && Array.isArray(m.peers)) {
        peerCount = m.peers.length;
        renderExtStatus();
      } else if (m.t === 'reaction-burst' && m.emoji) {
        setOverlay(`${m.name || 'Friend'} ${m.emoji}`, '#f5c451');
        setTimeout(() => { if (!stopped) renderExtStatus(); }, 2200);
      } else if (m.t === 'intermission') {
        if (m.minutes > 0) {
          activeVideo?.pause?.();
          setOverlay(`Snack Break (${m.minutes}m)`, '#f5c451');
        } else {
          renderExtStatus();
        }
      } else if (m.t === 'rps' && m.rps?.status === 'picking') {
        setOverlay('Stone·Paper·Scissors — 10s!', '#f5c451');
      } else if (m.t === 'rps-result' && m.rps?.headline) {
        setOverlay(m.rps.headline, '#2dd4a0');
        setTimeout(() => { if (!stopped) renderExtStatus(); }, 4500);
      } else if (m.t === 'trivia' && m.trivia?.status === 'answering') {
        setOverlay('Trivia Blitz — 10s!', '#f5c451');
      } else if (m.t === 'trivia-result' && m.trivia?.headline) {
        setOverlay(m.trivia.headline, '#2dd4a0');
        setTimeout(() => { if (!stopped) renderExtStatus(); }, 4500);
      } else if (m.t === 'wheel-result' && m.wheel?.winner) {
        setOverlay(`Wheel picked: ${m.wheel.winner}`, '#2dd4a0');
        setTimeout(() => { if (!stopped) renderExtStatus(); }, 5000);
      } else if (m.t === 'wp-error') {
        setOverlay(m.message || 'Error', '#f87171');
      } else {
        sync?.receive(m);
      }
    });

    localPort.onDisconnect.addListener(() => {
      if (stopped || localPort !== port) return;
      port = null;
      setOverlay('Reconnecting…', '#f59e0b');
      reconnectTimer = setTimeout(connectSocket, 2500);
    });

    const dur = activeVideo && Number.isFinite(activeVideo.duration) ? Math.round(activeVideo.duration) : '?';
    localPort.postMessage({
      open: activeCfg.server,
      room: activeCfg.room,
      roomId: activeCfg.roomId || '',
      name: activeCfg.name,
      password: activeCfg.password || '',
      label: `${document.title || location.hostname}, ${dur}s`
    });
  }

  function start(cfg) {
    disconnect();
    stopped = false;
    activeCfg = cfg;

    const video = pickBestVideo(cfg.index);
    if (!video) {
      setOverlay('No video found in this frame', '#f87171');
      return { ok: false, error: 'No video found' };
    }

    activeVideo = video;
    ensureOverlay();

    sync = makeSync(
      m => {
        if (port && !stopped) {
          try { port.postMessage(m); } catch {}
        }
      },
      () => setOverlay('Press play to join sync', '#f59e0b'),
      {
        onStatus(info) {
          if (!info.hasState) return;
          const rtt = info.rttMs == null ? '' : ` · ${info.rttMs}ms`;
          if (info.blocked) setOverlay('Press play to join sync', '#f59e0b');
          else setOverlay(`Synced (${activeCfg.room})${rtt}`, '#3dd68c');
        }
      }
    );

    sync.attach(video);
    connectSocket();

    pingTimer = setInterval(() => {
      if (!stopped) sync?.ping();
    }, 10000);

    // Watch for video element swaps (common on ad-supported streaming sites like Cinejoy).
    watchTimer = setInterval(() => {
      if (stopped) return;
      if (!activeVideo || !activeVideo.isConnected) {
        const replacement = pickBestVideo(-1);
        if (replacement && replacement !== activeVideo) {
          activeVideo = replacement;
          sync?.attach(replacement);
          setOverlay(`Re-attached (${activeCfg.room})`, '#3dd68c');
        } else {
          setOverlay('Waiting for video…', '#f59e0b');
        }
      }
    }, 1500);

    return { ok: true };
  }

  window.__wpController = { start, disconnect, isRunning: () => !stopped };

  chrome.runtime.onMessage.addListener((msg, _, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.wpAction === 'disconnect') {
      disconnect();
      sendResponse?.({ ok: true });
      return;
    }
    if (msg.wpAction === 'status') {
      sendResponse?.({ active: !stopped, room: activeCfg?.room || '' });
      return;
    }
    sendResponse?.(start(msg));
  });
})();
