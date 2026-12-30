(() => {
  const $ = id => document.getElementById(id);

  const DEFAULT_ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['stun:stun2.l.google.com:19302', 'stun:stun3.l.google.com:19302'] }
  ];
  let iceServers = DEFAULT_ICE;

  const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const REACTIONS = ['😂', '❤️', '😭', '🔥', '😮', '👏'];
  const QUALITY_ORDER = ['ultra', 'high', 'balanced', 'smooth'];
  const PRESETS = {
    smooth: { maxBitrate: 1000000, scaleDown: 1.5, degradation: 'maintain-framerate', label: 'Smooth (1 Mbps)' },
    balanced: { maxBitrate: 2200000, scaleDown: 1.25, degradation: 'maintain-framerate', label: 'Balanced (2.2 Mbps)' },
    high: { maxBitrate: 4500000, scaleDown: 1, degradation: 'maintain-resolution', label: 'High (4.5 Mbps)' },
    ultra: { maxBitrate: 8000000, scaleDown: 1, degradation: 'maintain-resolution', label: 'Ultra (8 Mbps)' }
  };

  const safeGet = (s, k) => { try { return s.getItem(k) || ''; } catch { return ''; } };
  const safeSet = (s, k, v) => { try { s.setItem(k, v); } catch {} };
  const CLIENT_ID = (() => {
    let cid = safeGet(sessionStorage, 'wp_client_id');
    if (!cid) { cid = Math.random().toString(36).slice(2) + Date.now().toString(36); safeSet(sessionStorage, 'wp_client_id', cid); }
    return cid;
  })();

  // Core room state
  let ws = null, sync = null, myId = null, roomCode = '', myName = '', roomPassword = '';
  let myReady = false, isHost = false, peers = [], queue = [], watchlist = [];
  let roomSettings = { hostId: null, lockControls: false, autoPauseBuffer: false, hasPassword: false };
  let intentionallyLeft = false, reconnectTimer = null, reconnectAttempts = 0, wakeTimer = null;
  let pingTimer = null, statusTimer = null, statsTimer = null, ytPollTimer = null;
  let toastTimer = null, hudTimer = null, fsToastTimer = null, bufferNoticeTimer = null, countdownTimer = null;
  let skipTimerLeft = null, skipTimerRight = null, lastSavedProgressAt = 0, diagTimer = null, lastStreamDiag = '';
  let localIsBuffering = false, pausedByAd = false, pausedByBuffer = false;
  let lastShownState = null, lastSysText = '', lastSysAt = 0;
  let tagCurrentTimestamp = false;
  let currentLocalFile = null; // Kept for P2P DataChannel "Send Copy"

  // P2P DataChannel file transfer state
  let xferPC = null, xferDC = null, xferPeerId = null, xferPendingIce = [], offeredFile = null;
  let xferRecvChunks = [], xferRecvMeta = null, xferRecvBytes = 0, xferResultBlobUrl = null;
  let pendingFileOffer = null;

  // Player & media state
  let player = null, sharedUrl = null, currentObjectUrl = null, currentMediaKey = '';
  let currentSubUrl = null, currentSubRawVtt = '', currentSubName = '', subOffsetSec = 0;
  let hlsInstance = null, ytApiPromise = null, hlsScriptPromise = null;
  let mode = 'idle'; // 'idle' | 'link' | 'local-sync' | 'stream-host' | 'stream-viewer'

  // WebRTC movie streaming
  let activeStream = null, outboundMediaStream = null, outboundMode = null, outboundVideoEl = null;
  const hostPCs = new Map();
  let viewerPC = null, viewerPendingIce = [], viewerVideoEl = null, viewerDiscTimer = null;
  let viewerTelemetry = { playing: false, time: 0, duration: 0, rate: 1, at: 0 };
  let isSeekingSlider = false;
  let prevStatsBytes = 0, prevStatsAt = 0, prevLoss = 0, prevRecv = 0, lossStrikes = 0;

  // Built-in WebRTC Voice + VAD + PTT + Movie Ducking + Vocal EQ + Studio Mixer
  let inVoice = false, voiceMuted = false, voiceDeafened = false, pttActive = false, myHeadphones = false;
  let rawMicStream = null, voiceStream = null, micSrcNode = null;
  let micGainNode = null, micGateGain = null, micDestNode = null, micAnalyser = null, micBuf = null, micGateOpen = true;
  let micTestActive = false, micTestGain = null;
  let voiceMasterGain = 1.5, myMicGainVal = 1.2, myMicGateVal = 8, duckRatio = 0.55;
  const voicePCs = new Map(); // peerId -> { pc, pendingIce, audioEl, gainNode, analyser, buf }
  const peerVolumes = new Map(); // peerId -> 0..1.5
  const locallyMutedPeers = new Set();
  let vadTimer = null, activeSpeakers = new Set();
  let audioCtx = null, movieGainLevel = 1.2, isDuckingNow = false;
  const boostedEls = new WeakMap(); // videoEl -> { gain, highpass, lowshelf, presence, comp, limiter }
  const pollEls = new Map(); // pollId -> DOM node

  const MOVIE_PRESETS = {
    normal: { hp: 10, bass: 0, presence: 0, threshold: -10, ratio: 1, knee: 0, makeup: 1 },
    loud: { hp: 90, bass: 1.5, presence: 4.5, threshold: -24, ratio: 4, knee: 24, makeup: 1.35 },
    night: { hp: 110, bass: 0, presence: 5.5, threshold: -34, ratio: 8, knee: 30, makeup: 1.6 },
    cinema: { hp: 28, bass: 5.0, presence: 3.0, threshold: -20, ratio: 3, knee: 20, makeup: 1.25 }
  };

  // Helpers
  const fmtTime = sec => {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
  };
  const hashColor = n => { let h = 0; const s = String(n || 'G'); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return `hsl(${h} 76% 72%)`; };
  const initials = n => String(n || 'G').trim().slice(0, 2).toUpperCase();
  const clockTime = (ts = Date.now()) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const send = msg => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const getPreset = () => PRESETS[$('streamQuality')?.value] || PRESETS.balanced;
  const awake = () => navigator.wakeLock?.request('screen').catch(() => {});

  function toast(text) {
    const el = $('toast'); el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }
  function showHud(text) {
    const el = $('stageHud'); el.textContent = text; el.hidden = false;
    clearTimeout(hudTimer); hudTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }
  function showFsToast(text) {
    if (!document.fullscreenElement) return;
    const el = $('fsChatToast'); el.textContent = text; el.hidden = false;
    clearTimeout(fsToastTimer); fsToastTimer = setTimeout(() => { el.hidden = true; }, 4000);
  }
  function spawnEmoji(emoji) {
    const el = document.createElement('span');
    el.className = 'float-emoji'; el.textContent = emoji;
    el.style.right = `${Math.round(Math.random() * 52)}px`;
    el.style.fontSize = `${24 + Math.round(Math.random() * 12)}px`;
    $('floatLayer').append(el);
    setTimeout(() => el.remove(), 2200);
  }
  function flashSkip(side) {
    const isLeft = side === 'left';
    const el = $(isLeft ? 'skipFlashLeft' : 'skipFlashRight');
    el.hidden = false;
    if (isLeft) { clearTimeout(skipTimerLeft); skipTimerLeft = setTimeout(() => { el.hidden = true; }, 550); }
    else { clearTimeout(skipTimerRight); skipTimerRight = setTimeout(() => { el.hidden = true; }, 550); }
  }
  function shareInvite() {
    const inviteUrl = `${location.origin}/?room=${encodeURIComponent(roomCode)}`;
    const pwdHint = roomSettings.hasPassword ? ' (ask me for the password)' : '';
    const text = `Join my Watch Party room "${roomCode}"${pwdHint}`;
    if (navigator.share) {
      navigator.share({ title: `Watch Party — ${roomCode}`, text, url: inviteUrl }).catch(() => {});
    } else if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(inviteUrl).then(() => toast('Invite link copied!')).catch(() => prompt('Copy invite:', inviteUrl));
    } else {
      prompt('Copy invite:', inviteUrl);
    }
  }
  function setConn(cls, text) { $('connPill').className = `status-pill ${cls}`; $('connText').textContent = text; }
  function setSyncPill(text, cls = 'ok', show = true) { const p = $('syncPill'); p.hidden = !show; p.className = `status-pill ${cls}`; $('syncText').textContent = text; }
  function setStageBadge(text) { $('stageBadge').hidden = !text; $('stageBadge').textContent = text || ''; }

  async function refreshIce() {
    try {
      const r = await fetch('/api/ice', { cache: 'no-store' });
      if (r.ok) { const d = await r.json(); if (Array.isArray(d.iceServers) && d.iceServers.length) iceServers = d.iceServers; }
    } catch {}
  }

  // ---------- Views & Chooser ----------

  function showView(view = 'chooser') {
    $('chooser').hidden = view !== 'chooser';
    $('linkDrawer').hidden = view !== 'link';
    $('siteDrawer').hidden = view !== 'site';
    $('activeBar').hidden = view !== 'active';
  }
  function updateActiveControls() {
    const hostFile = mode === 'stream-host' && outboundMode === 'file';
    const hostScreen = mode === 'stream-host' && outboundMode === 'screen';
    const isLocal = mode === 'local-sync';
    $('stopStreamFile').hidden = !hostFile;
    $('stopStreamScreen').hidden = !hostScreen;
    $('streamQuality').hidden = !(hostFile || hostScreen);
    $('subBtnWrap').hidden = !(isLocal || hostFile);
    $('sendCopyBtn').hidden = !currentLocalFile;
    $('pipBtn').hidden = !(document.pictureInPictureEnabled && (player instanceof HTMLVideoElement));
    const hasSub = !!currentSubRawVtt && (isLocal || hostFile);
    $('subMinus').hidden = !hasSub;
    $('subPlus').hidden = !hasSub;
    $('subStyleBtn').hidden = !hasSub;
    if (!hasSub) $('subStyleBar').hidden = true;
    if (!hostFile && !hostScreen && mode !== 'stream-viewer') $('streamStats').hidden = true;
  }

  function applySubtitleStyle() {
    const size = $('subSize')?.value || '1.05em';
    const color = $('subColor')?.value || '#ffffff';
    const bg = $('subBg')?.value || 'rgba(11,13,18,0.88)';
    $('subStyleTag').textContent = `#screen video::cue { font-size: ${size}; color: ${color}; background: ${bg}; }`;
  }

  function updateMediaSession(title) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: title || 'Watch Party', artist: `Room ${roomCode}` });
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
    const d = document.createElement('div');
    d.className = 'empty-stage';
    d.innerHTML = '<div class="empty-icon">🍿</div><h2>What are you watching?</h2><p>Choose an option below—everything else stays out of your way.</p>';
    $('screen').replaceChildren(d);
    setSyncPill('', 'ok', false);
    showView('chooser');
    updateActiveControls();
  }

  // ---------- Resume Progress Persistence ----------

  function saveProgress(time, force = false) {
    if (!currentMediaKey || !Number.isFinite(time) || time < 15) return;
    const now = Date.now();
    if (!force && now - lastSavedProgressAt < 5000) return;
    lastSavedProgressAt = now;
    safeSet(localStorage, `wp_prog_${currentMediaKey}`, String(Math.round(time)));
  }
  function checkResumeBanner(key, videoEl) {
    const saved = Number(safeGet(localStorage, `wp_prog_${key}`));
    const banner = $('resumeBanner');
    if (saved > 15 && (!Number.isFinite(videoEl.duration) || saved < videoEl.duration - 20)) {
      banner.hidden = false;
      $('resumeText').textContent = `Resume where you left off (${fmtTime(saved)})?`;
      $('resumeBtn').onclick = () => {
        banner.hidden = true;
        if (player) player.currentTime = saved;
      };
    } else {
      banner.hidden = true;
    }
  }

  // ---------- Subtitles (.srt -> .vtt, sharing, +/- 0.5s offset) ----------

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
      const clamped = Math.max(0, Math.round(total));
      const h = Math.floor(clamped / 3600000), m = Math.floor((clamped % 3600000) / 60000), s = Math.floor((clamped % 60000) / 1000), ms = clamped % 1000;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
    };
    return String(vtt || '').replace(/(\d{1,2}):(\d{2}):(\d{2})\.(\d{3})/g, (_, h, m, s, ms) => fmt(toMs(h, m, s, ms) + offsetSec * 1000));
  }
  function revokeSubUrl() { if (currentSubUrl) { URL.revokeObjectURL(currentSubUrl); currentSubUrl = null; } }
  function applyCurrentSubtitles() {
    if (!currentSubRawVtt || !(player instanceof HTMLVideoElement)) return;
    revokeSubUrl();
    const shifted = shiftVtt(currentSubRawVtt, subOffsetSec);
    currentSubUrl = URL.createObjectURL(new Blob([shifted], { type: 'text/vtt' }));
    player.querySelectorAll('track[data-wp-sub]').forEach(t => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles'; track.label = currentSubName || 'Subtitles'; track.srclang = 'en';
    track.default = true; track.dataset.wpSub = '1'; track.src = currentSubUrl;
    player.append(track);
    if (player.textTracks?.[0]) player.textTracks[0].mode = 'showing';
    updateActiveControls();
  }

  // ---------- Studio Movie Audio Chain (EQ + Compressor + 350% Boost + Brickwall Limiter) ----------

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

    // Smooth volume ramp so ducking & boosts never pop or jar the ear.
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
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      let nodes = boostedEls.get(videoEl);
      if (!nodes) {
        const src = ctx.createMediaElementSource(videoEl);
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass'; highpass.frequency.value = 90;
        const lowshelf = ctx.createBiquadFilter();
        lowshelf.type = 'lowshelf'; lowshelf.frequency.value = 115; lowshelf.gain.value = 0;
        const presence = ctx.createBiquadFilter();
        presence.type = 'peaking'; presence.frequency.value = 2600; presence.Q.value = 1.05; presence.gain.value = 4;

        // Soft loudness compressor (lifts whispers, tames explosions)
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -24; comp.ratio.value = 4; comp.knee.value = 24; comp.attack.value = 0.01; comp.release.value = 0.2;

        const gain = ctx.createGain();
        gain.gain.value = movieGainLevel;

        // Brickwall safety limiter prevents harsh digital clipping above 0 dBFS!
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -1; limiter.ratio.value = 20; limiter.knee.value = 0; limiter.attack.value = 0.003; limiter.release.value = 0.08;

        src.connect(highpass);
        highpass.connect(lowshelf);
        lowshelf.connect(presence);
        presence.connect(comp);
        comp.connect(gain);
        gain.connect(limiter);
        limiter.connect(ctx.destination);

        nodes = { gain, highpass, lowshelf, presence, comp, limiter };
        boostedEls.set(videoEl, nodes);
      }
      updateEffectiveGain();
    } catch {}
  }

  function applyVoiceOutputGain(peerId) {
    const entry = voicePCs.get(peerId);
    if (!entry) return;
    const isMuted = voiceDeafened || locallyMutedPeers.has(peerId);
    const pVol = peerVolumes.has(peerId) ? peerVolumes.get(peerId) : 1;
    const target = isMuted ? 0 : voiceMasterGain * pVol;
    if (entry.gainNode && audioCtx) {
      entry.gainNode.gain.setTargetAtTime(target, audioCtx.currentTime, 0.04);
      if (entry.audioEl) entry.audioEl.muted = true; // Audio plays through Web Audio boost chain!
    } else if (entry.audioEl) {
      entry.audioEl.muted = isMuted;
      entry.audioEl.volume = Math.min(1, target);
    }
  }

  function renderPerPeerVols() {
    const box = $('perPeerVols');
    if (!box) return;
    box.replaceChildren();
    for (const p of peers) {
      if (p.id === myId || !p.inVoice) continue;
      const cur = peerVolumes.has(p.id) ? peerVolumes.get(p.id) : 1;
      const row = document.createElement('div'); row.className = 'mixer-row';
      const lbl = document.createElement('span'); lbl.textContent = p.name;
      const slider = document.createElement('input');
      slider.type = 'range'; slider.min = '0'; slider.max = '1.5'; slider.step = '0.05'; slider.value = String(cur);
      const val = document.createElement('strong'); val.textContent = `${Math.round(cur * 100)}%`;
      slider.oninput = () => {
        const v = Number(slider.value);
        peerVolumes.set(p.id, v);
        val.textContent = `${Math.round(v * 100)}%`;
        applyVoiceOutputGain(p.id);
      };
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
        for (const d of outs) {
          const opt = document.createElement('option');
          opt.value = d.deviceId; opt.textContent = d.label || 'Audio output';
          sel.append(opt);
        }
        $('outDeviceRow').hidden = false;
      }
    } catch {}
  }

  // ---------- Chat, Queue, Countdown, Peers ----------

  function appendRichText(parent, text) {
    const str = String(text || '');
    const re = /(https?:\/\/[^\s<>"']+)/gi;
    let last = 0, match;
    while ((match = re.exec(str))) {
      if (match.index > last) parent.append(document.createTextNode(str.slice(last, match.index)));
      let url = match[0];
      // Trim trailing punctuation not typically part of a URL.
      let tail = '';
      while (/[.,!?;:)\]]$/.test(url)) { tail = url.slice(-1) + tail; url = url.slice(0, -1); }
      const a = document.createElement('a');
      a.className = 'chat-link';
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = url;
      parent.append(a);
      if (tail) parent.append(document.createTextNode(tail));
      last = match.index + match[0].length;
    }
    if (last < str.length) parent.append(document.createTextNode(str.slice(last)));
  }

  function addLog(text, sender = null, isSystem = false, isMine = false, ts = Date.now(), videoTimestamp = null, silent = false) {
    if (isSystem) {
      const now = Date.now();
      if (text === lastSysText && now - lastSysAt < 3000) return;
      lastSysText = text; lastSysAt = now;
    } else if (!silent) {
      if (REACTIONS.includes(text.trim())) spawnEmoji(text.trim());
      if (!isMine) showFsToast(`${sender}: ${text}`);
    }

    const log = $('log');
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 64;
    const el = document.createElement('div');
    if (isSystem) {
      el.className = 'msg sys'; el.textContent = text;
    } else {
      el.className = isMine ? 'msg mine' : 'msg';
      const head = document.createElement('div'); head.className = 'msg-head';
      const s = document.createElement('span'); s.className = 'sender'; s.style.color = hashColor(sender); s.textContent = sender || 'Guest';
      const t = document.createElement('span'); t.className = 'time'; t.textContent = clockTime(ts);
      head.append(s, t);
      const body = document.createElement('div');
      if (Number.isFinite(videoTimestamp)) {
        const chip = document.createElement('button');
        chip.className = 'ts-chip'; chip.textContent = fmtTime(videoTimestamp);
        chip.onclick = () => {
          if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seek', value: videoTimestamp });
          else if (player) player.currentTime = videoTimestamp;
          toast(`Jumped to ${fmtTime(videoTimestamp)}`);
        };
        body.append(chip);
      }
      appendRichText(body, text);
      el.append(head, body);
    }
    log.append(el);
    if (nearBottom || isMine || silent) { log.scrollTop = log.scrollHeight; $('unreadBadge').hidden = true; }
    else if (!isSystem) { $('unreadBadge').hidden = false; $('unreadBadge').textContent = 'New ↓'; }
  }

  function renderQueue() {
    const wrap = $('queueWrap'); const list = $('queueList');
    wrap.hidden = !queue.length;
    list.replaceChildren();
    queue.forEach(item => {
      const row = document.createElement('div'); row.className = 'queue-item';
      const label = document.createElement('span'); label.textContent = `${item.title} (${item.by})`;
      const rm = document.createElement('button'); rm.className = 'kick-btn'; rm.textContent = '×';
      rm.onclick = () => send({ t: 'queue-remove', id: item.id });
      row.append(label, rm);
      list.append(row);
    });
  }

  function renderWatchlist() {
    const list = $('wlList'); list.replaceChildren();
    watchlist.forEach(item => {
      const row = document.createElement('div'); row.className = 'queue-item';
      const label = document.createElement('span');
      label.textContent = item.title;
      if (item.watched) label.classList.add('watched-item');
      label.style.cursor = 'pointer'; label.title = 'Toggle watched';
      label.onclick = () => send({ t: 'watchlist-toggle', id: item.id });
      const btns = document.createElement('div'); btns.style.display = 'flex'; btns.style.gap = '4px';
      if (item.url) {
        const q = document.createElement('button'); q.className = 'kick-btn'; q.textContent = '+Q'; q.title = 'Add to queue';
        q.onclick = () => send({ t: 'queue-add', url: item.url, title: item.title });
        btns.append(q);
      }
      const w = document.createElement('button'); w.className = 'kick-btn'; w.textContent = item.watched ? '↺' : '✓';
      w.onclick = () => send({ t: 'watchlist-toggle', id: item.id });
      const rm = document.createElement('button'); rm.className = 'kick-btn'; rm.textContent = '×';
      rm.onclick = () => send({ t: 'watchlist-remove', id: item.id });
      btns.append(w, rm);
      row.append(label, btns); list.append(row);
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
    const q = document.createElement('div'); q.className = 'poll-q'; q.textContent = `📊 ${poll.question}`;
    card.append(q);
    const total = poll.options.reduce((sum, o) => sum + (o.votes?.length || 0), 0);
    poll.options.forEach((opt, idx) => {
      const count = opt.votes?.length || 0;
      const pct = total ? Math.round((count / total) * 100) : 0;
      const btn = document.createElement('button'); btn.className = 'poll-opt';
      if (opt.votes?.includes(myId)) btn.classList.add('voted');
      const bar = document.createElement('div'); bar.className = 'poll-bar'; bar.style.width = `${pct}%`;
      const lbl = document.createElement('span'); lbl.textContent = opt.label;
      const num = document.createElement('span'); num.textContent = `${count} (${pct}%)`;
      btn.append(bar, lbl, num);
      btn.onclick = () => send({ t: 'poll-vote', pollId: poll.id, optionIdx: idx });
      card.append(btn);
    });
  }

  function runCountdown(startAt) {
    clearInterval(countdownTimer);
    const ov = $('countdownOverlay'); const num = $('countdownNum');
    ov.hidden = false;
    const tick = () => {
      const left = Math.ceil((startAt - Date.now()) / 1000);
      if (left > 0) { num.textContent = String(left); }
      else {
        clearInterval(countdownTimer);
        num.textContent = '▶';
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
    if (diff <= 3) { banner.className = 'hint ok'; banner.textContent = `✓ File durations match (${fmtTime(Math.min(...durs))}) — lossless sync ready!`; }
    else { banner.className = 'hint warn'; banner.textContent = `⚠ Different cuts: ${withFiles.map(p => `${p.name} ${fmtTime(p.fileDuration)}`).join(' vs ')} (diff ${diff}s).`; }
  }

  function updateSpeakingIndicators() {
    const chips = $('peers')?.children;
    if (!chips) return;
    for (const chip of chips) {
      const pid = chip.dataset?.peerId;
      if (pid) chip.classList.toggle('speaking', activeSpeakers.has(pid));
    }
  }

  function renderPeers() {
    $('peerCount').textContent = String(peers.length);
    isHost = roomSettings.hostId === myId;
    $('hostBtn').hidden = !isHost;
    $('clearChatBtn').hidden = !isHost;
    $('lockControls').checked = !!roomSettings.lockControls;
    $('autoPauseBuffer').checked = !!roomSettings.autoPauseBuffer;

    const wrap = $('peers'); wrap.replaceChildren();
    for (const p of peers) {
      const chip = document.createElement('span'); chip.className = 'peer-chip';
      chip.dataset.peerId = p.id;
      if (p.id === myId) chip.classList.add('me');
      if (p.ready) chip.classList.add('ready');
      if (p.streaming) chip.classList.add('host');
      if (activeSpeakers.has(p.id)) chip.classList.add('speaking');

      const av = document.createElement('span'); av.className = 'avatar'; av.style.background = hashColor(p.name); av.textContent = initials(p.name);
      const label = document.createElement('span'); label.textContent = p.name;
      chip.append(av, label);

      if (p.streaming) { const t = document.createElement('span'); t.className = 'peer-tag'; t.style.color = '#fb7185'; t.textContent = 'LIVE'; chip.append(t); }
      else if (p.inVoice) {
        const icon = (p.headphones ? '🎧' : '') + (p.muted ? '🔇' : '🎙');
        if (p.id !== myId) {
          const mb = document.createElement('button');
          const lm = locallyMutedPeers.has(p.id);
          mb.className = lm ? 'mute-peer-btn muted' : 'mute-peer-btn';
          mb.textContent = lm ? '🔇' : icon;
          mb.title = lm ? `Unmute ${p.name} for you` : `Mute ${p.name} for you`;
          mb.onclick = () => {
            if (locallyMutedPeers.has(p.id)) locallyMutedPeers.delete(p.id); else locallyMutedPeers.add(p.id);
            applyVoiceOutputGain(p.id);
            renderPeers();
          };
          chip.append(mb);
        } else {
          const t = document.createElement('span'); t.className = 'peer-tag ok'; t.textContent = icon; chip.append(t);
        }
      }
      else if (p.ready) { const t = document.createElement('span'); t.className = 'peer-tag ok'; t.textContent = '✓'; chip.append(t); }
      else if (p.isHost) { const t = document.createElement('span'); t.className = 'peer-tag'; t.textContent = '★'; chip.append(t); }

      if (isHost && p.id !== myId) {
        const k = document.createElement('button'); k.className = 'kick-btn'; k.textContent = '×'; k.title = `Kick ${p.name}`;
        k.onclick = () => send({ t: 'kick', targetId: p.id });
        chip.append(k);
      }
      wrap.append(chip);
    }
    updateFileMatchBanner();
  }

  // ---------- Sync Engine ----------

  function ensureSync() {
    if (sync) return sync;
    sync = makeSync(send, () => { $('tapOverlay').hidden = false; }, {
      onStatus(info) {
        if (mode === 'stream-host' || mode === 'stream-viewer' || !info.hasState) return;
        const rtt = info.rttMs == null ? '' : `${info.rttMs}ms`;
        const drift = Math.abs(info.driftMs) < 250 ? 'in sync' : `${info.driftMs > 0 ? '+' : ''}${(info.driftMs / 1000).toFixed(1)}s`;
        setSyncPill(rtt ? `${drift} · ${rtt}` : drift, Math.abs(info.driftMs) < 1200 ? 'ok' : 'warn', true);
        const catchup = $('catchupBtn');
        if (Math.abs(info.driftMs) > 5000 && info.playing) {
          catchup.hidden = false;
          catchup.textContent = `Catch up (${fmtTime(sync.getExpectedTime())})`;
        } else {
          catchup.hidden = true;
        }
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
    clearHls();
    sync?.detach();
    $('tapOverlay').hidden = true;
    $('remoteControls').hidden = true;
    $('catchupBtn').hidden = true;
    $('resumeBanner').hidden = true;
    setStageBadge('');
    $('screen').replaceChildren();
    player = null; viewerVideoEl = null;
    prevStatsBytes = 0; prevStatsAt = 0; prevLoss = 0; prevRecv = 0; lossStrikes = 0;
  }
  function revokeObjectUrl() { if (currentObjectUrl) { URL.revokeObjectURL(currentObjectUrl); currentObjectUrl = null; } }
  function closeAllHostPCs() { for (const e of hostPCs.values()) { clearTimeout(e.discTimer); try { e.pc.close(); } catch {} } hostPCs.clear(); }
  function closeViewerPC() { clearTimeout(viewerDiscTimer); viewerDiscTimer = null; if (viewerPC) { try { viewerPC.close(); } catch {} viewerPC = null; } viewerPendingIce = []; }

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

  // ---------- Standard WebRTC Quality + Adaptive Loss Step-down ----------

  function applyVideoQuality(pc, overrideScale = null) {
    const preset = getPreset();
    for (const s of pc.getSenders()) {
      if (s.track?.kind === 'video') {
        try { if ('contentHint' in s.track) s.track.contentHint = 'motion'; } catch {}
        try {
          const p = s.getParameters();
          if (!p.encodings || !p.encodings.length) continue;
          p.encodings[0].maxBitrate = preset.maxBitrate;
          // Downscale slightly on phones so the hardware encoder never chokes at 1080p/4K.
          const scale = overrideScale || (IS_MOBILE ? Math.max(preset.scaleDown, 1.5) : preset.scaleDown);
          p.encodings[0].scaleResolutionDownBy = scale;
          p.degradationPreference = preset.degradation;
          s.setParameters(p).catch(() => {});
        } catch {}
      } else if (s.track?.kind === 'audio') {
        try { if ('contentHint' in s.track) s.track.contentHint = 'music'; } catch {}
      }
    }
  }

  function startStatsMonitor(getPC, direction) {
    clearInterval(statsTimer);
    prevStatsBytes = 0; prevStatsAt = 0; prevLoss = 0; prevRecv = 0; lossStrikes = 0;
    statsTimer = setInterval(async () => {
      const pc = getPC();
      if (!pc || pc.connectionState !== 'connected') return;
      try {
        const stats = await pc.getStats();
        let bytes = 0, width = 0, height = 0, fps = 0, lost = 0, recv = 0, fracLost = 0, limitReason = '', routeType = '';
        stats.forEach(r => {
          if (direction === 'out' && r.type === 'outbound-rtp' && r.kind === 'video') {
            bytes = r.bytesSent || 0; width = r.frameWidth || 0; height = r.frameHeight || 0; fps = Math.round(r.framesPerSecond || 0);
            if (r.qualityLimitationReason && r.qualityLimitationReason !== 'none') limitReason = r.qualityLimitationReason;
          } else if (direction === 'in' && r.type === 'inbound-rtp' && r.kind === 'video') {
            bytes = r.bytesReceived || 0; width = r.frameWidth || 0; height = r.frameHeight || 0; fps = Math.round(r.framesPerSecond || 0);
            lost = r.packetsLost || 0; recv = r.packetsReceived || 0;
          } else if (direction === 'out' && r.type === 'remote-inbound-rtp' && r.kind === 'video') {
            lost = r.packetsLost || 0;
            if (typeof r.fractionLost === 'number') fracLost = r.fractionLost;
          } else if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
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
        prevStatsBytes = bytes; prevStatsAt = now;

        // Only step down on real sustained congestion (>4% packet loss or CPU bottleneck)
        if (direction === 'out' && (fracLost > 0.04 || limitReason === 'cpu')) {
          lossStrikes++;
          if (lossStrikes >= 2) {
            lossStrikes = 0;
            if (limitReason === 'cpu') {
              for (const e of hostPCs.values()) applyVideoQuality(e.pc, 2);
              toast('Phone encoder busy — lowered resolution for smoother video');
            } else {
              const idx = QUALITY_ORDER.indexOf($('streamQuality').value);
              if (idx >= 0 && idx < QUALITY_ORDER.length - 1) {
                const lower = QUALITY_ORDER[idx + 1];
                $('streamQuality').value = lower;
                for (const e of hostPCs.values()) applyVideoQuality(e.pc);
                toast(`Network busy — stepped down to ${PRESETS[lower].label}`);
              }
            }
          }
        } else {
          lossStrikes = 0;
        }
        prevLoss = lost; prevRecv = recv;

        if (width && height) {
          const tags = [
            routeType ? `(${routeType})` : '',
            limitReason ? `· ${limitReason} limit` : '',
            fracLost > 0.01 ? `· ${Math.round(fracLost * 100)}% loss` : ''
          ].filter(Boolean).join(' ');
          lastStreamDiag = `${width}×${height}${fps ? ` @ ${fps}fps` : ''}${mbpsText}${tags ? ` ${tags}` : ''}`;
          $('streamStats').hidden = false;
          $('streamStats').textContent = `Live: ${lastStreamDiag}`;
        }
      } catch {}
    }, 2000);
  }

  // ---------- Lossless Local / Direct Link / HLS ----------

  function loadHlsLib() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsScriptPromise) return hlsScriptPromise;
    hlsScriptPromise = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
      s.onload = () => res(window.Hls); s.onerror = () => rej(new Error('Could not load HLS.js'));
      document.head.append(s);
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

    // Early incompatible container warning (MKV/AVI/WMV often lack audio/video in mobile browsers)
    if (isLocal && localFile && /\.(mkv|avi|wmv|flv)$/i.test(localFile.name)) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'Note: .mkv/.avi files often play silently or fail in mobile browsers. MP4 (H.264 + AAC) works everywhere.';
    } else {
      $('fileWarn').hidden = true;
    }

    let mediaSrc = src;
    if (localFile) { currentLocalFile = localFile; revokeObjectUrl(); currentObjectUrl = URL.createObjectURL(localFile); mediaSrc = currentObjectUrl; }
    else { currentLocalFile = null; }

    const v = document.createElement('video');
    v.controls = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    player = v; $('screen').append(v);

    v.onloadedmetadata = () => {
      onInfo?.(v);
      checkResumeBanner(currentMediaKey, v);
    };
    v.addEventListener('timeupdate', () => saveProgress(v.currentTime));
    v.addEventListener('pause', () => saveProgress(v.currentTime, true));
    v.addEventListener('ended', () => { if (!isLocal && queue.length && isHost) send({ t: 'queue-next' }); });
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
      $('fileWarn').hidden = false; $('fileWarn').textContent = msg;
      addLog(msg, null, true);
    };

    if (isHls && !v.canPlayType('application/vnd.apple.mpegurl')) {
      try {
        const Hls = await loadHlsLib();
        if (player !== v) return;
        if (Hls.isSupported()) { hlsInstance = new Hls({ enableWorker: true }); hlsInstance.loadSource(mediaSrc); hlsInstance.attachMedia(v); }
        else v.src = mediaSrc;
      } catch { v.src = mediaSrc; }
    } else { v.src = mediaSrc; v.load(); }

    if (currentSubRawVtt) applyCurrentSubtitles();
    sync.attach(v);
    updateMediaSession(label || localFile?.name || 'Watch Party');
    setStageBadge(isLocal ? 'Lossless local sync' : (isHls ? 'Synced HLS' : 'Synced link'));
    $('fileInfo').textContent = label || (isLocal ? localFile?.name || 'Local movie' : src);
    showView('active');
    updateActiveControls();
  }

  // ---------- YouTube (Gentle sync + Ad detection + Auto-Queue) ----------

  function loadYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve();
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((res, rej) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); res(); };
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => rej(new Error('Could not load YouTube player'));
      document.head.append(s);
    });
    return ytApiPromise;
  }
  const extractYouTubeId = url => /youtu\.?be/i.test(url) ? (url.match(/(?:youtu\.be\/|[?&]v=|shorts\/|live\/|embed\/)([\w-]{11})/)?.[1] || null) : null;

  async function playYouTube(videoId) {
    stopStreaming(true); closeViewerPC(); clearStage();
    mode = 'link'; currentMediaKey = `yt_${videoId}`;
    ensureSync();
    sync.configure({ hardDrift: 1.8, pausedDrift: 0.4, softDrift: 0.45, rateStep: 0.03, allowRateAdjust: true });
    sync.setSuspended(false);

    const holder = document.createElement('div'); $('screen').append(holder);
    $('fileInfo').textContent = 'YouTube video'; $('fileWarn').hidden = true;
    showView('active'); updateActiveControls();

    try { await loadYouTubeApi(); } catch (err) { addLog(err.message, null, true); return; }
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
          checkResumeBanner(currentMediaKey, fake);
          clearInterval(ytPollTimer);
          ytPollTimer = setInterval(() => {
            if (player !== fake) return;
            const ad = isAdNow(); setAd(ad); if (ad) return;
            const t = fake.currentTime, n = Date.now();
            saveProgress(t);
            const jump = t - lastTime - (playing ? ((n - lastAt) / 1000) * fake.playbackRate : 0);
            if (!document.hidden && n > quietUntil && hasPlayedOnce && Math.abs(jump) > 2.2) emit('seeked');
            lastTime = t; lastAt = n;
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
        onError: () => addLog('YouTube blocked embedding this video.', null, true)
      }
    });
  }

  function openSharedUrl(url, meta = null) {
    if (!url || (url === sharedUrl && mode === 'link')) return;
    sharedUrl = url; sync?.resetState();
    const ytId = extractYouTubeId(url);
    if (ytId) return playYouTube(ytId);
    const isDirect = /\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url);
    if (!isDirect && meta?.source === 'android') { addLog(`Friend shared a site page (${meta.title || url}). Open it inside the Watch Party APK or extension.`, null, true); return; }
    playDirectOrHls(url, /\.m3u8(\?|$|#)/i.test(url), null, false, null, meta?.title || url);
  }

  // ---------- Clean Native WebRTC Streaming + Auto ICE Restart ----------

  function sendStreamTelemetry() {
    if (mode !== 'stream-host' || !outboundVideoEl) return;
    send({ t: 'stream-status', playing: !outboundVideoEl.paused, time: outboundVideoEl.currentTime || 0, duration: Number.isFinite(outboundVideoEl.duration) ? outboundVideoEl.duration : 0, rate: outboundVideoEl.playbackRate || 1 });
  }

  async function hostCreateOffer(viewerId, iceRestart = false) {
    if (mode !== 'stream-host' || !outboundMediaStream || viewerId === myId) return;
    const prev = hostPCs.get(viewerId);
    let pc;
    if (iceRestart && prev && prev.pc.connectionState !== 'closed') {
      pc = prev.pc;
    } else {
      if (prev) { try { prev.pc.close(); } catch {} hostPCs.delete(viewerId); }
      pc = new RTCPeerConnection({ iceServers });
      hostPCs.set(viewerId, { pc, pendingIce: [], restarted: false });
      for (const track of outboundMediaStream.getTracks()) pc.addTrack(track, outboundMediaStream);
      pc.onicecandidate = e => { if (e.candidate) send({ t: 'signal', to: viewerId, data: { type: 'ice', candidate: e.candidate } }); };
      pc.onconnectionstatechange = () => {
        const entry = hostPCs.get(viewerId);
        if (pc.connectionState === 'connected') {
          if (entry) { clearTimeout(entry.discTimer); entry.discTimer = null; entry.restarted = false; }
          applyVideoQuality(pc);
          setSyncPill('Streaming live', 'live', true);
          startStatsMonitor(() => pc, 'out');
        } else if (pc.connectionState === 'disconnected' && entry && !entry.restarted) {
          // Wait 4s before restarting ICE so brief mobile blips recover without freezing!
          clearTimeout(entry.discTimer);
          entry.discTimer = setTimeout(() => {
            if (pc.connectionState === 'disconnected' && !entry.restarted) {
              entry.restarted = true;
              toast('Reconnecting stream…');
              hostCreateOffer(viewerId, true);
            }
          }, 4000);
        } else if (pc.connectionState === 'failed') {
          if (entry) clearTimeout(entry.discTimer);
          setSyncPill('P2P blocked — try Both Have File', 'bad', true);
          if (entry?.pc === pc) hostPCs.delete(viewerId);
        } else if (pc.connectionState === 'closed' && entry?.pc === pc) {
          clearTimeout(entry.discTimer);
          hostPCs.delete(viewerId);
        }
      };
    }

    try {
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await pc.setLocalDescription(offer);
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
    v.controls = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    if (typeof v.captureStream !== 'function' && typeof v.mozCaptureStream !== 'function') {
      showEmptyStage(); showView('active');
      $('fileWarn').hidden = false; $('fileWarn').textContent = 'iOS Safari cannot host captureStream(). Use Android/Desktop Chrome or "Both Have the File".';
      return;
    }

    currentLocalFile = file;
    currentMediaKey = `${file.name}_${file.size}`;
    if (/\.(mkv|avi|wmv|flv)$/i.test(file.name)) {
      $('fileWarn').hidden = false;
      $('fileWarn').textContent = 'Note: .mkv/.avi files often play silently or fail in mobile browsers. MP4 (H.264 + AAC) works everywhere.';
    }
    currentObjectUrl = URL.createObjectURL(file); v.src = currentObjectUrl;
    if (currentSubRawVtt) { player = v; applyCurrentSubtitles(); }
    $('screen').append(v); player = v; outboundVideoEl = v; mode = 'stream-host'; outboundMode = 'file';
    updateMediaSession(file.name);
    setStageBadge(`Streaming: ${file.name}`); setSyncPill('Starting stream…', 'warn', true);
    $('fileInfo').textContent = `Streaming: ${file.name}`;
    showView('active'); updateActiveControls();

    try {
      await new Promise((res, rej) => {
        if (v.readyState >= 1) return res();
        const ok = () => { clean(); res(); }, err = () => { clean(); rej(new Error('Browser cannot decode this video file. Try MP4 (H.264 + AAC).')); };
        const clean = () => { v.removeEventListener('loadedmetadata', ok); v.removeEventListener('error', err); };
        v.addEventListener('loadedmetadata', ok); v.addEventListener('error', err);
      });
    } catch (err) { $('fileWarn').hidden = false; $('fileWarn').textContent = err.message; stopStreaming(false); return; }

    checkResumeBanner(currentMediaKey, v);
    v.addEventListener('timeupdate', () => saveProgress(v.currentTime));
    v.addEventListener('pause', () => saveProgress(v.currentTime, true));

    await v.play().catch(() => {});
    const stream = typeof v.captureStream === 'function' ? v.captureStream() : v.mozCaptureStream();
    if (!stream || !stream.getTracks().length) { $('fileWarn').hidden = false; $('fileWarn').textContent = 'Press play on the video first, then retry.'; stopStreaming(false); return; }

    outboundMediaStream = stream;
    for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) v.addEventListener(ev, sendStreamTelemetry);
    v.addEventListener('playing', () => applyMovieBoost(v));
    clearInterval(statusTimer); statusTimer = setInterval(sendStreamTelemetry, 600);
    send({ t: 'stream-start', mode: 'file', title: file.name, duration: Number.isFinite(v.duration) ? v.duration : 0 });
    for (const p of peers) if (p.id !== myId) hostCreateOffer(p.id);
  }

  async function startScreenShare() {
    $('screenWarn').hidden = true;
    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) { $('screenWarn').hidden = false; $('screenWarn').textContent = 'Tab sharing is desktop-only. On mobile, use the Watch Party APK.'; return; }
    await refreshIce();
    let media;
    try { media = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 } }, audio: true }); }
    catch (err) { if (err?.name !== 'NotAllowedError') { $('screenWarn').hidden = false; $('screenWarn').textContent = err.message; } return; }

    stopStreaming(true); closeViewerPC(); clearStage(); sharedUrl = null;
    outboundMediaStream = media; outboundMode = 'screen'; mode = 'stream-host';
    const v = document.createElement('video'); v.srcObject = media; v.muted = true; v.playsInline = true; v.autoplay = true;
    $('screen').append(v); player = v; outboundVideoEl = v; v.play().catch(() => {});
    const vt = media.getVideoTracks()[0], title = vt?.label || 'Shared Tab';
    if (!media.getAudioTracks().length) toast('Tip: check "Also share tab audio" for sound.');
    vt?.addEventListener('ended', () => { if (mode === 'stream-host' && outboundMode === 'screen') stopStreaming(true); });
    setStageBadge(`Sharing: ${title}`); setSyncPill('Live share', 'live', true); $('fileInfo').textContent = `Sharing: ${title}`;
    showView('active'); updateActiveControls();
    send({ t: 'stream-start', mode: 'screen', title, duration: 0 });
    for (const p of peers) if (p.id !== myId) hostCreateOffer(p.id);
  }

  function prepareViewerStage(info) {
    if (!info || info.hostId === myId) return;
    if (mode === 'stream-host') stopStreaming(false);
    clearStage(); sharedUrl = null; mode = 'stream-viewer'; activeStream = info;
    viewerTelemetry = { playing: false, time: 0, duration: info.duration || 0, rate: 1, at: Date.now() };
    const v = document.createElement('video');
    v.playsInline = true; v.autoplay = true; v.volume = Number($('rVol').value) || 1; v.muted = false;
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    $('screen').append(v); viewerVideoEl = v; player = v;
    updateMediaSession(info.title);
    setStageBadge(`🔴 ${info.hostName}: ${info.title}`); setSyncPill('Connecting…', 'warn', true);
    $('fileInfo').textContent = `Watching ${info.hostName}'s stream`;
    $('remoteControls').hidden = false;
    $('remoteSeekRow').hidden = !info.canSeek; $('remotePlayControls').hidden = !info.canSeek;
    $('rMute').textContent = 'Mute';
    showView('active'); updateActiveControls();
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
      closeViewerPC();
      pc = new RTCPeerConnection({ iceServers });
      viewerPC = pc;
      const inbound = new MediaStream();
      pc.ontrack = e => {
        // Deep 1.2s shock-absorber buffer for smooth, jitter-free movie playback over Wi-Fi/4G.
        try {
          if (e.receiver && 'jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 1200;
          if (e.receiver && 'playoutDelayHint' in e.receiver) e.receiver.playoutDelayHint = 1.0;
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
          clearTimeout(viewerDiscTimer); viewerDiscTimer = null;
          setSyncPill('Live P2P', 'live', true);
          startStatsMonitor(() => viewerPC, 'in');
        } else if (pc.connectionState === 'connecting') {
          setSyncPill('Connecting…', 'warn', true);
        } else if (pc.connectionState === 'disconnected') {
          clearTimeout(viewerDiscTimer);
          viewerDiscTimer = setTimeout(() => {
            if (pc === viewerPC && pc.connectionState === 'disconnected') {
              send({ t: 'stream-request', iceRestart: true });
            }
          }, 4000);
        } else if (pc.connectionState === 'failed') {
          clearTimeout(viewerDiscTimer); viewerDiscTimer = null;
          setSyncPill('Stream blocked — tap Retry', 'bad', true);
        }
      };
    }

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      while (viewerPendingIce.length) await pc.addIceCandidate(viewerPendingIce.shift()).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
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

  // ---------- Voice Chat Studio (48kHz + 96kbps Opus + Noise Gate + Compressor + 300% Boost) ----------

  function applyMicEnabled() {
    if (!voiceStream) return;
    const pttOn = $('pttMode').checked;
    const shouldTransmit = !voiceMuted && !voiceDeafened && (!pttOn || pttActive);
    for (const t of voiceStream.getAudioTracks()) t.enabled = shouldTransmit;
    if (micGainNode && audioCtx) {
      const target = shouldTransmit && micGateOpen ? myMicGainVal : 0;
      micGainNode.gain.setTargetAtTime(target, audioCtx.currentTime, 0.025);
    }
    $('voiceMuteBtn').textContent = voiceMuted ? 'Unmute' : 'Mute';
    $('voiceMuteBtn').classList.toggle('active', voiceMuted);
    $('voiceDeafenBtn').textContent = voiceDeafened ? 'Undeafen' : 'Deafen';
    $('voiceDeafenBtn').classList.toggle('active', voiceDeafened);
  }

  function boostVoiceSenderBitrate(pc) {
    try {
      for (const s of pc.getSenders()) {
        if (s.track?.kind !== 'audio') continue;
        const p = s.getParameters();
        if (!p.encodings || !p.encodings.length) continue;
        p.encodings[0].maxBitrate = 96000; // 3x sharper than default 32 kbps speech
        s.setParameters(p).catch(() => {});
      }
    } catch {}
  }

  function startVadLoop() {
    clearInterval(vadTimer);
    vadTimer = setInterval(() => {
      if (!inVoice) return;
      let someoneElseTalking = false;
      activeSpeakers.clear();
      try {
        const ctx = ensureAudioCtx();
        if (!ctx) return;

        // Local mic level meter + software Noise Gate
        if (micAnalyser && micBuf) {
          micAnalyser.getByteFrequencyData(micBuf);
          let sum = 0; for (let i = 0; i < micBuf.length; i++) sum += micBuf[i];
          const avg = sum / micBuf.length;
          const pct = Math.min(100, Math.round((avg / 40) * 100));
          $('micMeterFill').style.width = `${pct}%`;
          const openNow = avg >= myMicGateVal;
          micGateOpen = openNow;
          const pttOn = $('pttMode').checked;
          if (!voiceMuted && !voiceDeafened && (!pttOn || pttActive)) {
            if (micGainNode) micGainNode.gain.setTargetAtTime(openNow ? myMicGainVal : 0, ctx.currentTime, 0.03);
            if (openNow && avg > 14) activeSpeakers.add(myId);
          }
          $('micMeterFill').style.background = openNow ? 'var(--good)' : 'var(--muted)';
        }

        // Remote friend VAD (triggers smooth movie auto-ducking & avatar glow!)
        for (const [pid, e] of voicePCs.entries()) {
          if (e.analyser && e.buf && !locallyMutedPeers.has(pid) && !voiceDeafened) {
            e.analyser.getByteFrequencyData(e.buf);
            let sum = 0; for (let i = 0; i < e.buf.length; i++) sum += e.buf[i];
            const avg = sum / e.buf.length;
            if (avg > 16) { activeSpeakers.add(pid); someoneElseTalking = true; }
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
    try { e.pc.close(); } catch {}
    e.audioEl?.remove();
    voicePCs.delete(id);
    renderPerPeerVols();
  }

  function stopMicTest() {
    micTestActive = false;
    if (micTestGain) {
      try { micTestGain.disconnect(); } catch {}
      micTestGain = null;
    }
    const btn = $('micTestBtn');
    if (btn) { btn.textContent = 'Test Mic (Self-Hear)'; btn.classList.remove('active'); }
  }

  function leaveVoice() {
    if (!inVoice && !voiceStream && !rawMicStream) return;
    stopMicTest();
    inVoice = false; voiceMuted = false; voiceDeafened = false; pttActive = false; isDuckingNow = false; activeSpeakers.clear();
    clearInterval(vadTimer); updateEffectiveGain();
    for (const id of [...voicePCs.keys()]) closeVoicePeer(id);
    try { micFxRingOsc?.stop(); } catch {}
    for (const node of [micSrcNode, micFxFilter, micFxLow, micFxHigh, micFxDry, micFxWet, micFxRingOsc, micFxRingGain, micGainNode, micAnalyser, micDestNode]) {
      try { node?.disconnect(); } catch {}
    }
    for (const s of [rawMicStream, voiceStream]) {
      if (s) for (const t of s.getTracks()) { try { t.stop(); } catch {} }
    }
    rawMicStream = null; voiceStream = null; micSrcNode = null;
    micFxFilter = null; micFxLow = null; micFxHigh = null; micFxDry = null; micFxWet = null;
    micFxRingOsc = null; micFxRingGain = null;
    micGainNode = null; micGateGain = null; micDestNode = null; micAnalyser = null; micBuf = null;
    $('micMeterFill').style.width = '0%';
    send({ t: 'voice-state', inVoice: false, muted: false });
    $('voiceJoinBtn').textContent = '🎙 Join Voice'; $('voiceJoinBtn').classList.add('primary'); $('voiceJoinBtn').classList.remove('danger');
    $('voiceMuteBtn').hidden = true; $('voiceDeafenBtn').hidden = true; $('hpBtn').hidden = true; $('pttBtn').hidden = true;
    updateSpeakingIndicators();
    renderPerPeerVols();
  }

  async function toggleVoice() {
    if (inVoice) return leaveVoice();
    if (!navigator.mediaDevices?.getUserMedia) return toast('Microphone requires HTTPS (or localhost).');
    await refreshIce();
    try {
      rawMicStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: 48000,
          channelCount: 1,
          echoCancellation: !!$('optEcho')?.checked,
          noiseSuppression: !!$('optNoise')?.checked,
          autoGainControl: !!$('optAgc')?.checked
        }
      });
    } catch (err) {
      toast(err?.name === 'NotAllowedError' ? 'Mic permission denied.' : `Mic error: ${err.message}`);
      return;
    }

    // Build processed mic transmit chain: highpass -> FX (incl. real robot ring-mod) -> compressor -> gain/gate -> WebRTC
    const ctx = ensureAudioCtx();
    if (ctx) {
      try {
        micSrcNode = ctx.createMediaStreamSource(rawMicStream);
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 80;
        micFxFilter = ctx.createBiquadFilter(); micFxFilter.type = 'allpass';
        micFxLow = ctx.createBiquadFilter(); micFxLow.type = 'lowshelf'; micFxLow.frequency.value = 260; micFxLow.gain.value = 0;
        micFxHigh = ctx.createBiquadFilter(); micFxHigh.type = 'highshelf'; micFxHigh.frequency.value = 1800; micFxHigh.gain.value = 0;

        // Dry/wet parallel path for true AM ring-modulation "Sci-Fi Robot" voice FX.
        micFxDry = ctx.createGain(); micFxDry.gain.value = 1;
        micFxWet = ctx.createGain(); micFxWet.gain.value = 0;
        const ringCarrier = ctx.createGain(); ringCarrier.gain.value = 0;
        micFxRingOsc = ctx.createOscillator(); micFxRingOsc.type = 'sine'; micFxRingOsc.frequency.value = 55;
        micFxRingGain = ctx.createGain(); micFxRingGain.gain.value = 0;
        micFxRingOsc.connect(micFxRingGain);
        micFxRingGain.connect(ringCarrier.gain);
        micFxRingOsc.start();

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -22; comp.ratio.value = 3.5; comp.knee.value = 20; comp.attack.value = 0.006; comp.release.value = 0.15;
        micGainNode = ctx.createGain(); micGainNode.gain.value = myMicGainVal;
        micAnalyser = ctx.createAnalyser(); micAnalyser.fftSize = 256;
        micBuf = new Uint8Array(micAnalyser.frequencyBinCount);
        micDestNode = ctx.createMediaStreamDestination();

        micSrcNode.connect(hp);
        hp.connect(micFxFilter);
        micFxFilter.connect(micFxLow);
        micFxLow.connect(micFxHigh);
        micFxHigh.connect(micFxDry);
        micFxHigh.connect(ringCarrier);
        ringCarrier.connect(micFxWet);
        micFxDry.connect(comp);
        micFxWet.connect(comp);
        comp.connect(micAnalyser);
        comp.connect(micGainNode);
        micGainNode.connect(micDestNode);
        applyVoiceFx($('voiceFx')?.value || 'normal');
        voiceStream = micDestNode.stream;
      } catch {
        voiceStream = rawMicStream;
      }
    } else {
      voiceStream = rawMicStream;
    }

    inVoice = true; voiceMuted = false; voiceDeafened = false; pttActive = false;
    $('voiceJoinBtn').textContent = 'Leave Voice'; $('voiceJoinBtn').classList.remove('primary'); $('voiceJoinBtn').classList.add('danger');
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
    const audioEl = document.createElement('audio'); audioEl.autoplay = true; audioEl.playsInline = true;
    $('audioSink').append(audioEl);
    const entry = { pc, pendingIce: [], audioEl, gainNode: null, analyser: null, buf: null };
    voicePCs.set(targetId, entry);

    for (const t of voiceStream.getTracks()) pc.addTrack(t, voiceStream);

    pc.ontrack = e => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      audioEl.srcObject = stream;
      audioEl.play().catch(() => {});

      // Route friend's voice through clarity EQ + compressor + 300% boost!
      const ctx = ensureAudioCtx();
      if (ctx) {
        try {
          const src = ctx.createMediaStreamSource(stream);
          const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 85;
          const clarity = ctx.createBiquadFilter(); clarity.type = 'peaking'; clarity.frequency.value = 2800; clarity.Q.value = 1; clarity.gain.value = 3;
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -24; comp.ratio.value = 4; comp.knee.value = 24; comp.attack.value = 0.008; comp.release.value = 0.16;
          const an = ctx.createAnalyser(); an.fftSize = 256;
          const gainNode = ctx.createGain(); gainNode.gain.value = voiceMasterGain;
          src.connect(hp); hp.connect(clarity); clarity.connect(comp); comp.connect(an); comp.connect(gainNode); gainNode.connect(ctx.destination);
          entry.gainNode = gainNode; entry.analyser = an; entry.buf = new Uint8Array(an.frequencyBinCount);
          audioEl.muted = true; // Avoid double playback!
        } catch {}
      }
      applyVoiceOutputGain(targetId);
      renderPerPeerVols();
    };

    pc.onicecandidate = e => { if (e.candidate) send({ t: 'voice-signal', to: targetId, data: { type: 'ice', candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') boostVoiceSenderBitrate(pc);
      else if (['failed', 'closed'].includes(pc.connectionState) && voicePCs.get(targetId)?.pc === pc) closeVoicePeer(targetId);
    };
    if (offerer) {
      try {
        const o = await pc.createOffer();
        await pc.setLocalDescription(o);
        send({ t: 'voice-signal', to: targetId, data: { type: 'offer', sdp: pc.localDescription } });
      } catch {}
    }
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

  function closeXfer(hideBanner = false) {
    if (xferDC) { xferDC.onmessage = xferDC.onopen = xferDC.onerror = xferDC.onclose = null; try { xferDC.close(); } catch {} xferDC = null; }
    if (xferPC) { xferPC.onicecandidate = xferPC.ondatachannel = xferPC.onconnectionstatechange = null; try { xferPC.close(); } catch {} xferPC = null; }
    xferPeerId = null;
    xferPendingIce = [];
    xferRecvChunks = [];
    xferRecvMeta = null;
    xferRecvBytes = 0;
    if (hideBanner) {
      $('xferBanner').hidden = true;
      $('xferBarWrap').hidden = true;
      $('xferCancelBtn').hidden = true;
      $('xferAcceptBtn').hidden = true;
      $('xferPlayBtn').hidden = true;
      $('xferSaveBtn').hidden = true;
    }
  }

  async function startFileTransferTo(targetPeerId) {
    const file = offeredFile || currentLocalFile;
    if (!file) return toast('Load a local movie first.');
    closeXfer();
    await refreshIce();
    xferPeerId = targetPeerId;
    const pc = new RTCPeerConnection({ iceServers });
    xferPC = pc;
    const dc = pc.createDataChannel('wp-file', { ordered: true });
    xferDC = dc;
    dc.bufferedAmountLowThreshold = 256 * 1024;

    pc.onicecandidate = e => { if (e.candidate) send({ t: 'xfer-signal', to: targetPeerId, data: { type: 'ice', candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => {
      if (pc !== xferPC) return;
      if (pc.connectionState === 'failed') {
        $('xferText').textContent = 'P2P transfer failed (network blocked).';
        $('xferCancelBtn').hidden = true;
        closeXfer(false);
      }
    };
    dc.onerror = () => {
      if (dc !== xferDC) return;
      $('xferText').textContent = 'Transfer connection interrupted.';
      $('xferCancelBtn').hidden = true;
    };
    dc.onclose = () => {
      if (dc !== xferDC) return;
      $('xferCancelBtn').hidden = true;
    };
    dc.onopen = async () => {
      try {
        dc.send(JSON.stringify({ meta: true, name: file.name, size: file.size, mime: file.type || 'video/mp4' }));
      } catch {
        return;
      }
      $('xferBanner').hidden = false; $('xferBarWrap').hidden = false; $('xferCancelBtn').hidden = false;
      $('xferAcceptBtn').hidden = true; $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true;
      const CHUNK = 65536;
      let offset = 0;
      const startTs = Date.now();
      try {
        while (offset < file.size && dc === xferDC && dc.readyState === 'open') {
          if (dc.bufferedAmount > 2 * 1024 * 1024) {
            await new Promise(r => { dc.onbufferedamountlow = () => { dc.onbufferedamountlow = null; r(); }; setTimeout(r, 80); });
          }
          if (dc !== xferDC || dc.readyState !== 'open') break;
          const slice = await file.slice(offset, offset + CHUNK).arrayBuffer();
          dc.send(slice);
          offset += slice.byteLength;
          const pct = Math.min(100, Math.round((offset / file.size) * 100));
          const mbps = ((offset * 8) / Math.max(0.2, (Date.now() - startTs) / 1000) / 1e6).toFixed(1);
          $('xferText').textContent = `Sending "${file.name}": ${pct}% (${mbps} Mbps)`;
          $('xferBarFill').style.width = `${pct}%`;
        }
        if (offset >= file.size) {
          $('xferText').textContent = `Sent "${file.name}" (100% lossless!)`;
          $('xferCancelBtn').hidden = true;
        }
      } catch {
        $('xferText').textContent = 'Transfer stopped.';
        $('xferCancelBtn').hidden = true;
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ t: 'xfer-signal', to: targetPeerId, data: { type: 'offer', sdp: pc.localDescription } });
  }

  async function handleXferSignal(msg) {
    const { from, data } = msg; if (!from || !data) return;
    if (data.type === 'offer') {
      closeXfer(); await refreshIce();
      xferPeerId = from; xferRecvChunks = []; xferRecvBytes = 0; xferRecvMeta = null;
      const pc = new RTCPeerConnection({ iceServers }); xferPC = pc;
      pc.onicecandidate = e => { if (e.candidate) send({ t: 'xfer-signal', to: from, data: { type: 'ice', candidate: e.candidate } }); };
      pc.onconnectionstatechange = () => {
        if (pc !== xferPC) return;
        if (pc.connectionState === 'failed') {
          $('xferText').textContent = 'P2P transfer failed (network blocked).';
          $('xferCancelBtn').hidden = true;
          closeXfer(false);
        }
      };
      pc.ondatachannel = ev => {
        const dc = ev.channel; xferDC = dc; dc.binaryType = 'arraybuffer';
        dc.onerror = () => { if (dc === xferDC) { $('xferText').textContent = 'Transfer connection interrupted.'; $('xferCancelBtn').hidden = true; } };
        dc.onmessage = m => {
          if (typeof m.data === 'string') {
            let parsed;
            try { parsed = JSON.parse(m.data); } catch { return; }
            if (parsed?.meta) {
              xferRecvMeta = parsed;
              $('xferBanner').hidden = false; $('xferBarWrap').hidden = false; $('xferCancelBtn').hidden = false;
              $('xferAcceptBtn').hidden = true; $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true;
            }
            return;
          }
          xferRecvChunks.push(m.data);
          xferRecvBytes += m.data.byteLength;
          if (xferRecvMeta?.size) {
            const pct = Math.min(100, Math.round((xferRecvBytes / xferRecvMeta.size) * 100));
            $('xferText').textContent = `Receiving "${xferRecvMeta.name}": ${pct}%`;
            $('xferBarFill').style.width = `${pct}%`;
            if (xferRecvBytes >= xferRecvMeta.size) {
              const blob = new Blob(xferRecvChunks, { type: xferRecvMeta.mime || 'video/mp4' });
              const fileObj = new File([blob], xferRecvMeta.name || 'movie.mp4', { type: blob.type });
              xferRecvChunks = [];
              if (xferResultBlobUrl) URL.revokeObjectURL(xferResultBlobUrl);
              xferResultBlobUrl = URL.createObjectURL(blob);
              $('xferText').textContent = `Received "${fileObj.name}" (lossless!)`;
              $('xferCancelBtn').hidden = true;
              $('xferPlayBtn').hidden = false; $('xferSaveBtn').hidden = false;
              $('xferPlayBtn').onclick = () => {
                playDirectOrHls(null, false, v => {
                  const d = Number.isFinite(v.duration) ? v.duration : 0;
                  send({ t: 'file-info', duration: d });
                }, true, fileObj, fileObj.name);
              };
              $('xferSaveBtn').onclick = () => {
                const a = document.createElement('a'); a.href = xferResultBlobUrl; a.download = fileObj.name; a.click();
              };
            }
          }
        };
      };
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      while (xferPendingIce.length) await pc.addIceCandidate(xferPendingIce.shift()).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send({ t: 'xfer-signal', to: from, data: { type: 'answer', sdp: pc.localDescription } });
    } else if (data.type === 'answer' && xferPC) {
      await xferPC.setRemoteDescription(new RTCSessionDescription(data.sdp)).catch(() => {});
      while (xferPendingIce.length) await xferPC.addIceCandidate(xferPendingIce.shift()).catch(() => {});
    } else if (data.type === 'ice' && data.candidate) {
      const c = new RTCIceCandidate(data.candidate);
      if (xferPC?.remoteDescription) await xferPC.addIceCandidate(c).catch(() => {});
      else xferPendingIce.push(c);
    }
  }

  // Fun movie-night features state
  const BINGO_TROPES = [
    'Jump scare', 'Plot twist', 'Slow-mo walk',
    'Phone dies', 'Villain speech', 'Someone cries',
    'Car chase', 'Fake-out death', 'Happy ending'
  ];
  let bingoState = Array(9).fill(false);
  const predEls = new Map();
  let intermissionTimer = null, ambilightTimer = null;
  let micFxFilter = null, micFxLow = null, micFxHigh = null, micFxDry = null, micFxWet = null, micFxRingOsc = null, micFxRingGain = null;

  function spawnConfetti() {
    const layer = $('confettiLayer'); if (!layer) return;
    const colors = ['#f5c451', '#2dd4a0', '#f43f5e', '#60a5fa', '#c084fc'];
    for (let i = 0; i < 28; i++) {
      const p = document.createElement('span'); p.className = 'confetti-piece';
      p.style.left = `${Math.random() * 100}%`;
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = `${Math.random() * 0.4}s`;
      p.style.animationDuration = `${1.4 + Math.random() * 0.8}s`;
      layer.append(p);
      setTimeout(() => p.remove(), 2500);
    }
  }

  function playSynthSfx(name) {
    if ($('sfxMute')?.checked) return;
    const ctx = ensureAudioCtx(); if (!ctx) return;
    const now = ctx.currentTime;
    const playTone = (freq, start, dur, type = 'triangle', vol = 0.16) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, now + start);
      g.gain.setValueAtTime(vol, now + start);
      g.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(now + start); o.stop(now + start + dur + 0.02);
    };
    if (name === 'dun') {
      playTone(146.8, 0, 0.35, 'sawtooth', 0.14);
      playTone(138.6, 0.32, 0.35, 'sawtooth', 0.14);
      playTone(98.0, 0.65, 0.9, 'sawtooth', 0.18);
    } else if (name === 'rimshot') {
      playTone(220, 0, 0.09, 'square', 0.1);
      playTone(150, 0.16, 0.11, 'triangle', 0.16);
      playTone(900, 0.34, 0.35, 'sawtooth', 0.03);
    } else if (name === 'pop') {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.setValueAtTime(180, now); o.frequency.exponentialRampToValueAtTime(720, now + 0.08);
      g.gain.setValueAtTime(0.22, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      o.connect(g); g.connect(ctx.destination); o.start(now); o.stop(now + 0.1);
    } else if (name === 'cheer') {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, i * 0.07, 0.45, 'triangle', 0.1));
    }
  }

  function applyIntermission(until, byName = '') {
    clearInterval(intermissionTimer);
    const ov = $('intermissionOverlay');
    if (!until || until <= Date.now()) { ov.hidden = true; return; }
    ov.hidden = false;
    $('intermissionBy').textContent = byName ? `Started by ${byName}` : '';
    if (player && !player.paused) player.pause?.();
    const tick = () => {
      const leftSec = Math.ceil((until - Date.now()) / 1000);
      if (leftSec <= 0) { clearInterval(intermissionTimer); ov.hidden = true; toast('Snack break over!'); return; }
      $('intermissionClock').textContent = fmtTime(leftSec);
    };
    tick();
    intermissionTimer = setInterval(tick, 500);
  }

  function renderPrediction(pred) {
    if (!pred?.id) return;
    let card = predEls.get(pred.id);
    if (!card) { card = document.createElement('div'); card.className = 'pred-card'; predEls.set(pred.id, card); $('log').append(card); $('log').scrollTop = $('log').scrollHeight; }
    card.replaceChildren();
    const head = document.createElement('div'); head.className = 'panel-head';
    const title = document.createElement('strong'); title.textContent = `🔮 ${pred.by}'s prediction`;
    head.append(title);
    if (!pred.revealed) {
      const rev = document.createElement('button'); rev.className = 'small ghost'; rev.textContent = 'Reveal';
      rev.onclick = () => send({ t: 'prediction-reveal', id: pred.id });
      head.append(rev);
    }
    const body = document.createElement('div');
    body.className = pred.revealed ? 'pred-text' : 'pred-text blurred';
    body.textContent = pred.text;
    if (!pred.revealed) body.onclick = () => send({ t: 'prediction-reveal', id: pred.id });
    card.append(head, body);
  }

  function hasBingoLine(arr) {
    const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
    return lines.some(([a,b,c]) => arr[a] && arr[b] && arr[c]);
  }
  function renderBingo() {
    const grid = $('bingoGrid'); if (!grid) return;
    grid.replaceChildren();
    BINGO_TROPES.forEach((label, idx) => {
      const b = document.createElement('button');
      b.className = bingoState[idx] ? 'bingo-cell hit' : 'bingo-cell';
      b.textContent = label;
      b.onclick = () => send({ t: 'bingo-toggle', idx });
      grid.append(b);
    });
  }

  function takeSnapshot() {
    const v = player instanceof HTMLVideoElement ? player : viewerVideoEl;
    if (!v || !v.videoWidth) return toast('Play a local or streamed video first (YouTube blocks screenshots).');
    try {
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0, c.width, c.height);
      const barH = Math.max(36, Math.round(c.height * 0.065));
      g.fillStyle = 'rgba(11,13,18,0.82)'; g.fillRect(0, c.height - barH, c.width, barH);
      g.fillStyle = '#f5c451'; g.font = `700 ${Math.round(barH * 0.45)}px system-ui, sans-serif`;
      g.fillText(`Watch Party · Room ${roomCode} · ${fmtTime(v.currentTime || 0)}`, 18, c.height - Math.round(barH * 0.32));
      const a = document.createElement('a'); a.download = `watchparty-${roomCode}-${Math.round(v.currentTime || 0)}s.png`; a.href = c.toDataURL('image/png'); a.click();
      toast('Snapshot saved!');
    } catch { toast('Cannot capture cross-origin video frames.'); }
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
    if (preset === 'radio') {
      micFxFilter.type = 'bandpass'; micFxFilter.frequency.setTargetAtTime(1400, now, 0.05); micFxFilter.Q.setTargetAtTime(2.5, now, 0.05);
    } else if (preset === 'deep') {
      micFxLow.gain.setTargetAtTime(11, now, 0.05); micFxHigh.gain.setTargetAtTime(-8, now, 0.05);
    } else if (preset === 'bright') {
      micFxLow.gain.setTargetAtTime(-10, now, 0.05); micFxHigh.gain.setTargetAtTime(10, now, 0.05);
    } else if (preset === 'robot' && micFxDry && micFxWet && micFxRingGain) {
      micFxDry.gain.setTargetAtTime(0.18, now, 0.04);
      micFxWet.gain.setTargetAtTime(0.95, now, 0.04);
      micFxRingGain.gain.setTargetAtTime(1.0, now, 0.04);
    }
  }

  function updateDiagBox() {
    const box = $('diagBox');
    if (!box || box.hidden) return;
    const st = sync?.getStatus?.() || {};
    const wsState = ws ? ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][ws.readyState] || '?' : 'NONE';
    const lines = [
      `WS: ${wsState} · Room: ${roomCode || '-'} · Peers: ${peers.length}`,
      `Sync: mode=${mode} seq=${st.seq || 0} rtt=${st.rttMs ?? '-'}ms offset=${st.offsetMs ?? 0}ms`,
      `Stream: ${lastStreamDiag || (mode.startsWith('stream') ? 'negotiating…' : 'inactive')}`,
      `Voice: ${inVoice ? `active (${voicePCs.size} peers, fx=${$('voiceFx')?.value || 'normal'})` : 'off'}`,
      `Audio: preset=${$('audioPreset')?.value || 'loud'} boost=${Math.round(movieGainLevel * 100)}% eq=${$('vocalEq')?.checked ? 'on' : 'off'}`
    ];
    box.textContent = lines.join('\n');
  }

  function toggleAmbilight() {
    const btn = $('ambilightBtn');
    if (ambilightTimer) {
      clearInterval(ambilightTimer); ambilightTimer = null;
      $('screenWrap').style.boxShadow = '';
      btn.classList.remove('active');
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return toast('Reduced motion is enabled.');
    btn.classList.add('active');
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const g = c.getContext('2d', { willReadFrequently: true });
    ambilightTimer = setInterval(() => {
      const v = player instanceof HTMLVideoElement ? player : viewerVideoEl;
      if (!v || v.paused || !v.videoWidth) return;
      try {
        g.drawImage(v, 0, 0, 8, 8);
        const d = g.getImageData(0, 0, 8, 8).data;
        let r = 0, gr = 0, b = 0, n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i+1]; b += d[i+2]; }
        $('screenWrap').style.boxShadow = `0 0 42px rgba(${Math.round(r/n)},${Math.round(gr/n)},${Math.round(b/n)},0.45)`;
      } catch {}
    }, 1000);
  }

  // ---------- WebSocket Connection ----------

  function connect() {
    if (intentionallyLeft) return;
    clearTimeout(reconnectTimer);
    if (ws) { const old = ws; ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch {} }
    setConn('warn', 'Connecting…');
    clearTimeout(wakeTimer);
    wakeTimer = setTimeout(() => { $('wakeBanner').hidden = false; }, 3500);
    const localWs = new WebSocket(location.origin.replace(/^http/, 'ws'));
    ws = localWs;

    localWs.onopen = () => {
      if (localWs !== ws || intentionallyLeft) return;
      clearTimeout(wakeTimer); $('wakeBanner').hidden = true;
      reconnectAttempts = 0; setConn('ok', 'Connected');
      send({ t: 'join', room: roomCode, name: myName, kind: 'web', clientId: CLIENT_ID, password: roomPassword });
      ensureSync().ping();
    };
    localWs.onmessage = e => {
      if (localWs !== ws || intentionallyLeft) return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      switch (m.t) {
        case 'join-error':
          leaveRoom(); $('lobbyError').hidden = false; $('lobbyError').textContent = m.message || 'Could not join room.'; break;
        case 'kicked':
          leaveRoom(); $('lobbyError').hidden = false; $('lobbyError').textContent = `Removed from room by ${m.byName || 'host'}.`; break;
        case 'welcome':
          myId = m.id; peers = m.peers || []; roomSettings = m.settings || roomSettings; queue = m.queue || [];
          watchlist = m.watchlist || [];
          if (Array.isArray(m.bingo)) bingoState = m.bingo;
          if (m.nights) $('nightBadge').textContent = `Night #${m.nights}`;
          if (m.intermissionUntil) applyIntermission(m.intermissionUntil);
          activeStream = m.stream || null;
          if (m.subtitle?.vtt) { currentSubRawVtt = m.subtitle.vtt; currentSubName = m.subtitle.name || 'Subtitles'; subOffsetSec = 0; }
          renderPeers(); renderQueue(); renderWatchlist(); renderBingo();
          if (Array.isArray(m.chatHistory) && m.chatHistory.length && !$('log').children.length) {
            for (const c of m.chatHistory) addLog(c.text, c.name, false, c.name === myName, c.at, c.timestamp, true);
          }
          if (Array.isArray(m.polls)) { for (const p of m.polls) renderPoll(p); }
          if (Array.isArray(m.predictions)) { for (const p of m.predictions) renderPrediction(p); }
          if (activeStream && activeStream.hostId !== myId) { if (mode !== 'stream-viewer' || !viewerPC) { prepareViewerStage(activeStream); send({ t: 'stream-request' }); } }
          else if (m.video) openSharedUrl(m.video, m.videoMeta);
          if (m.state) sync?.receive(m.state);
          break;
        case 'intermission': applyIntermission(m.until, m.byName); break;
        case 'sfx': playSynthSfx(m.name); showHud(`🔊 ${m.byName}: ${m.name}`); break;
        case 'prediction': renderPrediction(m.prediction); break;
        case 'bingo':
          if (Array.isArray(m.bingo)) {
            const hadLine = hasBingoLine(bingoState);
            bingoState = m.bingo; renderBingo();
            if (!hadLine && hasBingoLine(bingoState)) { spawnConfetti(); playSynthSfx('cheer'); toast('🎉 BINGO!!'); }
          }
          break;
        case 'nights': $('nightBadge').textContent = `Night #${m.nights}`; spawnConfetti(); break;
        case 'peers':
          peers = m.peers || []; if (m.settings) roomSettings = m.settings; if (m.stream) activeStream = m.stream; renderPeers(); break;
        case 'queue': queue = m.queue || []; renderQueue(); break;
        case 'watchlist': watchlist = m.watchlist || []; renderWatchlist(); break;
        case 'poll': renderPoll(m.poll); break;
        case 'file-offer':
          pendingFileOffer = m;
          $('xferBanner').hidden = false; $('xferBarWrap').hidden = true;
          $('xferPlayBtn').hidden = true; $('xferSaveBtn').hidden = true;
          $('xferAcceptBtn').hidden = false;
          const mb = ((m.size || 0) / (1024 * 1024)).toFixed(0);
          $('xferText').textContent = `${m.byName} wants to send "${m.name}" (${mb} MB lossless)`;
          $('xferAcceptBtn').onclick = () => {
            $('xferAcceptBtn').hidden = true;
            $('xferText').textContent = 'Connecting P2P transfer…';
            send({ t: 'file-accept', to: m.from });
          };
          showView('active');
          break;
        case 'file-accept':
          if (m.from) startFileTransferTo(m.from).catch(err => toast(`Transfer failed: ${err.message}`));
          break;
        case 'xfer-signal':
          handleXferSignal(m).catch(err => toast(`Transfer error: ${err.message}`));
          break;
        case 'subtitle':
          if (m.vtt && m.from !== myId) {
            currentSubRawVtt = m.vtt; currentSubName = m.name || 'Subtitles'; subOffsetSec = 0;
            applyCurrentSubtitles(); toast(`Received subtitles: ${currentSubName}`);
          }
          break;
        case 'countdown': runCountdown(m.startAt); spawnConfetti(); break;
        case 'chat-clear':
          $('log').replaceChildren(); pollEls.clear(); predEls.clear(); $('unreadBadge').hidden = true;
          addLog(`Chat cleared by ${m.byName || 'host'}.`, null, true);
          break;
        case 'chat': addLog(m.text, m.name, !!m.system || m.name === '•', m.from && m.from === myId, m.at, m.timestamp); break;
        case 'video': activeStream = null; if (m.by && m.from !== myId) addLog(`${m.by} loaded a link`, null, true); openSharedUrl(m.url, m.meta); break;
        case 'video-clear': sharedUrl = null; break;
        case 'stream-start': activeStream = m.stream; if (activeStream && activeStream.hostId !== myId) { prepareViewerStage(activeStream); send({ t: 'stream-request' }); } break;
        case 'stream-stop': activeStream = null; if (mode === 'stream-viewer') { closeViewerPC(); showEmptyStage(); if (m.reason) toast(m.reason); } break;
        case 'stream-status': if (mode === 'stream-viewer' && activeStream?.hostId === m.hostId) { viewerTelemetry = { playing: !!m.playing, time: m.time || 0, duration: m.duration || viewerTelemetry.duration || 0, rate: m.rate || 1, at: Date.now() }; updateViewerUI(); } break;
        case 'stream-request': if (mode === 'stream-host' && m.from) hostCreateOffer(m.from, !!m.iceRestart); break;
        case 'host-ctl': applyHostCtl(m); break;
        case 'signal': handleSignal(m); break;
        case 'voice-joined': if (inVoice && m.from && m.from !== myId) maybeVoicePC(m.from, myId < m.from); addLog(`${m.byName || 'Friend'} joined voice`, null, true); break;
        case 'voice-left': if (m.from) closeVoicePeer(m.from); break;
        case 'voice-signal': handleVoiceSignal(m); break;
        case 'peer-status':
          if (m.status === 'ad') {
            if (m.active) { showHud(`📢 ${m.byName || 'Friend'} has an ad`); if ($('autoPauseAd')?.checked && player && !player.paused && (mode === 'link' || mode === 'local-sync')) { pausedByAd = true; player.pause?.(); } }
            else { showHud(`${m.byName || 'Friend'} finished the ad`); if (pausedByAd && player?.paused && (mode === 'link' || mode === 'local-sync')) { pausedByAd = false; player.play?.().catch(() => {}); } }
          } else if (m.status === 'buffering') {
            if (m.active) {
              showHud(`⏳ ${m.byName || 'Friend'} is buffering…`);
              if (roomSettings.autoPauseBuffer && player && !player.paused && (mode === 'link' || mode === 'local-sync')) { pausedByBuffer = true; player.pause?.(); }
            } else {
              showHud(`${m.byName || 'Friend'} caught up`);
              if (pausedByBuffer && player?.paused && (mode === 'link' || mode === 'local-sync')) { pausedByBuffer = false; player.play?.().catch(() => {}); }
            }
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
      ws = null; setConn('bad', 'Reconnecting…');
      reconnectTimer = setTimeout(connect, Math.min(8000, 1500 * Math.pow(1.5, reconnectAttempts++)));
    };
  }

  function enterRoom(forcedCode = null) {
    $('lobbyError').hidden = true;
    myName = $('name').value.trim() || 'Guest';
    safeSet(localStorage, 'wp_name', myName);
    roomCode = forcedCode || $('code').value.trim() || Math.random().toString(36).slice(2, 8);
    roomPassword = $('roomPwd').value || '';
    safeSet(localStorage, 'wp_last_room', roomCode);
    const reqMode = new URLSearchParams(location.search).get('mode');
    history.replaceState(null, '', `?room=${encodeURIComponent(roomCode)}`);

    intentionallyLeft = false; reconnectAttempts = 0; myReady = false;
    $('readyBtn').classList.remove('active'); $('readyBtn').textContent = 'Ready?';
    $('roomCode').textContent = roomCode;
    $('extInvite').textContent = `${location.origin}/?room=${encodeURIComponent(roomCode)}`;
    $('lobby').hidden = true; $('room').hidden = false;
    $('log').replaceChildren(); $('unreadBadge').hidden = true; $('matchBanner').hidden = true;
    lastSysText = ''; lastShownState = null;

    if (reqMode === 'link') showView('link');
    else if (reqMode === 'site') showView('site');
    else showView('chooser');
    if (reqMode === 'local') toast('Tap "Both Have the File" to pick your movie!');
    if (reqMode === 'stream') toast('Tap "Stream to Friend" to pick your movie!');

    if (!navigator.mediaDevices?.getDisplayMedia || IS_MOBILE) {
      $('shareScreen').disabled = true; $('screenWarn').hidden = false;
      $('screenWarn').textContent = IS_MOBILE ? 'Tab sharing is desktop-only. On mobile, paste the invite link below into the Watch Party APK.' : 'Tab sharing requires HTTPS (or localhost).';
    }
    awake(); refreshIce(); ensureSync(); connect();
    clearInterval(pingTimer); let tick = 0;
    pingTimer = setInterval(() => { if (++tick % 10 === 0) sync?.ping(); if (mode === 'stream-viewer') updateViewerUI(); }, 1000);
  }

  function leaveRoom() {
    intentionallyLeft = true;
    clearTimeout(reconnectTimer); clearInterval(pingTimer); clearInterval(countdownTimer);
    clearInterval(intermissionTimer); clearInterval(ambilightTimer); ambilightTimer = null;
    clearInterval(diagTimer); diagTimer = null; lastStreamDiag = '';
    clearTimeout(skipTimerLeft); clearTimeout(skipTimerRight);
    $('screenWrap').style.boxShadow = ''; $('room').classList.remove('lights-off');
    $('funDrawer').hidden = true; $('intermissionOverlay').hidden = true; $('mixerDrawer').hidden = true;
    $('diagBox').hidden = true; $('diagBtn').setAttribute('aria-expanded', 'false');
    $('funBtn').setAttribute('aria-expanded', 'false'); $('mixerToggleBtn').setAttribute('aria-expanded', 'false');
    $('hostBtn').setAttribute('aria-expanded', 'false'); $('lightsBtn').setAttribute('aria-pressed', 'false');
    $('lightsBtn').classList.remove('active'); $('ambilightBtn').classList.remove('active');
    $('hpBtn').classList.remove('active'); $('hpBtn').setAttribute('aria-pressed', 'false');
    $('readyBtn').classList.remove('active'); $('readyBtn').setAttribute('aria-pressed', 'false'); $('readyBtn').textContent = 'Ready?';
    predEls.clear();
    stopStreaming(true); leaveVoice(); closeViewerPC(); closeXfer(true); clearStage(); revokeSubUrl();
    if (xferResultBlobUrl) { URL.revokeObjectURL(xferResultBlobUrl); xferResultBlobUrl = null; }
    clearTimeout(wakeTimer); $('wakeBanner').hidden = true;
    sync?.stop(); sync = null;
    if (ws) { const old = ws; ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch {} }
    sharedUrl = null; activeStream = null; peers = []; queue = []; watchlist = []; pollEls.clear();
    myId = null; isHost = false; currentSubRawVtt = ''; currentSubName = ''; subOffsetSec = 0;
    currentLocalFile = null; offeredFile = null; pendingFileOffer = null; currentMediaKey = '';
    bingoState = Array(9).fill(false); myHeadphones = false; voiceMuted = false; voiceDeafened = false;
    localIsBuffering = false; pausedByAd = false; pausedByBuffer = false; lastShownState = null; lastSysText = '';
    roomSettings = { hostId: null, lockControls: false, autoPauseBuffer: false, hasPassword: false };
    locallyMutedPeers.clear(); peerVolumes.clear();
    $('room').hidden = true; $('lobby').hidden = false; $('hostDrawer').hidden = true;
    history.replaceState(null, '', location.pathname);
  }

  // ---------- UI Wiring ----------

  $('name').value = safeGet(localStorage, 'wp_name');
  if (IS_MOBILE && $('streamQuality')) $('streamQuality').value = 'smooth';
  $('code').value = new URLSearchParams(location.search).get('room') || '';
  const lastRoom = safeGet(localStorage, 'wp_last_room');
  if (lastRoom && !$('code').value) {
    $('rejoinBtn').hidden = false; $('rejoinLabel').textContent = `Rejoin recent room: ${lastRoom}`;
    $('rejoinBtn').onclick = () => enterRoom(lastRoom);
  }
  $('createBtn').onclick = () => enterRoom(Math.random().toString(36).slice(2, 8));
  $('join').onclick = () => enterRoom();
  $('code').onkeydown = e => { if (e.key === 'Enter') enterRoom(); };
  $('name').onkeydown = e => { if (e.key === 'Enter') $('code').focus(); };
  $('leave').onclick = leaveRoom;
  $('roomBadge').onclick = shareInvite;
  $('invite').onclick = shareInvite;
  $('copyInviteExt').onclick = () => { navigator.clipboard?.writeText(`${location.origin}/?room=${encodeURIComponent(roomCode)}`).then(() => toast('Invite link copied!')); };

  const wirePwdToggle = (btnId, inputId) => {
    const btn = $(btnId), inp = $(inputId);
    if (!btn || !inp) return;
    btn.onclick = () => {
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    };
  };
  wirePwdToggle('togglePwdBtn', 'roomPwd');
  wirePwdToggle('toggleHostPwdBtn', 'setRoomPwd');

  $('readyBtn').onclick = () => { myReady = !myReady; $('readyBtn').classList.toggle('active', myReady); $('readyBtn').setAttribute('aria-pressed', String(myReady)); $('readyBtn').textContent = myReady ? 'Ready ✓' : 'Ready?'; send({ t: 'ready', ready: myReady }); };
  $('funBtn').onclick = () => { const open = $('funDrawer').hidden; $('funDrawer').hidden = !open; $('funBtn').setAttribute('aria-expanded', String(open)); if (open) renderBingo(); };
  $('closeFunDrawer').onclick = () => { $('funDrawer').hidden = true; $('funBtn').setAttribute('aria-expanded', 'false'); };
  $('lightsBtn').onclick = () => { const on = $('room').classList.toggle('lights-off'); $('lightsBtn').classList.toggle('active', on); $('lightsBtn').setAttribute('aria-pressed', String(on)); };
  $('ambilightBtn').onclick = toggleAmbilight;
  $('snapBtn').onclick = takeSnapshot;
  $('nightBumpBtn').onclick = () => send({ t: 'night-bump' });
  document.querySelectorAll('[data-break]').forEach(b => { b.onclick = () => { send({ t: 'intermission', minutes: Number(b.dataset.break) }); $('funDrawer').hidden = true; $('funBtn').setAttribute('aria-expanded', 'false'); }; });
  $('endBreakBtn').onclick = () => send({ t: 'intermission', minutes: 0 });
  $('intermissionResumeBtn').onclick = () => send({ t: 'intermission', minutes: 0 });
  document.querySelectorAll('[data-sfx]').forEach(b => { b.onclick = () => send({ t: 'sfx', name: b.dataset.sfx }); });
  $('predSendBtn').onclick = () => { const t = $('predInput').value.trim(); if (!t) return; send({ t: 'prediction', text: t }); $('predInput').value = ''; };
  $('bingoResetBtn').onclick = () => send({ t: 'bingo-reset' });
  $('voiceFx').onchange = () => { applyVoiceFx($('voiceFx').value); toast(`Voice FX: ${$('voiceFx').selectedOptions[0].textContent}`); };
  $('hostBtn').onclick = () => { const open = $('hostDrawer').hidden; $('hostDrawer').hidden = !open; $('hostBtn').setAttribute('aria-expanded', String(open)); };
  $('closeHostDrawer').onclick = () => { $('hostDrawer').hidden = true; $('hostBtn').setAttribute('aria-expanded', 'false'); };
  $('saveHostSettings').onclick = () => {
    send({ t: 'room-settings', lockControls: $('lockControls').checked, autoPauseBuffer: $('autoPauseBuffer').checked, password: $('setRoomPwd').value });
    $('hostDrawer').hidden = true; $('hostBtn').setAttribute('aria-expanded', 'false');
  };
  $('startCountdownBtn').onclick = () => { send({ t: 'countdown' }); $('hostDrawer').hidden = true; $('hostBtn').setAttribute('aria-expanded', 'false'); };
  $('clearChatBtn').onclick = () => send({ t: 'chat-clear' });
  $('theaterBtn').onclick = () => { const on = $('room').classList.toggle('theater'); $('theaterBtn').classList.toggle('active', on); $('theaterBtn').setAttribute('aria-pressed', String(on)); $('theaterBtn').textContent = on ? 'Exit theater' : 'Theater'; };

  // Chooser + Drawers
  $('btnLinkMode').onclick = () => showView('link');
  $('btnSiteMode').onclick = () => showView('site');
  $('closeLinkDrawer').onclick = () => showView(mode === 'idle' ? 'chooser' : 'active');
  $('closeSiteDrawer').onclick = () => showView(mode === 'idle' ? 'chooser' : 'active');
  $('changeVideoBtn').onclick = () => showView('chooser');
  $('catchupBtn').onclick = () => { sync?.resync(); $('catchupBtn').hidden = true; toast('Caught up with room!'); };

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

  // Subtitles (shared across room + +/- 0.5s shift + style controls)
  $('subStyleBtn').onclick = () => { $('subStyleBar').hidden = !$('subStyleBar').hidden; };
  $('subSize').onchange = applySubtitleStyle;
  $('subColor').onchange = applySubtitleStyle;
  $('subBg').onchange = applySubtitleStyle;
  applySubtitleStyle();

  // Send lossless copy via WebRTC DataChannel (snapshot offeredFile so swapping movies doesn't mismatch)
  $('sendCopyBtn').onclick = () => {
    if (!currentLocalFile) return toast('Pick a local movie first.');
    offeredFile = currentLocalFile;
    if (offeredFile.size > 800 * 1024 * 1024) {
      toast('Warning: large file (>800 MB) — may fill mobile browser RAM.');
    }
    send({ t: 'file-offer', name: offeredFile.name, size: offeredFile.size, mime: offeredFile.type || 'video/mp4' });
    toast('Offered file copy to room!');
  };
  $('xferCancelBtn').onclick = () => {
    closeXfer(false);
    $('xferText').textContent = 'Transfer cancelled.';
    $('xferCancelBtn').hidden = true;
  };

  // Picture-in-Picture
  $('pipBtn').onclick = togglePiP;
  $('rPip').onclick = togglePiP;

  // Watchlist
  $('wlAddBtn').onclick = () => {
    const raw = $('wlTitle').value.trim(); if (!raw) return;
    const isUrl = /^https?:\/\//i.test(raw);
    send({ t: 'watchlist-add', title: isUrl ? (raw.split('/').pop() || raw) : raw, url: isUrl ? raw : '' });
    $('wlTitle').value = '';
  };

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

  // Headphones badge + Dialogue Clarity Vocal EQ
  $('hpBtn').onclick = () => {
    myHeadphones = !myHeadphones;
    $('hpBtn').classList.toggle('active', myHeadphones);
    $('hpBtn').setAttribute('aria-pressed', String(myHeadphones));
    send({ t: 'voice-state', inVoice, muted: voiceMuted, headphones: myHeadphones });
  };
  $('vocalEq').onchange = () => {
    if (player instanceof HTMLVideoElement) applyMovieBoost(player);
    updateEffectiveGain();
    toast($('vocalEq').checked ? 'Dialogue clarity ON' : 'Dialogue clarity OFF');
  };
  $('subFile').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try {
      const raw = await f.text();
      currentSubRawVtt = /\.srt$/i.test(f.name) ? srtToVtt(raw) : raw;
      currentSubName = f.name; subOffsetSec = 0;
      applyCurrentSubtitles();
      if (currentSubRawVtt.length < 210000) send({ t: 'subtitle-share', name: f.name, vtt: currentSubRawVtt });
      toast(`Subtitles loaded & shared: ${f.name}`);
    } catch { toast('Could not read subtitle file.'); }
  };
  $('subMinus').onclick = () => { subOffsetSec = +(subOffsetSec - 0.5).toFixed(1); applyCurrentSubtitles(); toast(`Subtitle offset: ${subOffsetSec >= 0 ? '+' : ''}${subOffsetSec}s`); };
  $('subPlus').onclick = () => { subOffsetSec = +(subOffsetSec + 0.5).toFixed(1); applyCurrentSubtitles(); toast(`Subtitle offset: ${subOffsetSec >= 0 ? '+' : ''}${subOffsetSec}s`); };

  // Links & Queue
  const loadLink = () => {
    const w = $('linkWarn'); w.hidden = true;
    const url = $('url').value.trim();
    if (!/^https?:\/\//i.test(url)) { w.hidden = false; w.textContent = 'Enter a valid http:// or https:// link.'; return; }
    if (!extractYouTubeId(url) && !/\.(mp4|webm|mov|m4v|ogv|m3u8)(\?|$|#)/i.test(url)) { w.hidden = false; w.textContent = 'That looks like a webpage. For Cinejoy use "Cinejoy / Sites".'; }
    send({ t: 'video', url });
  };
  $('load').onclick = loadLink;
  $('url').onkeydown = e => { if (e.key === 'Enter') loadLink(); };
  $('queueAddBtn').onclick = () => {
    const url = $('url').value.trim();
    if (!/^https?:\/\//i.test(url)) return toast('Paste a video link first.');
    const label = extractYouTubeId(url) ? `YouTube (${extractYouTubeId(url)})` : url.split('/').pop()?.slice(0, 40) || url;
    send({ t: 'queue-add', url, title: label }); $('url').value = '';
  };
  $('queueNextBtn').onclick = () => send({ t: 'queue-next' });

  // Voice, Deafen, Mixer, Presets, Mic Gain, Gate, Ducking, Boost
  $('voiceJoinBtn').onclick = toggleVoice;
  $('voiceMuteBtn').onclick = () => { voiceMuted = !voiceMuted; applyMicEnabled(); send({ t: 'voice-state', inVoice: true, muted: voiceMuted, headphones: myHeadphones }); };
  $('voiceDeafenBtn').onclick = () => {
    voiceDeafened = !voiceDeafened;
    applyMicEnabled();
    for (const id of voicePCs.keys()) applyVoiceOutputGain(id);
    toast(voiceDeafened ? 'Deafened (mic + friends muted)' : 'Audio restored');
  };
  $('mixerToggleBtn').onclick = () => {
    const open = $('mixerDrawer').hidden;
    $('mixerDrawer').hidden = !open;
    $('mixerToggleBtn').setAttribute('aria-expanded', String(open));
    if (open) { populateOutputDevices(); renderPerPeerVols(); updateDiagBox(); }
  };
  $('closeMixerBtn').onclick = () => { $('mixerDrawer').hidden = true; $('mixerToggleBtn').setAttribute('aria-expanded', 'false'); };

  $('micTestBtn').onclick = () => {
    if (!inVoice) return toast('Join Voice first to hear your processed mic & Voice FX.');
    if (micTestActive) return stopMicTest();
    const ctx = ensureAudioCtx();
    if (!ctx || !micGainNode) return toast('Audio engine not ready yet.');
    try {
      micTestGain = ctx.createGain();
      micTestGain.gain.value = 0.85;
      micGainNode.connect(micTestGain);
      micTestGain.connect(ctx.destination);
      micTestActive = true;
      $('micTestBtn').textContent = 'Stop Mic Test';
      $('micTestBtn').classList.add('active');
      toast('Headphones recommended during Mic Test!');
    } catch {}
  };

  $('diagBtn').onclick = () => {
    const open = $('diagBox').hidden;
    $('diagBox').hidden = !open;
    $('diagBtn').setAttribute('aria-expanded', String(open));
    clearInterval(diagTimer);
    if (open) {
      updateDiagBox();
      diagTimer = setInterval(updateDiagBox, 1000);
    }
  };

  $('pttMode').onchange = () => { $('pttBtn').hidden = !$('pttMode').checked || !inVoice; pttActive = false; applyMicEnabled(); };
  const setPtt = on => { pttActive = on; $('pttBtn').classList.toggle('ptt-holding', on); applyMicEnabled(); };
  $('pttBtn').addEventListener('pointerdown', () => setPtt(true));
  $('pttBtn').addEventListener('pointerup', () => setPtt(false));
  $('pttBtn').addEventListener('pointerleave', () => setPtt(false));

  const setMovieBoostVal = raw => {
    movieGainLevel = Number(raw) || 1;
    const pct = `${Math.round(movieGainLevel * 100)}%`;
    $('movieBoost').value = String(movieGainLevel);
    $('movieBoostMirror').value = String(movieGainLevel);
    $('movieBoostVal').textContent = pct;
    $('movieBoostMirrorVal').textContent = pct;
    if (player instanceof HTMLVideoElement) applyMovieBoost(player);
  };
  $('movieBoost').oninput = e => setMovieBoostVal(e.target.value);
  $('movieBoostMirror').oninput = e => setMovieBoostVal(e.target.value);

  $('audioPreset').onchange = () => {
    if (player instanceof HTMLVideoElement) applyMovieBoost(player);
    updateEffectiveGain();
    toast(`Movie audio: ${$('audioPreset').selectedOptions[0].textContent}`);
  };
  $('duckLevel').oninput = () => {
    duckRatio = Number($('duckLevel').value);
    $('duckLevelVal').textContent = `${Math.round(duckRatio * 100)}%`;
    updateEffectiveGain();
  };
  $('duckMode').onchange = updateEffectiveGain;

  $('voiceVol').oninput = () => {
    voiceMasterGain = Number($('voiceVol').value);
    $('voiceVolVal').textContent = `${Math.round(voiceMasterGain * 100)}%`;
    for (const id of voicePCs.keys()) applyVoiceOutputGain(id);
  };
  $('micGain').oninput = () => {
    myMicGainVal = Number($('micGain').value);
    $('micGainVal').textContent = `${Math.round(myMicGainVal * 100)}%`;
    applyMicEnabled();
  };
  $('micGate').oninput = () => {
    myMicGateVal = Number($('micGate').value);
    $('micGateVal').textContent = String(myMicGateVal);
    $('micGateMark').style.left = `${Math.min(100, (myMicGateVal / 40) * 100)}%`;
  };
  $('outDevice').onchange = () => {
    const sinkId = $('outDevice').value;
    if (player instanceof HTMLVideoElement && typeof player.setSinkId === 'function') player.setSinkId(sinkId).catch(() => {});
    for (const e of voicePCs.values()) if (e.audioEl && typeof e.audioEl.setSinkId === 'function') e.audioEl.setSinkId(sinkId).catch(() => {});
    toast('Audio output switched');
  };

  // Viewer remote controls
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

  // Double-tap left/right -10s/+10s on mobile stage
  let lastTapAt = 0, lastTapX = 0;
  $('screenWrap').addEventListener('touchend', e => {
    if (!player && mode !== 'stream-viewer') return;
    if (e.target.closest('button, input, select')) return;
    const now = Date.now(), x = e.changedTouches?.[0]?.clientX || 0;
    const rect = $('screenWrap').getBoundingClientRect();
    if (now - lastTapAt < 300 && Math.abs(x - lastTapX) < 80) {
      const isLeft = x < rect.left + rect.width * 0.4;
      const isRight = x > rect.left + rect.width * 0.6;
      if (isLeft || isRight) {
        const delta = isLeft ? -10 : 10;
        if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: delta });
        else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.max(0, Math.min((player.currentTime || 0) + delta, player.duration || Infinity));
        flashSkip(isLeft ? 'left' : 'right');
      }
      lastTapAt = 0;
    } else { lastTapAt = now; lastTapX = x; }
  }, { passive: true });

  // Chat + timestamp tagging + reactions
  $('dropTsBtn').onclick = () => {
    tagCurrentTimestamp = !tagCurrentTimestamp;
    $('dropTsBtn').classList.toggle('active', tagCurrentTimestamp);
    $('dropTsBtn').setAttribute('aria-pressed', String(tagCurrentTimestamp));
    if (tagCurrentTimestamp) toast('Next message tags current timestamp!');
  };
  const sendChat = () => {
    const t = $('msg').value.trim();
    if (!t) return;
    const payload = { t: 'chat', text: t };
    if (tagCurrentTimestamp) {
      payload.timestamp = mode === 'stream-viewer' ? viewerTelemetry.time : (player?.currentTime || sync?.getExpectedTime() || 0);
      tagCurrentTimestamp = false;
      $('dropTsBtn').classList.remove('active');
    }
    send(payload);
    $('msg').value = '';
  };
  $('say').onclick = sendChat;
  $('msg').onkeydown = e => { if (e.key === 'Enter') sendChat(); };
  $('unreadBadge').onclick = () => { $('log').scrollTop = $('log').scrollHeight; $('unreadBadge').hidden = true; };
  $('log').addEventListener('scroll', () => { const l = $('log'); if (l.scrollHeight - l.scrollTop - l.clientHeight < 48) $('unreadBadge').hidden = true; });
  for (const r of REACTIONS) { const b = document.createElement('button'); b.textContent = r; b.onclick = () => send({ t: 'chat', text: r }); $('reacts').append(b); }

  // Drag-and-drop video or subtitle file directly onto the stage
  const screenWrap = $('screenWrap');
  screenWrap.addEventListener('dragover', e => {
    if ($('room').hidden) return;
    e.preventDefault();
    screenWrap.classList.add('drag-over');
  });
  screenWrap.addEventListener('dragleave', () => screenWrap.classList.remove('drag-over'));
  screenWrap.addEventListener('drop', async e => {
    screenWrap.classList.remove('drag-over');
    if ($('room').hidden) return;
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    e.preventDefault();
    if (/\.(srt|vtt)$/i.test(f.name)) {
      try {
        const raw = await f.text();
        currentSubRawVtt = /\.srt$/i.test(f.name) ? srtToVtt(raw) : raw;
        currentSubName = f.name; subOffsetSec = 0;
        applyCurrentSubtitles();
        if (currentSubRawVtt.length < 210000) send({ t: 'subtitle-share', name: f.name, vtt: currentSubRawVtt });
        toast(`Subtitles loaded & shared: ${f.name}`);
      } catch { toast('Could not read subtitle file.'); }
    } else if (f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(f.name)) {
      if (sharedUrl) send({ t: 'video-clear' }); sharedUrl = null;
      playDirectOrHls(null, false, v => {
        const d = Number.isFinite(v.duration) ? v.duration : 0;
        send({ t: 'file-info', duration: d });
        send({ t: 'chat', text: `loaded local copy: ${f.name} (${fmtTime(d)})` });
      }, true, f, f.name);
    } else {
      toast('Drop a video file (.mp4/.webm) or subtitle (.srt/.vtt).');
    }
  });

  // Desktop keyboard shortcuts + Push-to-Talk key (V) + Escape to close drawers
  document.addEventListener('keydown', e => {
    if ($('room').hidden) return;
    if (e.key === 'Escape') {
      $('funDrawer').hidden = true; $('funBtn').setAttribute('aria-expanded', 'false');
      $('mixerDrawer').hidden = true; $('mixerToggleBtn').setAttribute('aria-expanded', 'false');
      $('hostDrawer').hidden = true; $('hostBtn').setAttribute('aria-expanded', 'false');
      $('pollCreator').hidden = true;
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() === 'v' && inVoice && $('pttMode').checked && !e.repeat) { setPtt(true); return; }
    if (e.code === 'Space') { e.preventDefault(); if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'toggle' }); else if (player) player.paused ? player.play?.() : player.pause?.(); }
    else if (e.key === 'ArrowLeft') { if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: -10 }); else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.max(0, player.currentTime - 10); flashSkip('left'); }
    else if (e.key === 'ArrowRight') { if (mode === 'stream-viewer' && activeStream?.canSeek) send({ t: 'host-ctl', action: 'seekBy', value: 10 }); else if (player && Number.isFinite(player.currentTime)) player.currentTime = Math.min(player.duration || Infinity, player.currentTime + 10); flashSkip('right'); }
    else if (e.key.toLowerCase() === 'm') { if (mode === 'stream-viewer') $('rMute').click(); else if (player instanceof HTMLVideoElement) { player.muted = !player.muted; toast(player.muted ? 'Muted' : 'Unmuted'); } }
    else if (e.key.toLowerCase() === 'f') { const el = $('screenWrap'); if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.(); }
  });
  document.addEventListener('keyup', e => {
    if (e.key.toLowerCase() === 'v' && inVoice && $('pttMode').checked) setPtt(false);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && player && Number.isFinite(player.currentTime)) saveProgress(player.currentTime, true);
    if (!document.hidden && !$('room').hidden) {
      awake();
      if (!ws || ws.readyState === WebSocket.CLOSED) connect();
      else { sync?.ping(); if (mode === 'link' || mode === 'local-sync') sync?.resync(); }
    }
  });

  // Register lightweight PWA Service Worker (HTTPS or localhost only).
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
