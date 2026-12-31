/**
 * CatCursor Multi-Layered Web Audio Engine (Black Cat Edition)
 *
 * Offline, zero-fetch formant & Foley synthesis safe for file:// and macOS WKWebView:
 * - Formant vocal tract synthesis for 4 loud meow contours + 2 soft mew chirps (1.06x pitch)
 * - Soft cushioned paw swats (pat / double pats)
 * - Warm continuous purr loop (~26 Hz breath-modulated rumble)
 * - Tumble roll brush loop, dizzy spin-fall slide + soft thud, quiet sleep snooze loop
 * - Yarn wool rub & soft drop sounds
 * - Volume (0..100) and mute persistence in localStorage
 */
(function (global) {
  'use strict';

  const SOUND_KEY = 'cat-cursor-sound';
  const VOL_KEY = 'cat-cursor-volume';
  const BLACK_CAT_PITCH = 1.06;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function createNoiseBuffer(ctx, seconds = 2.0) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = clamp((b0 + b1 + b2 + white * 0.1848) * 0.16, -1, 1);
    }
    return buf;
  }

  function createWhiteNoiseBuffer(ctx, seconds = 1.5) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  const MEOW_VARIANTS = [
    // Classic bright "mrr-ee-ow"
    { dur: 0.46, f0: [520, 790, 710, 470], f1: [850, 1650, 1250, 780], f2: [1950, 2650, 2100, 1600], vib: 6.2 },
    // Short inquisitive "mew?"
    { dur: 0.36, f0: [560, 740, 830, 690], f1: [920, 1580, 1740, 1320], f2: [2050, 2750, 2850, 2200], vib: 5.5 },
    // Expressive long "mee-yaow!"
    { dur: 0.54, f0: [490, 820, 760, 430], f1: [800, 1780, 1420, 740], f2: [1850, 2800, 2250, 1520], vib: 6.8 },
    // Playful chirp-meow
    { dur: 0.40, f0: [610, 860, 680, 510], f1: [980, 1720, 1280, 860], f2: [2150, 2700, 2050, 1680], vib: 7.4 },
  ];

  const SOFT_MEWS = [
    { dur: 0.24, f0: [640, 780, 690, 580], f1: [1100, 1550, 1350, 1020], f2: [2200, 2600, 2350, 1950], vib: 5.0 },
    { dur: 0.21, f0: [680, 830, 760, 630], f1: [1150, 1620, 1440, 1100], f2: [2280, 2680, 2420, 2050], vib: 5.8 },
  ];

  const SLEEPY_MEWS = [
    // Soft drowsy "mrr-mew..."
    { dur: 0.42, f0: [430, 520, 460, 360], f1: [760, 1080, 920, 680], f2: [1650, 1980, 1750, 1420], vib: 4.2 },
    // Gentle sleepy sigh-mew
    { dur: 0.36, f0: [460, 540, 490, 390], f1: [800, 1140, 980, 720], f2: [1720, 2050, 1820, 1480], vib: 3.8 },
  ];

  function createCatAudio(options = {}) {
    let volume = 50;
    let muted = false;
    let enabled = true;
    let holidaySounds = !!options.holidaySounds;
    let petType = options.petType === 'macaw' ? 'macaw' : 'cat';

    try {
      const storage = typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
      if (storage) {
        enabled = storage.getItem(SOUND_KEY) !== 'off';
        const savedVol = storage.getItem(VOL_KEY);
        if (savedVol != null && !Number.isNaN(+savedVol)) {
          volume = clamp(+savedVol, 0, 100);
        }
      }
    } catch (_) {}

    if (options.volume != null) volume = clamp(+options.volume, 0, 100);
    if (options.muted != null) muted = !!options.muted;

    let ctx = null;
    let masterGain = null;
    let noiseBuf = null;
    let whiteNoiseBuf = null;
    let variantIdx = 0;
    let sleepStartedAt = -1e9;
    let wakeCheckTimer = null;
    let lastClockAudioTime = -1;
    let lastClockWallMs = 0;
    const lastPlayed = {};
    const activeLoops = {};

    function effectiveGain() {
      if (!enabled || muted || volume <= 0) return 0;
      return Math.pow(volume / 100, 1.45) * 0.85;
    }

    function syncMasterGain() {
      if (!ctx || !masterGain) return;
      const g = effectiveGain();
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(g, now, 0.025);
    }

    function teardownContext() {
      for (const k in activeLoops) {
        try {
          activeLoops[k].nodes.forEach((n) => {
            try { n.stop(); } catch (_) {}
          });
        } catch (_) {}
        delete activeLoops[k];
      }
      for (const k in lastPlayed) delete lastPlayed[k];
      if (ctx) {
        try { ctx.onstatechange = null; } catch (_) {}
        try {
          const p = ctx.close();
          if (p && p.catch) p.catch(() => {});
        } catch (_) {}
      }
      ctx = null;
      masterGain = null;
      noiseBuf = null;
      whiteNoiseBuf = null;
      lastClockAudioTime = -1;
      lastClockWallMs = 0;
    }

    function primeSilentBuffer() {
      if (!ctx || !masterGain) return;
      try {
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(masterGain);
        src.start(0);
      } catch (_) {}
    }

    function createFreshContext() {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return false;
      try {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = effectiveGain();
        masterGain.connect(ctx.destination);
        noiseBuf = createNoiseBuffer(ctx, 2.2);
        whiteNoiseBuf = createWhiteNoiseBuffer(ctx, 1.5);
        ctx.onstatechange = () => {
          if (!ctx || !enabled || muted) return;
          if (ctx.state === 'interrupted') {
            const p = ctx.resume();
            if (p && p.catch) p.catch(() => {});
          }
        };
        if (ctx.state === 'suspended') {
          const p = ctx.resume();
          if (p && p.catch) p.catch(() => {});
        }
        primeSilentBuffer();
        lastClockAudioTime = ctx.currentTime;
        lastClockWallMs = Date.now();
        return true;
      } catch (_) {
        ctx = null;
        masterGain = null;
        return false;
      }
    }

    function ensureContext() {
      if (!enabled || muted) return false;
      if (global.document && global.document.hidden) return false;
      if (!ctx || ctx.state === 'closed') {
        if (!createFreshContext()) return false;
      }
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      } else if (ctx.state === 'running') {
        // Detect zombie CoreAudio clock (state says running, but currentTime never advances)
        const nowWall = Date.now();
        if (lastClockWallMs > 0 && nowWall - lastClockWallMs > 1800) {
          if (ctx.currentTime <= lastClockAudioTime + 0.0005) {
            teardownContext();
            if (!createFreshContext()) return false;
          } else {
            lastClockAudioTime = ctx.currentTime;
            lastClockWallMs = nowWall;
          }
        } else if (lastClockWallMs === 0) {
          lastClockAudioTime = ctx.currentTime;
          lastClockWallMs = nowWall;
        }
      }
      syncMasterGain();
      return ctx.state === 'running';
    }

    function recoverAfterWake(force = false) {
      if (wakeCheckTimer) {
        clearTimeout(wakeCheckTimer);
        wakeCheckTimer = null;
      }
      stopAllLoops();
      if (!enabled || muted) {
        if (force || (ctx && (ctx.state === 'closed' || ctx.state === 'interrupted'))) {
          teardownContext();
        }
        return;
      }
      if (force || !ctx || ctx.state === 'closed' || ctx.state === 'interrupted') {
        teardownContext();
        createFreshContext();
        syncMasterGain();
      } else {
        try {
          const p = ctx.resume();
          if (p && p.catch) p.catch(() => {});
        } catch (_) {}
      }
      const beforeTime = ctx ? ctx.currentTime : 0;
      wakeCheckTimer = setTimeout(() => {
        wakeCheckTimer = null;
        if (!enabled || muted) return;
        const stuck = !ctx || ctx.state !== 'running' || ctx.currentTime <= beforeTime + 0.001;
        if (stuck) {
          teardownContext();
          createFreshContext();
        }
        syncMasterGain();
      }, 350);
    }

    function throttle(group, minGap) {
      if (!ctx) return false;
      const now = ctx.currentTime;
      if (now - (lastPlayed[group] == null ? -9 : lastPlayed[group]) < minGap) return false;
      lastPlayed[group] = now;
      return true;
    }

    // --- 1. Vocal Formant Meow (Cat) / Multi-Mode Call (Hyacinth Macaw) ---
    let lastMacawStyle = -1;
    let macawRealIdx = 0;

    function playMacawLegacyCall(now, loud) {
      const calls = [
        { dur: 0.30, f: [920, 1520, 1280, 860], fm: 38, fmDepth: 115 },
        { dur: 0.25, f: [1080, 1780, 1640, 1180], fm: 32, fmDepth: 90 },
        { dur: 0.34, f: [860, 1460, 1620, 940], fm: 42, fmDepth: 130 },
        { dur: 0.22, f: [1180, 1860, 1420, 1020], fm: 28, fmDepth: 75 },
      ];
      const preset = calls[(variantIdx = (variantIdx + 1) % calls.length)];
      const vary = 0.95 + Math.random() * 0.1;
      const dur = preset.dur;
      const t1 = now + dur * 0.22;
      const t2 = now + dur * 0.62;
      const t3 = now + dur;

      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(preset.f[0] * vary, now);
      saw.frequency.exponentialRampToValueAtTime(preset.f[1] * vary, t1);
      saw.frequency.exponentialRampToValueAtTime(preset.f[2] * vary, t2);
      saw.frequency.exponentialRampToValueAtTime(preset.f[3] * vary, t3);

      const fmOsc = ctx.createOscillator();
      fmOsc.type = 'sine';
      fmOsc.frequency.value = preset.fm;
      const fmGain = ctx.createGain();
      fmGain.gain.value = preset.fmDepth;
      fmOsc.connect(fmGain);
      fmGain.connect(saw.frequency);

      const formant = ctx.createBiquadFilter();
      formant.type = 'bandpass';
      formant.Q.value = 2.6;
      formant.frequency.setValueAtTime(1450 * vary, now);
      formant.frequency.exponentialRampToValueAtTime(2150 * vary, t1);
      formant.frequency.exponentialRampToValueAtTime(1350 * vary, t3);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3100;

      const env = ctx.createGain();
      const amp = 0.24 * (0.7 + 0.3 * clamp(loud, 0, 1));
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(amp, now + 0.025);
      env.gain.setValueAtTime(amp * 0.85, t2);
      env.gain.exponentialRampToValueAtTime(0.0001, t3 + 0.03);

      saw.connect(formant);
      formant.connect(lp);
      lp.connect(env);
      env.connect(masterGain);

      saw.start(now); fmOsc.start(now);
      saw.stop(t3 + 0.05); fmOsc.stop(t3 + 0.05);
    }

    function playMacawRealisticCall(now, loud) {
      const presets = [
        { dur: 0.36, f0: [520, 780, 690, 440], f1: [980, 1680, 1340, 880], f2: [2050, 2920, 2380, 1780], rasp: 44, raspD: 95, noiseAmt: 0.24 },
        { dur: 0.24, f0: [580, 890, 940, 660], f1: [1120, 1850, 1980, 1280], f2: [2200, 3100, 2850, 2100], rasp: 36, raspD: 70, noiseAmt: 0.18 },
        { dur: 0.40, f0: [460, 720, 760, 410], f1: [900, 1560, 1420, 820], f2: [1880, 2680, 2240, 1650], rasp: 52, raspD: 115, noiseAmt: 0.28 },
      ];
      const p = presets[(macawRealIdx = (macawRealIdx + 1) % presets.length)];
      const v = 0.96 + Math.random() * 0.08;
      const t1 = now + p.dur * 0.2;
      const t2 = now + p.dur * 0.6;
      const t3 = now + p.dur;

      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      const tri = ctx.createOscillator();
      tri.type = 'triangle';
      for (const o of [saw, tri]) {
        o.frequency.setValueAtTime(p.f0[0] * v, now);
        o.frequency.exponentialRampToValueAtTime(p.f0[1] * v, t1);
        o.frequency.exponentialRampToValueAtTime(p.f0[2] * v, t2);
        o.frequency.exponentialRampToValueAtTime(p.f0[3] * v, t3);
      }

      const fm = ctx.createOscillator();
      fm.type = 'sine';
      fm.frequency.value = p.rasp;
      const fmG = ctx.createGain();
      fmG.gain.setValueAtTime(p.raspD * 1.2, now);
      fmG.gain.exponentialRampToValueAtTime(p.raspD * 0.55, t3);
      fm.connect(fmG);
      fmG.connect(saw.frequency);
      fmG.connect(tri.frequency);

      const breath = ctx.createBufferSource();
      breath.buffer = noiseBuf;
      const breathG = ctx.createGain();
      breathG.gain.setValueAtTime(p.noiseAmt, now);
      breathG.gain.exponentialRampToValueAtTime(0.03, t3);

      const mix = ctx.createGain();
      const sg = ctx.createGain(); sg.gain.value = 0.55;
      const tg = ctx.createGain(); tg.gain.value = 0.48;
      saw.connect(sg); sg.connect(mix);
      tri.connect(tg); tg.connect(mix);
      breath.connect(breathG); breathG.connect(mix);

      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass'; f1.Q.value = 3.2;
      f1.frequency.setValueAtTime(p.f1[0] * v, now);
      f1.frequency.exponentialRampToValueAtTime(p.f1[1] * v, t1);
      f1.frequency.exponentialRampToValueAtTime(p.f1[2] * v, t2);
      f1.frequency.exponentialRampToValueAtTime(p.f1[3] * v, t3);

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass'; f2.Q.value = 4.0;
      f2.frequency.setValueAtTime(p.f2[0] * v, now);
      f2.frequency.exponentialRampToValueAtTime(p.f2[1] * v, t1);
      f2.frequency.exponentialRampToValueAtTime(p.f2[2] * v, t2);
      f2.frequency.exponentialRampToValueAtTime(p.f2[3] * v, t3);
      const f2G = ctx.createGain(); f2G.gain.value = 0.62;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 3300;

      const amp = 0.36 * (0.7 + 0.3 * clamp(loud, 0, 1));
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(amp, now + 0.022);
      env.gain.setValueAtTime(amp * 0.86, t2);
      env.gain.exponentialRampToValueAtTime(0.0001, t3 + 0.035);

      mix.connect(f1); mix.connect(f2);
      f1.connect(lp); f2.connect(f2G); f2G.connect(lp);
      lp.connect(env); env.connect(masterGain);

      saw.start(now); tri.start(now); fm.start(now); breath.start(now, Math.random() * 0.6);
      const end = t3 + 0.05;
      saw.stop(end); tri.stop(end); fm.stop(end); breath.stop(end);
    }

    function playMacawWhistle(now, loud) {
      const v = 0.97 + Math.random() * 0.06;
      const amp = 0.22 * (0.7 + 0.3 * clamp(loud, 0, 1));
      const notes = [
        { del: 0, dur: 0.14, f: [1220, 2180, 2240] },
        { del: 0.18, dur: 0.28, f: [1580, 2480, 1420] },
      ];
      for (const n of notes) {
        const t0 = now + n.del;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.f[0] * v, t0);
        osc.frequency.exponentialRampToValueAtTime(n.f[1] * v, t0 + n.dur * 0.48);
        osc.frequency.exponentialRampToValueAtTime(n.f[2] * v, t0 + n.dur);

        const air = ctx.createBufferSource();
        air.buffer = whiteNoiseBuf;
        const airF = ctx.createBiquadFilter();
        airF.type = 'bandpass'; airF.frequency.value = 2600; airF.Q.value = 4.5;
        const airG = ctx.createGain();
        airG.gain.value = 0.032;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.exponentialRampToValueAtTime(amp, t0 + 0.02);
        env.gain.setValueAtTime(amp * 0.9, t0 + n.dur * 0.72);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur + 0.02);

        osc.connect(env);
        air.connect(airF); airF.connect(airG); airG.connect(env);
        env.connect(masterGain);
        osc.start(t0); air.start(t0, Math.random() * 0.5);
        osc.stop(t0 + n.dur + 0.03); air.stop(t0 + n.dur + 0.03);
      }
    }

    function playMacawCall(loud = 1, sleepy = false) {
      const isSleepy = !!sleepy;
      if (!throttle('meow', isSleepy ? 0.28 : 0.36)) return;

      const now = ctx.currentTime;
      if (isSleepy) {
        // Gentle low sleepy parrot coo
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(620, now);
        osc.frequency.exponentialRampToValueAtTime(510, now + 0.14);
        osc.frequency.exponentialRampToValueAtTime(430, now + 0.28);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1400;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.exponentialRampToValueAtTime(0.11, now + 0.05);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
        osc.connect(lp); lp.connect(env); env.connect(masterGain);
        osc.start(now); osc.stop(now + 0.32);
        return;
      }

      // Random roster across the 3 approved voices: Legacy v1.4, Realistic Macaw, Playful Whistle
      let style = Math.floor(Math.random() * 3);
      if (style === lastMacawStyle) style = (style + 1 + Math.floor(Math.random() * 2)) % 3;
      lastMacawStyle = style;

      if (style === 0) playMacawLegacyCall(now, loud);
      else if (style === 1) playMacawRealisticCall(now, loud);
      else playMacawWhistle(now, loud);
    }

    function playMacawDisplay() {
      if (!ensureContext() || !throttle('macawDisplay', 0.6)) return;
      const now = ctx.currentTime;
      // Wide majestic wing spread whoosh
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 1.0;
      bp.frequency.setValueAtTime(220, now);
      bp.frequency.exponentialRampToValueAtTime(640, now + 0.18);
      bp.frequency.exponentialRampToValueAtTime(260, now + 0.42);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.32, now + 0.09);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);
      src.connect(bp); bp.connect(g); g.connect(masterGain);
      src.start(now, Math.random() * 0.5); src.stop(now + 0.48);

      // Short proud warm call
      const t0 = now + 0.14;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(620, t0);
      osc.frequency.exponentialRampToValueAtTime(980, t0 + 0.08);
      osc.frequency.exponentialRampToValueAtTime(760, t0 + 0.22);
      const fm = ctx.createOscillator(); fm.frequency.value = 34;
      const fmG = ctx.createGain(); fmG.gain.value = 55;
      fm.connect(fmG); fmG.connect(osc.frequency);
      const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 1550; f1.Q.value = 2.6;
      const eg = ctx.createGain();
      eg.gain.setValueAtTime(0.0001, t0);
      eg.gain.exponentialRampToValueAtTime(0.22, t0 + 0.025);
      eg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.25);
      osc.connect(f1); f1.connect(eg); eg.connect(masterGain);
      osc.start(t0); fm.start(t0);
      osc.stop(t0 + 0.27); fm.stop(t0 + 0.27);
    }

    function playMacawRuffle() {
      if (!ensureContext() || !throttle('macawRuffle', 0.4)) return;
      const now = ctx.currentTime;
      for (let i = 0; i < 5; i++) {
        const t0 = now + i * 0.048;
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1150 + i * 160;
        bp.Q.value = 1.5;
        const g = ctx.createGain();
        const peak = 0.22 * (1 - i * 0.14);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(peak, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.065);
        src.connect(bp); bp.connect(g); g.connect(masterGain);
        src.start(t0, Math.random() * 0.8); src.stop(t0 + 0.075);
      }
    }

    function playMeow(loud = 1, sleepy = false) {
      if (!ensureContext()) return;
      if (petType === 'macaw') {
        playMacawCall(loud, sleepy);
        return;
      }
      const isSleepy = !!sleepy;
      const isLoud = !isSleepy && loud > 0.5;
      if (!throttle('meow', isLoud ? 0.42 : 0.24)) return;

      const preset = isSleepy
        ? SLEEPY_MEWS[Math.floor(Math.random() * SLEEPY_MEWS.length)]
        : isLoud
          ? MEOW_VARIANTS[(variantIdx = (variantIdx + 1 + Math.floor(Math.random() * 2)) % MEOW_VARIANTS.length)]
          : SOFT_MEWS[Math.floor(Math.random() * SOFT_MEWS.length)];

      const now = ctx.currentTime;
      const pitch = BLACK_CAT_PITCH * (isSleepy ? (0.93 + Math.random() * 0.05) : (0.97 + Math.random() * 0.06));
      const dur = preset.dur;
      const amp = isSleepy
        ? 0.14
        : (isLoud ? 0.34 : 0.19) * (0.65 + 0.35 * clamp(loud, 0, 1));

      // Glottal source: blended sawtooth + triangle + vibrato
      const saw = ctx.createOscillator();
      const tri = ctx.createOscillator();
      const sawGain = ctx.createGain();
      const triGain = ctx.createGain();
      saw.type = 'sawtooth';
      tri.type = 'triangle';
      sawGain.gain.value = 0.42;
      triGain.gain.value = 0.68;

      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.value = preset.vib;
      lfoGain.gain.setValueAtTime(0.5, now);
      lfoGain.gain.linearRampToValueAtTime(11, now + dur * 0.65);
      lfo.connect(lfoGain);
      lfoGain.connect(saw.frequency);
      lfoGain.connect(tri.frequency);

      const t1 = now + dur * 0.18;
      const t2 = now + dur * 0.56;
      const t3 = now + dur;
      for (const osc of [saw, tri]) {
        osc.frequency.setValueAtTime(preset.f0[0] * pitch, now);
        osc.frequency.exponentialRampToValueAtTime(preset.f0[1] * pitch, t1);
        osc.frequency.exponentialRampToValueAtTime(preset.f0[2] * pitch, t2);
        osc.frequency.exponentialRampToValueAtTime(preset.f0[3] * pitch, t3);
      }

      // Soft breath noise into vocal tract
      const breath = ctx.createBufferSource();
      breath.buffer = noiseBuf;
      const breathGain = ctx.createGain();
      breathGain.gain.setValueAtTime(0.05, now);
      breathGain.gain.exponentialRampToValueAtTime(0.008, t3);

      const sourceMix = ctx.createGain();
      saw.connect(sawGain); sawGain.connect(sourceMix);
      tri.connect(triGain); triGain.connect(sourceMix);
      breath.connect(breathGain); breathGain.connect(sourceMix);

      // Two main cat vocal-tract formant resonators + lowpass warmth
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.Q.value = 4.2;
      f1.frequency.setValueAtTime(preset.f1[0] * pitch, now);
      f1.frequency.exponentialRampToValueAtTime(preset.f1[1] * pitch, t1);
      f1.frequency.exponentialRampToValueAtTime(preset.f1[2] * pitch, t2);
      f1.frequency.exponentialRampToValueAtTime(preset.f1[3] * pitch, t3);

      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.Q.value = 5.0;
      f2.frequency.setValueAtTime(preset.f2[0] * pitch, now);
      f2.frequency.exponentialRampToValueAtTime(preset.f2[1] * pitch, t1);
      f2.frequency.exponentialRampToValueAtTime(preset.f2[2] * pitch, t2);
      f2.frequency.exponentialRampToValueAtTime(preset.f2[3] * pitch, t3);

      const f2Gain = ctx.createGain();
      f2Gain.gain.value = 0.52;

      const warmth = ctx.createBiquadFilter();
      warmth.type = 'lowpass';
      warmth.frequency.value = isSleepy ? 1850 : 3400;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(amp, now + (isSleepy ? 0.085 : 0.042));
      env.gain.setValueAtTime(amp * 0.92, t2);
      env.gain.exponentialRampToValueAtTime(0.0001, t3 + 0.03);

      sourceMix.connect(f1);
      sourceMix.connect(f2);
      f1.connect(warmth);
      f2.connect(f2Gain);
      f2Gain.connect(warmth);
      warmth.connect(env);
      env.connect(masterGain);

      saw.start(now); tri.start(now); lfo.start(now); breath.start(now);
      const stopAt = t3 + 0.05;
      saw.stop(stopAt); tri.stop(stopAt); lfo.stop(stopAt); breath.stop(stopAt);
    }

    // --- 2. Cushioned Paw Swat (Cat) / Beak Peck & Wing Flap (Macaw) ---
    function playPaw(side = 'left') {
      if (!ensureContext()) return;
      if (!throttle('paw', 0.045)) return;

      if (petType === 'macaw') {
        const now = ctx.currentTime;
        if (side === 'both') {
          // Soft airy double-wing flap whoosh
          for (const [delay, freq] of [[0, 420], [0.09, 360]]) {
            const t0 = now + delay;
            const src = ctx.createBufferSource();
            src.buffer = noiseBuf;
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(freq, t0);
            bp.frequency.exponentialRampToValueAtTime(freq * 0.55, t0 + 0.11);
            bp.Q.value = 1.2;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.exponentialRampToValueAtTime(0.24, t0 + 0.02);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);
            src.connect(bp); bp.connect(g); g.connect(masterGain);
            src.start(t0, Math.random() * 0.7);
            src.stop(t0 + 0.14);
          }
        } else {
          // Crisp dry wooden beak click (transient + resonant body)
          const vary = 0.93 + Math.random() * 0.14;
          const click = ctx.createBufferSource();
          click.buffer = whiteNoiseBuf;
          const hp = ctx.createBiquadFilter();
          hp.type = 'bandpass';
          hp.frequency.value = 2600 * vary;
          hp.Q.value = 2.4;
          const cg = ctx.createGain();
          cg.gain.setValueAtTime(0.0001, now);
          cg.gain.exponentialRampToValueAtTime(0.28, now + 0.002);
          cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
          click.connect(hp); hp.connect(cg); cg.connect(masterGain);
          click.start(now, Math.random() * 0.5);
          click.stop(now + 0.02);

          const tap = ctx.createOscillator();
          tap.type = 'triangle';
          tap.frequency.setValueAtTime(920 * vary, now);
          tap.frequency.exponentialRampToValueAtTime(250 * vary, now + 0.036);
          const env = ctx.createGain();
          env.gain.setValueAtTime(0.0001, now);
          env.gain.exponentialRampToValueAtTime(0.24, now + 0.003);
          env.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
          tap.connect(env); env.connect(masterGain);
          tap.start(now); tap.stop(now + 0.05);
        }
        return;
      }

      const isBoth = side === 'both';
      const triggerHit = (delay, gainScale, pitchScale) => {
        const t0 = ctx.currentTime + delay;
        const thump = ctx.createOscillator();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(195 * pitchScale, t0);
        thump.frequency.exponentialRampToValueAtTime(58 * pitchScale, t0 + 0.075);

        const thumpEnv = ctx.createGain();
        thumpEnv.gain.setValueAtTime(0.0001, t0);
        thumpEnv.gain.exponentialRampToValueAtTime(0.28 * gainScale, t0 + 0.006);
        thumpEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);

        const pad = ctx.createBufferSource();
        pad.buffer = noiseBuf;
        const padFilter = ctx.createBiquadFilter();
        padFilter.type = 'bandpass';
        padFilter.frequency.value = 920 * pitchScale;
        padFilter.Q.value = 1.4;

        const padEnv = ctx.createGain();
        padEnv.gain.setValueAtTime(0.0001, t0);
        padEnv.gain.exponentialRampToValueAtTime(0.16 * gainScale, t0 + 0.004);
        padEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);

        thump.connect(thumpEnv);
        thumpEnv.connect(masterGain);
        pad.connect(padFilter);
        padFilter.connect(padEnv);
        padEnv.connect(masterGain);

        thump.start(t0);
        pad.start(t0, Math.random() * 0.8);
        thump.stop(t0 + 0.1);
        pad.stop(t0 + 0.07);
      };

      const vary = 0.92 + Math.random() * 0.16;
      if (isBoth) {
        triggerHit(0, 1.15, vary * 0.95);
        triggerHit(0.022, 0.95, vary * 1.08);
      } else {
        triggerHit(0, 0.9, vary);
      }
    }

    // --- 3. One-shot Foley: Yarn Rub, Yarn Drop, Spin-Fall ---
    function playRub() {
      if (!ensureContext() || !throttle('rub', 0.12)) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(620, now);
      bp.frequency.linearRampToValueAtTime(1180, now + 0.16);
      bp.Q.value = 1.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      src.connect(bp); bp.connect(g); g.connect(masterGain);
      src.start(now, Math.random() * 0.5);
      src.stop(now + 0.24);
    }

    function playDrop() {
      if (!ensureContext() || !throttle('drop', 0.08)) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
      osc.connect(g); g.connect(masterGain);
      osc.start(now); osc.stop(now + 0.11);
    }

    function playFall() {
      if (!ensureContext() || !throttle('fall', 0.4)) return;
      const now = ctx.currentTime;
      if (petType === 'macaw') {
        // Startled short "krya!" + rapid wing flutters + soft feathered landing puff
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(760, now);
        osc.frequency.exponentialRampToValueAtTime(1180, now + 0.07);
        osc.frequency.exponentialRampToValueAtTime(520, now + 0.22);
        const fm = ctx.createOscillator();
        fm.frequency.value = 54;
        const fmG = ctx.createGain();
        fmG.gain.value = 110;
        fm.connect(fmG); fmG.connect(osc.frequency);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 2.4;
        const eg = ctx.createGain();
        eg.gain.setValueAtTime(0.0001, now);
        eg.gain.exponentialRampToValueAtTime(0.26, now + 0.015);
        eg.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        osc.connect(bp); bp.connect(eg); eg.connect(masterGain);
        osc.start(now); fm.start(now);
        osc.stop(now + 0.26); fm.stop(now + 0.26);

        for (let i = 0; i < 4; i++) {
          const t0 = now + 0.16 + i * 0.11;
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          const f = ctx.createBiquadFilter();
          f.type = 'bandpass'; f.frequency.value = 460 - i * 40; f.Q.value = 1.2;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(0.24, t0 + 0.018);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.095);
          src.connect(f); f.connect(g); g.connect(masterGain);
          src.start(t0, Math.random() * 0.6); src.stop(t0 + 0.11);
        }

        const tLand = now + 0.68;
        const thud = ctx.createOscillator();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(140, tLand);
        thud.frequency.exponentialRampToValueAtTime(48, tLand + 0.12);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.0001, tLand);
        tg.gain.exponentialRampToValueAtTime(0.22, tLand + 0.01);
        tg.gain.exponentialRampToValueAtTime(0.0001, tLand + 0.14);
        thud.connect(tg); tg.connect(masterGain);
        thud.start(tLand); thud.stop(tLand + 0.16);
        return;
      }
      // Dizzy warble whistle during spin, followed by soft flop at ~2.05s (0.57 * 3.6s)
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoG = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now + 0.12);
      osc.frequency.exponentialRampToValueAtTime(310, now + 1.45);
      lfo.frequency.value = 13;
      lfoG.gain.value = 42;
      lfo.connect(lfoG);
      lfoG.connect(osc.frequency);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.09, now + 0.2);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);
      osc.connect(g); g.connect(masterGain);
      osc.start(now + 0.08); lfo.start(now + 0.08);
      osc.stop(now + 1.55); lfo.stop(now + 1.55);

      // Soft body flop at topple moment
      const tFlop = now + 2.02;
      const thud = ctx.createOscillator();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(125, tFlop);
      thud.frequency.exponentialRampToValueAtTime(42, tFlop + 0.16);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, tFlop - 0.01);
      tg.gain.linearRampToValueAtTime(0.24, tFlop + 0.012);
      tg.gain.exponentialRampToValueAtTime(0.0001, tFlop + 0.18);
      thud.connect(tg); tg.connect(masterGain);
      thud.start(tFlop - 0.01);
      thud.stop(tFlop + 0.2);
    }

    // --- 3b. Holiday Procedural Sounds (Bell, Glass Ornament, Snow Crunch) ---
    function playBell(intensity = 1) {
      if (!holidaySounds || !ensureContext() || !throttle('bell', 0.28)) return;
      const now = ctx.currentTime;
      const gainScale = clamp(intensity, 0.4, 1.2);

      // Authentic tiny cat-collar jingle bell via inharmonic FM metallic synthesis
      const strikeBell = (delay, scale) => {
        const t0 = now + delay;
        const base = (4300 + Math.random() * 420);
        const dur = 0.14 + Math.random() * 0.04;

        const carrier = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modGain = ctx.createGain();
        const out = ctx.createGain();
        const bp = ctx.createBiquadFilter();

        // Inharmonic ratio (~1.414) creates crisp brass jingle shimmer
        carrier.type = 'sine';
        carrier.frequency.setValueAtTime(base, t0);
        mod.type = 'sine';
        mod.frequency.setValueAtTime(base * 1.414, t0);

        // High FM index on impact that decays quickly -> metallic "ching" attack, clean airy tail
        modGain.gain.setValueAtTime(base * 0.95, t0);
        modGain.gain.exponentialRampToValueAtTime(base * 0.08, t0 + 0.055);
        modGain.gain.exponentialRampToValueAtTime(1, t0 + dur);

        bp.type = 'bandpass';
        bp.frequency.value = base * 1.15;
        bp.Q.value = 1.4;

        out.gain.setValueAtTime(0.0001, t0);
        out.gain.exponentialRampToValueAtTime(0.11 * scale, t0 + 0.002);
        out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(bp);
        bp.connect(out);
        out.connect(masterGain);

        carrier.start(t0);
        mod.start(t0);
        carrier.stop(t0 + dur + 0.02);
        mod.stop(t0 + dur + 0.02);

        // Secondary shimmer overtone (tiny sphere resonance)
        const hi = ctx.createOscillator();
        const hiG = ctx.createGain();
        hi.type = 'sine';
        hi.frequency.setValueAtTime(base * 1.82, t0);
        hiG.gain.setValueAtTime(0.0001, t0);
        hiG.gain.exponentialRampToValueAtTime(0.042 * scale, t0 + 0.002);
        hiG.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.72);
        hi.connect(hiG);
        hiG.connect(masterGain);
        hi.start(t0);
        hi.stop(t0 + dur);
      };

      // Organic 2-hit collar jingle with slight random timing
      strikeBell(0, gainScale);
      if (Math.random() < 0.75) {
        strikeBell(0.038 + Math.random() * 0.028, gainScale * (0.55 + Math.random() * 0.25));
      }
    }

    function playOrnamentChime(intensity = 1) {
      if (!holidaySounds || !ensureContext() || !throttle('ornament', 0.09)) return;
      const now = ctx.currentTime;
      const vary = 0.93 + Math.random() * 0.15;
      const gainScale = clamp(intensity, 0.5, 1.4);
      const partials = [
        [1680 * vary, 0.34, 0.48],
        [3370 * vary, 0.21, 0.36],
        [4720 * vary, 0.12, 0.26],
      ];

      for (const [freq, amp, dur] of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(amp * gainScale, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        osc.connect(g);
        g.connect(masterGain);
        osc.start(now);
        osc.stop(now + dur + 0.03);
      }

      // Crisp glass tap transient
      const tap = ctx.createOscillator();
      tap.type = 'triangle';
      tap.frequency.setValueAtTime(4200 * vary, now);
      tap.frequency.exponentialRampToValueAtTime(1900 * vary, now + 0.025);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, now);
      tg.gain.exponentialRampToValueAtTime(0.18 * gainScale, now + 0.002);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
      tap.connect(tg);
      tg.connect(masterGain);
      tap.start(now);
      tap.stop(now + 0.035);
    }

    function playWalnutKnock(intensity = 1, kind = 'peck') {
      if (!ensureContext() || !throttle('walnut', kind === 'bounce' ? 0.075 : 0.055)) return;
      const now = ctx.currentTime;
      const vary = 0.92 + Math.random() * 0.16;
      const gainScale = clamp(intensity, 0.35, 1.35);

      if (kind === 'bounce') {
        // Muted wooden thud when bouncing off screen edges or floor
        const thud = ctx.createOscillator();
        thud.type = 'triangle';
        thud.frequency.setValueAtTime(410 * vary, now);
        thud.frequency.exponentialRampToValueAtTime(165 * vary, now + 0.048);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.0001, now);
        tg.gain.exponentialRampToValueAtTime(0.18 * gainScale, now + 0.004);
        tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
        thud.connect(tg); tg.connect(masterGain);
        thud.start(now); thud.stop(now + 0.06);
        return;
      }

      // Crisp resonant walnut shell knock on beak peck / nudge
      const crack = ctx.createBufferSource();
      crack.buffer = whiteNoiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2850 * vary;
      bp.Q.value = 2.6;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, now);
      cg.gain.exponentialRampToValueAtTime(0.28 * gainScale, now + 0.002);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
      crack.connect(bp); bp.connect(cg); cg.connect(masterGain);
      crack.start(now, Math.random() * 0.5); crack.stop(now + 0.022);

      for (const [f0, f1, amp, dur] of [
        [1180 * vary, 620 * vary, 0.22, 0.055],
        [540 * vary, 260 * vary, 0.24, 0.065],
      ]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f1, now + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.exponentialRampToValueAtTime(amp * gainScale, now + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.008);
        osc.connect(g); g.connect(masterGain);
        osc.start(now); osc.stop(now + dur + 0.015);
      }
    }

    function playSnowCrunch(intensity = 1) {
      if (!holidaySounds || !ensureContext() || !throttle('snow', 0.11)) return;
      const now = ctx.currentTime;
      const gainScale = clamp(intensity, 0.5, 1.35);

      // Single cohesive soft snow-poof body
      const poof = ctx.createBufferSource();
      poof.buffer = noiseBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(560, now);
      lp.frequency.exponentialRampToValueAtTime(210, now + 0.12);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.0001, now);
      pg.gain.exponentialRampToValueAtTime(0.46 * gainScale, now + 0.015);
      pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
      poof.connect(lp);
      lp.connect(pg);
      pg.connect(masterGain);
      poof.start(now, Math.random() * 0.9);
      poof.stop(now + 0.14);

      // Smooth silky snow-brush layer synced at t=now (no staggered crackle)
      const brush = ctx.createBufferSource();
      brush.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1450 + Math.random() * 200, now);
      bp.frequency.exponentialRampToValueAtTime(780, now + 0.095);
      bp.Q.value = 0.85;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.0001, now);
      bg.gain.exponentialRampToValueAtTime(0.24 * gainScale, now + 0.016);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);
      brush.connect(bp);
      bp.connect(bg);
      bg.connect(masterGain);
      brush.start(now, Math.random() * 0.9);
      brush.stop(now + 0.12);
    }

    // --- 4. Continuous Loops: Purr, Roll, Sleep ---
    function setLoop(name, shouldPlay) {
      const existing = activeLoops[name];
      if (shouldPlay && !existing) {
        if (!ensureContext()) return;
        const now = ctx.currentTime;
        const outGain = ctx.createGain();
        outGain.gain.setValueAtTime(0.0001, now);
        outGain.connect(masterGain);
        const nodes = [];

        if (name === 'purr') {
          if (petType === 'macaw') {
            // Soft happy parrot beak-grind / gentle warm warble
            const carrier = ctx.createOscillator();
            carrier.type = 'triangle';
            carrier.frequency.value = 310;
            const lfo = ctx.createOscillator();
            lfo.type = 'sine';
            lfo.frequency.value = 4.6;
            const lfoD = ctx.createGain();
            lfoD.gain.value = 42;
            lfo.connect(lfoD);
            lfoD.connect(carrier.frequency);

            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.value = 720;

            const ampLfo = ctx.createOscillator();
            ampLfo.type = 'sine';
            ampLfo.frequency.value = 1.4;
            const ampD = ctx.createGain();
            ampD.gain.value = 0.032;
            const modGain = ctx.createGain();
            modGain.gain.value = 0.052;
            ampLfo.connect(ampD);
            ampD.connect(modGain.gain);

            carrier.connect(lp);
            lp.connect(modGain);
            modGain.connect(outGain);
            outGain.gain.linearRampToValueAtTime(0.85, now + 0.25);
            carrier.start(now); lfo.start(now); ampLfo.start(now);
            nodes.push(carrier, lfo, ampLfo);
          } else {
          // Warm ~26.5 Hz cat purr pulse + breath envelope
          const carrier = ctx.createOscillator();
          carrier.type = 'sawtooth';
          carrier.frequency.value = 26.5 * BLACK_CAT_PITCH;

          const sub = ctx.createOscillator();
          sub.type = 'triangle';
          sub.frequency.value = 53 * BLACK_CAT_PITCH;
          const subG = ctx.createGain();
          subG.gain.value = 0.35;

          const breathLfo = ctx.createOscillator();
          breathLfo.type = 'sine';
          breathLfo.frequency.value = 0.65;
          const breathDepth = ctx.createGain();
          breathDepth.gain.value = 0.09;

          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 260;
          lp.Q.value = 1.6;

          const modGain = ctx.createGain();
          modGain.gain.value = 0.16;
          breathLfo.connect(breathDepth);
          breathDepth.connect(modGain.gain);

          carrier.connect(lp);
          sub.connect(subG); subG.connect(lp);
          lp.connect(modGain);
          modGain.connect(outGain);

          outGain.gain.linearRampToValueAtTime(0.95, now + 0.32);
          carrier.start(now); sub.start(now); breathLfo.start(now);
          nodes.push(carrier, sub, breathLfo);
          }
        } else if (name === 'fly') {
          // Subtle soft wingbeat air-whoosh loop during macaw flight
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          src.loop = true;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 390;
          bp.Q.value = 1.1;

          const flapLfo = ctx.createOscillator();
          flapLfo.type = 'sine';
          flapLfo.frequency.value = 2.8;
          const flapDepth = ctx.createGain();
          flapDepth.gain.value = 0.042;

          const modGain = ctx.createGain();
          modGain.gain.value = 0.055;
          flapLfo.connect(flapDepth);
          flapDepth.connect(modGain.gain);

          src.connect(bp);
          bp.connect(modGain);
          modGain.connect(outGain);

          outGain.gain.linearRampToValueAtTime(0.75, now + 0.1);
          src.start(now); flapLfo.start(now);
          nodes.push(src, flapLfo);
        } else if (name === 'roll') {
          if (petType === 'macaw') {
            // Aerial barrel-roll wind whoosh loop
            const src = ctx.createBufferSource();
            src.buffer = noiseBuf;
            src.loop = true;
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.value = 640;
            bp.Q.value = 2.0;

            const freqLfo = ctx.createOscillator();
            freqLfo.type = 'sine';
            freqLfo.frequency.value = 2.2;
            const freqDepth = ctx.createGain();
            freqDepth.gain.value = 280;
            freqLfo.connect(freqDepth);
            freqDepth.connect(bp.frequency);

            const modGain = ctx.createGain();
            modGain.gain.value = 0.16;

            src.connect(bp);
            bp.connect(modGain);
            modGain.connect(outGain);

            outGain.gain.linearRampToValueAtTime(0.85, now + 0.08);
            src.start(now); freqLfo.start(now);
            nodes.push(src, freqLfo);
          } else {
          // Soft rhythmic tumbling fur brush
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          src.loop = true;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 540;
          bp.Q.value = 1.5;

          const spinLfo = ctx.createOscillator();
          spinLfo.frequency.value = 4.2;
          const spinDepth = ctx.createGain();
          spinDepth.gain.value = 0.07;

          const modGain = ctx.createGain();
          modGain.gain.value = 0.11;
          spinLfo.connect(spinDepth);
          spinDepth.connect(modGain.gain);

          src.connect(bp);
          bp.connect(modGain);
          modGain.connect(outGain);

          outGain.gain.linearRampToValueAtTime(0.85, now + 0.08);
          src.start(now); spinLfo.start(now);
          nodes.push(src, spinLfo);
          }
        } else if (name === 'sleep') {
          // Quiet cozy snooze breath
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          src.loop = true;
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 380;

          const snoozeLfo = ctx.createOscillator();
          snoozeLfo.type = 'sine';
          snoozeLfo.frequency.value = 0.28;
          const snoozeDepth = ctx.createGain();
          snoozeDepth.gain.value = 0.032;

          const modGain = ctx.createGain();
          modGain.gain.value = 0.034;
          snoozeLfo.connect(snoozeDepth);
          snoozeDepth.connect(modGain.gain);

          src.connect(lp);
          lp.connect(modGain);
          modGain.connect(outGain);

          outGain.gain.linearRampToValueAtTime(0.75, now + 1.1);
          src.start(now); snoozeLfo.start(now);
          nodes.push(src, snoozeLfo);
        }

        activeLoops[name] = { gain: outGain, nodes };
      } else if (!shouldPlay && existing && ctx) {
        const now = ctx.currentTime;
        const fadeOut = name === 'roll' ? 0.12 : name === 'purr' ? 0.45 : 0.9;
        existing.gain.gain.cancelScheduledValues(now);
        existing.gain.gain.setTargetAtTime(0, now, fadeOut / 3);
        const stopAt = now + fadeOut * 2;
        existing.nodes.forEach((n) => {
          try {
            n.stop(stopAt);
          } catch (_) {}
        });
        delete activeLoops[name];
      }
    }

    function playBonk() {
      if (!ensureContext()) return;
      if (!throttle('bonk', 0.25)) return;
      const now = ctx.currentTime;

      // Comedic muffled wall thud ("bonk!")
      const thud = ctx.createOscillator();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(195, now);
      thud.frequency.exponentialRampToValueAtTime(52, now + 0.16);
      const thudGain = ctx.createGain();
      thudGain.gain.setValueAtTime(0.0001, now);
      thudGain.gain.linearRampToValueAtTime(0.42, now + 0.008);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      thud.connect(thudGain);
      thudGain.connect(masterGain);
      thud.start(now);
      thud.stop(now + 0.24);

      // Subtle hollow woody knock harmonic
      const knock = ctx.createOscillator();
      knock.type = 'sine';
      knock.frequency.setValueAtTime(420, now);
      knock.frequency.exponentialRampToValueAtTime(210, now + 0.07);
      const knockGain = ctx.createGain();
      knockGain.gain.setValueAtTime(0.0001, now);
      knockGain.gain.linearRampToValueAtTime(0.18, now + 0.004);
      knockGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      knock.connect(knockGain);
      knockGain.connect(masterGain);
      knock.start(now);
      knock.stop(now + 0.11);
    }

    function stopAllLoops() {
      for (const k in activeLoops) setLoop(k, false);
    }

    function onStateChange(nextState, prevState) {
      if (nextState === 'stretch') playRub();
      else if (prevState === 'stretch' && nextState !== 'spinFall') playDrop();

      if (nextState === 'spinFall') playFall();
      if (petType === 'macaw' && nextState === 'display') playMacawDisplay();
      if (petType === 'macaw' && nextState === 'wake') playMacawRuffle();
      if (nextState === 'sleep') {
        sleepStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
    }

    function onFrame(currentState, sleepPurr = false) {
      if (!ctx || !enabled || muted) return;
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      setLoop('purr', currentState === 'purr360' || (currentState === 'sleep' && !!sleepPurr));
      setLoop('roll', currentState === 'roll');
      setLoop('fly', petType === 'macaw' && currentState === 'run');
      setLoop('sleep', currentState === 'sleep' && nowMs - sleepStartedAt < 14000);
    }

    function persist() {
      try {
        const storage = typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
        if (storage) {
          storage.setItem(SOUND_KEY, enabled && !muted ? 'on' : 'off');
          storage.setItem(VOL_KEY, String(Math.round(volume)));
        }
      } catch (_) {}
    }

    return {
      unlock: ensureContext,
      recoverAfterWake,
      meow: playMeow,
      paw: playPaw,
      rub: playRub,
      drop: playDrop,
      fall: playFall,
      bonk: playBonk,
      bell: playBell,
      ornament: playOrnamentChime,
      snow: playSnowCrunch,
      walnut: playWalnutKnock,
      change: onStateChange,
      frame: onFrame,
      stopAll: stopAllLoops,
      setHolidaySounds(val) {
        holidaySounds = !!val;
      },
      setPetType(nextPet) {
        const normalized = nextPet === 'macaw' ? 'macaw' : 'cat';
        if (normalized !== petType) {
          petType = normalized;
          stopAllLoops();
        }
      },
      setVolume(val) {
        volume = clamp(Math.round(+val || 0), 0, 100);
        syncMasterGain();
        persist();
      },
      getVolume() {
        return volume;
      },
      setMuted(m) {
        muted = !!m;
        if (muted) stopAllLoops();
        syncMasterGain();
        persist();
      },
      isMuted() {
        return muted || !enabled;
      },
      setEnabled(en) {
        enabled = !!en;
        if (!enabled) stopAllLoops();
        syncMasterGain();
        persist();
      },
    };
  }

  global.CatAudio = {
    create: createCatAudio,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
