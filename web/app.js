(() => {
  const $ = id => document.getElementById(id);

  const ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] }
  ];

  const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  function safeStorageGet(store, key) {
    try { return store.getItem(key) || ''; } catch { return ''; }
  }
  function safeStorageSet(store, key, val) {
    try { store.setItem(key, val); } catch {}
  }

  function getClientId() {
    let cid = safeStorageGet(sessionStorage, 'wp_client_id');
    if (!cid) {
      cid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      safeStorageSet(sessionStorage, 'wp_client_id', cid);
    }
    return cid;
  }

  const CLIENT_ID = getClientId();

  // App state
  let ws = null;
  let sync = null;
  let myId = null;
  let roomCode = '';
  let myName = '';
  let peers = [];
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let pingTimer = null;
  let statusTimer = null;
  let ytPollTimer = null;
  let hlsInstance = null;
  let ytApiPromise = null;
  let hlsScriptPromise = null;
  let toastTimer = null;
  let intentionallyLeft = false;
  let lastSysText = '';
  let lastSysAt = 0;

  // Player state
  let player = null; // HTMLVideoElement or YT wrapper
  let sharedUrl = null;
  let currentObjectUrl = null;
  let currentSubUrl = null;
  let myReady = false;
  let lastHudTimer = null;
  let lastShownState = null;
  let mode = 'idle'; // 'idle' | 'link' | 'local-sync' | 'stream-host' | 'stream-viewer'

  const REACTION_EMOJIS = ['😂', '❤️', '😭', '🔥', '😮', '👏'];

  function hashColor(name) {
    let h = 0;
    const s = String(name || 'Guest');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return `hsl(${h} 78% 72%)`;
  }

  function initials(name) {
    const clean = String(name || 'G').trim();
    return clean.slice(0, 2).toUpperCase();
  }

  function clockTime(ts = Date.now()) {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function spawnFloatingReaction(emoji) {
    const layer = $('floatLayer');
    if (!layer) return;
    const el = document.createElement('span');
    el.className = 'float-emoji';
    el.textContent = emoji;
    el.style.right = `${Math.round(Math.random() * 52)}px`;
    el.style.fontSize = `${24 + Math.round(Math.random() * 14)}px`;
    layer.append(el);
    setTimeout(() => el.remove(), 2300);
  }

  function showStageHud(text) {
    const hud = $('stageHud');
    if (!hud) return;
    hud.textContent = text;
    hud.hidden = false;
    clearTimeout(lastHudTimer);
    lastHudTimer = setTimeout(() => { hud.hidden = true; }, 2600);
  }

  function srtToVtt(srtText) {
    const normalized = String(srtText || '').replace(/\r\n|\r/g, '\n').trim();
    // Convert SRT timestamps (00:01:02,345) into WebVTT (00:01:02.345)
    const body = normalized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    return `WEBVTT\n\n${body}\n`;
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

  function revokeSubUrl() {
    if (currentSubUrl) {
      URL.revokeObjectURL(currentSubUrl);
      currentSubUrl = null;
    }
  }

  // WebRTC streaming state
  let activeStream = null; // room stream metadata from server
  let outboundMediaStream = null; // MediaStream captured from local file or screen
  let outboundMode = null; // 'file' | 'screen'
  let outboundVideoEl = null;
  const hostPCs = new Map(); // viewerPeerId -> { pc, pendingIce: [] }
  let viewerPC = null;
  let viewerPendingIce = [];
  let viewerVideoEl = null;
  let viewerTelemetry = { playing: false, time: 0, duration: 0, rate: 1, at: 0 };
  let isSeekingSlider = false;

  // Built-in WebRTC Voice Chat state
  let inVoice = false;
  let voiceMuted = false;
  let voiceStream = null;
  const voicePCs = new Map(); // peerId -> { pc, pendingIce: [], audioEl }

  // Movie audio loudness boost (Web Audio GainNode, up to 250%)
  let audioCtx = null;
  const boostedElements = new WeakMap(); // videoEl -> GainNode
  let movieGainLevel = 1;

  // Ad/buffer tracking
  let pausedByAd = false;
  let bufferNoticeTimer = null;
  let localIsBuffering = false;

  const QUALITY_PRESETS = {
    smooth: { maxBitrate: 1200000, minBitrate: 500000, startBitrate: 900000, degradation: 'maintain-framerate', label: 'Smooth (1.2 Mbps)' },
    balanced: { maxBitrate: 2500000, minBitrate: 800000, startBitrate: 1600000, degradation: 'balanced', label: 'Balanced (2.5 Mbps)' },
    high: { maxBitrate: 4500000, minBitrate: 1500000, startBitrate: 3000000, degradation: 'maintain-resolution', label: 'High HD (4.5 Mbps)' },
    ultra: { maxBitrate: 8000000, minBitrate: 2500000, startBitrate: 5000000, degradation: 'maintain-resolution', label: 'Ultra Max (8 Mbps)' }
  };

  function getQualityPreset() {
    const key = $('streamQuality')?.value || 'balanced';
    return QUALITY_PRESETS[key] || QUALITY_PRESETS.balanced;
  }

  // Boost SDP start/max bitrate and enable stereo 128kbps Opus for crisp movie sound.
  function tuneSdpForMedia(sdp, preset) {
    if (!sdp) return sdp;
    const maxKbps = Math.round(preset.maxBitrate / 1000);
    const startKbps = Math.round(preset.startBitrate / 1000);
    const minKbps = Math.round(preset.minBitrate / 1000);

    let out = sdp;
    // Inject b=AS bitrate cap right after video m-line connection info if absent.
    out = out.replace(/(m=video [^\r\n]+\r\n(?:c=[^\r\n]+\r\n)?)(?!b=AS:)/, `$1b=AS:${maxKbps}\r\n`);
    // Hint Chromium/Android WebRTC encoder to start crisp immediately instead of 300kbps soup.
    out = out.replace(
      /(a=fmtp:\d+ [^\r\n]*)/g,
      match => {
        if (/level-asymmetry-allowed|packetization-mode|profile-level-id|vp8|vp9|av1/i.test(match)) {
          if (/x-google-max-bitrate/i.test(match)) return match;
          return `${match};x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`;
        }
        // Opus stereo movie audio tuning
        if (/minptime=10/i.test(match) && !/stereo=/i.test(match)) {
          return `${match};stereo=1;sprop-stereo=1;maxaveragebitrate=128000;cbr=1`;
        }
        return match;
      }
    );
    return out;
  }

  function applyMovieBoost(videoEl) {
    if (!(videoEl instanceof HTMLVideoElement)) return;
    if (movieGainLevel <= 1.01 && !boostedElements.has(videoEl)) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

      let gainNode = boostedElements.get(videoEl);
      if (!gainNode) {
        const src = audioCtx.createMediaElementSource(videoEl);
        gainNode = audioCtx.createGain();
        src.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        boostedElements.set(videoEl, gainNode);
      }
      gainNode.gain.value = movieGainLevel;
    } catch {
      // Cross-origin media without CORS cannot be routed through Web Audio; fail silently.
    }
  }

  const fmtTime = sec => {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    return `${m}:${String(rem).padStart(2, '0')}`;
  };

  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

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
      $('unreadBadge').textContent = 'New message ↓';
    }
  }

  function send(msg) {
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  function setConnStatus(state, text) {
    const pill = $('connPill');
    pill.className = `status-pill ${state}`;
    $('connText').textContent = text;
  }

  function setSyncPill(text, cls = 'ok', show = true) {
    const pill = $('syncPill');
    pill.hidden = !show;
    pill.className = `status-pill ${cls}`;
    $('syncText').textContent = text;
  }

  function setStageBadge(text) {
    const b = $('stageBadge');
    b.hidden = !text;
    b.textContent = text || '';
  }

  function showEmptyStage() {
    clearStage();
    mode = 'idle';
    const d = document.createElement('div');
    d.className = 'empty-stage';
    d.innerHTML = '<div class="empty-icon">🍿</div><h2>Ready for movie night</h2><p>Pick a local movie (lossless sync or P2P stream), load a YouTube / HLS link, or share a tab from desktop.</p>';
    $('screen').replaceChildren(d);
    setSyncPill('', 'ok', false);
  }

  function updateFileMatchBanner() {
    const banner = $('matchBanner');
    if (!banner) return;
    const withFiles = peers.filter(p => p.fileDuration > 0);
    if (withFiles.length < 2) {
      banner.hidden = true;
      return;
    }
    const durations = withFiles.map(p => p.fileDuration);
    const min = Math.min(...durations);
    const max = Math.max(...durations);
    const diff = max - min;
    banner.hidden = false;
    if (diff <= 3) {
      banner.className = 'hint ok';
      banner.textContent = `✓ Local movie durations match (${fmtTime(min)}) — perfect lossless sync!`;
    } else {
      banner.className = 'hint warn';
      banner.textContent = `⚠ Duration mismatch: ${withFiles.map(p => `${p.name} ${fmtTime(p.fileDuration)}`).join(' vs ')} (diff ${diff}s). Check you have the same cut.`;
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
      label.textContent = p.id === myId ? `${p.name}` : p.name;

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

  function updateExtInfo() {
    const serverOrigin = location.origin;
    const invite = `${serverOrigin}/?room=${encodeURIComponent(roomCode)}`;
    $('extServer').textContent = serverOrigin;
    $('extRoom').textContent = roomCode;
    $('extInvite').textContent = invite;
  }

  function copyText(text, msg = 'Copied!') {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast(msg)).catch(() => prompt('Copy this:', text));
    } else {
      prompt('Copy this:', text);
    }
  }

  function awake() {
    navigator.wakeLock?.request('screen').catch(() => {});
  }

  function ensureSync() {
    if (sync) return sync;
    sync = makeSync(
      send,
      () => { $('tapOverlay').hidden = false; },
      {
        onStatus(info) {
          if (mode === 'stream-host' || mode === 'stream-viewer') return;
          if (!info.hasState) return;
          const rtt = info.rttMs == null ? '' : `${info.rttMs}ms`;
          const drift = Math.abs(info.driftMs) < 150 ? 'in sync' : `${info.driftMs > 0 ? '+' : ''}${(info.driftMs / 1000).toFixed(1)}s`;
          setSyncPill(rtt ? `${drift} · ${rtt}` : drift, Math.abs(info.driftMs) < 600 ? 'ok' : 'warn', true);
        }
      }
    );
    sync.ping();
    return sync;
  }

  function clearHls() {
    if (hlsInstance) {
      try { hlsInstance.destroy(); } catch {}
      hlsInstance = null;
    }
  }

  function revokeObjectUrl() {
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }
  }

  function clearStage() {
    clearInterval(ytPollTimer);
    ytPollTimer = null;
    clearHls();
    sync?.detach();
    $('tapOverlay').hidden = true;
    $('remoteControls').hidden = true;
    setStageBadge('');
    $('screen').replaceChildren();
    player = null;
    viewerVideoEl = null;
  }

  function updateHostButtons() {
    const hostingFile = mode === 'stream-host' && outboundMode === 'file';
    const hostingScreen = mode === 'stream-host' && outboundMode === 'screen';
    $('stopStreamFile').hidden = !hostingFile;
    $('stopStreamScreen').hidden = !hostingScreen;
  }

  function closeAllHostPCs() {
    for (const entry of hostPCs.values()) {
      try { entry.pc.close(); } catch {}
    }
    hostPCs.clear();
  }

  function closeViewerPC() {
    if (viewerPC) {
      try { viewerPC.close(); } catch {}
      viewerPC = null;
    }
    viewerPendingIce = [];
  }

  function stopStreaming(notifyServer = true) {
    const wasHosting = mode === 'stream-host';
    closeAllHostPCs();
    clearInterval(statusTimer);
    statusTimer = null;
    if (outboundMediaStream) {
      for (const track of outboundMediaStream.getTracks()) {
        try { track.stop(); } catch {}
      }
      outboundMediaStream = null;
    }
    outboundMode = null;
    outboundVideoEl = null;
    revokeObjectUrl();
    if (wasHosting && notifyServer) {
      send({ t: 'stream-stop' });
    }
    if (wasHosting) {
      activeStream = null;
      showEmptyStage();
    }
    updateHostButtons();
  }

  // ---------- Link / Direct Video / HLS / YouTube ----------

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

  async function playDirectOrHls(src, isHls = false, onInfo = null, isLocal = false, localFile = null) {
    stopStreaming(true);
    closeViewerPC();
    clearStage();
    mode = isLocal ? 'local-sync' : 'link';
    ensureSync();

    // Create the local blob URL AFTER stopStreaming()/cleanup so it is never prematurely revoked!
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

    // Restore tighter sync thresholds for direct / local video files.
    sync.configure({ hardDrift: 0.65, pausedDrift: 0.15, softDrift: 0.15, rateStep: 0.05, allowRateAdjust: true });
    sync.setSuspended(false);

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
      const errCode = v.error?.code;
      const msg = isLocal
        ? `This video file could not be decoded by your browser (code ${errCode || '?'}). On mobile, MP4 (H.264 + AAC) works best; MKV/HEVC/AC3 often fail in mobile browsers.`
        : 'This video could not be played in the browser. Try an MP4 (H.264 + AAC) link.';
      addLog(msg, null, true);
      if (isLocal) {
        $('fileWarn').hidden = false;
        $('fileWarn').textContent = msg;
      }
    };

    if (isHls && !v.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        const Hls = await loadHlsLib();
        if (player !== v) return;
        if (Hls.isSupported()) {
          hlsInstance = new Hls({ enableWorker: true });
          hlsInstance.loadSource(mediaSrc);
          hlsInstance.attachMedia(v);
          hlsInstance.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) addLog(`HLS error: ${data.type} (${data.details})`, null, true);
          });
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

    sync.attach(v);
    if (currentSubUrl) attachSubtitleTrack(v, currentSubUrl);
    setStageBadge(isLocal ? 'Local sync (lossless)' : (isHls ? 'Synced HLS stream' : 'Synced video link'));
  }

  async function playYouTube(videoId) {
    stopStreaming(true);
    closeViewerPC();
    clearStage();
    mode = 'link';
    ensureSync();

    const holder = document.createElement('div');
    $('screen').append(holder);

    try {
      await loadYouTubeApi();
    } catch (err) {
      addLog(err.message, null, true);
      return;
    }
    if (mode !== 'link' || !holder.isConnected) return;

    let yt = null;
    let playing = false;
    let hasPlayedOnce = false;
    let realDuration = 0;
    let adActive = false;
    let lastTime = 0;
    let lastAt = Date.now();
    let quietUntil = 0;
    let playAttemptAt = 0;
    let ytBufTimer = null;

    // Gentle tolerances tuned for YouTube so it stops constantly re-seeking & re-buffering.
    sync.configure({ hardDrift: 1.8, pausedDrift: 0.4, softDrift: 0.45, rateStep: 0.03, allowRateAdjust: true });
    sync.setSuspended(false);

    const safeCall = (fn, fallback) => {
      try { return fn(); } catch { return fallback; }
    };

    function detectYouTubeAd() {
      const currentVid = safeCall(() => yt?.getVideoData?.()?.video_id, '');
      const dur = safeCall(() => yt?.getDuration?.(), 0) || 0;
      if (currentVid && currentVid !== videoId) return true;
      if (realDuration > 90 && dur > 0 && dur < realDuration * 0.65 && dur <= 120) return true;
      if (!currentVid || currentVid === videoId) {
        if (dur > realDuration) realDuration = dur;
      }
      return false;
    }

    function setAdState(nextAd) {
      if (nextAd === adActive) return;
      adActive = nextAd;
      sync?.setSuspended(adActive);
      send({ t: 'peer-status', status: 'ad', active: adActive });
      if (adActive) {
        showStageHud('Ad playing — sync paused until video resumes');
      } else {
        showStageHud('Ad finished — re-syncing!');
      }
    }

    const fakeVideo = new EventTarget();
    const emit = n => fakeVideo.dispatchEvent(new Event(n));

    Object.defineProperties(fakeVideo, {
      paused: { get: () => !playing },
      duration: { get: () => safeCall(() => yt?.getDuration?.(), NaN) || NaN },
      readyState: {
        get: () => {
          const st = safeCall(() => yt?.getPlayerState?.(), -1);
          return st === 3 ? 2 : 4;
        }
      },
      seeking: { get: () => Date.now() < quietUntil },
      currentTime: {
        get: () => safeCall(() => yt?.getCurrentTime?.(), 0) || 0,
        set: t => {
          quietUntil = Date.now() + 1800;
          lastTime = t;
          lastAt = Date.now();
          const st = safeCall(() => yt?.getPlayerState?.(), -1);
          safeCall(() => {
            if (st === -1 || st === 5) yt.cueVideoById(videoId, t);
            else yt.seekTo(t, true);
          });
          setTimeout(() => emit('seeked'), 400);
        }
      },
      playbackRate: {
        get: () => safeCall(() => yt?.getPlaybackRate?.(), 1) || 1,
        set: r => {
          safeCall(() => {
            const avail = yt?.getAvailablePlaybackRates?.() || [];
            if (avail.includes(r)) yt.setPlaybackRate(r);
          });
        }
      }
    });

    fakeVideo.pause = () => safeCall(() => yt?.pauseVideo?.());
    fakeVideo.play = () => {
      playAttemptAt = Date.now();
      safeCall(() => yt?.playVideo?.());
      return new Promise((ok, no) => {
        setTimeout(() => {
          const st = safeCall(() => yt?.getPlayerState?.(), -1);
          if (st === -1 || st === 5 || st === 2) no({ name: 'NotAllowedError' });
          else ok();
        }, 1800);
      });
    };

    yt = new YT.Player(holder, {
      videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin },
      events: {
        onReady: () => {
          player = fakeVideo;
          sync.attach(fakeVideo);
          setStageBadge('Synced YouTube');
          clearInterval(ytPollTimer);
          ytPollTimer = setInterval(() => {
            if (player !== fakeVideo) return;
            const isAd = detectYouTubeAd();
            setAdState(isAd);
            if (isAd) return;
            const t = fakeVideo.currentTime;
            const n = Date.now();
            const jump = t - lastTime - (playing ? ((n - lastAt) / 1000) * fakeVideo.playbackRate : 0);
            if (!document.hidden && n > quietUntil && hasPlayedOnce && Math.abs(jump) > 2.2) emit('seeked');
            lastTime = t;
            lastAt = n;
          }, 600);
        },
        onStateChange: e => {
          const isAd = detectYouTubeAd();
          setAdState(isAd);

          if (e.data === 3) {
            clearTimeout(ytBufTimer);
            ytBufTimer = setTimeout(() => {
              if (!adActive) {
                localIsBuffering = true;
                send({ t: 'peer-status', status: 'buffering', active: true });
              }
            }, 1800);
          } else {
            clearTimeout(ytBufTimer);
            if (localIsBuffering) {
              localIsBuffering = false;
              send({ t: 'peer-status', status: 'buffering', active: false });
            }
          }

          if (isAd) return; // Never let ad play/pause/time corrupt room sync!

          if (e.data === 1) {
            playing = true;
            hasPlayedOnce = true;
            $('tapOverlay').hidden = true;
            emit('play');
          } else if (e.data === 2 || e.data === 0) {
            const wasPlaying = playing;
            playing = false;
            // Mobile YouTube often emits a spurious PAUSED event during initial autoplay rejection
            // or right after a programmatic play()/seekTo(). Never broadcast that as a user pause!
            if (e.data === 0 || (wasPlaying && Date.now() - playAttemptAt > 2500)) {
              emit('pause');
            }
          }
        },
        onPlaybackRateChange: () => emit('ratechange'),
        onError: () => addLog('YouTube blocked embedding this video. Try a different video.', null, true)
      }
    });
  }

  function extractYouTubeId(url) {
    if (!/youtu\.?be/i.test(url)) return null;
    const m = url.match(/(?:youtu\.be\/|[?&]v=|shorts\/|live\/|embed\/)([\w-]{11})/);
    return m ? m[1] : null;
  }

  function openSharedUrl(url, meta = null) {
    if (!url) return;
    if (url === sharedUrl && mode === 'link') return;
    sharedUrl = url;
    sync?.resetState();

    const ytId = extractYouTubeId(url);
    if (ytId) {
      playYouTube(ytId);
      return;
    }

    const isDirect = /\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url);
    if (!isDirect && meta?.source === 'android') {
      addLog(`Friend shared a site page (${meta.title || url}). Open it inside the Watch Party Android APK or Chrome extension to sync playback.`, null, true);
      return;
    }

    const isHls = /\.m3u8(\?|$|#)/i.test(url);
    playDirectOrHls(url, isHls, null, false);
  }

  // ---------- WebRTC P2P Streaming (Host) ----------

  function supportsVideoCapture(v) {
    return typeof v.captureStream === 'function' || typeof v.mozCaptureStream === 'function';
  }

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

  function applyVideoQuality(pc) {
    const preset = getQualityPreset();
    try {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind !== 'video') continue;
        if ('contentHint' in sender.track) sender.track.contentHint = 'motion';
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = preset.maxBitrate;
        params.encodings[0].scaleResolutionDownBy = 1;
        params.degradationPreference = preset.degradation;
        sender.setParameters(params).catch(() => {});
      }
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === 'audio' && 'contentHint' in sender.track) {
          sender.track.contentHint = 'music';
        }
      }
    } catch {
      // Some browsers restrict setParameters fields.
    }
  }

  function preferH264(transceiver) {
    try {
      if (typeof RTCRtpSender.getCapabilities !== 'function' || typeof transceiver.setCodecPreferences !== 'function') return;
      const caps = RTCRtpSender.getCapabilities('video');
      if (!caps?.codecs?.length) return;
      const h264 = caps.codecs.filter(c => /h264/i.test(c.mimeType));
      const others = caps.codecs.filter(c => !/h264/i.test(c.mimeType));
      if (h264.length) transceiver.setCodecPreferences([...h264, ...others]);
    } catch {
      // Ignore if unsupported.
    }
  }

  async function hostCreateOffer(viewerId) {
    if (mode !== 'stream-host' || !outboundMediaStream || viewerId === myId) return;

    const existing = hostPCs.get(viewerId);
    if (existing) {
      try { existing.pc.close(); } catch {}
      hostPCs.delete(viewerId);
    }

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const entry = { pc, pendingIce: [] };
    hostPCs.set(viewerId, entry);

    for (const track of outboundMediaStream.getTracks()) {
      const sender = pc.addTrack(track, outboundMediaStream);
      if (track.kind === 'video') {
        const transceiver = pc.getTransceivers().find(t => t.sender === sender);
        if (transceiver) preferH264(transceiver);
      }
    }

    pc.onicecandidate = e => {
      if (e.candidate) {
        send({ t: 'signal', to: viewerId, data: { type: 'ice', candidate: e.candidate } });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        applyVideoQuality(pc);
      } else if (['failed', 'closed'].includes(pc.connectionState)) {
        const cur = hostPCs.get(viewerId);
        if (cur?.pc === pc) hostPCs.delete(viewerId);
      }
    };

    try {
      const preset = getQualityPreset();
      const offer = await pc.createOffer();
      const tuned = { type: offer.type, sdp: tuneSdpForMedia(offer.sdp, preset) };
      await pc.setLocalDescription(tuned);
      applyVideoQuality(pc);
      send({ t: 'signal', to: viewerId, data: { type: 'offer', sdp: pc.localDescription } });
      sendStreamTelemetry();
    } catch (err) {
      console.error('Offer failed:', err);
    }
  }

  function applyHostCtl(msg) {
    if (mode !== 'stream-host' || outboundMode !== 'file' || !outboundVideoEl) return;
    const v = outboundVideoEl;
    const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
    const by = msg.by || 'Friend';

    switch (msg.action) {
      case 'play':
        v.play().catch(() => {});
        toast(`${by} pressed play`);
        break;
      case 'pause':
        v.pause();
        toast(`${by} paused`);
        break;
      case 'toggle':
        if (v.paused) { v.play().catch(() => {}); toast(`${by} pressed play`); }
        else { v.pause(); toast(`${by} paused`); }
        break;
      case 'seek':
        if (Number.isFinite(msg.value)) {
          v.currentTime = Math.max(0, Math.min(msg.value, dur));
          toast(`${by} skipped to ${fmtTime(v.currentTime)}`);
        }
        break;
      case 'seekBy':
        if (Number.isFinite(msg.value)) {
          v.currentTime = Math.max(0, Math.min(v.currentTime + msg.value, dur));
          toast(`${by} ${msg.value >= 0 ? '+' : ''}${Math.round(msg.value)}s`);
        }
        break;
      case 'rate':
        if (Number.isFinite(msg.value)) {
          v.playbackRate = Math.min(4, Math.max(0.25, msg.value));
          toast(`${by} set speed to ${v.playbackRate}×`);
        }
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

    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('webkit-playsinline', '');
    v.preload = 'auto';
    if (!supportsVideoCapture(v)) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'This browser does not support video.captureStream(). Use Chrome, Edge, or Firefox on desktop to stream a local movie (your friends can still watch on any phone or browser!).';
      showEmptyStage();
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
    updateHostButtons();
    setStageBadge(`Streaming: ${file.name}`);
    setSyncPill('Hosting P2P', 'live', true);
    $('fileInfo').hidden = false;
    $('fileInfo').textContent = `Loaded: ${file.name}`;

    // Wait for metadata so tracks & duration are ready before capture.
    await new Promise((resolve, reject) => {
      const onLoaded = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('Could not decode this video file in your browser. Try MP4 (H.264 + AAC) or WebM.')); };
      const cleanup = () => {
        v.removeEventListener('loadedmetadata', onLoaded);
        v.removeEventListener('error', onErr);
      };
      if (v.readyState >= 1) return resolve();
      v.addEventListener('loadedmetadata', onLoaded);
      v.addEventListener('error', onErr);
    }).catch(err => {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = err.message;
      stopStreaming(false);
      return Promise.reject(err);
    });

    // Try starting playback briefly if needed so Chromium populates audio+video tracks on captureStream().
    await v.play().catch(() => {});
    const stream = captureFromVideo(v);
    if (!stream || stream.getTracks().length === 0) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'Could not capture media tracks from this file. Make sure it plays in your browser first, then try again.';
      stopStreaming(false);
      return;
    }

    outboundMediaStream = stream;
    for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) {
      v.addEventListener(ev, sendStreamTelemetry);
    }

    clearInterval(statusTimer);
    statusTimer = setInterval(sendStreamTelemetry, 600);

    send({
      t: 'stream-start',
      mode: 'file',
      title: file.name,
      duration: Number.isFinite(v.duration) ? v.duration : 0
    });

    // Offer immediately to all peers already in the room.
    for (const p of peers) {
      if (p.id !== myId) hostCreateOffer(p.id);
    }

    addLog(`streaming "${file.name}" (${fmtTime(v.duration)}) — friends can watch without downloading!`, null, true);
  }

  async function startScreenShare() {
    $('screenWarn').hidden = true;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      $('screenWarn').hidden = false;
      $('screenWarn').textContent = 'Screen/Tab sharing requires HTTPS (or localhost) in Chrome, Edge, or Firefox desktop.';
      return;
    }

    let media;
    try {
      media = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: true
      });
    } catch (err) {
      if (err?.name !== 'NotAllowedError') {
        $('screenWarn').hidden = false;
        $('screenWarn').textContent = `Could not start screen share: ${err.message}`;
      }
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
    v.srcObject = media;
    v.muted = true; // Avoid local audio feedback echo when sharing a tab.
    v.playsInline = true;
    v.autoplay = true;
    $('screen').append(v);
    player = v;
    outboundVideoEl = v;
    v.play().catch(() => {});

    const videoTrack = media.getVideoTracks()[0];
    const hasAudio = media.getAudioTracks().length > 0;
    const title = videoTrack?.label || 'Shared Tab';
    if (!hasAudio) {
      $('screenWarn').hidden = false;
      $('screenWarn').textContent = 'No audio track detected. To share movie sound, stop and re-share a browser Tab with "Also share tab audio" checked.';
    }

    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        if (mode === 'stream-host' && outboundMode === 'screen') {
          stopStreaming(true);
        }
      });
    }

    updateHostButtons();
    setStageBadge(`Sharing: ${title}`);
    setSyncPill('Live share', 'live', true);

    send({ t: 'stream-start', mode: 'screen', title, duration: 0 });
    for (const p of peers) {
      if (p.id !== myId) hostCreateOffer(p.id);
    }
  }

  // ---------- WebRTC P2P Streaming (Viewer) ----------

  function prepareViewerStage(streamInfo) {
    if (!streamInfo || streamInfo.hostId === myId) return;
    if (mode === 'stream-host') stopStreaming(false);

    clearStage();
    sharedUrl = null;
    mode = 'stream-viewer';
    activeStream = streamInfo;
    viewerTelemetry = {
      playing: false,
      time: 0,
      duration: streamInfo.duration || 0,
      rate: 1,
      at: Date.now()
    };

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

    setStageBadge(`🔴 ${streamInfo.hostName}: ${streamInfo.title}`);
    setSyncPill('Connecting P2P…', 'warn', true);

    $('remoteControls').hidden = false;
    const seekable = !!streamInfo.canSeek;
    $('remoteSeekRow').hidden = !seekable;
    $('remotePlayControls').hidden = !seekable;
    $('rMute').textContent = v.muted ? 'Unmute' : 'Mute';

    updateHostButtons();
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
    if ([0.5, 0.75, 1, 1.25, 1.5, 2].includes(t.rate)) {
      $('rRate').value = String(t.rate);
    }
  }

  async function viewerHandleOffer(fromId, sdp) {
    if (!activeStream || activeStream.hostId !== fromId) return;
    if (mode !== 'stream-viewer' || !viewerVideoEl) prepareViewerStage(activeStream);

    closeViewerPC();
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    viewerPC = pc;
    const inbound = new MediaStream();

    pc.ontrack = e => {
      // Add a small jitter buffer target so minor mobile network dips play smoothly with zero stutter.
      try {
        if (e.receiver) {
          if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 300;
          if ('playoutDelayHint' in e.receiver) e.receiver.playoutDelayHint = 0.25;
        }
      } catch {}

      if (e.streams && e.streams[0]) {
        viewerVideoEl.srcObject = e.streams[0];
      } else {
        inbound.addTrack(e.track);
        viewerVideoEl.srcObject = inbound;
      }
      applyMovieBoost(viewerVideoEl);
      // Try unmuted autoplay first; if mobile blocks it, auto-play muted so video starts immediately.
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
      if (e.candidate) {
        send({ t: 'signal', to: fromId, data: { type: 'ice', candidate: e.candidate } });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc !== viewerPC) return;
      if (pc.connectionState === 'connected') {
        setSyncPill('Live P2P', 'live', true);
      } else if (pc.connectionState === 'connecting') {
        setSyncPill('Connecting P2P…', 'warn', true);
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        setSyncPill('Stream stalled — click Retry', 'bad', true);
      }
    };

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      while (viewerPendingIce.length) {
        const c = viewerPendingIce.shift();
        await pc.addIceCandidate(c).catch(() => {});
      }
      const answer = await pc.createAnswer();
      const tunedAnswer = { type: answer.type, sdp: tuneSdpForMedia(answer.sdp, getQualityPreset()) };
      await pc.setLocalDescription(tunedAnswer);
      send({ t: 'signal', to: fromId, data: { type: 'answer', sdp: pc.localDescription } });
    } catch (err) {
      console.error('Answer failed:', err);
      setSyncPill('P2P failed — click Retry', 'bad', true);
    }
  }

  // ---------- Built-in WebRTC Voice Chat ----------

  function closeVoicePeer(peerId) {
    const entry = voicePCs.get(peerId);
    if (!entry) return;
    try { entry.pc.close(); } catch {}
    if (entry.audioEl) entry.audioEl.remove();
    voicePCs.delete(peerId);
  }

  function leaveVoice() {
    if (!inVoice && !voiceStream) return;
    inVoice = false;
    voiceMuted = false;
    for (const id of [...voicePCs.keys()]) closeVoicePeer(id);
    if (voiceStream) {
      for (const track of voiceStream.getTracks()) {
        try { track.stop(); } catch {}
      }
      voiceStream = null;
    }
    send({ t: 'voice-state', inVoice: false, muted: false });
    $('voiceJoinBtn').textContent = '🎙 Join Voice';
    $('voiceJoinBtn').classList.add('primary');
    $('voiceJoinBtn').classList.remove('danger');
    $('voiceMuteBtn').hidden = true;
    $('voiceVolWrap').hidden = true;
    $('voiceStatus').textContent = 'Talk inside the room—no muffled external call';
  }

  async function toggleVoiceChat() {
    if (inVoice) {
      leaveVoice();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Microphone requires HTTPS (or localhost).');
      return;
    }
    try {
      // Request clean speech capture while leaving movie media playback untouched.
      voiceStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false
        }
      });
    } catch (err) {
      toast(err?.name === 'NotAllowedError' ? 'Mic permission denied.' : `Mic error: ${err.message}`);
      return;
    }

    inVoice = true;
    voiceMuted = false;
    $('voiceJoinBtn').textContent = 'Leave Voice';
    $('voiceJoinBtn').classList.remove('primary');
    $('voiceJoinBtn').classList.add('danger');
    $('voiceMuteBtn').hidden = false;
    $('voiceMuteBtn').textContent = 'Mute Mic';
    $('voiceMuteBtn').classList.remove('active');
    $('voiceVolWrap').hidden = false;
    $('voiceStatus').textContent = 'Connected to room voice';

    send({ t: 'voice-state', inVoice: true, muted: false });
    // Connect to any peers already in voice (lower ID offers to avoid SDP glare).
    for (const p of peers) {
      if (p.id !== myId && p.inVoice) {
        maybeCreateVoicePC(p.id, myId < p.id);
      }
    }
  }

  async function maybeCreateVoicePC(targetId, isOfferer) {
    if (!inVoice || !voiceStream || targetId === myId) return;
    if (voicePCs.has(targetId) && isOfferer) return;

    closeVoicePeer(targetId);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = Number($('voiceVol').value) || 0.85;
    $('audioSink').append(audioEl);

    const entry = { pc, pendingIce: [], audioEl };
    voicePCs.set(targetId, entry);

    for (const track of voiceStream.getTracks()) {
      pc.addTrack(track, voiceStream);
    }

    pc.ontrack = e => {
      audioEl.srcObject = e.streams[0] || new MediaStream([e.track]);
      audioEl.play().catch(() => {});
    };

    pc.onicecandidate = e => {
      if (e.candidate) {
        send({ t: 'voice-signal', to: targetId, data: { type: 'ice', candidate: e.candidate } });
      }
    };

    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) {
        const cur = voicePCs.get(targetId);
        if (cur?.pc === pc) closeVoicePeer(targetId);
      }
    };

    if (isOfferer) {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send({ t: 'voice-signal', to: targetId, data: { type: 'offer', sdp: pc.localDescription } });
      } catch (err) {
        console.error('Voice offer failed:', err);
      }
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
        while (entry.pendingIce.length) {
          const c = entry.pendingIce.shift();
          await entry.pc.addIceCandidate(c).catch(() => {});
        }
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        send({ t: 'voice-signal', to: from, data: { type: 'answer', sdp: entry.pc.localDescription } });
      } catch (err) {
        console.error('Voice answer failed:', err);
      }
      return;
    }

    const entry = voicePCs.get(from);
    if (!entry) return;

    if (data.type === 'answer') {
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.pendingIce.length) {
          const c = entry.pendingIce.shift();
          await entry.pc.addIceCandidate(c).catch(() => {});
        }
      } catch {}
      return;
    }

    if (data.type === 'ice' && data.candidate) {
      const cand = new RTCIceCandidate(data.candidate);
      if (entry.pc.remoteDescription) {
        entry.pc.addIceCandidate(cand).catch(() => {});
      } else {
        entry.pendingIce.push(cand);
      }
    }
  }

  async function handleSignal(msg) {
    const { from, data } = msg;
    if (!from || !data) return;

    if (data.type === 'offer') {
      await viewerHandleOffer(from, data.sdp);
      return;
    }

    if (data.type === 'answer' && mode === 'stream-host') {
      const entry = hostPCs.get(from);
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        while (entry.pendingIce.length) {
          const c = entry.pendingIce.shift();
          await entry.pc.addIceCandidate(c).catch(() => {});
        }
      } catch (err) {
        console.error('setRemoteDescription(answer) failed:', err);
      }
      return;
    }

    if (data.type === 'ice' && data.candidate) {
      const cand = new RTCIceCandidate(data.candidate);
      if (mode === 'stream-host') {
        const entry = hostPCs.get(from);
        if (!entry) return;
        if (entry.pc.remoteDescription) {
          entry.pc.addIceCandidate(cand).catch(() => {});
        } else {
          entry.pendingIce.push(cand);
        }
      } else if (viewerPC && activeStream?.hostId === from) {
        if (viewerPC.remoteDescription) {
          viewerPC.addIceCandidate(cand).catch(() => {});
        } else {
          viewerPendingIce.push(cand);
        }
      }
    }
  }

  // ---------- WebSocket Connection ----------

  function connect() {
    if (intentionallyLeft) return;
    clearTimeout(reconnectTimer);
    if (ws) {
      const old = ws;
      ws = null;
      // Detach handlers BEFORE closing so the old socket never triggers a duplicate reconnect storm!
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch {}
    }

    setConnStatus('warn', 'Connecting…');
    const wsUrl = location.origin.replace(/^http/, 'ws');
    const localWs = new WebSocket(wsUrl);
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
      let m;
      try { m = JSON.parse(e.data); } catch { return; }

      switch (m.t) {
        case 'welcome':
          myId = m.id;
          peers = Array.isArray(m.peers) ? m.peers : [];
          activeStream = m.stream || null;
          renderPeers();
          if (activeStream && activeStream.hostId !== myId) {
            if (mode !== 'stream-viewer' || !viewerPC) {
              prepareViewerStage(activeStream);
              send({ t: 'stream-request' });
            }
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
          if (m.by && m.from !== myId) addLog(`${m.by} loaded a video link`, null, true);
          openSharedUrl(m.url, m.meta);
          break;

        case 'video-clear':
          sharedUrl = null;
          break;

        case 'stream-start':
          activeStream = m.stream;
          if (activeStream && activeStream.hostId !== myId) {
            prepareViewerStage(activeStream);
            send({ t: 'stream-request' });
          }
          break;

        case 'stream-stop':
          activeStream = null;
          if (mode === 'stream-viewer') {
            closeViewerPC();
            showEmptyStage();
            if (m.reason) toast(m.reason);
          }
          break;

        case 'stream-status':
          if (mode === 'stream-viewer' && activeStream?.hostId === m.hostId) {
            viewerTelemetry = {
              playing: !!m.playing,
              time: m.time || 0,
              duration: m.duration || viewerTelemetry.duration || 0,
              rate: m.rate || 1,
              at: Date.now()
            };
            updateViewerTelemetryUI();
          }
          break;

        case 'stream-request':
          if (mode === 'stream-host' && m.from) {
            hostCreateOffer(m.from);
          }
          break;

        case 'host-ctl':
          applyHostCtl(m);
          break;

        case 'signal':
          handleSignal(m);
          break;

        case 'voice-joined':
          if (inVoice && m.from && m.from !== myId) {
            maybeCreateVoicePC(m.from, myId < m.from);
          }
          addLog(`${m.byName || 'Friend'} joined voice chat`, null, true);
          break;

        case 'voice-left':
          if (m.from) closeVoicePeer(m.from);
          break;

        case 'voice-signal':
          handleVoiceSignal(m);
          break;

        case 'peer-status':
          if (m.status === 'ad') {
            if (m.active) {
              showStageHud(`📢 ${m.byName || 'Friend'} has an ad`);
              if ($('autoPauseAd')?.checked && player && !player.paused && (mode === 'link' || mode === 'local-sync')) {
                pausedByAd = true;
                player.pause?.();
                toast(`Paused while ${m.byName || 'friend'} finishes an ad`);
              }
            } else {
              showStageHud(`${m.byName || 'Friend'} finished the ad`);
              if (pausedByAd && player && player.paused && (mode === 'link' || mode === 'local-sync')) {
                pausedByAd = false;
                player.play?.().catch(() => {});
              }
            }
          } else if (m.status === 'buffering') {
            if (m.active) showStageHud(`⏳ ${m.byName || 'Friend'} is buffering…`);
            else showStageHud(`${m.byName || 'Friend'} caught up`);
          }
          break;

        case 'pong':
          sync?.receive(m);
          break;

        case 'state':
          if (m.by && m.by !== myId && m.byName) {
            const jumped = lastShownState && Math.abs((m.time || 0) - (lastShownState.time || 0)) > 2.2;
            if (!m.playing) showStageHud(`⏸ ${m.byName} paused at ${fmtTime(m.time)}`);
            else if (jumped) showStageHud(`⏩ ${m.byName} skipped to ${fmtTime(m.time)}`);
            else showStageHud(`▶ ${m.byName} played at ${fmtTime(m.time)}`);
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
      const delay = Math.min(8000, 1500 * Math.pow(1.5, reconnectAttempts++));
      reconnectTimer = setTimeout(connect, delay);
    };
  }

  function joinRoom() {
    myName = $('name').value.trim() || 'Guest';
    safeStorageSet(localStorage, 'wp_name', myName);

    roomCode = $('code').value.trim() || Math.random().toString(36).slice(2, 8);
    safeStorageSet(localStorage, 'wp_last_room', roomCode);
    history.replaceState(null, '', `?room=${encodeURIComponent(roomCode)}`);

    intentionallyLeft = false;
    reconnectAttempts = 0;
    myReady = false;
    $('readyBtn').classList.remove('active');
    $('readyBtn').textContent = 'Ready?';
    $('roomCode').textContent = roomCode;
    $('lobby').hidden = true;
    $('room').hidden = false;
    $('log').replaceChildren();
    $('unreadBadge').hidden = true;
    $('matchBanner').hidden = true;
    $('fileInfo').hidden = true;
    lastSysText = '';
    lastShownState = null;
    updateExtInfo();
    awake();

    // Honest browser capability detection for Share Tab
    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) {
      $('shareScreen').disabled = true;
      $('screenWarn').hidden = false;
      $('screenWarn').textContent = IS_MOBILE
        ? 'Screen / Tab sharing is not supported by mobile browsers (Android Chrome or iOS Safari). On mobile, use the Watch Party Android APK (Actions → Build APK) to sync Cinejoy directly, or share a tab from a laptop.'
        : 'Screen / Tab sharing requires HTTPS (or localhost) in Chrome, Edge, or Firefox desktop.';
    }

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
    sync?.stop();
    sync = null;
    if (ws) {
      const old = ws;
      ws = null;
      old.onopen = old.onmessage = old.onerror = old.onclose = null;
      try { old.close(); } catch {}
    }
    sharedUrl = null;
    activeStream = null;
    peers = [];
    myId = null;
    $('room').hidden = true;
    $('lobby').hidden = false;
    history.replaceState(null, '', location.pathname);
  }

  // ---------- UI Wiring ----------

  $('name').value = safeStorageGet(localStorage, 'wp_name');
  $('code').value = new URLSearchParams(location.search).get('room') || '';

  const lastRoom = safeStorageGet(localStorage, 'wp_last_room');
  if (lastRoom && !$('code').value) {
    $('rejoinBtn').hidden = false;
    $('rejoinLabel').textContent = `Rejoin recent room: ${lastRoom}`;
    $('rejoinBtn').onclick = () => {
      $('code').value = lastRoom;
      joinRoom();
    };
  }

  $('join').onclick = joinRoom;
  $('code').onkeydown = e => { if (e.key === 'Enter') joinRoom(); };
  $('name').onkeydown = e => { if (e.key === 'Enter') $('code').focus(); };
  $('leave').onclick = leaveRoom;

  $('roomBadge').onclick = () => copyText(location.href, 'Invite link copied!');
  $('invite').onclick = () => copyText(location.href, 'Invite link copied!');
  $('copyServer').onclick = () => copyText(location.origin, 'Server URL copied!');
  $('copyRoom').onclick = () => copyText(roomCode, 'Room code copied!');
  $('copyInviteExt').onclick = () => copyText(`${location.origin}/?room=${encodeURIComponent(roomCode)}`, 'Invite link copied!');

  $('readyBtn').onclick = () => {
    myReady = !myReady;
    $('readyBtn').classList.toggle('active', myReady);
    $('readyBtn').textContent = myReady ? 'Ready ✓' : 'Ready?';
    send({ t: 'ready', ready: myReady });
    if (myReady) toast('Marked ready for movie night!');
  };

  $('theaterBtn').onclick = () => {
    const on = $('room').classList.toggle('theater');
    $('theaterBtn').classList.toggle('active', on);
    $('theaterBtn').textContent = on ? 'Exit theater' : 'Theater';
  };

  $('unreadBadge').onclick = () => {
    $('log').scrollTop = $('log').scrollHeight;
    $('unreadBadge').hidden = true;
  };
  $('log').addEventListener('scroll', () => {
    const log = $('log');
    if (log.scrollHeight - log.scrollTop - log.clientHeight < 48) {
      $('unreadBadge').hidden = true;
    }
  });

  // Subtitle loader (.srt -> WebVTT or native .vtt)
  $('subFile').onchange = async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const raw = await f.text();
      const vtt = /\.srt$/i.test(f.name) ? srtToVtt(raw) : raw;
      revokeSubUrl();
      currentSubUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
      if (player instanceof HTMLVideoElement) {
        attachSubtitleTrack(player, currentSubUrl, f.name);
        toast(`Subtitles loaded: ${f.name}`);
      } else {
        toast('Subtitles saved — they will attach when you load a local movie!');
      }
    } catch {
      toast('Could not read subtitle file.');
    }
  };

  // Voice Chat & Movie Loudness Boost controls
  $('voiceJoinBtn').onclick = toggleVoiceChat;
  $('voiceMuteBtn').onclick = () => {
    if (!voiceStream) return;
    voiceMuted = !voiceMuted;
    for (const track of voiceStream.getAudioTracks()) track.enabled = !voiceMuted;
    $('voiceMuteBtn').textContent = voiceMuted ? 'Unmute Mic' : 'Mute Mic';
    $('voiceMuteBtn').classList.toggle('active', voiceMuted);
    send({ t: 'voice-state', inVoice: true, muted: voiceMuted });
  };
  $('voiceVol').oninput = () => {
    const vol = Number($('voiceVol').value);
    for (const entry of voicePCs.values()) {
      if (entry.audioEl) entry.audioEl.volume = vol;
    }
  };
  $('movieBoost').oninput = () => {
    movieGainLevel = Number($('movieBoost').value) || 1;
    $('movieBoostVal').textContent = `${Math.round(movieGainLevel * 100)}%`;
    if (player instanceof HTMLVideoElement) applyMovieBoost(player);
  };

  // Live bitrate update when host switches quality during an active stream
  $('streamQuality').onchange = () => {
    const preset = getQualityPreset();
    for (const entry of hostPCs.values()) applyVideoQuality(entry.pc);
    toast(`Stream preset: ${preset.label}`);
  };

  // Tabs
  document.querySelectorAll('.tab').forEach(btn => {
    btn.onclick = () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-body').forEach(panel => {
        panel.hidden = panel.id !== `tab-${target}`;
      });
    };
  });

  // File picker (stream P2P OR direct local sync)
  $('file').onchange = e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    $('fileWarn').hidden = true;

    if ($('streamFileToggle').checked) {
      startLocalFileStream(f).catch(() => {});
    } else {
      if (sharedUrl) send({ t: 'video-clear' });
      sharedUrl = null;
      $('fileInfo').hidden = false;
      $('fileInfo').textContent = `Loaded (lossless): ${f.name}`;
      playDirectOrHls(null, false, v => {
        const dur = Number.isFinite(v.duration) ? v.duration : 0;
        send({ t: 'file-info', duration: dur });
        send({ t: 'chat', text: `loaded local copy: ${f.name} (${fmtTime(dur)})` });
      }, true, f);
    }
  };

  $('stopStreamFile').onclick = () => stopStreaming(true);
  $('shareScreen').onclick = startScreenShare;
  $('stopStreamScreen').onclick = () => stopStreaming(true);

  // Load link
  function loadLinkFromInput() {
    const warn = $('linkWarn');
    warn.hidden = true;
    const url = $('url').value.trim();
    if (!/^https?:\/\//i.test(url)) {
      warn.hidden = false;
      warn.textContent = 'Enter a valid http:// or https:// video link.';
      return;
    }

    const isYt = !!extractYouTubeId(url);
    const isDirect = /\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url);
    if (!isYt && !isDirect) {
      warn.hidden = false;
      warn.textContent = 'That looks like a webpage, not a direct video link. For sites like Cinejoy, use the "Share Tab / Cinejoy" tab (no extension) or the Chrome extension!';
    }
    send({ t: 'video', url });
  }
  $('load').onclick = loadLinkFromInput;
  $('url').onkeydown = e => { if (e.key === 'Enter') loadLinkFromInput(); };

  // Tap overlay for blocked autoplay
  $('tapBtn').onclick = () => {
    $('tapOverlay').hidden = true;
    if (mode === 'stream-viewer' && viewerVideoEl) {
      viewerVideoEl.play().catch(() => { $('tapOverlay').hidden = false; });
    } else if (player) {
      player.play?.().then(() => sync?.resync()).catch(() => { $('tapOverlay').hidden = false; });
    }
  };

  // Viewer remote controls (send commands to the stream host)
  $('rToggle').onclick = () => send({ t: 'host-ctl', action: 'toggle' });
  $('rBack').onclick = () => send({ t: 'host-ctl', action: 'seekBy', value: -10 });
  $('rFwd').onclick = () => send({ t: 'host-ctl', action: 'seekBy', value: 10 });
  $('rRate').onchange = () => send({ t: 'host-ctl', action: 'rate', value: Number($('rRate').value) });
  $('remoteSeek').oninput = () => { isSeekingSlider = true; };
  $('remoteSeek').onchange = () => {
    isSeekingSlider = false;
    send({ t: 'host-ctl', action: 'seek', value: Number($('remoteSeek').value) });
  };
  $('rMute').onclick = () => {
    if (!viewerVideoEl) return;
    viewerVideoEl.muted = !viewerVideoEl.muted;
    $('rMute').textContent = viewerVideoEl.muted ? 'Unmute' : 'Mute';
  };
  $('rVol').oninput = () => {
    if (!viewerVideoEl) return;
    viewerVideoEl.volume = Number($('rVol').value);
    if (viewerVideoEl.volume > 0 && viewerVideoEl.muted) {
      viewerVideoEl.muted = false;
      $('rMute').textContent = 'Mute';
    }
  };
  $('rFull').onclick = () => {
    const el = $('screenWrap');
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.() || viewerVideoEl?.webkitEnterFullscreen?.();
  };
  $('rReconnect').onclick = () => {
    if (activeStream) {
      setSyncPill('Reconnecting P2P…', 'warn', true);
      send({ t: 'stream-request' });
    }
  };

  // Chat + reactions
  function sendChat() {
    const text = $('msg').value.trim();
    if (!text) return;
    send({ t: 'chat', text });
    $('msg').value = '';
  }
  $('say').onclick = sendChat;
  $('msg').onkeydown = e => { if (e.key === 'Enter') sendChat(); };

  for (const r of REACTION_EMOJIS) {
    const b = document.createElement('button');
    b.textContent = r;
    b.onclick = () => send({ t: 'chat', text: r });
    $('reacts').append(b);
  }

  // Desktop keyboard shortcuts (ignored while typing inside an input/select)
  document.addEventListener('keydown', e => {
    if ($('room').hidden) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'toggle' });
      else if (player) { player.paused ? player.play?.() : player.pause?.(); }
    } else if (e.key === 'ArrowLeft') {
      if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: -10 });
      else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.max(0, player.currentTime - 10);
    } else if (e.key === 'ArrowRight') {
      if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: 10 });
      else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.min(player.duration || Infinity, player.currentTime + 10);
    } else if (e.key.toLowerCase() === 'm') {
      if (mode === 'stream-viewer') $('rMute').click();
      else if (player instanceof HTMLVideoElement) { player.muted = !player.muted; toast(player.muted ? 'Muted' : 'Unmuted'); }
    } else if (e.key.toLowerCase() === 'f') {
      const el = $('screenWrap');
      if (document.fullscreenElement) document.exitFullscreen?.();
      else el.requestFullscreen?.();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('room').hidden) {
      awake();
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        connect();
      } else {
        sync?.ping();
        if (mode === 'link' || mode === 'local-sync') sync?.resync();
      }
    }
  });
})();
