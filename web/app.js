(() => {
  const $ = id => document.getElementById(id);

  const DEFAULT_ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] }
  ];
  let iceServers = DEFAULT_ICE;

  const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const REACTIONS = ['😂', '❤️', '😭', '🔥', '😮', '👏'];
  const AVATARS = ['🍿', '🎬', '🎧', '🦊', '🦉', '🐱', '🚀', '🌙', '🎮', '🔥'];
  const STATUS_LABELS = { none: 'Online', eating: '🍿 Eating', headphones: '🎧 Focused', brb: '⏸ BRB', hyped: '🔥 Hyped' };
  const QUALITY_ORDER = ['ultra', 'high', 'balanced', 'smooth'];
  const PRESETS = {
    smooth: { maxBitrate: 900000, startBitrateKbps: 600, maxFps: 24, scaleDown: 1.5, degradation: 'maintain-framerate', label: 'Smooth (0.9 Mbps · 24fps)' },
    balanced: { maxBitrate: 1800000, startBitrateKbps: 1200, maxFps: 30, scaleDown: 1.25, degradation: 'maintain-framerate', label: 'Balanced (1.8 Mbps · 30fps)' },
    high: { maxBitrate: 3600000, startBitrateKbps: 2200, maxFps: 30, scaleDown: 1, degradation: 'maintain-framerate', label: 'High (3.6 Mbps · 30fps)' },
    ultra: { maxBitrate: 6000000, startBitrateKbps: 3500, maxFps: 30, scaleDown: 1, degradation: 'maintain-resolution', label: 'Ultra (6.0 Mbps · 30fps)' }
  };
  const BINGO_PACKS = {
    action: ['Jump scare', 'Plot twist', 'Slow-mo walk', 'Phone dies', 'Villain speech', 'One-liner', 'Car chase', 'Fake-out death', 'Big explosion'],
    horror: ['Split up', 'Door creaks', 'Flicker light', 'Mirror scare', 'Basement trip', 'No cell signal', 'Creepy kid', 'False alarm', 'Still alive!'],
    romcom: ['Airport run', 'Coffee spill', 'Rain kiss', 'Fake dating', 'Best friend talk', 'Misheard line', 'Glow-up scene', 'Awkward toast', 'Happy ending']
  };
  const MOVIE_PRESETS = {
    normal: { hp: 10, bass: 0, presence: 0, threshold: -10, ratio: 1, knee: 0, makeup: 1 },
    loud: { hp: 90, bass: 1.5, presence: 4.5, threshold: -24, ratio: 4, knee: 24, makeup: 1.35 },
    night: { hp: 110, bass: 0, presence: 5.5, threshold: -34, ratio: 8, knee: 30, makeup: 1.6 },
    cinema: { hp: 28, bass: 5.0, presence: 3.0, threshold: -20, ratio: 3, knee: 20, makeup: 1.25 }
  };

  const safeGet = (s, k) => { try { return s.getItem(k) || ''; } catch { return ''; } };
  const safeSet = (s, k, v) => { try { s.setItem(k, v); } catch {} };
  const CLIENT_ID = (() => {
    let cid = safeGet(sessionStorage, 'wp_client_id');
    if (!cid) { cid = Math.random().toString(36).slice(2) + Date.now().toString(36); safeSet(sessionStorage, 'wp_client_id', cid); }
    return cid;
  })();

  // Preserve the rich centered empty stage element so we never destroy its listeners.
  const emptyStageEl = $('emptyStage');

  // Core room state (roomCode is kept strictly internal for invite URLs/routing; users only see roomDisplayName!)
  let ws = null, sync = null, myId = null, roomCode = '', roomDisplayName = '', lobbyMode = 'create', lobbyPublicWanted = false;
  let invitedRoomId = '', myName = '', roomPassword = '', myAvatar = '🍿', myStatus = 'none';
  let myReady = false, myHandRaised = false, isHost = false, peers = [], queue = [], watchlist = [], bookmarks = [], heatmap = [];
  let roomSettings = { hostId: null, title: '', theme: 'obsidian', lockControls: false, autoPauseBuffer: false, hasPassword: false };
  let roomStats = { startedAt: Date.now(), messagesSent: 0, reactionsSent: 0, videosWatched: 0, peakPeers: 1, bookmarksCount: 0, topReactor: null, nights: 1 };
  let intentionallyLeft = false, reconnectTimer = null, reconnectAttempts = 0, wakeTimer = null;
  let pingTimer = null, statusTimer = null, statsTimer = null, ytPollTimer = null;
  let toastTimer = null, hudTimer = null, fsToastTimer = null, bufferNoticeTimer = null, countdownTimer = null;
  let skipTimerLeft = null, skipTimerRight = null, lastSavedProgressAt = 0, diagTimer = null, lastStreamDiag = '';
  let controlsIdleTimer = null, typingSentTimer = null, typingStopTimer = null;
  let localIsBuffering = false, pausedByAd = false, pausedByBuffer = false;
  let lastShownState = null, lastSysText = '', lastSysAt = 0;
  let tagCurrentTimestamp = false, pendingReply = null, pinnedMsg = null;
  let activeTab = 'chat', pendingChatUnread = 0, pendingDemoAutoStart = false;
  let currentLocalFile = null, fbRating = 5, lastDriftMs = 0;
  let activeRps = null, rpsTickTimer = null, localRpsResolveTimer = null, myRpsChoice = '', lastRpsRoundId = '';
  let myVibe = 'none', rpsScores = {}, triviaScores = {}, activeTrivia = null, triviaTickTimer = null, localTriviaTimer = null, myTriviaIdx = -1, lastTriviaId = '';
  let ratings = [], diary = [], movieRateStars = 5, picMirror = false, loopA = null, loopB = null;
  let sleepInterval = null, sleepEndsAt = 0, upNextTimer = null, upNextEndsAt = 0;
  let ambientNodes = null, ambientType = 'off', wheelAngle = 0, wheelSpinning = false, lastWheelWinner = '';
  const mutedChatPeers = new Set();
  const knownPeerIds = new Set();
  let hasInitialPeers = false;
  const typingPeers = new Map(); // id -> name
  const msgEls = new Map(); // msgId -> DOM element
  const msgDataMap = new Map(); // msgId -> message payload

  // P2P DataChannel file transfer state
  let xferPC = null, xferDC = null, xferPeerId = null, xferPendingIce = [], offeredFile = null;
  let xferRecvChunks = [], xferRecvMeta = null, xferRecvBytes = 0, xferResultBlobUrl = null;

  // Player & media state
  let player = null, sharedUrl = null, currentObjectUrl = null, currentMediaKey = '', demoInstance = null;
  let currentSubUrl = null, currentSubRawVtt = '', currentSubName = '', subOffsetSec = 0;
  let hlsInstance = null, ytApiPromise = null, hlsScriptPromise = null;
  let mode = 'idle'; // 'idle' | 'link' | 'local-sync' | 'demo' | 'stream-host' | 'stream-viewer'
  let isCustomSeeking = false;

  // WebRTC movie streaming
  let activeStream = null, outboundMediaStream = null, outboundMode = null, outboundVideoEl = null;
  const hostPCs = new Map();
  let viewerPC = null, viewerPendingIce = [], viewerVideoEl = null, viewerDiscTimer = null, viewerBufTimer = null;
  let viewerTelemetry = { playing: false, time: 0, duration: 0, rate: 1, at: 0 };
  let isSeekingSlider = false;
  let prevStatsBytes = 0, prevStatsAt = 0, prevLoss = 0, prevRecv = 0, lossStrikes = 0, healthyStrikes = 0;
  let prevFramesDropped = 0, prevNackCount = 0, hostScaleOverride = null, relayWarned = false, currentJitterTargetMs = 750;

  // Built-in WebRTC Voice + Studio Audio Chain
  let inVoice = false, voiceMuted = false, voiceDeafened = false, pttActive = false, myHeadphones = false;
  let rawMicStream = null, voiceStream = null, micSrcNode = null;
  let micGainNode = null, micDestNode = null, micAnalyser = null, micBuf = null, micGateOpen = true;
  let micFxFilter = null, micFxLow = null, micFxHigh = null, micFxDry = null, micFxWet = null, micFxRingOsc = null, micFxRingGain = null;
  let micTestActive = false, micTestGain = null;
  let voiceMasterGain = 1.5, myMicGainVal = 1.2, myMicGateVal = 8, duckRatio = 0.55;
  const voicePCs = new Map();
  const peerVolumes = new Map();
  const locallyMutedPeers = new Set();
  let vadTimer = null, activeSpeakers = new Set();
  let audioCtx = null, movieGainLevel = 1.2, isDuckingNow = false;
  const boostedEls = new WeakMap();
  const pollEls = new Map();
  const predEls = new Map();

  // Fun state
  let bingoState = Array(9).fill(false);
  let bingoPack = 'action';
  let intermissionTimer = null, ambilightTimer = null;

  // Helpers
  const fmtTime = sec => {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
  };
  const hashColor = n => { let h = 0; const s = String(n || 'G'); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return `hsl(${h} 74% 70%)`; };
  const initials = n => String(n || 'G').trim().slice(0, 2).toUpperCase();
  const clockTime = (ts = Date.now()) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const send = msg => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const getPreset = () => PRESETS[$('streamQuality')?.value] || PRESETS.balanced;
  const awake = () => navigator.wakeLock?.request('screen').catch(() => {});
  const currentVideoTime = () => {
    if (mode === 'stream-viewer') return viewerTelemetry.time || 0;
    if (player && Number.isFinite(player.currentTime)) return player.currentTime;
    return sync?.getExpectedTime?.() || 0;
  };
  const currentVideoDuration = () => {
    if (mode === 'stream-viewer') return viewerTelemetry.duration || 0;
    if (player && Number.isFinite(player.duration) && player.duration > 0) return player.duration;
    return 0;
  };

  function toast(text) {
    const el = $('toast'); el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }
  function showHud(text) {
    const el = $('stageHud'); el.textContent = text; el.hidden = false;
    clearTimeout(hudTimer); hudTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }
  function showFsToast(text) {
    if (!document.fullscreenElement) return;
    const el = $('fsChatToast'); el.textContent = text; el.hidden = false;
    clearTimeout(fsToastTimer); fsToastTimer = setTimeout(() => { el.hidden = true; }, 3800);
  }
  function spawnEmoji(emoji) {
    const el = document.createElement('span');
    el.className = 'float-emoji'; el.textContent = emoji;
    el.style.right = `${Math.round(Math.random() * 62)}px`;
    el.style.fontSize = `${24 + Math.round(Math.random() * 14)}px`;
    $('floatLayer').append(el);
    setTimeout(() => el.remove(), 2200);
  }
  function spawnConfetti() {
    const layer = $('confettiLayer'); if (!layer) return;
    const colors = ['#f5c451', '#2dd4a0', '#f43f5e', '#38bdf8', '#fb923c'];
    for (let i = 0; i < 32; i++) {
      const p = document.createElement('span'); p.className = 'confetti-piece';
      p.style.left = `${Math.random() * 100}%`;
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = `${Math.random() * 0.45}s`;
      p.style.animationDuration = `${1.4 + Math.random() * 0.9}s`;
      layer.append(p);
      setTimeout(() => p.remove(), 2600);
    }
  }
  function flashSkip(side) {
    const el = $(side === 'left' ? 'skipFlashLeft' : 'skipFlashRight');
    el.hidden = false;
    if (side === 'left') { clearTimeout(skipTimerLeft); skipTimerLeft = setTimeout(() => { el.hidden = true; }, 520); }
    else { clearTimeout(skipTimerRight); skipTimerRight = setTimeout(() => { el.hidden = true; }, 520); }
  }
  function setConn(cls, text) {
    $('connPill').className = `status-pill ${cls}`;
    $('connText').textContent = text;
    $('popConn').textContent = text;
    if (cls !== 'ok' && mode !== 'stream-host' && mode !== 'stream-viewer') $('syncPill').hidden = true;
  }
  function setSyncPill(text, cls = 'ok', show = true) {
    const p = $('syncPill'); p.hidden = !show; p.className = `status-pill ${cls}`; $('syncText').textContent = text;
  }
  function setStageBadge(text) {
    $('stageBadge').hidden = !text;
    $('stageBadge').textContent = text || '';
  }

  function applyTheme(theme) {
    const valid = ['obsidian', 'velvet', 'midnight', 'sepia'].includes(theme) ? theme : 'obsidian';
    document.documentElement.dataset.theme = valid;
    document.querySelectorAll('#themePicker .theme-swatch').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.theme === valid);
    });
  }

  function closeAllPopovers() {
    $('syncPopover').hidden = true; $('connPill').setAttribute('aria-expanded', 'false');
    $('moreMenu').hidden = true; $('moreMenuBtn').setAttribute('aria-expanded', 'false');
    $('tunePopover').hidden = true; $('ccTuneBtn').setAttribute('aria-expanded', 'false');
    if ($('avatarPopover')) { $('avatarPopover').hidden = true; $('avatarPickBtn')?.setAttribute('aria-expanded', 'false'); }
  }
  function closeAllModals() {
    $('mixerModal').hidden = true; $('mixerToggleBtn').setAttribute('aria-expanded', 'false');
    $('inviteModal').hidden = true;
    $('recapModal').hidden = true;
    $('shortcutsModal').hidden = true;
    $('feedbackModal').hidden = true;
    if ($('privacyModal')) $('privacyModal').hidden = true;
  }

  function switchTab(name) {
    activeTab = name;
    document.querySelectorAll('.rail-tab').forEach(btn => {
      const on = btn.dataset.tab === name;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('.rail-pane').forEach(pane => {
      const on = pane.id === `pane-${name}`;
      pane.classList.toggle('active', on);
      pane.hidden = !on;
    });
    if (name === 'chat') { pendingChatUnread = 0; $('tabChatBadge').hidden = true; $('log').scrollTop = $('log').scrollHeight; }
    if (name === 'queue') { $('tabQueueBadge').hidden = true; }
    if (name === 'play') { renderBingo(); }
  }

  async function refreshIce() {
    try {
      const r = await fetch('/api/ice', { cache: 'no-store' });
      if (r.ok) { const d = await r.json(); if (Array.isArray(d.iceServers) && d.iceServers.length) iceServers = d.iceServers; }
    } catch {}
  }

  async function fetchOembed(url) {
    try {
      const r = await fetch(`/api/oembed?url=${encodeURIComponent(url)}`);
      if (r.ok) return await r.json();
    } catch {}
    return null;
  }

  async function fetchRoomPreview(code) {
    const cleanCode = String(code || '').trim();
    const box = $('lobbyPreview');
    if (!cleanCode) { box.hidden = true; return; }
    try {
      const r = await fetch(`/api/room/${encodeURIComponent(cleanCode)}`, { cache: 'no-store' });
      if (!r.ok) { box.hidden = true; return; }
      const d = await r.json();
      if (!d.exists) { box.hidden = true; return; }
      box.hidden = false;
      $('previewStatus').textContent = d.active ? `${d.peers} watching now` : 'Saved room';
      $('previewLock').hidden = !d.hasPassword;
      $('previewTitle').textContent = d.title || 'Screening Room';
      const bits = [];
      if (d.videoTitle) bits.push(`Now playing: ${d.videoTitle}`);
      if (d.nights > 1) bits.push(`Night #${d.nights}`);
      if (d.lockControls) bits.push('Host controls');
      $('previewMeta').textContent = bits.join(' · ') || 'Ready to start screening together.';
      if (invitedRoomId && $('roomName') && !document.activeElement?.isSameNode?.($('roomName'))) {
        $('roomName').value = d.title || '';
      }
    } catch {
      box.hidden = true;
    }
  }

  // ---------- Stage Sheets & Controls ----------

  function showView(view = 'empty') {
    $('linkDrawer').hidden = view !== 'link';
    $('siteDrawer').hidden = view !== 'site';
  }

  function updateActiveControls() {
    const hostFile = mode === 'stream-host' && outboundMode === 'file';
    const hostScreen = mode === 'stream-host' && outboundMode === 'screen';
    const isLocal = mode === 'local-sync';
    const isDemo = mode === 'demo';
    const isIdle = mode === 'idle';
    $('stopStreamFile').hidden = !hostFile;
    $('stopStreamScreen').hidden = !hostScreen;
    $('streamQuality').hidden = !(hostFile || hostScreen);
    $('subBtnWrap').hidden = !(isLocal || hostFile);
    $('sendCopyBtn').hidden = !currentLocalFile;
    $('pipBtn').hidden = !(document.pictureInPictureEnabled && (player instanceof HTMLVideoElement));
    $('ccPipBtn').hidden = !(document.pictureInPictureEnabled && (player instanceof HTMLVideoElement));
    $('changeVideoBtn').hidden = isIdle;
    const hasSub = !!currentSubRawVtt && (isLocal || hostFile);
    $('subMinus').hidden = !hasSub;
    $('subPlus').hidden = !hasSub;
    $('subStyleBtn').hidden = !hasSub;
    if (!hasSub) $('subStyleBar').hidden = true;
    if (!hostFile && !hostScreen && mode !== 'stream-viewer') $('streamStats').hidden = true;
    $('cinemaControls').hidden = !(isLocal || isDemo || (mode === 'link' && player instanceof HTMLVideoElement));
    if (isIdle) $('fileInfo').textContent = 'No video selected';
  }

  function applyPictureFilters() {
    const target = player instanceof HTMLVideoElement ? player : demoInstance?.canvas;
    if (!target) return;
    const b = Number($('picBright').value) || 1;
    const c = Number($('picContrast').value) || 1;
    const s = Number($('picSat').value) || 1;
    const w = Number($('picWarm').value) || 0;
    const z = Number($('picZoom')?.value) || 1;
    target.style.filter = (b === 1 && c === 1 && s === 1 && w === 0)
      ? ''
      : `brightness(${b}) contrast(${c}) saturate(${s}) sepia(${w})`;
    target.style.transform = (z === 1 && !picMirror)
      ? ''
      : `scale(${z}) scaleX(${picMirror ? -1 : 1})`;
    target.style.objectFit = $('picFit').value || 'contain';
    $('picBrightVal').textContent = `${Math.round(b * 100)}%`;
    $('picContrastVal').textContent = `${Math.round(c * 100)}%`;
    $('picSatVal').textContent = `${Math.round(s * 100)}%`;
    $('picWarmVal').textContent = `${Math.round(w * 100)}%`;
    if ($('picZoomVal')) $('picZoomVal').textContent = `${Math.round(z * 100)}%`;
  }

  function renderTimelineDecorations() {
    const dur = currentVideoDuration();
    const hm = $('ccHeatmap');
    const pins = $('ccPins');
    hm.replaceChildren();
    pins.replaceChildren();
    if (!dur || !Number.isFinite(dur) || dur <= 0) return;

    // Reaction heatmap buckets (48 slices across timeline)
    if (heatmap.length) {
      const buckets = new Array(48).fill(0);
      for (const h of heatmap) {
        const idx = Math.min(47, Math.max(0, Math.floor((h.t / dur) * 48)));
        buckets[idx]++;
      }
      const max = Math.max(...buckets, 1);
      buckets.forEach((cnt, idx) => {
        if (!cnt) return;
        const bar = document.createElement('span');
        bar.className = 'hm-spike';
        bar.style.left = `${((idx + 0.5) / 48) * 100}%`;
        bar.style.height = `${Math.max(4, Math.round((cnt / max) * 16))}px`;
        hm.append(bar);
      });
    }

    // Scene bookmark pins
    for (const bm of bookmarks) {
      if (bm.time > dur + 2) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cc-pin';
      btn.style.left = `${Math.min(99, Math.max(1, (bm.time / dur) * 100))}%`;
      btn.title = `${fmtTime(bm.time)} — ${bm.note}`;
      btn.onclick = e => { e.stopPropagation(); jumpToTimestamp(bm.time); };
      pins.append(btn);
    }
  }

  function updateCinemaControlsUI() {
    if ($('cinemaControls').hidden || !player) return;
    const t = Number.isFinite(player.currentTime) ? player.currentTime : 0;
    const dur = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
    if (!isCustomSeeking && dur > 0) {
      $('ccSeek').max = String(dur);
      $('ccSeek').value = String(Math.min(dur, t));
    }
    $('ccTime').textContent = `${fmtTime(t)} / ${fmtTime(dur)}`;
    const SVG_PLAY = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7V5z"/></svg>';
    const SVG_PAUSE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.5" height="14" rx="1"/><rect x="13.5" y="5" width="4.5" height="14" rx="1"/></svg>';
    const SVG_VOL = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
    const SVG_MUTE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
    $('ccPlayBtn').innerHTML = player.paused ? SVG_PLAY : SVG_PAUSE;
    $('ccMuteBtn').innerHTML = player.muted ? SVG_MUTE : SVG_VOL;
    if (!player.muted && Number.isFinite(player.volume)) $('ccVol').value = String(player.volume);
    if ([0.5, 0.75, 1, 1.25, 1.5, 2].includes(player.playbackRate)) $('ccRate').value = String(player.playbackRate);
  }

  function wakeControls() {
    $('screenWrap').classList.remove('idle-controls');
    clearTimeout(controlsIdleTimer);
    if (player && !player.paused) {
      controlsIdleTimer = setTimeout(() => { $('screenWrap').classList.add('idle-controls'); }, 2800);
    }
  }

  function jumpToTimestamp(sec) {
    if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seek', value: sec });
    else if (player) player.currentTime = Math.max(0, Math.min(sec, currentVideoDuration() || Infinity));
    toast(`Jumped to ${fmtTime(sec)}`);
  }

  function applySubtitleStyle() {
    const size = $('subSize')?.value || '1.05em';
    const color = $('subColor')?.value || '#ffffff';
    const bg = $('subBg')?.value || 'rgba(11,13,18,0.88)';
    const font = $('subFont')?.value || 'sans-serif';
    const pos = $('subOffsetY')?.value || 'auto';
    $('subStyleTag').textContent = `#screen video::cue { font-size: ${size}; color: ${color}; background: ${bg}; font-family: ${font}; text-shadow: 0 2px 4px rgba(0,0,0,0.85); }`;
    if (player instanceof HTMLVideoElement && player.textTracks?.[0]?.cues) {
      for (const cue of player.textTracks[0].cues) {
        try { cue.line = pos === 'auto' ? 'auto' : Number(pos); } catch {}
      }
    }
  }

  function updateMediaSession(title) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: title || 'Watch Party', artist: roomSettings.title || roomDisplayName || 'Watch Party' });
      navigator.mediaSession.setActionHandler('play', () => {
        if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'play' });
        else player?.play?.().catch(() => {});
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'pause' });
        else player?.pause?.();
      });
      navigator.mediaSession.setActionHandler('seekbackward', () => {
        if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: -10 });
        else if (player) player.currentTime = Math.max(0, (player.currentTime || 0) - 10);
      });
      navigator.mediaSession.setActionHandler('seekforward', () => {
        if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: 10 });
        else if (player) player.currentTime = Math.min(player.duration || Infinity, (player.currentTime || 0) + 10);
      });
    } catch {}
  }

  function togglePiP() {
    const v = player instanceof HTMLVideoElement ? player : viewerVideoEl;
    if (!v || !document.pictureInPictureEnabled) return toast('PiP is not supported on this video.');
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    else v.requestPictureInPicture().catch(() => toast('Start playing the video first to use PiP.'));
  }

  function showEmptyStage() {
    clearStage();
    mode = 'idle';
    $('screen').replaceChildren(emptyStageEl);
    setSyncPill('', 'ok', false);
    showView('empty');
    updateActiveControls();
  }

  // ---------- Built-in Interactive Demo Reel ----------
  function startDemoReel() {
    if (typeof window.createDemoReel !== 'function') return toast('Demo reel unavailable.');
    stopStreaming(true); closeViewerPC(); clearStage(); sharedUrl = null;
    mode = 'demo';
    ensureSync();
    sync.configure({ hardDrift: 0.7, pausedDrift: 0.2, softDrift: 0.2, rateStep: 0.05, allowRateAdjust: true });
    sync.setSuspended(false);
    const demo = window.createDemoReel($('screen'));
    demoInstance = demo;
    player = demo;
    demo.addEventListener('timeupdate', updateCinemaControlsUI);
    demo.addEventListener('play', () => { updateCinemaControlsUI(); wakeControls(); });
    demo.addEventListener('pause', () => { updateCinemaControlsUI(); wakeControls(); });
    demo.addEventListener('loadedmetadata', () => { updateCinemaControlsUI(); renderTimelineDecorations(); });
    sync.attach(demo);
    demo.play().catch(() => {});
    applyPictureFilters();
    setStageBadge('Demo Reel · Midnight Projection');
    $('fileInfo').textContent = 'Demo Reel · Midnight Projection';
    showView('empty');
    updateActiveControls();
    renderTimelineDecorations();
    // Auto-start subtle Ambilight so first impression feels magical
    if (!ambilightTimer && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) toggleAmbilight();
    toast('Playing interactive Demo Reel — try Reacting, Bookmarking, or Tune!');
  }

  // ---------- Resume Progress & Continue Watching Library ----------
  const HIST_KEY = 'wp_history_v2';
  function loadWatchHistory() {
    try { const arr = JSON.parse(safeGet(localStorage, HIST_KEY) || '[]'); return Array.isArray(arr) ? arr : []; } catch { return []; }
  }
  function saveWatchHistory(entry) {
    if (!entry?.key) return;
    const list = loadWatchHistory().filter(x => x.key !== entry.key);
    list.unshift({ ...entry, at: Date.now() });
    safeSet(localStorage, HIST_KEY, JSON.stringify(list.slice(0, 8)));
    renderWatchHistory();
  }
  function renderWatchHistory() {
    const sec = $('historySection'); const box = $('historyList');
    if (!sec || !box) return;
    const list = loadWatchHistory();
    sec.hidden = !list.length;
    box.replaceChildren();
    for (const h of list) {
      const row = document.createElement('div'); row.className = 'media-item';
      const meta = document.createElement('div'); meta.className = 'media-meta';
      const t = document.createElement('div'); t.className = 'media-title'; t.textContent = h.title || h.key;
      const pct = h.duration > 0 ? Math.min(100, Math.round((h.time / h.duration) * 100)) : 0;
      const sub = document.createElement('div'); sub.className = 'media-sub';
      sub.textContent = `${fmtTime(h.time)}${h.duration > 0 ? ` / ${fmtTime(h.duration)} (${pct}%)` : ''}`;
      meta.append(t, sub);
      if (pct > 0) {
        const bar = document.createElement('div'); bar.className = 'hist-bar';
        const fill = document.createElement('span'); fill.style.width = `${pct}%`; bar.append(fill); meta.append(bar);
      }
      if (h.url) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'kick-btn'; btn.textContent = '▶';
        btn.title = 'Resume video';
        btn.onclick = () => send({ t: 'video', url: h.url, meta: { title: h.title } });
        row.append(meta, btn);
      } else {
        row.append(meta);
      }
      box.append(row);
    }
  }
  function saveProgress(time, force = false) {
    if (!currentMediaKey || !Number.isFinite(time) || time < 10) return;
    const now = Date.now();
    if (!force && now - lastSavedProgressAt < 5000) return;
    lastSavedProgressAt = now;
    safeSet(localStorage, `wp_prog_${currentMediaKey}`, String(Math.floor(time)));
    const title = $('fileInfo')?.textContent || currentMediaKey;
    saveWatchHistory({
      key: currentMediaKey,
      title: title === 'No video selected' ? currentMediaKey : title,
      url: mode === 'link' && sharedUrl ? sharedUrl : '',
      time: Math.floor(time),
      duration: Math.floor(currentVideoDuration() || 0)
    });
  }
  function checkResumeBanner(key, videoEl) {
    const saved = Number(safeGet(localStorage, `wp_prog_${key}`));
    const banner = $('resumeBanner');
    if (saved > 15 && (!Number.isFinite(videoEl.duration) || saved < videoEl.duration - 20)) {
      banner.hidden = false;
      $('resumeText').textContent = `Resume where you left off (${fmtTime(saved)})?`;
      $('resumeBtn').onclick = () => { banner.hidden = true; if (player) player.currentTime = saved; };
    } else banner.hidden = true;
  }

  // ---------- Subtitles & Searchable Dialogue Cue Browser ----------
  let parsedSubCues = [];
  const srtToVtt = raw => {
    const cleaned = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n').trim();
    if (/^WEBVTT/i.test(cleaned)) return cleaned + '\n';
    const body = cleaned.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, (_, hms, ms) => `${hms.padStart(8, '0')}.${ms}`);
    return 'WEBVTT\n\n' + body + '\n';
  };
  function shiftVtt(vtt, offsetSec) {
    if (!offsetSec) return vtt;
    const toMs = (h, m, s, ms) => ((+h * 3600 + +m * 60 + +s) * 1000) + +ms;
    const fmt = total => {
      const c = Math.max(0, Math.round(total));
      return `${String(Math.floor(c / 3600000)).padStart(2, '0')}:${String(Math.floor((c % 3600000) / 60000)).padStart(2, '0')}:${String(Math.floor((c % 60000) / 1000)).padStart(2, '0')}.${String(c % 1000).padStart(3, '0')}`;
    };
    return String(vtt || '').replace(/(\d{1,2}):(\d{2}):(\d{2})\.(\d{3})/g, (_, h, m, s, ms) => fmt(toMs(h, m, s, ms) + offsetSec * 1000));
  }
  function parseVttCues(vtt) {
    const cues = [];
    const blocks = String(vtt || '').replace(/\r\n|\r/g, '\n').split(/\n{2,}/);
    const tsRe = /(\d{1,2}):(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[.,](\d{3})/;
    for (const blk of blocks) {
      const lines = blk.trim().split('\n');
      const idx = lines.findIndex(l => tsRe.test(l));
      if (idx < 0) continue;
      const m = lines[idx].match(tsRe);
      if (!m) continue;
      const start = +m[1] * 3600 + +m[2] * 60 + +m[3] + (+m[4] / 1000);
      const text = lines.slice(idx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (text) cues.push({ start, text });
    }
    return cues;
  }
  function renderSubCues() {
    const sec = $('subCueSection'); const list = $('subCueList');
    if (!sec || !list) return;
    if (!parsedSubCues.length) { sec.hidden = true; return; }
    sec.hidden = false;
    const q = ($('subCueSearch')?.value || '').trim().toLowerCase();
    const filtered = q ? parsedSubCues.filter(c => c.text.toLowerCase().includes(q)) : parsedSubCues;
    $('subCueCount').textContent = String(filtered.length);
    list.replaceChildren();
    for (const cue of filtered.slice(0, 40)) {
      const row = document.createElement('div'); row.className = 'media-item cue-item';
      const ts = document.createElement('span'); ts.className = 'ts-chip'; ts.textContent = fmtTime(cue.start);
      const txt = document.createElement('span'); txt.className = 'media-title'; txt.textContent = cue.text;
      row.append(ts, txt);
      row.onclick = () => jumpToTimestamp(cue.start);
      list.append(row);
    }
  }
  function revokeSubUrl() { if (currentSubUrl) { URL.revokeObjectURL(currentSubUrl); currentSubUrl = null; } }
  function applyCurrentSubtitles() {
    if (!currentSubRawVtt) return;
    const shifted = shiftVtt(currentSubRawVtt, subOffsetSec);
    parsedSubCues = parseVttCues(shifted);
    renderSubCues();
    if (!(player instanceof HTMLVideoElement)) return;
    revokeSubUrl();
    currentSubUrl = URL.createObjectURL(new Blob([shifted], { type: 'text/vtt' }));
    player.querySelectorAll('track[data-wp-sub]').forEach(t => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles'; track.label = currentSubName || 'Subtitles'; track.srclang = 'en';
    track.default = true; track.dataset.wpSub = '1'; track.src = currentSubUrl;
    player.append(track);
    if (player.textTracks?.[0]) player.textTracks[0].mode = 'showing';
    updateActiveControls();
  }

  // ---------- Studio Movie Audio Chain ----------
  function ensureAudioCtx() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function updateEffectiveGain() {
    if (!(player instanceof HTMLVideoElement)) return;
    const nodes = boostedEls.get(player);
    if (!nodes || !audioCtx) return;
    const preset = MOVIE_PRESETS[$('audioPreset')?.value] || MOVIE_PRESETS.loud;
    const vocalOn = !!$('vocalEq')?.checked;
    const duck = $('duckMode')?.checked && isDuckingNow;
    const baseGain = movieGainLevel * preset.makeup;
    const targetGain = duck ? baseGain * duckRatio : baseGain;
    const now = audioCtx.currentTime;
    nodes.gain.gain.cancelScheduledValues(now);
    nodes.gain.gain.setTargetAtTime(targetGain, now, duck ? 0.08 : 0.25);
    nodes.highpass.frequency.setTargetAtTime(vocalOn ? Math.max(115, preset.hp) : preset.hp, now, 0.05);
    nodes.lowshelf.gain.setTargetAtTime(preset.bass, now, 0.05);
    nodes.presence.gain.setTargetAtTime(vocalOn ? Math.max(5.5, preset.presence) : preset.presence, now, 0.05);
    nodes.comp.threshold.setTargetAtTime(preset.threshold, now, 0.05);
    nodes.comp.ratio.setTargetAtTime(preset.ratio, now, 0.05);
    nodes.comp.knee.setTargetAtTime(preset.knee, now, 0.05);
  }

  function applyMovieBoost(videoEl) {
    if (!(videoEl instanceof HTMLVideoElement)) return;
    try {
      const ctx = ensureAudioCtx(); if (!ctx) return;
      let nodes = boostedEls.get(videoEl);
      if (!nodes) {
        const src = ctx.createMediaElementSource(videoEl);
        const highpass = ctx.createBiquadFilter(); highpass.type = 'highpass'; highpass.frequency.value = 90;
        const lowshelf = ctx.createBiquadFilter(); lowshelf.type = 'lowshelf'; lowshelf.frequency.value = 115;
        const presence = ctx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 2600; presence.Q.value = 1.05; presence.gain.value = 4;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -24; comp.ratio.value = 4; comp.knee.value = 24; comp.attack.value = 0.01; comp.release.value = 0.2;
        const gain = ctx.createGain(); gain.gain.value = movieGainLevel;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -1; limiter.ratio.value = 20; limiter.knee.value = 0; limiter.attack.value = 0.003; limiter.release.value = 0.08;
        src.connect(highpass); highpass.connect(lowshelf); lowshelf.connect(presence); presence.connect(comp); comp.connect(gain); gain.connect(limiter); limiter.connect(ctx.destination);
        nodes = { gain, highpass, lowshelf, presence, comp, limiter };
        boostedEls.set(videoEl, nodes);
      }
      updateEffectiveGain();
    } catch {}
  }

  function applyVoiceOutputGain(peerId) {
    const entry = voicePCs.get(peerId); if (!entry) return;
    const isMuted = voiceDeafened || locallyMutedPeers.has(peerId);
    const pVol = peerVolumes.has(peerId) ? peerVolumes.get(peerId) : 1;
    const target = isMuted ? 0 : voiceMasterGain * pVol;
    if (entry.gainNode && audioCtx) {
      entry.gainNode.gain.setTargetAtTime(target, audioCtx.currentTime, 0.04);
      if (entry.audioEl) entry.audioEl.muted = true;
    } else if (entry.audioEl) {
      entry.audioEl.muted = isMuted;
      entry.audioEl.volume = Math.min(1, target);
    }
  }

  function renderPerPeerVols() {
    const box = $('perPeerVols'); if (!box) return;
    box.replaceChildren();
    for (const p of peers) {
      if (p.id === myId || !p.inVoice) continue;
      const cur = peerVolumes.has(p.id) ? peerVolumes.get(p.id) : 1;
      const row = document.createElement('div'); row.className = 'mixer-row';
      const lbl = document.createElement('span'); lbl.textContent = p.name;
      const slider = document.createElement('input');
      slider.type = 'range'; slider.min = '0'; slider.max = '1.5'; slider.step = '0.05'; slider.value = String(cur);
      const val = document.createElement('strong'); val.textContent = `${Math.round(cur * 100)}%`;
      slider.oninput = () => { peerVolumes.set(p.id, Number(slider.value)); val.textContent = `${Math.round(Number(slider.value) * 100)}%`; applyVoiceOutputGain(p.id); };
      row.append(lbl, slider, val);
      box.append(row);
    }
  }

  async function populateOutputDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const outs = devs.filter(d => d.kind === 'audiooutput' && d.deviceId);
      const sel = $('outDevice');
      if (outs.length > 1 && typeof HTMLMediaElement.prototype.setSinkId === 'function') {
        sel.replaceChildren();
        for (const d of outs) { const opt = document.createElement('option'); opt.value = d.deviceId; opt.textContent = d.label || 'Audio output'; sel.append(opt); }
        $('outDeviceRow').hidden = false;
      }
    } catch {}
  }

  // ---------- Chat 2.0 (Spoilers, Replies, Reactions, Pins, Typing) ----------

  function appendRichText(parent, text) {
    const str = String(text || '');
    // First split by ||spoiler|| blocks, then linkify plain segments.
    const parts = str.split(/(\|\|[^|]+\|\|)/g);
    const linkRe = /(https?:\/\/[^\s<>"']+)/gi;
    for (const part of parts) {
      if (part.startsWith('||') && part.endsWith('||') && part.length > 4) {
        const sp = document.createElement('span');
        sp.className = 'spoiler';
        sp.title = 'Click to reveal spoiler';
        sp.textContent = part.slice(2, -2);
        sp.onclick = () => sp.classList.toggle('revealed');
        parent.append(sp);
        continue;
      }
      let last = 0, match;
      linkRe.lastIndex = 0;
      while ((match = linkRe.exec(part))) {
        if (match.index > last) parent.append(document.createTextNode(part.slice(last, match.index)));
        let url = match[0], tail = '';
        while (/[.,!?;:)\]]$/.test(url)) { tail = url.slice(-1) + tail; url = url.slice(0, -1); }
        const a = document.createElement('a');
        a.className = 'chat-link'; a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = url;
        parent.append(a);
        if (tail) parent.append(document.createTextNode(tail));
        last = match.index + match[0].length;
      }
      if (last < part.length) parent.append(document.createTextNode(part.slice(last)));
    }
  }

  function renderMsgReactions(el, msgId, reactions = {}) {
    let wrap = el.querySelector('.msg-reactions');
    const entries = Object.entries(reactions || {}).filter(([, arr]) => Array.isArray(arr) && arr.length > 0);
    if (!entries.length) { wrap?.remove(); return; }
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'msg-reactions'; el.append(wrap); }
    wrap.replaceChildren();
    for (const [emoji, list] of entries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = list.includes(CLIENT_ID) || list.includes(myId) ? 'msg-react-pill mine' : 'msg-react-pill';
      btn.textContent = `${emoji} ${list.length}`;
      btn.onclick = () => send({ t: 'msg-react', id: msgId, emoji });
      wrap.append(btn);
    }
  }

  function renderPinned() {
    const banner = $('pinnedBanner');
    if (!pinnedMsg) { banner.hidden = true; return; }
    banner.hidden = false;
    $('pinnedText').textContent = `${pinnedMsg.name}: ${pinnedMsg.text}`;
    $('unpinBtn').hidden = !isHost;
  }

  function renderTyping() {
    const bar = $('typingBar');
    const names = [...typingPeers.values()];
    if (!names.length) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.textContent = names.length === 1 ? `${names[0]} is typing…` : `${names.slice(0, 2).join(', ')} are typing…`;
  }

  function addLog(m, silent = false) {
    const isSystem = !!m.system || m.name === '•';
    const isMine = !isSystem && ((m.clientId && m.clientId === CLIENT_ID) || (m.from && m.from === myId));
    if (isSystem) {
      const now = Date.now();
      if (m.text === lastSysText && now - lastSysAt < 3000) return;
      lastSysText = m.text; lastSysAt = now;
    } else if (!silent) {
      if (REACTIONS.includes((m.text || '').trim())) spawnEmoji(m.text.trim());
      if (!isMine) showFsToast(`${m.name}: ${m.text}`);
      if (activeTab !== 'chat' && !isMine) {
        pendingChatUnread++;
        $('tabChatBadge').hidden = false;
      }
    }

    const log = $('log');
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 68;
    const el = document.createElement('div');
    if (isSystem) {
      el.className = 'msg sys'; el.textContent = m.text;
    } else {
      el.className = isMine ? 'msg mine' : 'msg';
      if (m.edited) el.classList.add('edited-mark');
      if (m.name && mutedChatPeers.has(m.name.toLowerCase())) el.classList.add('muted-peer');
      if (m.name) el.dataset.senderName = m.name.toLowerCase();
      if (m.id) { el.dataset.msgId = m.id; msgEls.set(m.id, el); msgDataMap.set(m.id, m); }

      if (m.replyTo?.text) {
        const ref = document.createElement('div');
        ref.className = 'msg-reply-ref';
        ref.textContent = `↩ ${m.replyTo.name}: ${m.replyTo.text}`;
        el.append(ref);
      }

      const head = document.createElement('div'); head.className = 'msg-head';
      const sw = document.createElement('span'); sw.className = 'msg-sender-wrap';
      if (m.avatar) { const av = document.createElement('span'); av.className = 'msg-av'; av.textContent = m.avatar; sw.append(av); }
      const s = document.createElement('span'); s.className = 'sender'; s.style.color = m.avatarColor || hashColor(m.name); s.textContent = m.name || 'Guest';
      sw.append(s);
      const t = document.createElement('span'); t.className = 'time'; t.textContent = clockTime(m.at);
      head.append(sw, t);

      const body = document.createElement('div');
      body.className = 'msg-body';
      if (Number.isFinite(m.timestamp)) {
        const chip = document.createElement('button');
        chip.type = 'button'; chip.className = 'ts-chip'; chip.textContent = fmtTime(m.timestamp);
        chip.onclick = () => jumpToTimestamp(m.timestamp);
        body.append(chip);
      }
      appendRichText(body, m.text);
      el.append(head, body);

      if (m.id) {
        const actions = document.createElement('div'); actions.className = 'msg-actions';
        for (const em of ['😂', '❤️', '🔥']) {
          const rb = document.createElement('button'); rb.type = 'button'; rb.className = 'msg-act-btn'; rb.textContent = em;
          rb.title = `React ${em}`; rb.onclick = () => send({ t: 'msg-react', id: m.id, emoji: em });
          actions.append(rb);
        }
        const rep = document.createElement('button'); rep.type = 'button'; rep.className = 'msg-act-btn'; rep.textContent = '↩';
        rep.title = 'Reply'; rep.onclick = () => {
          pendingReply = { id: m.id, name: m.name, text: (m.text || '').slice(0, 100) };
          $('replyPreview').textContent = `Replying to ${pendingReply.name}: ${pendingReply.text}`;
          $('replyBar').hidden = false; $('msg').focus();
        };
        const pin = document.createElement('button'); pin.type = 'button'; pin.className = 'msg-act-btn'; pin.textContent = '📌';
        pin.title = 'Pin message'; pin.onclick = () => send({ t: 'msg-pin', id: m.id });
        actions.append(rep, pin);
        if (isMine) {
          const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'msg-act-btn'; ed.textContent = '✎';
          ed.title = 'Edit message'; ed.onclick = () => {
            const cur = msgDataMap.get(m.id)?.text || m.text || '';
            const next = prompt('Edit message:', cur);
            if (next && next.trim() && next.trim() !== cur) send({ t: 'msg-edit', id: m.id, text: next.trim() });
          };
          actions.append(ed);
        }
        const iAmMod = isHost || (Array.isArray(roomSettings.coHosts) && roomSettings.coHosts.includes(myId));
        if (isMine || iAmMod) {
          const del = document.createElement('button'); del.type = 'button'; del.className = 'msg-act-btn'; del.textContent = '🗑';
          del.title = 'Delete message'; del.onclick = () => send({ t: 'msg-delete', id: m.id });
          actions.append(del);
        }
        el.append(actions);
        if (m.reactions) renderMsgReactions(el, m.id, m.reactions);
      }
    }
    log.append(el);
    if (nearBottom || isMine || silent) { log.scrollTop = log.scrollHeight; $('unreadBadge').hidden = true; }
    else if (!isSystem) $('unreadBadge').hidden = false;
  }

  function addSysLog(text) { addLog({ system: true, name: '•', text }); }

  // ---------- Queue 2.0, Moments, Watchlist ----------
  function renderQueue() {
    $('queueWrap').hidden = !queue.length;
    $('queueEmpty').hidden = !!queue.length;
    $('queueClearBtn').hidden = !(queue.length && isHost);
    const list = $('queueList'); list.replaceChildren();
    queue.forEach((item, idx) => {
      const row = document.createElement('div'); row.className = 'media-item';
      if (item.thumb) {
        const img = document.createElement('img'); img.className = 'media-thumb'; img.src = item.thumb; img.alt = ''; img.loading = 'lazy';
        row.append(img);
      }
      const meta = document.createElement('div'); meta.className = 'media-meta';
      const title = document.createElement('div'); title.className = 'media-title'; title.textContent = item.title;
      const sub = document.createElement('div'); sub.className = 'media-sub'; sub.textContent = item.author ? `${item.author} · by ${item.by}` : `Added by ${item.by}`;
      meta.append(title, sub);
      const btns = document.createElement('div'); btns.className = 'media-btns';
      const play = document.createElement('button'); play.type = 'button'; play.className = 'kick-btn'; play.textContent = '▶'; play.title = 'Play now';
      play.onclick = () => send({ t: 'queue-play', id: item.id });
      const up = document.createElement('button'); up.type = 'button'; up.className = 'kick-btn'; up.textContent = '↑'; up.disabled = idx === 0;
      up.onclick = () => send({ t: 'queue-move', id: item.id, dir: -1 });
      const dn = document.createElement('button'); dn.type = 'button'; dn.className = 'kick-btn'; dn.textContent = '↓'; dn.disabled = idx === queue.length - 1;
      dn.onclick = () => send({ t: 'queue-move', id: item.id, dir: 1 });
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'kick-btn'; rm.textContent = '×';
      rm.onclick = () => send({ t: 'queue-remove', id: item.id });
      btns.append(play, up, dn, rm);
      row.append(meta, btns);
      list.append(row);
    });
  }

  function renderBookmarks() {
    $('bmCount').textContent = String(bookmarks.length);
    const list = $('momentsList'); list.replaceChildren();
    if (!bookmarks.length) {
      const p = document.createElement('p'); p.className = 'empty-mini'; p.textContent = 'No moments saved yet. Tap 🔖 or press B while watching.';
      list.append(p);
    } else {
      for (const bm of bookmarks) {
        const row = document.createElement('div'); row.className = 'media-item';
        const ts = document.createElement('button'); ts.type = 'button'; ts.className = 'ts-chip'; ts.textContent = fmtTime(bm.time);
        ts.onclick = () => jumpToTimestamp(bm.time);
        const meta = document.createElement('div'); meta.className = 'media-meta';
        const t = document.createElement('div'); t.className = 'media-title'; t.textContent = bm.note;
        const s = document.createElement('div'); s.className = 'media-sub'; s.textContent = `by ${bm.by}`;
        meta.append(t, s);
        const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'kick-btn'; rm.textContent = '×';
        rm.onclick = () => send({ t: 'bookmark-remove', id: bm.id });
        row.append(ts, meta, rm);
        list.append(row);
      }
    }
    renderTimelineDecorations();
  }

  function renderWatchlist() {
    const list = $('wlList'); list.replaceChildren();
    if (!watchlist.length) {
      const p = document.createElement('p'); p.className = 'empty-mini'; p.textContent = 'Save movies to watch on future nights.';
      list.append(p); return;
    }
    watchlist.forEach(item => {
      const row = document.createElement('div'); row.className = 'media-item';
      const meta = document.createElement('div'); meta.className = 'media-meta';
      const label = document.createElement('div'); label.className = item.watched ? 'media-title watched-item' : 'media-title';
      label.textContent = item.title; label.style.cursor = 'pointer';
      label.onclick = () => send({ t: 'watchlist-toggle', id: item.id });
      const sub = document.createElement('div'); sub.className = 'media-sub'; sub.textContent = `by ${item.by}`;
      meta.append(label, sub);
      const btns = document.createElement('div'); btns.className = 'media-btns';
      if (item.url) {
        const q = document.createElement('button'); q.type = 'button'; q.className = 'kick-btn'; q.textContent = '+Q'; q.title = 'Add to queue';
        q.onclick = () => send({ t: 'queue-add', url: item.url, title: item.title, thumb: item.thumb || '' });
        btns.append(q);
      }
      const w = document.createElement('button'); w.type = 'button'; w.className = 'kick-btn'; w.textContent = item.watched ? '↺' : '✓';
      w.onclick = () => send({ t: 'watchlist-toggle', id: item.id });
      const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'kick-btn'; rm.textContent = '×';
      rm.onclick = () => send({ t: 'watchlist-remove', id: item.id });
      btns.append(w, rm);
      row.append(meta, btns); list.append(row);
    });
  }

  function renderPoll(poll) {
    if (!poll?.id) return;
    let card = pollEls.get(poll.id);
    if (!card) {
      card = document.createElement('div'); card.className = 'poll-card';
      pollEls.set(poll.id, card);
      $('log').append(card);
      $('log').scrollTop = $('log').scrollHeight;
    }
    card.replaceChildren();
    const head = document.createElement('div'); head.className = 'panel-head';
    const q = document.createElement('div'); q.className = 'poll-q'; q.textContent = `Poll: ${poll.question}`;
    head.append(q);
    if (poll.closed) {
      const tag = document.createElement('span'); tag.className = 'peer-tag'; tag.textContent = 'Closed'; head.append(tag);
    } else if (isHost || poll.byId === myId) {
      const cl = document.createElement('button'); cl.type = 'button'; cl.className = 'kick-btn'; cl.textContent = 'Close';
      cl.onclick = () => send({ t: 'poll-close', pollId: poll.id });
      head.append(cl);
    }
    card.append(head);
    const total = poll.options.reduce((sum, o) => sum + (o.votes?.length || 0), 0);
    poll.options.forEach((opt, idx) => {
      const count = opt.votes?.length || 0;
      const pct = total ? Math.round((count / total) * 100) : 0;
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'poll-opt';
      if (opt.votes?.includes(myId)) btn.classList.add('voted');
      btn.disabled = !!poll.closed;
      const bar = document.createElement('div'); bar.className = 'poll-bar'; bar.style.width = `${pct}%`;
      const lbl = document.createElement('span'); lbl.textContent = opt.label;
      const num = document.createElement('span'); num.textContent = `${count} (${pct}%)`;
      btn.append(bar, lbl, num);
      btn.onclick = () => send({ t: 'poll-vote', pollId: poll.id, optionIdx: idx });
      card.append(btn);
    });
  }

  function renderPrediction(pred) {
    if (!pred?.id) return;
    let card = predEls.get(pred.id);
    if (!card) {
      card = document.createElement('div'); card.className = 'pred-card';
      predEls.set(pred.id, card);
      $('log').append(card);
      $('log').scrollTop = $('log').scrollHeight;
    }
    card.replaceChildren();
    const head = document.createElement('div'); head.className = 'panel-head';
    const title = document.createElement('strong'); title.textContent = `${pred.by}'s prediction`;
    head.append(title);
    if (!pred.revealed) {
      const rev = document.createElement('button'); rev.type = 'button'; rev.className = 'small ghost'; rev.textContent = 'Reveal';
      rev.onclick = () => send({ t: 'prediction-reveal', id: pred.id });
      head.append(rev);
    }
    const body = document.createElement('div');
    body.className = pred.revealed ? 'pred-text' : 'pred-text blurred';
    body.textContent = pred.text;
    if (!pred.revealed) body.onclick = () => send({ t: 'prediction-reveal', id: pred.id });
    card.append(head, body);
  }

  function runCountdown(startAt) {
    clearInterval(countdownTimer);
    const ov = $('countdownOverlay'); const num = $('countdownNum');
    ov.hidden = false;
    const tick = () => {
      const left = Math.ceil((startAt - Date.now()) / 1000);
      if (left > 0) num.textContent = String(left);
      else {
        clearInterval(countdownTimer); num.textContent = '▶';
        if (player && player.paused) player.play?.().catch(() => {});
        setTimeout(() => { ov.hidden = true; }, 450);
      }
    };
    tick();
    countdownTimer = setInterval(tick, 180);
  }

  function updateFileMatchBanner() {
    const banner = $('matchBanner');
    const withFiles = peers.filter(p => p.fileDuration > 0);
    if (withFiles.length < 2) { banner.hidden = true; return; }
    const durs = withFiles.map(p => p.fileDuration);
    const diff = Math.max(...durs) - Math.min(...durs);
    banner.hidden = false;
    if (diff <= 3) { banner.className = 'hint ok'; banner.textContent = `File durations match (${fmtTime(Math.min(...durs))}) — lossless sync ready.`; }
    else { banner.className = 'hint warn'; banner.textContent = `Different cuts: ${withFiles.map(p => `${p.name} ${fmtTime(p.fileDuration)}`).join(' vs ')} (diff ${diff}s).`; }
  }

  function updateSpeakingIndicators() {
    document.querySelectorAll('#peers .peer-row').forEach(row => {
      const pid = row.dataset.peerId;
      if (pid) row.classList.toggle('speaking', activeSpeakers.has(pid));
    });
  }

  const VIBE_LABELS = { none: '', cozy: '☕ Cozy', laughing: '😂 Laughing', scared: '😱 Scared', mindblown: '🤯 Mind-blown', sleepy: '😴 Sleepy', hyped: '🔥 Hyped' };

  function playJoinChime() {
    if (!$('joinChimeCheck')?.checked) return;
    try {
      const ctx = ensureAudioCtx(); if (!ctx) return;
      const now = ctx.currentTime;
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
      o1.type = 'sine'; o2.type = 'sine';
      o1.frequency.setValueAtTime(523.25, now);
      o2.frequency.setValueAtTime(659.25, now + 0.09);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      o1.connect(g); o2.connect(g); g.connect(ctx.destination);
      o1.start(now); o2.start(now + 0.09); o1.stop(now + 0.25); o2.stop(now + 0.44);
    } catch {}
  }

  function renderPeers() {
    const displayPeers = peers.length ? peers : [{ id: myId || 'local', name: myName || 'You', avatar: myAvatar, status: myStatus, vibe: myVibe, isHost: true, isCoHost: false, ready: myReady, handRaised: myHandRaised, inVoice: false, streaming: false }];
    // Play subtle join chime when a new peer enters after initial sync
    if (peers.length && hasInitialPeers) {
      for (const p of peers) {
        if (p.id !== myId && !knownPeerIds.has(p.id)) { playJoinChime(); break; }
      }
    }
    if (peers.length) {
      hasInitialPeers = true;
      knownPeerIds.clear();
      for (const p of peers) knownPeerIds.add(p.id);
    }

    $('peerCount').textContent = String(displayPeers.length);
    isHost = peers.length ? roomSettings.hostId === myId : true;
    const iAmCoHost = Array.isArray(roomSettings.coHosts) && roomSettings.coHosts.includes(myId);
    const iAmMod = isHost || iAmCoHost;
    $('hostDrawer').hidden = !isHost;
    $('hostBadgePill').hidden = !iAmMod;
    $('hostBadgePill').textContent = isHost ? 'You are Host' : 'Co-Host';
    $('clearChatBtn').hidden = !iAmMod;
    $('roomLockIcon').hidden = !roomSettings.hasPassword;
    const shownRoomName = roomSettings.title || roomDisplayName || 'Movie Night';
    roomDisplayName = shownRoomName;
    if (roomCode && shownRoomName) safeSet(localStorage, 'wp_last_room_name', shownRoomName);
    $('roomTitleText').textContent = shownRoomName;
    $('lockControls').checked = !!roomSettings.lockControls;
    $('autoPauseBuffer').checked = !!roomSettings.autoPauseBuffer;
    if ($('slowModeSel')) $('slowModeSel').value = String(roomSettings.slowModeSec || 0);
    if ($('isPublicRoom')) $('isPublicRoom').checked = !!roomSettings.isPublic;
    if (document.activeElement !== $('setRoomTitle')) $('setRoomTitle').value = roomSettings.title || '';
    if (roomSettings.theme) applyTheme(roomSettings.theme);

    const wrap = $('peers'); wrap.replaceChildren();
    for (const p of displayPeers) {
      const row = document.createElement('div');
      row.className = 'peer-row';
      row.dataset.peerId = p.id;
      if (activeSpeakers.has(p.id)) row.classList.add('speaking');
      if (p.handRaised) row.classList.add('hand-raised');

      const top = document.createElement('div'); top.className = 'peer-row-top';
      const idBox = document.createElement('div'); idBox.className = 'peer-id';
      const av = document.createElement('span'); av.className = 'avatar';
      av.style.background = p.avatarColor || hashColor(p.name);
      av.textContent = p.avatar || initials(p.name);
      const nc = document.createElement('div'); nc.className = 'peer-name-col';
      const nm = document.createElement('strong'); nm.textContent = p.name + (p.id === myId || p.id === 'local' ? ' (you)' : '');
      const subParts = [];
      if (p.streaming) subParts.push('LIVE streaming');
      else if (p.handRaised) subParts.push('Hand raised');
      else if (p.ready) subParts.push('Ready ✓');
      else if (p.status && p.status !== 'none') subParts.push(STATUS_LABELS[p.status] || p.status);
      else subParts.push(p.isHost ? 'Host' : p.isCoHost ? 'Co-Host' : 'Viewer');
      if (p.vibe && VIBE_LABELS[p.vibe]) subParts.push(VIBE_LABELS[p.vibe]);
      if (p.inVoice) subParts.push(p.muted ? 'Mic muted' : 'In voice');
      const sub = document.createElement('span'); sub.className = 'peer-sub'; sub.textContent = subParts.join(' · ');
      nc.append(nm, sub);
      idBox.append(av, nc);

      const act = document.createElement('div'); act.className = 'media-btns';
      if (p.handRaised) { const hb = document.createElement('span'); hb.className = 'hand-badge'; hb.textContent = '✋'; hb.title = 'Hand raised'; act.append(hb); }
      if (p.isHost) { const crown = document.createElement('span'); crown.className = 'peer-tag'; crown.textContent = '★'; crown.title = 'Room Host'; act.append(crown); }
      else if (p.isCoHost) { const ch = document.createElement('span'); ch.className = 'peer-tag cohost-tag'; ch.textContent = 'MOD'; ch.title = 'Co-Host'; act.append(ch); }

      if (p.id !== myId && p.id !== 'local') {
        const lowerNm = (p.name || '').toLowerCase();
        const isChatMuted = mutedChatPeers.has(lowerNm);
        const cm = document.createElement('button'); cm.type = 'button'; cm.className = 'kick-btn';
        cm.textContent = isChatMuted ? '👁' : '🚫';
        cm.title = isChatMuted ? `Unmute ${p.name} in chat` : `Hide ${p.name}'s chat messages`;
        cm.onclick = () => {
          if (mutedChatPeers.has(lowerNm)) mutedChatPeers.delete(lowerNm); else mutedChatPeers.add(lowerNm);
          document.querySelectorAll('#log .msg[data-sender-name]').forEach(el => {
            el.classList.toggle('muted-peer', mutedChatPeers.has(el.dataset.senderName));
          });
          renderPeers();
          toast(mutedChatPeers.has(lowerNm) ? `Muted ${p.name} in chat` : `Unmuted ${p.name} in chat`);
        };
        const rep = document.createElement('button'); rep.type = 'button'; rep.className = 'kick-btn';
        rep.textContent = '⚑'; rep.title = `Report ${p.name}`;
        rep.onclick = () => {
          $('fbCategory').value = 'safety';
          $('fbMessage').value = `Report user "${p.name}": `;
          $('feedbackModal').hidden = false;
        };
        act.append(cm, rep);
      }

      if (isHost && p.id !== myId && p.id !== 'local') {
        const modBtn = document.createElement('button'); modBtn.type = 'button'; modBtn.className = 'kick-btn';
        modBtn.textContent = p.isCoHost ? '-M' : '+M';
        modBtn.title = p.isCoHost ? `Remove ${p.name} as Co-Host` : `Make ${p.name} Co-Host`;
        modBtn.onclick = () => send({ t: 'cohost-toggle', targetId: p.id });
        const makeH = document.createElement('button'); makeH.type = 'button'; makeH.className = 'kick-btn'; makeH.textContent = '↑★'; makeH.title = `Make ${p.name} host`;
        makeH.onclick = () => send({ t: 'transfer-host', targetId: p.id });
        act.append(modBtn, makeH);
      }
      if (iAmMod && !p.isHost && p.id !== myId && p.id !== 'local') {
        const k = document.createElement('button'); k.type = 'button'; k.className = 'kick-btn'; k.textContent = '×'; k.title = `Kick ${p.name}`;
        k.onclick = () => send({ t: 'kick', targetId: p.id });
        act.append(k);
      }
      top.append(idBox, act);
      row.append(top);

      if (p.inVoice && p.id !== myId && p.id !== 'local') {
        const cur = peerVolumes.has(p.id) ? peerVolumes.get(p.id) : 1;
        const vr = document.createElement('div'); vr.className = 'peer-vol-row';
        const mb = document.createElement('button'); mb.type = 'button'; mb.className = 'kick-btn';
        const lm = locallyMutedPeers.has(p.id);
        mb.textContent = lm ? '🔇' : '🔊';
        mb.onclick = () => { if (locallyMutedPeers.has(p.id)) locallyMutedPeers.delete(p.id); else locallyMutedPeers.add(p.id); applyVoiceOutputGain(p.id); renderPeers(); };
        const sl = document.createElement('input'); sl.type = 'range'; sl.min = '0'; sl.max = '1.5'; sl.step = '0.05'; sl.value = String(cur);
        const pct = document.createElement('span'); pct.textContent = `${Math.round(cur * 100)}%`;
        sl.oninput = () => { const v = Number(sl.value); peerVolumes.set(p.id, v); pct.textContent = `${Math.round(v * 100)}%`; applyVoiceOutputGain(p.id); };
        vr.append(mb, sl, pct);
        row.append(vr);
      }
      wrap.append(row);
    }
    updateFileMatchBanner();
    renderPinned();
    renderQueue();
  }

  // ---------- Sync Engine ----------
  function ensureSync() {
    if (sync) return sync;
    sync = makeSync(send, () => { $('tapOverlay').hidden = false; }, {
      onStatus(info) {
        lastDriftMs = info.driftMs || 0;
        $('popRtt').textContent = info.rttMs == null ? '—' : `${info.rttMs} ms`;
        $('popOffset').textContent = `${info.offsetMs || 0} ms`;
        $('popDrift').textContent = `${lastDriftMs} ms`;
        $('popMode').textContent = mode;
        if (mode === 'stream-host' || mode === 'stream-viewer' || !info.hasState) return;
        // Never show a green "in sync" pill while the WebSocket is disconnected/reconnecting.
        if (!ws || ws.readyState !== 1) { $('syncPill').hidden = true; return; }
        const rtt = info.rttMs == null ? '' : `${info.rttMs}ms`;
        const drift = Math.abs(lastDriftMs) < 250 ? 'in sync' : `${lastDriftMs > 0 ? '+' : ''}${(lastDriftMs / 1000).toFixed(1)}s`;
        setSyncPill(rtt ? `${drift} · ${rtt}` : drift, Math.abs(lastDriftMs) < 1200 ? 'ok' : 'warn', true);
        const catchup = $('catchupBtn');
        if (Math.abs(lastDriftMs) > 5000 && info.playing) {
          catchup.hidden = false;
          catchup.textContent = `Catch up (${fmtTime(sync.getExpectedTime())})`;
        } else catchup.hidden = true;
      }
    });
    sync.ping();
    return sync;
  }

  function clearHls() { if (hlsInstance) { try { hlsInstance.destroy(); } catch {} hlsInstance = null; } }
  function clearStage() {
    clearInterval(ytPollTimer); ytPollTimer = null;
    clearInterval(statsTimer); statsTimer = null;
    clearTimeout(bufferNoticeTimer);
    clearTimeout(viewerBufTimer);
    if ($('streamBufferingOverlay')) $('streamBufferingOverlay').hidden = true;
    clearHls();
    if (demoInstance) { try { demoInstance.destroy(); } catch {} demoInstance = null; }
    sync?.detach();
    $('tapOverlay').hidden = true;
    $('remoteControls').hidden = true;
    $('cinemaControls').hidden = true;
    $('catchupBtn').hidden = true;
    $('resumeBanner').hidden = true;
    setStageBadge('');
    $('screen').replaceChildren();
    player = null; viewerVideoEl = null;
    prevStatsBytes = 0; prevStatsAt = 0; prevLoss = 0; prevRecv = 0; lossStrikes = 0; healthyStrikes = 0;
    prevFramesDropped = 0; prevNackCount = 0; hostScaleOverride = null; relayWarned = false;
  }
  function revokeObjectUrl() { if (currentObjectUrl) { URL.revokeObjectURL(currentObjectUrl); currentObjectUrl = null; } }
  function closeAllHostPCs() { for (const e of hostPCs.values()) { clearTimeout(e.discTimer); try { e.pc.close(); } catch {} } hostPCs.clear(); }
  function closeViewerPC() {
    clearTimeout(viewerDiscTimer); viewerDiscTimer = null;
    clearTimeout(viewerBufTimer); viewerBufTimer = null;
    if ($('streamBufferingOverlay')) $('streamBufferingOverlay').hidden = true;
    if (viewerPC) { try { viewerPC.close(); } catch {} viewerPC = null; }
    viewerPendingIce = [];
  }

  function stopStreaming(notifyServer = true) {
    const wasHosting = mode === 'stream-host';
    closeAllHostPCs();
    clearInterval(statusTimer); statusTimer = null;
    clearInterval(statsTimer); statsTimer = null;
    if (outboundMediaStream) { for (const t of outboundMediaStream.getTracks()) { try { t.stop(); } catch {} } outboundMediaStream = null; }
    outboundMode = null; outboundVideoEl = null;
    revokeObjectUrl();
    if (wasHosting && notifyServer) send({ t: 'stream-stop' });
    if (wasHosting) { activeStream = null; showEmptyStage(); }
    updateActiveControls();
  }

  // ---------- WebRTC Quality, SDP Hints & Adaptive Buffering Recovery ----------
  function tuneSdpBandwidth(sdp, maxBitrateBps, startKbps) {
    if (!sdp || typeof sdp !== 'string') return sdp;
    try {
      const maxKbps = Math.max(300, Math.round(maxBitrateBps / 1000));
      const minKbps = Math.max(200, Math.round(Math.min(startKbps || maxKbps * 0.6, maxKbps) * 0.5));
      const safeStart = Math.max(minKbps, Math.min(maxKbps, Math.round(startKbps || maxKbps * 0.65)));
      const lines = sdp.split(/\r\n/);
      const out = [];
      let inVideo = false;
      let addedB = false;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('m=video ')) {
          inVideo = true; addedB = false;
          out.push(line);
          continue;
        }
        if (line.startsWith('m=')) {
          inVideo = false;
        }
        // Drop any old b=AS line in video section so we replace cleanly.
        if (inVideo && (line.startsWith('b=AS:') || line.startsWith('b=TIAS:'))) continue;
        out.push(line);
        if (inVideo && !addedB && line.startsWith('c=IN ')) {
          out.push(`b=AS:${maxKbps}`);
          out.push(`b=TIAS:${maxKbps * 1000}`);
          addedB = true;
        }
        if (inVideo && line.startsWith('a=fmtp:')) {
          const idx = out.length - 1;
          if (!out[idx].includes('x-google-start-bitrate') && /VP8|VP9|H264|AV1/i.test(sdp)) {
            out[idx] = `${out[idx]};x-google-min-bitrate=${minKbps};x-google-start-bitrate=${safeStart};x-google-max-bitrate=${maxKbps}`;
          }
        }
      }
      return out.join('\r\n');
    } catch {
      return sdp;
    }
  }

  function applyVideoQuality(pc, overrideScale = null) {
    const preset = getPreset();
    const scale = overrideScale ?? hostScaleOverride ?? (IS_MOBILE ? Math.max(preset.scaleDown, 1.5) : preset.scaleDown);
    for (const s of pc.getSenders()) {
      if (s.track?.kind === 'video') {
        try { if ('contentHint' in s.track) s.track.contentHint = 'motion'; } catch {}
        try {
          const p = s.getParameters();
          if (!p.encodings || !p.encodings.length) continue;
          p.encodings[0].maxBitrate = preset.maxBitrate;
          p.encodings[0].maxFramerate = preset.maxFps || 30;
          p.encodings[0].scaleResolutionDownBy = scale;
          if ('priority' in p.encodings[0]) p.encodings[0].priority = 'high';
          if ('networkPriority' in p.encodings[0]) p.encodings[0].networkPriority = 'high';
          p.degradationPreference = preset.degradation || 'maintain-framerate';
          s.setParameters(p).catch(() => {});
        } catch {}
      } else if (s.track?.kind === 'audio') {
        try { if ('contentHint' in s.track) s.track.contentHint = 'music'; } catch {}
        try {
          const p = s.getParameters();
          if (p.encodings?.length) {
            p.encodings[0].maxBitrate = 96000;
            if ('priority' in p.encodings[0]) p.encodings[0].priority = 'high';
            s.setParameters(p).catch(() => {});
          }
        } catch {}
      }
    }
  }

  function setViewerJitterTarget(targetMs) {
    if (!viewerPC) return;
    currentJitterTargetMs = Math.max(500, Math.min(1800, Math.round(targetMs)));
    try {
      for (const r of viewerPC.getReceivers()) {
        if (r.track?.kind === 'video' || r.track?.kind === 'audio') {
          if ('jitterBufferTarget' in r) r.jitterBufferTarget = currentJitterTargetMs;
          if ('playoutDelayHint' in r) r.playoutDelayHint = Math.round(currentJitterTargetMs) / 1000;
        }
      }
    } catch {}
  }

  function startStatsMonitor(getPC, direction) {
    clearInterval(statsTimer);
    prevStatsBytes = 0; prevStatsAt = 0; prevLoss = 0; prevRecv = 0; lossStrikes = 0; healthyStrikes = 0;
    prevFramesDropped = 0; prevNackCount = 0;
    statsTimer = setInterval(async () => {
      const pc = getPC(); if (!pc || pc.connectionState !== 'connected') return;
      try {
        const stats = await pc.getStats();
        let bytes = 0, width = 0, height = 0, fps = 0, lost = 0, recv = 0, fracLost = 0;
        let limitReason = '', routeType = '', framesDropped = 0, nackCount = 0, rttMs = 0;
        stats.forEach(r => {
          if (direction === 'out' && r.type === 'outbound-rtp' && r.kind === 'video') {
            bytes = r.bytesSent || 0; width = r.frameWidth || 0; height = r.frameHeight || 0; fps = Math.round(r.framesPerSecond || 0);
            nackCount = r.nackCount || 0;
            if (r.qualityLimitationReason && r.qualityLimitationReason !== 'none') limitReason = r.qualityLimitationReason;
          } else if (direction === 'in' && r.type === 'inbound-rtp' && r.kind === 'video') {
            bytes = r.bytesReceived || 0; width = r.frameWidth || 0; height = r.frameHeight || 0; fps = Math.round(r.framesPerSecond || 0);
            lost = r.packetsLost || 0; recv = r.packetsReceived || 0;
            framesDropped = r.framesDropped || 0; nackCount = r.nackCount || 0;
          } else if (direction === 'out' && r.type === 'remote-inbound-rtp' && r.kind === 'video') {
            lost = r.packetsLost || 0;
            if (typeof r.fractionLost === 'number') fracLost = r.fractionLost;
            if (typeof r.roundTripTime === 'number') rttMs = Math.round(r.roundTripTime * 1000);
          } else if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
            if (typeof r.currentRoundTripTime === 'number' && !rttMs) rttMs = Math.round(r.currentRoundTripTime * 1000);
            const loc = stats.get(r.localCandidateId);
            if (loc?.candidateType === 'relay') routeType = 'relay';
            else if (loc?.candidateType) routeType = 'direct';
          }
        });
        const now = Date.now();
        let mbpsText = '';
        if (prevStatsAt > 0 && bytes >= prevStatsBytes) {
          const mbps = ((bytes - prevStatsBytes) * 8) / ((now - prevStatsAt) / 1000) / 1e6;
          if (Number.isFinite(mbps)) mbpsText = ` · ${mbps.toFixed(1)} Mbps`;
        }
        const deltaDrop = prevStatsAt > 0 ? Math.max(0, framesDropped - prevFramesDropped) : 0;
        const deltaLost = prevStatsAt > 0 ? Math.max(0, lost - prevLoss) : 0;
        const deltaRecv = prevStatsAt > 0 ? Math.max(0, recv - prevRecv) : 0;
        const inLossPct = deltaRecv > 0 ? deltaLost / (deltaRecv + deltaLost) : 0;
        const deltaNack = prevStatsAt > 0 ? Math.max(0, nackCount - prevNackCount) : 0;

        prevStatsBytes = bytes; prevStatsAt = now; prevFramesDropped = framesDropped; prevNackCount = nackCount;
        prevLoss = lost; prevRecv = recv;

        if (routeType === 'relay' && !relayWarned) {
          relayWarned = true;
          toast('Relayed stream detected — for zero buffering, try "Both Have the File".');
        }

        // Viewer adaptive jitter buffer: expand smoothly on Wi-Fi hiccups, shrink when clean.
        if (direction === 'in') {
          if (inLossPct > 0.03 || deltaDrop >= 8 || deltaNack >= 15) {
            lossStrikes++; healthyStrikes = 0;
            if (currentJitterTargetMs < 1500) setViewerJitterTarget(currentJitterTargetMs + 250);
          } else {
            lossStrikes = 0; healthyStrikes++;
            if (healthyStrikes >= 8 && currentJitterTargetMs > 750) {
              healthyStrikes = 0;
              setViewerJitterTarget(currentJitterTargetMs - 150);
            }
          }
        }

        // Host adaptive bitrate & resolution step-down + recovery back up when clean!
        if (direction === 'out') {
          const congested = fracLost > 0.03 || limitReason === 'cpu' || limitReason === 'bandwidth' || deltaNack >= 20;
          if (congested) {
            lossStrikes++; healthyStrikes = 0;
            if (lossStrikes >= 2) {
              lossStrikes = 0;
              if (limitReason === 'cpu') {
                hostScaleOverride = Math.min(2.0, (hostScaleOverride || getPreset().scaleDown) + 0.5);
                for (const e of hostPCs.values()) applyVideoQuality(e.pc, hostScaleOverride);
                toast('Encoder busy — lowered resolution to stop buffering');
              } else {
                const idx = QUALITY_ORDER.indexOf($('streamQuality').value);
                if (idx >= 0 && idx < QUALITY_ORDER.length - 1) {
                  const lower = QUALITY_ORDER[idx + 1];
                  $('streamQuality').value = lower;
                  hostScaleOverride = null;
                  for (const e of hostPCs.values()) applyVideoQuality(e.pc);
                  toast(`Optimizing stream → ${PRESETS[lower].label}`);
                }
              }
            }
          } else {
            lossStrikes = 0; healthyStrikes++;
            if (healthyStrikes >= 8 && (hostScaleOverride || fracLost < 0.005)) {
              healthyStrikes = 0;
              if (hostScaleOverride && hostScaleOverride > getPreset().scaleDown) {
                hostScaleOverride = Math.max(getPreset().scaleDown, hostScaleOverride - 0.25);
                if (hostScaleOverride <= getPreset().scaleDown) hostScaleOverride = null;
                for (const e of hostPCs.values()) applyVideoQuality(e.pc, hostScaleOverride);
              }
            }
          }
        }

        if (width && height) {
          const tags = [
            routeType === 'relay' ? 'relayed — try Both Have File' : routeType ? 'direct' : '',
            rttMs ? `${rttMs}ms` : '',
            limitReason ? `${limitReason} limit` : '',
            direction === 'in' && inLossPct > 0.02 ? `${Math.round(inLossPct * 100)}% loss` : '',
            direction === 'out' && fracLost > 0.01 ? `${Math.round(fracLost * 100)}% loss` : '',
            direction === 'in' && currentJitterTargetMs > 850 ? `buf ${(currentJitterTargetMs / 1000).toFixed(1)}s` : ''
          ].filter(Boolean).join(' · ');
          lastStreamDiag = `${width}×${height}${fps ? ` @ ${fps}fps` : ''}${mbpsText}${tags ? ` (${tags})` : ''}`;
          $('streamStats').hidden = false; $('streamStats').textContent = `Live: ${lastStreamDiag}`;
        }
      } catch {}
    }, 2000);
  }

  // ---------- Local / Direct Link / HLS ----------
  function loadHlsLib() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsScriptPromise) return hlsScriptPromise;
    hlsScriptPromise = new Promise((res, rej) => {
      const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
      s.onload = () => res(window.Hls); s.onerror = () => rej(new Error('Could not load HLS.js')); document.head.append(s);
    });
    return hlsScriptPromise;
  }

  async function playDirectOrHls(src, isHls = false, onInfo = null, isLocal = false, localFile = null, label = '') {
    stopStreaming(true); closeViewerPC(); clearStage();
    mode = isLocal ? 'local-sync' : 'link';
    currentMediaKey = isLocal && localFile ? `${localFile.name}_${localFile.size}` : (src || '');
    ensureSync();
    sync.configure({ hardDrift: 0.65, pausedDrift: 0.15, softDrift: 0.15, rateStep: 0.05, allowRateAdjust: true });
    sync.setSuspended(false);

    if (isLocal && localFile && /\.(mkv|avi|wmv|flv)$/i.test(localFile.name)) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'Note: .mkv/.avi files often play silently or fail in mobile browsers. MP4 (H.264 + AAC) works everywhere.';
    } else $('fileWarn').hidden = true;

    let mediaSrc = src;
    if (localFile) { currentLocalFile = localFile; revokeObjectUrl(); currentObjectUrl = URL.createObjectURL(localFile); mediaSrc = currentObjectUrl; }
    else currentLocalFile = null;

    const v = document.createElement('video');
    v.controls = false; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    player = v; $('screen').append(v);

    v.onclick = () => { v.paused ? v.play().catch(() => {}) : v.pause(); wakeControls(); };
    v.onloadedmetadata = () => { onInfo?.(v); checkResumeBanner(currentMediaKey, v); updateCinemaControlsUI(); renderTimelineDecorations(); };
    v.addEventListener('timeupdate', () => { saveProgress(v.currentTime); updateCinemaControlsUI(); });
    v.addEventListener('play', () => { updateCinemaControlsUI(); wakeControls(); });
    v.addEventListener('pause', () => { saveProgress(v.currentTime, true); updateCinemaControlsUI(); wakeControls(); });
    v.addEventListener('ended', () => { if (!isLocal && queue.length) triggerUpNextCountdown(); });
    v.addEventListener('waiting', () => {
      clearTimeout(bufferNoticeTimer);
      bufferNoticeTimer = setTimeout(() => { localIsBuffering = true; send({ t: 'peer-status', status: 'buffering', active: true }); }, 2200);
    });
    v.addEventListener('playing', () => {
      clearTimeout(bufferNoticeTimer);
      if (localIsBuffering) { localIsBuffering = false; send({ t: 'peer-status', status: 'buffering', active: false }); }
      applyMovieBoost(v);
    });
    v.onerror = () => {
      const msg = isLocal ? `Browser cannot decode this file (error ${v.error?.code || '?'}). Try MP4 (H.264 + AAC).` : 'Could not play this link.';
      $('fileWarn').hidden = false; $('fileWarn').textContent = msg; addSysLog(msg);
    };

    if (isHls && !v.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        const Hls = await loadHlsLib(); if (player !== v) return;
        if (Hls.isSupported()) { hlsInstance = new Hls({ enableWorker: true }); hlsInstance.loadSource(mediaSrc); hlsInstance.attachMedia(v); }
        else v.src = mediaSrc;
      } catch { v.src = mediaSrc; }
    } else { v.src = mediaSrc; v.load(); }

    if (currentSubRawVtt) applyCurrentSubtitles();
    applyPictureFilters();
    sync.attach(v);
    updateMediaSession(label || localFile?.name || 'Watch Party');
    setStageBadge(isLocal ? 'Lossless local sync' : (isHls ? 'Synced HLS' : 'Synced link'));
    $('fileInfo').textContent = label || (isLocal ? localFile?.name || 'Local movie' : src);
    showView('empty');
    updateActiveControls();
  }

  // ---------- YouTube ----------
  function loadYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve();
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((res, rej) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); res(); };
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => rej(new Error('Could not load YouTube player')); document.head.append(s);
    });
    return ytApiPromise;
  }
  const extractYouTubeId = url => /youtu\.?be/i.test(url) ? (url.match(/(?:youtu\.be\/|[?&]v=|shorts\/|live\/|embed\/)([\w-]{11})/)?.[1] || null) : null;

  async function playYouTube(videoId, label = 'YouTube video') {
    stopStreaming(true); closeViewerPC(); clearStage();
    mode = 'link'; currentMediaKey = `yt_${videoId}`;
    ensureSync();
    sync.configure({ hardDrift: 1.8, pausedDrift: 0.4, softDrift: 0.45, rateStep: 0.03, allowRateAdjust: true });
    sync.setSuspended(false);

    const holder = document.createElement('div'); $('screen').append(holder);
    $('fileInfo').textContent = label; $('fileWarn').hidden = true;
    showView('empty'); updateActiveControls();

    try { await loadYouTubeApi(); } catch (err) { addSysLog(err.message); return; }
    if (mode !== 'link' || !holder.isConnected) return;

    let yt = null, playing = false, hasPlayedOnce = false, realDuration = 0, adActive = false;
    let lastTime = 0, lastAt = Date.now(), quietUntil = 0, playAttemptAt = 0, ytBufTimer = null;
    const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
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
      adActive = next; sync?.setSuspended(adActive);
      send({ t: 'peer-status', status: 'ad', active: adActive });
      showHud(adActive ? 'Ad playing — waiting to re-sync' : 'Ad finished — re-syncing');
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
          quietUntil = Date.now() + 1800; lastTime = t; lastAt = Date.now();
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
      playAttemptAt = Date.now(); safe(() => yt?.playVideo?.());
      return new Promise((ok, no) => setTimeout(() => {
        const st = safe(() => yt?.getPlayerState?.(), -1);
        if (st === -1 || st === 5 || st === 2) no({ name: 'NotAllowedError' }); else ok();
      }, 1800));
    };

    yt = new YT.Player(holder, {
      videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin },
      events: {
        onReady: () => {
          player = fake; sync.attach(fake); setStageBadge('Synced YouTube');
          const t = safe(() => yt?.getVideoData?.()?.title, '');
          if (t) { $('fileInfo').textContent = t; updateMediaSession(t); }
          checkResumeBanner(currentMediaKey, fake);
          clearInterval(ytPollTimer);
          ytPollTimer = setInterval(() => {
            if (player !== fake) return;
            const ad = isAdNow(); setAd(ad); if (ad) return;
            const cur = fake.currentTime, n = Date.now();
            saveProgress(cur);
            const jump = cur - lastTime - (playing ? ((n - lastAt) / 1000) * fake.playbackRate : 0);
            if (!document.hidden && n > quietUntil && hasPlayedOnce && Math.abs(jump) > 2.2) emit('seeked');
            lastTime = cur; lastAt = n;
          }, 800);
        },
        onStateChange: e => {
          const ad = isAdNow(); setAd(ad);
          if (e.data === 3) {
            clearTimeout(ytBufTimer);
            ytBufTimer = setTimeout(() => { if (!adActive) { localIsBuffering = true; send({ t: 'peer-status', status: 'buffering', active: true }); } }, 2200);
          } else {
            clearTimeout(ytBufTimer);
            if (localIsBuffering) { localIsBuffering = false; send({ t: 'peer-status', status: 'buffering', active: false }); }
          }
          if (ad) return;
          if (e.data === 1) { playing = true; hasPlayedOnce = true; $('tapOverlay').hidden = true; emit('play'); }
          else if (e.data === 0) { playing = false; emit('pause'); if (queue.length && isHost) send({ t: 'queue-next' }); }
          else if (e.data === 2) { const was = playing; playing = false; if (was && Date.now() - playAttemptAt > 2500) emit('pause'); }
        },
        onPlaybackRateChange: () => emit('ratechange'),
        onError: () => addSysLog('YouTube blocked embedding this video.')
      }
    });
  }

  function openSharedUrl(url, meta = null) {
    if (!url || (url === sharedUrl && mode === 'link')) return;
    sharedUrl = url; sync?.resetState();
    const ytId = extractYouTubeId(url);
    if (ytId) return playYouTube(ytId, meta?.title || 'YouTube video');
    const isDirect = /\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url);
    if (!isDirect && meta?.source === 'android') { addSysLog(`Friend shared a site page (${meta.title || url}). Open it inside the Watch Party APK or extension.`); return; }
    playDirectOrHls(url, /\.m3u8(\?|$|#)/i.test(url), null, false, null, meta?.title || url);
  }

  // ---------- WebRTC Movie Streaming ----------
  function sendStreamTelemetry() {
    if (mode !== 'stream-host' || !outboundVideoEl) return;
    send({ t: 'stream-status', playing: !outboundVideoEl.paused, time: outboundVideoEl.currentTime || 0, duration: Number.isFinite(outboundVideoEl.duration) ? outboundVideoEl.duration : 0, rate: outboundVideoEl.playbackRate || 1 });
  }

  async function hostCreateOffer(viewerId, iceRestart = false) {
    if (mode !== 'stream-host' || !outboundMediaStream || viewerId === myId) return;
    const prev = hostPCs.get(viewerId);
    let pc;
    if (iceRestart && prev && prev.pc.connectionState !== 'closed') pc = prev.pc;
    else {
      if (prev) { try { prev.pc.close(); } catch {} hostPCs.delete(viewerId); }
      pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
      hostPCs.set(viewerId, { pc, pendingIce: [], restarted: false });
      for (const track of outboundMediaStream.getTracks()) pc.addTrack(track, outboundMediaStream);
      pc.onicecandidate = e => { if (e.candidate) send({ t: 'signal', to: viewerId, data: { type: 'ice', candidate: e.candidate } }); };
      pc.onconnectionstatechange = () => {
        const entry = hostPCs.get(viewerId);
        if (pc.connectionState === 'connected') {
          if (entry) { clearTimeout(entry.discTimer); entry.discTimer = null; entry.restarted = false; }
          applyVideoQuality(pc); setSyncPill('Streaming live', 'live', true); startStatsMonitor(() => pc, 'out');
        } else if (pc.connectionState === 'disconnected' && entry && !entry.restarted) {
          clearTimeout(entry.discTimer);
          entry.discTimer = setTimeout(() => { if (pc.connectionState === 'disconnected' && !entry.restarted) { entry.restarted = true; toast('Reconnecting stream…'); hostCreateOffer(viewerId, true); } }, 3500);
        } else if (pc.connectionState === 'failed') {
          if (entry) clearTimeout(entry.discTimer); setSyncPill('P2P blocked', 'bad', true); if (entry?.pc === pc) hostPCs.delete(viewerId);
        } else if (pc.connectionState === 'closed' && entry?.pc === pc) { clearTimeout(entry.discTimer); hostPCs.delete(viewerId); }
      };
    }
    try {
      const preset = getPreset();
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      const tunedSdp = tuneSdpBandwidth(offer.sdp, preset.maxBitrate, preset.startBitrateKbps);
      try { await pc.setLocalDescription({ type: offer.type, sdp: tunedSdp }); }
      catch { await pc.setLocalDescription(offer); }
      send({ t: 'signal', to: viewerId, data: { type: 'offer', sdp: pc.localDescription } });
      sendStreamTelemetry();
    } catch (err) { setSyncPill('Stream error', 'bad', true); toast(`Stream error: ${err.message}`); }
  }

  function applyHostCtl(msg) {
    if (mode !== 'stream-host' || outboundMode !== 'file' || !outboundVideoEl) return;
    const v = outboundVideoEl, dur = Number.isFinite(v.duration) ? v.duration : Infinity, by = msg.by || 'Friend';
    if (msg.action === 'play') { v.play().catch(() => {}); showHud(`▶ ${by} played`); }
    else if (msg.action === 'pause') { v.pause(); showHud(`⏸ ${by} paused`); }
    else if (msg.action === 'toggle') { if (v.paused) { v.play().catch(() => {}); showHud(`▶ ${by} played`); } else { v.pause(); showHud(`⏸ ${by} paused`); } }
    else if (msg.action === 'seek' && Number.isFinite(msg.value)) { v.currentTime = Math.max(0, Math.min(msg.value, dur)); showHud(`⏩ ${by} skipped to ${fmtTime(v.currentTime)}`); }
    else if (msg.action === 'seekBy' && Number.isFinite(msg.value)) { v.currentTime = Math.max(0, Math.min(v.currentTime + msg.value, dur)); showHud(`⏩ ${by} ${msg.value >= 0 ? '+' : ''}${Math.round(msg.value)}s`); }
    else if (msg.action === 'rate' && Number.isFinite(msg.value)) { v.playbackRate = Math.min(4, Math.max(0.25, msg.value)); showHud(`${by} set ${v.playbackRate}×`); }
    sendStreamTelemetry();
  }

  async function startLocalFileStream(file) {
    $('fileWarn').hidden = true; stopStreaming(true); closeViewerPC(); clearStage(); sharedUrl = null;
    await refreshIce();
    const v = document.createElement('video');
    v.controls = true; v.playsInline = true; v.preload = 'auto'; v.disableRemotePlayback = true;
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    if (typeof v.captureStream !== 'function' && typeof v.mozCaptureStream !== 'function') {
      showEmptyStage(); $('fileWarn').hidden = false; $('fileWarn').textContent = 'iOS Safari cannot host live file streaming. Use Android/Desktop Chrome or "Both Have the File".'; return;
    }
    currentLocalFile = file; currentMediaKey = `${file.name}_${file.size}`;
    if (/\.(mkv|avi|wmv|flv)$/i.test(file.name)) { $('fileWarn').hidden = false; $('fileWarn').textContent = 'Note: .mkv/.avi files often play silently on mobile. MP4 (H.264 + AAC) works smoothly everywhere.'; }
    currentObjectUrl = URL.createObjectURL(file); v.src = currentObjectUrl;
    if (currentSubRawVtt) { player = v; applyCurrentSubtitles(); }
    $('screen').append(v); player = v; outboundVideoEl = v; mode = 'stream-host'; outboundMode = 'file';
    updateMediaSession(file.name);
    setStageBadge(`Streaming: ${file.name}`); setSyncPill('Starting stream…', 'warn', true); $('fileInfo').textContent = `Streaming: ${file.name}`;
    showView('empty'); updateActiveControls();
    try {
      await new Promise((res, rej) => {
        if (v.readyState >= 1) return res();
        const ok = () => { clean(); res(); }, err = () => { clean(); rej(new Error('Browser cannot decode this file. Try MP4 (H.264 + AAC).')); };
        const clean = () => { v.removeEventListener('loadedmetadata', ok); v.removeEventListener('error', err); };
        v.addEventListener('loadedmetadata', ok); v.addEventListener('error', err);
      });
    } catch (err) { $('fileWarn').hidden = false; $('fileWarn').textContent = err.message; stopStreaming(false); return; }
    checkResumeBanner(currentMediaKey, v);
    v.addEventListener('timeupdate', () => saveProgress(v.currentTime));
    v.addEventListener('pause', () => saveProgress(v.currentTime, true));
    await v.play().catch(() => {});
    // Cap captureStream at 30fps so 60fps/4K files don't overload WebRTC encoder & cause buffering.
    const capFps = IS_MOBILE ? 24 : (getPreset().maxFps || 30);
    const stream = typeof v.captureStream === 'function' ? v.captureStream(capFps) : v.mozCaptureStream(capFps);
    if (!stream || !stream.getTracks().length) { $('fileWarn').hidden = false; $('fileWarn').textContent = 'Press play on the video first, then retry.'; stopStreaming(false); return; }
    outboundMediaStream = stream;
    for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) v.addEventListener(ev, sendStreamTelemetry);
    v.addEventListener('playing', () => applyMovieBoost(v));
    clearInterval(statusTimer); statusTimer = setInterval(sendStreamTelemetry, 600);
    send({ t: 'stream-start', mode: 'file', title: file.name, duration: Number.isFinite(v.duration) ? v.duration : 0 });
    for (const p of peers) if (p.id !== myId) hostCreateOffer(p.id);
    toast('Keep this tab visible while streaming so frames stay smooth.');
  }

  async function startScreenShare() {
    $('screenWarn').hidden = true;
    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) { $('screenWarn').hidden = false; $('screenWarn').textContent = 'Tab sharing is desktop-only. On mobile, use the Watch Party APK.'; return; }
    await refreshIce();
    let media;
    try { media = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } }, audio: true }); }
    catch (err) { if (err?.name !== 'NotAllowedError') { $('screenWarn').hidden = false; $('screenWarn').textContent = err.message; } return; }
    stopStreaming(true); closeViewerPC(); clearStage(); sharedUrl = null;
    outboundMediaStream = media; outboundMode = 'screen'; mode = 'stream-host';
    const v = document.createElement('video'); v.srcObject = media; v.muted = true; v.playsInline = true; v.autoplay = true;
    $('screen').append(v); player = v; outboundVideoEl = v; v.play().catch(() => {});
    const vt = media.getVideoTracks()[0], title = vt?.label || 'Shared Tab';
    if (!media.getAudioTracks().length) toast('Tip: check "Also share tab audio" for sound.');
    vt?.addEventListener('ended', () => { if (mode === 'stream-host' && outboundMode === 'screen') stopStreaming(true); });
    setStageBadge(`Sharing: ${title}`); setSyncPill('Live share', 'live', true); $('fileInfo').textContent = `Sharing: ${title}`;
    showView('empty'); updateActiveControls();
    send({ t: 'stream-start', mode: 'screen', title, duration: 0 });
    for (const p of peers) if (p.id !== myId) hostCreateOffer(p.id);
  }

  function prepareViewerStage(info) {
    if (!info || info.hostId === myId) return;
    if (mode === 'stream-host') stopStreaming(false);
    clearStage(); sharedUrl = null; mode = 'stream-viewer'; activeStream = info;
    currentJitterTargetMs = 750;
    viewerTelemetry = { playing: false, time: 0, duration: info.duration || 0, rate: 1, at: Date.now() };
    const v = document.createElement('video');
    v.playsInline = true; v.autoplay = true; v.disableRemotePlayback = true;
    v.volume = Number($('rVol').value) || 1; v.muted = false;
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    v.addEventListener('waiting', () => {
      clearTimeout(viewerBufTimer);
      viewerBufTimer = setTimeout(() => {
        if (mode === 'stream-viewer' && $('streamBufferingOverlay')) {
          $('streamBufferingOverlay').hidden = false;
          if (currentJitterTargetMs < 1500) setViewerJitterTarget(currentJitterTargetMs + 250);
        }
      }, 1100);
    });
    v.addEventListener('stalled', () => {
      clearTimeout(viewerBufTimer);
      viewerBufTimer = setTimeout(() => {
        if (mode === 'stream-viewer' && $('streamBufferingOverlay')) $('streamBufferingOverlay').hidden = false;
      }, 1300);
    });
    const clearBuf = () => {
      clearTimeout(viewerBufTimer);
      if ($('streamBufferingOverlay')) $('streamBufferingOverlay').hidden = true;
    };
    v.addEventListener('playing', clearBuf);
    v.addEventListener('canplay', clearBuf);
    $('screen').append(v); viewerVideoEl = v; player = v;
    updateMediaSession(info.title);
    setStageBadge(`LIVE · ${info.hostName}: ${info.title}`); setSyncPill('Connecting…', 'warn', true);
    $('fileInfo').textContent = `Watching ${info.hostName}'s stream`;
    $('remoteControls').hidden = false;
    $('remoteSeekRow').hidden = !info.canSeek; $('remotePlayControls').hidden = !info.canSeek;
    $('rMute').textContent = 'Mute';
    showView('empty'); updateActiveControls();
  }

  function updateViewerUI() {
    if (mode !== 'stream-viewer') return;
    const t = viewerTelemetry, el = t.playing ? Math.max(0, (Date.now() - t.at) / 1000) * (t.rate || 1) : 0;
    const est = t.duration > 0 ? Math.min(t.duration, t.time + el) : t.time + el;
    if (!isSeekingSlider && t.duration > 0) { $('remoteSeek').max = String(t.duration); $('remoteSeek').value = String(est); }
    $('remoteTime').textContent = `${fmtTime(est)} / ${fmtTime(t.duration)}`;
    $('rToggle').textContent = t.playing ? 'Pause' : 'Play';
    if ([0.5, 0.75, 1, 1.25, 1.5, 2].includes(t.rate)) $('rRate').value = String(t.rate);
  }

  async function viewerHandleOffer(fromId, sdp) {
    if (!activeStream || activeStream.hostId !== fromId) return;
    if (mode !== 'stream-viewer' || !viewerVideoEl) prepareViewerStage(activeStream);
    await refreshIce();
    let pc = viewerPC;
    if (!pc || pc.connectionState === 'closed' || pc.connectionState === 'failed') {
      closeViewerPC(); pc = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 }); viewerPC = pc;
      const inbound = new MediaStream();
      pc.ontrack = e => {
        try {
          if (e.receiver && 'jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = currentJitterTargetMs;
          if (e.receiver && 'playoutDelayHint' in e.receiver) e.receiver.playoutDelayHint = currentJitterTargetMs / 1000;
        } catch {}
        viewerVideoEl.srcObject = (e.streams && e.streams[0]) ? e.streams[0] : (inbound.addTrack(e.track), inbound);
        applyMovieBoost(viewerVideoEl);
        viewerVideoEl.play().catch(err => {
          if (err?.name === 'NotAllowedError') {
            viewerVideoEl.muted = true; $('rMute').textContent = 'Unmute';
            viewerVideoEl.play().then(() => toast('Playing muted — tap Unmute')).catch(() => { $('tapOverlay').hidden = false; });
          }
        });
      };
      pc.onicecandidate = e => { if (e.candidate) send({ t: 'signal', to: fromId, data: { type: 'ice', candidate: e.candidate } }); };
      clearTimeout(viewerDiscTimer); viewerDiscTimer = null;
      pc.onconnectionstatechange = () => {
        if (pc !== viewerPC) return;
        if (pc.connectionState === 'connected') {
          clearTimeout(viewerDiscTimer);
          setSyncPill('Live P2P', 'live', true);
          startStatsMonitor(() => viewerPC, 'in');
          if ($('streamBufferingOverlay')) $('streamBufferingOverlay').hidden = true;
        } else if (pc.connectionState === 'connecting') {
          setSyncPill('Connecting…', 'warn', true);
        } else if (pc.connectionState === 'disconnected') {
          clearTimeout(viewerDiscTimer);
          viewerDiscTimer = setTimeout(() => { if (pc === viewerPC && pc.connectionState === 'disconnected') send({ t: 'stream-request', iceRestart: true }); }, 3500);
        } else if (pc.connectionState === 'failed') {
          clearTimeout(viewerDiscTimer);
          setSyncPill('Stream blocked — Retry', 'bad', true);
          if ($('streamBufferingOverlay')) {
            $('bufTitle').textContent = 'Connection dropped';
            $('bufSub').textContent = 'Tap Retry Connection, or switch to Both Have the File for lossless sync.';
            $('streamBufferingOverlay').hidden = false;
          }
        }
      };
    }
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      while (viewerPendingIce.length) await pc.addIceCandidate(viewerPendingIce.shift()).catch(() => {});
      const answer = await pc.createAnswer();
      const preset = getPreset();
      const tunedSdp = tuneSdpBandwidth(answer.sdp, preset.maxBitrate, preset.startBitrateKbps);
      try { await pc.setLocalDescription({ type: answer.type, sdp: tunedSdp }); }
      catch { await pc.setLocalDescription(answer); }
      send({ t: 'signal', to: fromId, data: { type: 'answer', sdp: pc.localDescription } });
    } catch (err) { setSyncPill('Stream failed', 'bad', true); toast(`Stream error: ${err.message}`); }
  }

  async function handleSignal(msg) {
    const { from, data } = msg; if (!from || !data) return;
    if (data.type === 'offer') return viewerHandleOffer(from, data.sdp);
    if (data.type === 'answer' && mode === 'stream-host') {
      const e = hostPCs.get(from); if (!e) return;
      try { await e.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)); while (e.pendingIce.length) await e.pc.addIceCandidate(e.pendingIce.shift()).catch(() => {}); } catch {}
    } else if (data.type === 'ice' && data.candidate) {
      const c = new RTCIceCandidate(data.candidate);
      if (mode === 'stream-host') { const e = hostPCs.get(from); if (e) e.pc.remoteDescription ? e.pc.addIceCandidate(c).catch(() => {}) : e.pendingIce.push(c); }
      else if (viewerPC && activeStream?.hostId === from) viewerPC.remoteDescription ? viewerPC.addIceCandidate(c).catch(() => {}) : viewerPendingIce.push(c);
    }
  }

  // ---------- Voice Chat Studio ----------
  function applyMicEnabled() {
    if (!voiceStream) return;
    const pttOn = $('pttMode').checked;
    const shouldTransmit = !voiceMuted && !voiceDeafened && (!pttOn || pttActive);
    for (const t of voiceStream.getAudioTracks()) t.enabled = shouldTransmit;
    if (micGainNode && audioCtx) micGainNode.gain.setTargetAtTime(shouldTransmit && micGateOpen ? myMicGainVal : 0, audioCtx.currentTime, 0.025);
    $('voiceMuteBtn').textContent = voiceMuted ? 'Unmute' : 'Mute';
    $('voiceMuteBtn').classList.toggle('active', voiceMuted);
    $('voiceDeafenBtn').textContent = voiceDeafened ? 'Undeafen' : 'Deafen';
    $('voiceDeafenBtn').classList.toggle('active', voiceDeafened);
  }

  function boostVoiceSenderBitrate(pc) {
    try {
      for (const s of pc.getSenders()) {
        if (s.track?.kind !== 'audio') continue;
        const p = s.getParameters(); if (!p.encodings?.length) continue;
        p.encodings[0].maxBitrate = 96000; s.setParameters(p).catch(() => {});
      }
    } catch {}
  }

  function applyVoiceFx(preset = 'normal') {
    if (!micFxLow || !micFxHigh || !micFxFilter || !audioCtx) return;
    const now = audioCtx.currentTime;
    micFxLow.gain.setTargetAtTime(0, now, 0.05);
    micFxHigh.gain.setTargetAtTime(0, now, 0.05);
    micFxFilter.type = 'allpass';
    if (micFxDry) micFxDry.gain.setTargetAtTime(1, now, 0.04);
    if (micFxWet) micFxWet.gain.setTargetAtTime(0, now, 0.04);
    if (micFxRingGain) micFxRingGain.gain.setTargetAtTime(0, now, 0.04);
    if (preset === 'radio') { micFxFilter.type = 'bandpass'; micFxFilter.frequency.setTargetAtTime(1400, now, 0.05); micFxFilter.Q.setTargetAtTime(2.5, now, 0.05); }
    else if (preset === 'deep') { micFxLow.gain.setTargetAtTime(11, now, 0.05); micFxHigh.gain.setTargetAtTime(-8, now, 0.05); }
    else if (preset === 'bright') { micFxLow.gain.setTargetAtTime(-10, now, 0.05); micFxHigh.gain.setTargetAtTime(10, now, 0.05); }
    else if (preset === 'robot' && micFxDry && micFxWet && micFxRingGain) {
      micFxDry.gain.setTargetAtTime(0.18, now, 0.04); micFxWet.gain.setTargetAtTime(0.95, now, 0.04); micFxRingGain.gain.setTargetAtTime(1.0, now, 0.04);
    }
  }

  function startVadLoop() {
    clearInterval(vadTimer);
    vadTimer = setInterval(() => {
      if (!inVoice) return;
      let someoneElseTalking = false;
      activeSpeakers.clear();
      try {
        const ctx = ensureAudioCtx(); if (!ctx) return;
        if (micAnalyser && micBuf) {
          micAnalyser.getByteFrequencyData(micBuf);
          let sum = 0; for (let i = 0; i < micBuf.length; i++) sum += micBuf[i];
          const avg = sum / micBuf.length;
          $('micMeterFill').style.width = `${Math.min(100, Math.round((avg / 40) * 100))}%`;
          const openNow = avg >= myMicGateVal; micGateOpen = openNow;
          const pttOn = $('pttMode').checked;
          if (!voiceMuted && !voiceDeafened && (!pttOn || pttActive)) {
            if (micGainNode) micGainNode.gain.setTargetAtTime(openNow ? myMicGainVal : 0, ctx.currentTime, 0.03);
            if (openNow && avg > 14) activeSpeakers.add(myId);
          }
          $('micMeterFill').style.background = openNow ? 'var(--good)' : 'var(--muted)';
        }
        for (const [pid, e] of voicePCs.entries()) {
          if (e.analyser && e.buf && !locallyMutedPeers.has(pid) && !voiceDeafened) {
            e.analyser.getByteFrequencyData(e.buf);
            let sum = 0; for (let i = 0; i < e.buf.length; i++) sum += e.buf[i];
            if (sum / e.buf.length > 16) { activeSpeakers.add(pid); someoneElseTalking = true; }
          }
        }
      } catch {}
      isDuckingNow = someoneElseTalking;
      updateEffectiveGain();
      updateSpeakingIndicators();
    }, 100);
  }

  function closeVoicePeer(id) {
    const e = voicePCs.get(id); if (!e) return;
    try { e.pc.close(); } catch {} e.audioEl?.remove(); voicePCs.delete(id); renderPerPeerVols();
  }
  function stopMicTest() {
    micTestActive = false;
    if (micTestGain) { try { micTestGain.disconnect(); } catch {} micTestGain = null; }
    $('micTestBtn').textContent = 'Test Mic (Self-Hear)'; $('micTestBtn').classList.remove('active');
  }
  function leaveVoice() {
    if (!inVoice && !voiceStream && !rawMicStream) return;
    stopMicTest();
    inVoice = false; voiceMuted = false; voiceDeafened = false; pttActive = false; isDuckingNow = false; activeSpeakers.clear();
    clearInterval(vadTimer); updateEffectiveGain();
    for (const id of [...voicePCs.keys()]) closeVoicePeer(id);
    try { micFxRingOsc?.stop(); } catch {}
    for (const node of [micSrcNode, micFxFilter, micFxLow, micFxHigh, micFxDry, micFxWet, micFxRingOsc, micFxRingGain, micGainNode, micAnalyser, micDestNode]) { try { node?.disconnect(); } catch {} }
    for (const s of [rawMicStream, voiceStream]) if (s) for (const t of s.getTracks()) { try { t.stop(); } catch {} }
    rawMicStream = null; voiceStream = null; micSrcNode = null; micFxFilter = null; micFxLow = null; micFxHigh = null; micFxDry = null; micFxWet = null; micFxRingOsc = null; micFxRingGain = null; micGainNode = null; micDestNode = null; micAnalyser = null; micBuf = null;
    $('micMeterFill').style.width = '0%';
    send({ t: 'voice-state', inVoice: false, muted: false });
    $('voiceJoinBtn').textContent = 'Join Voice'; $('voiceJoinBtn').classList.remove('danger');
    $('voiceMuteBtn').hidden = true; $('voiceDeafenBtn').hidden = true; $('hpBtn').hidden = true; $('pttBtn').hidden = true;
    updateSpeakingIndicators(); renderPerPeerVols();
  }

  async function toggleVoice() {
    if (inVoice) return leaveVoice();
    if (!navigator.mediaDevices?.getUserMedia) return toast('Microphone requires HTTPS (or localhost).');
    await refreshIce();
    try {
      rawMicStream = await navigator.mediaDevices.getUserMedia({ audio: { sampleRate: 48000, channelCount: 1, echoCancellation: !!$('optEcho').checked, noiseSuppression: !!$('optNoise').checked, autoGainControl: !!$('optAgc').checked } });
    } catch (err) { toast(err?.name === 'NotAllowedError' ? 'Mic permission denied.' : `Mic error: ${err.message}`); return; }
    const ctx = ensureAudioCtx();
    if (ctx) {
      try {
        micSrcNode = ctx.createMediaStreamSource(rawMicStream);
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 80;
        micFxFilter = ctx.createBiquadFilter(); micFxFilter.type = 'allpass';
        micFxLow = ctx.createBiquadFilter(); micFxLow.type = 'lowshelf'; micFxLow.frequency.value = 260;
        micFxHigh = ctx.createBiquadFilter(); micFxHigh.type = 'highshelf'; micFxHigh.frequency.value = 1800;
        micFxDry = ctx.createGain(); micFxDry.gain.value = 1;
        micFxWet = ctx.createGain(); micFxWet.gain.value = 0;
        const ringCarrier = ctx.createGain(); ringCarrier.gain.value = 0;
        micFxRingOsc = ctx.createOscillator(); micFxRingOsc.type = 'sine'; micFxRingOsc.frequency.value = 55;
        micFxRingGain = ctx.createGain(); micFxRingGain.gain.value = 0;
        micFxRingOsc.connect(micFxRingGain); micFxRingGain.connect(ringCarrier.gain); micFxRingOsc.start();
        const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -22; comp.ratio.value = 3.5; comp.knee.value = 20; comp.attack.value = 0.006; comp.release.value = 0.15;
        micGainNode = ctx.createGain(); micGainNode.gain.value = myMicGainVal;
        micAnalyser = ctx.createAnalyser(); micAnalyser.fftSize = 256; micBuf = new Uint8Array(micAnalyser.frequencyBinCount);
        micDestNode = ctx.createMediaStreamDestination();
        micSrcNode.connect(hp); hp.connect(micFxFilter); micFxFilter.connect(micFxLow); micFxLow.connect(micFxHigh);
        micFxHigh.connect(micFxDry); micFxHigh.connect(ringCarrier); ringCarrier.connect(micFxWet);
        micFxDry.connect(comp); micFxWet.connect(comp); comp.connect(micAnalyser); comp.connect(micGainNode); micGainNode.connect(micDestNode);
        applyVoiceFx($('voiceFx').value || 'normal');
        voiceStream = micDestNode.stream;
      } catch { voiceStream = rawMicStream; }
    } else voiceStream = rawMicStream;
    inVoice = true; voiceMuted = false; voiceDeafened = false; pttActive = false;
    $('voiceJoinBtn').textContent = 'Leave Voice'; $('voiceJoinBtn').classList.add('danger');
    $('voiceMuteBtn').hidden = false; $('voiceDeafenBtn').hidden = false; $('hpBtn').hidden = false;
    $('pttBtn').hidden = !$('pttMode').checked;
    applyMicEnabled(); startVadLoop(); populateOutputDevices(); renderPerPeerVols();
    send({ t: 'voice-state', inVoice: true, muted: false, headphones: myHeadphones });
    for (const p of peers) if (p.id !== myId && p.inVoice) maybeVoicePC(p.id, myId < p.id);
  }

  async function maybeVoicePC(targetId, offerer) {
    if (!inVoice || !voiceStream || targetId === myId) return;
    if (voicePCs.has(targetId) && offerer) return;
    closeVoicePeer(targetId);
    const pc = new RTCPeerConnection({ iceServers });
    const audioEl = document.createElement('audio'); audioEl.autoplay = true; audioEl.playsInline = true; $('audioSink').append(audioEl);
    const entry = { pc, pendingIce: [], audioEl, gainNode: null, analyser: null, buf: null };
    voicePCs.set(targetId, entry);
    for (const t of voiceStream.getTracks()) pc.addTrack(t, voiceStream);
    pc.ontrack = e => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      audioEl.srcObject = stream; audioEl.play().catch(() => {});
      const ctx = ensureAudioCtx();
      if (ctx) {
        try {
          const src = ctx.createMediaStreamSource(stream);
          const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
          const clarity = ctx.createBiquadFilter(); clarity.type = 'peaking'; clarity.frequency.value = 2800; clarity.Q.value = 1; clarity.gain.value = 3;
          const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 4; comp.knee.value = 24; comp.attack.value = 0.008; comp.release.value = 0.16;
          const an = ctx.createAnalyser(); an.fftSize = 256;
          const gainNode = ctx.createGain(); gainNode.gain.value = voiceMasterGain;
          src.connect(hp); hp.connect(clarity); clarity.connect(comp); comp.connect(an); comp.connect(gainNode); gainNode.connect(ctx.destination);
          entry.gainNode = gainNode; entry.analyser = an; entry.buf = new Uint8Array(an.frequencyBinCount); audioEl.muted = true;
        } catch {}
      }
      applyVoiceOutputGain(targetId); renderPerPeerVols();
    };
    pc.onicecandidate = e => { if (e.candidate) send({ t: 'voice-signal', to: targetId, data: { type: 'ice', candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'connected') boostVoiceSenderBitrate(pc); else if (['failed', 'closed'].includes(pc.connectionState) && voicePCs.get(targetId)?.pc === pc) closeVoicePeer(targetId); };
    if (offerer) { try { const o = await pc.createOffer(); await pc.setLocalDescription(o); send({ t: 'voice-signal', to: targetId, data: { type: 'offer', sdp: pc.localDescription } }); } catch {} }
    return entry;
  }

  async function handleVoiceSignal(msg) {
    const { from, data } = msg; if (!from || !data || !inVoice || !voiceStream) return;
    if (data.type === 'offer') {
      const e = await maybeVoicePC(from, false); if (!e) return;
      try { await e.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)); while (e.pendingIce.length) await e.pc.addIceCandidate(e.pendingIce.shift()).catch(() => {}); const a = await e.pc.createAnswer(); await e.pc.setLocalDescription(a); send({ t: 'voice-signal', to: from, data: { type: 'answer', sdp: e.pc.localDescription } }); } catch {}
      return;
    }
    const e = voicePCs.get(from); if (!e) return;
    if (data.type === 'answer') { try { await e.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)); while (e.pendingIce.length) await e.pc.addIceCandidate(e.pendingIce.shift()).catch(() => {}); } catch {} }
    else if (data.type === 'ice' && data.candidate) { const c = new RTCIceCandidate(data.candidate); e.pc.remoteDescription ? e.pc.addIceCandidate(c).catch(() => {}) : e.pendingIce.push(c); }
  }

  // ---------- P2P DataChannel File Transfer ----------
  function closeXfer(hideBanner = false) {
    if (xferDC) { xferDC.onmessage = xferDC.onopen = xferDC.onerror = xferDC.onclose = null; try { xferDC.close(); } catch {} xferDC = null; }
    if (xferPC) { xferPC.onicecandidate = xferPC.ondatachannel = xferPC.onconnectionstatechange = null; try { xferPC.close(); } catch {} xferPC = null; }
    xferPeerId = null; xferPendingIce = []; xferRecvChunks = []; xferRecvMeta = null; xferRecvBytes = 0;
    if (hideBanner) { $('xferBanner').hidden = true; $('xferBarWrap').hidden = true; $('xferCancelBtn').hidden = true; $('xferAcceptBtn').hidden = true; $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true; }
  }

  async function startFileTransferTo(targetPeerId) {
    const file = offeredFile || currentLocalFile; if (!file) return toast('Load a local movie first.');
    closeXfer(); await refreshIce(); xferPeerId = targetPeerId;
    const pc = new RTCPeerConnection({ iceServers }); xferPC = pc;
    const dc = pc.createDataChannel('wp-file', { ordered: true }); xferDC = dc;
    dc.bufferedAmountLowThreshold = 256 * 1024;
    pc.onicecandidate = e => { if (e.candidate) send({ t: 'xfer-signal', to: targetPeerId, data: { type: 'ice', candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => { if (pc === xferPC && pc.connectionState === 'failed') { $('xferText').textContent = 'P2P transfer failed.'; $('xferCancelBtn').hidden = true; closeXfer(false); } };
    dc.onopen = async () => {
      try { dc.send(JSON.stringify({ meta: true, name: file.name, size: file.size, mime: file.type || 'video/mp4' })); } catch { return; }
      $('xferBanner').hidden = false; $('xferBarWrap').hidden = false; $('xferCancelBtn').hidden = false;
      $('xferAcceptBtn').hidden = true; $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true;
      const CHUNK = 65536; let offset = 0; const startTs = Date.now();
      try {
        while (offset < file.size && dc === xferDC && dc.readyState === 'open') {
          if (dc.bufferedAmount > 2 * 1024 * 1024) await new Promise(r => { dc.onbufferedamountlow = () => { dc.onbufferedamountlow = null; r(); }; setTimeout(r, 80); });
          if (dc !== xferDC || dc.readyState !== 'open') break;
          const slice = await file.slice(offset, offset + CHUNK).arrayBuffer();
          dc.send(slice); offset += slice.byteLength;
          const pct = Math.min(100, Math.round((offset / file.size) * 100));
          const mbps = ((offset * 8) / Math.max(0.2, (Date.now() - startTs) / 1000) / 1e6).toFixed(1);
          $('xferText').textContent = `Sending "${file.name}": ${pct}% (${mbps} Mbps)`; $('xferBarFill').style.width = `${pct}%`;
        }
        if (offset >= file.size) { $('xferText').textContent = `Sent "${file.name}" (100% lossless!)`; $('xferCancelBtn').hidden = true; }
      } catch { $('xferText').textContent = 'Transfer stopped.'; $('xferCancelBtn').hidden = true; }
    };
    const offer = await pc.createOffer(); await pc.setLocalDescription(offer);
    send({ t: 'xfer-signal', to: targetPeerId, data: { type: 'offer', sdp: pc.localDescription } });
  }

  async function handleXferSignal(msg) {
    const { from, data } = msg; if (!from || !data) return;
    if (data.type === 'offer') {
      closeXfer(); await refreshIce(); xferPeerId = from; xferRecvChunks = []; xferRecvBytes = 0; xferRecvMeta = null;
      const pc = new RTCPeerConnection({ iceServers }); xferPC = pc;
      pc.onicecandidate = e => { if (e.candidate) send({ t: 'xfer-signal', to: from, data: { type: 'ice', candidate: e.candidate } }); };
      pc.ondatachannel = ev => {
        const dc = ev.channel; xferDC = dc; dc.binaryType = 'arraybuffer';
        dc.onmessage = m => {
          if (typeof m.data === 'string') {
            try { const parsed = JSON.parse(m.data); if (parsed?.meta) { xferRecvMeta = parsed; $('xferBanner').hidden = false; $('xferBarWrap').hidden = false; $('xferCancelBtn').hidden = false; $('xferAcceptBtn').hidden = true; $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true; } } catch {}
            return;
          }
          xferRecvChunks.push(m.data); xferRecvBytes += m.data.byteLength;
          if (xferRecvMeta?.size) {
            const pct = Math.min(100, Math.round((xferRecvBytes / xferRecvMeta.size) * 100));
            $('xferText').textContent = `Receiving "${xferRecvMeta.name}": ${pct}%`; $('xferBarFill').style.width = `${pct}%`;
            if (xferRecvBytes >= xferRecvMeta.size) {
              const blob = new Blob(xferRecvChunks, { type: xferRecvMeta.mime || 'video/mp4' });
              const fileObj = new File([blob], xferRecvMeta.name || 'movie.mp4', { type: blob.type });
              xferRecvChunks = []; if (xferResultBlobUrl) URL.revokeObjectURL(xferResultBlobUrl); xferResultBlobUrl = URL.createObjectURL(blob);
              $('xferText').textContent = `Received "${fileObj.name}" (lossless!)`; $('xferCancelBtn').hidden = true;
              $('xferPlayBtn').hidden = false; $('xferSaveBtn').hidden = false;
              $('xferPlayBtn').onclick = () => playDirectOrHls(null, false, v => send({ t: 'file-info', duration: Number.isFinite(v.duration) ? v.duration : 0 }), true, fileObj, fileObj.name);
              $('xferSaveBtn').onclick = () => { const a = document.createElement('a'); a.href = xferResultBlobUrl; a.download = fileObj.name; a.click(); };
            }
          }
        };
      };
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      while (xferPendingIce.length) await pc.addIceCandidate(xferPendingIce.shift()).catch(() => {});
      const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
      send({ t: 'xfer-signal', to: from, data: { type: 'answer', sdp: pc.localDescription } });
    } else if (data.type === 'answer' && xferPC) {
      await xferPC.setRemoteDescription(new RTCSessionDescription(data.sdp)).catch(() => {});
      while (xferPendingIce.length) await xferPC.addIceCandidate(xferPendingIce.shift()).catch(() => {});
    } else if (data.type === 'ice' && data.candidate) {
      const c = new RTCIceCandidate(data.candidate);
      if (xferPC?.remoteDescription) await xferPC.addIceCandidate(c).catch(() => {}); else xferPendingIce.push(c);
    }
  }

  // ---------- Fun Features, Ambilight, Snapshot, Recap PNG ----------
  function playSynthSfx(name) {
    if ($('sfxMute')?.checked) return;
    const ctx = ensureAudioCtx(); if (!ctx) return;
    const now = ctx.currentTime;
    const playTone = (freq, start, dur, type = 'triangle', vol = 0.16) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, now + start);
      g.gain.setValueAtTime(vol, now + start); g.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      o.connect(g); g.connect(ctx.destination); o.start(now + start); o.stop(now + start + dur + 0.02);
    };
    if (name === 'dun') { playTone(146.8, 0, 0.35, 'sawtooth', 0.14); playTone(138.6, 0.32, 0.35, 'sawtooth', 0.14); playTone(98, 0.65, 0.9, 'sawtooth', 0.18); }
    else if (name === 'rimshot') { playTone(220, 0, 0.09, 'square', 0.1); playTone(150, 0.16, 0.11, 'triangle', 0.16); playTone(900, 0.34, 0.35, 'sawtooth', 0.03); }
    else if (name === 'pop') {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.setValueAtTime(180, now); o.frequency.exponentialRampToValueAtTime(720, now + 0.08);
      g.gain.setValueAtTime(0.22, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      o.connect(g); g.connect(ctx.destination); o.start(now); o.stop(now + 0.1);
    } else if (name === 'cheer') { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, i * 0.07, 0.45, 'triangle', 0.1)); }
    else if (name === 'clap') { [0, 0.08, 0.16, 0.25].forEach(d => playTone(180 + Math.random() * 140, d, 0.05, 'square', 0.09)); }
    else if (name === 'buzzer') { playTone(110, 0, 0.45, 'sawtooth', 0.16); playTone(116, 0, 0.45, 'sawtooth', 0.12); }
  }

  function applyIntermission(until, byName = '') {
    clearInterval(intermissionTimer);
    const ov = $('intermissionOverlay');
    const endBtn = $('endBreakBtn');
    if (!until || until <= Date.now()) { ov.hidden = true; if (endBtn) endBtn.disabled = true; return; }
    ov.hidden = false; if (endBtn) endBtn.disabled = false;
    $('intermissionBy').textContent = byName ? `Started by ${byName}` : '';
    if (player && !player.paused) player.pause?.();
    const tick = () => {
      const leftSec = Math.ceil((until - Date.now()) / 1000);
      if (leftSec <= 0) { clearInterval(intermissionTimer); ov.hidden = true; if (endBtn) endBtn.disabled = true; toast('Snack break over!'); return; }
      $('intermissionClock').textContent = fmtTime(leftSec);
    };
    tick(); intermissionTimer = setInterval(tick, 500);
  }

  function hasBingoLine(arr) {
    const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
    return lines.some(([a,b,c]) => arr[a] && arr[b] && arr[c]);
  }
  function renderBingo() {
    const grid = $('bingoGrid'); if (!grid) return;
    $('bingoPackSel').value = bingoPack;
    const tropes = BINGO_PACKS[bingoPack] || BINGO_PACKS.action;
    grid.replaceChildren();
    tropes.forEach((label, idx) => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = bingoState[idx] ? 'bingo-cell hit' : 'bingo-cell';
      b.textContent = label; b.onclick = () => send({ t: 'bingo-toggle', idx });
      grid.append(b);
    });
  }

  function takeSnapshot() {
    const src = player instanceof HTMLVideoElement ? player : (demoInstance?.canvas || viewerVideoEl);
    if (!src || !(src.videoWidth || src.width)) return toast('Play a local file, stream, or demo reel first.');
    try {
      const w = src.videoWidth || src.width, h = src.videoHeight || src.height;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.drawImage(src, 0, 0, w, h);
      const barH = Math.max(38, Math.round(h * 0.065));
      g.fillStyle = 'rgba(8,10,14,0.84)'; g.fillRect(0, h - barH, w, barH);
      g.fillStyle = '#f5c451'; g.font = `700 ${Math.round(barH * 0.44)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      g.fillText(`Watch Party · ${roomSettings.title || roomDisplayName || 'Movie Night'} · ${fmtTime(currentVideoTime())}`, 20, h - Math.round(barH * 0.32));
      const a = document.createElement('a'); a.download = `watchparty-${Math.round(currentVideoTime())}s.png`; a.href = c.toDataURL('image/png'); a.click();
      toast('Snapshot saved as PNG!');
    } catch { toast('Cannot capture cross-origin video frames.'); }
  }

  function toggleAmbilight() {
    const btn = $('ccAmbiBtn'), glow = $('ambilightGlow');
    if (ambilightTimer) {
      clearInterval(ambilightTimer); ambilightTimer = null;
      glow.classList.remove('active'); glow.style.background = '';
      btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return toast('Reduced motion is enabled.');
    btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true'); glow.classList.add('active');
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const g = c.getContext('2d', { willReadFrequently: true });
    const sample = () => {
      const src = player instanceof HTMLVideoElement ? player : (demoInstance?.canvas || viewerVideoEl);
      if (!src || (player && player.paused)) return;
      try {
        g.drawImage(src, 0, 0, 8, 8);
        const d = g.getImageData(0, 0, 8, 8).data;
        let r = 0, gr = 0, b = 0, n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i+1]; b += d[i+2]; }
        glow.style.background = `radial-gradient(circle at 50% 50%, rgba(${Math.round(r/n)},${Math.round(gr/n)},${Math.round(b/n)},0.95), transparent 72%)`;
      } catch {}
    };
    sample();
    ambilightTimer = setInterval(sample, 950);
  }

  function renderRecapCanvas() {
    const c = $('recapCanvas'); const g = c.getContext('2d');
    const w = c.width, h = c.height;
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0a0d13'); bg.addColorStop(1, '#18140f');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const glow = g.createRadialGradient(w - 110, 90, 20, w - 110, 90, 320);
    glow.addColorStop(0, 'rgba(245, 196, 81, 0.24)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 2; g.strokeRect(20, 20, w - 40, h - 40);

    g.fillStyle = '#f5c451'; g.font = '700 16px "JetBrains Mono", monospace';
    g.fillText(`WATCH PARTY  ·  NIGHT #${roomStats.nights || 1}`, 48, 66);
    g.fillStyle = '#f4f5f8'; g.font = '800 38px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText(roomSettings.title || roomDisplayName || 'Movie Night', 48, 114);
    g.fillStyle = '#a4aec2'; g.font = '500 17px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText(`Screening room  ·  ${new Date().toLocaleDateString()}`, 48, 146);

    const cards = [
      ['MESSAGES', String(roomStats.messagesSent || 0)],
      ['REACTIONS', String(roomStats.reactionsSent || 0)],
      ['MOMENTS', String(bookmarks.length || roomStats.bookmarksCount || 0)],
      ['PEAK FRIENDS', String(Math.max(peers.length, roomStats.peakPeers || 1))]
    ];
    cards.forEach(([lbl, val], i) => {
      const x = 48 + i * 168;
      g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x, 184, 154, 116);
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1; g.strokeRect(x, 184, 154, 116);
      g.fillStyle = '#a4aec2'; g.font = '700 13px "JetBrains Mono", monospace'; g.fillText(lbl, x + 16, 214);
      g.fillStyle = '#f5c451'; g.font = '800 42px "Plus Jakarta Sans", system-ui, sans-serif'; g.fillText(val, x + 16, 274);
    });

    g.fillStyle = '#e5e9f2'; g.font = '600 18px "Plus Jakarta Sans", system-ui, sans-serif';
    const topTxt = roomStats.topReactor ? `Top Reactor: ${roomStats.topReactor.name} (${roomStats.topReactor.count} reactions)` : `Now Playing: ${$('fileInfo').textContent}`;
    g.fillText(topTxt, 48, 356);
    g.fillStyle = '#a4aec2'; g.font = '500 16px "Plus Jakarta Sans", system-ui, sans-serif';
    g.fillText(`Videos watched: ${roomStats.videosWatched || (mode === 'idle' ? 0 : 1)}  ·  Bingo tiles hit: ${bingoState.filter(Boolean).length}/9`, 48, 388);
  }

  function updateDiagBox() {
    const box = $('diagBox'); if (!box) return;
    const st = sync?.getStatus?.() || {};
    const wsState = ws ? ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][ws.readyState] || '?' : 'NONE';
    box.textContent = [
      `WS: ${wsState} · Room: ${roomDisplayName || '-'} · Peers: ${peers.length}`,
      `Sync: mode=${mode} seq=${st.seq || 0} rtt=${st.rttMs ?? '-'}ms offset=${st.offsetMs ?? 0}ms`,
      `Stream: ${lastStreamDiag || (mode.startsWith('stream') ? 'negotiating…' : 'inactive')}`,
      `Voice: ${inVoice ? `active (${voicePCs.size} peers, fx=${$('voiceFx').value})` : 'off'}`,
      `Audio: preset=${$('audioPreset').value} boost=${Math.round(movieGainLevel * 100)}% eq=${$('vocalEq').checked ? 'on' : 'off'}`
    ].join('\n');
  }

  function openInviteModal() {
    const url = roomCode ? `${location.origin}/?room=${encodeURIComponent(roomCode)}` : location.origin;
    const rname = roomSettings.title || roomDisplayName || 'Movie Night';
    $('inviteRoomNameBig').textContent = rname;
    $('inviteUrlInput').value = url;
    $('invitePwdNote').hidden = !roomSettings.hasPassword;
    const msg = encodeURIComponent(`Join my Watch Party "${rname}": ${url}`);
    $('waShareLink').href = `https://wa.me/?text=${msg}`;
    $('tgShareLink').href = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(`Join Watch Party "${rname}"`)}`;
    if (typeof window.renderQrSvg === 'function') {
      const svg = window.renderQrSvg(url, 192);
      $('inviteQrWrap').innerHTML = svg || '';
      $('inviteQrWrap').hidden = !svg;
    } else {
      $('inviteQrWrap').hidden = true;
    }
    $('inviteModal').hidden = false;
  }

  // ---------- WebSocket Connection ----------
  function connect() {
    if (intentionallyLeft) return;
    clearTimeout(reconnectTimer);
    if (ws) { const old = ws; ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch {} }
    setConn('warn', 'Connecting');
    clearTimeout(wakeTimer);
    wakeTimer = setTimeout(() => { if (!ws || ws.readyState !== 1) $('wakeBanner').hidden = false; }, 5000);
    const localWs = new WebSocket(location.origin.replace(/^http/, 'ws'));
    ws = localWs;

    localWs.onopen = () => {
      if (localWs !== ws || intentionallyLeft) return;
      clearTimeout(wakeTimer); $('wakeBanner').hidden = true;
      reconnectAttempts = 0; setConn('ok', 'Connected');
      send({
        t: 'join',
        room: roomCode || '',
        roomName: roomDisplayName || '',
        action: roomCode ? 'auto' : lobbyMode,
        name: myName,
        kind: 'web',
        clientId: CLIENT_ID,
        avatar: myAvatar,
        avatarColor: hashColor(myName),
        password: roomPassword,
        initialPassword: lobbyMode === 'create' ? roomPassword : '',
        isPublic: lobbyMode === 'create' && !roomPassword ? lobbyPublicWanted : undefined
      });
      ensureSync().ping();
    };
    localWs.onmessage = e => {
      if (localWs !== ws || intentionallyLeft) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      switch (m.t) {
        case 'join-error': leaveRoom(); $('lobbyError').hidden = false; $('lobbyError').textContent = m.message || 'Could not join room.'; break;
        case 'kicked': leaveRoom(); $('lobbyError').hidden = false; $('lobbyError').textContent = `Removed from room by ${m.byName || 'host'}.`; break;
        case 'welcome':
          myId = m.id;
          if (m.room) {
            roomCode = m.room;
            safeSet(localStorage, 'wp_last_room', roomCode);
            history.replaceState(null, '', `?room=${encodeURIComponent(roomCode)}`);
            $('extInvite').textContent = `${location.origin}/?room=${encodeURIComponent(roomCode)}`;
          }
          peers = m.peers || []; roomSettings = m.settings || roomSettings;
          if (roomSettings.title) {
            roomDisplayName = roomSettings.title;
            safeSet(localStorage, 'wp_last_room_name', roomDisplayName);
            $('roomTitleText').textContent = roomDisplayName;
          }
          queue = m.queue || []; watchlist = m.watchlist || []; bookmarks = m.bookmarks || []; heatmap = m.heatmap || [];
          ratings = m.ratings || []; diary = m.diary || [];
          if (m.rpsScores) rpsScores = m.rpsScores;
          if (m.triviaScores) triviaScores = m.triviaScores;
          pinnedMsg = m.pinnedMsg || null;
          if (m.stats) roomStats = m.stats;
          if (Array.isArray(m.bingo)) bingoState = m.bingo;
          if (m.bingoPack && BINGO_PACKS[m.bingoPack]) bingoPack = m.bingoPack;
          if (m.nights) $('nightBadge').textContent = `Night #${m.nights}`;
          if (m.intermissionUntil) applyIntermission(m.intermissionUntil);
          if (m.rps) applyRpsState(m.rps, false);
          if (m.trivia) applyTriviaState(m.trivia, m.trivia.status === 'result');
          activeStream = m.stream || null;
          if (m.subtitle?.vtt) { currentSubRawVtt = m.subtitle.vtt; currentSubName = m.subtitle.name || 'Subtitles'; subOffsetSec = 0; }
          renderPeers(); renderQueue(); renderWatchlist(); renderBookmarks(); renderBingo(); renderPinned();
          renderDiary(); renderRatingsBadge(); renderRpsScores(); renderTriviaScores();
          if (Array.isArray(m.chatHistory) && m.chatHistory.length && !$('log').children.length) {
            for (const c of m.chatHistory) addLog(c, true);
          }
          if (Array.isArray(m.polls)) for (const p of m.polls) renderPoll(p);
          if (Array.isArray(m.predictions)) for (const p of m.predictions) renderPrediction(p);
          if (activeStream && activeStream.hostId !== myId) { if (mode !== 'stream-viewer' || !viewerPC) { prepareViewerStage(activeStream); send({ t: 'stream-request' }); } }
          else if (m.video) openSharedUrl(m.video, m.videoMeta);
          else if (pendingDemoAutoStart) { pendingDemoAutoStart = false; startDemoReel(); }
          if (m.state) sync?.receive(m.state);
          break;
        case 'rps': applyRpsState(m.rps, false); break;
        case 'rps-result':
          if (m.rps?.rpsScores) rpsScores = m.rps.rpsScores;
          applyRpsState(m.rps, true);
          renderRpsScores();
          break;
        case 'trivia': applyTriviaState(m.trivia, false); break;
        case 'trivia-result':
          if (m.trivia?.scores) triviaScores = m.trivia.scores;
          applyTriviaState(m.trivia, true);
          renderTriviaScores();
          break;
        case 'wheel-result': if (m.wheel) runWheelSpin(m.wheel); break;
        case 'ratings':
          ratings = m.ratings || ratings;
          diary = m.diary || diary;
          renderDiary(); renderRatingsBadge();
          break;
        case 'chat-error': toast(m.message || 'Please wait before sending another message.'); break;
        case 'msg-edit': {
          const el = msgEls.get(m.id);
          const data = msgDataMap.get(m.id);
          if (data) data.text = m.text;
          if (el) {
            el.classList.add('edited-mark');
            const b = el.querySelector('.msg-body');
            if (b) {
              const chip = b.querySelector('.ts-chip');
              b.replaceChildren();
              if (chip) b.append(chip);
              appendRichText(b, m.text);
            }
          }
          break;
        }
        case 'msg-delete': {
          const el = msgEls.get(m.id);
          if (el) el.remove();
          msgEls.delete(m.id);
          msgDataMap.delete(m.id);
          break;
        }
        case 'peers': peers = m.peers || []; if (m.settings) roomSettings = m.settings; if (m.stream) activeStream = m.stream; renderPeers(); break;
        case 'queue': queue = m.queue || []; renderQueue(); if (activeTab !== 'queue' && queue.length) $('tabQueueBadge').hidden = false; break;
        case 'watchlist': watchlist = m.watchlist || []; renderWatchlist(); break;
        case 'bookmarks': bookmarks = m.bookmarks || []; renderBookmarks(); break;
        case 'stats': if (m.stats) roomStats = m.stats; if (!$('recapModal').hidden) renderRecapCanvas(); break;
        case 'poll': renderPoll(m.poll); break;
        case 'prediction': renderPrediction(m.prediction); break;
        case 'typing':
          if (m.active) typingPeers.set(m.from, m.name || 'Someone'); else typingPeers.delete(m.from);
          renderTyping(); break;
        case 'msg-react': {
          const el = msgEls.get(m.id);
          if (el) renderMsgReactions(el, m.id, m.reactions || {});
          break;
        }
        case 'msg-pin': pinnedMsg = m.pin || null; renderPinned(); break;
        case 'reaction-burst':
          spawnEmoji(m.emoji);
          roomStats.reactionsSent = (roomStats.reactionsSent || 0) + 1;
          if (Number.isFinite(m.time)) { heatmap.push({ t: m.time, e: m.emoji }); if (heatmap.length > 120) heatmap.shift(); renderTimelineDecorations(); }
          break;
        case 'intermission': applyIntermission(m.until, m.byName); break;
        case 'sfx': playSynthSfx(m.name); showHud(`${m.byName}: ${m.name}`); break;
        case 'bingo':
          if (m.bingoPack && BINGO_PACKS[m.bingoPack]) bingoPack = m.bingoPack;
          if (Array.isArray(m.bingo)) {
            const hadLine = hasBingoLine(bingoState);
            bingoState = m.bingo; renderBingo();
            if (!hadLine && hasBingoLine(bingoState)) { spawnConfetti(); playSynthSfx('cheer'); toast('BINGO!!'); }
          }
          break;
        case 'nights': $('nightBadge').textContent = `Night #${m.nights}`; spawnConfetti(); break;
        case 'file-offer':
          $('xferBanner').hidden = false; $('xferBarWrap').hidden = true; $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true; $('xferAcceptBtn').hidden = false;
          $('xferText').textContent = `${m.byName} wants to send "${m.name}" (${((m.size || 0) / (1024 * 1024)).toFixed(0)} MB lossless)`;
          $('xferAcceptBtn').onclick = () => { $('xferAcceptBtn').hidden = true; $('xferText').textContent = 'Connecting P2P transfer…'; send({ t: 'file-accept', to: m.from }); };
          break;
        case 'file-accept': if (m.from) startFileTransferTo(m.from).catch(err => toast(`Transfer failed: ${err.message}`)); break;
        case 'xfer-signal': handleXferSignal(m).catch(err => toast(`Transfer error: ${err.message}`)); break;
        case 'subtitle':
          if (m.vtt && m.from !== myId) { currentSubRawVtt = m.vtt; currentSubName = m.name || 'Subtitles'; subOffsetSec = 0; applyCurrentSubtitles(); toast(`Received subtitles: ${currentSubName}`); }
          break;
        case 'countdown': runCountdown(m.startAt); spawnConfetti(); break;
        case 'chat-clear': $('log').replaceChildren(); pollEls.clear(); predEls.clear(); msgEls.clear(); msgDataMap.clear(); pinnedMsg = null; renderPinned(); $('unreadBadge').hidden = true; addSysLog(`Chat cleared by ${m.byName || 'host'}.`); break;
        case 'chat': addLog(m); break;
        case 'video': activeStream = null; if (m.by && m.from !== myId) addSysLog(`${m.by} loaded a link`); openSharedUrl(m.url, m.meta); break;
        case 'video-clear': sharedUrl = null; break;
        case 'stream-start': activeStream = m.stream; if (activeStream && activeStream.hostId !== myId) { prepareViewerStage(activeStream); send({ t: 'stream-request' }); } break;
        case 'stream-stop': activeStream = null; if (mode === 'stream-viewer') { closeViewerPC(); showEmptyStage(); if (m.reason) toast(m.reason); } break;
        case 'stream-status': if (mode === 'stream-viewer' && activeStream?.hostId === m.hostId) { viewerTelemetry = { playing: !!m.playing, time: m.time || 0, duration: m.duration || viewerTelemetry.duration || 0, rate: m.rate || 1, at: Date.now() }; updateViewerUI(); } break;
        case 'stream-request': if (mode === 'stream-host' && m.from) hostCreateOffer(m.from, !!m.iceRestart); break;
        case 'host-ctl': applyHostCtl(m); break;
        case 'signal': handleSignal(m); break;
        case 'voice-joined': if (inVoice && m.from && m.from !== myId) maybeVoicePC(m.from, myId < m.from); addSysLog(`${m.byName || 'Friend'} joined voice`); break;
        case 'voice-left': if (m.from) closeVoicePeer(m.from); break;
        case 'voice-signal': handleVoiceSignal(m); break;
        case 'peer-status':
          if (m.status === 'ad') {
            if (m.active) { showHud(`${m.byName || 'Friend'} has an ad`); if ($('autoPauseAd')?.checked && player && !player.paused && (mode === 'link' || mode === 'local-sync')) { pausedByAd = true; player.pause?.(); } }
            else { showHud(`${m.byName || 'Friend'} finished the ad`); if (pausedByAd && player?.paused && (mode === 'link' || mode === 'local-sync')) { pausedByAd = false; player.play?.().catch(() => {}); } }
          } else if (m.status === 'buffering') {
            if (m.active) { showHud(`${m.byName || 'Friend'} is buffering…`); if (roomSettings.autoPauseBuffer && player && !player.paused && (mode === 'link' || mode === 'local-sync')) { pausedByBuffer = true; player.pause?.(); } }
            else { showHud(`${m.byName || 'Friend'} caught up`); if (pausedByBuffer && player?.paused && (mode === 'link' || mode === 'local-sync')) { pausedByBuffer = false; player.play?.().catch(() => {}); } }
          }
          break;
        case 'pong': sync?.receive(m); break;
        case 'state':
          if (m.by && m.by !== myId && m.byName) {
            const jumped = lastShownState && Math.abs((m.time || 0) - (lastShownState.time || 0)) > 2.2;
            showHud(!m.playing ? `⏸ ${m.byName} paused at ${fmtTime(m.time)}` : jumped ? `⏩ ${m.byName} skipped to ${fmtTime(m.time)}` : `▶ ${m.byName} played`);
          }
          lastShownState = m; sync?.receive(m); break;
      }
    };
    localWs.onclose = () => {
      if (localWs !== ws || intentionallyLeft) return;
      ws = null; setConn('bad', 'Reconnecting');
      reconnectTimer = setTimeout(connect, Math.min(8000, 1500 * Math.pow(1.5, reconnectAttempts++)));
    };
  }

  function enterRoom(opts = {}) {
    const forcedId = typeof opts === 'string' ? opts : (opts.roomId || '');
    const forcedName = typeof opts === 'string' ? '' : (opts.roomName || '');
    const autoDemo = typeof opts === 'object' ? !!opts.autoDemo : false;
    const reqMode = typeof opts === 'object' && opts.mode ? opts.mode : lobbyMode;

    $('lobbyError').hidden = true;
    myName = $('name').value.trim() || 'Guest';
    safeSet(localStorage, 'wp_name', myName);
    safeSet(localStorage, 'wp_avatar', myAvatar);

    const typedName = $('roomName')?.value.trim() || '';
    roomPassword = $('roomPwd')?.value || '';
    lobbyPublicWanted = !!$('lobbyPublicCheck')?.checked;
    lobbyMode = reqMode;

    if (forcedId) {
      roomCode = forcedId;
      roomDisplayName = forcedName || typedName || 'Movie Night';
    } else if (reqMode === 'join') {
      if (invitedRoomId) {
        roomCode = invitedRoomId;
        roomDisplayName = typedName || $('previewTitle')?.textContent || 'Movie Night';
      } else {
        if (!typedName) {
          $('lobbyError').hidden = false;
          $('lobbyError').textContent = 'Enter the room name (or open an invite link from your friend).';
          $('roomName')?.focus();
          return;
        }
        roomCode = '';
        roomDisplayName = typedName;
      }
    } else {
      roomCode = '';
      roomDisplayName = forcedName || typedName || 'Movie Night';
    }

    if (roomCode) safeSet(localStorage, 'wp_last_room', roomCode);
    safeSet(localStorage, 'wp_last_room_name', roomDisplayName);
    pendingDemoAutoStart = !!autoDemo;
    if (roomCode) history.replaceState(null, '', `?room=${encodeURIComponent(roomCode)}`);
    else history.replaceState(null, '', location.pathname);

    intentionallyLeft = false; reconnectAttempts = 0; myReady = false;
    $('readyBtn').classList.remove('active'); $('readyBtn').setAttribute('aria-pressed', 'false'); $('readyBtn').textContent = 'Ready';
    $('roomTitleText').textContent = roomDisplayName;
    $('extInvite').textContent = roomCode ? `${location.origin}/?room=${encodeURIComponent(roomCode)}` : location.origin;
    $('lobby').hidden = true; $('room').hidden = false;
    $('log').replaceChildren(); $('unreadBadge').hidden = true; $('matchBanner').hidden = true;
    lastSysText = ''; lastShownState = null; pendingReply = null; $('replyBar').hidden = true;
    msgEls.clear(); msgDataMap.clear(); pollEls.clear(); predEls.clear(); typingPeers.clear(); renderTyping();
    resetRpsUi();
    renderPeers(); renderQueue(); renderWatchlist(); renderBookmarks(); renderBingo(); switchTab('chat'); showEmptyStage();

    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) {
      $('shareScreen').disabled = true; $('screenWarn').hidden = false;
      $('screenWarn').textContent = IS_MOBILE ? 'Tab sharing is desktop-only. On mobile, use the Watch Party APK.' : 'Tab sharing requires HTTPS (or localhost).';
    }
    awake(); refreshIce(); ensureSync(); connect();
    if (autoDemo) {
      // Launch immediately so even offline/sandbox users experience Demo Reel instantly.
      pendingDemoAutoStart = false;
      startDemoReel();
    }
    clearInterval(pingTimer); let tick = 0;
    pingTimer = setInterval(() => { if (++tick % 10 === 0) sync?.ping(); if (mode === 'stream-viewer') updateViewerUI(); if (!$('mixerModal').hidden) updateDiagBox(); }, 1000);
  }

  function leaveRoom() {
    intentionallyLeft = true;
    clearTimeout(reconnectTimer); clearInterval(pingTimer); clearInterval(countdownTimer);
    clearInterval(intermissionTimer); clearInterval(ambilightTimer); ambilightTimer = null;
    clearInterval(diagTimer); diagTimer = null; lastStreamDiag = '';
    clearTimeout(skipTimerLeft); clearTimeout(skipTimerRight); clearTimeout(controlsIdleTimer);
    resetRpsUi();
    clearInterval(triviaTickTimer); triviaTickTimer = null;
    clearTimeout(localTriviaTimer); localTriviaTimer = null;
    clearInterval(sleepInterval); sleepInterval = null; sleepEndsAt = 0;
    clearInterval(upNextTimer); upNextTimer = null; upNextEndsAt = 0;
    if ($('upNextOverlay')) $('upNextOverlay').hidden = true;
    if ($('sleepBadge')) $('sleepBadge').textContent = 'Off';
    stopAmbient();
    $('ambilightGlow').classList.remove('active'); $('ambilightGlow').style.background = '';
    $('room').classList.remove('lights-off', 'theater');
    $('intermissionOverlay').hidden = true;
    closeAllPopovers(); closeAllModals();
    stopStreaming(true); leaveVoice(); closeViewerPC(); closeXfer(true); clearStage(); revokeSubUrl();
    if (xferResultBlobUrl) { URL.revokeObjectURL(xferResultBlobUrl); xferResultBlobUrl = null; }
    clearTimeout(wakeTimer); $('wakeBanner').hidden = true;
    sync?.stop(); sync = null;
    if (ws) { const old = ws; ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch {} }
    sharedUrl = null; activeStream = null; peers = []; queue = []; watchlist = []; bookmarks = []; heatmap = []; pinnedMsg = null;
    myId = null; isHost = false; currentSubRawVtt = ''; currentSubName = ''; subOffsetSec = 0;
    currentLocalFile = null; offeredFile = null; currentMediaKey = '';
    bingoState = Array(9).fill(false); bingoPack = 'action'; myHeadphones = false; voiceMuted = false; voiceDeafened = false;
    rpsScores = {}; triviaScores = {}; activeTrivia = null; ratings = []; diary = []; myVibe = 'none';
    roomSettings = { hostId: null, title: '', theme: 'obsidian', lockControls: false, autoPauseBuffer: false, hasPassword: false, slowModeSec: 0, coHosts: [] };
    locallyMutedPeers.clear(); peerVolumes.clear(); typingPeers.clear(); mutedChatPeers.clear();
    $('room').hidden = true; $('lobby').hidden = false;
    invitedRoomId = '';
    history.replaceState(null, '', location.pathname);
    refreshRejoinChip();
  }

  // ---------- Lobby Mode Switcher (Create vs Join — Zero Room Codes!) ----------
  function setLobbyMode(next) {
    lobbyMode = next === 'join' ? 'join' : 'create';
    const isCreate = lobbyMode === 'create';
    $('lobbyTabCreate').classList.toggle('active', isCreate);
    $('lobbyTabCreate').setAttribute('aria-selected', String(isCreate));
    $('lobbyTabJoin').classList.toggle('active', !isCreate);
    $('lobbyTabJoin').setAttribute('aria-selected', String(!isCreate));
    $('lobbyCardTitle').textContent = isCreate ? 'Start a screening room' : (invitedRoomId ? 'Join invited room' : 'Join a friend’s room');
    $('lobbyCardSub').textContent = isCreate
      ? 'Name your room and set a password to keep it private.'
      : (invitedRoomId ? 'Enter your name and the password (if set) to hop right in.' : 'Enter the exact room name & password your friend shared.');
    $('roomNameLabel').textContent = isCreate ? 'Room name' : 'Room name';
    $('roomName').placeholder = isCreate ? 'e.g. Friday Movie Night' : 'Same name your friend created';
    $('roomPwdLabel').textContent = isCreate ? 'Password (optional)' : 'Room password (if locked)';
    $('roomPwd').placeholder = isCreate ? 'Keep it private' : 'Leave blank if unlocked';
    $('lobbyPublicRow').hidden = !isCreate;
    $('lobbySubmitBtn').textContent = isCreate ? 'Create Room' : 'Join Room';
    $('lobbyHintLine').textContent = isCreate
      ? 'Friends join with the same room name & password — or one invite link.'
      : 'Tip: You can also tap a live room under Happening Now.';
    $('lobbyError').hidden = true;
  }

  function refreshRejoinChip() {
    const lastId = safeGet(localStorage, 'wp_last_room');
    const lastName = safeGet(localStorage, 'wp_last_room_name');
    if (lastId && !invitedRoomId) {
      $('rejoinBtn').hidden = false;
      $('rejoinLabel').textContent = `Rejoin: ${lastName || 'Last room'}`;
      $('rejoinBtn').onclick = () => enterRoom({ roomId: lastId, roomName: lastName || 'Movie Night', mode: 'join' });
    } else {
      $('rejoinBtn').hidden = true;
    }
  }

  // ---------- UI Wiring ----------
  $('name').value = safeGet(localStorage, 'wp_name');
  myAvatar = safeGet(localStorage, 'wp_avatar') || '🍿';
  $('avatarPickBtn').textContent = myAvatar;
  const renderAvatarGrid = () => {
    const grid = $('avatarGrid'); if (!grid) return;
    grid.replaceChildren();
    for (const em of AVATARS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = em === myAvatar ? 'avatar-opt active' : 'avatar-opt';
      b.textContent = em;
      b.onclick = () => {
        myAvatar = em;
        $('avatarPickBtn').textContent = em;
        safeSet(localStorage, 'wp_avatar', em);
        $('avatarPopover').hidden = true;
        $('avatarPickBtn').setAttribute('aria-expanded', 'false');
        renderAvatarGrid();
      };
      grid.append(b);
    }
  };
  renderAvatarGrid();
  $('avatarPickBtn').onclick = e => {
    e.stopPropagation();
    const open = $('avatarPopover').hidden;
    closeAllPopovers();
    $('avatarPopover').hidden = !open;
    $('avatarPickBtn').setAttribute('aria-expanded', String(open));
  };
  if (IS_MOBILE && $('streamQuality')) $('streamQuality').value = 'smooth';

  invitedRoomId = new URLSearchParams(location.search).get('room') || '';
  if (invitedRoomId) {
    setLobbyMode('join');
    fetchRoomPreview(invitedRoomId);
  } else {
    setLobbyMode('create');
  }
  refreshRejoinChip();

  $('lobbyTabCreate').onclick = () => { invitedRoomId = ''; $('lobbyPreview').hidden = true; setLobbyMode('create'); };
  $('lobbyTabJoin').onclick = () => setLobbyMode('join');
  $('lobbySubmitBtn').onclick = () => enterRoom({ mode: lobbyMode });
  $('lobbyDemoBtn').onclick = () => enterRoom({ roomName: 'Demo Theater', autoDemo: true, mode: 'create' });
  $('quickDemoJoinBtn').onclick = () => enterRoom({ roomName: 'Demo Theater', autoDemo: true, mode: 'create' });
  $('playDemoBtn').onclick = startDemoReel;
  $('roomName').onkeydown = e => { if (e.key === 'Enter') $('roomPwd').focus(); };
  $('roomPwd').onkeydown = e => { if (e.key === 'Enter') enterRoom({ mode: lobbyMode }); };
  $('name').onkeydown = e => { if (e.key === 'Enter') $('roomName').focus(); };
  $('brandHomeBtn').onclick = leaveRoom;
  $('leave').onclick = leaveRoom;

  const wirePwdToggle = (btnId, inputId) => {
    const btn = $(btnId), inp = $(inputId); if (!btn || !inp) return;
    btn.onclick = () => {
      const show = inp.type === 'password'; inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show'; btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    };
  };
  wirePwdToggle('togglePwdBtn', 'roomPwd');
  wirePwdToggle('toggleHostPwdBtn', 'setRoomPwd');

  // Popovers & Menus
  $('connPill').onclick = e => { e.stopPropagation(); const open = $('syncPopover').hidden; closeAllPopovers(); $('syncPopover').hidden = !open; $('connPill').setAttribute('aria-expanded', String(open)); };
  $('popResyncBtn').onclick = () => { sync?.resync(); closeAllPopovers(); toast('Re-synced playback!'); };
  $('moreMenuBtn').onclick = e => { e.stopPropagation(); const open = $('moreMenu').hidden; closeAllPopovers(); $('moreMenu').hidden = !open; $('moreMenuBtn').setAttribute('aria-expanded', String(open)); };
  $('ccTuneBtn').onclick = e => { e.stopPropagation(); const open = $('tunePopover').hidden; closeAllPopovers(); $('tunePopover').hidden = !open; $('ccTuneBtn').setAttribute('aria-expanded', String(open)); };
  document.addEventListener('click', e => { if (!e.target.closest('.popover-anchor')) closeAllPopovers(); });

  // Topbar actions
  $('readyBtn').onclick = () => { myReady = !myReady; $('readyBtn').classList.toggle('active', myReady); $('readyBtn').setAttribute('aria-pressed', String(myReady)); $('readyBtn').textContent = myReady ? 'Ready ✓' : 'Ready'; send({ t: 'ready', ready: myReady }); };
  $('lightsBtn').onclick = () => { const on = $('room').classList.toggle('lights-off'); $('lightsBtn').classList.toggle('active', on); $('lightsBtn').setAttribute('aria-pressed', String(on)); };
  $('theaterBtn').onclick = () => { const on = $('room').classList.toggle('theater'); $('theaterBtn').classList.toggle('active', on); $('theaterBtn').setAttribute('aria-pressed', String(on)); $('theaterBtn').textContent = on ? 'Exit Theater' : 'Theater'; };
  $('invite').onclick = openInviteModal;
  $('roomBadge').onclick = openInviteModal;

  // Modals
  $('closeInviteBtn').onclick = () => { $('inviteModal').hidden = true; };
  $('copyRoomNameBtn').onclick = () => navigator.clipboard?.writeText(roomSettings.title || roomDisplayName || 'Movie Night').then(() => toast('Room name copied!'));
  $('copyInviteBtn').onclick = () => navigator.clipboard?.writeText($('inviteUrlInput').value).then(() => toast('Invite link copied!'));
  $('nativeShareBtn').onclick = () => {
    const url = roomCode ? `${location.origin}/?room=${encodeURIComponent(roomCode)}` : location.origin;
    const rname = roomSettings.title || roomDisplayName || 'Movie Night';
    if (navigator.share) navigator.share({ title: `Watch Party — ${rname}`, text: 'Join my screening room!', url }).catch(() => {});
    else navigator.clipboard?.writeText(url).then(() => toast('Invite link copied!'));
  };
  $('copyInviteExt').onclick = () => navigator.clipboard?.writeText(roomCode ? `${location.origin}/?room=${encodeURIComponent(roomCode)}` : location.origin).then(() => toast('Invite link copied!'));
  if ($('bufRetryBtn')) {
    $('bufRetryBtn').onclick = () => {
      if ($('streamBufferingOverlay')) $('streamBufferingOverlay').hidden = true;
      if (activeStream) { setSyncPill('Reconnecting…', 'warn', true); send({ t: 'stream-request', iceRestart: true }); }
    };
  }

  const openMixer = () => { closeAllPopovers(); $('mixerModal').hidden = false; $('mixerToggleBtn').setAttribute('aria-expanded', 'true'); populateOutputDevices(); renderPerPeerVols(); updateDiagBox(); };
  $('mixerToggleBtn').onclick = openMixer;
  $('menuAudioBtn').onclick = openMixer;
  $('closeMixerBtn').onclick = () => { $('mixerModal').hidden = true; $('mixerToggleBtn').setAttribute('aria-expanded', 'false'); };
  $('copyDiagBtn').onclick = () => { updateDiagBox(); navigator.clipboard?.writeText($('diagBox').textContent).then(() => toast('Diagnostics copied!')); };

  const openRecap = () => { closeAllPopovers(); send({ t: 'stats-get' }); renderRecapCanvas(); $('recapModal').hidden = false; };
  $('openRecapBtn').onclick = openRecap;
  $('menuRecapBtn').onclick = openRecap;
  $('refreshRecapBtn').onclick = () => { send({ t: 'stats-get' }); renderRecapCanvas(); };
  $('closeRecapBtn').onclick = () => { $('recapModal').hidden = true; };
  $('downloadRecapBtn').onclick = () => { const a = document.createElement('a'); a.download = `watchparty-recap-${roomCode}.png`; a.href = $('recapCanvas').toDataURL('image/png'); a.click(); toast('Recap card saved!'); };

  $('menuShortcutsBtn').onclick = () => { closeAllPopovers(); $('shortcutsModal').hidden = false; };
  $('closeShortcutsBtn').onclick = () => { $('shortcutsModal').hidden = true; };

  const openFeedback = () => { closeAllPopovers(); $('feedbackModal').hidden = false; };
  $('lobbyFeedbackBtn').onclick = openFeedback;
  $('menuFeedbackBtn').onclick = openFeedback;
  $('closeFeedbackBtn').onclick = () => { $('feedbackModal').hidden = true; };
  document.querySelectorAll('#fbStars button').forEach(btn => {
    btn.onclick = () => {
      fbRating = Number(btn.dataset.star) || 5;
      document.querySelectorAll('#fbStars button').forEach(b => b.classList.toggle('lit', Number(b.dataset.star) <= fbRating));
    };
  });
  $('fbSubmitBtn').onclick = async () => {
    const message = $('fbMessage').value.trim();
    const category = $('fbCategory').value;
    try {
      const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating: fbRating, category, message, room: roomCode, name: myName || $('name').value.trim() }) });
      if (r.ok) { $('fbMessage').value = ''; $('feedbackModal').hidden = true; toast('Thank you for your feedback!'); }
      else toast('Could not submit feedback.');
    } catch { toast('Network error submitting feedback.'); }
  };

  document.querySelectorAll('.modal-backdrop').forEach(bd => {
    bd.addEventListener('click', e => { if (e.target === bd) closeAllModals(); });
  });

  // Rail Tabs
  document.querySelectorAll('.rail-tab').forEach(btn => { btn.onclick = () => switchTab(btn.dataset.tab); });

  // Custom Cinema Controls
  $('ccPlayBtn').onclick = () => { if (!player) return; player.paused ? player.play?.().catch(() => {}) : player.pause?.(); wakeControls(); };
  $('ccBackBtn').onclick = () => { if (player) player.currentTime = Math.max(0, (player.currentTime || 0) - 10); flashSkip('left'); };
  $('ccFwdBtn').onclick = () => { if (player) player.currentTime = Math.min(currentVideoDuration() || Infinity, (player.currentTime || 0) + 10); flashSkip('right'); };
  $('ccSeek').oninput = () => { isCustomSeeking = true; $('ccTime').textContent = `${fmtTime(Number($('ccSeek').value))} / ${fmtTime(currentVideoDuration())}`; };
  $('ccSeek').onchange = () => { isCustomSeeking = false; if (player) player.currentTime = Number($('ccSeek').value); };
  $('ccSeekWrap').addEventListener('mousemove', e => {
    const dur = currentVideoDuration(); if (!dur) return;
    const rect = $('ccSeekWrap').getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const tip = $('ccHoverTime'); tip.hidden = false; tip.style.left = `${pct * 100}%`; tip.textContent = fmtTime(pct * dur);
  });
  $('ccSeekWrap').addEventListener('mouseleave', () => { $('ccHoverTime').hidden = true; });
  $('ccMuteBtn').onclick = () => { if (!player) return; player.muted = !player.muted; updateCinemaControlsUI(); };
  $('ccVol').oninput = () => { if (!player) return; player.volume = Number($('ccVol').value); if (player.volume > 0 && player.muted) player.muted = false; updateCinemaControlsUI(); };
  $('ccRate').onchange = () => { if (player) player.playbackRate = Number($('ccRate').value); };
  $('ccBmBtn').onclick = () => {
    if (!player && mode !== 'stream-viewer') return toast('Start watching something first.');
    const t = Math.floor(currentVideoTime());
    const note = `Scene at ${fmtTime(t)}`;
    if (ws && ws.readyState === 1) send({ t: 'bookmark-add', time: t, note, emoji: '🔖' });
    else { bookmarks.push({ id: `local_${Date.now()}`, time: t, note, emoji: '🔖', by: myName || 'You' }); renderBookmarks(); }
    toast(`Bookmarked ${fmtTime(t)}!`);
  };
  $('ccSnapBtn').onclick = takeSnapshot;
  $('ccAmbiBtn').onclick = toggleAmbilight;
  $('ccPipBtn').onclick = togglePiP;
  $('ccFullBtn').onclick = () => { const el = $('screenWrap'); if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.() || player?.webkitEnterFullscreen?.(); };
  $('screenWrap').addEventListener('mousemove', wakeControls);

  // Picture tuning controls
  ['picBright', 'picContrast', 'picSat', 'picWarm'].forEach(id => { $(id).oninput = applyPictureFilters; });
  $('picFit').onchange = applyPictureFilters;
  $('picResetBtn').onclick = () => { $('picBright').value = '1'; $('picContrast').value = '1'; $('picSat').value = '1'; $('picWarm').value = '0'; $('picFit').value = 'contain'; applyPictureFilters(); };

  // Chooser + sheets
  $('btnLinkMode').onclick = () => showView('link');
  $('btnSiteMode').onclick = () => showView('site');
  $('closeLinkDrawer').onclick = () => showView('empty');
  $('closeSiteDrawer').onclick = () => showView('empty');
  $('changeVideoBtn').onclick = () => showEmptyStage();
  $('catchupBtn').onclick = () => { sync?.resync(); $('catchupBtn').hidden = true; toast('Caught up with room!'); };
  $('resumeDismissBtn').onclick = () => { $('resumeBanner').hidden = true; };

  $('fileLocal').onchange = e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    if (sharedUrl) send({ t: 'video-clear' }); sharedUrl = null;
    playDirectOrHls(null, false, v => { const d = Number.isFinite(v.duration) ? v.duration : 0; send({ t: 'file-info', duration: d }); send({ t: 'chat', text: `loaded local copy: ${f.name} (${fmtTime(d)})` }); }, true, f, f.name);
  };
  $('fileStream').onchange = e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) startLocalFileStream(f).catch(() => {}); };
  $('stopStreamFile').onclick = () => stopStreaming(true);
  $('shareScreen').onclick = startScreenShare;
  $('stopStreamScreen').onclick = () => stopStreaming(true);
  $('streamQuality').onchange = () => { for (const e of hostPCs.values()) applyVideoQuality(e.pc); toast(`Quality: ${getPreset().label}`); };

  // Links & Queue with oEmbed auto-metadata
  const loadLink = async () => {
    const w = $('linkWarn'); w.hidden = true;
    const url = $('url').value.trim();
    if (!/^https?:\/\//i.test(url)) { w.hidden = false; w.textContent = 'Enter a valid http:// or https:// link.'; return; }
    if (!extractYouTubeId(url) && !/\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url)) { w.hidden = false; w.textContent = 'That looks like a webpage. For streaming sites use "Streaming Sites".'; }
    const meta = await fetchOembed(url);
    send({ t: 'video', url, meta: meta || undefined });
    showView('empty');
  };
  $('load').onclick = loadLink;
  $('url').onkeydown = e => { if (e.key === 'Enter') loadLink(); };

  const addToQueue = async inputId => {
    const url = $(inputId).value.trim();
    if (!/^https?:\/\//i.test(url)) return toast('Paste a valid video link first.');
    $(inputId).value = '';
    const meta = await fetchOembed(url);
    const title = meta?.title || (extractYouTubeId(url) ? `YouTube (${extractYouTubeId(url)})` : url.split('/').pop()?.slice(0, 48) || url);
    send({ t: 'queue-add', url, title, thumb: meta?.thumb || '', author: meta?.author || '' });
    toast(`Queued: ${title}`);
  };
  $('queueAddBtn').onclick = () => addToQueue('url');
  $('qQuickAddBtn').onclick = () => addToQueue('qUrlInput');
  $('qUrlInput').onkeydown = e => { if (e.key === 'Enter') addToQueue('qUrlInput'); };
  $('queueNextBtn').onclick = () => send({ t: 'queue-next' });
  $('queueClearBtn').onclick = () => send({ t: 'queue-clear' });

  // Moments / Bookmarks
  $('bmAddBtn').onclick = () => {
    const t = currentVideoTime();
    const note = $('bmNoteInput').value.trim() || `Moment at ${fmtTime(t)}`;
    if (ws && ws.readyState === 1) send({ t: 'bookmark-add', time: t, note, emoji: '🔖' });
    else { bookmarks.push({ id: `local_${Date.now()}`, time: Math.round(t), note, emoji: '🔖', by: myName || 'You' }); renderBookmarks(); }
    $('bmNoteInput').value = '';
    toast(`Saved moment at ${fmtTime(t)}`);
  };
  $('bmNoteInput').onkeydown = e => { if (e.key === 'Enter') $('bmAddBtn').click(); };

  // Watchlist
  $('wlAddBtn').onclick = async () => {
    const raw = $('wlTitle').value.trim(); if (!raw) return;
    const isUrl = /^https?:\/\//i.test(raw);
    let title = raw, thumb = '';
    if (isUrl) { const meta = await fetchOembed(raw); title = meta?.title || raw.split('/').pop() || raw; thumb = meta?.thumb || ''; }
    send({ t: 'watchlist-add', title, url: isUrl ? raw : '', thumb });
    $('wlTitle').value = '';
  };

  // Subtitles & P2P transfer
  $('subStyleBtn').onclick = () => { $('subStyleBar').hidden = !$('subStyleBar').hidden; };
  ['subSize', 'subColor', 'subBg'].forEach(id => { $(id).onchange = applySubtitleStyle; });
  applySubtitleStyle();
  $('subFile').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try {
      const raw = await f.text();
      currentSubRawVtt = /\.srt$/i.test(f.name) ? srtToVtt(raw) : raw; currentSubName = f.name; subOffsetSec = 0;
      applyCurrentSubtitles(); if (currentSubRawVtt.length < 210000) send({ t: 'subtitle-share', name: f.name, vtt: currentSubRawVtt });
      toast(`Subtitles shared: ${f.name}`);
    } catch { toast('Could not read subtitle file.'); }
  };
  $('subMinus').onclick = () => { subOffsetSec = +(subOffsetSec - 0.5).toFixed(1); applyCurrentSubtitles(); toast(`Subtitles: ${subOffsetSec >= 0 ? '+' : ''}${subOffsetSec}s`); };
  $('subPlus').onclick = () => { subOffsetSec = +(subOffsetSec + 0.5).toFixed(1); applyCurrentSubtitles(); toast(`Subtitles: ${subOffsetSec >= 0 ? '+' : ''}${subOffsetSec}s`); };
  $('sendCopyBtn').onclick = () => {
    if (!currentLocalFile) return toast('Pick a local movie first.');
    offeredFile = currentLocalFile;
    if (offeredFile.size > 800 * 1024 * 1024) toast('Warning: large file (>800 MB) — may fill mobile RAM.');
    send({ t: 'file-offer', name: offeredFile.name, size: offeredFile.size, mime: offeredFile.type || 'video/mp4' });
    toast('Offered lossless copy to room!');
  };
  $('xferCancelBtn').onclick = () => { closeXfer(false); $('xferText').textContent = 'Transfer cancelled.'; $('xferCancelBtn').hidden = true; };
  $('pipBtn').onclick = togglePiP;
  $('rPip').onclick = togglePiP;

  // Play tab
  $('nightBumpBtn').onclick = () => {
    if (ws && ws.readyState === 1) send({ t: 'night-bump' });
    else { roomStats.nights = (roomStats.nights || 1) + 1; $('nightBadge').textContent = `Night #${roomStats.nights}`; spawnConfetti(); }
  };
  document.querySelectorAll('[data-break]').forEach(b => {
    b.onclick = () => {
      const m = Number(b.dataset.break);
      if (ws && ws.readyState === 1) send({ t: 'intermission', minutes: m });
      else applyIntermission(Date.now() + m * 60000, myName || 'You');
    };
  });
  $('endBreakBtn').onclick = () => { if (ws && ws.readyState === 1) send({ t: 'intermission', minutes: 0 }); else applyIntermission(0); };
  $('intermissionResumeBtn').onclick = () => { if (ws && ws.readyState === 1) send({ t: 'intermission', minutes: 0 }); else applyIntermission(0); };
  document.querySelectorAll('[data-sfx]').forEach(b => {
    b.onclick = () => {
      if (ws && ws.readyState === 1) send({ t: 'sfx', name: b.dataset.sfx });
      else { playSynthSfx(b.dataset.sfx); showHud(`SFX: ${b.dataset.sfx}`); }
    };
  });
  $('predSendBtn').onclick = () => { const t = $('predInput').value.trim(); if (!t) return; send({ t: 'prediction', text: t }); $('predInput').value = ''; switchTab('chat'); };
  $('bingoPackSel').onchange = () => {
    if (ws && ws.readyState === 1) send({ t: 'bingo-pack', pack: $('bingoPackSel').value });
    else { bingoPack = $('bingoPackSel').value; bingoState = Array(9).fill(false); renderBingo(); }
  };
  $('bingoResetBtn').onclick = () => {
    if (ws && ws.readyState === 1) send({ t: 'bingo-reset' });
    else { bingoState = Array(9).fill(false); renderBingo(); }
  };

  // People & Host Settings
  document.querySelectorAll('#myStatusChips .chip-btn').forEach(btn => {
    btn.onclick = () => {
      myStatus = btn.dataset.status || 'none';
      document.querySelectorAll('#myStatusChips .chip-btn').forEach(b => b.classList.toggle('active', b === btn));
      send({ t: 'profile', status: myStatus });
    };
  });
  document.querySelectorAll('#themePicker .theme-swatch').forEach(btn => {
    btn.onclick = () => {
      const th = btn.dataset.theme; applyTheme(th); send({ t: 'room-meta', theme: th });
    };
  });
  $('saveHostSettings').onclick = () => {
    send({ t: 'room-settings', title: $('setRoomTitle').value.trim(), lockControls: $('lockControls').checked, autoPauseBuffer: $('autoPauseBuffer').checked, password: $('setRoomPwd').value });
    toast('Room settings saved!');
  };
  $('startCountdownBtn').onclick = () => send({ t: 'countdown' });
  $('clearChatBtn').onclick = () => send({ t: 'chat-clear' });
  $('unpinBtn').onclick = () => send({ t: 'msg-pin', id: '' });

  // Voice & Audio Studio
  $('voiceJoinBtn').onclick = toggleVoice;
  $('voiceMuteBtn').onclick = () => { voiceMuted = !voiceMuted; applyMicEnabled(); send({ t: 'voice-state', inVoice: true, muted: voiceMuted, headphones: myHeadphones }); };
  $('voiceDeafenBtn').onclick = () => { voiceDeafened = !voiceDeafened; applyMicEnabled(); for (const id of voicePCs.keys()) applyVoiceOutputGain(id); toast(voiceDeafened ? 'Deafened' : 'Audio restored'); };
  $('hpBtn').onclick = () => { myHeadphones = !myHeadphones; $('hpBtn').classList.toggle('active', myHeadphones); send({ t: 'voice-state', inVoice, muted: voiceMuted, headphones: myHeadphones }); };
  $('voiceFx').onchange = () => { applyVoiceFx($('voiceFx').value); toast(`Voice FX: ${$('voiceFx').selectedOptions[0].textContent}`); };
  $('vocalEq').onchange = () => { if (player instanceof HTMLVideoElement) applyMovieBoost(player); updateEffectiveGain(); };
  $('micTestBtn').onclick = () => {
    if (!inVoice) return toast('Join Voice first to test your mic & FX.');
    if (micTestActive) return stopMicTest();
    const ctx = ensureAudioCtx(); if (!ctx || !micGainNode) return;
    try { micTestGain = ctx.createGain(); micTestGain.gain.value = 0.85; micGainNode.connect(micTestGain); micTestGain.connect(ctx.destination); micTestActive = true; $('micTestBtn').textContent = 'Stop Mic Test'; $('micTestBtn').classList.add('active'); toast('Headphones recommended!'); } catch {}
  };
  $('pttMode').onchange = () => { $('pttBtn').hidden = !$('pttMode').checked || !inVoice; pttActive = false; applyMicEnabled(); };
  const setPtt = on => { pttActive = on; $('pttBtn').classList.toggle('ptt-holding', on); applyMicEnabled(); };
  $('pttBtn').addEventListener('pointerdown', () => setPtt(true));
  $('pttBtn').addEventListener('pointerup', () => setPtt(false));
  $('pttBtn').addEventListener('pointerleave', () => setPtt(false));
  $('movieBoost').oninput = e => { movieGainLevel = Number(e.target.value) || 1; $('movieBoostVal').textContent = `${Math.round(movieGainLevel * 100)}%`; if (player instanceof HTMLVideoElement) applyMovieBoost(player); };
  $('audioPreset').onchange = () => { if (player instanceof HTMLVideoElement) applyMovieBoost(player); updateEffectiveGain(); toast(`Audio: ${$('audioPreset').selectedOptions[0].textContent}`); };
  $('duckLevel').oninput = () => { duckRatio = Number($('duckLevel').value); $('duckLevelVal').textContent = `${Math.round(duckRatio * 100)}%`; updateEffectiveGain(); };
  $('duckMode').onchange = updateEffectiveGain;
  $('voiceVol').oninput = () => { voiceMasterGain = Number($('voiceVol').value); $('voiceVolVal').textContent = `${Math.round(voiceMasterGain * 100)}%`; for (const id of voicePCs.keys()) applyVoiceOutputGain(id); };
  $('micGain').oninput = () => { myMicGainVal = Number($('micGain').value); $('micGainVal').textContent = `${Math.round(myMicGainVal * 100)}%`; applyMicEnabled(); };
  $('micGate').oninput = () => { myMicGateVal = Number($('micGate').value); $('micGateVal').textContent = String(myMicGateVal); $('micGateMark').style.left = `${Math.min(100, (myMicGateVal / 40) * 100)}%`; };
  $('outDevice').onchange = () => {
    const id = $('outDevice').value;
    if (player instanceof HTMLVideoElement && typeof player.setSinkId === 'function') player.setSinkId(id).catch(() => {});
    for (const e of voicePCs.values()) if (e.audioEl?.setSinkId) e.audioEl.setSinkId(id).catch(() => {});
    toast('Audio output switched');
  };

  // Remote Viewer Controls
  $('tapBtn').onclick = () => { $('tapOverlay').hidden = true; if (mode === 'stream-viewer' && viewerVideoEl) viewerVideoEl.play().catch(() => { $('tapOverlay').hidden = false; }); else if (player) player.play?.().then(() => sync?.resync()).catch(() => { $('tapOverlay').hidden = false; }); };
  $('rToggle').onclick = () => send({ t: 'host-ctl', action: 'toggle' });
  $('rBack').onclick = () => send({ t: 'host-ctl', action: 'seekBy', value: -10 });
  $('rFwd').onclick = () => send({ t: 'host-ctl', action: 'seekBy', value: 10 });
  $('rRate').onchange = () => send({ t: 'host-ctl', action: 'rate', value: Number($('rRate').value) });
  $('remoteSeek').oninput = () => { isSeekingSlider = true; };
  $('remoteSeek').onchange = () => { isSeekingSlider = false; send({ t: 'host-ctl', action: 'seek', value: Number($('remoteSeek').value) }); };
  $('rMute').onclick = () => { if (!viewerVideoEl) return; viewerVideoEl.muted = !viewerVideoEl.muted; $('rMute').textContent = viewerVideoEl.muted ? 'Unmute' : 'Mute'; };
  $('rVol').oninput = () => { if (!viewerVideoEl) return; viewerVideoEl.volume = Number($('rVol').value); if (viewerVideoEl.volume > 0 && viewerVideoEl.muted) { viewerVideoEl.muted = false; $('rMute').textContent = 'Mute'; } };
  $('rFull').onclick = () => { const el = $('screenWrap'); if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.() || viewerVideoEl?.webkitEnterFullscreen?.(); };
  $('rReconnect').onclick = () => { if (activeStream) { setSyncPill('Reconnecting…', 'warn', true); send({ t: 'stream-request', iceRestart: true }); } };

  // Polls
  $('pollOpenBtn').onclick = () => { $('pollCreator').hidden = !$('pollCreator').hidden; };
  $('pollCancelBtn').onclick = () => { $('pollCreator').hidden = true; };
  $('pollSendBtn').onclick = () => {
    const question = $('pollQ').value.trim();
    const options = $('pollOpts').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!question || options.length < 2) return toast('Enter a question and at least 2 options separated by commas.');
    send({ t: 'poll-create', question, options });
    $('pollQ').value = ''; $('pollOpts').value = ''; $('pollCreator').hidden = true;
  };

  // Chat input, replies, typing, reactions
  $('dropTsBtn').onclick = () => { tagCurrentTimestamp = !tagCurrentTimestamp; $('dropTsBtn').classList.toggle('active', tagCurrentTimestamp); $('dropTsBtn').setAttribute('aria-pressed', String(tagCurrentTimestamp)); if (tagCurrentTimestamp) toast('Next message tags current timestamp!'); };
  $('replyCancelBtn').onclick = () => { pendingReply = null; $('replyBar').hidden = true; };
  const sendChat = () => {
    const t = $('msg').value.trim(); if (!t) return;
    const payload = { t: 'chat', text: t };
    if (tagCurrentTimestamp) { payload.timestamp = currentVideoTime(); tagCurrentTimestamp = false; $('dropTsBtn').classList.remove('active'); }
    if (pendingReply) { payload.replyTo = pendingReply; pendingReply = null; $('replyBar').hidden = true; }
    send(payload); $('msg').value = ''; send({ t: 'typing', active: false });
  };
  $('say').onclick = sendChat;
  $('msg').onkeydown = e => { if (e.key === 'Enter') sendChat(); };
  $('msg').oninput = () => {
    if (!typingSentTimer) { send({ t: 'typing', active: true }); typingSentTimer = setTimeout(() => { typingSentTimer = null; }, 2200); }
    clearTimeout(typingStopTimer); typingStopTimer = setTimeout(() => send({ t: 'typing', active: false }), 2500);
  };
  $('unreadBadge').onclick = () => { $('log').scrollTop = $('log').scrollHeight; $('unreadBadge').hidden = true; };
  $('log').addEventListener('scroll', () => { const l = $('log'); if (l.scrollHeight - l.scrollTop - l.clientHeight < 48) $('unreadBadge').hidden = true; });
  for (const r of REACTIONS) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = r; b.title = `Send ${r}`;
    b.onclick = () => {
      const t = currentVideoTime();
      if (ws && ws.readyState === 1) send({ t: 'reaction-burst', emoji: r, time: t });
      else {
        spawnEmoji(r);
        roomStats.reactionsSent = (roomStats.reactionsSent || 0) + 1;
        if (currentVideoDuration() > 0) { heatmap.push({ t, e: r }); renderTimelineDecorations(); }
      }
    };
    $('reacts').append(b);
  }

  // Drag-and-drop video or subtitle file
  const screenWrap = $('screenWrap');
  screenWrap.addEventListener('dragover', e => { if ($('room').hidden) return; e.preventDefault(); screenWrap.classList.add('drag-over'); });
  screenWrap.addEventListener('dragleave', () => screenWrap.classList.remove('drag-over'));
  screenWrap.addEventListener('drop', async e => {
    screenWrap.classList.remove('drag-over'); if ($('room').hidden) return;
    const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault();
    if (/\.(srt|vtt)$/i.test(f.name)) {
      try {
        const raw = await f.text(); currentSubRawVtt = /\.srt$/i.test(f.name) ? srtToVtt(raw) : raw; currentSubName = f.name; subOffsetSec = 0;
        applyCurrentSubtitles(); if (currentSubRawVtt.length < 210000) send({ t: 'subtitle-share', name: f.name, vtt: currentSubRawVtt });
        toast(`Subtitles shared: ${f.name}`);
      } catch { toast('Could not read subtitle file.'); }
    } else if (f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(f.name)) {
      if (sharedUrl) send({ t: 'video-clear' }); sharedUrl = null;
      playDirectOrHls(null, false, v => { const d = Number.isFinite(v.duration) ? v.duration : 0; send({ t: 'file-info', duration: d }); send({ t: 'chat', text: `loaded local copy: ${f.name} (${fmtTime(d)})` }); }, true, f, f.name);
    } else toast('Drop a video (.mp4/.webm) or subtitle (.srt/.vtt) file.');
  });

  // Double-tap skip
  let lastTapAt = 0, lastTapX = 0;
  screenWrap.addEventListener('touchend', e => {
    if (!player && mode !== 'stream-viewer') return;
    if (e.target.closest('button, input, select')) return;
    const now = Date.now(), x = e.changedTouches?.[0]?.clientX || 0, rect = screenWrap.getBoundingClientRect();
    if (now - lastTapAt < 300 && Math.abs(x - lastTapX) < 80) {
      const isLeft = x < rect.left + rect.width * 0.4, isRight = x > rect.left + rect.width * 0.6;
      if (isLeft || isRight) {
        const delta = isLeft ? -10 : 10;
        if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: delta });
        else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.max(0, Math.min((player.currentTime || 0) + delta, currentVideoDuration() || Infinity));
        flashSkip(isLeft ? 'left' : 'right');
      }
      lastTapAt = 0;
    } else { lastTapAt = now; lastTapX = x; }
  }, { passive: true });

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    if ($('room').hidden) return;
    if (e.key === 'Escape') { closeAllModals(); closeAllPopovers(); $('pollCreator').hidden = true; $('linkDrawer').hidden = true; $('siteDrawer').hidden = true; return; }
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '?') { $('shortcutsModal').hidden = !$('shortcutsModal').hidden; return; }
    if (e.key.toLowerCase() === 'v' && inVoice && $('pttMode').checked && !e.repeat) { setPtt(true); return; }
    if (e.code === 'Space') { e.preventDefault(); if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'toggle' }); else if (player) player.paused ? player.play?.() : player.pause?.(); wakeControls(); }
    else if (e.key === 'ArrowLeft') { if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: -10 }); else if (player) player.currentTime = Math.max(0, (player.currentTime || 0) - 10); flashSkip('left'); }
    else if (e.key === 'ArrowRight') { if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: 10 }); else if (player) player.currentTime = Math.min(currentVideoDuration() || Infinity, (player.currentTime || 0) + 10); flashSkip('right'); }
    else if (e.key.toLowerCase() === 'm') { if (mode === 'stream-viewer') $('rMute').click(); else if (player) { player.muted = !player.muted; updateCinemaControlsUI(); toast(player.muted ? 'Muted' : 'Unmuted'); } }
    else if (e.key.toLowerCase() === 'f') { const el = $('screenWrap'); if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.(); }
    else if (e.key.toLowerCase() === 'b') { $('ccBmBtn').click(); }
    else if (e.key.toLowerCase() === 's') { $('ccSkipIntroBtn')?.click(); }
    else if (e.key.toLowerCase() === 'h') { $('raiseHandBtn')?.click(); }
    else if (e.key.toLowerCase() === 'l') { $('lightsBtn').click(); }
  });
  document.addEventListener('keyup', e => { if (e.key.toLowerCase() === 'v' && inVoice && $('pttMode').checked) setPtt(false); });

  // ---------- v2.1–v2.2 Features ----------

  // 1. Live Public Rooms Directory ("Happening Now")
  async function fetchPublicRooms() {
    const wrap = $('publicRoomsWrap'); const list = $('publicRoomsList');
    if (!wrap || !list) return;
    try {
      const r = await fetch('/api/rooms', { cache: 'no-store' });
      if (!r.ok) { wrap.hidden = true; return; }
      const d = await r.json();
      const items = Array.isArray(d.rooms) ? d.rooms : [];
      wrap.hidden = !items.length;
      list.replaceChildren();
      for (const rm of items) {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'pub-room-chip';
        const nm = document.createElement('span'); nm.textContent = rm.title || rm.room;
        const cnt = document.createElement('span'); cnt.className = 'pub-room-count'; cnt.textContent = `${rm.peers} live`;
        btn.title = rm.videoTitle ? `Watching: ${rm.videoTitle}` : `Join ${rm.title || 'room'}`;
        btn.append(nm, cnt);
        btn.onclick = () => enterRoom({ roomId: rm.room, roomName: rm.title || 'Movie Night', mode: 'join' });
        list.append(btn);
      }
    } catch { wrap.hidden = true; }
  }
  if ($('refreshPublicBtn')) $('refreshPublicBtn').onclick = fetchPublicRooms;
  fetchPublicRooms();
  setInterval(() => { if (!$('lobby').hidden) fetchPublicRooms(); }, 15000);

  // 2. Skip Intro (+85s, safely clamped before video end so short clips never reset to 0:00)
  if ($('ccSkipIntroBtn')) {
    $('ccSkipIntroBtn').onclick = () => {
      if (!player) return;
      const dur = currentVideoDuration();
      const cur = player.currentTime || 0;
      const maxJump = dur > 0 ? Math.max(0, dur - 2) : Infinity;
      const target = Math.min(maxJump, cur + 85);
      player.currentTime = target;
      updateCinemaControlsUI();
      flashSkip('right');
      toast(dur > 0 && cur + 85 >= dur ? `Skipped near end (${fmtTime(target)})` : 'Skipped intro (+85s)');
    };
  }

  // 3. Raise Hand (voice/big-room etiquette)
  if ($('raiseHandBtn')) {
    $('raiseHandBtn').onclick = () => {
      myHandRaised = !myHandRaised;
      $('raiseHandBtn').classList.toggle('active', myHandRaised);
      $('raiseHandBtn').setAttribute('aria-pressed', String(myHandRaised));
      $('raiseHandBtn').textContent = myHandRaised ? 'Lower hand' : 'Raise hand';
      if (ws && ws.readyState === 1) send({ t: 'hand-raise', raised: myHandRaised });
      else renderPeers();
      toast(myHandRaised ? 'Hand raised ✋' : 'Hand lowered');
    };
  }

  // 4. Include isPublic in Host Room Settings save
  const origSaveHost = $('saveHostSettings').onclick;
  $('saveHostSettings').onclick = () => {
    if (ws && ws.readyState === 1) {
      send({
        t: 'room-settings',
        title: $('setRoomTitle').value.trim(),
        lockControls: $('lockControls').checked,
        autoPauseBuffer: $('autoPauseBuffer').checked,
        slowModeSec: Number($('slowModeSel')?.value || 0),
        isPublic: !!$('isPublicRoom')?.checked,
        password: $('setRoomPwd').value
      });
      toast('Room settings saved!');
    } else origSaveHost?.();
  };

  // 5. Subtitle Search & Continue Watching History
  if ($('subCueSearch')) $('subCueSearch').oninput = renderSubCues;
  if ($('clearHistoryBtn')) {
    $('clearHistoryBtn').onclick = () => {
      safeSet(localStorage, HIST_KEY, '[]');
      renderWatchHistory();
      toast('Watch history cleared');
    };
  }
  renderWatchHistory();

  // 6. Chat Slash Commands + Autocomplete Menu
  const SLASH_CMDS = [
    { cmd: '/help', desc: 'List commands' },
    { cmd: '/shrug', desc: 'Send shrug emoticon' },
    { cmd: '/roll', desc: 'Roll a die (e.g. /roll 20)' },
    { cmd: '/flip', desc: 'Flip a coin' },
    { cmd: '/me', desc: 'Emote action text' },
    { cmd: '/time', desc: 'Post current timestamp' },
    { cmd: '/ready', desc: 'Toggle ready status' },
    { cmd: '/hand', desc: 'Raise or lower hand' },
    { cmd: '/rps', desc: 'Play Stone · Paper · Scissors (10s)' },
    { cmd: '/trivia', desc: 'Start 10s Movie Trivia Blitz' },
    { cmd: '/wheel', desc: 'Spin the Movie Wheel' },
    { cmd: '/rate', desc: 'Open Rate Tonight’s Movie' },
    { cmd: '/sleep', desc: 'Auto-pause timer (/sleep 15 | 0)' },
    { cmd: '/skip', desc: 'Skip intro (+85s)' },
    { cmd: '/break', desc: 'Snack break (/break 5)' },
    { cmd: '/theme', desc: 'obsidian | velvet | midnight | sepia' },
    { cmd: '/clear', desc: 'Clear chat (host/mod)' }
  ];
  const renderSlashMenu = val => {
    const menu = $('slashMenu'); if (!menu) return;
    if (!val.startsWith('/') || val.includes(' ')) { menu.hidden = true; return; }
    const hits = SLASH_CMDS.filter(c => c.cmd.startsWith(val.toLowerCase()));
    if (!hits.length) { menu.hidden = true; return; }
    menu.hidden = false;
    menu.replaceChildren();
    for (const h of hits) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'slash-item';
      const c = document.createElement('code'); c.textContent = h.cmd;
      const d = document.createElement('span'); d.textContent = h.desc;
      b.append(c, d);
      b.onclick = () => { $('msg').value = `${h.cmd} `; menu.hidden = true; $('msg').focus(); };
      menu.append(b);
    }
  };
  $('msg').addEventListener('input', () => renderSlashMenu($('msg').value));

  const postOrLocalChat = (text, timestamp = undefined) => {
    if (ws && ws.readyState === 1) send({ t: 'chat', text, ...(timestamp !== undefined ? { timestamp } : {}) });
    else addLog({ name: myName || 'You', clientId: CLIENT_ID, avatar: myAvatar, text, timestamp, at: Date.now() });
  };

  const runSlashCommand = raw => {
    const parts = raw.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = raw.trim().slice(cmd.length).trim();
    if (cmd === '/help') { addSysLog('Commands: ' + SLASH_CMDS.map(c => c.cmd).join(', ')); return true; }
    if (cmd === '/shrug') { postOrLocalChat('¯\\_(ツ)_/¯'); return true; }
    if (cmd === '/roll') { const sides = Math.min(1000, Math.max(2, parseInt(arg, 10) || 6)); const n = 1 + Math.floor(Math.random() * sides); postOrLocalChat(`rolled a d${sides} → ${n}`); return true; }
    if (cmd === '/flip') { postOrLocalChat(`flipped a coin → ${Math.random() < 0.5 ? 'Heads' : 'Tails'}`); return true; }
    if (cmd === '/me' && arg) { postOrLocalChat(`*${arg}*`); return true; }
    if (cmd === '/time') { postOrLocalChat('check out this moment', Math.floor(currentVideoTime())); return true; }
    if (cmd === '/ready') { $('readyBtn').click(); return true; }
    if (cmd === '/hand') { $('raiseHandBtn')?.click(); return true; }
    if (cmd === '/rps') { startRpsRound(); switchTab('play'); return true; }
    if (cmd === '/trivia') { switchTab('play'); $('triviaStartBtn')?.click(); return true; }
    if (cmd === '/wheel') { switchTab('play'); $('wheelSpinBtn')?.click(); return true; }
    if (cmd === '/rate') { switchTab('play'); $('movieRateNote')?.focus(); return true; }
    if (cmd === '/sleep') { const m = arg === '' ? 15 : Math.min(180, Math.max(0, parseInt(arg, 10) || 0)); updateSleepTimer(m); return true; }
    if (cmd === '/skip') { $('ccSkipIntroBtn')?.click(); return true; }
    if (cmd === '/break') { const m = Math.min(30, Math.max(1, parseInt(arg, 10) || 5)); if (ws && ws.readyState === 1) send({ t: 'intermission', minutes: m }); else applyIntermission(Date.now() + m * 60000, myName || 'You'); return true; }
    if (cmd === '/theme' && ['obsidian', 'velvet', 'midnight', 'sepia'].includes(arg.toLowerCase())) { applyTheme(arg.toLowerCase()); send({ t: 'room-meta', theme: arg.toLowerCase() }); return true; }
    if (cmd === '/clear') { if (ws && ws.readyState === 1) send({ t: 'chat-clear' }); else $('log').replaceChildren(); return true; }
    return false;
  };

  // Intercept slash commands cleanly before default sendChat
  const prevSendKey = $('msg').onkeydown;
  const prevSayClick = $('say').onclick;
  const smartSend = () => {
    const val = $('msg').value.trim();
    if (val.startsWith('/') && runSlashCommand(val)) {
      $('msg').value = '';
      if ($('slashMenu')) $('slashMenu').hidden = true;
      return;
    }
    if ($('slashMenu')) $('slashMenu').hidden = true;
    prevSayClick?.();
  };
  $('say').onclick = smartSend;
  $('msg').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); smartSend(); } else prevSendKey?.(e); };

  // 7. Live Audio Spectrum Visualizer inside Studio Modal
  let visRaf = null;
  function drawAudioVisualizer() {
    const modal = $('mixerModal'); const canvas = $('audioVisCanvas');
    if (!modal || modal.hidden || !canvas) { visRaf = null; return; }
    const g = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#0d1016'; g.fillRect(0, 0, w, h);
    const bars = 28;
    const gap = 3;
    const bw = (w - gap * (bars + 1)) / bars;
    let data = null;
    if (micAnalyser && micBuf && inVoice) {
      micAnalyser.getByteFrequencyData(micBuf);
      data = micBuf;
    }
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f5c451';
    const t = performance.now() / 1000;
    for (let i = 0; i < bars; i++) {
      let amp = 0.08 + 0.06 * Math.sin(t * 2.4 + i * 0.45);
      if (data) {
        const idx = Math.min(data.length - 1, Math.floor((i / bars) * data.length));
        amp = Math.max(amp, (data[idx] / 255) * 0.96);
      } else if (player && !player.paused) {
        amp = 0.14 + 0.28 * Math.abs(Math.sin(t * 3.1 + i * 0.52) * Math.cos(t * 1.7 + i * 0.28));
      }
      const bh = Math.max(3, Math.round(amp * (h - 10)));
      const x = gap + i * (bw + gap);
      const y = h - 5 - bh;
      g.fillStyle = accent;
      g.globalAlpha = 0.4 + amp * 0.6;
      g.fillRect(x, y, bw, bh);
    }
    g.globalAlpha = 1;
    visRaf = requestAnimationFrame(drawAudioVisualizer);
  }
  const origOpenMixer = $('mixerToggleBtn').onclick;
  const startMixerVis = () => { origOpenMixer?.(); if (!visRaf) visRaf = requestAnimationFrame(drawAudioVisualizer); };
  $('mixerToggleBtn').onclick = startMixerVis;
  $('menuAudioBtn').onclick = startMixerVis;

  // 8. PWA Share Target (?url= or ?text= from Android Share menu)
  (() => {
    const qs = new URLSearchParams(location.search);
    const sharedRaw = qs.get('url') || qs.get('text') || '';
    const m = sharedRaw.match(/https?:\/\/[^\s]+/i);
    if (m && !qs.get('room')) {
      toast('Shared link detected! Create or join a room to play it.');
      if ($('url')) $('url').value = m[0];
    }
  })();

  // ---------- v2.2 Features ----------

  // Cinema frame mask (Auto / 21:9 CinemaScope / 4:3 Classic)
  const applyFrameMask = () => {
    const val = $('picMask')?.value || 'auto';
    $('screenWrap').classList.toggle('mask-scope', val === 'scope');
    $('screenWrap').classList.toggle('mask-classic', val === 'classic');
  };
  if ($('picMask')) $('picMask').onchange = applyFrameMask;
  const origPicReset = $('picResetBtn').onclick;
  $('picResetBtn').onclick = () => { origPicReset?.(); if ($('picMask')) $('picMask').value = 'auto'; applyFrameMask(); };

  // Chat message filter (All / Messages / Polls / Timestamps)
  if ($('chatFilterSel')) {
    $('chatFilterSel').onchange = () => { $('log').dataset.filter = $('chatFilterSel').value; };
  }

  // Poll the room straight from Shared Watchlist
  if ($('wlPollBtn')) {
    $('wlPollBtn').onclick = () => {
      const unwatched = watchlist.filter(w => !w.watched).slice(0, 4);
      if (unwatched.length < 2) return toast('Add at least 2 unwatched movies to poll the room.');
      send({ t: 'poll-create', question: 'What should we watch?', options: unwatched.map(w => w.title) });
      switchTab('chat');
      toast('Posted watchlist poll in Chat!');
    };
  }

  // Keep Host Locked indicator & Watchlist Poll button updated
  const syncLockBadge = () => {
    if ($('hostLockPill')) $('hostLockPill').hidden = !(roomSettings.lockControls && !isHost);
    if ($('wlPollBtn')) $('wlPollBtn').hidden = watchlist.filter(w => !w.watched).length < 2;
  };
  setInterval(syncLockBadge, 1200);

  // ---------- v3.0 Stone · Paper · Scissors (10s Decider) ----------
  const RPS_META = {
    stone: { emoji: '✊', label: 'Stone' },
    paper: { emoji: '✋', label: 'Paper' },
    scissors: { emoji: '✌️', label: 'Scissors' }
  };
  const rpsBeatsLocal = (a, b) =>
    (a === 'stone' && b === 'scissors') ||
    (a === 'scissors' && b === 'paper') ||
    (a === 'paper' && b === 'stone');

  function resetRpsUi() {
    clearInterval(rpsTickTimer); rpsTickTimer = null;
    clearTimeout(localRpsResolveTimer); localRpsResolveTimer = null;
    activeRps = null; myRpsChoice = ''; lastRpsRoundId = '';
    if ($('rpsIdleWrap')) $('rpsIdleWrap').hidden = false;
    if ($('rpsPlayWrap')) $('rpsPlayWrap').hidden = true;
    if ($('rpsResultWrap')) $('rpsResultWrap').hidden = true;
    if ($('rpsTimerPill')) { $('rpsTimerPill').hidden = true; $('rpsTimerPill').classList.remove('urgent'); }
    if ($('rpsToastBanner')) $('rpsToastBanner').hidden = true;
    if ($('rpsSub')) $('rpsSub').textContent = 'Play Stone · Paper · Scissors — 10 seconds to pick. Winner chooses what to watch!';
    document.querySelectorAll('.rps-choice-btn').forEach(b => { b.classList.remove('picked'); b.disabled = false; });
  }

  function renderRpsPickedChips(rps) {
    const box = $('rpsPickedChips'); if (!box) return;
    box.replaceChildren();
    const pickedSet = new Set(rps.pickedIds || []);
    const list = rps.isLocal
      ? [{ id: myId || 'local', name: myName || 'You' }, { id: 'house-bot', name: 'House Bot' }]
      : (peers.length ? peers : [{ id: myId || 'local', name: myName || 'You' }]);
    for (const p of list) {
      const chip = document.createElement('span');
      const done = pickedSet.has(p.id);
      chip.className = done ? 'rps-chip done' : 'rps-chip';
      chip.textContent = done ? `${p.name} · Picked ✓` : `${p.name} · Thinking…`;
      box.append(chip);
    }
  }

  function resolveLocalRps() {
    if (!activeRps || !activeRps.isLocal || activeRps.status !== 'picking') return;
    clearInterval(rpsTickTimer); rpsTickTimer = null;
    clearTimeout(localRpsResolveTimer); localRpsResolveTimer = null;
    const opts = ['stone', 'paper', 'scissors'];
    const botChoice = opts[Math.floor(Math.random() * opts.length)];
    const picks = [{ id: 'house-bot', name: 'House Bot', choice: botChoice }];
    if (myRpsChoice) picks.unshift({ id: myId || 'local', name: myName || 'You', choice: myRpsChoice });

    let outcome = 'draw', winners = [], winningChoice = null, headline = "It's a draw! Rematch?";
    if (!myRpsChoice) {
      outcome = 'win';
      winners = [picks[0]];
      winningChoice = botChoice;
      headline = 'House Bot wins — time ran out!';
    } else if (myRpsChoice !== botChoice) {
      outcome = 'win';
      if (rpsBeatsLocal(myRpsChoice, botChoice)) {
        winners = [{ id: myId || 'local', name: myName || 'You', choice: myRpsChoice }];
        winningChoice = myRpsChoice;
        headline = `${myName || 'You'} wins — you get to decide!`;
      } else {
        winners = [{ id: 'house-bot', name: 'House Bot', choice: botChoice }];
        winningChoice = botChoice;
        headline = 'House Bot wins — try again!';
      }
    }
    applyRpsState({
      id: activeRps.id,
      status: 'result',
      startedBy: myName || 'You',
      picks, winners, winningChoice, outcome, headline,
      isLocal: true
    }, true);
  }

  function startRpsCountdown(rps) {
    clearInterval(rpsTickTimer);
    const total = Math.max(1000, (rps.endsAt || Date.now() + 10000) - (rps.startedAt || Date.now()));
    const tick = () => {
      if (!activeRps || activeRps.id !== rps.id || activeRps.status !== 'picking') {
        clearInterval(rpsTickTimer); rpsTickTimer = null; return;
      }
      const leftMs = Math.max(0, rps.endsAt - Date.now());
      const leftSec = Math.ceil(leftMs / 1000);
      const pct = Math.max(0, Math.min(100, (leftMs / total) * 100));
      const pill = $('rpsTimerPill');
      if (pill) {
        pill.hidden = false;
        pill.textContent = `${leftSec}s`;
        pill.classList.toggle('urgent', leftSec <= 3);
      }
      const fill = $('rpsProgressFill');
      if (fill) {
        fill.style.width = `${pct}%`;
        fill.classList.toggle('urgent', leftSec <= 3);
      }
      if ($('rpsToastBanner') && !$('rpsToastBanner').hidden) {
        $('rpsBannerText').textContent = `Stone · Paper · Scissors — ${leftSec}s left!`;
      }
      if (leftMs <= 0) {
        clearInterval(rpsTickTimer); rpsTickTimer = null;
        if (rps.isLocal) resolveLocalRps();
      }
    };
    tick();
    rpsTickTimer = setInterval(tick, 120);
  }

  function applyRpsState(rps, isResult = false) {
    if (!rps) return;
    if (rps.id !== lastRpsRoundId) {
      lastRpsRoundId = rps.id;
      myRpsChoice = '';
      document.querySelectorAll('.rps-choice-btn').forEach(b => { b.classList.remove('picked'); b.disabled = false; });
    }
    activeRps = rps;

    if (rps.status === 'picking') {
      $('rpsIdleWrap').hidden = true;
      $('rpsResultWrap').hidden = true;
      $('rpsPlayWrap').hidden = false;
      $('rpsSub').textContent = `${rps.startedBy || 'Someone'} started a round — pick before time runs out!`;
      renderRpsPickedChips(rps);
      startRpsCountdown(rps);
      if (activeTab !== 'play') {
        $('rpsToastBanner').hidden = false;
        $('rpsBannerText').textContent = 'Stone · Paper · Scissors — 10s to pick!';
      } else {
        $('rpsToastBanner').hidden = true;
      }
    } else if (rps.status === 'result' || isResult) {
      clearInterval(rpsTickTimer); rpsTickTimer = null;
      if ($('rpsTimerPill')) { $('rpsTimerPill').hidden = true; $('rpsTimerPill').classList.remove('urgent'); }
      $('rpsIdleWrap').hidden = true;
      $('rpsPlayWrap').hidden = true;
      $('rpsResultWrap').hidden = false;
      $('rpsToastBanner').hidden = true;
      $('rpsSub').textContent = rps.outcome === 'win' ? 'Round complete — winner decides!' : 'Round complete!';
      $('rpsHeadline').textContent = rps.headline || 'Round complete!';

      const list = $('rpsRevealList'); list.replaceChildren();
      const winIds = new Set((rps.winners || []).map(w => w.id));
      for (const p of (rps.picks || [])) {
        const row = document.createElement('div');
        row.className = winIds.has(p.id) ? 'rps-reveal-row winner' : 'rps-reveal-row';
        const nm = document.createElement('span');
        nm.textContent = winIds.has(p.id) ? `👑 ${p.name}` : p.name;
        const ch = document.createElement('span');
        ch.className = 'rps-reveal-choice';
        const meta = RPS_META[p.choice] || { emoji: '—', label: p.choice };
        ch.textContent = `${meta.emoji} ${meta.label}`;
        row.append(nm, ch);
        list.append(row);
      }
      if (rps.outcome === 'win') {
        spawnConfetti();
        playSynthSfx('cheer');
        toast(rps.headline);
      } else {
        toast(rps.headline || "It's a draw!");
      }
    }
  }

  function startRpsRound() {
    switchTab('play');
    if (ws && ws.readyState === 1 && peers.length >= 2) {
      send({ t: 'rps-start' });
    } else {
      // Solo or offline preview mode: 10-second live countdown against House Bot!
      clearTimeout(localRpsResolveTimer);
      const now = Date.now();
      const round = {
        id: `local-${now}`,
        status: 'picking',
        startedBy: myName || 'You',
        startedAt: now,
        endsAt: now + 10000,
        pickedIds: ['house-bot'],
        pickedNames: ['House Bot'],
        isLocal: true
      };
      applyRpsState(round, false);
      localRpsResolveTimer = setTimeout(resolveLocalRps, 10050);
      toast(ws && ws.readyState === 1 ? 'Solo practice vs House Bot (10s)!' : 'Playing offline vs House Bot (10s)!');
    }
  }

  if ($('rpsStartBtn')) $('rpsStartBtn').onclick = startRpsRound;
  if ($('rpsAgainBtn')) $('rpsAgainBtn').onclick = startRpsRound;
  if ($('emptyRpsBtn')) $('emptyRpsBtn').onclick = startRpsRound;
  if ($('rpsBannerPlayBtn')) $('rpsBannerPlayBtn').onclick = () => { $('rpsToastBanner').hidden = true; switchTab('play'); };

  document.querySelectorAll('.rps-choice-btn').forEach(btn => {
    btn.onclick = () => {
      if (!activeRps || activeRps.status !== 'picking') return;
      const choice = btn.dataset.rps;
      if (!choice) return;
      myRpsChoice = choice;
      document.querySelectorAll('.rps-choice-btn').forEach(b => b.classList.toggle('picked', b === btn));
      const meta = RPS_META[choice];
      toast(`Locked in ${meta.emoji} ${meta.label}!`);
      if (activeRps.isLocal) {
        if (!activeRps.pickedIds.includes(myId || 'local')) activeRps.pickedIds.push(myId || 'local');
        renderRpsPickedChips(activeRps);
        clearTimeout(localRpsResolveTimer);
        localRpsResolveTimer = setTimeout(resolveLocalRps, 550);
      } else {
        send({ t: 'rps-pick', choice });
      }
    };
  });

  // ---------- v4.0 App-Store Feature Suite (18+ wired features) ----------

  // 1. Onboarding 3-Step Tip (dismissible, persisted locally)
  if (!safeGet(localStorage, 'wp_onboard_done') && $('onboardTip')) {
    $('onboardTip').hidden = false;
  }
  if ($('dismissOnboardBtn')) {
    $('dismissOnboardBtn').onclick = () => {
      safeSet(localStorage, 'wp_onboard_done', '1');
      $('onboardTip').hidden = true;
    };
  }

  // 2. RPS Persistent Leaderboard
  function renderRpsScores() {
    const bar = $('rpsScoresBar'); if (!bar) return;
    const entries = Object.entries(rpsScores || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
    bar.hidden = !entries.length;
    bar.replaceChildren();
    for (const [name, wins] of entries) {
      const p = document.createElement('span');
      p.className = 'score-pill';
      p.textContent = `🏆 ${name}: ${wins}`;
      bar.append(p);
    }
  }

  // 3. Movie Trivia Blitz (10s countdown, online multiplayer + offline fallback!)
  const LOCAL_TRIVIA = [
    { cat: 'Awards', q: 'Which film was the first non-English movie to win Best Picture?', opts: ['Roma', 'Parasite', 'Crouching Tiger', 'Life Is Beautiful'], ans: 1 },
    { cat: 'Sci-Fi', q: 'In The Matrix, what color pill shows Neo the real world?', opts: ['Blue', 'Red', 'Green', 'Gold'], ans: 1 },
    { cat: 'Music', q: 'Who composed the scores for Interstellar and Inception?', opts: ['John Williams', 'Hans Zimmer', 'Howard Shore', 'Ennio Morricone'], ans: 1 },
    { cat: 'Animation', q: 'Which Pixar movie lifts a house with thousands of balloons?', opts: ['Inside Out', 'Up', 'Soul', 'Brave'], ans: 1 },
    { cat: 'Sci-Fi', q: 'What speed must the DeLorean reach in Back to the Future?', opts: ['65 mph', '77 mph', '88 mph', '99 mph'], ans: 2 }
  ];

  function renderTriviaScores() {
    const bar = $('triviaScoresBar'); if (!bar) return;
    const entries = Object.entries(triviaScores || {})
      .map(([n, v]) => [n, typeof v === 'object' ? (v.points || 0) : Number(v) || 0])
      .sort((a, b) => b[1] - a[1]).slice(0, 5);
    bar.hidden = !entries.length;
    bar.replaceChildren();
    for (const [name, pts] of entries) {
      const p = document.createElement('span');
      p.className = 'score-pill';
      p.textContent = `🎯 ${name}: ${pts}`;
      bar.append(p);
    }
  }

  function resolveLocalTrivia() {
    if (!activeTrivia || !activeTrivia.isLocal || activeTrivia.status !== 'answering') return;
    clearInterval(triviaTickTimer); triviaTickTimer = null;
    clearTimeout(localTriviaTimer); localTriviaTimer = null;
    const won = myTriviaIdx === activeTrivia.ans;
    const key = myName || 'You';
    const rec = triviaScores[key] || { points: 0, streak: 0 };
    if (won) { rec.streak = (rec.streak || 0) + 1; rec.points = (rec.points || 0) + 100; }
    else rec.streak = 0;
    triviaScores[key] = rec;
    applyTriviaState({
      ...activeTrivia,
      status: 'result',
      headline: won ? `${key} nailed it! (+100)` : `Answer: ${activeTrivia.opts[activeTrivia.ans]}`
    }, true);
    renderTriviaScores();
  }

  function applyTriviaState(tr, isResult = false) {
    if (!tr) return;
    if (tr.id !== lastTriviaId) { lastTriviaId = tr.id; myTriviaIdx = -1; }
    activeTrivia = tr;
    if (tr.status === 'answering') {
      $('triviaIdleWrap').hidden = true;
      $('triviaResultWrap').hidden = true;
      $('triviaPlayWrap').hidden = false;
      $('triviaCat').textContent = `${tr.cat || 'Cinema'} · ${tr.startedBy || 'Room'} started Trivia!`;
      $('triviaQuestion').textContent = tr.q;
      const box = $('triviaOpts'); box.replaceChildren();
      (tr.opts || []).forEach((label, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = idx === myTriviaIdx ? 'trivia-opt-btn picked' : 'trivia-opt-btn';
        b.textContent = label;
        b.onclick = () => {
          myTriviaIdx = idx;
          box.querySelectorAll('button').forEach((el, i) => el.classList.toggle('picked', i === idx));
          if (tr.isLocal) resolveLocalTrivia();
          else send({ t: 'trivia-answer', idx });
        };
        box.append(b);
      });
      const chips = $('triviaPickedChips'); chips.replaceChildren();
      for (const n of (tr.answeredNames || [])) {
        const c = document.createElement('span'); c.className = 'rps-chip done'; c.textContent = `${n} ✓`; chips.append(c);
      }
      clearInterval(triviaTickTimer);
      const total = Math.max(1000, (tr.endsAt || Date.now() + 10000) - (tr.startedAt || Date.now()));
      const tick = () => {
        if (!activeTrivia || activeTrivia.id !== tr.id || activeTrivia.status !== 'answering') {
          clearInterval(triviaTickTimer); triviaTickTimer = null; return;
        }
        const leftMs = Math.max(0, tr.endsAt - Date.now());
        const sec = Math.ceil(leftMs / 1000);
        const pill = $('triviaTimerPill'); pill.hidden = false; pill.textContent = `${sec}s`; pill.classList.toggle('urgent', sec <= 3);
        const fill = $('triviaProgressFill'); fill.style.width = `${Math.max(0, (leftMs / total) * 100)}%`; fill.classList.toggle('urgent', sec <= 3);
        if ($('triviaToastBanner') && !$('triviaToastBanner').hidden) {
          $('triviaBannerText').textContent = `Movie Trivia (${tr.cat || 'Quiz'}) — ${sec}s left!`;
        }
        if (leftMs <= 0) { clearInterval(triviaTickTimer); triviaTickTimer = null; if (tr.isLocal) resolveLocalTrivia(); }
      };
      tick();
      triviaTickTimer = setInterval(tick, 140);
      if (activeTab !== 'play') $('triviaToastBanner').hidden = false;
    } else if (tr.status === 'result' || isResult) {
      clearInterval(triviaTickTimer); triviaTickTimer = null;
      $('triviaTimerPill').hidden = true;
      $('triviaToastBanner').hidden = true;
      $('triviaIdleWrap').hidden = true;
      $('triviaPlayWrap').hidden = false;
      $('triviaResultWrap').hidden = false;
      $('triviaHeadline').textContent = tr.headline || 'Round complete!';
      const box = $('triviaOpts');
      box.querySelectorAll('button').forEach((b, i) => {
        b.disabled = true;
        if (i === tr.ans) b.classList.add('correct');
        else if (i === myTriviaIdx) b.classList.add('wrong');
      });
      if ((tr.winners || []).includes(myName) || (tr.isLocal && myTriviaIdx === tr.ans)) {
        spawnConfetti(); playSynthSfx('cheer');
      }
    }
  }

  function startTriviaRound() {
    switchTab('play');
    if (ws && ws.readyState === 1 && peers.length >= 2) {
      send({ t: 'trivia-start' });
    } else {
      const q = LOCAL_TRIVIA[Math.floor(Math.random() * LOCAL_TRIVIA.length)];
      const now = Date.now();
      clearTimeout(localTriviaTimer);
      applyTriviaState({ ...q, id: `loc-tr-${now}`, status: 'answering', startedBy: myName || 'You', startedAt: now, endsAt: now + 10000, answeredNames: [], isLocal: true }, false);
      localTriviaTimer = setTimeout(resolveLocalTrivia, 10050);
    }
  }
  if ($('triviaStartBtn')) $('triviaStartBtn').onclick = startTriviaRound;
  if ($('triviaAgainBtn')) $('triviaAgainBtn').onclick = startTriviaRound;
  if ($('triviaBannerPlayBtn')) $('triviaBannerPlayBtn').onclick = () => { $('triviaToastBanner').hidden = true; switchTab('play'); };

  // 4. Spin the Movie Wheel (animated Canvas roulette synced across peers!)
  const WHEEL_COLORS = ['#f5c451', '#2dd4a0', '#38bdf8', '#fb7185', '#f59e0b', '#a3e635', '#f472b6', '#60a5fa'];
  function parseWheelOptions() {
    const raw = ($('wheelOptsInput')?.value || '').trim();
    const list = raw ? raw.split(',').map(s => s.trim()).filter(Boolean).slice(0, 12) : [];
    return list.length >= 2 ? list : ['Dune', 'Parasite', 'Up', 'Interstellar'];
  }
  function drawWheel(opts, angleRad = 0) {
    const canvas = $('wheelCanvas'); if (!canvas) return;
    const g = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2, r = w / 2 - 4;
    g.clearRect(0, 0, w, h);
    const slice = (Math.PI * 2) / opts.length;
    for (let i = 0; i < opts.length; i++) {
      const a0 = angleRad + i * slice;
      const a1 = a0 + slice;
      g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, r, a0, a1); g.closePath();
      g.fillStyle = WHEEL_COLORS[i % WHEEL_COLORS.length];
      g.fill();
      g.strokeStyle = '#0b0d12'; g.lineWidth = 2; g.stroke();
      g.save();
      g.translate(cx, cy); g.rotate(a0 + slice / 2);
      g.fillStyle = '#0e1118'; g.font = '700 11px system-ui, sans-serif'; g.textAlign = 'right';
      const label = opts[i].length > 13 ? opts[i].slice(0, 12) + '…' : opts[i];
      g.fillText(label, r - 10, 4);
      g.restore();
    }
    g.beginPath(); g.arc(cx, cy, 14, 0, Math.PI * 2); g.fillStyle = '#12151c'; g.fill();
    g.strokeStyle = '#f5c451'; g.lineWidth = 2; g.stroke();
  }
  function runWheelSpin(spin) {
    if (!spin?.options?.length) return;
    const opts = spin.options;
    const slice = (Math.PI * 2) / opts.length;
    // Top pointer sits at -Math.PI/2. Rotate so center of winIdx lands at -Math.PI/2.
    const targetMod = (-Math.PI / 2) - (spin.winIdx + 0.5) * slice;
    const startAngle = wheelAngle;
    const deltaBase = ((targetMod - startAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const totalDelta = (spin.extraTurns || 5) * Math.PI * 2 + deltaBase;
    const startAt = performance.now();
    const dur = 3200;
    wheelSpinning = true;
    $('wheelWinnerText').hidden = true;
    const step = now => {
      const p = Math.min(1, (now - startAt) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      wheelAngle = startAngle + totalDelta * eased;
      drawWheel(opts, wheelAngle);
      if (p < 1) requestAnimationFrame(step);
      else {
        wheelSpinning = false;
        lastWheelWinner = spin.winner;
        $('wheelWinnerText').hidden = false;
        $('wheelWinnerText').textContent = `🎬 Winner: ${spin.winner}`;
        spawnConfetti(); playSynthSfx('cheer');
        toast(`Movie Wheel landed on "${spin.winner}"!`);
      }
    };
    requestAnimationFrame(step);
  }
  drawWheel(parseWheelOptions(), 0);
  if ($('wheelOptsInput')) $('wheelOptsInput').oninput = () => { if (!wheelSpinning) drawWheel(parseWheelOptions(), wheelAngle); };
  if ($('wheelFromWlBtn')) {
    $('wheelFromWlBtn').onclick = () => {
      const titles = watchlist.filter(w => !w.watched).map(w => w.title).slice(0, 12);
      if (titles.length < 2) return toast('Add at least 2 unwatched movies to your Watchlist first.');
      $('wheelOptsInput').value = titles.join(', ');
      drawWheel(titles, wheelAngle);
      toast(`Loaded ${titles.length} movies onto the wheel!`);
    };
  }
  if ($('wheelSpinBtn')) {
    $('wheelSpinBtn').onclick = () => {
      if (wheelSpinning) return;
      const opts = parseWheelOptions();
      if (ws && ws.readyState === 1) send({ t: 'wheel-spin', options: opts });
      else {
        const winIdx = Math.floor(Math.random() * opts.length);
        runWheelSpin({ options: opts, winIdx, winner: opts[winIdx], extraTurns: 5 });
      }
    };
  }

  // 5. Rate Tonight's Movie & Persistent Movie Diary
  document.querySelectorAll('#movieRateStars button').forEach(btn => {
    btn.onclick = () => {
      movieRateStars = Number(btn.dataset.mstar) || 5;
      document.querySelectorAll('#movieRateStars button').forEach(b => b.classList.toggle('lit', Number(b.dataset.mstar) <= movieRateStars));
    };
  });
  function renderRatingsBadge() {
    const badge = $('rateAvgBadge'); if (!badge) return;
    if (!ratings.length) { badge.textContent = '—'; return; }
    const avg = (ratings.reduce((s, r) => s + (r.stars || 0), 0) / ratings.length).toFixed(1);
    badge.textContent = `${avg}★ (${ratings.length})`;
  }
  function renderDiary() {
    const box = $('diaryList'); const cnt = $('diaryCount');
    if (!box || !cnt) return;
    cnt.textContent = String(diary.length);
    box.replaceChildren();
    if (!diary.length) {
      const p = document.createElement('p'); p.className = 'empty-mini'; p.textContent = 'Rate a movie in the Play tab to log your movie nights.';
      box.append(p); return;
    }
    for (const d of diary.slice(0, 15)) {
      const row = document.createElement('div'); row.className = 'media-item';
      const meta = document.createElement('div'); meta.className = 'media-meta';
      const head = document.createElement('div'); head.className = 'diary-meta';
      const t = document.createElement('span'); t.className = 'media-title'; t.textContent = d.title;
      const st = document.createElement('span'); st.className = 'diary-stars'; st.textContent = `${d.avgRating}★`;
      head.append(t, st);
      const sub = document.createElement('div'); sub.className = 'media-sub';
      sub.textContent = d.lastNote || `${d.votes} rating${d.votes === 1 ? '' : 's'} · ${new Date(d.at || Date.now()).toLocaleDateString()}`;
      meta.append(head, sub);
      row.append(meta);
      box.append(row);
    }
  }
  if ($('movieRateSendBtn')) {
    $('movieRateSendBtn').onclick = () => {
      const movieTitle = $('fileInfo')?.textContent && $('fileInfo').textContent !== 'No video selected'
        ? $('fileInfo').textContent
        : (roomDisplayName || 'Movie Night');
      const note = $('movieRateNote').value.trim();
      $('movieRateNote').value = '';
      if (ws && ws.readyState === 1) send({ t: 'rate-submit', stars: movieRateStars, movieTitle, note });
      else {
        ratings.push({ movieTitle, by: myName || 'You', stars: movieRateStars, note, at: Date.now() });
        diary.unshift({ title: movieTitle, avgRating: movieRateStars, votes: 1, lastNote: note, at: Date.now() });
        renderRatingsBadge(); renderDiary();
      }
      toast(`Rated ${'★'.repeat(movieRateStars)}!`);
    };
  }
  renderDiary(); renderRatingsBadge();

  // 6. Sleep Timer (Auto-Pause after 15m / 30m)
  function updateSleepTimer(mins) {
    clearInterval(sleepInterval); sleepInterval = null;
    if (!mins || mins <= 0) {
      sleepEndsAt = 0;
      if ($('sleepBadge')) $('sleepBadge').textContent = 'Off';
      return toast('Sleep timer turned off.');
    }
    sleepEndsAt = Date.now() + mins * 60000;
    const tick = () => {
      const left = Math.max(0, sleepEndsAt - Date.now());
      if (left <= 0) {
        clearInterval(sleepInterval); sleepInterval = null;
        if ($('sleepBadge')) $('sleepBadge').textContent = 'Off';
        player?.pause?.();
        toast('Sleep timer finished — paused playback. Goodnight!');
      } else if ($('sleepBadge')) {
        $('sleepBadge').textContent = fmtTime(left / 1000);
      }
    };
    tick();
    sleepInterval = setInterval(tick, 1000);
    toast(`Sleep timer set for ${mins} minutes.`);
  }
  document.querySelectorAll('[data-sleep]').forEach(b => { b.onclick = () => updateSleepTimer(Number(b.dataset.sleep)); });

  // 7. Auto-Play Next 10s Countdown Overlay helper (hooked cleanly on video end)
  function triggerUpNextCountdown() {
    if (!queue.length) return;
    clearInterval(upNextTimer);
    upNextEndsAt = Date.now() + 10000;
    $('upNextTitle').textContent = queue[0].title || 'Next video';
    $('upNextOverlay').hidden = false;
    const tick = () => {
      const left = Math.ceil((upNextEndsAt - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(upNextTimer); $('upNextOverlay').hidden = true;
        if (isHost) send({ t: 'queue-next' });
      } else $('upNextCount').textContent = `Playing in ${left}s…`;
    };
    tick(); upNextTimer = setInterval(tick, 250);
  }
  if ($('upNextPlayNowBtn')) $('upNextPlayNowBtn').onclick = () => { clearInterval(upNextTimer); $('upNextOverlay').hidden = true; send({ t: 'queue-next' }); };
  if ($('upNextCancelBtn')) $('upNextCancelBtn').onclick = () => { clearInterval(upNextTimer); $('upNextOverlay').hidden = true; toast('Auto-play cancelled'); };

  // 8. Scene Chapters (Prev / Next Moment via buttons or [ / ])
  function jumpChapter(dir) {
    if (!bookmarks.length) return toast('Save a moment first (press B).');
    const cur = currentVideoTime();
    const sorted = [...bookmarks].sort((a, b) => a.time - b.time);
    const target = dir > 0
      ? (sorted.find(b => b.time > cur + 1.5) || sorted[0])
      : ([...sorted].reverse().find(b => b.time < cur - 1.5) || sorted[sorted.length - 1]);
    if (target) jumpToTimestamp(target.time);
  }
  if ($('chapterPrevBtn')) $('chapterPrevBtn').onclick = () => jumpChapter(-1);
  if ($('chapterNextBtn')) $('chapterNextBtn').onclick = () => jumpChapter(1);

  // 9. Picture Zoom, Mirror Flip & A-B Scene Loop
  if ($('picZoom')) $('picZoom').oninput = applyPictureFilters;
  if ($('picMirrorBtn')) {
    $('picMirrorBtn').onclick = () => {
      picMirror = !picMirror;
      $('picMirrorBtn').classList.toggle('active', picMirror);
      $('picMirrorBtn').setAttribute('aria-pressed', String(picMirror));
      applyPictureFilters();
    };
  }
  if ($('subFont')) $('subFont').onchange = applySubtitleStyle;
  if ($('subOffsetY')) $('subOffsetY').onchange = applySubtitleStyle;
  if ($('loopABtn')) $('loopABtn').onclick = () => { loopA = currentVideoTime(); $('loopABtn').textContent = `A: ${fmtTime(loopA)}`; $('loopClearBtn').hidden = false; toast(`Loop start set at ${fmtTime(loopA)}`); };
  if ($('loopBBtn')) $('loopBBtn').onclick = () => { loopB = currentVideoTime(); $('loopBBtn').textContent = `B: ${fmtTime(loopB)}`; $('loopClearBtn').hidden = false; toast(`Loop end set at ${fmtTime(loopB)}`); };
  if ($('loopClearBtn')) $('loopClearBtn').onclick = () => { loopA = null; loopB = null; $('loopABtn').textContent = 'Loop A'; $('loopBBtn').textContent = 'Loop B'; $('loopClearBtn').hidden = true; toast('Scene loop off'); };
  setInterval(() => {
    if (loopA !== null && loopB !== null && loopB > loopA + 1 && player && !player.paused) {
      if ((player.currentTime || 0) >= loopB) player.currentTime = loopA;
    }
  }, 350);

  // 10. Synthesized Theater Ambient Soundscapes (Rain / Fireplace / Vinyl — zero external assets!)
  function stopAmbient() {
    if (!ambientNodes) return;
    try { ambientNodes.src?.stop?.(); } catch {}
    try { ambientNodes.gain?.disconnect?.(); } catch {}
    ambientNodes = null;
  }
  function updateAmbient(type) {
    ambientType = type;
    stopAmbient();
    if (type === 'off') return;
    try {
      const ctx = ensureAudioCtx(); if (!ctx) return;
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        if (type === 'rain') { data[i] = (lastOut + 0.04 * white) / 1.04; lastOut = data[i]; data[i] *= 2.8; }
        else if (type === 'fire') { data[i] = (Math.random() > 0.996 ? white * 2.2 : white * 0.08) + lastOut * 0.3; lastOut = data[i] * 0.5; }
        else { data[i] = (Math.random() > 0.998 ? white * 1.4 : white * 0.04); }
      }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filt = ctx.createBiquadFilter();
      filt.type = type === 'rain' ? 'bandpass' : 'lowpass';
      filt.frequency.value = type === 'rain' ? 950 : type === 'fire' ? 620 : 1800;
      const gain = ctx.createGain();
      gain.gain.value = (Number($('ambientVol')?.value) || 0.25) * 0.35;
      src.connect(filt); filt.connect(gain); gain.connect(ctx.destination);
      src.start();
      ambientNodes = { src, gain, filt };
    } catch {}
  }
  if ($('ambientSelect')) $('ambientSelect').onchange = () => { updateAmbient($('ambientSelect').value); toast(`Ambient: ${$('ambientSelect').selectedOptions[0].textContent}`); };
  if ($('ambientVol')) $('ambientVol').oninput = () => {
    const v = Number($('ambientVol').value) || 0;
    if ($('ambientVolVal')) $('ambientVolVal').textContent = `${Math.round(v * 100)}%`;
    if (ambientNodes?.gain) ambientNodes.gain.gain.value = v * 0.35;
  };

  // 11. Mood / Vibe Pulse pills
  document.querySelectorAll('#myVibeChips .chip-btn').forEach(btn => {
    btn.onclick = () => {
      myVibe = btn.dataset.vibe || 'none';
      document.querySelectorAll('#myVibeChips .chip-btn').forEach(b => b.classList.toggle('active', b === btn));
      send({ t: 'profile', vibe: myVibe });
      if (myVibe !== 'none') toast(`Mood: ${VIBE_LABELS[myVibe] || myVibe}`);
    };
  });

  // 12. Export Room Summary (.md)
  if ($('menuExportBtn')) {
    $('menuExportBtn').onclick = () => {
      closeAllPopovers();
      const lines = [
        `# Watch Party — ${roomSettings.title || roomDisplayName || 'Movie Night'}`,
        `Date: ${new Date().toLocaleString()}`,
        `Night #${roomStats.nights || 1} · Peak Friends: ${Math.max(peers.length, roomStats.peakPeers || 1)} · Messages: ${roomStats.messagesSent || 0}`,
        '',
        '## Scene Moments',
        ...(bookmarks.length ? bookmarks.map(b => `- **${fmtTime(b.time)}** — ${b.note} (${b.by})`) : ['- None yet']),
        '',
        '## Ratings & Movie Diary',
        ...(diary.length ? diary.map(d => `- **${d.title}** — ${d.avgRating}★ (${d.votes} votes)${d.lastNote ? ` · ${d.lastNote}` : ''}`) : ['- None yet']),
        '',
        '## Shared Watchlist',
        ...(watchlist.length ? watchlist.map(w => `- [${w.watched ? 'x' : ' '}] ${w.title}`) : ['- Empty'])
      ];
      const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.download = `watchparty-summary-${Date.now()}.md`;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast('Exported room summary (.md)!');
    };
  }

  // 13. Privacy & Safety Center modal
  const openPrivacy = () => { closeAllPopovers(); if ($('privacyModal')) $('privacyModal').hidden = false; };
  if ($('lobbyPrivacyBtn')) $('lobbyPrivacyBtn').onclick = openPrivacy;
  if ($('menuPrivacyBtn')) $('menuPrivacyBtn').onclick = openPrivacy;
  if ($('closePrivacyBtn')) $('closePrivacyBtn').onclick = () => { $('privacyModal').hidden = true; };
  if ($('privacyReportBtn')) $('privacyReportBtn').onclick = () => {
    $('privacyModal').hidden = true;
    $('fbCategory').value = 'safety';
    $('feedbackModal').hidden = false;
  };

  // Extra keyboard shortcuts ([ / ] chapters)
  document.addEventListener('keydown', e => {
    if ($('room').hidden) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '[') jumpChapter(-1);
    else if (e.key === ']') jumpChapter(1);
  });

  // Expose helper safely for testing / auto-play
  window.__wpUpNext = triggerUpNextCountdown;

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (player && Number.isFinite(player.currentTime)) saveProgress(player.currentTime, true);
      if (mode === 'stream-host') toast('Tip: keep this tab active so friends do not buffer.');
    }
    if (!document.hidden && !$('room').hidden) {
      awake();
      if (!ws || ws.readyState === WebSocket.CLOSED) connect();
      else { sync?.ping(); if (mode === 'link' || mode === 'local-sync' || mode === 'demo') sync?.resync(); }
    }
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
