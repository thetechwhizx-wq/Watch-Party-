(() => {
  const $ = id => document.getElementById(id);

  const DEFAULT_ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] }
  ];
  let iceServers = DEFAULT_ICE_SERVERS;

  const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const REACTION_EMOJIS = ['😂', '❤️', '😭', '🔥', '😮', '👏'];

  const QUALITY_PRESETS = {
    smooth: { maxBitrate: 1200000, degradation: 'maintain-framerate', label: 'Smooth (1.2 Mbps)' },
    balanced: { maxBitrate: 2500000, degradation: 'balanced', label: 'Balanced (2.5 Mbps)' },
    high: { maxBitrate: 4500000, degradation: 'maintain-resolution', label: 'High (4.5 Mbps)' },
    ultra: { maxBitrate: 8000000, degradation: 'maintain-resolution', label: 'Ultra (8 Mbps)' }
  };

  function safeGet(store, key) { try { return store.getItem(key) || ''; } catch { return ''; } }
  function safeSet(store, key, val) { try { store.setItem(key, val); } catch {} }

  function getClientId() {
    let cid = safeGet(sessionStorage, 'wp_client_id');
    if (!cid) {
      cid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      safeSet(sessionStorage, 'wp_client_id', cid);
    }
    return cid;
  }
  const CLIENT_ID = getClientId();

  // Room & connection state
  let ws = null;
  let sync = null;
  let myId = null;
  let roomCode = '';
  let myName = '';
  let myReady = false;
  let peers = [];
  let intentionallyLeft = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let pingTimer = null;
  let statusTimer = null;
  let statsTimer = null;
  let ytPollTimer = null;
  let toastTimer = null;
  let lastHudTimer = null;
  let bufferNoticeTimer = null;
  let localIsBuffering = false;
  let pausedByAd = false;
  let lastShownState = null;
  let lastSysText = '';
  let lastSysAt = 0;

  // Player state
  let player = null;
  let sharedUrl = null;
  let currentObjectUrl = null;
  let currentSubUrl = null;
  let hlsInstance = null;
  let ytApiPromise = null;
  let hlsScriptPromise = null;
  let mode = 'idle'; // 'idle' | 'link' | 'local-sync' | 'stream-host' | 'stream-viewer'

  // WebRTC movie streaming state
  let activeStream = null;
  let outboundMediaStream = null;
  let outboundMode = null; // 'file' | 'screen'
  let outboundVideoEl = null;
  const hostPCs = new Map(); // viewerPeerId -> { pc, pendingIce: [] }
  let viewerPC = null;
  let viewerPendingIce = [];
  let viewerVideoEl = null;
  let viewerTelemetry = { playing: false, time: 0, duration: 0, rate: 1, at: 0 };
  let isSeekingSlider = false;
  let prevStatsBytes = 0;
  let prevStatsAt = 0;

  // Built-in WebRTC Voice Chat state
  let inVoice = false;
  let voiceMuted = false;
  let voiceStream = null;
  const voicePCs = new Map(); // peerId -> { pc, pendingIce: [], audioEl }

  // Movie loudness boost (Web Audio GainNode, 100%–250%)
  let audioCtx = null;
  const boostedEls = new WeakMap();
  let movieGainLevel = 1;

  // ---------- Helpers ----------

  const fmtTime = sec => {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
  };

  function hashColor(name) {
    let h = 0;
    const s = String(name || 'Guest');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return `hsl(${h} 76% 72%)`;
  }

  function initials(name) {
    return String(name || 'G').trim().slice(0, 2).toUpperCase();
  }

  function clockTime(ts = Date.now()) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function showStageHud(text) {
    const hud = $('stageHud');
    hud.textContent = text;
    hud.hidden = false;
    clearTimeout(lastHudTimer);
    lastHudTimer = setTimeout(() => { hud.hidden = true; }, 2800);
  }

  function spawnFloatingReaction(emoji) {
    const layer = $('floatLayer');
    const el = document.createElement('span');
    el.className = 'float-emoji';
    el.textContent = emoji;
    el.style.right = `${Math.round(Math.random() * 52)}px`;
    el.style.fontSize = `${24 + Math.round(Math.random() * 12)}px`;
    layer.append(el);
    setTimeout(() => el.remove(), 2200);
  }

  function copyText(text, msg = 'Copied!') {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(msg)).catch(() => prompt('Copy this:', text));
    } else {
      prompt('Copy this:', text);
    }
  }

  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  }

  function setConnStatus(state, text) {
    $('connPill').className = `status-pill ${state}`;
    $('connText').textContent = text;
  }

  function setSyncPill(text, cls = 'ok', show = true) {
    const pill = $('syncPill');
    pill.hidden = !show;
    pill.className = `status-pill ${cls}`;
    $('syncText').textContent = text;
  }

  function setStageBadge(text) {
    $('stageBadge').hidden = !text;
    $('stageBadge').textContent = text || '';
  }

  function getQualityPreset() {
    return QUALITY_PRESETS[$('streamQuality')?.value] || QUALITY_PRESETS.balanced;
  }

  async function refreshIceServers() {
    try {
      const res = await fetch('/api/ice', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.iceServers) && data.iceServers.length) {
        iceServers = data.iceServers;
      }
    } catch {
      // Keep default Google STUN servers.
    }
  }

  // ---------- Clean Chooser / Drawer View Switching ----------

  function showChooserView(view = 'chooser') {
    $('chooser').hidden = view !== 'chooser';
    $('linkDrawer').hidden = view !== 'link';
    $('siteDrawer').hidden = view !== 'site';
    $('activeBar').hidden = view !== 'active';
  }

  function updateActiveBarControls() {
    const hostingFile = mode === 'stream-host' && outboundMode === 'file';
    const hostingScreen = mode === 'stream-host' && outboundMode === 'screen';
    const isLocal = mode === 'local-sync';

    $('stopStreamFile').hidden = !hostingFile;
    $('stopStreamScreen').hidden = !hostingScreen;
    $('streamQuality').hidden = !(hostingFile || hostingScreen);
    $('subBtnWrap').hidden = !(isLocal || hostingFile);
    if (!hostingFile && !hostingScreen && mode !== 'stream-viewer') {
      $('streamStats').hidden = true;
    }
  }

  function showEmptyStage() {
    clearStage();
    mode = 'idle';
    const d = document.createElement('div');
    d.className = 'empty-stage';
    d.innerHTML = '<div class="empty-icon">🍿</div><h2>What are you watching?</h2><p>Choose an option below—everything else stays out of your way.</p>';
    $('screen').replaceChildren(d);
    setSyncPill('', 'ok', false);
    showChooserView('chooser');
    updateActiveBarControls();
  }

  // ---------- Chat & Peers ----------

  function addLog(text, sender = null, isSystem = false, isMine = false, ts = Date.now()) {
    if (isSystem) {
      const now = Date.now();
      if (text === lastSysText && now - lastSysAt < 3000) return;
      lastSysText = text;
      lastSysAt = now;
    } else if (REACTION_EMOJIS.includes(text.trim())) {
      spawnFloatingReaction(text.trim());
    }

    const log = $('log');
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 64;
    const el = document.createElement('div');
    if (isSystem) {
      el.className = 'msg sys';
      el.textContent = text;
    } else {
      el.className = isMine ? 'msg mine' : 'msg';
      const head = document.createElement('div');
      head.className = 'msg-head';
      const s = document.createElement('span');
      s.className = 'sender';
      s.style.color = hashColor(sender);
      s.textContent = sender || 'Guest';
      const t = document.createElement('span');
      t.className = 'time';
      t.textContent = clockTime(ts);
      head.append(s, t);
      const body = document.createElement('div');
      body.textContent = text;
      el.append(head, body);
    }
    log.append(el);
    if (nearBottom || isMine) {
      log.scrollTop = log.scrollHeight;
      $('unreadBadge').hidden = true;
    } else if (!isSystem) {
      $('unreadBadge').hidden = false;
      $('unreadBadge').textContent = 'New ↓';
    }
  }

  function updateFileMatchBanner() {
    const banner = $('matchBanner');
    const withFiles = peers.filter(p => p.fileDuration > 0);
    if (withFiles.length < 2) { banner.hidden = true; return; }
    const durs = withFiles.map(p => p.fileDuration);
    const diff = Math.max(...durs) - Math.min(...durs);
    banner.hidden = false;
    if (diff <= 3) {
      banner.className = 'hint ok';
      banner.textContent = `✓ File durations match (${fmtTime(Math.min(...durs))}) — lossless sync ready!`;
    } else {
      banner.className = 'hint warn';
      banner.textContent = `⚠ Different cuts: ${withFiles.map(p => `${p.name} ${fmtTime(p.fileDuration)}`).join(' vs ')} (diff ${diff}s).`;
    }
  }

  function renderPeers() {
    $('peerCount').textContent = String(peers.length);
    const wrap = $('peers');
    wrap.replaceChildren();
    for (const p of peers) {
      const chip = document.createElement('span');
      chip.className = 'peer-chip';
      if (p.id === myId) chip.classList.add('me');
      if (p.ready) chip.classList.add('ready');
      if (p.streaming) chip.classList.add('host');

      const av = document.createElement('span');
      av.className = 'avatar';
      av.style.background = hashColor(p.name);
      av.textContent = initials(p.name);

      const label = document.createElement('span');
      label.textContent = p.name;
      chip.append(av, label);

      if (p.streaming) {
        const tag = document.createElement('span');
        tag.className = 'peer-tag';
        tag.style.color = '#fb7185';
        tag.textContent = 'LIVE';
        chip.append(tag);
      } else if (p.inVoice) {
        const tag = document.createElement('span');
        tag.className = 'peer-tag ok';
        tag.textContent = p.muted ? '🔇' : '🎙';
        chip.append(tag);
      } else if (p.ready) {
        const tag = document.createElement('span');
        tag.className = 'peer-tag ok';
        tag.textContent = '✓';
        chip.append(tag);
      } else if (p.kind && p.kind !== 'web') {
        const tag = document.createElement('span');
        tag.className = 'peer-tag';
        tag.textContent = p.kind === 'extension' ? 'ext' : 'app';
        chip.append(tag);
      }
      wrap.append(chip);
    }
    updateFileMatchBanner();
  }

  // ---------- Subtitles & Movie Audio Boost ----------

  function srtToVtt(text) {
    return 'WEBVTT\n\n' + String(text || '').replace(/\r\n|\r/g, '\n').trim().replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2') + '\n';
  }

  function attachSubtitleTrack(videoEl, vttUrl, label = 'Subtitles') {
    if (!videoEl || !vttUrl) return;
    videoEl.querySelectorAll('track[data-wp-sub]').forEach(t => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = label;
    track.srclang = 'en';
    track.default = true;
    track.dataset.wpSub = '1';
    track.src = vttUrl;
    videoEl.append(track);
    if (videoEl.textTracks?.[0]) videoEl.textTracks[0].mode = 'showing';
  }

  function revokeObjectUrl() {
    if (currentObjectUrl) { URL.revokeObjectURL(currentObjectUrl); currentObjectUrl = null; }
  }
  function revokeSubUrl() {
    if (currentSubUrl) { URL.revokeObjectURL(currentSubUrl); currentSubUrl = null; }
  }

  function applyMovieBoost(videoEl) {
    if (!(videoEl instanceof HTMLVideoElement)) return;
    if (movieGainLevel <= 1.01 && !boostedEls.has(videoEl)) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      let gain = boostedEls.get(videoEl);
      if (!gain) {
        const src = audioCtx.createMediaElementSource(videoEl);
        gain = audioCtx.createGain();
        src.connect(gain);
        gain.connect(audioCtx.destination);
        boostedEls.set(videoEl, gain);
      }
      gain.gain.value = movieGainLevel;
    } catch {
      // Cross-origin video without CORS cannot be routed through Web Audio.
    }
  }

  // ---------- Sync Lifecycle ----------

  function awake() { navigator.wakeLock?.request('screen').catch(() => {}); }

  function ensureSync() {
    if (sync) return sync;
    sync = makeSync(send, () => { $('tapOverlay').hidden = false; }, {
      onStatus(info) {
        if (mode === 'stream-host' || mode === 'stream-viewer' || !info.hasState) return;
        const rtt = info.rttMs == null ? '' : `${info.rttMs}ms`;
        const drift = Math.abs(info.driftMs) < 250 ? 'in sync' : `${info.driftMs > 0 ? '+' : ''}${(info.driftMs / 1000).toFixed(1)}s`;
        setSyncPill(rtt ? `${drift} · ${rtt}` : drift, Math.abs(info.driftMs) < 1200 ? 'ok' : 'warn', true);
      }
    });
    sync.ping();
    return sync;
  }

  function clearHls() {
    if (hlsInstance) { try { hlsInstance.destroy(); } catch {} hlsInstance = null; }
  }

  function clearStage() {
    clearInterval(ytPollTimer); ytPollTimer = null;
    clearInterval(statsTimer); statsTimer = null;
    clearTimeout(bufferNoticeTimer);
    clearHls();
    sync?.detach();
    $('tapOverlay').hidden = true;
    $('remoteControls').hidden = true;
    setStageBadge('');
    $('screen').replaceChildren();
    player = null;
    viewerVideoEl = null;
    prevStatsBytes = 0;
    prevStatsAt = 0;
  }

  function closeAllHostPCs() {
    for (const entry of hostPCs.values()) { try { entry.pc.close(); } catch {} }
    hostPCs.clear();
  }

  function closeViewerPC() {
    if (viewerPC) { try { viewerPC.close(); } catch {} viewerPC = null; }
    viewerPendingIce = [];
  }

  function stopStreaming(notifyServer = true) {
    const wasHosting = mode === 'stream-host';
    closeAllHostPCs();
    clearInterval(statusTimer); statusTimer = null;
    clearInterval(statsTimer); statsTimer = null;
    if (outboundMediaStream) {
      for (const track of outboundMediaStream.getTracks()) { try { track.stop(); } catch {} }
      outboundMediaStream = null;
    }
    outboundMode = null;
    outboundVideoEl = null;
    revokeObjectUrl();
    if (wasHosting && notifyServer) send({ t: 'stream-stop' });
    if (wasHosting) { activeStream = null; showEmptyStage(); }
    updateActiveBarControls();
  }

  // ---------- Standard WebRTC Stats & Bitrate API (NO SDP HACKING!) ----------

  function applyVideoQuality(pc) {
    const preset = getQualityPreset();
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind === 'video') {
        try { if ('contentHint' in sender.track) sender.track.contentHint = 'motion'; } catch {}
        try {
          const params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) continue;
          params.encodings[0].maxBitrate = preset.maxBitrate;
          params.degradationPreference = preset.degradation;
          sender.setParameters(params).catch(() => {});
        } catch {}
      } else if (sender.track?.kind === 'audio') {
        try { if ('contentHint' in sender.track) sender.track.contentHint = 'music'; } catch {}
      }
    }
  }

  function startStatsMonitor(getPC, direction) {
    clearInterval(statsTimer);
    prevStatsBytes = 0;
    prevStatsAt = 0;
    statsTimer = setInterval(async () => {
      const pc = getPC();
      if (!pc || pc.connectionState !== 'connected') return;
      try {
        const stats = await pc.getStats();
        let bytes = 0, width = 0, height = 0, fps = 0;
        stats.forEach(r => {
          if (direction === 'out' && r.type === 'outbound-rtp' && r.kind === 'video') {
            bytes = r.bytesSent || 0;
            width = r.frameWidth || 0;
            height = r.frameHeight || 0;
            fps = Math.round(r.framesPerSecond || 0);
          } else if (direction === 'in' && r.type === 'inbound-rtp' && r.kind === 'video') {
            bytes = r.bytesReceived || 0;
            width = r.frameWidth || 0;
            height = r.frameHeight || 0;
            fps = Math.round(r.framesPerSecond || 0);
          }
        });
        const now = Date.now();
        let mbpsText = '';
        if (prevStatsAt > 0 && bytes >= prevStatsBytes) {
          const mbps = ((bytes - prevStatsBytes) * 8) / ((now - prevStatsAt) / 1000) / 1e6;
          if (Number.isFinite(mbps)) mbpsText = ` · ${mbps.toFixed(1)} Mbps`;
        }
        prevStatsBytes = bytes;
        prevStatsAt = now;
        const el = $('streamStats');
        if (width && height) {
          el.hidden = false;
          el.textContent = `Live stream: ${width}×${height}${fps ? ` · ${fps} fps` : ''}${mbpsText}`;
        }
      } catch {}
    }, 2000);
  }

  // ---------- Mode 1: Lossless Local File / Direct Link / HLS ----------

  function loadHlsLib() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsScriptPromise) return hlsScriptPromise;
    hlsScriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
      s.onload = () => resolve(window.Hls);
      s.onerror = () => reject(new Error('Could not load HLS.js'));
      document.head.append(s);
    });
    return hlsScriptPromise;
  }

  async function playDirectOrHls(src, isHls = false, onInfo = null, isLocal = false, localFile = null, label = '') {
    stopStreaming(true);
    closeViewerPC();
    clearStage();
    mode = isLocal ? 'local-sync' : 'link';
    ensureSync();
    sync.configure({ hardDrift: 0.65, pausedDrift: 0.15, softDrift: 0.15, rateStep: 0.05, allowRateAdjust: true });
    sync.setSuspended(false);

    let mediaSrc = src;
    if (localFile) {
      revokeObjectUrl();
      currentObjectUrl = URL.createObjectURL(localFile);
      mediaSrc = currentObjectUrl;
    }

    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.preload = 'auto';
    player = v;
    $('screen').append(v);

    v.onloadedmetadata = () => onInfo?.(v);
    v.addEventListener('waiting', () => {
      clearTimeout(bufferNoticeTimer);
      bufferNoticeTimer = setTimeout(() => {
        localIsBuffering = true;
        send({ t: 'peer-status', status: 'buffering', active: true });
      }, 1800);
    });
    v.addEventListener('playing', () => {
      clearTimeout(bufferNoticeTimer);
      if (localIsBuffering) {
        localIsBuffering = false;
        send({ t: 'peer-status', status: 'buffering', active: false });
      }
      applyMovieBoost(v);
    });
    v.onerror = () => {
      const code = v.error?.code;
      const msg = isLocal
        ? `Could not play this file in your browser (error ${code || '?'}). MP4 (H.264 + AAC) works best on mobile.`
        : 'Could not play this video link.';
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = msg;
      addLog(msg, null, true);
    };

    if (isHls && !v.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        const Hls = await loadHlsLib();
        if (player !== v) return;
        if (Hls.isSupported()) {
          hlsInstance = new Hls({ enableWorker: true });
          hlsInstance.loadSource(mediaSrc);
          hlsInstance.attachMedia(v);
        } else {
          v.src = mediaSrc;
        }
      } catch (err) {
        addLog(err.message, null, true);
        v.src = mediaSrc;
      }
    } else {
      v.src = mediaSrc;
      v.load();
    }

    if (currentSubUrl) attachSubtitleTrack(v, currentSubUrl);
    sync.attach(v);
    setStageBadge(isLocal ? 'Lossless local sync' : (isHls ? 'Synced HLS' : 'Synced link'));
    $('fileInfo').textContent = label || (isLocal ? localFile?.name || 'Local movie' : src);
    $('fileWarn').hidden = true;
    showChooserView('active');
    updateActiveBarControls();
  }

  // ---------- Mode 3: YouTube (Smooth + Ad Detection) ----------

  function loadYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve();
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => reject(new Error('Could not load YouTube player'));
      document.head.append(s);
    });
    return ytApiPromise;
  }

  function extractYouTubeId(url) {
    if (!/youtu\.?be/i.test(url)) return null;
    const m = url.match(/(?:youtu\.be\/|[?&]v=|shorts\/|live\/|embed\/)([\w-]{11})/);
    return m ? m[1] : null;
  }

  async function playYouTube(videoId) {
    stopStreaming(true);
    closeViewerPC();
    clearStage();
    mode = 'link';
    ensureSync();
    // Gentler tolerances prevent YouTube from re-seeking & re-buffering constantly.
    sync.configure({ hardDrift: 1.8, pausedDrift: 0.4, softDrift: 0.45, rateStep: 0.03, allowRateAdjust: true });
    sync.setSuspended(false);

    const holder = document.createElement('div');
    $('screen').append(holder);
    $('fileInfo').textContent = 'YouTube video';
    $('fileWarn').hidden = true;
    showChooserView('active');
    updateActiveBarControls();

    try { await loadYouTubeApi(); } catch (err) { addLog(err.message, null, true); return; }
    if (mode !== 'link' || !holder.isConnected) return;

    let yt = null, playing = false, hasPlayedOnce = false, realDuration = 0, adActive = false;
    let lastTime = 0, lastAt = Date.now(), quietUntil = 0, playAttemptAt = 0, ytBufTimer = null;

    const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
    const isAdNow = () => {
      const vid = safe(() => yt?.getVideoData?.()?.video_id, '');
      const dur = safe(() => yt?.getDuration?.(), 0) || 0;
      if (vid && vid !== videoId) return true;
      if (realDuration > 90 && dur > 0 && dur < realDuration * 0.65 && dur <= 120) return true;
      if (!vid || vid === videoId) { if (dur > realDuration) realDuration = dur; }
      return false;
    };
    const setAd = next => {
      if (next === adActive) return;
      adActive = next;
      sync?.setSuspended(adActive);
      send({ t: 'peer-status', status: 'ad', active: adActive });
      showStageHud(adActive ? 'Ad playing — waiting to re-sync' : 'Ad finished — re-syncing');
    };

    const fake = new EventTarget();
    const emit = n => fake.dispatchEvent(new Event(n));
    Object.defineProperties(fake, {
      paused: { get: () => !playing },
      duration: { get: () => safe(() => yt?.getDuration?.(), NaN) || NaN },
      readyState: { get: () => (safe(() => yt?.getPlayerState?.(), -1) === 3 ? 2 : 4) },
      seeking: { get: () => Date.now() < quietUntil },
      currentTime: {
        get: () => safe(() => yt?.getCurrentTime?.(), 0) || 0,
        set: t => {
          quietUntil = Date.now() + 1800;
          lastTime = t;
          lastAt = Date.now();
          const st = safe(() => yt?.getPlayerState?.(), -1);
          safe(() => { if (st === -1 || st === 5) yt.cueVideoById(videoId, t); else yt.seekTo(t, true); });
          setTimeout(() => emit('seeked'), 400);
        }
      },
      playbackRate: {
        get: () => safe(() => yt?.getPlaybackRate?.(), 1) || 1,
        set: r => safe(() => { if ((yt?.getAvailablePlaybackRates?.() || []).includes(r)) yt.setPlaybackRate(r); })
      }
    });
    fake.pause = () => safe(() => yt?.pauseVideo?.());
    fake.play = () => {
      playAttemptAt = Date.now();
      safe(() => yt?.playVideo?.());
      return new Promise((ok, no) => setTimeout(() => {
        const st = safe(() => yt?.getPlayerState?.(), -1);
        if (st === -1 || st === 5 || st === 2) no({ name: 'NotAllowedError' });
        else ok();
      }, 1800));
    };

    yt = new YT.Player(holder, {
      videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin },
      events: {
        onReady: () => {
          player = fake;
          sync.attach(fake);
          setStageBadge('Synced YouTube');
          clearInterval(ytPollTimer);
          ytPollTimer = setInterval(() => {
            if (player !== fake) return;
            const ad = isAdNow();
            setAd(ad);
            if (ad) return;
            const t = fake.currentTime, n = Date.now();
            const jump = t - lastTime - (playing ? ((n - lastAt) / 1000) * fake.playbackRate : 0);
            if (!document.hidden && n > quietUntil && hasPlayedOnce && Math.abs(jump) > 2.2) emit('seeked');
            lastTime = t; lastAt = n;
          }, 600);
        },
        onStateChange: e => {
          const ad = isAdNow();
          setAd(ad);
          if (e.data === 3) {
            clearTimeout(ytBufTimer);
            ytBufTimer = setTimeout(() => {
              if (!adActive) { localIsBuffering = true; send({ t: 'peer-status', status: 'buffering', active: true }); }
            }, 1800);
          } else {
            clearTimeout(ytBufTimer);
            if (localIsBuffering) { localIsBuffering = false; send({ t: 'peer-status', status: 'buffering', active: false }); }
          }
          if (ad) return;
          if (e.data === 1) { playing = true; hasPlayedOnce = true; $('tapOverlay').hidden = true; emit('play'); }
          else if (e.data === 2 || e.data === 0) {
            const wasPlaying = playing;
            playing = false;
            if (e.data === 0 || (wasPlaying && Date.now() - playAttemptAt > 2500)) emit('pause');
          }
        },
        onPlaybackRateChange: () => emit('ratechange'),
        onError: () => addLog('YouTube blocked embedding this video.', null, true)
      }
    });
  }

  function openSharedUrl(url, meta = null) {
    if (!url || (url === sharedUrl && mode === 'link')) return;
    sharedUrl = url;
    sync?.resetState();
    const ytId = extractYouTubeId(url);
    if (ytId) return playYouTube(ytId);
    const isDirect = /\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url);
    if (!isDirect && meta?.source === 'android') {
      addLog(`Friend shared a site page (${meta.title || url}). Open it inside the Watch Party APK or Chrome extension.`, null, true);
      return;
    }
    playDirectOrHls(url, /\.m3u8(\?|$|#)/i.test(url), null, false, null, url);
  }

  // ---------- Mode 2: Stream to Friend (Clean Native WebRTC — NO SDP Hacks!) ----------

  function captureFromVideo(v) {
    if (typeof v.captureStream === 'function') return v.captureStream();
    if (typeof v.mozCaptureStream === 'function') return v.mozCaptureStream();
    return null;
  }

  function sendStreamTelemetry() {
    if (mode !== 'stream-host' || !outboundVideoEl) return;
    send({
      t: 'stream-status',
      playing: !outboundVideoEl.paused,
      time: outboundVideoEl.currentTime || 0,
      duration: Number.isFinite(outboundVideoEl.duration) ? outboundVideoEl.duration : 0,
      rate: outboundVideoEl.playbackRate || 1
    });
  }

  async function hostCreateOffer(viewerId, iceRestart = false) {
    if (mode !== 'stream-host' || !outboundMediaStream || viewerId === myId) return;

    const existing = hostPCs.get(viewerId);
    if (existing) { try { existing.pc.close(); } catch {} hostPCs.delete(viewerId); }

    const pc = new RTCPeerConnection({ iceServers });
    const entry = { pc, pendingIce: [] };
    hostPCs.set(viewerId, entry);

    for (const track of outboundMediaStream.getTracks()) {
      pc.addTrack(track, outboundMediaStream);
    }

    pc.onicecandidate = e => {
      if (e.candidate) send({ t: 'signal', to: viewerId, data: { type: 'ice', candidate: e.candidate } });
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        applyVideoQuality(pc);
        setSyncPill('Streaming live', 'live', true);
        startStatsMonitor(() => pc, 'out');
      } else if (pc.connectionState === 'failed') {
        setSyncPill('P2P blocked (NAT) — try Both Have File', 'bad', true);
        toast('Direct P2P connection failed between networks.');
        const cur = hostPCs.get(viewerId);
        if (cur?.pc === pc) hostPCs.delete(viewerId);
      } else if (pc.connectionState === 'closed') {
        const cur = hostPCs.get(viewerId);
        if (cur?.pc === pc) hostPCs.delete(viewerId);
      }
    };

    try {
      // Pure spec-compliant native SDP offer — zero string mangling!
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await pc.setLocalDescription(offer);
      send({ t: 'signal', to: viewerId, data: { type: 'offer', sdp: pc.localDescription } });
      sendStreamTelemetry();
    } catch (err) {
      setSyncPill('Stream error', 'bad', true);
      toast(`Stream offer error: ${err.message}`);
    }
  }

  function applyHostCtl(msg) {
    if (mode !== 'stream-host' || outboundMode !== 'file' || !outboundVideoEl) return;
    const v = outboundVideoEl;
    const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
    const by = msg.by || 'Friend';
    switch (msg.action) {
      case 'play': v.play().catch(() => {}); showStageHud(`▶ ${by} played`); break;
      case 'pause': v.pause(); showStageHud(`⏸ ${by} paused`); break;
      case 'toggle':
        if (v.paused) { v.play().catch(() => {}); showStageHud(`▶ ${by} played`); }
        else { v.pause(); showStageHud(`⏸ ${by} paused`); }
        break;
      case 'seek':
        if (Number.isFinite(msg.value)) { v.currentTime = Math.max(0, Math.min(msg.value, dur)); showStageHud(`⏩ ${by} skipped to ${fmtTime(v.currentTime)}`); }
        break;
      case 'seekBy':
        if (Number.isFinite(msg.value)) { v.currentTime = Math.max(0, Math.min(v.currentTime + msg.value, dur)); showStageHud(`⏩ ${by} ${msg.value >= 0 ? '+' : ''}${Math.round(msg.value)}s`); }
        break;
      case 'rate':
        if (Number.isFinite(msg.value)) { v.playbackRate = Math.min(4, Math.max(0.25, msg.value)); showStageHud(`${by} set ${v.playbackRate}×`); }
        break;
    }
    sendStreamTelemetry();
  }

  async function startLocalFileStream(file) {
    $('fileWarn').hidden = true;
    stopStreaming(true);
    closeViewerPC();
    clearStage();
    sharedUrl = null;
    await refreshIceServers();

    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.preload = 'auto';

    if (typeof v.captureStream !== 'function' && typeof v.mozCaptureStream !== 'function') {
      showEmptyStage();
      showChooserView('active');
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'This browser cannot host a P2P stream (iOS Safari limits captureStream). Use Chrome/Edge/Firefox on Android or desktop, or tap "Both Have the File".';
      return;
    }

    currentObjectUrl = URL.createObjectURL(file);
    v.src = currentObjectUrl;
    if (currentSubUrl) attachSubtitleTrack(v, currentSubUrl);
    $('screen').append(v);
    player = v;
    outboundVideoEl = v;
    mode = 'stream-host';
    outboundMode = 'file';
    setStageBadge(`Streaming: ${file.name}`);
    setSyncPill('Starting stream…', 'warn', true);
    $('fileInfo').textContent = `Streaming: ${file.name}`;
    showChooserView('active');
    updateActiveBarControls();

    try {
      await new Promise((resolve, reject) => {
        if (v.readyState >= 1) return resolve();
        const onOk = () => { clean(); resolve(); };
        const onErr = () => { clean(); reject(new Error('Browser cannot decode this video file. Try MP4 (H.264 + AAC).')); };
        const clean = () => { v.removeEventListener('loadedmetadata', onOk); v.removeEventListener('error', onErr); };
        v.addEventListener('loadedmetadata', onOk);
        v.addEventListener('error', onErr);
      });
    } catch (err) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = err.message;
      stopStreaming(false);
      return;
    }

    // Play briefly so Chromium populates audio + video tracks inside captureStream().
    await v.play().catch(() => {});
    const stream = captureFromVideo(v);
    if (!stream || !stream.getTracks().length) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'No video/audio tracks captured yet. Press play on the video first, then retry.';
      stopStreaming(false);
      return;
    }

    outboundMediaStream = stream;
    for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) v.addEventListener(ev, sendStreamTelemetry);
    v.addEventListener('playing', () => applyMovieBoost(v));
    clearInterval(statusTimer);
    statusTimer = setInterval(sendStreamTelemetry, 600);

    send({ t: 'stream-start', mode: 'file', title: file.name, duration: Number.isFinite(v.duration) ? v.duration : 0 });
    for (const p of peers) { if (p.id !== myId) hostCreateOffer(p.id); }
    addLog(`streaming "${file.name}" (${fmtTime(v.duration)})`, null, true);
  }

  async function startScreenShare() {
    $('screenWarn').hidden = true;
    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) {
      $('screenWarn').hidden = false;
      $('screenWarn').textContent = 'Tab sharing works on desktop Chrome/Edge/Firefox only. On mobile, use the Watch Party Android APK.';
      return;
    }
    await refreshIceServers();
    let media;
    try {
      media = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 } }, audio: true });
    } catch (err) {
      if (err?.name !== 'NotAllowedError') { $('screenWarn').hidden = false; $('screenWarn').textContent = err.message; }
      return;
    }

    stopStreaming(true);
    closeViewerPC();
    clearStage();
    sharedUrl = null;
    outboundMediaStream = media;
    outboundMode = 'screen';
    mode = 'stream-host';

    const v = document.createElement('video');
    v.srcObject = media; v.muted = true; v.playsInline = true; v.autoplay = true;
    $('screen').append(v);
    player = v; outboundVideoEl = v;
    v.play().catch(() => {});

    const vt = media.getVideoTracks()[0];
    const title = vt?.label || 'Shared Tab';
    if (!media.getAudioTracks().length) toast('Tip: check "Also share tab audio" for sound.');
    vt?.addEventListener('ended', () => { if (mode === 'stream-host' && outboundMode === 'screen') stopStreaming(true); });

    setStageBadge(`Sharing: ${title}`);
    setSyncPill('Live share', 'live', true);
    $('fileInfo').textContent = `Sharing: ${title}`;
    showChooserView('active');
    updateActiveBarControls();

    send({ t: 'stream-start', mode: 'screen', title, duration: 0 });
    for (const p of peers) { if (p.id !== myId) hostCreateOffer(p.id); }
  }

  function prepareViewerStage(info) {
    if (!info || info.hostId === myId) return;
    if (mode === 'stream-host') stopStreaming(false);
    clearStage();
    sharedUrl = null;
    mode = 'stream-viewer';
    activeStream = info;
    viewerTelemetry = { playing: false, time: 0, duration: info.duration || 0, rate: 1, at: Date.now() };

    const v = document.createElement('video');
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.autoplay = true;
    v.volume = Number($('rVol').value) || 1;
    v.muted = false;
    $('screen').append(v);
    viewerVideoEl = v;
    player = v;

    setStageBadge(`🔴 ${info.hostName}: ${info.title}`);
    setSyncPill('Connecting stream…', 'warn', true);
    $('fileInfo').textContent = `Watching ${info.hostName}'s stream`;
    $('remoteControls').hidden = false;
    $('remoteSeekRow').hidden = !info.canSeek;
    $('remotePlayControls').hidden = !info.canSeek;
    $('rMute').textContent = 'Mute';
    showChooserView('active');
    updateActiveBarControls();
  }

  function updateViewerTelemetryUI() {
    if (mode !== 'stream-viewer') return;
    const t = viewerTelemetry;
    const elapsed = t.playing ? Math.max(0, (Date.now() - t.at) / 1000) * (t.rate || 1) : 0;
    const est = t.duration > 0 ? Math.min(t.duration, t.time + elapsed) : t.time + elapsed;
    if (!isSeekingSlider && t.duration > 0) {
      $('remoteSeek').max = String(t.duration);
      $('remoteSeek').value = String(est);
    }
    $('remoteTime').textContent = `${fmtTime(est)} / ${fmtTime(t.duration)}`;
    $('rToggle').textContent = t.playing ? 'Pause' : 'Play';
    if ([0.5, 0.75, 1, 1.25, 1.5, 2].includes(t.rate)) $('rRate').value = String(t.rate);
  }

  async function viewerHandleOffer(fromId, sdp) {
    if (!activeStream || activeStream.hostId !== fromId) return;
    if (mode !== 'stream-viewer' || !viewerVideoEl) prepareViewerStage(activeStream);
    await refreshIceServers();
    closeViewerPC();

    const pc = new RTCPeerConnection({ iceServers });
    viewerPC = pc;
    const inbound = new MediaStream();

    pc.ontrack = e => {
      try {
        if (e.receiver && 'jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 300;
        if (e.receiver && 'playoutDelayHint' in e.receiver) e.receiver.playoutDelayHint = 0.25;
      } catch {}
      viewerVideoEl.srcObject = (e.streams && e.streams[0]) ? e.streams[0] : (inbound.addTrack(e.track), inbound);
      applyMovieBoost(viewerVideoEl);
      viewerVideoEl.play().catch(err => {
        if (err?.name === 'NotAllowedError') {
          viewerVideoEl.muted = true;
          $('rMute').textContent = 'Unmute';
          viewerVideoEl.play()
            .then(() => toast('Playing muted — tap Unmute for sound'))
            .catch(() => { $('tapOverlay').hidden = false; });
        }
      });
    };

    pc.onicecandidate = e => {
      if (e.candidate) send({ t: 'signal', to: fromId, data: { type: 'ice', candidate: e.candidate } });
    };

    pc.onconnectionstatechange = () => {
      if (pc !== viewerPC) return;
      if (pc.connectionState === 'connected') {
        setSyncPill('Live P2P', 'live', true);
        startStatsMonitor(() => viewerPC, 'in');
      } else if (pc.connectionState === 'connecting') {
        setSyncPill('Connecting…', 'warn', true);
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        setSyncPill('Stream blocked — tap Retry', 'bad', true);
        toast('Stream stalled. If on different mobile networks, try "Both Have the File".');
      }
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      while (viewerPendingIce.length) await pc.addIceCandidate(viewerPendingIce.shift()).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ t: 'signal', to: fromId, data: { type: 'answer', sdp: pc.localDescription } });
    } catch (err) {
      setSyncPill('Stream failed', 'bad', true);
      toast(`Could not connect stream: ${err.message}`);
    }
  }

  async function handleSignal(msg) {
    const { from, data } = msg;
    if (!from || !data) return;
    if (data.type === 'offer') return viewerHandleOffer(from, data.sdp);
    if (data.type === 'answer' && mode === 'stream-host') {
      const entry = hostPCs.get(from);
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.pendingIce.length) await entry.pc.addIceCandidate(entry.pendingIce.shift()).catch(() => {});
      } catch (err) { toast(`Answer error: ${err.message}`); }
      return;
    }
    if (data.type === 'ice' && data.candidate) {
      const cand = new RTCIceCandidate(data.candidate);
      if (mode === 'stream-host') {
        const entry = hostPCs.get(from);
        if (!entry) return;
        if (entry.pc.remoteDescription) entry.pc.addIceCandidate(cand).catch(() => {});
        else entry.pendingIce.push(cand);
      } else if (viewerPC && activeStream?.hostId === from) {
        if (viewerPC.remoteDescription) viewerPC.addIceCandidate(cand).catch(() => {});
        else viewerPendingIce.push(cand);
      }
    }
  }

  // ---------- Built-in WebRTC Voice Chat ----------

  function closeVoicePeer(peerId) {
    const entry = voicePCs.get(peerId);
    if (!entry) return;
    try { entry.pc.close(); } catch {}
    entry.audioEl?.remove();
    voicePCs.delete(peerId);
  }

  function leaveVoice() {
    if (!inVoice && !voiceStream) return;
    inVoice = false; voiceMuted = false;
    for (const id of [...voicePCs.keys()]) closeVoicePeer(id);
    if (voiceStream) { for (const t of voiceStream.getTracks()) { try { t.stop(); } catch {} } voiceStream = null; }
    send({ t: 'voice-state', inVoice: false, muted: false });
    $('voiceJoinBtn').textContent = '🎙 Join Voice';
    $('voiceJoinBtn').classList.add('primary');
    $('voiceJoinBtn').classList.remove('danger');
    $('voiceMuteBtn').hidden = true;
    $('voiceVolWrap').hidden = true;
    $('voiceStatus').textContent = 'Voice inside app';
  }

  async function toggleVoiceChat() {
    if (inVoice) return leaveVoice();
    if (!navigator.mediaDevices?.getUserMedia) return toast('Microphone requires HTTPS (or localhost).');
    await refreshIceServers();
    try {
      voiceStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
    } catch (err) {
      toast(err?.name === 'NotAllowedError' ? 'Mic permission denied.' : `Mic error: ${err.message}`);
      return;
    }
    inVoice = true; voiceMuted = false;
    $('voiceJoinBtn').textContent = 'Leave Voice';
    $('voiceJoinBtn').classList.remove('primary');
    $('voiceJoinBtn').classList.add('danger');
    $('voiceMuteBtn').hidden = false;
    $('voiceMuteBtn').textContent = 'Mute Mic';
    $('voiceMuteBtn').classList.remove('active');
    $('voiceVolWrap').hidden = false;
    $('voiceStatus').textContent = 'In voice';
    send({ t: 'voice-state', inVoice: true, muted: false });
    for (const p of peers) { if (p.id !== myId && p.inVoice) maybeCreateVoicePC(p.id, myId < p.id); }
  }

  async function maybeCreateVoicePC(targetId, isOfferer) {
    if (!inVoice || !voiceStream || targetId === myId) return;
    if (voicePCs.has(targetId) && isOfferer) return;
    closeVoicePeer(targetId);

    const pc = new RTCPeerConnection({ iceServers });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true; audioEl.playsInline = true; audioEl.volume = Number($('voiceVol').value) || 0.85;
    $('audioSink').append(audioEl);
    const entry = { pc, pendingIce: [], audioEl };
    voicePCs.set(targetId, entry);

    for (const track of voiceStream.getTracks()) pc.addTrack(track, voiceStream);
    pc.ontrack = e => { audioEl.srcObject = e.streams[0] || new MediaStream([e.track]); audioEl.play().catch(() => {}); };
    pc.onicecandidate = e => { if (e.candidate) send({ t: 'voice-signal', to: targetId, data: { type: 'ice', candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState) && voicePCs.get(targetId)?.pc === pc) closeVoicePeer(targetId); };

    if (isOfferer) {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send({ t: 'voice-signal', to: targetId, data: { type: 'offer', sdp: pc.localDescription } });
      } catch (err) { toast(`Voice error: ${err.message}`); }
    }
    return entry;
  }

  async function handleVoiceSignal(msg) {
    const { from, data } = msg;
    if (!from || !data || !inVoice || !voiceStream) return;
    if (data.type === 'offer') {
      const entry = await maybeCreateVoicePC(from, false);
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.pendingIce.length) await entry.pc.addIceCandidate(entry.pendingIce.shift()).catch(() => {});
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        send({ t: 'voice-signal', to: from, data: { type: 'answer', sdp: entry.pc.localDescription } });
      } catch {}
      return;
    }
    const entry = voicePCs.get(from);
    if (!entry) return;
    if (data.type === 'answer') {
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.pendingIce.length) await entry.pc.addIceCandidate(entry.pendingIce.shift()).catch(() => {});
      } catch {}
    } else if (data.type === 'ice' && data.candidate) {
      const cand = new RTCIceCandidate(data.candidate);
      if (entry.pc.remoteDescription) entry.pc.addIceCandidate(cand).catch(() => {});
      else entry.pendingIce.push(cand);
    }
  }

  // ---------- WebSocket Connection ----------

  function connect() {
    if (intentionallyLeft) return;
    clearTimeout(reconnectTimer);
    if (ws) {
      const old = ws; ws = null;
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch {}
    }
    setConnStatus('warn', 'Connecting…');
    const localWs = new WebSocket(location.origin.replace(/^http/, 'ws'));
    ws = localWs;

    localWs.onopen = () => {
      if (localWs !== ws || intentionallyLeft) return;
      reconnectAttempts = 0;
      setConnStatus('ok', 'Connected');
      send({ t: 'join', room: roomCode, name: myName, kind: 'web', clientId: CLIENT_ID });
      ensureSync().ping();
    };

    localWs.onmessage = e => {
      if (localWs !== ws || intentionallyLeft) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      switch (m.t) {
        case 'welcome':
          myId = m.id;
          peers = Array.isArray(m.peers) ? m.peers : [];
          activeStream = m.stream || null;
          renderPeers();
          if (activeStream && activeStream.hostId !== myId) {
            if (mode !== 'stream-viewer' || !viewerPC) { prepareViewerStage(activeStream); send({ t: 'stream-request' }); }
          } else if (m.video) {
            openSharedUrl(m.video, m.videoMeta);
          }
          if (m.state) sync?.receive(m.state);
          break;
        case 'peers':
          peers = Array.isArray(m.peers) ? m.peers : [];
          if (m.stream) activeStream = m.stream;
          renderPeers();
          break;
        case 'chat':
          addLog(m.text, m.name, !!m.system || m.name === '•', m.from && m.from === myId, m.at);
          break;
        case 'video':
          activeStream = null;
          if (m.by && m.from !== myId) addLog(`${m.by} loaded a link`, null, true);
          openSharedUrl(m.url, m.meta);
          break;
        case 'video-clear':
          sharedUrl = null;
          break;
        case 'stream-start':
          activeStream = m.stream;
          if (activeStream && activeStream.hostId !== myId) { prepareViewerStage(activeStream); send({ t: 'stream-request' }); }
          break;
        case 'stream-stop':
          activeStream = null;
          if (mode === 'stream-viewer') { closeViewerPC(); showEmptyStage(); if (m.reason) toast(m.reason); }
          break;
        case 'stream-status':
          if (mode === 'stream-viewer' && activeStream?.hostId === m.hostId) {
            viewerTelemetry = { playing: !!m.playing, time: m.time || 0, duration: m.duration || viewerTelemetry.duration || 0, rate: m.rate || 1, at: Date.now() };
            updateViewerTelemetryUI();
          }
          break;
        case 'stream-request':
          if (mode === 'stream-host' && m.from) hostCreateOffer(m.from);
          break;
        case 'host-ctl': applyHostCtl(m); break;
        case 'signal': handleSignal(m); break;
        case 'voice-joined':
          if (inVoice && m.from && m.from !== myId) maybeCreateVoicePC(m.from, myId < m.from);
          addLog(`${m.byName || 'Friend'} joined voice`, null, true);
          break;
        case 'voice-left': if (m.from) closeVoicePeer(m.from); break;
        case 'voice-signal': handleVoiceSignal(m); break;
        case 'peer-status':
          if (m.status === 'ad') {
            if (m.active) {
              showStageHud(`📢 ${m.byName || 'Friend'} has an ad`);
              if ($('autoPauseAd')?.checked && player && !player.paused && (mode === 'link' || mode === 'local-sync')) {
                pausedByAd = true; player.pause?.();
              }
            } else {
              showStageHud(`${m.byName || 'Friend'} finished the ad`);
              if (pausedByAd && player && player.paused && (mode === 'link' || mode === 'local-sync')) {
                pausedByAd = false; player.play?.().catch(() => {});
              }
            }
          } else if (m.status === 'buffering') {
            showStageHud(m.active ? `⏳ ${m.byName || 'Friend'} is buffering…` : `${m.byName || 'Friend'} caught up`);
          }
          break;
        case 'pong': sync?.receive(m); break;
        case 'state':
          if (m.by && m.by !== myId && m.byName) {
            const jumped = lastShownState && Math.abs((m.time || 0) - (lastShownState.time || 0)) > 2.2;
            if (!m.playing) showStageHud(`⏸ ${m.byName} paused at ${fmtTime(m.time)}`);
            else if (jumped) showStageHud(`⏩ ${m.byName} skipped to ${fmtTime(m.time)}`);
            else showStageHud(`▶ ${m.byName} played`);
          }
          lastShownState = m;
          sync?.receive(m);
          break;
      }
    };

    localWs.onclose = () => {
      if (localWs !== ws || intentionallyLeft) return;
      ws = null;
      setConnStatus('bad', 'Reconnecting…');
      reconnectTimer = setTimeout(connect, Math.min(8000, 1500 * Math.pow(1.5, reconnectAttempts++)));
    };
  }

  function joinRoom() {
    myName = $('name').value.trim() || 'Guest';
    safeSet(localStorage, 'wp_name', myName);
    roomCode = $('code').value.trim() || Math.random().toString(36).slice(2, 8);
    safeSet(localStorage, 'wp_last_room', roomCode);
    const params = new URLSearchParams(location.search);
    const reqMode = params.get('mode');
    history.replaceState(null, '', `?room=${encodeURIComponent(roomCode)}`);

    intentionallyLeft = false;
    reconnectAttempts = 0;
    myReady = false;
    $('readyBtn').classList.remove('active');
    $('readyBtn').textContent = 'Ready?';
    $('roomCode').textContent = roomCode;
    $('extInvite').textContent = `${location.origin}/?room=${encodeURIComponent(roomCode)}`;
    $('lobby').hidden = true;
    $('room').hidden = false;
    $('log').replaceChildren();
    $('unreadBadge').hidden = true;
    $('matchBanner').hidden = true;
    lastSysText = ''; lastShownState = null;
    showChooserView(reqMode === 'link' ? 'link' : reqMode === 'site' ? 'site' : 'chooser');
    awake();

    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) {
      $('shareScreen').disabled = true;
      $('screenWarn').hidden = false;
      $('screenWarn').textContent = IS_MOBILE
        ? 'Tab sharing is desktop-only. On mobile, paste the invite link below into the Watch Party Android APK.'
        : 'Tab sharing requires HTTPS (or localhost).';
    }

    refreshIceServers();
    ensureSync();
    connect();

    clearInterval(pingTimer);
    let tick = 0;
    pingTimer = setInterval(() => {
      if (++tick % 10 === 0) sync?.ping();
      if (mode === 'stream-viewer') updateViewerTelemetryUI();
    }, 1000);
  }

  function leaveRoom() {
    intentionallyLeft = true;
    clearTimeout(reconnectTimer);
    clearInterval(pingTimer);
    stopStreaming(true);
    leaveVoice();
    closeViewerPC();
    clearStage();
    revokeSubUrl();
    sync?.stop(); sync = null;
    if (ws) {
      const old = ws; ws = null;
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch {}
    }
    sharedUrl = null; activeStream = null; peers = []; myId = null;
    $('room').hidden = true; $('lobby').hidden = false;
    history.replaceState(null, '', location.pathname);
  }

  // ---------- UI Wiring ----------

  $('name').value = safeGet(localStorage, 'wp_name');
  const urlParams = new URLSearchParams(location.search);
  $('code').value = urlParams.get('room') || '';

  const lastRoom = safeGet(localStorage, 'wp_last_room');
  if (lastRoom && !$('code').value) {
    $('rejoinBtn').hidden = false;
    $('rejoinLabel').textContent = `Rejoin recent room: ${lastRoom}`;
    $('rejoinBtn').onclick = () => { $('code').value = lastRoom; joinRoom(); };
  }

  $('join').onclick = joinRoom;
  $('code').onkeydown = e => { if (e.key === 'Enter') joinRoom(); };
  $('name').onkeydown = e => { if (e.key === 'Enter') $('code').focus(); };
  $('leave').onclick = leaveRoom;
  $('roomBadge').onclick = () => copyText(location.href, 'Invite link copied!');
  $('invite').onclick = () => copyText(location.href, 'Invite link copied!');
  $('copyInviteExt').onclick = () => copyText(`${location.origin}/?room=${encodeURIComponent(roomCode)}`, 'Invite link copied!');

  $('readyBtn').onclick = () => {
    myReady = !myReady;
    $('readyBtn').classList.toggle('active', myReady);
    $('readyBtn').textContent = myReady ? 'Ready ✓' : 'Ready?';
    send({ t: 'ready', ready: myReady });
  };
  $('theaterBtn').onclick = () => {
    const on = $('room').classList.toggle('theater');
    $('theaterBtn').classList.toggle('active', on);
    $('theaterBtn').textContent = on ? 'Exit theater' : 'Theater';
  };

  // Neat 2×2 chooser buttons
  $('btnLinkMode').onclick = () => showChooserView('link');
  $('btnSiteMode').onclick = () => showChooserView('site');
  $('closeLinkDrawer').onclick = () => showChooserView(mode === 'idle' ? 'chooser' : 'active');
  $('closeSiteDrawer').onclick = () => showChooserView(mode === 'idle' ? 'chooser' : 'active');
  $('changeVideoBtn').onclick = () => showChooserView('chooser');

  // Button 1: Both Have the File (lossless local copy)
  $('fileLocal').onchange = e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (sharedUrl) send({ t: 'video-clear' });
    sharedUrl = null;
    playDirectOrHls(null, false, v => {
      const dur = Number.isFinite(v.duration) ? v.duration : 0;
      send({ t: 'file-info', duration: dur });
      send({ t: 'chat', text: `loaded local copy: ${f.name} (${fmtTime(dur)})` });
    }, true, f, f.name);
  };

  // Button 2: Stream to Friend (P2P live stream)
  $('fileStream').onchange = e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    startLocalFileStream(f).catch(() => {});
  };

  $('stopStreamFile').onclick = () => stopStreaming(true);
  $('shareScreen').onclick = startScreenShare;
  $('stopStreamScreen').onclick = () => stopStreaming(true);

  $('streamQuality').onchange = () => {
    for (const entry of hostPCs.values()) applyVideoQuality(entry.pc);
    toast(`Quality: ${getQualityPreset().label}`);
  };

  // Subtitles (.srt -> WebVTT or native .vtt)
  $('subFile').onchange = async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const raw = await f.text();
      const vtt = /\.srt$/i.test(f.name) ? srtToVtt(raw) : raw;
      revokeSubUrl();
      currentSubUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      if (player instanceof HTMLVideoElement) { attachSubtitleTrack(player, currentSubUrl, f.name); toast(`Subtitles: ${f.name}`); }
    } catch { toast('Could not read subtitle file.'); }
  };

  // Load link / YouTube
  function loadLink() {
    const warn = $('linkWarn'); warn.hidden = true;
    const url = $('url').value.trim();
    if (!/^https?:\/\//i.test(url)) { warn.hidden = false; warn.textContent = 'Enter a valid http:// or https:// link.'; return; }
    if (!extractYouTubeId(url) && !/\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url)) {
      warn.hidden = false; warn.textContent = 'That looks like a webpage, not a video link. For Cinejoy use the "Cinejoy / Sites" button.';
    }
    send({ t: 'video', url });
  }
  $('load').onclick = loadLink;
  $('url').onkeydown = e => { if (e.key === 'Enter') loadLink(); };

  // Voice & movie boost
  $('voiceJoinBtn').onclick = toggleVoiceChat;
  $('voiceMuteBtn').onclick = () => {
    if (!voiceStream) return;
    voiceMuted = !voiceMuted;
    for (const t of voiceStream.getAudioTracks()) t.enabled = !voiceMuted;
    $('voiceMuteBtn').textContent = voiceMuted ? 'Unmute Mic' : 'Mute Mic';
    $('voiceMuteBtn').classList.toggle('active', voiceMuted);
    send({ t: 'voice-state', inVoice: true, muted: voiceMuted });
  };
  $('voiceVol').oninput = () => { for (const entry of voicePCs.values()) if (entry.audioEl) entry.audioEl.volume = Number($('voiceVol').value); };
  $('movieBoost').oninput = () => {
    movieGainLevel = Number($('movieBoost').value) || 1;
    $('movieBoostVal').textContent = `${Math.round(movieGainLevel * 100)}%`;
    if (player instanceof HTMLVideoElement) applyMovieBoost(player);
  };

  // Tap overlay + remote viewer controls
  $('tapBtn').onclick = () => {
    $('tapOverlay').hidden = true;
    if (mode === 'stream-viewer' && viewerVideoEl) viewerVideoEl.play().catch(() => { $('tapOverlay').hidden = false; });
    else if (player) player.play?.().then(() => sync?.resync()).catch(() => { $('tapOverlay').hidden = false; });
  };
  $('rToggle').onclick = () => send({ t: 'host-ctl', action: 'toggle' });
  $('rBack').onclick = () => send({ t: 'host-ctl', action: 'seekBy', value: -10 });
  $('rFwd').onclick = () => send({ t: 'host-ctl', action: 'seekBy', value: 10 });
  $('rRate').onchange = () => send({ t: 'host-ctl', action: 'rate', value: Number($('rRate').value) });
  $('remoteSeek').oninput = () => { isSeekingSlider = true; };
  $('remoteSeek').onchange = () => { isSeekingSlider = false; send({ t: 'host-ctl', action: 'seek', value: Number($('remoteSeek').value) }); };
  $('rMute').onclick = () => { if (!viewerVideoEl) return; viewerVideoEl.muted = !viewerVideoEl.muted; $('rMute').textContent = viewerVideoEl.muted ? 'Unmute' : 'Mute'; };
  $('rVol').oninput = () => { if (!viewerVideoEl) return; viewerVideoEl.volume = Number($('rVol').value); if (viewerVideoEl.volume > 0 && viewerVideoEl.muted) { viewerVideoEl.muted = false; $('rMute').textContent = 'Mute'; } };
  $('rFull').onclick = () => { const el = $('screenWrap'); if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.() || viewerVideoEl?.webkitEnterFullscreen?.(); };
  $('rReconnect').onclick = () => { if (activeStream) { setSyncPill('Reconnecting…', 'warn', true); send({ t: 'stream-request' }); } };

  // Chat + reactions + shortcuts
  const sendChat = () => { const t = $('msg').value.trim(); if (t) send({ t: 'chat', text: t }); $('msg').value = ''; };
  $('say').onclick = sendChat;
  $('msg').onkeydown = e => { if (e.key === 'Enter') sendChat(); };
  $('unreadBadge').onclick = () => { $('log').scrollTop = $('log').scrollHeight; $('unreadBadge').hidden = true; };
  $('log').addEventListener('scroll', () => { const l = $('log'); if (l.scrollHeight - l.scrollTop - l.clientHeight < 48) $('unreadBadge').hidden = true; });
  for (const r of REACTION_EMOJIS) { const b = document.createElement('button'); b.textContent = r; b.onclick = () => send({ t: 'chat', text: r }); $('reacts').append(b); }

  document.addEventListener('keydown', e => {
    if ($('room').hidden) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'toggle' }); else if (player) player.paused ? player.play?.() : player.pause?.(); }
    else if (e.key === 'ArrowLeft') { if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: -10 }); else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.max(0, player.currentTime - 10); }
    else if (e.key === 'ArrowRight') { if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: 10 }); else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.min(player.duration || Infinity, player.currentTime + 10); }
    else if (e.key.toLowerCase() === 'm') { if (mode === 'stream-viewer') $('rMute').click(); else if (player instanceof HTMLVideoElement) { player.muted = !player.muted; toast(player.muted ? 'Muted' : 'Unmuted'); } }
    else if (e.key.toLowerCase() === 'f') { const el = $('screenWrap'); if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.(); }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('room').hidden) {
      awake();
      if (!ws || ws.readyState === WebSocket.CLOSED) connect();
      else { sync?.ping(); if (mode === 'link' || mode === 'local-sync') sync?.resync(); }
    }
  });
})();
