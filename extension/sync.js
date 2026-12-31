// Shared playback sync engine used by web, extension, and Android WebView.
// Classic global script (no ES module syntax) so all three clients share it directly.
function makeSync(send, onBlocked, options = {}) {
  let v = null;
  let state = null;
  let offset = 0;
  let lastRtt = null;
  let blocked = false;
  let abort = null;
  let stopped = false;

  // Rolling window of recent ping samples so clock offset adapts over long sessions.
  const clockSamples = [];
  const MAX_CLOCK_SAMPLES = 7;

  // Suppress echoed events caused by our own programmatic changes.
  let suppressSeekUntil = 0;
  let suppressSeekTarget = null;
  let suppressRateUntil = 0;
  let suppressPlayUntil = 0;
  let suppressPauseUntil = 0;
  let lastPlayAttemptAt = 0;
  let driftRateActive = false;
  let syncSuspended = false; // True during ads so ad timestamps never corrupt the room

  let hardDriftPlaying = Number.isFinite(options.hardDrift) ? options.hardDrift : 0.65;
  let hardDriftPaused = Number.isFinite(options.pausedDrift) ? options.pausedDrift : 0.15;
  let softDrift = Number.isFinite(options.softDrift) ? options.softDrift : 0.15;
  let rateStep = Number.isFinite(options.rateStep) ? options.rateStep : 0.05;
  let allowRateAdjust = options.allowRateAdjust !== false;
  const ECHO_TOLERANCE = Number.isFinite(options.echoTolerance) ? options.echoTolerance : 0.75;
  const RATE_EPS = 0.08;

  const now = () => Date.now() + offset;

  const expected = (s = state) => {
    if (!s) return 0;
    const elapsed = s.playing ? Math.max(0, now() - s.at) / 1000 * (s.rate || 1) : 0;
    return Math.max(0, s.time + elapsed);
  };

  const getDuration = () => (v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity);
  const ended = (s = state) => {
    const dur = getDuration();
    return Number.isFinite(dur) && expected(s) >= dur - 0.25;
  };

  const notifyStatus = () => {
    if (typeof options.onStatus !== 'function') return;
    const driftMs = v && state ? Math.round((expected() - (v.currentTime || 0)) * 1000) : 0;
    options.onStatus({
      offsetMs: Math.round(offset),
      rttMs: lastRtt == null ? null : Math.round(lastRtt),
      driftMs,
      playing: state ? !!state.playing : false,
      blocked,
      hasState: !!state,
      seq: state?.seq || 0
    });
  };

  function safeSetRate(targetRate) {
    if (!v || !Number.isFinite(targetRate)) return;
    const clamped = Math.min(4, Math.max(0.25, targetRate));
    if (Math.abs((v.playbackRate || 1) - clamped) < 0.01) return;
    suppressRateUntil = Date.now() + 350;
    try {
      v.playbackRate = clamped;
    } catch {
      // Some custom players restrict arbitrary rates.
    }
  }

  function seek(t) {
    if (!v || !Number.isFinite(t)) return;
    const target = Math.max(0, Math.min(t, getDuration()));
    suppressSeekUntil = Date.now() + 1200;
    suppressSeekTarget = target;
    try {
      v.currentTime = target;
    } catch {
      suppressSeekUntil = 0;
      suppressSeekTarget = null;
    }
  }

  function play() {
    if (!v) return;
    lastPlayAttemptAt = Date.now();
    suppressPlayUntil = lastPlayAttemptAt + 1200;
    const res = v.play?.();
    if (res && typeof res.then === 'function') {
      res
        .then(() => {
          blocked = false;
          notifyStatus();
        })
        .catch(err => {
          if (err?.name === 'NotAllowedError') {
            blocked = true;
            onBlocked?.();
            notifyStatus();
          }
        });
    }
  }

  function pause() {
    if (!v) return;
    suppressPauseUntil = Date.now() + 900;
    try {
      v.pause?.();
    } catch {
      // Ignore transient player errors.
    }
  }

  function apply() {
    if (stopped || syncSuspended || !v || !state || v.readyState < 1) return;

    const targetRate = state.rate || 1;
    driftRateActive = false;
    safeSetRate(targetRate);

    const t = Math.min(expected(), getDuration());
    const threshold = state.playing ? hardDriftPlaying : hardDriftPaused;
    if (Math.abs((v.currentTime || 0) - t) > threshold) {
      seek(t);
    }

    if (state.playing && v.paused && !ended()) {
      play();
    } else if (!state.playing && !v.paused) {
      pause();
    }

    notifyStatus();
  }

  function isSameAsRoom(playing, currentTime, rate) {
    if (!state) return false;
    const targetTime = expected();
    const targetRate = state.rate || 1;
    return (
      state.playing === playing &&
      Math.abs(currentTime - targetTime) < ECHO_TOLERANCE &&
      Math.abs(rate / targetRate - 1) < RATE_EPS
    );
  }

  function local(e) {
    if (stopped || syncSuspended || !v || v.readyState < 1) return;

    const ts = Date.now();
    if (e.type === 'seeked' && ts < suppressSeekUntil) {
      if (suppressSeekTarget == null || Math.abs((v.currentTime || 0) - suppressSeekTarget) < 1.2) {
        return;
      }
    }
    if (e.type === 'ratechange' && (ts < suppressRateUntil || driftRateActive)) {
      return;
    }
    if (e.type === 'play' && ts < suppressPlayUntil && state?.playing) {
      return;
    }
    if (e.type === 'pause' && ts < suppressPauseUntil && !state?.playing) {
      return;
    }

    // Mobile browsers & YouTube embeds may emit a pause right after a programmatic play() fails/stalls.
    // Never echo that back as a user pause to the rest of the room.
    if (e.type === 'pause' && (blocked || (ts - lastPlayAttemptAt < 3000 && state?.playing))) {
      return;
    }

    // Ignore background tab auto-pauses (mobile lock / browser power save).
    if (e.type === 'pause' && document.hidden) return;

    // If playback had been blocked by autoplay rules, user clicking play joins the room.
    if (blocked && e.type === 'play') {
      blocked = false;
      apply();
      return;
    }

    const playing = !v.paused;
    const curTime = Math.max(0, Number.isFinite(v.currentTime) ? v.currentTime : 0);
    // Use room rate if drift correction was temporarily active.
    const rate = driftRateActive && state ? state.rate : (Number.isFinite(v.playbackRate) ? v.playbackRate : 1);

    // Prevent play/pause/seek echoes when the video already matches the room conductor.
    if (isSameAsRoom(playing, curTime, rate)) return;

    const next = {
      playing,
      time: curTime,
      rate: Math.min(4, Math.max(0.25, rate)),
      at: now(),
      seq: state?.seq || 0
    };
    state = next;
    driftRateActive = false;
    send({ t: 'ctl', ...next });
    notifyStatus();
  }

  const timer = setInterval(() => {
    if (stopped || syncSuspended || !v || !state || !state.playing || blocked) return;
    if (v.seeking || v.readyState < 3 || ended()) return;

    if (v.paused) {
      if (!document.hidden) play();
      return;
    }

    const d = expected() - (v.currentTime || 0);
    if (Math.abs(d) > hardDriftPlaying) {
      driftRateActive = false;
      seek(expected());
    } else if (allowRateAdjust && Math.abs(d) > softDrift) {
      driftRateActive = true;
      safeSetRate((state.rate || 1) * (d > 0 ? 1 + rateStep : 1 - rateStep));
    } else if (driftRateActive) {
      driftRateActive = false;
      safeSetRate(state.rate || 1);
    }
    notifyStatus();
  }, 1200);

  return {
    attach(video) {
      abort?.abort();
      abort = new AbortController();
      v = video;
      blocked = false;
      driftRateActive = false;
      suppressSeekUntil = 0;
      suppressSeekTarget = null;
      for (const type of ['play', 'pause', 'seeked', 'ratechange']) {
        v.addEventListener(type, local, { signal: abort.signal });
      }
      v.addEventListener('loadedmetadata', apply, { signal: abort.signal });
      v.addEventListener('canplay', () => {
        if (state?.playing && v.paused && !blocked && !document.hidden && !ended()) {
          apply();
        }
      }, { signal: abort.signal });
      apply();
    },

    detach() {
      abort?.abort();
      abort = null;
      v = null;
      driftRateActive = false;
    },

    receive(m) {
      if (stopped || !m || typeof m !== 'object') return;
      if (m.t === 'pong') {
        const recv = Date.now();
        const rtt = recv - m.c;
        if (!Number.isFinite(rtt) || rtt < 0 || rtt > 30000) return;
        lastRtt = rtt;
        const sampleOffset = m.s + rtt / 2 - recv;
        clockSamples.push({ rtt, offset: sampleOffset, at: recv });
        if (clockSamples.length > MAX_CLOCK_SAMPLES) clockSamples.shift();
        // Pick the lowest-RTT sample in the recent window (most accurate NTP estimate).
        const bestSample = clockSamples.reduce((a, b) => (a.rtt <= b.rtt ? a : b));
        offset = bestSample.offset;
        notifyStatus();
        return;
      }

      if (m.t === 'state') {
        // Ignore stale / out-of-order state packets when seq is strictly older.
        if (
          state &&
          Number.isFinite(m.seq) &&
          Number.isFinite(state.seq) &&
          m.seq > 0 &&
          state.seq > 0 &&
          m.seq < state.seq
        ) {
          return;
        }
        state = {
          playing: !!m.playing,
          time: Math.max(0, Number(m.time) || 0),
          rate: Math.min(4, Math.max(0.25, Number(m.rate) || 1)),
          at: Number.isFinite(m.at) ? m.at : now(),
          seq: Number.isFinite(m.seq) ? m.seq : (state?.seq || 0)
        };
        apply();
      }
    },

    // Force-broadcast current video state (used when a new peer joins a local-file stream).
    broadcastState() {
      if (stopped || !v || v.readyState < 1) return;
      const next = {
        playing: !v.paused,
        time: Math.max(0, Number.isFinite(v.currentTime) ? v.currentTime : 0),
        rate: Math.min(4, Math.max(0.25, Number.isFinite(v.playbackRate) ? v.playbackRate : 1)),
        at: now(),
        seq: state?.seq || 0
      };
      state = next;
      send({ t: 'ctl', ...next });
      notifyStatus();
    },

    // Reset room playback state when switching videos.
    resetState() {
      state = null;
      blocked = false;
      driftRateActive = false;
      syncSuspended = false;
      notifyStatus();
    },

    // Tune drift thresholds dynamically (e.g. gentler on YouTube so it stops re-buffering).
    configure(next = {}) {
      if (Number.isFinite(next.hardDrift)) hardDriftPlaying = next.hardDrift;
      if (Number.isFinite(next.pausedDrift)) hardDriftPaused = next.pausedDrift;
      if (Number.isFinite(next.softDrift)) softDrift = next.softDrift;
      if (Number.isFinite(next.rateStep)) rateStep = next.rateStep;
      if (typeof next.allowRateAdjust === 'boolean') allowRateAdjust = next.allowRateAdjust;
    },

    // Freeze sync locally (used during YouTube ads so ad times never drag the room).
    setSuspended(flag) {
      syncSuspended = !!flag;
      if (!syncSuspended && v && state) apply();
    },

    ping() {
      if (!stopped) send({ t: 'ping', c: Date.now() });
    },

    resync() {
      suppressSeekUntil = 0;
      suppressSeekTarget = null;
      apply();
    },

    getState() {
      return state ? { ...state, expectedTime: expected() } : null;
    },

    getExpectedTime() {
      return state ? expected() : 0;
    },

    getStatus() {
      const driftMs = v && state ? Math.round((expected() - (v.currentTime || 0)) * 1000) : 0;
      return {
        offsetMs: Math.round(offset),
        rttMs: lastRtt == null ? null : Math.round(lastRtt),
        driftMs,
        blocked,
        suspended: syncSuspended,
        playing: state ? !!state.playing : false,
        hasState: !!state,
        seq: state?.seq || 0
      };
    },

    getDiagnostics() {
      const driftMs = v && state ? Math.round((expected() - (v.currentTime || 0)) * 1000) : 0;
      return {
        offsetMs: Math.round(offset),
        rttMs: lastRtt == null ? null : Math.round(lastRtt),
        driftMs,
        clockSamples: clockSamples.length,
        hardDriftPlaying,
        hardDriftPaused,
        softDrift,
        rateStep,
        allowRateAdjust,
        driftRateActive,
        blocked,
        suspended: syncSuspended,
        hasState: !!state,
        seq: state?.seq || 0
      };
    },

    stop() {
      stopped = true;
      clearInterval(timer);
      abort?.abort();
      abort = null;
      v = null;
    }
  };
}
