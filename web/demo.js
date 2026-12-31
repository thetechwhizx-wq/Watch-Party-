// Built-in interactive 90-second cinematic demo reel ("Midnight Projection")
// Lets testers try playback sync, custom controls, bookmarks, heatmaps, ambilight,
// snapshots, and picture filters immediately with zero external files or network.
(() => {
  const DURATION = 90;
  const CHAPTERS = [
    { start: 0, end: 22, label: 'ACT I', title: 'Midnight Projection', sub: 'Synchronized Screening Demo' },
    { start: 22, end: 48, label: 'ACT II', title: 'Golden Hour Drift', sub: 'Warm amber light & stereo motion' },
    { start: 48, end: 72, label: 'ACT III', title: 'Emerald Horizon', sub: 'Try Bookmarking a moment or Reacting below' },
    { start: 72, end: 90, label: 'FINALE', title: 'Curtain Call', sub: 'Load your own movie anytime' }
  ];

  function createStars(count = 70) {
    const arr = [];
    for (let i = 0; i < count; i++) {
      arr.push({
        x: (Math.sin(i * 127.1) * 43758.5453) % 1,
        y: (Math.sin(i * 311.7) * 43758.5453) % 1,
        r: 0.7 + ((i * 17) % 10) * 0.16,
        tw: (i * 0.7) % (Math.PI * 2)
      });
    }
    return arr.map(s => ({ ...s, x: Math.abs(s.x), y: Math.abs(s.y) }));
  }

  window.createDemoReel = function createDemoReel(container) {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    canvas.className = 'demo-canvas';
    container.append(canvas);
    const ctx = canvas.getContext('2d');
    const stars = createStars(72);

    const emitter = new EventTarget();
    const emit = name => emitter.dispatchEvent(new Event(name));

    let curTime = 0;
    let paused = true;
    let muted = false;
    let volume = 0.7;
    let rate = 1;
    let rafId = null;
    let lastTick = performance.now();
    let audioCtx = null;
    let masterGain = null;
    let padOscA = null;
    let padOscB = null;
    let destroyed = false;

    function ensureAmbientAudio() {
      if (audioCtx || muted) return;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      try {
        audioCtx = new Ctx();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.0001;
        const filter = audioCtx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 420;
        padOscA = audioCtx.createOscillator();
        padOscB = audioCtx.createOscillator();
        padOscA.type = 'sine';
        padOscB.type = 'triangle';
        padOscA.frequency.value = 110;
        padOscB.frequency.value = 164.81;
        padOscA.connect(filter);
        padOscB.connect(filter);
        filter.connect(masterGain);
        masterGain.connect(audioCtx.destination);
        padOscA.start();
        padOscB.start();
      } catch {}
    }

    function updateAudio() {
      if (!audioCtx || !masterGain) return;
      const now = audioCtx.currentTime;
      const active = !paused && !muted && !destroyed;
      masterGain.gain.setTargetAtTime(active ? volume * 0.06 : 0.0001, now, 0.25);
      if (active) {
        const chordIdx = Math.floor(curTime / 8) % 4;
        const roots = [110, 98, 130.81, 87.31];
        const fifths = [164.81, 146.83, 196, 130.81];
        padOscA.frequency.setTargetAtTime(roots[chordIdx], now, 0.8);
        padOscB.frequency.setTargetAtTime(fifths[chordIdx], now, 0.8);
      }
    }

    function getChapter(t) {
      return CHAPTERS.find(c => t >= c.start && t < c.end) || CHAPTERS[CHAPTERS.length - 1];
    }

    function drawFrame(t) {
      const w = canvas.width;
      const h = canvas.height;
      const ch = getChapter(t);
      const p = t / DURATION;

      // Smooth palette progression across acts (no purple — warm cinema tones!)
      let hueA = 36, hueB = 220, glowAlpha = 0.28;
      if (t >= 22 && t < 48) { hueA = 32; hueB = 18; glowAlpha = 0.34; }
      else if (t >= 48 && t < 72) { hueA = 160; hueB = 205; glowAlpha = 0.28; }
      else if (t >= 72) { hueA = 44; hueB = 12; glowAlpha = 0.36; }

      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, `hsl(${hueB} 36% 7%)`);
      bg.addColorStop(0.55, `hsl(${(hueA + hueB) / 2} 24% 11%)`);
      bg.addColorStop(1, `hsl(${hueA} 32% 8%)`);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Moving atmospheric projector / sun glow
      const gx = w * (0.28 + 0.44 * (0.5 + 0.5 * Math.sin(t * 0.22)));
      const gy = h * (0.42 + 0.1 * Math.cos(t * 0.18));
      const rad = ctx.createRadialGradient(gx, gy, 20, gx, gy, 520);
      rad.addColorStop(0, `hsla(${hueA} 88% 62% / ${glowAlpha})`);
      rad.addColorStop(0.5, `hsla(${hueA} 70% 45% / ${glowAlpha * 0.32})`);
      rad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, w, h);

      // Subtle drifting stars / dust motes
      for (const s of stars) {
        const sx = ((s.x + t * (0.008 + s.r * 0.004)) % 1) * w;
        const sy = s.y * h;
        const tw = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2 + s.tw));
        ctx.fillStyle = `rgba(255, 244, 214, ${tw * 0.55})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Stylized rotating cinema lens rings
      ctx.save();
      ctx.translate(w / 2, h / 2 - 14);
      ctx.strokeStyle = `hsla(${hueA} 85% 68% / 0.18)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 178 + Math.sin(t * 0.8) * 10, t * 0.15, t * 0.15 + Math.PI * 1.45);
      ctx.stroke();

      ctx.strokeStyle = `hsla(${hueA} 85% 68% / 0.12)`;
      ctx.beginPath();
      ctx.arc(0, 0, 224 - Math.sin(t * 0.6) * 8, -t * 0.11, -t * 0.11 + Math.PI * 1.2);
      ctx.stroke();
      ctx.restore();

      // Cinematic horizontal horizon lines (subtle parallax)
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 64) {
        const hill = Math.sin(x * 0.0045 + t * 0.25) * 28 + Math.cos(x * 0.009 - t * 0.15) * 14;
        ctx.lineTo(x, h * 0.72 + hill);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      // Chapter label & title
      const actFade = Math.min(1, (t - ch.start) / 0.8, (ch.end - t) / 0.8);
      ctx.save();
      ctx.globalAlpha = Math.max(0.2, actFade);
      ctx.textAlign = 'center';
      ctx.fillStyle = `hsl(${hueA} 92% 70%)`;
      ctx.font = '700 18px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(ch.label, w / 2, h / 2 - 58);

      ctx.fillStyle = '#f8f5ec';
      ctx.font = '800 58px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(ch.title, w / 2, h / 2 + 8);

      ctx.fillStyle = 'rgba(244, 246, 250, 0.72)';
      ctx.font = '500 22px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(ch.sub, w / 2, h / 2 + 52);
      ctx.restore();

      // Letterbox cinema bars
      const barH = 54;
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, w, barH);
      ctx.fillRect(0, h - barH, w, barH);

      // Subtle reel timecode & watermark in letterbox
      const mm = String(Math.floor(t / 60)).padStart(2, '0');
      const ss = String(Math.floor(t % 60)).padStart(2, '0');
      const ff = String(Math.floor((t % 1) * 24)).padStart(2, '0');
      ctx.fillStyle = 'rgba(245, 196, 81, 0.85)';
      ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`MIDNIGHT PROJECTION  ·  ${Math.round(p * 100)}%`, 28, h - 18);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(244, 246, 250, 0.72)';
      ctx.fillText(`TC 00:${mm}:${ss}:${ff}`, w - 28, h - 18);

      // Subtle progress line inside bottom letterbox
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(28, h - 42, w - 56, 3);
      ctx.fillStyle = `hsl(${hueA} 90% 62%)`;
      ctx.fillRect(28, h - 42, (w - 56) * p, 3);
    }

    function loop(now) {
      if (destroyed) return;
      const dt = Math.min(0.1, (now - lastTick) / 1000);
      lastTick = now;
      if (!paused) {
        curTime += dt * rate;
        if (curTime >= DURATION) {
          curTime = 0;
          paused = true;
          emit('pause');
          emit('ended');
        } else {
          emit('timeupdate');
        }
        updateAudio();
      }
      drawFrame(curTime);
      rafId = requestAnimationFrame(loop);
    }

    Object.defineProperties(emitter, {
      paused: { get: () => paused },
      muted: { get: () => muted, set: v => { muted = !!v; updateAudio(); } },
      volume: { get: () => volume, set: v => { volume = Math.max(0, Math.min(1, Number(v) || 0)); updateAudio(); } },
      duration: { get: () => DURATION },
      videoWidth: { get: () => canvas.width },
      videoHeight: { get: () => canvas.height },
      readyState: { get: () => 4 },
      seeking: { get: () => false },
      currentTime: {
        get: () => curTime,
        set: t => {
          curTime = Math.max(0, Math.min(DURATION, Number(t) || 0));
          drawFrame(curTime);
          emit('timeupdate');
          emit('seeked');
          updateAudio();
        }
      },
      playbackRate: {
        get: () => rate,
        set: r => {
          rate = Math.min(4, Math.max(0.25, Number(r) || 1));
          emit('ratechange');
        }
      },
      canvas: { get: () => canvas },
      isDemo: { get: () => true }
    });

    emitter.play = () => {
      ensureAmbientAudio();
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
      paused = false;
      lastTick = performance.now();
      updateAudio();
      emit('play');
      return Promise.resolve();
    };
    emitter.pause = () => {
      paused = true;
      updateAudio();
      emit('pause');
    };
    emitter.destroy = () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      try { padOscA?.stop(); padOscB?.stop(); audioCtx?.close(); } catch {}
      canvas.remove();
    };

    drawFrame(curTime);
    rafId = requestAnimationFrame(loop);
    setTimeout(() => emit('loadedmetadata'), 0);
    return emitter;
  };
})();
