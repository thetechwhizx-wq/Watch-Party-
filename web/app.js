(() => {
  const $ = id => document.getElementById(id);

  const ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] }
  ];

  // App state
  let ws = null;
  let sync = null;
  let myId = null;
  let roomCode = '';
  let myName = '';
  let peers = [];
  let reconnectTimer = null;
  let pingTimer = null;
  let statusTimer = null;
  let ytPollTimer = null;
  let hlsInstance = null;
  let ytApiPromise = null;
  let hlsScriptPromise = null;
  let toastTimer = null;
  let intentionallyLeft = false;

  // Player state
  let player = null; // HTMLVideoElement or YT wrapper
  let sharedUrl = null;
  let currentObjectUrl = null;
  let mode = 'idle'; // 'idle' | 'link' | 'local-sync' | 'stream-host' | 'stream-viewer'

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

  function addLog(text, sender = null, isSystem = false) {
    const el = document.createElement('div');
    el.className = isSystem ? 'msg sys' : 'msg';
    if (isSystem) {
      el.textContent = text;
    } else {
      const s = document.createElement('span');
      s.className = 'sender';
      s.textContent = sender || 'Guest';
      el.append(s, document.createTextNode(text));
    }
    const log = $('log');
    log.append(el);
    log.scrollTop = log.scrollHeight;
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
    d.innerHTML = '<h2>Ready when you are</h2><p>Stream a local movie (your friend doesn\'t need to download it), share a browser tab like Cinejoy, or paste a video link below.</p>';
    $('screen').replaceChildren(d);
    setSyncPill('', 'ok', false);
  }

  function renderPeers() {
    $('peerCount').textContent = String(peers.length);
    const wrap = $('peers');
    wrap.replaceChildren();
    for (const p of peers) {
      const chip = document.createElement('span');
      chip.className = 'peer-chip';
      if (p.id === myId) chip.classList.add('me');
      if (p.streaming) chip.classList.add('host');
      const label = p.id === myId ? `${p.name} (you)` : p.name;
      chip.textContent = p.streaming ? `🔴 ${label}` : label;
      if (p.kind && p.kind !== 'web') {
        const k = document.createElement('span');
        k.className = 'peer-kind';
        k.textContent = p.kind === 'extension' ? 'ext' : 'app';
        chip.append(k);
      }
      wrap.append(chip);
    }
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

  async function playDirectOrHls(src, isHls = false, onInfo = null, isLocal = false) {
    stopStreaming(true);
    closeViewerPC();
    clearStage();
    mode = isLocal ? 'local-sync' : 'link';
    ensureSync();

    const v = document.createElement('video');
    v.controls = true;
    v.playsInline = true;
    v.preload = 'auto';
    player = v;
    $('screen').append(v);

    v.onloadedmetadata = () => onInfo?.(v);
    v.onerror = () => addLog('This video could not be played in the browser. Try an MP4 (H.264 + AAC) or stream it via Local Movie mode.', null, true);

    if (isHls && !v.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        const Hls = await loadHlsLib();
        if (player !== v) return;
        if (Hls.isSupported()) {
          hlsInstance = new Hls({ enableWorker: true });
          hlsInstance.loadSource(src);
          hlsInstance.attachMedia(v);
          hlsInstance.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) addLog(`HLS error: ${data.type} (${data.details})`, null, true);
          });
        } else {
          v.src = src;
        }
      } catch (err) {
        addLog(err.message, null, true);
        v.src = src;
      }
    } else {
      v.src = src;
    }

    sync.attach(v);
    setStageBadge(isLocal ? 'Local sync (both have file)' : (isHls ? 'Synced HLS stream' : 'Synced video link'));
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
    let lastTime = 0;
    let lastAt = Date.now();
    let quietUntil = 0;

    const fakeVideo = new EventTarget();
    const emit = n => fakeVideo.dispatchEvent(new Event(n));

    Object.defineProperties(fakeVideo, {
      paused: { get: () => !playing },
      duration: { get: () => (yt?.getDuration?.() || NaN) },
      readyState: {
        get: () => {
          const st = yt?.getPlayerState?.();
          return st === 3 ? 2 : 4;
        }
      },
      seeking: { get: () => Date.now() < quietUntil },
      currentTime: {
        get: () => (yt?.getCurrentTime?.() || 0),
        set: t => {
          quietUntil = Date.now() + 1400;
          lastTime = t;
          lastAt = Date.now();
          const st = yt?.getPlayerState?.();
          if (st === -1 || st === 5) yt.cueVideoById(videoId, t);
          else yt.seekTo(t, true);
          setTimeout(() => emit('seeked'), 350);
        }
      },
      playbackRate: {
        get: () => (yt?.getPlaybackRate?.() || 1),
        set: r => {
          const avail = yt?.getAvailablePlaybackRates?.() || [];
          if (avail.includes(r)) yt.setPlaybackRate(r);
        }
      }
    });

    fakeVideo.pause = () => yt?.pauseVideo?.();
    fakeVideo.play = () => {
      yt?.playVideo?.();
      return new Promise((ok, no) => {
        setTimeout(() => {
          const st = yt?.getPlayerState?.();
          if (st === -1 || st === 5) no({ name: 'NotAllowedError' });
          else ok();
        }, 2500);
      });
    };

    yt = new YT.Player(holder, {
      videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
      events: {
        onReady: () => {
          player = fakeVideo;
          sync.attach(fakeVideo);
          setStageBadge('Synced YouTube');
          clearInterval(ytPollTimer);
          ytPollTimer = setInterval(() => {
            if (player !== fakeVideo) return;
            const t = fakeVideo.currentTime;
            const n = Date.now();
            const jump = t - lastTime - (playing ? ((n - lastAt) / 1000) * fakeVideo.playbackRate : 0);
            if (!document.hidden && n > quietUntil && Math.abs(jump) > 1.5) emit('seeked');
            lastTime = t;
            lastAt = n;
          }, 500);
        },
        onStateChange: e => {
          if (e.data === 1) {
            playing = true;
            $('tapOverlay').hidden = true;
            emit('play');
          } else if (e.data === 2 || e.data === 0) {
            playing = false;
            emit('pause');
          }
        },
        onPlaybackRateChange: () => emit('ratechange'),
        onError: () => addLog('YouTube blocked embedding this video. Try a different video or Share Tab.', null, true)
      }
    });
  }

  function extractYouTubeId(url) {
    if (!/youtu\.?be/i.test(url)) return null;
    const m = url.match(/(?:youtu\.be\/|[?&]v=|shorts\/|live\/|embed\/)([\w-]{11})/);
    return m ? m[1] : null;
  }

  function openSharedUrl(url) {
    if (!url) return;
    if (url === sharedUrl && mode === 'link') return;
    sharedUrl = url;
    sync?.resetState();

    const ytId = extractYouTubeId(url);
    if (ytId) {
      playYouTube(ytId);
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
      pc.addTrack(track, outboundMediaStream);
    }

    pc.onicecandidate = e => {
      if (e.candidate) {
        send({ t: 'signal', to: viewerId, data: { type: 'ice', candidate: e.candidate } });
      }
    };

    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) {
        const cur = hostPCs.get(viewerId);
        if (cur?.pc === pc) hostPCs.delete(viewerId);
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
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
    v.preload = 'auto';
    if (!supportsVideoCapture(v)) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'This browser does not support video.captureStream(). Use Chrome, Edge, or Firefox on desktop to stream a local movie (your friends can still watch on any phone or browser!).';
      showEmptyStage();
      return;
    }

    currentObjectUrl = URL.createObjectURL(file);
    v.src = currentObjectUrl;
    $('screen').append(v);
    player = v;
    outboundVideoEl = v;
    mode = 'stream-host';
    outboundMode = 'file';
    updateHostButtons();
    setStageBadge(`Streaming: ${file.name}`);
    setSyncPill('Hosting P2P', 'live', true);
    $('fileInfo').textContent = file.name;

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
      if (e.streams && e.streams[0]) {
        viewerVideoEl.srcObject = e.streams[0];
      } else {
        inbound.addTrack(e.track);
        viewerVideoEl.srcObject = inbound;
      }
      viewerVideoEl.play().catch(err => {
        if (err?.name === 'NotAllowedError') {
          $('tapOverlay').hidden = false;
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
      await pc.setLocalDescription(answer);
      send({ t: 'signal', to: fromId, data: { type: 'answer', sdp: pc.localDescription } });
    } catch (err) {
      console.error('Answer failed:', err);
      setSyncPill('P2P failed — click Retry', 'bad', true);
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
      try { ws.close(); } catch {}
    }

    setConnStatus('warn', 'Connecting…');
    const wsUrl = location.origin.replace(/^http/, 'ws');
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      setConnStatus('ok', 'Connected');
      send({ t: 'join', room: roomCode, name: myName, kind: 'web' });
      ensureSync().ping();
    };

    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }

      switch (m.t) {
        case 'welcome':
          myId = m.id;
          peers = Array.isArray(m.peers) ? m.peers : [];
          activeStream = m.stream || null;
          renderPeers();
          if (activeStream && activeStream.hostId !== myId) {
            prepareViewerStage(activeStream);
            send({ t: 'stream-request' });
          } else if (m.video) {
            openSharedUrl(m.video);
          }
          if (m.state) sync?.receive(m.state);
          break;

        case 'peers':
          peers = Array.isArray(m.peers) ? m.peers : [];
          if (m.stream) activeStream = m.stream;
          renderPeers();
          break;

        case 'chat':
          addLog(m.text, m.name, !!m.system || m.name === '•');
          break;

        case 'video':
          activeStream = null;
          if (m.by && m.from !== myId) addLog(`${m.by} loaded a video link`, null, true);
          openSharedUrl(m.url);
          break;

        case 'video-clear':
          sharedUrl = null;
          sync?.resetState();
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

        case 'pong':
        case 'state':
          sync?.receive(m);
          break;
      }
    };

    ws.onclose = () => {
      if (intentionallyLeft) return;
      setConnStatus('bad', 'Reconnecting…');
      reconnectTimer = setTimeout(connect, 2000);
    };
  }

  function joinRoom() {
    myName = $('name').value.trim() || 'Guest';
    localStorage.setItem('wp_name', myName);

    roomCode = $('code').value.trim() || Math.random().toString(36).slice(2, 8);
    history.replaceState(null, '', `?room=${encodeURIComponent(roomCode)}`);

    intentionallyLeft = false;
    $('roomCode').textContent = roomCode;
    $('lobby').hidden = true;
    $('room').hidden = false;
    $('log').replaceChildren();
    updateExtInfo();
    awake();

    // Browser capability hints
    if (!navigator.mediaDevices?.getDisplayMedia) {
      $('screenWarn').hidden = false;
      $('screenWarn').textContent = 'Screen/Tab sharing requires HTTPS (or localhost) in a desktop browser.';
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
    closeViewerPC();
    clearStage();
    sync?.stop();
    sync = null;
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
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

  $('name').value = localStorage.getItem('wp_name') || '';
  $('code').value = new URLSearchParams(location.search).get('room') || '';

  $('join').onclick = joinRoom;
  $('code').onkeydown = e => { if (e.key === 'Enter') joinRoom(); };
  $('name').onkeydown = e => { if (e.key === 'Enter') $('code').focus(); };
  $('leave').onclick = leaveRoom;

  $('invite').onclick = () => copyText(location.href, 'Invite link copied!');
  $('copyServer').onclick = () => copyText(location.origin, 'Server URL copied!');
  $('copyRoom').onclick = () => copyText(roomCode, 'Room code copied!');
  $('copyInviteExt').onclick = () => copyText(`${location.origin}/?room=${encodeURIComponent(roomCode)}`, 'Invite link copied!');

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
      stopStreaming(true);
      closeViewerPC();
      sharedUrl = null;
      send({ t: 'video-clear' });
      revokeObjectUrl();
      currentObjectUrl = URL.createObjectURL(f);
      $('fileInfo').textContent = `${f.name} (local copy)`;
      playDirectOrHls(currentObjectUrl, false, v => {
        send({ t: 'chat', text: `loaded local copy: ${f.name} (${fmtTime(v.duration)})` });
      }, true);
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

  for (const r of ['😂', '❤️', '😭', '🔥', '😮', '👏']) {
    const b = document.createElement('button');
    b.textContent = r;
    b.onclick = () => send({ t: 'chat', text: r });
    $('reacts').append(b);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !$('room').hidden) {
      awake();
      sync?.ping();
      if (mode === 'link' || mode === 'local-sync') sync?.resync();
    }
  });
})();
