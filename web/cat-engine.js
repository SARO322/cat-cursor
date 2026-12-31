/**
 * CatCursor Physics Controller & 3D-Rotated Sticker Yarn Ball
 *
 * Exposes on globalThis / window:
 * - CatController: Sub-stepped (<=6ms) locomotion, Idle/Walk/Run hysteresis,
 *                  4-substep spring-damper secondary inertia, individual 4-paw
 *                  foot-planting, quintic Hermite pose blending, sit->lieDown->sleep->wake
 *                  rest lifecycle, up to 3 chained paw swats, soft/hard stroke shake detector.
 * - YarnBall:      Golden yarn ball with 3D rotation matrix, gravity & wall/floor bounce,
 *                  15-node trailing thread, cat collision, and paw-swat launch.
 */
(function (global) {
  'use strict';

  const CatPose = global.CatPose;
  const getClips = () => global.CatClips;
  const getElevation = () => (global.CatRig && global.CatRig.ELEVATION) || (22 * Math.PI) / 180;

  const { sin, cos, abs, min, max, exp, PI, hypot, atan2, sign, floor } = Math;
  const TAU = PI * 2;
  const SE = sin(getElevation());
  const CE = cos(getElevation());
  const TILT_POW = Math.pow(SE, 0.62);

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const ss = (a, b, v) => {
    const u = clamp((v - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };
  const mix = (a, b, t) => a + (b - a) * t;
  const frac = (v) => v - floor(v);
  const wrap = CatPose.wrap;
  const softCap = (v, cap) => cap * Math.tanh(v / cap);

  const DEFAULT_HEADING = -PI / 4;
  const PAW_CLIPS = { left: 'pawLeft', right: 'pawRight', both: 'pawBoth' };
  const PAW_LEGS = { left: ['legFL'], right: ['legFR'], both: ['legFL', 'legFR'] };
  const ALL_LEGS = ['legFL', 'legFR', 'legBL', 'legBR'];

  const TUNE = {
    tow: 0.026,
    towMax: 34,
    back: 200,
    backLag: 0.06,
    lead: [0.045, 0.115],
    look: 0.12,
    turn: 21,
    turnMax: 17,
    dash: 0.3,
    jumpPx: 150,
    walkOn: 20,
    walkOff: 9,
    runOn: 185,
    runOff: 130,
    walkRate: 3.5,
    runRate: 4.6,
    stretch: [1.32, 1.8],
    ease: { walk: 2.4, run: 2.9 },
    stepAt: 9,
    stepMax: 17,
    settleAt: 2.2,
    sitAfter: 1.0,
    sleepAfter: 2.2,
    faceAfter: 0.5,
    wakePx: 5,
    runWakePx: 26,
    fastWake: 0.26,
    hard: { strokes: 4, within: 1.0, len: 55, speed: 1100, each: 420, even: 0.25 },
    soft: { strokes: 3, min: 0.45, within: 2.6, lenMin: 7, lenMax: 200, durMin: 0.06, dur: 0.36, speedMin: 40, speed: 1100, even: 0.3, grow: 1.5 },
    straight: 1.27,
    cooldown: 1.2,
    quiet: 0.35,
    roll: { rate: [1.15, 3], px: [250, 4500], quiet: 0.16, finish: 3.3, up: 0.9, demo: 1.6 },
    touchLift: 44,
    tapMs: 260,
    longPressMs: 480,
    slop: 10,
  };

  // =========================================================================
  // 1. Stroke-Based Soft & Hard Shake Detector
  // =========================================================================
  class ShakeDetector {
    constructor() {
      this.reset();
    }

    reset() {
      this.strokes = [];
      this.lastPt = null;
      this.cur = null;
    }

    add(x, y, tMs) {
      const prev = this.lastPt;
      if (!prev) {
        this.lastPt = { x, y, t: tMs };
        this.cur = { px: x, py: y, pt: tMs, ex: x, ey: y, et: tMs, path: 0, pathE: 0 };
        return false;
      }

      const stepLen = hypot(x - prev.x, y - prev.y);
      const cur = this.cur;
      if (stepLen < 2.5) {
        if (hypot(cur.ex - cur.px, cur.ey - cur.py) < 4) cur.pt = tMs;
        return false;
      }

      this.lastPt = { x, y, t: tMs };
      cur.path += stepLen;
      const dx = cur.ex - cur.px;
      const dy = cur.ey - cur.py;
      const chord = hypot(dx, dy);

      if (chord < 4) {
        cur.ex = x; cur.ey = y; cur.et = tMs; cur.pathE = cur.path;
        return false;
      }

      const proj = ((x - cur.ex) * dx + (y - cur.ey) * dy) / chord;
      if (proj >= 0) {
        cur.ex = x; cur.ey = y; cur.et = tMs; cur.pathE = cur.path;
        return false;
      }
      if (-proj < max(5, 0.1 * chord)) return false;

      this.strokes.push({
        len: chord,
        dur: max(0.004, (cur.et - cur.pt) / 1000),
        path: cur.pathE,
        ux: dx / chord,
        uy: dy / chord,
        t0: cur.pt,
        t: cur.et,
        mx: (cur.ex + cur.px) / 2,
        my: (cur.ey + cur.py) / 2,
      });
      if (this.strokes.length > 24) this.strokes.shift();

      const revLen = hypot(x - cur.ex, y - cur.ey);
      this.cur = { px: cur.ex, py: cur.ey, pt: cur.et, ex: x, ey: y, et: tMs, path: revLen, pathE: revLen };
      return true;
    }

    chain(minLen, maxDur) {
      const list = [];
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const s = this.strokes[i];
        const prev = list[list.length - 1];
        if (
          s.len < minLen ||
          s.dur > maxDur ||
          s.path / s.len > TUNE.straight + (s.len < 32 ? 4.5 : 1.5) / s.len ||
          (prev && (s.ux * prev.ux + s.uy * prev.uy > -0.78 || prev.t0 - s.t > 60))
        ) {
          break;
        }
        list.push(s);
      }
      return list;
    }

    read(nowMs) {
      const hard = TUNE.hard;
      const soft = TUNE.soft;
      const recent = this.chain(soft.lenMin, 0.6);
      const cur = this.cur;
      const active = recent.length && nowMs - recent[0].t < 420 ? recent : [];
      const res = { kind: null, n: active.length, x: 0, y: 0, len: 0 };
      if (!active.length) return res;

      const pair = active.slice(0, 2);
      for (const s of pair) {
        res.x += s.mx / pair.length;
        res.y += s.my / pair.length;
        res.len = max(res.len, s.len);
      }

      const sumBy = (arr, fn) => arr.reduce((acc, item) => acc + fn(item), 0);
      const evenness = (arr) => min(...arr.map((s) => s.len)) / max(...arr.map((s) => s.len));

      if (active.length >= hard.strokes) {
        const sub = active.slice(0, hard.strokes);
        const totLen = sumBy(sub, (s) => s.len);
        const totDur = sumBy(sub, (s) => s.dur);
        if (
          totDur <= hard.within &&
          totLen / sub.length >= hard.len &&
          totLen / totDur >= hard.speed &&
          sub.every((s) => s.len / s.dur >= hard.each) &&
          evenness(sub) >= hard.even
        ) {
          res.kind = 'hard';
          return res;
        }
      }

      const softList = active.filter((s) => nowMs - s.t0 < soft.within * 1000 && s.len <= soft.lenMax && s.dur >= soft.durMin);
      if (
        softList.length >= soft.strokes &&
        softList.length === active.slice(0, softList.length).length &&
        softList[softList.length - 1] === active[softList.length - 1]
      ) {
        const totLen = sumBy(softList, (s) => s.len);
        const totDur = sumBy(softList, (s) => s.dur);
        const n = softList.length;
        const avgSpd = (arr) => sumBy(arr, (s) => s.len) / sumBy(arr, (s) => s.dur);
        const head = softList.slice(0, soft.strokes);
        const drift = hypot(head[0].mx - head[head.length - 1].mx, head[0].my - head[head.length - 1].my);
        const curDur = max(0.03, (cur.et - cur.pt) / 1000);
        const curLen = hypot(cur.ex - cur.px, cur.ey - cur.py);
        const accelerating =
          avgSpd(softList.slice(0, 2)) > soft.grow * avgSpd(softList.slice(2)) ||
          (curLen > 0.6 * softList[0].len && curLen / curDur > ((soft.grow * 1.25 * totLen) / totDur));

        if (
          (nowMs - softList[n - 1].t0) / 1000 >= soft.min &&
          totDur / n <= soft.dur &&
          totLen / totDur >= soft.speedMin &&
          totLen / totDur < soft.speed &&
          avgSpd(softList.slice(0, 2)) < soft.speed &&
          evenness(head) >= soft.even &&
          drift < (1.1 * totLen) / n &&
          !accelerating
        ) {
          res.kind = 'soft';
        }
      }
      return res;
    }
  }

  // =========================================================================
  // 2. Quintic Hermite Pose Blender & Precomputed Clip Facts
  // =========================================================================
  const BLEND_ANGLES = { 'root.yaw': 1, 'root.roll': 1, 'root.pitch': 1, 'head.yaw': 1, 'tail.phase': 1 };
  const SKIP_BLEND = { 'eyes.phase': 1, 'fx.phase': 1, 'spinner.phase': 1, 'spinner.alpha': 1 };
  const POSE_CHANNELS = [];
  {
    const r = CatPose.rest();
    for (const g in r) {
      for (const k in r[g]) {
        if (!SKIP_BLEND[g + '.' + k]) POSE_CHANNELS.push([g, k, !!BLEND_ANGLES[g + '.' + k]]);
      }
    }
  }
  const N_CHANNELS = POSE_CHANNELS.length;
  const ROOT_YAW_CH = POSE_CHANNELS.findIndex((c) => c[0] === 'root' && c[1] === 'yaw');

  function packPose(pose, out) {
    for (let i = 0; i < N_CHANNELS; i++) out[i] = pose[POSE_CHANNELS[i][0]][POSE_CHANNELS[i][1]];
    return out;
  }

  function quinticDecay(dur, elapsed) {
    const u = min(1, elapsed / dur);
    const u3 = u * u * u;
    const u4 = u3 * u;
    const u5 = u4 * u;
    return [1 - 10 * u3 + 15 * u4 - 6 * u5, (u - 6 * u3 + 8 * u4 - 3 * u5) * dur];
  }

  function clamp01Keys(obj, keys) {
    for (const k of keys) obj[k] = clamp(obj[k], 0, 1);
  }

  function buildClipFacts(clipBank) {
    const bank = clipBank || getClips();
    const clips = bank.clips;
    const facts = { C: clips };
    const findClosestFrame = (clipName, u0, u1, targetPose) => {
      let bestU = u0, bestErr = 1e9;
      for (let i = 0; i <= 80; i++) {
        const u = mix(u0, u1, i / 80);
        const p = clips[clipName].pose(u);
        let err = 0;
        for (const g of ['pelvis', 'chest', 'head']) {
          for (const k of ['x', 'y', 'z']) err += (p[g][k] - targetPose[g][k]) ** 2;
        }
        if (err < bestErr) {
          bestErr = err;
          bestU = u;
        }
      }
      return bestU;
    };

    facts.sitAt = findClosestFrame('lieDown', 0, 0.6, clips.sit.pose(0));
    const idle0 = clips.idle.pose(0);
    facts.riseAt = 0.35;
    for (let i = 0; i <= 100; i++) {
      if (clips.wake.pose(i / 100).pelvis.y > 0.8 * idle0.pelvis.y) {
        facts.riseAt = i / 100;
        break;
      }
    }

    facts.gait = {};
    for (const gName of ['walk', 'run']) {
      const info = {
        stride: clips[gName].strideLength || (bank.strideLength || {})[gName] || 60,
        mid: {},
        air: [],
      };
      for (const leg of ALL_LEGS) info.mid[leg] = [1e9, -1e9];
      const airborne = [];
      for (let i = 0; i < 72; i++) {
        const p = clips[gName].pose(i / 72);
        let minY = 1e9;
        for (const leg of ALL_LEGS) {
          minY = min(minY, p[leg].y);
          info.mid[leg][0] = min(info.mid[leg][0], p[leg].z);
          info.mid[leg][1] = max(info.mid[leg][1], p[leg].z);
        }
        airborne.push(minY > 0.4);
      }
      for (const leg of ALL_LEGS) info.mid[leg] = (info.mid[leg][0] + info.mid[leg][1]) / 2;
      for (let i = 0; i < 72; i++) {
        if (!airborne[i]) {
          info.air.push(-1);
          continue;
        }
        let back = 0, fwd = 0;
        while (back < 72 && airborne[(i - back - 1 + 72) % 72]) back++;
        while (fwd < 72 && airborne[(i + fwd + 1) % 72]) fwd++;
        info.air.push((back + 0.5) / (back + fwd + 1));
      }
      info.airAt = (u) => info.air[floor(frac(u) * 72) % 72];
      facts.gait[gName] = info;
    }

    const pawClip = clips.pawLeft;
    facts.hit = pawClip.hit || 0.4;
    facts.reach = ((pawClip.reach && pawClip.reach.z) || clips.pawLeft.pose(facts.hit).legFL.z) + 1.8;
    facts.spin = ((clips.loading.pose(0.02).spinner.phase - clips.loading.pose(0).spinner.phase + 1) % 1) / 0.02 / clips.loading.duration;
    facts.spin0 = clips.loading.pose(0).spinner.phase;
    return facts;
  }

  // =========================================================================
  // 3. CatController
  // =========================================================================
  function createController(options) {
    const opts = Object.assign({ x: 0, y: 0, scale: 1, reducedMotion: false, heading: DEFAULT_HEADING, petType: 'cat' }, options);
    let petType = opts.petType === 'macaw' ? 'macaw' : 'cat';
    const resolveClipBank = (type) => (type === 'macaw' && global.MacawClips ? global.MacawClips : global.CatClips);
    let facts = buildClipFacts(resolveClipBank(petType));
    let clips = facts.C;
    let reach = facts.reach;

    let scale = opts.scale;
    let reducedMotion = !!opts.reducedMotion;
    let boundW = Infinity, boundH = Infinity;

    const listeners = { state: new Set(), hit: new Set(), meow: new Set(), bonk: new Set() };
    const emit = (ev, payload) => {
      for (const fn of [...listeners[ev]]) fn(payload);
    };

    const toWorldX = (sx) => sx / scale;
    const toWorldZ = (sy) => sy / (scale * SE);
    const toScreenX = (wx) => wx * scale;
    const toScreenY = (wz) => wz * scale * SE;

    const pointer = { x: opts.x, y: opts.y, t: null, hist: [], seen: false };
    const shaker = new ShakeDetector();

    const config = {
      allowSleep: true,
      allowSleepSounds: true,
      allowScrollRoll: true,
      allowShake: true,
      allowClickSwat: true,
      sleepDelay: 3,
      cursorDistance: 0,
      followSpeed: 1.0,
    };

    const getFollowReach = () => reach + clamp(Number(config.cursorDistance) || 0, 0, 100) / max(scale, 0.25);
    const getFollowSpeed = () => clamp(Number(config.followSpeed) || 1.0, 0.5, 2.0);
    const getSleepTimings = () => {
      const sleepAfter = clamp(Number(config.sleepDelay) || 3, 2, 60);
      const sitAfter = min(2.5, max(0.8, sleepAfter * 0.4));
      return { sitAfter, sleepAfter };
    };

    let clockMs = 0;
    let holdBlend = 0, holdX = 0, holdZ = 0;
    let shakeInfo = { n: 0, kind: null };
    let shakeArmed = true;
    let lastStrokeMs = -1e9, hardCooldownUntil = -1e9, softCooldownUntil = -1e9;
    let pendingShakeClip = null;
    let didSoftShake = false;

    const root = { x: 0, z: 0 };
    const vel = { x: 0, z: 0 };
    let yaw = opts.heading;
    let yawVel = 0;
    let turnDirLock = 0;
    let desiredYaw = opts.heading;

    root.x = toWorldX(pointer.x) - reach * sin(yaw);
    root.z = toWorldZ(pointer.y) - reach * cos(yaw);

    let aimWorld = { x: toWorldX(pointer.x), z: toWorldZ(pointer.y) };
    let dash = null;
    let backPressure = 0;
    let isChasing = false;
    let sideStepSign = 0;
    let autoTurn = null;
    let demoOrbit = null;
    let pendingRestState = null;
    let smoothedSpeed = 0;
    let gait = 'idle';
    let gaitPhase = 0;
    let idlePhase = 0;
    let stopTimer = 0;
    let runWarmup = 0;
    let airFactor = 0;
    let wakeHop = 0;
    let runBounceY = 0;
    let idleSec = 0;
    const anchor = { x: pointer.x, y: pointer.y };
    let wakeSlop = 0;

    let clipState = { name: 'idle', t: 0 };
    let loadingActive = false;
    let loadingUntilMs = 0;
    let spinnerPhase = 0;
    let spinnerAlpha = 0;

    let activeSwat = null;
    let swatQueue = [];
    let dashSwatQueue = null;
    let reportedState = 'idle';
    let meowOverlay = null;
    let grabState = null;

    // Sleep ambient life: wake-up meow after >= 2 min sleep, sleepy mew every 3–5 min, sleep purr every 1.5–2.5 min,
    // dreaming micro-twitches, and rare 3 AM monitor-edge zoomies (3–12 min sleep, 20–30 min cooldown)
    let sleepSec = 0;
    let nextSleepPurrAt = 0;
    let nextSleepMeowAt = 0;
    let sleepPurrRem = 0;
    let sleepMewVis = 0;
    let sleepTwitchRem = 0;
    let sleepTwitchClock = 0;
    let nextSleepTwitchAt = 0;
    let nextZoomieAt = 0;
    let zoomieCooldownUntilMs = -1e9;
    let edgeZoomie = null;
    let displayIdleSec = 0;
    let nextDisplayAt = 45 + Math.random() * 55;
    let macawChatterSec = 0;
    let nextMacawChatterAt = 120 + Math.random() * 120;
    let pendingMacawGreetSec = petType === 'macaw' ? 0.75 : -1;
    const randRange = (a, b) => a + Math.random() * (b - a);
    const resetSleepAmbient = () => {
      sleepSec = 0;
      sleepPurrRem = 0;
      sleepMewVis = 0;
      sleepTwitchRem = 0;
      sleepTwitchClock = 0;
      nextSleepPurrAt = randRange(90, 150);
      nextSleepMeowAt = randRange(180, 300);
      nextSleepTwitchAt = randRange(22, 48);
      nextZoomieAt = randRange(180, 720);
      if (abs(nextSleepMeowAt - nextSleepPurrAt) < 20) nextSleepMeowAt += 25;
    };
    const startEdgeZoomie = () => {
      if (petType !== 'cat' || reducedMotion || !isFinite(boundW) || boundW < 220) return;
      const sx = toScreenX(root.x);
      let dir;
      if (sx < boundW * 0.28) dir = 1;
      else if (sx > boundW * 0.72) dir = -1;
      else dir = Math.random() < 0.5 ? -1 : 1;
      zoomieCooldownUntilMs = clockMs + randRange(20, 30) * 60 * 1000;
      edgeZoomie = {
        phase: clipState.name === 'sleep' || clipState.name === 'lieDown' ? 'wake' : 'alert',
        t: 0,
        dir,
        targetYaw: dir > 0 ? PI / 2 : -PI / 2,
        spd: 0,
      };
      if (edgeZoomie.phase === 'wake') {
        switchClip('wake', 0.08);
        clipState.full = false;
      } else {
        switchClip('idle', 0.1);
        gait = 'idle';
      }
    };

    const rollState = { d: 0, dir: 1, rate: 0, until: -1e9, demo: -1e9 };
    const prevPacked = new Float64Array(N_CHANNELS);
    const prevPrevPacked = new Float64Array(N_CHANNELS);
    const curPacked = new Float64Array(N_CHANNELS);
    const blendDiff = new Float64Array(N_CHANNELS);
    const blendVel = new Float64Array(N_CHANNELS);
    let activeBlend = null;
    let lastDt = 1 / 60;
    let fxClock = 0;
    let dizzyEyePhase = 0;

    const bodySpring = { vx: 0, vz: 0, tx: 0, tz: 0, ax: 0, az: 0 };
    const tailTurnSpring = { x: 0, v: 0 };
    const headLook = { yaw: 0, ex: 0, ey: 0, w: 1 };
    const feet = {};
    let lastSnapshot = null;

    const isSpinClip = (n) => n === 'spinFall' || n === 'purr360';
    const isRestClip = (n) => n === 'sit' || n === 'lieDown' || n === 'sleep';

    function startBlend(dur) {
      activeBlend = { dur, t: 0, fresh: true };
    }

    function switchClip(name, blendDur, startT) {
      if (isSpinClip(clipState.name) || clipState.name === 'lieDown') {
        const bakedYaw = prevPacked[ROOT_YAW_CH];
        yaw = wrap(yaw + bakedYaw);
        desiredYaw = wrap(desiredYaw + bakedYaw);
        prevPrevPacked[ROOT_YAW_CH] -= bakedYaw;
        prevPacked[ROOT_YAW_CH] = 0;
        yawVel = 0;
      }
      if (clipState.name !== 'lieDown' && name === 'lieDown') {
        const bank = resolveClipBank(petType);
        if (bank && bank.nextSleepVariant) bank.nextSleepVariant();
      }
      if (clipState.name !== name && (name === 'sleep' || clipState.name === 'sleep')) {
        resetSleepAmbient();
      }
      clipState = { name, t: startT || 0 };
      startBlend(blendDur);
    }

    function triggerDash() {
      const followDist = getFollowReach();
      const effDash = TUNE.dash / getFollowSpeed();
      const dist = hypot(toWorldX(pointer.x) - root.x, toWorldZ(pointer.y) - root.z) - followDist;
      dash = { v: 0, max: clamp(dist / effDash, 500, 9000) };
    }

    function pointerMove(x, y, tMs) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (tMs == null || !Number.isFinite(tMs)) tMs = clockMs;
      x = clamp(x, 0, boundW);
      y = clamp(y, 0, boundH);

      const jump = hypot(x - pointer.x, y - pointer.y);
      const dtMs = pointer.t == null ? 1e9 : tMs - pointer.t;
      if (dtMs < 0) tMs = pointer.t;
      const isTeleport = jump > TUNE.jumpPx && (dtMs > 70 || !pointer.seen);

      pointer.x = x;
      pointer.y = y;
      pointer.t = tMs;
      pointer.seen = true;

      if (isTeleport) {
        triggerDash();
        shaker.reset();
        pointer.hist.length = 0;
      }
      pointer.hist.push({ x, y, t: tMs });
      if (pointer.hist.length > 400) pointer.hist.splice(0, 200);

      if (demoOrbit && hypot(x - demoOrbit.px, y - demoOrbit.py) > 18) demoOrbit = null;
      if (config.allowShake && !isTeleport && !demoOrbit && shaker.add(x, y, tMs)) {
        const info = (shakeInfo = shaker.read(tMs));
        if (info.n >= 2) lastStrokeMs = tMs;
        if (info.kind) {
          if (
            clipState.name !== 'spinFall' &&
            !grabState &&
            shakeArmed &&
            tMs >= hardCooldownUntil &&
            !(info.kind === 'soft' && (didSoftShake || tMs < softCooldownUntil || clipState.name === 'purr360'))
          ) {
            pendingShakeClip = info.kind === 'hard' ? 'spinFall' : 'purr360';
            shakeArmed = false;
          }
        }
      }
    }

    function scroll(dx, dy, tMs) {
      if (!config.allowScrollRoll) return;
      const delta = abs(dy) >= abs(dx) ? +dy : +dx;
      if (!delta || !Number.isFinite(delta)) return;
      rollState.d += clamp(delta, -600, 600);
      rollState.dir = sign(delta);
      rollState.until = max(rollState.until, (tMs != null && Number.isFinite(tMs) ? min(tMs, clockMs + 100) : clockMs) + TUNE.roll.quiet * 1000);
    }

    function pointerLeave() {
      shaker.reset();
      shakeInfo = { n: 0, kind: null };
      pointer.seen = false;
    }

    function wakeFromRest(urgent) {
      const cur = clipState.name;
      const toIdle = (dur) => {
        switchClip('idle', dur);
        gait = 'idle';
        idlePhase = 0;
      };
      if (cur === 'sit' || cur === 'loading' || cur === 'roll' || cur === 'display' || (cur === 'lieDown' && clipState.t < facts.sitAt + 0.12)) {
        toIdle(0.17);
      } else if (cur === 'purr360') {
        toIdle(0.14);
      } else if (cur === 'lieDown' || cur === 'sleep') {
        const longSleep = cur === 'sleep' && sleepSec >= 120;
        switchClip('wake', cur === 'sleep' ? 0.05 : 0.12);
        clipState.full = !urgent;
        if (urgent && !reducedMotion) wakeHop = 1;
        if (longSleep) meow(1, true);
      } else if (cur === 'wake' && urgent && clipState.full) {
        if (clipState.t > facts.riseAt) toIdle(0.16);
        else clipState.full = false;
      }
    }

    function enqueueSwat(side) {
      const longSleep = clipState.name === 'sleep' && sleepSec >= 120;
      if (clipState.name === 'purr360' || clipState.name === 'display') switchClip('idle', 0.12);
      if (isRestClip(clipState.name) || clipState.name === 'wake' || clipState.name === 'loading' || clipState.name === 'roll') {
        switchClip('idle', 0.13);
        idlePhase = 0;
        gait = 'idle';
      }
      if (longSleep) meow(1, true);
      if (!activeSwat) {
        activeSwat = { side, t: 0, hit: false };
        swatQueue = [];
        return;
      }
      if (swatQueue.length < 3) swatQueue.push(side);
      else swatQueue[2] = side;
    }

    function press(side, x, y, tMs) {
      if (!PAW_CLIPS[side]) side = 'left';
      if (Number.isFinite(x) && Number.isFinite(y) && x != null && y != null) {
        pointerMove(x, y, tMs);
      }
      demoOrbit = null;
      edgeZoomie = null;
      pendingRestState = null;
      idleSec = 0;
      anchor.x = pointer.x;
      anchor.y = pointer.y;
      wakeSlop = 0;

      if (clipState.name === 'spinFall' || (grabState && grabState.on)) return;
      if (!config.allowClickSwat) {
        if (isRestClip(clipState.name)) wakeFromRest(false);
        return;
      }
      if (dashSwatQueue) {
        dashSwatQueue.push(side);
        if (dashSwatQueue.length > 3) dashSwatQueue.shift();
        return;
      }
      if (dash) {
        wakeFromRest(true);
        dashSwatQueue = [side];
        return;
      }
      enqueueSwat(side);
    }

    function meow(loud, keepClip) {
      if (clipState.name === 'spinFall') return;
      loud = loud == null || !Number.isFinite(loud) ? 1 : clamp(+loud, 0, 1);
      idleSec = 0;
      wakeSlop = 0;
      anchor.x = pointer.x;
      anchor.y = pointer.y;
      emit('meow', { loud, sleepy: false });

      if (!keepClip && (clipState.name === 'lieDown' || clipState.name === 'sleep' || clipState.name === 'wake')) {
        switchClip('idle', 0.16);
        idlePhase = 0;
        gait = 'idle';
      }
      if (!meowOverlay) {
        meowOverlay = { t: 0, clock: 0, loud, to: loud };
        return;
      }
      const MT = getClips().MEOW;
      const mAt = getClips().meowAt;
      meowOverlay.to = loud;
      if (meowOverlay.t > MT.down) {
        const curEnv = mAt(meowOverlay.t);
        let lo = 0.05, hi = MT.up;
        for (let i = 0; i < 12; i++) {
          const mid = (lo + hi) / 2;
          if (mAt(mid) < curEnv) lo = mid;
          else hi = mid;
        }
        meowOverlay.t = lo;
      } else if (meowOverlay.t > MT.up) {
        meowOverlay.t = MT.up;
      }
    }

    function grab(cfg) {
      if (clipState.name === 'spinFall') return false;
      cfg = cfg || {};
      demoOrbit = null;
      autoTurn = null;
      pendingRestState = null;
      dashSwatQueue = null;
      activeSwat = null;
      swatQueue = [];
      wakeSlop = 0;
      if (clipState.name !== 'idle') {
        switchClip('idle', 0.16);
        idlePhase = 0;
        gait = 'idle';
      }
      const prev = grabState;
      grabState = {
        on: true,
        g: prev ? prev.g : 0,
        h: cfg.height || 0,
        dy: cfg.dy || 0,
        off: prev ? prev.off : 0,
        t: prev ? prev.t : 0,
        until: cfg.until || Infinity,
        x: 0,
        z: 0,
      };
      return true;
    }

    function drop() {
      if (grabState) grabState.on = false;
    }

    function bestFrontFacingYaw() {
      const cur = wrap(yaw);
      const lo = -1.35, hi = -0.5;
      const followDist = getFollowReach();
      const edgePenalty = (ang) => {
        const sx = toScreenX(toWorldX(pointer.x) - followDist * sin(ang));
        const sy = toScreenY(toWorldZ(pointer.y) - followDist * cos(ang));
        return 0.06 * max(0, 20 - sx / scale, sx / scale - (boundW / scale - 20)) + (sy > 60 * scale && sy < boundH ? 0 : 50);
      };
      if (cur > lo && cur < hi && !edgePenalty(cur)) return cur;
      let best = null, bestCost = 1e9;
      for (let i = -20; i <= 20; i++) {
        const ang = (i * PI) / 20;
        const cost = abs(wrap(ang - cur)) + 3 * abs(wrap(ang - clamp(ang, lo + 0.25, hi - 0.25))) + edgePenalty(ang);
        if (cost < bestCost) {
          bestCost = cost;
          best = ang;
        }
      }
      return best;
    }

    function enterRestClip(name) {
      pendingRestState = null;
      const timings = getSleepTimings();
      idleSec = name === 'sleep' ? timings.sleepAfter : timings.sitAfter;
      switchClip(name, name === 'lieDown' ? 0.16 : 0.32);
    }

    function trigger(clipName) {
      if (clipName === 'edgeZoomie') {
        startEdgeZoomie();
        return;
      }
      if (grabState && grabState.until < Infinity) drop();
      if (!clips[clipName]) return;
      demoOrbit = null;
      edgeZoomie = null;
      dash = null;
      autoTurn = null;
      pendingRestState = null;

      const lockAnchor = () => {
        idleSec = 0;
        anchor.x = pointer.x;
        anchor.y = pointer.y;
        wakeSlop = 24;
      };

      const swatSide = Object.keys(PAW_CLIPS).find((s) => PAW_CLIPS[s] === clipName);
      if (swatSide) {
        if (clipState.name !== 'spinFall') {
          enqueueSwat(swatSide);
          idleSec = 0;
        }
        return;
      }

      activeSwat = null;
      swatQueue = [];
      dashSwatQueue = null;

      if (isSpinClip(clipName)) {
        pendingShakeClip = clipName;
        shakeArmed = false;
        lockAnchor();
        return;
      }
      if (clipName === 'meow') {
        meow(1);
        return;
      }
      if (clipName === 'stretch') {
        lockAnchor();
        grab({ until: clockMs + 2400 });
        return;
      }
      if (clipName === 'roll') {
        rollState.dir = 1;
        rollState.rate = 1800;
        rollState.demo = clockMs + TUNE.roll.demo * 1000;
        rollState.until = rollState.demo;
        lockAnchor();
        return;
      }
      if (clipName === 'loading') {
        loadingUntilMs = clockMs + 4000;
        lockAnchor();
        return;
      }
      if (clipName === 'walk' || clipName === 'run') {
        const isRun = clipName === 'run' && !reducedMotion;
        const rad = isRun ? 135 : 46;
        const spd = isRun ? 340 : 105;
        const cx = Number.isFinite(boundW) ? toWorldX(boundW / 2) - root.x : 1;
        const cz = Number.isFinite(boundH) ? toWorldZ(boundH / 2) - root.z : 0;
        const turnSign = cx * cos(yaw) - cz * sin(yaw) >= 0 ? 1 : -1;
        wakeFromRest(true);
        if (clipState.name === 'spinFall') return;
        demoOrbit = {
          t: 0,
          dur: (TAU * rad) / spd,
          r: rad,
          s: turnSign,
          yaw,
          x: toWorldX(pointer.x),
          z: toWorldZ(pointer.y),
          px: pointer.x,
          py: pointer.y,
        };
        lockAnchor();
        return;
      }

      lockAnchor();
      if (isRestClip(clipName)) {
        if (abs(wrap(bestFrontFacingYaw() - yaw)) > 0.05 || clipState.name === 'spinFall') {
          if (clipState.name !== 'idle') {
            switchClip('idle', 0.16);
            idlePhase = 0;
          }
          gait = 'idle';
          pendingRestState = clipName;
          return;
        }
        enterRestClip(clipName);
      } else if (clipName === 'idle') {
        switchClip('idle', 0.16);
        idlePhase = 0;
        gait = 'idle';
      } else {
        switchClip(clipName, 0.32);
        clipState.full = true;
      }
    }

    function pointerVelocity() {
      const hist = pointer.hist;
      if (hist.length < 2) return { x: 0, y: 0 };
      const latest = max(clockMs, hist[hist.length - 1].t);
      const backMs = latest - 50;
      let idx = hist.length - 1;
      while (idx > 0 && hist[idx].t > backMs) idx--;
      let p0 = hist[idx];
      if (p0.t < backMs && idx + 1 < hist.length) {
        const p1 = hist[idx + 1];
        const f = clamp((backMs - p0.t) / max(1, p1.t - p0.t), 0, 1);
        p0 = p1.t - p0.t > 120 ? p1 : { x: mix(p0.x, p1.x, f), y: mix(p0.y, p1.y, f) };
      }
      const pLast = hist[hist.length - 1];
      return { x: (pLast.x - p0.x) / 0.05, y: (pLast.y - p0.y) / 0.05 };
    }

    function stepLocomotion(dt, goal, goalVel) {
      let dx = goal.x - root.x;
      let dz = goal.z - root.z;
      let dist = hypot(dx, dz) || 1e-6;
      const ptrSpeed = hypot(goalVel.x, goalVel.z * TILT_POW);
      const followDist = getFollowReach();
      const spdMult = getFollowSpeed();
      const effTow = max(0.008, TUNE.tow / spdMult);
      const effTowMax = max(10, TUNE.towMax / Math.sqrt(spdMult));
      const effBack = TUNE.back * spdMult;

      if (!isChasing && backPressure > 7 && ptrSpeed > 110 && !holdBlend && !autoTurn) isChasing = true;
      if (isChasing && (ptrSpeed < 70 || holdBlend || dx * goalVel.x + dz * goalVel.z > 0.3 * followDist * hypot(goalVel.x, goalVel.z))) {
        isChasing = false;
      }

      const leadSec = mix(TUNE.lead[0], TUNE.lead[1], ss(150, 420, ptrSpeed)) * (1 - holdBlend);
      let lx = goalVel.x * leadSec;
      let lz = goalVel.z * leadSec;
      const lMag = hypot(lx, lz);
      const maxLead = 1.6 * followDist;
      if (lMag > maxLead) {
        lx *= maxLead / lMag;
        lz *= maxLead / lMag;
      }
      const ax = dx + lx;
      const az = dz + lz;

      if (autoTurn) {
        desiredYaw = wrap(desiredYaw + clamp(wrap(autoTurn.to - desiredYaw), -autoTurn.w * dt, autoTurn.w * dt));
      } else if (isChasing) {
        desiredYaw = atan2(goalVel.x, goalVel.z);
      } else if (holdBlend < 0.3 && hypot(ax, az) > mix(0.45, 0.2, ss(150, 420, ptrSpeed)) * followDist) {
        desiredYaw = atan2(ax, az);
      }

      let yawErr = wrap(desiredYaw - yaw);
      if (abs(yawErr) > 2.6 && !turnDirLock) turnDirLock = sin(yaw) > 0 ? -1 : 1;
      if (abs(yawErr) > 2.4 && turnDirLock && sign(yawErr) !== turnDirLock) yawErr += TAU * turnDirLock;
      else turnDirLock = abs(yawErr) > 0.6 ? sign(yawErr) : 0;

      const kTurn = TUNE.turn;
      const yawAcc = kTurn * kTurn * yawErr - 2 * kTurn * yawVel;
      yawVel = clamp(yawVel + yawAcc * dt, -TUNE.turnMax, TUNE.turnMax);
      yaw = wrap(yaw + yawVel * dt);

      const prevX = root.x, prevZ = root.z;
      if (autoTurn) {
        const tx = goal.x - followDist * sin(yaw) - root.x;
        const tz = goal.z - followDist * cos(yaw) - root.z;
        const step = min(1, (700 * dt) / (hypot(tx, tz) || 1));
        root.x += tx * step;
        root.z += tz * step;
      } else if (dist > followDist) {
        const excess = dist - followDist;
        let remain;
        if (dash) {
          dash.max = max(dash.max, excess / (0.35 / spdMult));
          dash.v = min(dash.v + (dash.max / 0.07) * dt, dash.max, excess / 0.055 + 40);
          remain = max(0, excess - dash.v * dt);
          if (remain < 5) dash = null;
        } else {
          remain = min(excess * exp(-dt / effTow), effTowMax);
        }
        root.x += (dx / dist) * (excess - remain);
        root.z += (dz / dist) * (excess - remain);
      } else {
        dash = null;
      }

      if (!autoTurn && !dash) {
        dx = goal.x - root.x;
        dz = goal.z - root.z;
        dist = hypot(dx, dz) || 1e-6;
        const sy = sin(yaw), cy = cos(yaw);
        const frontAlign = dist < 0.45 * followDist ? 1 : ss(-0.1, 0.7, (dx * sy + dz * cy) / dist);
        const rx = dx - followDist * sy;
        const rz = dz - followDist * cy;
        const rLen = hypot(rx, rz);
        const backSpeed =
          effBack *
          (rLen / (hypot(rx, rz * TILT_POW) || 1)) *
          frontAlign *
          (1 - 0.92 * ss(260, 700, ptrSpeed)) *
          (dist < followDist + 0.5 ? 1 : 0.4) *
          (isChasing ? 0.15 : 1);
        const pushK = ss(4, 13, backPressure) * (1 - ss(95, 125, ptrSpeed));
        const fwdVel = goalVel.x * sy + goalVel.z * cy;
        const step = (1 - 0.85 * pushK * ss(4, 25, -fwdVel)) * min(rLen * (1 - exp(-dt / TUNE.backLag)), backSpeed * dt);

        if (rLen > 1e-6) {
          root.x += (rx / rLen) * step;
          root.z += (rz / rLen) * step;
        }
        if (fwdVel < -4) {
          backPressure = min(60, backPressure - fwdVel * dt * hypot(sy, cy * TILT_POW));
          const latVel = goalVel.x * cy - goalVel.z * sy;
          if (abs(latVel) > 0.3 * ptrSpeed ? backPressure < 10 : !sideStepSign) {
            sideStepSign = abs(latVel) > 0.3 * ptrSpeed ? (latVel > 0 ? -1 : 1) : sy > 0 ? 1 : -1;
          }
          const sideStep = min(5.5 * pushK * -fwdVel, 430) * dt;
          root.x += cy * sideStep * sideStepSign;
          root.z -= sy * sideStep * sideStepSign;
        } else {
          backPressure = max(0, backPressure - 40 * dt - max(0, fwdVel) * dt);
          if (!backPressure) sideStepSign = 0;
        }
      }

      vel.x = (root.x - prevX) / dt;
      vel.z = (root.z - prevZ) / dt;
    }

    function matchGaitPhase(gaitName) {
      let bestU = 0, bestErr = 1e9;
      const cy = cos(yaw), sy = sin(yaw);
      for (let i = 0; i < 24; i++) {
        const p = clips[gaitName].pose(i / 24);
        let err = 0;
        for (const leg of ALL_LEGS) {
          const f = feet[leg];
          if (!f) return 0;
          const dx = f.x - root.x, dz = f.z - root.z;
          const localZ = dx * sy + dz * cy;
          err += (localZ - p[leg].z) ** 2 + 2 * (f.y - p[leg].y) ** 2;
        }
        if (err < bestErr) {
          bestErr = err;
          bestU = i / 24;
        }
      }
      return bestU;
    }

    function applySwatOverlay(pose, dt) {
      const clipKey = () => PAW_CLIPS[activeSwat.side];
      const rate = swatQueue.length ? 1.7 : 1;
      activeSwat.t += (dt / clips[clipKey()].duration) * (activeSwat.t < facts.hit ? rate : rate * 1.25);

      if (activeSwat.t >= facts.hit && !activeSwat.hit) {
        activeSwat.hit = true;
        activeSwat.now = true;
        activeSwat.hx = aimWorld.x;
        activeSwat.hz = aimWorld.z;
      }
      if (swatQueue.length && activeSwat.hit && !activeSwat.now && activeSwat.t > facts.hit + 0.08) {
        activeSwat = { side: swatQueue.shift(), t: 0.1, hit: false, chained: true };
        startBlend(0.07);
      }
      if (activeSwat.t >= 1) {
        activeSwat = null;
        idleSec = 0;
        return;
      }

      const clip = clips[clipKey()];
      const swatPose = clip.pose(activeSwat.t, yaw);
      const swatBase = clip.pose(0, yaw);
      const activeLegs = PAW_LEGS[activeSwat.side];
      const moving = gait === 'idle' ? 0 : 1;
      activeSwat.mv = activeSwat.mv == null ? moving : activeSwat.mv + (moving - activeSwat.mv) * (1 - exp(-dt / 0.05));
      const wLeg = (activeSwat.chained ? 1 : ss(0, 0.1, activeSwat.t)) * (1 - ss(0.76, 1, activeSwat.t));
      const mv = activeSwat.mv;

      for (const g in swatPose) {
        if (g === 'spinner' || g === 'shadow') continue;
        if (activeLegs.includes(g)) {
          for (const k in swatPose[g]) pose[g][k] = mix(pose[g][k], swatPose[g][k], wLeg);
          continue;
        }
        const wBody =
          g === 'fx' ? 1 :
          ALL_LEGS.includes(g) ? 1 - mv :
          g === 'pelvis' ? 1 - 0.55 * mv :
          g === 'root' ? 1 - 0.6 * mv :
          g === 'chest' ? 1 - 0.3 * mv :
          1 - 0.15 * mv;
        for (const k in swatPose[g]) {
          if (!(g === 'fx' && k === 'phase')) {
            pose[g][k] += (swatPose[g][k] - swatBase[g][k]) * wBody;
          }
        }
      }
    }

    function applySecondaryInertia(pose, dt, goalVel, goalX, goalZ) {
      const curName = clipState.name;
      const isFree = curName === 'idle' && !reducedMotion;
      headLook.w += ((isFree ? 1 : curName === 'sit' || curName === 'loading' ? 0.25 : 0) - headLook.w) * (1 - exp(-dt / 0.09));

      const subDt = dt / 4;
      for (let i = 0; i < 4; i++) {
        bodySpring.vx += (vel.x - bodySpring.vx) * (1 - exp(-subDt / 0.03));
        bodySpring.vz += (vel.z - bodySpring.vz) * (1 - exp(-subDt / 0.03));
        bodySpring.ax += ((bodySpring.vx - bodySpring.tx) * 300 - bodySpring.ax * 17) * subDt;
        bodySpring.az += ((bodySpring.vz - bodySpring.tz) * 300 - bodySpring.az * 17) * subDt;
        bodySpring.tx += bodySpring.ax * subDt;
        bodySpring.tz += bodySpring.az * subDt;

        tailTurnSpring.v += ((clamp(yawVel, -9, 9) * 0.075 - tailTurnSpring.x) * 210 - tailTurnSpring.v * 13) * subDt;
        tailTurnSpring.x += tailTurnSpring.v * subDt;
      }
      if (reducedMotion) return;

      const cy = cos(yaw), sy = sin(yaw);
      const lagX = bodySpring.tx - bodySpring.vx;
      const lagZ = bodySpring.tz - bodySpring.vz;
      const w = headLook.w;
      const surge = softCap((lagX * sy + lagZ * cy) * 0.02, 6) * w;
      const sway = softCap((lagX * cy - lagZ * sy) * 0.016, 4) * w;

      pose.pelvis.z += surge * 0.4;
      pose.chest.z += surge * 0.8;
      pose.head.z += surge * 1.35;
      pose.head.y -= abs(surge) * 0.3;
      pose.chest.y -= abs(surge) * 0.15;
      pose.head.pitch += surge * 0.022;
      pose.pelvis.x += sway * 0.3;
      pose.chest.x += sway * 0.6;
      pose.head.x += sway * 1.1;
      pose.head.roll -= sway * 0.02;
      pose.earL.pitch += max(0, -surge) * 0.02;
      pose.earR.pitch += max(0, -surge) * 0.02;

      const tailWhip = softCap(tailTurnSpring.x, 0.75) * w;
      pose.tail.side -= tailWhip * 0.6;
      pose.tail.curlSide -= tailWhip * 1.5;
      pose.tail.curlUp += softCap(surge * 0.05, 0.3);

      const lx = goalX + goalVel.x * TUNE.look - root.x;
      const lz = goalZ + goalVel.z * TUNE.look - root.z;
      const lookDist = hypot(lx, lz);
      const followDist = getFollowReach();
      let targetHeadYaw = 0, targetEyeX = 0, targetEyeY = 0;
      if (isFree && lookDist > 0.5 * followDist) {
        const relAng = wrap(atan2(lx, lz) - yaw);
        const maxYaw = petType === 'macaw' ? 1.05 : 0.85;
        targetHeadYaw = clamp(relAng, -maxYaw, maxYaw) * (abs(relAng) > 2.6 ? 0.3 : 1);
        // Parrots inspect nearby objects sideways with one eye
        if (petType === 'macaw' && smoothedSpeed < 22 && abs(relAng) < 0.42 && lookDist < followDist * 2.6) {
          targetHeadYaw += (relAng >= 0 ? 0.28 : -0.28);
        }
        targetEyeX = clamp(relAng * 1.4, -1, 1);
        targetEyeY = -clamp((followDist - lookDist) / followDist, 0, 0.6) + 0.35 * (activeSwat ? 1 : 0) * -1;
      }
      const kLook = 1 - exp(-dt / 0.055);
      headLook.yaw += (targetHeadYaw * 0.8 - headLook.yaw) * kLook;
      headLook.ex += (targetEyeX - headLook.ex) * kLook;
      headLook.ey += (targetEyeY - headLook.ey) * kLook;

      pose.head.yaw += headLook.yaw * w;
      const rollFactor = petType === 'macaw' ? 0.30 : 0.12;
      pose.head.roll -= headLook.yaw * rollFactor * w;
      pose.eyes.lookX = clamp(pose.eyes.lookX + headLook.ex * w, -1, 1);
      pose.eyes.lookY = clamp(pose.eyes.lookY + headLook.ey * w, -1, 1);
    }

    function applyFootPlanting(pose, dt, curName, activeReachLegs, airborneLift) {
      const totalYaw = yaw + pose.root.yaw;
      const cy = cos(totalYaw), sy = sin(totalYaw);
      const wx0 = root.x + pose.root.x;
      const wz0 = root.z + pose.root.z;
      const canPlant = curName === 'idle' || curName === 'sit' || curName === 'loading';
      const unplanted = airborneLift > 1.2 || (pose.root.y || 0) > 2.0 || !canPlant;
      const steppingCount = ALL_LEGS.filter((l) => feet[l] && feet[l].step).length;
      const isSettled = smoothedSpeed < 14 && abs(yawVel) < 0.6;
      const moveEnergy = hypot(vel.x, vel.z * TILT_POW) + abs(yawVel) * 20;
      const stepDur = clamp(0.17 - moveEnergy * 2e-4, 0.09, 0.17);
      const candidates = [];

      for (const legName of ALL_LEGS) {
        const lp = pose[legName];
        const bx = wx0 + lp.x * cy + lp.z * sy;
        const bz = wz0 - lp.x * sy + lp.z * cy;
        const st = feet[legName] || (feet[legName] = { x: bx, z: bz, y: lp.y, rx: 0, rz: 0, h: 0, step: null, down: true });
        st.bx = bx;
        st.bz = bz;
        st.curl = lp.curl;
        st.by = lp.y;

        if (unplanted || lp.y > 0.9 || activeReachLegs.includes(legName)) {
          st.step = null;
          st.down = false;
          const decay = exp(-dt / (activeReachLegs.includes(legName) ? 0.03 : unplanted ? 0.05 : 0.04));
          st.rx *= decay;
          st.rz *= decay;
          st.h *= decay;
        } else if (st.step) {
          const s = st.step;
          s.u = min(1, s.u + dt / s.dur);
          const prog = ss(0, 1, s.u);
          const aimFollow = s.tx == null ? 1 : 1 - ss(0.35, 0.7, s.u);
          const leadX = bx + clamp(vel.x * s.dur * 0.6, -14, 14);
          const leadZ = bz + clamp(vel.z * s.dur * 0.6, -14, 14);
          s.tx = aimFollow === 1 ? leadX : mix(s.tx, leadX, aimFollow);
          s.tz = aimFollow === 1 ? leadZ : mix(s.tz, leadZ, aimFollow);
          st.rx = mix(s.x, s.tx, prog) - bx;
          st.rz = mix(s.z, s.tz, prog) - bz;
          st.h = s.h * sin(PI * s.u);
          st.curl = max(st.curl, 0.5 * sin(PI * s.u));
          if (s.u >= 1) {
            st.step = null;
            st.down = true;
            st.h = 0;
          }
        } else {
          if (st.down) {
            st.rx = st.x - bx;
            st.rz = st.z - bz;
          } else {
            st.down = true;
          }
          st.h *= exp(-dt / 0.03);
          if (airFactor > 0 && gait !== 'idle') {
            const d = exp((-dt / 0.05) * airFactor);
            st.rx *= d;
            st.rz *= d;
          }
          candidates.push([hypot(st.rx, st.rz * TILT_POW), legName, st]);
        }
      }

      candidates.sort((a, b) => b[0] - a[0]);
      const opposite = { legFL: 'legFR', legFR: 'legFL', legBL: 'legBR', legBR: 'legBL' };
      const minStep = isSettled && gait === 'idle' ? TUNE.settleAt : TUNE.stepAt;
      const maxStep = TUNE.stepMax * (gait === 'run' ? 1.4 : 1);
      let activeSteps = steppingCount;

      for (const [slip, legName, st] of candidates) {
        if (slip > maxStep || (slip > minStep && activeSteps < 2 && !feet[opposite[legName]].step)) {
          st.step = {
            u: 0,
            dur: slip > maxStep ? stepDur * 0.75 : stepDur,
            x: st.x,
            z: st.z,
            h: clamp(3 + slip * 0.35, 3, 9),
          };
          activeSteps++;
        }
      }

      for (const legName of ALL_LEGS) {
        const st = feet[legName];
        const lp = pose[legName];
        let wx = st.bx + st.rx;
        let wz = st.bz + st.rz;

        if (grabState && !activeSwat && activeReachLegs.includes(legName)) {
          const cY = cos(yaw), sY = sin(yaw), g = grabState.g;
          let ox = aimWorld.x - (root.x + reach * sY);
          let oz = aimWorld.z - (root.z + reach * cY);
          const oLen = hypot(ox, oz);
          if (oLen > 26) { ox *= 26 / oLen; oz *= 26 / oLen; }
          grabState.x = root.x + reach * sY + ox;
          grabState.z = root.z + reach * cY + oz;
          wx += ox * g;
          wz += oz * g;
          pose.chest.x += (ox * cY - oz * sY) * 0.15 * g;
          pose.chest.z += (ox * sY + oz * cY) * 0.15 * g;
        } else if (activeReachLegs.includes(legName)) {
          const clip = clips[PAW_CLIPS[activeSwat.side]];
          const hitLeg = clip.pose(facts.hit, yaw)[legName];
          const ref = { x: activeReachLegs.length > 1 ? 0 : hitLeg.x, z: hitLeg.z };
          const leanK = 0.25 / activeReachLegs.length;
          const env = ss(0.12, facts.hit, activeSwat.t) * (1 - ss(0.56, 0.86, activeSwat.t));
          const cY = cos(yaw), sY = sin(yaw);
          const fwdR = ref.z + 1.8;
          const tx = activeSwat.hit ? activeSwat.hx : aimWorld.x;
          const tz = activeSwat.hit ? activeSwat.hz : aimWorld.z;
          let ox = tx - (root.x + ref.x * cY + fwdR * sY);
          let oz = tz - (root.z - ref.x * sY + fwdR * cY);
          const oLen = hypot(ox, oz);
          if (oLen > 26) { ox *= 26 / oLen; oz *= 26 / oLen; }
          const cx = ox * env, cz = oz * env;
          wx += cx;
          wz += cz;
          pose.chest.x += (cx * cY - cz * sY) * leanK;
          pose.chest.z += (cx * sY + cz * cY) * leanK;
        }

        st.x = wx;
        st.z = wz;
        st.y = lp.y + st.h;
        const relX = wx - wx0;
        const relZ = wz - wz0;
        lp.x = relX * cy - relZ * sy;
        lp.z = relX * sy + relZ * cy;
        lp.y = st.y;
        lp.curl = st.curl;
      }
    }

    function update(dt, nowMs) {
      dt = clamp(+dt || 0, 0, 0.05);
      clockMs = nowMs != null && Number.isFinite(nowMs) ? nowMs : clockMs + dt * 1000;
      if (dt < 1e-4) {
        if (lastSnapshot) return lastSnapshot;
        dt = 1e-4;
      }

      const ptrVel = pointerVelocity();
      const ptrSpeedPx = hypot(ptrVel.x, ptrVel.y);
      const movedFromAnchor = hypot(pointer.x - anchor.x, pointer.y - anchor.y);
      idleSec += dt;

      const wakeThreshold = max(
        wakeSlop,
        clipState.name === 'sleep' || clipState.name === 'lieDown' ? TUNE.wakePx : isRestClip(clipState.name) ? 3.5 : 2.5
      );
      const pointerMoved = movedFromAnchor > wakeThreshold;

      if (shakeInfo.n && clockMs - lastStrokeMs > TUNE.quiet * 1000) shakeInfo = { n: 0, kind: null };
      if (clockMs - lastStrokeMs > TUNE.quiet * 1000 && clockMs > hardCooldownUntil && !isSpinClip(clipState.name)) {
        shakeArmed = true;
        didSoftShake = false;
      }
      if (grabState) {
        idleSec = 0;
        if (clockMs > grabState.until) drop();
      }

      if (pendingShakeClip) {
        const nextShake = pendingShakeClip;
        pendingShakeClip = null;
        if (!(nextShake === 'purr360' && clipState.name === 'spinFall')) {
          activeSwat = null;
          swatQueue = [];
          dashSwatQueue = null;
          autoTurn = null;
          demoOrbit = null;
          dash = null;
          switchClip(nextShake, 0.1);
          clipState.hx = holdBlend > 0 ? holdX : aimWorld.x;
          clipState.hz = holdBlend > 0 ? holdZ : aimWorld.z;
          clipState.len = toWorldX(shakeInfo.len || 40);
          if (nextShake === 'purr360') {
            shakeArmed = true;
            clipState.far = 0;
          }
          didSoftShake = true;
        }
      }

      if (dt > 0) {
        rollState.rate += ((clockMs < rollState.demo ? 1800 : abs(rollState.d) / dt) - rollState.rate) * (1 - exp(-dt / 0.14));
      }
      rollState.d = 0;

      const rollingNow = clockMs < rollState.until;
      if (rollingNow && clipState.name !== 'roll' && clipState.name !== 'spinFall' && !activeSwat && !dashSwatQueue && !grabState) {
        demoOrbit = null;
        autoTurn = null;
        pendingRestState = null;
        switchClip('roll', 0.15);
        clipState.v = 0;
        clipState.sum = 0;
        const rollAngle = ((65 * PI) / 180) * (sin(yaw) > 0 ? 1 : -1);
        if (!dash && smoothedSpeed < TUNE.walkOn) autoTurn = { to: rollAngle, w: 260 / reach };
      }

      const cur = clipState;
      const curDef = clips[cur.name];
      const curDur = reducedMotion && isSpinClip(cur.name) ? 1.5 : curDef.duration;

      if (cur.name === 'spinFall') {
        cur.t += dt / curDur;
        idleSec = 0;
        anchor.x = pointer.x;
        anchor.y = pointer.y;
        if (cur.t >= 1) {
          switchClip('idle', 0.12);
          gait = 'idle';
          idlePhase = 0;
          hardCooldownUntil = clockMs + TUNE.cooldown * 1000;
          shakeArmed = false;
          if (hypot(toWorldX(pointer.x) - root.x, toWorldZ(pointer.y) - root.z) > reach + 30) triggerDash();
        }
      } else if (cur.name === 'purr360') {
        cur.t += dt / curDur;
        idleSec = 0;
        anchor.x = pointer.x;
        anchor.y = pointer.y;
        cur.far = hypot(toWorldX(pointer.x) - cur.hx, toWorldZ(pointer.y) - cur.hz) > max(80, cur.len * 1.2) ? cur.far + dt : 0;
        const escaped = cur.far > 0.14;
        if (cur.t >= 1 || escaped) {
          if (!escaped && petType === 'macaw' && clips.display) {
            switchClip('display', 0.16);
            displayIdleSec = 0;
            nextDisplayAt = randRange(50, 100);
          } else {
            switchClip('idle', escaped ? 0.14 : 0.1);
            if (petType === 'macaw' && cur.t > 0.35) {
              meow(1, true);
              macawChatterSec = 0;
              nextMacawChatterAt = randRange(120, 240);
            }
          }
          gait = 'idle';
          idlePhase = 0;
          softCooldownUntil = clockMs + TUNE.cooldown * 1000;
        }
      } else if (cur.name === 'display') {
        cur.t += dt / curDef.duration;
        idleSec = 0;
        if (movedFromAnchor > TUNE.runWakePx || ptrSpeedPx > 260 || (loadingActive && !activeSwat)) {
          switchClip('idle', 0.14);
          gait = 'idle';
          idlePhase = 0;
        } else if (cur.t >= 1) {
          switchClip('idle', 0.16);
          gait = 'idle';
          idlePhase = 0;
          anchor.x = pointer.x;
          anchor.y = pointer.y;
        }
      } else if (cur.name === 'wake') {
        const isFast = !cur.full;
        cur.t += dt / (isFast ? TUNE.fastWake / facts.riseAt : curDef.duration);
        if (cur.full && (movedFromAnchor > max(TUNE.runWakePx, wakeSlop) || (ptrSpeedPx > 260 && movedFromAnchor > wakeSlop + 8))) {
          wakeFromRest(true);
        }
        if (isFast ? cur.t >= facts.riseAt : cur.t >= 1) {
          switchClip('idle', isFast ? 0.18 : 0.05);
          gait = 'idle';
          idlePhase = 0;
          idleSec = 0;
          anchor.x = pointer.x;
          anchor.y = pointer.y;
          wakeSlop = 0;
        }
      } else if (isRestClip(cur.name)) {
        cur.t += dt / curDef.duration;
        if (pointerMoved || (loadingActive && !activeSwat)) {
          wakeFromRest(movedFromAnchor > TUNE.runWakePx || ptrSpeedPx > 260 || loadingActive);
        } else if (cur.name === 'lieDown' && cur.t >= 1) {
          switchClip('sleep', 0.05);
        } else if (cur.name === 'sit' && config.allowSleep && idleSec > getSleepTimings().sleepAfter) {
          switchClip('lieDown', 0.12, facts.sitAt);
        } else if (cur.name === 'sleep') {
          sleepSec += dt;
          if (sleepPurrRem > 0) sleepPurrRem = max(0, sleepPurrRem - dt);
          if (sleepMewVis > 0) sleepMewVis = max(0, sleepMewVis - dt);
          if (sleepTwitchRem > 0) {
            sleepTwitchRem = max(0, sleepTwitchRem - dt);
            sleepTwitchClock += dt;
          } else if (petType === 'cat' && !reducedMotion && sleepSec >= nextSleepTwitchAt) {
            sleepTwitchRem = randRange(1.8, 2.6);
            sleepTwitchClock = 0;
            nextSleepTwitchAt = sleepSec + randRange(25, 55);
          }
          if (config.allowSleepSounds) {
            if (sleepSec >= nextSleepPurrAt && sleepMewVis <= 0) {
              sleepPurrRem = randRange(3.2, 4.2);
              nextSleepPurrAt = sleepSec + randRange(90, 150);
              if (abs(nextSleepMeowAt - nextSleepPurrAt) < 20) nextSleepMeowAt = max(nextSleepMeowAt, nextSleepPurrAt + 25);
            } else if (sleepSec >= nextSleepMeowAt && sleepPurrRem <= 0) {
              sleepMewVis = 1.1;
              emit('meow', { loud: 0.35, sleepy: true });
              nextSleepMeowAt = sleepSec + randRange(180, 300);
              if (abs(nextSleepPurrAt - nextSleepMeowAt) < 20) nextSleepPurrAt = max(nextSleepPurrAt, nextSleepMeowAt + 25);
            }
          }
          if (
            !edgeZoomie &&
            petType === 'cat' &&
            !reducedMotion &&
            isFinite(boundW) &&
            boundW >= 220 &&
            clockMs >= zoomieCooldownUntilMs &&
            sleepSec >= nextZoomieAt
          ) {
            startEdgeZoomie();
          }
        }
      } else if (cur.name === 'loading') {
        cur.t += dt / curDef.duration;
      } else if (cur.name === 'roll') {
        const rCfg = TUNE.roll;
        idleSec = 0;
        const targetRate = rollingNow
          ? rollState.dir * mix(rCfg.rate[0], rCfg.rate[1], ss(rCfg.px[0], rCfg.px[1], rollState.rate))
          : (sign(cur.v) || 1) * max(abs(cur.v), rCfg.finish);
        cur.v += (targetRate - cur.v) * (1 - exp(-dt / 0.07));
        const prevRev = cur.t - rCfg.up;
        cur.t += cur.v * dt;
        cur.sum += abs(cur.v) * dt;
        const nextRev = cur.t - rCfg.up;
        const uprightCrossed = floor(prevRev) !== floor(nextRev) || reducedMotion;
        if (!rollingNow && uprightCrossed && (cur.sum > 0.6 || reducedMotion)) {
          cur.t = reducedMotion ? cur.t : rCfg.up;
          switchClip('idle', 0.26);
          gait = 'idle';
          idlePhase = 0;
          anchor.x = pointer.x;
          anchor.y = pointer.y;
          wakeSlop = 0;
        }
      }

      if (pointerMoved && clipState.name !== 'wake') {
        idleSec = 0;
        anchor.x = pointer.x;
        anchor.y = pointer.y;
        wakeSlop = 0;
        if (autoTurn && movedFromAnchor > 0) autoTurn = null;
        if (edgeZoomie) {
          edgeZoomie = null;
          gait = 'idle';
        }
      }
      if (pointerMoved && edgeZoomie) {
        edgeZoomie = null;
      }
      if (activeSwat || dash || demoOrbit || edgeZoomie) idleSec = min(idleSec, 0.05);

      const wantLoading = loadingActive || clockMs < loadingUntilMs;
      const holdShakeCenter = !grabState && shakeInfo.n >= 2 && !isSpinClip(clipState.name) && !demoOrbit;
      if (grabState) grabState.off += ((grabState.on ? grabState.dy : 0) - grabState.off) * (1 - exp(-dt / 0.06));

      const ptrWX = toWorldX(pointer.x);
      const ptrWZ = toWorldZ(pointer.y + (grabState ? grabState.off : 0));
      let goalVel = { x: ptrVel.x / scale, z: ptrVel.y / (scale * SE) };
      let goalPos = { x: ptrWX, z: ptrWZ };

      if (holdShakeCenter) {
        const sx = toWorldX(shakeInfo.x), sz = toWorldZ(shakeInfo.y);
        if (holdBlend < 0.02) { holdX = sx; holdZ = sz; }
        holdX += (sx - holdX) * (1 - exp(-dt / 0.1));
        holdZ += (sz - holdZ) * (1 - exp(-dt / 0.1));
        if (hypot(ptrWX - holdX, ptrWZ - holdZ) > toWorldX(shakeInfo.len) * 1.25 + 40) {
          shakeInfo = { n: 0, kind: null };
        }
      }

      holdBlend += ((holdShakeCenter ? 1 : 0) - holdBlend) * (1 - exp(-dt / 0.05));
      if (holdBlend < 0.003) holdBlend = 0;
      if (holdBlend) {
        goalPos.x = mix(goalPos.x, holdX, holdBlend);
        goalPos.z = mix(goalPos.z, holdZ, holdBlend);
        goalVel.x *= 1 - holdBlend;
        goalVel.z *= 1 - holdBlend;
      }
      if (clipState.name === 'purr360') {
        goalPos.x = clipState.hx;
        goalPos.z = clipState.hz;
        goalVel.x = goalVel.z = 0;
      }

      if (demoOrbit) {
        demoOrbit.t += dt;
        const u = min(1, demoOrbit.t / demoOrbit.dur);
        const ang = (u - (sin(TAU * u) / TAU) * 0.35) * TAU;
        const o = demoOrbit;
        const cx = o.x + o.s * o.r * cos(o.yaw);
        const cz = o.z - o.s * o.r * sin(o.yaw);
        const a0 = o.yaw - (o.s * PI) / 2;
        const aCur = a0 + o.s * ang;
        const orbPt = { x: cx + o.r * sin(aCur), z: cz + o.r * cos(aCur) };
        goalVel = { x: (orbPt.x - aimWorld.x) / dt, z: (orbPt.z - aimWorld.z) / dt };
        goalPos = orbPt;
        if (u >= 1) demoOrbit = null;
      }

      if (pendingRestState && (pointerMoved || clipState.name !== 'idle')) pendingRestState = null;
      if (pendingRestState && !autoTurn && hypot(ptrWX - root.x - getFollowReach() * sin(yaw), ptrWZ - root.z - getFollowReach() * cos(yaw)) < 6) {
        const frontYaw = bestFrontFacingYaw();
        if (abs(wrap(frontYaw - yaw)) > 0.05) autoTurn = { to: frontYaw, w: 150 / reach };
        else enterRestClip(pendingRestState);
      }

      const quietlyStanding = clipState.name === 'idle' && !grabState && !activeSwat && !dash && !holdBlend && gait === 'idle' && !pendingRestState;
      if (quietlyStanding && !autoTurn && !isSpinClip(clipState.name) && idleSec > (wantLoading ? 0.2 : TUNE.faceAfter)) {
        const frontYaw = bestFrontFacingYaw();
        if (abs(wrap(frontYaw - yaw)) > 0.25) autoTurn = { to: frontYaw, w: 95 / reach };
      }
      if (quietlyStanding && !autoTurn && meowOverlay && meowOverlay.t < 0.5 && cos(yaw) < 0.45) {
        autoTurn = { to: bestFrontFacingYaw(), w: 330 / reach };
      }
      if (autoTurn && (abs(wrap(autoTurn.to - yaw)) < 0.03 || activeSwat)) autoTurn = null;

      if (clipState.name === 'spinFall' && clipState.t > 0.05 && clipState.t < 0.4) {
        yaw = wrap(yaw + wrap(DEFAULT_HEADING - yaw) * min(1, dt / (0.4 - clipState.t) / clips.spinFall.duration));
        desiredYaw = yaw;
      }

      // Macaw: smoothly turn toward the screen during petting & royal wing display, and sporadically show off while perched
      if (petType === 'macaw' && (clipState.name === 'purr360' || clipState.name === 'display')) {
        const yw = wrap(yaw);
        const targetYaw = abs(yw) > 0.55 ? (yw >= 0 ? 0.42 : -0.42) : yw;
        yaw = wrap(yaw + wrap(targetYaw - yaw) * (1 - exp(-dt / 0.16)));
        desiredYaw = yaw;
      }
      if (petType === 'macaw' && clips.display && !wantLoading && !activeSwat && !grabState && !dash && !demoOrbit) {
        if (clipState.name === 'idle' && gait === 'idle') {
          displayIdleSec += dt;
          if (displayIdleSec >= nextDisplayAt && !pendingRestState) {
            displayIdleSec = 0;
            nextDisplayAt = randRange(55, 110);
            switchClip('display', 0.18);
          }
        } else if (clipState.name !== 'sit') {
          displayIdleSec = max(0, displayIdleSec - dt * 0.5);
        }
      }

      // Macaw: greeting call on startup/switch + sporadic lively chatter/whistle while awake & perched
      if (petType === 'macaw') {
        if (pendingMacawGreetSec > 0) {
          pendingMacawGreetSec -= dt;
          if (pendingMacawGreetSec <= 0) {
            pendingMacawGreetSec = -1;
            if (!isRestClip(clipState.name) && clipState.name !== 'spinFall') {
              meow(1, true);
            }
          }
        }
        if ((clipState.name === 'idle' || clipState.name === 'sit') && gait === 'idle' && !wantLoading && !activeSwat && !grabState && !dash && !demoOrbit) {
          macawChatterSec += dt;
          if (macawChatterSec >= nextMacawChatterAt && !pendingRestState) {
            macawChatterSec = 0;
            nextMacawChatterAt = randRange(120, 240);
            meow(1, true);
          }
        } else if (isRestClip(clipState.name) || clipState.name === 'display') {
          macawChatterSec = 0;
        }
      }

      // Sleep Easter Egg: 3 AM zoomies straight into the physical monitor edge
      if (edgeZoomie) {
        if (wantLoading || activeSwat || grabState || reducedMotion || petType !== 'cat') {
          edgeZoomie = null;
        } else {
          edgeZoomie.t += dt;
          if (edgeZoomie.phase === 'wake') {
            vel.x = vel.z = 0;
            if (clipState.name === 'idle' || edgeZoomie.t > 0.75) {
              if (clipState.name !== 'idle') switchClip('idle', 0.08);
              gait = 'idle';
              edgeZoomie.phase = 'alert';
              edgeZoomie.t = 0;
            }
          } else if (edgeZoomie.phase === 'alert') {
            vel.x = vel.z = 0;
            yaw = wrap(yaw + wrap(edgeZoomie.targetYaw - yaw) * (1 - exp(-dt / 0.07)));
            desiredYaw = yaw;
            if (edgeZoomie.t >= 0.42) {
              edgeZoomie.phase = 'sprint';
              edgeZoomie.t = 0;
              edgeZoomie.spd = 180 / max(scale, 0.5);
              gait = 'run';
              gaitPhase = 0;
              startBlend(0.08);
            }
          } else if (edgeZoomie.phase === 'sprint') {
            const maxSpd = 760 / max(scale, 0.5);
            edgeZoomie.spd = min(maxSpd, edgeZoomie.spd + (1550 / max(scale, 0.5)) * dt);
            vel.x = edgeZoomie.dir * edgeZoomie.spd;
            vel.z = 0;
            root.x += vel.x * dt;
            yaw = edgeZoomie.targetYaw;
            desiredYaw = yaw;
            const edgePad = 24 * scale;
            const sx = toScreenX(root.x);
            const hitEdge = edgeZoomie.dir > 0 ? sx >= boundW - edgePad : sx <= edgePad;
            if (hitEdge || edgeZoomie.t > 4.0) {
              if (hitEdge) {
                root.x = toWorldX(edgeZoomie.dir > 0 ? boundW - edgePad : edgePad);
              }
              vel.x = vel.z = 0;
              gait = 'idle';
              startBlend(0.06);
              emit('bonk', {
                dir: edgeZoomie.dir,
                x: edgeZoomie.dir > 0 ? boundW - 4 : 4,
                y: toScreenY(root.z),
              });
              edgeZoomie.phase = 'bonk';
              edgeZoomie.t = 0;
            }
          } else if (edgeZoomie.phase === 'bonk') {
            const u = min(1, edgeZoomie.t / 0.22);
            const rebound = (70 / max(scale, 0.5)) * (1 - u);
            root.x -= edgeZoomie.dir * rebound * dt;
            vel.x = vel.z = 0;
            if (u >= 1) {
              edgeZoomie.phase = 'tumble';
              edgeZoomie.t = 0;
              startBlend(0.08);
            }
          } else if (edgeZoomie.phase === 'tumble') {
            const u = min(1, edgeZoomie.t / 0.68);
            const bounceSpd = (230 / max(scale, 0.5)) * (1 - 0.45 * u);
            root.x -= edgeZoomie.dir * bounceSpd * dt;
            vel.x = -edgeZoomie.dir * bounceSpd;
            vel.z = 0;
            if (u >= 1) {
              vel.x = vel.z = 0;
              gait = 'idle';
              startBlend(0.12);
              edgeZoomie.phase = 'recover';
              edgeZoomie.t = 0;
            }
          } else if (edgeZoomie.phase === 'recover') {
            vel.x = vel.z = 0;
            if (edgeZoomie.t >= 1.15) {
              // Smoothly trot/run back toward the cursor instead of snapping
              edgeZoomie.phase = 'return';
              edgeZoomie.t = 0;
              edgeZoomie.spd = 90 / max(scale, 0.5);
              gait = 'walk';
              gaitPhase = 0;
              startBlend(0.14);
            }
          } else if (edgeZoomie.phase === 'return') {
            const dx = ptrWX - root.x;
            const dz = ptrWZ - root.z;
            const dist = hypot(dx, dz);
            const stopDist = getFollowReach() + 6;
            if (dist <= stopDist || edgeZoomie.t > 5.0) {
              vel.x = vel.z = 0;
              gait = 'idle';
              idlePhase = 0;
              idleSec = 0;
              aimWorld = { x: ptrWX, z: ptrWZ };
              anchor.x = pointer.x;
              anchor.y = pointer.y;
              dash = null;
              startBlend(0.16);
              edgeZoomie = null;
            } else {
              const targetAng = atan2(dx, dz);
              yaw = wrap(yaw + wrap(targetAng - yaw) * (1 - exp(-dt / 0.1)));
              desiredYaw = yaw;
              const desiredSpd = min(380 / max(scale, 0.5), max(110 / max(scale, 0.5), (dist - stopDist) * 2.2));
              edgeZoomie.spd += (desiredSpd - edgeZoomie.spd) * (1 - exp(-dt / 0.14));
              const stepDist = min(dist - stopDist, edgeZoomie.spd * dt);
              const nx = dx / dist, nz = dz / dist;
              root.x += nx * stepDist;
              root.z += nz * stepDist;
              vel.x = nx * edgeZoomie.spd;
              vel.z = nz * edgeZoomie.spd;
              const nextGait = edgeZoomie.spd * scale > 230 ? 'run' : 'walk';
              if (gait !== nextGait) {
                gait = nextGait;
                gaitPhase = matchGaitPhase(gait);
                startBlend(0.11);
              }
            }
          }
        }
      }

      // Sub-stepped locomotion <= 6 ms
      if (!edgeZoomie && clipState.name !== 'spinFall' && clipState.name !== 'display' && !isRestClip(clipState.name) && !(clipState.name === 'wake' && clipState.full)) {
        const steps = max(1, Math.ceil(dt / 0.006));
        const subDt = dt / steps;
        let avgVx = 0, avgVz = 0;
        for (let s = 1; s <= steps; s++) {
          stepLocomotion(subDt, { x: mix(aimWorld.x, goalPos.x, s / steps), z: mix(aimWorld.z, goalPos.z, s / steps) }, goalVel);
          avgVx += vel.x / steps;
          avgVz += vel.z / steps;
        }
        vel.x = avgVx;
        vel.z = avgVz;
      } else if (!edgeZoomie) {
        vel.x = vel.z = 0;
        yawVel *= exp(-dt / 0.05);
      }

      aimWorld = goalPos;
      const cy = cos(yaw), sy = sin(yaw);
      const tiltScale = hypot(sy, cy * 0.72);
      const fwdSpd = vel.x * sy + vel.z * cy;
      const totSpd = hypot(vel.x, vel.z);
      smoothedSpeed += (hypot(fwdSpd, 0.45 * (vel.x * cy - vel.z * sy)) - smoothedSpeed) * (1 - exp(-dt / 0.045));

      if (dashSwatQueue) {
        const rem = hypot(ptrWX - root.x, ptrWZ - root.z) - getFollowReach();
        const eta = dash ? rem / max(dash.v, 1) : 0;
        if (!dash || eta < 0.07) {
          const pending = dashSwatQueue;
          dashSwatQueue = null;
          for (const side of pending) enqueueSwat(side);
        }
      }

      // Gait hysteresis: idle <-> walk <-> run
      const screenSpeed = smoothedSpeed * tiltScale;
      if (clipState.name === 'idle' && !edgeZoomie) {
        const prevGait = gait;
        if (grabState && gait === 'run') gait = 'walk';
        stopTimer = screenSpeed < TUNE.walkOff ? stopTimer + dt : 0;

        if (reducedMotion) {
          gait = screenSpeed > TUNE.walkOn ? 'walk' : stopTimer > 0.05 ? 'idle' : gait;
        } else if (gait === 'run') {
          if (screenSpeed < TUNE.runOff) gait = screenSpeed < TUNE.walkOn ? 'idle' : 'walk';
        } else if (screenSpeed > TUNE.runOn && !grabState && (runWarmup += dt) > 0.07 * (1 - ss(190, 290, screenSpeed))) {
          gait = 'run';
        } else if (gait === 'walk') {
          if (stopTimer > 0.05) gait = 'idle';
        } else if (screenSpeed > TUNE.walkOn && !autoTurn) {
          gait = 'walk';
        }
        if (screenSpeed <= TUNE.runOn) runWarmup = 0;

        if (gait !== prevGait) {
          if (gait === 'idle') {
            idlePhase = 0;
            startBlend(0.17);
          } else {
            gaitPhase = matchGaitPhase(gait);
            startBlend(prevGait === 'idle' ? 0.13 : 0.11);
          }
        }
        if (gait === 'idle') idlePhase += dt / clips.idle.duration;
      }

      let strideStretch = 1;
      airFactor = 0;
      let targetRunBounce = 0;
      if (clipState.name === 'idle' && gait !== 'idle') {
        const gInfo = facts.gait[gait];
        const baseRate = gait === 'walk' ? TUNE.walkRate : TUNE.runRate;
        const maxStretch = mix(TUNE.stretch[0], TUNE.stretch[1], cy ** 4);
        strideStretch = clamp(smoothedSpeed / (gInfo.stride * TUNE.ease[gait]), 1, maxStretch);
        let rate = (abs(fwdSpd) > 0.4 * totSpd ? fwdSpd : 0) / (gInfo.stride * strideStretch);
        const capRate = baseRate * 1.02;
        airFactor = gait === 'run' || reducedMotion ? ss(1, 1.25, abs(rate) / capRate) : 0;
        if (gait === 'run' && airFactor > 0) {
          const over = clamp(abs(rate) / capRate, 1, 4);
          const airU = gInfo.airAt(gaitPhase);
          rate = sign(rate) * (airU >= 0 ? mix(capRate, 2.7, ss(1, 2, over)) : capRate * mix(1, 1.45, ss(1, 2, over)));
          targetRunBounce = airU >= 0 ? sin(PI * airU) * 9 * ss(1, 2.4, over) : 0;
        } else {
          rate = clamp(rate, -capRate, capRate);
        }
        if (gait === 'run' && abs(rate) < 1.6) rate = rate < -0.3 ? rate : 1.6;
        gaitPhase = frac(gaitPhase + rate * dt);
      }
      runBounceY += (targetRunBounce - runBounceY) * (1 - exp(-dt / 0.03));

      // Auto enter loading / sit
      if (
        clipState.name === 'idle' &&
        !activeSwat &&
        !dashSwatQueue &&
        !dash &&
        !demoOrbit &&
        !autoTurn &&
        !holdBlend &&
        gait === 'idle' &&
        !pendingRestState &&
        (quietlyStanding || reducedMotion)
      ) {
        if (wantLoading) {
          if (idleSec > 0.22) switchClip('loading', 0.3);
        } else if (config.allowSleep && idleSec > getSleepTimings().sitAfter) {
          switchClip('sit', 0.34);
        }
      }

      if (clipState.name === 'loading') {
        if (pointerMoved) {
          switchClip('idle', 0.16);
          gait = 'idle';
          idlePhase = 0;
        } else if (!wantLoading) {
          if (config.allowSleep) {
            const u = clipState.t;
            switchClip('sit', 0.2, u % 1);
            idleSec = max(idleSec, getSleepTimings().sitAfter);
          } else {
            switchClip('idle', 0.16);
            gait = 'idle';
            idlePhase = 0;
          }
        }
      }

      // Sample base pose
      let pose;
      const curName = clipState.name;
      if (curName === 'idle') {
        if (gait === 'idle') pose = clips.idle.pose(reducedMotion ? 0 : frac(idlePhase));
        else if (reducedMotion && airFactor > 0) pose = clips.idle.pose(0);
        else {
          pose = clips[gait].pose(gaitPhase);
          if (strideStretch > 1) {
            for (const leg of ALL_LEGS) {
              const midZ = facts.gait[gait].mid[leg];
              pose[leg].z = midZ + (pose[leg].z - midZ) * strideStretch;
            }
          }
        }
      } else if (reducedMotion && curName === 'roll') {
        pose = clips.roll.pose(0.86);
      } else if (reducedMotion && isSpinClip(curName)) {
        pose = clips[curName].pose(curName === 'spinFall' ? 0.74 : 0.5);
        if (curName === 'purr360') pose.root.yaw = 0;
      } else {
        pose = clips[curName].pose(clips[curName].loop ? frac(clipState.t) : min(1, clipState.t), yaw);
      }

      // Overlays: Swat, Grab/Stretch, Meow
      if (activeSwat) applySwatOverlay(pose, dt);

      if (grabState) {
        const inRange = !dash && hypot(ptrWX - root.x, ptrWZ - root.z) < reach + 34;
        grabState.t += dt;
        grabState.g += ((grabState.on && inRange && curName === 'idle' ? 1 : 0) - grabState.g) * (1 - exp(-dt / 0.075));
        if (curName === 'spinFall' || (!grabState.on && grabState.g < 0.01)) {
          grabState = null;
        } else {
          const stPose = getClips().stretchAt(reducedMotion ? 0 : frac(grabState.t / clips.stretch.duration), grabState.h);
          const g = grabState.g;
          for (const [part, w] of [['pelvis', 0.85], ['chest', 0.9], ['head', 0.9], ['earL', 1], ['earR', 1], ['tail', 0.9]]) {
            for (const k in pose[part]) pose[part][k] = mix(pose[part][k], stPose[part][k], g * w);
          }
          for (const bl of ['legBL', 'legBR']) pose[bl].z += -5 * g;
          for (const fl of ['legFL', 'legFR']) {
            for (const k in pose[fl]) pose[fl][k] = mix(pose[fl][k], stPose[fl][k], g);
          }
        }
      }

      if (curName === 'sleep') {
        if (sleepMewVis > 0) {
          const u = sin((sleepMewVis / 1.1) * PI);
          pose.eyes.open = max(pose.eyes.open, 0.36 * u);
          pose.head.earTilt += 0.14 * u;
          pose.head.pitch -= 0.05 * u;
        }
        if (sleepPurrRem > 0) {
          pose.fx.purr = max(pose.fx.purr, 0.45);
        }
        if (sleepTwitchRem > 0 && petType === 'cat' && !reducedMotion) {
          // Dreaming of hunting: quick little paw, ear & head micro-twitches
          const env = min(1, sleepTwitchRem * 2.5) * min(1, sleepTwitchClock * 4);
          const f1 = sin(sleepTwitchClock * 26);
          const f2 = sin(sleepTwitchClock * 31 + 1.4);
          pose.legFL.y += max(0, f1) * 2.4 * env;
          pose.legFL.z += f1 * 2.2 * env;
          pose.legFR.y += max(0, -f1) * 2.2 * env;
          pose.legFR.z += -f1 * 2.0 * env;
          pose.legBL.z += f2 * 1.4 * env;
          pose.legBR.z += -f2 * 1.4 * env;
          pose.earL.splay += 0.22 * abs(f2) * env;
          pose.earR.splay += 0.18 * abs(f1) * env;
          pose.head.roll += 0.045 * f2 * env;
        }
      }

      if (edgeZoomie) {
        if (edgeZoomie.phase === 'alert') {
          pose.eyes.open = 1;
          pose.earL.pitch = -0.18;
          pose.earR.pitch = -0.18;
          pose.root.squash = 0.94;
        } else if (edgeZoomie.phase === 'bonk') {
          const u = min(1, edgeZoomie.t / 0.22);
          const impact = 1 - u;
          pose.root.squash = 1 - 0.3 * impact * impact;
          pose.head.pitch += 0.3 * impact;
          pose.eyes.dizzy = 1;
          pose.eyes.open = 1;
          pose.fx.stars = 1;
          pose.fx.phase = frac(edgeZoomie.t * 2.4);
          pose.earL.pitch = 0.45 * impact;
          pose.earR.pitch = 0.45 * impact;
        } else if (edgeZoomie.phase === 'tumble') {
          const u = min(1, edgeZoomie.t / 0.68);
          // Backward mid-air somersault bouncing off the monitor edge
          pose = clips.roll.pose(frac(1 - u));
          const arc = sin(PI * u);
          pose.root.y += 28 * arc;
          pose.shadow.scale *= 1 - 0.22 * arc;
          pose.shadow.alpha *= 1 - 0.35 * arc;
          pose.eyes.dizzy = 1;
          pose.eyes.open = 1;
          pose.fx.stars = 1;
          pose.fx.phase = frac(edgeZoomie.t * 2.2);
        } else if (edgeZoomie.phase === 'recover') {
          const u = min(1, edgeZoomie.t / 1.15);
          const fade = 1 - u;
          pose.eyes.dizzy = fade > 0.2 ? fade : 0;
          pose.fx.stars = fade;
          pose.fx.phase = frac(edgeZoomie.t * 1.8);
          pose.head.roll += 0.26 * sin(u * PI * 6) * fade;
          pose.head.yaw += 0.16 * cos(u * PI * 5) * fade;
        }
      }

      if (meowOverlay) {
        meowOverlay.t += dt / clips.meow.duration;
        meowOverlay.clock += dt;
        meowOverlay.loud += (meowOverlay.to - meowOverlay.loud) * (1 - exp(-dt / 0.05));
        idleSec = min(idleSec, 0.1);
        if (meowOverlay.t >= 1 || curName === 'spinFall') {
          meowOverlay = null;
        } else {
          const env = getClips().meowAt(meowOverlay.t);
          getClips().scream(pose, env, meowOverlay.loud, reducedMotion ? 0 : meowOverlay.clock);
          if (petType === 'macaw') {
            // Expressive parrot eye-pinning pulse during vocalization
            pose.eyes.pin = clamp(env * (0.65 + 0.35 * sin(meowOverlay.clock * 26)), 0, 1);
          }
        }
      } else if (petType === 'macaw' && curName === 'display') {
        pose.eyes.pin = 0.55 + 0.3 * sin(clipState.t * TAU * 2);
      }

      const activeReachLegs = activeSwat ? PAW_LEGS[activeSwat.side] : grabState && grabState.g > 0.02 ? PAW_LEGS.both : [];

      // Quintic Hermite pose transition blend
      packPose(pose, curPacked);
      if (activeBlend) {
        if (activeBlend.fresh) {
          activeBlend.fresh = false;
          for (let i = 0; i < N_CHANNELS; i++) {
            let diff = prevPacked[i] - curPacked[i];
            let v = prevPacked[i] - prevPrevPacked[i];
            if (POSE_CHANNELS[i][2]) {
              diff = wrap(diff);
              v = wrap(v);
            }
            v /= lastDt;
            const vCap = (3 * abs(diff)) / activeBlend.dur;
            blendDiff[i] = diff;
            blendVel[i] = v * diff > 0 ? sign(v) * min(abs(v), vCap * 0.5) : sign(v) * min(abs(v), vCap);
          }
        }
        activeBlend.t += dt;
        const bodyD = quinticDecay(activeBlend.dur, activeBlend.t);
        const tailD = quinticDecay(activeBlend.dur * 1.6, activeBlend.t);
        for (let i = 0; i < N_CHANNELS; i++) {
          const d = POSE_CHANNELS[i][0] === 'tail' ? tailD : bodyD;
          curPacked[i] += blendDiff[i] * d[0] + blendVel[i] * d[1];
        }
        for (let i = 0; i < N_CHANNELS; i++) {
          pose[POSE_CHANNELS[i][0]][POSE_CHANNELS[i][1]] = curPacked[i];
        }
        clamp01Keys(pose.fx, ['zzz', 'hearts', 'stars', 'impactL', 'impactR', 'purr', 'meow', 'loud']);
        clamp01Keys(pose.eyes, ['open', 'happy', 'dizzy']);
        for (const leg of ALL_LEGS) {
          pose[leg].curl = clamp(pose[leg].curl, 0, 1);
          if (!pose.root.roll) pose[leg].y = max(pose[leg].y, 0);
        }
        if (activeBlend.t >= activeBlend.dur * 1.6) activeBlend = null;
      }
      prevPrevPacked.set(prevPacked);
      prevPacked.set(curPacked);
      lastDt = dt;

      // FX & Spinner clocks
      fxClock = { sleep: 1, spinFall: 1, purr360: 1 }[curName] ? pose.fx.phase : frac(fxClock + dt * 0.35);
      pose.fx.phase = fxClock;
      if (curName === 'spinFall') dizzyEyePhase = pose.eyes.phase;
      else pose.eyes.phase = dizzyEyePhase;

      spinnerAlpha += ((wantLoading ? 1 : 0) - spinnerAlpha) * (1 - exp(-dt / 0.06));
      if (spinnerAlpha < 0.004) {
        spinnerAlpha = 0;
        spinnerPhase = 0;
      } else {
        spinnerPhase += dt * facts.spin;
      }
      pose.spinner.alpha = min(1, spinnerAlpha * 1.02);
      pose.spinner.phase = frac(facts.spin0 + spinnerPhase);

      // Secondary inertia & Foot planting
      applySecondaryInertia(pose, dt, goalVel, ptrWX, ptrWZ);
      wakeHop = max(0, wakeHop - dt / 0.3);
      const turnHop = reducedMotion ? 0 : 4.5 * ss(9, 15, abs(yawVel)) * (curName === 'idle' ? 1 : 0);
      const airborneLift = reducedMotion ? 0 : runBounceY + 11 * sin(PI * wakeHop) + turnHop;
      if (airborneLift > 0) {
        pose.root.y += airborneLift;
        pose.shadow.scale *= 1 - 0.012 * airborneLift;
        pose.shadow.alpha *= 1 - 0.015 * airborneLift;
      }
      applyFootPlanting(pose, dt, curName, activeReachLegs, airborneLift);
      pose.root.yaw += yaw;

      const nextReported =
        curName === 'spinFall' ? curName :
        activeSwat ? PAW_CLIPS[activeSwat.side] :
        grabState && grabState.on ? 'stretch' :
        meowOverlay ? 'meow' :
        curName === 'purr360' || curName === 'roll' ? curName :
        wantLoading ? 'loading' :
        curName === 'idle' ? (autoTurn ? 'walk' : gait) :
        curName;

      lastSnapshot = {
        pose,
        x: toScreenX(root.x),
        y: toScreenY(root.z),
        scale,
        state: nextReported,
        hotspot: { x: pointer.x, y: pointer.y },
        grip: grabState && grabState.g > 0.02 ? { x: toScreenX(grabState.x), y: toScreenY(grabState.z), g: grabState.g, on: grabState.on } : null,
        away: hypot(toScreenX(root.x + getFollowReach() * sin(yaw)) - pointer.x, toScreenY(root.z + getFollowReach() * cos(yaw)) - pointer.y),
        sleepPurr: curName === 'sleep' && sleepPurrRem > 0,
      };

      if (nextReported !== reportedState) {
        const prev = reportedState;
        reportedState = nextReported;
        emit('state', { state: nextReported, prev });
      }
      if (activeSwat && activeSwat.now) {
        activeSwat.now = false;
        emit('hit', { side: activeSwat.side, x: pointer.x, y: pointer.y });
      }
      return lastSnapshot;
    }

    function attach(targetWin, attachOpts) {
      const win = targetWin || global;
      const doc = win.document || win.ownerDocument || win;
      const cleanups = [];
      const cfg = Object.assign({ touchLift: TUNE.touchLift }, attachOpts);
      const listen = (el, ev, fn, o) => {
        el.addEventListener(ev, fn, o);
        cleanups.push(() => el.removeEventListener(ev, fn, o));
      };
      const stamp = (e) => (e.timeStamp > 0 ? e.timeStamp : performance.now());
      const touches = new Map();
      let primaryTouch = null;
      let multiGesture = null;
      let longPressTimer = 0;
      let lastRightMs = -1e9;

      const rightSwat = (x, y, t) => {
        if (t - lastRightMs < 60) return;
        lastRightMs = t;
        press('right', x, y, t);
      };
      const eachCoalesced = (e, fn) => {
        const list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
        if (list && list.length) for (const item of list) fn(item);
        else fn(e);
      };

      listen(
        win,
        'pointermove',
        (e) => {
          if (e.pointerType !== 'touch') {
            eachCoalesced(e, (ev) => pointerMove(ev.clientX, ev.clientY, stamp(ev)));
            return;
          }
          const rec = touches.get(e.pointerId);
          if (!rec) return;
          if (multiGesture) {
            const dx = rec.x - e.clientX;
            const dy = rec.y - e.clientY;
            rec.x = e.clientX;
            rec.y = e.clientY;
            if (!multiGesture.moved && hypot(rec.x - rec.x0, rec.y - rec.y0) > TUNE.slop) multiGesture.moved = true;
            if (multiGesture.moved) scroll(dx, dy, stamp(e));
            return;
          }
          if (rec === primaryTouch) {
            rec.x = e.clientX;
            rec.y = e.clientY;
            if (!rec.drag && hypot(rec.x - rec.x0, rec.y - rec.y0) > TUNE.slop) {
              rec.drag = true;
              clearTimeout(longPressTimer);
            }
            if (rec.drag) eachCoalesced(e, (ev) => pointerMove(ev.clientX, ev.clientY - cfg.touchLift, stamp(ev)));
          }
        },
        { passive: true }
      );

      listen(win, 'pointerdown', (e) => {
        if (e.pointerType !== 'touch') {
          if (e.button === 2 || (e.button === 0 && e.ctrlKey)) rightSwat(e.clientX, e.clientY, stamp(e));
          else if (e.button === 1) press('both', e.clientX, e.clientY, stamp(e));
          else if (e.button === 0) press('left', e.clientX, e.clientY, stamp(e));
          return;
        }
        const rec = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t: stamp(e), drag: false, done: false };
        touches.set(e.pointerId, rec);
        clearTimeout(longPressTimer);
        if (touches.size === 1) {
          primaryTouch = rec;
          longPressTimer = setTimeout(() => {
            if (primaryTouch !== rec || rec.drag) return;
            pointerMove(rec.x, rec.y - cfg.touchLift, performance.now());
            longPressTimer = setTimeout(() => {
              if (primaryTouch === rec && !rec.drag && !rec.done) {
                rec.done = true;
                rightSwat(rec.x, rec.y - cfg.touchLift, performance.now());
              }
            }, TUNE.longPressMs - 160);
          }, 160);
        } else if (touches.size === 2 && primaryTouch && !primaryTouch.drag && !primaryTouch.done && rec.t - primaryTouch.t < 300) {
          primaryTouch.done = rec.done = true;
          multiGesture = { x: primaryTouch.x, y: primaryTouch.y, moved: false };
        } else if (touches.size === 3 && multiGesture && !multiGesture.moved) {
          multiGesture.three = true;
        }
      });

      listen(doc, 'keydown', (e) => {
        const m = /Volume(Up|Down|Mute)$/.exec(e.key || '') || /Volume(Up|Down|Mute)$/.exec(e.code || '');
        if (m) meow(m[1] === 'Up' ? 1 : 0);
      });

      listen(win, 'mousedown', (e) => {
        if (e.button === 1) e.preventDefault();
      });

      listen(win, 'pointerup', (e) => {
        const rec = touches.get(e.pointerId);
        if (!rec) return;
        touches.delete(e.pointerId);
        if (multiGesture) {
          if (!multiGesture.moved) {
            multiGesture.moved = true;
            if (multiGesture.three) press('both', multiGesture.x, multiGesture.y, stamp(e));
            else rightSwat(multiGesture.x, multiGesture.y, stamp(e));
          }
          if (!touches.size) multiGesture = primaryTouch = null;
          return;
        }
        if (rec === primaryTouch) {
          clearTimeout(longPressTimer);
          primaryTouch = null;
          if (!rec.drag && !rec.done && stamp(e) - rec.t < TUNE.longPressMs) {
            press('left', rec.x, rec.y, stamp(e));
          }
        }
      });

      listen(win, 'pointercancel', (e) => {
        if (touches.delete(e.pointerId)) {
          clearTimeout(longPressTimer);
          primaryTouch = multiGesture = null;
        }
        pointerLeave();
      });

      listen(
        win,
        'wheel',
        (e) => {
          if (e.ctrlKey) return;
          const mult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1;
          scroll(e.deltaX * mult, e.deltaY * mult, stamp(e));
        },
        { passive: true }
      );

      return () => {
        clearTimeout(longPressTimer);
        cleanups.forEach((fn) => fn());
      };
    }

    packPose(clips.idle.pose(0), prevPacked);
    prevPrevPacked.set(prevPacked);

    return {
      pointerMove,
      press,
      scroll,
      meow,
      grab,
      drop,
      trigger,
      update,
      pointerLeave,
      setLoading(v) {
        loadingActive = !!v;
        if (!v) loadingUntilMs = 0;
      },
      setBounds(w, h) {
        boundW = w > 0 ? w : Infinity;
        boundH = h > 0 ? h : Infinity;
        const cx = clamp(pointer.x, 0, boundW);
        const cy = clamp(pointer.y, 0, boundH);
        if (cx !== pointer.x || cy !== pointer.y) {
          pointer.x = cx;
          pointer.y = cy;
          pointer.hist.length = 0;
          shaker.reset();
          triggerDash();
        }
      },
      setScale(nextScale) {
        if (!(nextScale > 0) || nextScale === scale) return;
        const oldWX = toWorldX(pointer.x), oldWZ = toWorldZ(pointer.y);
        scale = nextScale;
        const dx = toWorldX(pointer.x) - oldWX;
        const dz = toWorldZ(pointer.y) - oldWZ;
        root.x += dx; root.z += dz;
        aimWorld.x += dx; aimWorld.z += dz;
        holdX += dx; holdZ += dz;
        if (clipState.hx != null) { clipState.hx += dx; clipState.hz += dz; }
        if (grabState) { grabState.x += dx; grabState.z += dz; }
        if (demoOrbit) { demoOrbit.x += dx; demoOrbit.z += dz; }
        if (activeSwat && activeSwat.hx != null) { activeSwat.hx += dx; activeSwat.hz += dz; }
        for (const k in feet) {
          const f = feet[k];
          f.x += dx; f.z += dz;
          if (f.step) {
            f.step.x += dx; f.step.z += dz;
            if (f.step.tx != null) { f.step.tx += dx; f.step.tz += dz; }
          }
        }
      },
      setReducedMotion(rm) {
        if (reducedMotion !== !!rm) {
          reducedMotion = !!rm;
          startBlend(0.15);
        }
      },
      setPetType(nextPet) {
        const normalized = nextPet === 'macaw' ? 'macaw' : 'cat';
        if (normalized === petType) return;
        petType = normalized;
        facts = buildClipFacts(resolveClipBank(petType));
        clips = facts.C;
        reach = facts.reach;
        activeSwat = null;
        swatQueue = [];
        dashSwatQueue = null;
        for (const k in feet) delete feet[k];
        if (petType === 'macaw') {
          pendingMacawGreetSec = 0.45;
          macawChatterSec = 0;
          nextMacawChatterAt = randRange(120, 240);
        } else {
          pendingMacawGreetSec = -1;
        }
        startBlend(0.18);
      },
      getPetType() {
        return petType;
      },
      setConfig(next) {
        if (!next || typeof next !== 'object') return;
        if (next.petType !== undefined) {
          this.setPetType(next.petType);
        }
        if (next.allowSleep !== undefined) {
          config.allowSleep = !!next.allowSleep;
          if (!config.allowSleep && isRestClip(clipState.name)) {
            wakeFromRest(false);
          }
        }
        if (next.allowSleepSounds !== undefined) {
          config.allowSleepSounds = !!next.allowSleepSounds;
          if (!config.allowSleepSounds) {
            sleepPurrRem = 0;
            sleepMewVis = 0;
          }
        }
        if (next.allowScrollRoll !== undefined) {
          config.allowScrollRoll = !!next.allowScrollRoll;
        }
        if (next.allowShake !== undefined) {
          config.allowShake = !!next.allowShake;
          if (!config.allowShake) {
            shaker.reset();
            shakeInfo = { n: 0, kind: null };
            pendingShakeClip = null;
          }
        }
        if (next.allowClickSwat !== undefined) {
          config.allowClickSwat = !!next.allowClickSwat;
          if (!config.allowClickSwat) {
            swatQueue = [];
            dashSwatQueue = null;
          }
        }
        if (next.sleepDelay !== undefined && Number.isFinite(+next.sleepDelay)) {
          config.sleepDelay = clamp(+next.sleepDelay, 2, 60);
        }
        if (next.cursorDistance !== undefined && Number.isFinite(+next.cursorDistance)) {
          config.cursorDistance = clamp(+next.cursorDistance, 0, 100);
        }
        if (next.followSpeed !== undefined && Number.isFinite(+next.followSpeed)) {
          config.followSpeed = clamp(+next.followSpeed, 0.5, 2.0);
        }
        if (next.reducedMotion !== undefined) {
          if (reducedMotion !== !!next.reducedMotion) {
            reducedMotion = !!next.reducedMotion;
            startBlend(0.15);
          }
        }
      },
      on(ev, fn) {
        if (!listeners[ev]) return () => {};
        listeners[ev].add(fn);
        return () => listeners[ev].delete(fn);
      },
      attach,
      get state() {
        return reportedState;
      },
      _: {
        TUNE,
        facts,
        get feet() { return feet; },
        get root() { return root; },
        get yaw() { return yaw; },
        get gait() { return gait; },
        get speed() { return smoothedSpeed; },
      },
    };
  }

  // =========================================================================
  // 4. Flat-Illustrated 3D-Rotated YarnBall with 15-Node Trailing Thread
  // =========================================================================
  function createYarnBall() {
    const ball = {
      x: 0,
      z: 0,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      r: 20,
      tail: [],
      m: [0.8, 0.36, 0.48, -0.6, 0.48, 0.64, 0, -0.8, 0.6],
    };
    const box = { x0: 0, x1: 1, z0: 0, z1: 1 };
    let initialized = false;

    // Precompute 3D great-circle yarn strand ribs on cube-sphere patches
    const strands = [];
    for (let axis = 0; axis < 3; axis++) {
      for (const signVal of [1, -1]) {
        for (let row = -2; row <= 2; row++) {
          const perp = (axis + 1) % 3;
          const off = row * 0.27;
          const rad = Math.sqrt(1 - off * off);
          const pts = [];
          for (let k = -9; k <= 9; k++) {
            const ang = (k / 9) * 0.86;
            const p = [0, 0, 0];
            p[perp] = off;
            p[axis] = signVal * rad * Math.cos(ang);
            p[3 - axis - perp] = rad * Math.sin(ang);
            if (Math.abs(p[axis]) >= Math.max(Math.abs(p[perp]), Math.abs(p[3 - axis - perp])) - 0.03) {
              pts.push(p);
            }
          }
          if (pts.length > 1) strands.push(pts);
        }
      }
    }

    function setBounds(left, width, topY, botY, scale = 1, reset = false) {
      ball.r = 17 * scale;
      if (reset) {
        initialized = false;
        ball.tail = [];
        ball.vx = ball.vz = ball.vy = ball.y = 0;
      }
      const pad = ball.r + 8;
      box.x0 = left + pad;
      box.x1 = left + width - pad - ball.r * 0.4;
      box.z0 = (topY + pad * 1.2) / SE;
      box.z1 = (botY - ball.r * 0.6) / SE;

      if (!initialized) {
        initialized = true;
        ball.x = left + width * (width < 560 ? 0.8 : 0.74);
        ball.z = (topY + (botY - topY) * (width < 560 ? 0.88 : 0.78)) / SE;
        for (let i = 0; i < 15; i++) {
          ball.tail.push({
            x: ball.x + ball.r * 0.2 + i * ball.r * 0.2,
            z: ball.z + ball.r * 0.5 + Math.sin(i * 0.62) * ball.r * 0.42,
          });
        }
      }
      ball.x = clamp(ball.x, box.x0, box.x1);
      ball.z = clamp(ball.z, box.z0, box.z1);
    }

    function rollMatrix(dx, dz) {
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-4) return;
      const ang = dist / ball.r;
      const ax = dz / dist, az = -dx / dist;
      const c = Math.cos(ang), s = Math.sin(ang), k = 1 - c;
      const rot = [
        k * ax * ax + c, -s * az, k * ax * az,
        s * az, c, -s * ax,
        k * ax * az, s * ax, k * az * az + c,
      ];
      const m = ball.m;
      const next = [];
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 3; col++) {
          next.push(rot[r * 3] * m[col] + rot[r * 3 + 1] * m[3 + col] + rot[r * 3 + 2] * m[6 + col]);
        }
      }
      ball.m = next;
    }

    function push(vx, vz, vy) {
      ball.vx += vx;
      ball.vz += vz;
      ball.vy = Math.max(ball.vy, vy || 0);
      const spd = Math.hypot(ball.vx, ball.vz);
      if (spd > 1500) {
        ball.vx *= 1500 / spd;
        ball.vz *= 1500 / spd;
      }
    }

    function carry(wx, wz, dt) {
      const dx = wx - ball.x, dz = wz - ball.z;
      const k = 1 - Math.exp(-dt / 0.06);
      const invDt = 1 / Math.max(dt, 0.004);
      ball.x = wx;
      ball.z = wz;
      ball.y = ball.vy = 0;
      rollMatrix(dx, dz);
      ball.vx += (dx * invDt - ball.vx) * k;
      ball.vz += (dz * invDt - ball.vz) * k;
    }

    function step(dt, held) {
      const spd = held ? 0 : Math.hypot(ball.vx, ball.vz);
      const pullIn = 1 - Math.exp(-dt / 0.09);
      if (!held) {
        for (const [axis, lo, hi] of [['x', box.x0, box.x1], ['z', box.z0, box.z1]]) {
          const out = ball[axis] < lo ? lo - ball[axis] : ball[axis] > hi ? hi - ball[axis] : 0;
          if (out) {
            ball[axis] += Math.abs(out) < 0.5 ? out : out * pullIn;
            ball['v' + axis] = 0;
          }
        }
      }

      if (spd > 0) {
        const damped = Math.max(0, spd * Math.exp(-1.05 * dt) - 46 * dt);
        const ratio = damped / spd;
        ball.vx *= ratio;
        ball.vz *= ratio;
        const dx = ball.vx * dt, dz = ball.vz * dt;
        ball.x += dx;
        ball.z += dz;
        rollMatrix(dx, dz);
        if (ball.x < box.x0 && ball.vx < 0) { ball.x = box.x0; ball.vx = Math.abs(ball.vx) * 0.72; }
        if (ball.x > box.x1 && ball.vx > 0) { ball.x = box.x1; ball.vx = -Math.abs(ball.vx) * 0.72; }
        if (ball.z < box.z0 && ball.vz < 0) { ball.z = box.z0; ball.vz = Math.abs(ball.vz) * 0.72; }
        if (ball.z > box.z1 && ball.vz > 0) { ball.z = box.z1; ball.vz = -Math.abs(ball.vz) * 0.72; }
      }

      if (ball.y > 0 || ball.vy > 0) {
        ball.vy -= 1500 * dt;
        ball.y += ball.vy * dt;
        if (ball.y <= 0) {
          ball.y = 0;
          ball.vy = ball.vy < -90 ? -ball.vy * 0.42 : 0;
        }
      }

      // 15-node trailing yarn thread
      let px = ball.x, pz = ball.z, segLen = ball.r * 0.55;
      for (let i = 0; i < ball.tail.length; i++) {
        const node = ball.tail[i];
        const dx = node.x - px, dz = node.z - pz;
        const d = Math.hypot(dx, dz) || 1;
        if (d > segLen) {
          const ux = dx / d, uz = dz / d;
          const curl = Math.min(d - segLen, segLen) * 0.5 * Math.sin(i * 0.75);
          node.x = px + ux * segLen - uz * curl;
          node.z = pz + uz * segLen + ux * curl;
        }
        px = node.x;
        pz = node.z;
        segLen = ball.r * 0.24;
      }
    }

    function traceThread(ctx, pts) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
    }

    function center() {
      return { x: ball.x, y: ball.z * SE - (ball.y + ball.r) * CE };
    }

    function draw(ctx) {
      const r = ball.r;
      const c = center();
      ctx.save();
      ctx.lineCap = ctx.lineJoin = 'round';

      // Soft layered contact shadow
      const sx = ball.x + r * 0.5 + ball.y * 0.34;
      const sy = ball.z * SE + r * 0.1 + ball.y * 0.08;
      ctx.fillStyle = 'rgba(0,0,0,0.03)';
      for (let i = 0; i < 6; i++) {
        const sr = r * (1.22 - i * 0.12);
        ctx.beginPath();
        ctx.ellipse(sx, sy, sr, sr * SE, 0, 0, TAU);
        ctx.fill();
      }

      const threadPts = [{ x: ball.x, y: ball.z * SE - 2 }].concat(
        ball.tail.map((n) => ({ x: n.x, y: n.z * SE - 1.5 }))
      );

      // White sticker outline for thread + ball
      traceThread(ctx, threadPts);
      ctx.strokeStyle = '#F6F6F3';
      ctx.lineWidth = r * 0.135 + 5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c.x, c.y, r + 3.4, 0, TAU);
      ctx.fillStyle = '#F6F6F3';
      ctx.fill();

      // Golden thread + ball body
      traceThread(ctx, threadPts);
      ctx.strokeStyle = '#E9B53A';
      ctx.lineWidth = r * 0.135;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, TAU);
      ctx.fillStyle = '#E9B53A';
      ctx.fill();
      ctx.clip();

      // 3D-rotated yarn ribs
      ctx.strokeStyle = '#B98717';
      ctx.lineWidth = Math.max(1.3, r * 0.085);
      ctx.beginPath();
      const m = ball.m;
      for (const strand of strands) {
        let pen = false;
        for (const p of strand) {
          const rx = m[0] * p[0] + m[1] * p[1] + m[2] * p[2];
          const ry = m[3] * p[0] + m[4] * p[1] + m[5] * p[2];
          const rz = m[6] * p[0] + m[7] * p[1] + m[8] * p[2];
          if (rz * CE + ry * SE < 0) {
            pen = false;
            continue;
          }
          const px = c.x + rx * r;
          const py = c.y + (rz * SE - ry * CE) * r;
          if (pen) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
          pen = true;
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    function hitTest(clientX, clientY, mode) {
      const c = center();
      const d = Math.hypot(clientX - c.x, clientY - c.y);
      if (mode === 'aim') return d < ball.r + 34;
      if (Math.hypot(ball.vx, ball.vz) > 25 && d < ball.r + 130) return true;
      return d < ball.r + (mode === 'mouse' ? 14 : 20) || ball.tail.some((n) => Math.hypot(clientX - n.x, clientY - n.z * SE) < 12);
    }

    return {
      kind: 'yarn',
      b: ball,
      box,
      bounds: setBounds,
      push,
      step,
      carry,
      center,
      draw,
      hitTest,
    };
  }

  // =========================================================================
  // 5. Festive Ornament Ball (3D-Rotated Glossy Bauble with Gold Cap)
  // =========================================================================
  function createOrnamentBall() {
    const ball = {
      x: 0,
      z: 0,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      r: 19,
      m: [0.92, 0.12, 0.37, -0.15, 0.98, 0.11, -0.36, -0.16, 0.92],
    };
    const box = { x0: 0, x1: 1, z0: 0, z1: 1 };
    let initialized = false;

    // Precompute decorative equatorial wave points on unit sphere
    const bandPts = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * TAU;
      const lat = Math.sin(a * 4) * 0.22;
      const cl = Math.cos(lat);
      bandPts.push([Math.cos(a) * cl, Math.sin(lat), Math.sin(a) * cl]);
    }
    const starSpots = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      const lat = i % 2 === 0 ? 0.42 : -0.38;
      const cl = Math.cos(lat);
      starSpots.push([Math.cos(a) * cl, Math.sin(lat), Math.sin(a) * cl]);
    }

    function setBounds(left, width, topY, botY, scale = 1, reset = false) {
      ball.r = 16.5 * scale;
      if (reset) {
        initialized = false;
        ball.vx = ball.vz = ball.vy = ball.y = 0;
      }
      const pad = ball.r + 8;
      box.x0 = left + pad;
      box.x1 = left + width - pad - ball.r * 0.4;
      box.z0 = (topY + pad * 1.2) / SE;
      box.z1 = (botY - ball.r * 0.6) / SE;

      if (!initialized) {
        initialized = true;
        ball.x = left + width * (width < 560 ? 0.56 : 0.6);
        ball.z = (topY + (botY - topY) * (width < 560 ? 0.84 : 0.72)) / SE;
      }
      ball.x = clamp(ball.x, box.x0, box.x1);
      ball.z = clamp(ball.z, box.z0, box.z1);
    }

    function rollMatrix(dx, dz) {
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-4) return;
      const ang = dist / ball.r;
      const ax = dz / dist, az = -dx / dist;
      const c = Math.cos(ang), s = Math.sin(ang), k = 1 - c;
      const rot = [
        k * ax * ax + c, -s * az, k * ax * az,
        s * az, c, -s * ax,
        k * ax * az, s * ax, k * az * az + c,
      ];
      const m = ball.m;
      const next = [];
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 3; col++) {
          next.push(rot[r * 3] * m[col] + rot[r * 3 + 1] * m[3 + col] + rot[r * 3 + 2] * m[6 + col]);
        }
      }
      ball.m = next;
    }

    function push(vx, vz, vy) {
      ball.vx += vx;
      ball.vz += vz;
      ball.vy = Math.max(ball.vy, vy || 0);
      const spd = Math.hypot(ball.vx, ball.vz);
      if (spd > 1550) {
        ball.vx *= 1550 / spd;
        ball.vz *= 1550 / spd;
      }
    }

    function carry(wx, wz, dt) {
      const dx = wx - ball.x, dz = wz - ball.z;
      const k = 1 - Math.exp(-dt / 0.06);
      const invDt = 1 / Math.max(dt, 0.004);
      ball.x = wx;
      ball.z = wz;
      ball.y = ball.vy = 0;
      rollMatrix(dx, dz);
      ball.vx += (dx * invDt - ball.vx) * k;
      ball.vz += (dz * invDt - ball.vz) * k;
    }

    function step(dt, held) {
      const spd = held ? 0 : Math.hypot(ball.vx, ball.vz);
      const pullIn = 1 - Math.exp(-dt / 0.09);
      if (!held) {
        for (const [axis, lo, hi] of [['x', box.x0, box.x1], ['z', box.z0, box.z1]]) {
          const out = ball[axis] < lo ? lo - ball[axis] : ball[axis] > hi ? hi - ball[axis] : 0;
          if (out) {
            ball[axis] += Math.abs(out) < 0.5 ? out : out * pullIn;
            ball['v' + axis] = 0;
          }
        }
      }

      if (spd > 0) {
        const damped = Math.max(0, spd * Math.exp(-0.92 * dt) - 36 * dt);
        const ratio = damped / spd;
        ball.vx *= ratio;
        ball.vz *= ratio;
        const dx = ball.vx * dt, dz = ball.vz * dt;
        ball.x += dx;
        ball.z += dz;
        rollMatrix(dx, dz);
        if (ball.x < box.x0 && ball.vx < 0) { ball.x = box.x0; ball.vx = Math.abs(ball.vx) * 0.78; }
        if (ball.x > box.x1 && ball.vx > 0) { ball.x = box.x1; ball.vx = -Math.abs(ball.vx) * 0.78; }
        if (ball.z < box.z0 && ball.vz < 0) { ball.z = box.z0; ball.vz = Math.abs(ball.vz) * 0.78; }
        if (ball.z > box.z1 && ball.vz > 0) { ball.z = box.z1; ball.vz = -Math.abs(ball.vz) * 0.78; }
      }

      if (ball.y > 0 || ball.vy > 0) {
        ball.vy -= 1500 * dt;
        ball.y += ball.vy * dt;
        if (ball.y <= 0) {
          ball.y = 0;
          ball.vy = ball.vy < -90 ? -ball.vy * 0.48 : 0;
        }
      }
    }

    function center() {
      return { x: ball.x, y: ball.z * SE - (ball.y + ball.r) * CE };
    }

    function draw(ctx) {
      const r = ball.r;
      const c = center();
      const m = ball.m;
      ctx.save();
      ctx.lineCap = ctx.lineJoin = 'round';

      // Soft layered contact shadow
      const sx = ball.x + r * 0.48 + ball.y * 0.34;
      const sy = ball.z * SE + r * 0.1 + ball.y * 0.08;
      ctx.fillStyle = 'rgba(0,0,0,0.032)';
      for (let i = 0; i < 6; i++) {
        const sr = r * (1.2 - i * 0.12);
        ctx.beginPath();
        ctx.ellipse(sx, sy, sr, sr * SE, 0, 0, TAU);
        ctx.fill();
      }

      // 3D north pole for gold cap & loop
      const poleX = m[1];
      const poleY = m[4];
      const poleZ = m[7];
      const poleDepth = poleZ * CE + poleY * SE;
      const capX = c.x + poleX * (r * 0.95);
      const capY = c.y + (poleZ * SE - poleY * CE) * (r * 0.95);
      const loopX = c.x + poleX * (r * 1.28);
      const loopY = c.y + (poleZ * SE - poleY * CE) * (r * 1.28);

      const drawCap = (outlineOnly) => {
        if (outlineOnly) {
          ctx.beginPath();
          ctx.moveTo(capX, capY);
          ctx.lineTo(loopX, loopY);
          ctx.strokeStyle = '#F6F6F3';
          ctx.lineWidth = r * 0.42 + 4.8;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(loopX, loopY, r * 0.19 + 2.6, 0, TAU);
          ctx.fillStyle = '#F6F6F3';
          ctx.fill();
          return;
        }
        // Golden hanging ring
        ctx.beginPath();
        ctx.arc(loopX, loopY, r * 0.19, 0, TAU);
        ctx.strokeStyle = '#E9B53A';
        ctx.lineWidth = Math.max(1.6, r * 0.11);
        ctx.stroke();

        // Golden cap collar
        ctx.beginPath();
        ctx.arc(capX, capY, r * 0.27, 0, TAU);
        ctx.fillStyle = '#E9B53A';
        ctx.fill();
        ctx.strokeStyle = '#B88418';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      };

      // White sticker outline for cap + sphere
      drawCap(true);
      ctx.beginPath();
      ctx.arc(c.x, c.y, r + 3.4, 0, TAU);
      ctx.fillStyle = '#F6F6F3';
      ctx.fill();

      // If cap is behind sphere, draw cap before sphere
      if (poleDepth < 0) drawCap(false);

      // Glossy festive crimson body
      ctx.save();
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, TAU);
      const grad = ctx.createRadialGradient(c.x - r * 0.34, c.y - r * 0.36, r * 0.12, c.x, c.y, r * 1.05);
      grad.addColorStop(0, '#F04A4F');
      grad.addColorStop(0.55, '#D12229');
      grad.addColorStop(1, '#8F131A');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.clip();

      // 3D-rotated golden festive ribbon wave
      ctx.strokeStyle = 'rgba(246, 206, 92, 0.85)';
      ctx.lineWidth = Math.max(1.4, r * 0.1);
      ctx.beginPath();
      let pen = false;
      for (const p of bandPts) {
        const rx = m[0] * p[0] + m[1] * p[1] + m[2] * p[2];
        const ry = m[3] * p[0] + m[4] * p[1] + m[5] * p[2];
        const rz = m[6] * p[0] + m[7] * p[1] + m[8] * p[2];
        if (rz * CE + ry * SE < 0) {
          pen = false;
          continue;
        }
        const px = c.x + rx * r;
        const py = c.y + (rz * SE - ry * CE) * r;
        if (pen) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        pen = true;
      }
      ctx.stroke();

      // 3D-rotated golden sparkle dots
      ctx.fillStyle = '#FFE499';
      for (const p of starSpots) {
        const rx = m[0] * p[0] + m[1] * p[1] + m[2] * p[2];
        const ry = m[3] * p[0] + m[4] * p[1] + m[5] * p[2];
        const rz = m[6] * p[0] + m[7] * p[1] + m[8] * p[2];
        const d = rz * CE + ry * SE;
        if (d < 0.08) continue;
        const px = c.x + rx * r;
        const py = c.y + (rz * SE - ry * CE) * r;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(1.1, r * 0.075 * d), 0, TAU);
        ctx.fill();
      }

      // Glossy specular highlight
      ctx.beginPath();
      ctx.ellipse(c.x - r * 0.34, c.y - r * 0.34, r * 0.28, r * 0.16, -0.65, 0, TAU);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(c.x - r * 0.14, c.y - r * 0.52, r * 0.07, 0, TAU);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fill();
      ctx.restore();

      // If cap is in front of sphere, draw on top
      if (poleDepth >= 0) drawCap(false);

      ctx.restore();
    }

    function hitTest(clientX, clientY, mode) {
      const c = center();
      const d = Math.hypot(clientX - c.x, clientY - c.y);
      if (mode === 'aim') return d < ball.r + 34;
      if (Math.hypot(ball.vx, ball.vz) > 25 && d < ball.r + 120) return true;
      return d < ball.r + (mode === 'mouse' ? 14 : 20);
    }

    return {
      kind: 'ornament',
      b: ball,
      box,
      bounds: setBounds,
      push,
      step,
      carry,
      center,
      draw,
      hitTest,
    };
  }

  // =========================================================================
  // 6. Snowball Toy (Optional Rolling Growth + Snow Puff Particles)
  // =========================================================================
  function createSnowballToy() {
    const ball = {
      x: 0,
      z: 0,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      r: 17,
      m: [0.85, 0.25, 0.46, -0.32, 0.94, 0.1, -0.41, -0.23, 0.88],
    };
    const box = { x0: 0, x1: 1, z0: 0, z1: 1 };
    const puffs = [];
    let initialized = false;
    let baseR = 17;
    let growEnabled = false;
    let idleTimer = 0;

    // Soft snow texture speckles on unit sphere
    const dimples = [
      [0.45, 0.42, 0.78, 0.14],
      [-0.52, 0.35, 0.77, 0.11],
      [0.2, -0.58, 0.79, 0.12],
      [-0.35, -0.48, -0.8, 0.13],
      [0.62, -0.22, -0.75, 0.1],
      [-0.78, 0.12, -0.61, 0.12],
      [0.12, 0.88, -0.46, 0.11],
      [-0.18, -0.86, 0.47, 0.1],
    ];

    function updateBoxPadding() {
      const pad = ball.r + 8;
      if (box._w) {
        box.x0 = box._l + pad;
        box.x1 = box._l + box._w - pad - ball.r * 0.4;
        box.z0 = (box._t + pad * 1.2) / SE;
        box.z1 = (box._b - ball.r * 0.6) / SE;
      }
    }

    function setBounds(left, width, topY, botY, scale = 1, reset = false) {
      const prevBase = baseR || 16.5;
      baseR = 16.5 * scale;
      const growFactor = growEnabled && !reset ? clamp(ball.r / prevBase, 1, 2.15) : 1;
      ball.r = baseR * growFactor;
      box._l = left;
      box._w = width;
      box._t = topY;
      box._b = botY;

      if (reset) {
        initialized = false;
        ball.vx = ball.vz = ball.vy = ball.y = 0;
        ball.r = baseR;
        idleTimer = 0;
        puffs.length = 0;
      }
      updateBoxPadding();

      if (!initialized) {
        initialized = true;
        ball.x = left + width * (width < 560 ? 0.25 : 0.28);
        ball.z = (topY + (botY - topY) * (width < 560 ? 0.84 : 0.76)) / SE;
      }
      ball.x = clamp(ball.x, box.x0, box.x1);
      ball.z = clamp(ball.z, box.z0, box.z1);
    }

    function setGrow(enabled) {
      growEnabled = !!enabled;
      if (!growEnabled) {
        ball.r = baseR;
        updateBoxPadding();
      }
    }

    function emitPuff(count = 8, spread = 1) {
      const c = center();
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * TAU;
        const spd = (35 + Math.random() * 115) * spread;
        puffs.push({
          x: c.x + (Math.random() - 0.5) * ball.r * 0.6,
          y: c.y + (Math.random() - 0.5) * ball.r * 0.5,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35 * spread,
          r: 2.2 + Math.random() * 3.8,
          t: 0,
          life: 0.32 + Math.random() * 0.26,
        });
      }
      if (puffs.length > 48) puffs.splice(0, puffs.length - 48);
    }

    function rollMatrix(dx, dz) {
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-4) return;
      const ang = dist / ball.r;
      const ax = dz / dist, az = -dx / dist;
      const c = Math.cos(ang), s = Math.sin(ang), k = 1 - c;
      const rot = [
        k * ax * ax + c, -s * az, k * ax * az,
        s * az, c, -s * ax,
        k * ax * az, s * ax, k * az * az + c,
      ];
      const m = ball.m;
      const next = [];
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 3; col++) {
          next.push(rot[r * 3] * m[col] + rot[r * 3 + 1] * m[3 + col] + rot[r * 3 + 2] * m[6 + col]);
        }
      }
      ball.m = next;

      if (growEnabled) {
        const maxR = baseR * 2.15;
        if (ball.r < maxR) {
          ball.r = Math.min(maxR, ball.r + dist * 0.0085);
          updateBoxPadding();
        }
      }
    }

    function push(vx, vz, vy, isCombo) {
      idleTimer = 0;
      const hitSpd = Math.hypot(vx, vz);
      if (hitSpd > 180) emitPuff(isCombo ? 12 : 6, isCombo ? 1.25 : 0.9);

      // Burst & reset if grown near max and hit hard with a combo
      if (growEnabled && ball.r >= baseR * 1.85 && (isCombo || hitSpd > 880)) {
        emitPuff(20, 1.6);
        ball.r = baseR;
        updateBoxPadding();
      }

      ball.vx += vx;
      ball.vz += vz;
      ball.vy = Math.max(ball.vy, vy || 0);
      const spd = Math.hypot(ball.vx, ball.vz);
      if (spd > 1420) {
        ball.vx *= 1420 / spd;
        ball.vz *= 1420 / spd;
      }
    }

    function carry(wx, wz, dt) {
      idleTimer = 0;
      const dx = wx - ball.x, dz = wz - ball.z;
      const k = 1 - Math.exp(-dt / 0.06);
      const invDt = 1 / Math.max(dt, 0.004);
      ball.x = wx;
      ball.z = wz;
      ball.y = ball.vy = 0;
      rollMatrix(dx, dz);
      ball.vx += (dx * invDt - ball.vx) * k;
      ball.vz += (dz * invDt - ball.vz) * k;
    }

    function step(dt, held) {
      const spd = held ? 0 : Math.hypot(ball.vx, ball.vz);
      const pullIn = 1 - Math.exp(-dt / 0.09);
      if (!held) {
        for (const [axis, lo, hi] of [['x', box.x0, box.x1], ['z', box.z0, box.z1]]) {
          const out = ball[axis] < lo ? lo - ball[axis] : ball[axis] > hi ? hi - ball[axis] : 0;
          if (out) {
            ball[axis] += Math.abs(out) < 0.5 ? out : out * pullIn;
            ball['v' + axis] = 0;
          }
        }
      }

      if (held) {
        idleTimer = 0;
      } else if (spd > 0) {
        idleTimer = 0;
        const damped = Math.max(0, spd * Math.exp(-1.18 * dt) - 52 * dt);
        const ratio = damped / spd;
        ball.vx *= ratio;
        ball.vz *= ratio;
        const dx = ball.vx * dt, dz = ball.vz * dt;
        ball.x += dx;
        ball.z += dz;
        rollMatrix(dx, dz);
        if (ball.x < box.x0 && ball.vx < 0) { ball.x = box.x0; ball.vx = Math.abs(ball.vx) * 0.62; }
        if (ball.x > box.x1 && ball.vx > 0) { ball.x = box.x1; ball.vx = -Math.abs(ball.vx) * 0.62; }
        if (ball.z < box.z0 && ball.vz < 0) { ball.z = box.z0; ball.vz = Math.abs(ball.vz) * 0.62; }
        if (ball.z > box.z1 && ball.vz > 0) { ball.z = box.z1; ball.vz = -Math.abs(ball.vz) * 0.62; }
      } else if (growEnabled && ball.r > baseR + 0.05) {
        idleTimer += dt;
        if (idleTimer >= 15) {
          const shrinkSpeed = Math.max(1.6, (ball.r - baseR) * 0.45);
          ball.r = Math.max(baseR, ball.r - dt * shrinkSpeed);
          if (ball.r - baseR <= 0.05) {
            ball.r = baseR;
            idleTimer = 0;
          }
          updateBoxPadding();
        }
      }

      if (ball.y > 0 || ball.vy > 0) {
        ball.vy -= 1500 * dt;
        ball.y += ball.vy * dt;
        if (ball.y <= 0) {
          ball.y = 0;
          if (ball.vy < -140) emitPuff(5, 0.7);
          ball.vy = ball.vy < -90 ? -ball.vy * 0.32 : 0;
        }
      }

      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.t += dt;
        if (p.t >= p.life) {
          puffs.splice(i, 1);
          continue;
        }
        p.vy += 190 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }

    function center() {
      return { x: ball.x, y: ball.z * SE - (ball.y + ball.r) * CE };
    }

    function draw(ctx) {
      const r = ball.r;
      const c = center();
      const m = ball.m;
      ctx.save();

      // Soft contact shadow
      const sx = ball.x + r * 0.46 + ball.y * 0.34;
      const sy = ball.z * SE + r * 0.1 + ball.y * 0.08;
      ctx.fillStyle = 'rgba(0,0,0,0.032)';
      for (let i = 0; i < 6; i++) {
        const sr = r * (1.2 - i * 0.12);
        ctx.beginPath();
        ctx.ellipse(sx, sy, sr, sr * SE, 0, 0, TAU);
        ctx.fill();
      }

      // Crisp sticker outline (slightly cool-tinted outer stroke so white snow reads cleanly)
      ctx.beginPath();
      ctx.arc(c.x, c.y, r + 3.4, 0, TAU);
      ctx.fillStyle = '#F6F6F3';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(c.x, c.y, r + 0.9, 0, TAU);
      ctx.fillStyle = '#CFDDE8';
      ctx.fill();

      // Snowball body gradient
      ctx.save();
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, TAU);
      const grad = ctx.createRadialGradient(c.x - r * 0.3, c.y - r * 0.32, r * 0.15, c.x, c.y, r * 1.05);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.68, '#F1F6FA');
      grad.addColorStop(1, '#D5E3EE');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.clip();

      // 3D-rotated snow dimples
      for (const d of dimples) {
        const rx = m[0] * d[0] + m[1] * d[1] + m[2] * d[2];
        const ry = m[3] * d[0] + m[4] * d[1] + m[5] * d[2];
        const rz = m[6] * d[0] + m[7] * d[1] + m[8] * d[2];
        const depth = rz * CE + ry * SE;
        if (depth < 0.05) continue;
        const px = c.x + rx * r;
        const py = c.y + (rz * SE - ry * CE) * r;
        ctx.beginPath();
        ctx.arc(px, py, r * d[3] * (0.65 + 0.35 * depth), 0, TAU);
        ctx.fillStyle = `rgba(182, 203, 220, ${0.42 * depth})`;
        ctx.fill();
      }
      ctx.restore();

      // Snow puff particles
      for (const p of puffs) {
        const a = 1 - p.t / p.life;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (0.7 + 0.5 * (1 - a)), 0, TAU);
        ctx.fillStyle = `rgba(255, 255, 255, ${0.88 * a})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(186, 208, 226, ${0.55 * a})`;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      ctx.restore();
    }

    function hitTest(clientX, clientY, mode) {
      const c = center();
      const d = Math.hypot(clientX - c.x, clientY - c.y);
      if (mode === 'aim') return d < ball.r + 34;
      if (Math.hypot(ball.vx, ball.vz) > 25 && d < ball.r + 120) return true;
      return d < ball.r + (mode === 'mouse' ? 14 : 20);
    }

    return {
      kind: 'snowball',
      b: ball,
      box,
      bounds: setBounds,
      setGrow,
      emitPuff,
      push,
      step,
      carry,
      center,
      draw,
      hitTest,
    };
  }

  // =========================================================================
  // 7. Holiday Visual Effects (Run Snow Trail, Click Snowflakes, Sleep Snowfall)
  // =========================================================================
  function createHolidayEffects() {
    const particles = [];
    let trailAcc = 0;
    let sleepAcc = 0;

    function drawSnowflakeStar(ctx, x, y, r, rot) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = (i * PI) / 3;
        const ca = cos(a) * r;
        const sa = sin(a) * r;
        ctx.moveTo(-ca, -sa);
        ctx.lineTo(ca, sa);
      }
      ctx.stroke();
      ctx.restore();
    }

    function emitTrail(x, y, vx, vy, scale, dt) {
      const spd = hypot(vx, vy);
      if (spd < 170) return;
      trailAcc += dt * clamp(spd / 22, 8, 28);
      while (trailAcc >= 1) {
        trailAcc -= 1;
        particles.push({
          kind: Math.random() < 0.38 ? 'flake' : 'dust',
          x: x + (Math.random() - 0.5) * 18 * scale,
          y: y - 4 * scale + (Math.random() - 0.5) * 8 * scale,
          vx: -vx * 0.08 + (Math.random() - 0.5) * 32,
          vy: -14 - Math.random() * 24,
          r: (2.0 + Math.random() * 2.8) * scale,
          rot: Math.random() * TAU,
          vrot: (Math.random() - 0.5) * 3.2,
          t: 0,
          life: 0.42 + Math.random() * 0.34,
          gravity: 55,
        });
      }
      if (particles.length > 140) particles.splice(0, particles.length - 140);
    }

    function emitClickSnow(x, y, scale, isBoth) {
      const count = isBoth ? 12 : 7;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * TAU + (Math.random() - 0.5) * 0.45;
        const spd = (42 + Math.random() * 78) * scale * (isBoth ? 1.2 : 1);
        particles.push({
          kind: i % 2 === 0 ? 'flake' : 'spark',
          x,
          y,
          vx: cos(ang) * spd,
          vy: sin(ang) * spd * SE - 12 * scale,
          r: (3.2 + Math.random() * 2.8) * scale,
          rot: Math.random() * TAU,
          vrot: (Math.random() - 0.5) * 4.5,
          t: 0,
          life: 0.48 + Math.random() * 0.25,
          gravity: 30,
        });
      }
      if (particles.length > 140) particles.splice(0, particles.length - 140);
    }

    function emitSleepSnow(catX, catY, scale, dt) {
      sleepAcc += dt * 7.5;
      while (sleepAcc >= 1) {
        sleepAcc -= 1;
        particles.push({
          kind: Math.random() < 0.55 ? 'flake' : 'dust',
          x: catX + (Math.random() - 0.5) * 125 * scale,
          y: catY - (75 + Math.random() * 45) * scale,
          vx: (Math.random() - 0.5) * 16,
          vy: (18 + Math.random() * 20) * scale,
          r: (2.2 + Math.random() * 2.6) * scale,
          rot: Math.random() * TAU,
          vrot: (Math.random() - 0.5) * 1.4,
          swayAmp: 12 + Math.random() * 14,
          swayFreq: 1.4 + Math.random() * 1.2,
          swayPhase: Math.random() * TAU,
          t: 0,
          life: 2.4 + Math.random() * 1.3,
          gravity: 0,
        });
      }
      if (particles.length > 140) particles.splice(0, particles.length - 140);
    }

    function step(dt) {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.t += dt;
        if (p.t >= p.life) {
          particles.splice(i, 1);
          continue;
        }
        p.vy += p.gravity * dt;
        const sway = p.swayAmp ? sin(p.t * p.swayFreq + p.swayPhase) * p.swayAmp : 0;
        p.x += (p.vx + sway) * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
      }
    }

    function draw(ctx) {
      if (!particles.length) return;
      ctx.save();
      ctx.lineCap = 'round';
      for (const p of particles) {
        const u = p.t / p.life;
        const alpha = u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85;
        if (alpha <= 0.01) continue;

        if (p.kind === 'flake') {
          ctx.strokeStyle = `rgba(175, 212, 238, ${0.55 * alpha})`;
          ctx.lineWidth = 2.6;
          drawSnowflakeStar(ctx, p.x, p.y, p.r, p.rot);
          ctx.strokeStyle = `rgba(255, 255, 255, ${0.95 * alpha})`;
          ctx.lineWidth = 1.3;
          drawSnowflakeStar(ctx, p.x, p.y, p.r, p.rot);
        } else if (p.kind === 'spark') {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 0.55, 0, TAU);
          ctx.fillStyle = `rgba(255, 255, 255, ${0.92 * alpha})`;
          ctx.fill();
          ctx.strokeStyle = `rgba(180, 216, 242, ${0.65 * alpha})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 0.62, 0, TAU);
          ctx.fillStyle = `rgba(255, 255, 255, ${0.78 * alpha})`;
          ctx.fill();
          ctx.strokeStyle = `rgba(195, 215, 232, ${0.38 * alpha})`;
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function clear() {
      particles.length = 0;
      trailAcc = 0;
      sleepAcc = 0;
    }

    return {
      emitTrail,
      emitClickSnow,
      emitSleepSnow,
      step,
      draw,
      clear,
    };
  }

  // =========================================================================
  // 6b. Interactive 3D-Rotated Sticker Walnut Toy (Hyacinth Macaw Exclusive)
  // =========================================================================
  function createWalnutToy() {
    const ball = {
      x: 0,
      z: 0,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      r: 16,
      m: [0.94, 0.14, 0.31, -0.18, 0.97, 0.13, -0.28, -0.18, 0.94],
    };
    const box = { x0: 0, x1: 1, z0: 0, z1: 1 };
    let initialized = false;
    let bounceCb = null;

    // Precompute walnut meridian seam + organic shell ridges on unit sphere
    const seamPts = [];
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * TAU;
      seamPts.push([Math.sin(a) * 0.06, Math.cos(a), Math.sin(a) * 0.99]);
    }
    const ridges = [];
    for (let side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const pts = [];
        const baseAz = side * (0.55 + k * 0.38);
        for (let i = 0; i <= 12; i++) {
          const u = (i / 12) * 2 - 1;
          const lat = u * 1.15;
          const az = baseAz + Math.sin(u * 4.2 + k) * 0.16;
          const cl = Math.cos(lat);
          pts.push([Math.sin(az) * cl, Math.sin(lat), Math.cos(az) * cl]);
        }
        ridges.push(pts);
      }
    }

    function setBounds(left, width, topY, botY, scale = 1, reset = false) {
      ball.r = 14.5 * scale;
      if (reset) {
        initialized = false;
        ball.vx = ball.vz = ball.vy = ball.y = 0;
      }
      const pad = ball.r + 8;
      box.x0 = left + pad;
      box.x1 = left + width - pad - ball.r * 0.4;
      box.z0 = (topY + pad * 1.2) / SE;
      box.z1 = (botY - ball.r * 0.6) / SE;

      if (!initialized) {
        initialized = true;
        ball.x = left + width * (width < 560 ? 0.46 : 0.42);
        ball.z = (topY + (botY - topY) * (width < 560 ? 0.82 : 0.7)) / SE;
      }
      ball.x = clamp(ball.x, box.x0, box.x1);
      ball.z = clamp(ball.z, box.z0, box.z1);
    }

    function rollMatrix(dx, dz) {
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-4) return;
      const ang = dist / ball.r;
      const ax = dz / dist, az = -dx / dist;
      const c = Math.cos(ang), s = Math.sin(ang), k = 1 - c;
      const rot = [
        k * ax * ax + c, -s * az, k * ax * az,
        s * az, c, -s * ax,
        k * ax * az, s * ax, k * az * az + c,
      ];
      const m = ball.m;
      const next = [];
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 3; col++) {
          next.push(rot[r * 3] * m[col] + rot[r * 3 + 1] * m[3 + col] + rot[r * 3 + 2] * m[6 + col]);
        }
      }
      ball.m = next;
    }

    function push(vx, vz, vy) {
      ball.vx += vx;
      ball.vz += vz;
      ball.vy = Math.max(ball.vy, vy || 0);
      const spd = Math.hypot(ball.vx, ball.vz);
      if (spd > 1550) {
        ball.vx *= 1550 / spd;
        ball.vz *= 1550 / spd;
      }
    }

    function carry(wx, wz, dt) {
      if (dt > 0) {
        ball.vx = (wx - ball.x) / dt;
        ball.vz = (wz - ball.z) / dt;
        rollMatrix(wx - ball.x, wz - ball.z);
      }
      ball.x = clamp(wx, box.x0, box.x1);
      ball.z = clamp(wz, box.z0, box.z1);
      ball.y = ball.vy = 0;
    }

    function notifyBounce(speed) {
      if (bounceCb && speed > 75) {
        bounceCb(clamp(speed / 520, 0.35, 1.15));
      }
    }

    function step(dt, carried = false) {
      if (carried) return;
      const damp = Math.exp(-dt * (ball.y > 0.5 ? 0.55 : 2.1));
      ball.vx *= damp;
      ball.vz *= damp;
      if (Math.hypot(ball.vx, ball.vz) < 4) ball.vx = ball.vz = 0;

      const ox = ball.x, oz = ball.z;
      ball.x += ball.vx * dt;
      ball.z += ball.vz * dt;
      if (ball.y > 0 || ball.vy !== 0) {
        ball.vy -= 1450 * dt;
        ball.y += ball.vy * dt;
        if (ball.y <= 0) {
          const hitSpd = Math.abs(ball.vy);
          ball.y = 0;
          if (hitSpd > 110) notifyBounce(hitSpd * 0.75);
          ball.vy = hitSpd > 90 ? hitSpd * 0.42 : 0;
        }
      }

      if (ball.x < box.x0) { ball.x = box.x0; notifyBounce(Math.abs(ball.vx)); ball.vx = Math.abs(ball.vx) * 0.72; }
      if (ball.x > box.x1) { ball.x = box.x1; notifyBounce(Math.abs(ball.vx)); ball.vx = -Math.abs(ball.vx) * 0.72; }
      if (ball.z < box.z0) { ball.z = box.z0; notifyBounce(Math.abs(ball.vz)); ball.vz = Math.abs(ball.vz) * 0.72; }
      if (ball.z > box.z1) { ball.z = box.z1; notifyBounce(Math.abs(ball.vz)); ball.vz = -Math.abs(ball.vz) * 0.72; }

      rollMatrix(ball.x - ox, ball.z - oz);
    }

    function draw(ctx) {
      const r = ball.r;
      const gx = ball.x;
      const gy = ball.z * SE;
      const cy = gy - (r + ball.y) * CE;
      const hFrac = clamp(ball.y / (r * 3), 0, 1);
      const m = ball.m;

      ctx.save();
      // Ground shadow
      ctx.beginPath();
      ctx.ellipse(gx, gy + r * 0.08, r * (0.98 - 0.34 * hFrac), r * SE * (1.05 - 0.34 * hFrac), 0, 0, TAU);
      ctx.fillStyle = `rgba(0,0,0,${0.17 * (1 - 0.55 * hFrac)})`;
      ctx.fill();

      const rx = r * 1.07;
      const ry = r * 0.94;
      const traceNut = () => {
        ctx.beginPath();
        ctx.ellipse(gx, cy, rx, ry, 0, 0, TAU);
      };

      // White sticker outline
      traceNut();
      ctx.lineWidth = Math.max(3.6, r * 0.24);
      ctx.strokeStyle = '#F6F6F3';
      ctx.stroke();

      // Warm walnut shell gradient
      traceNut();
      const grad = ctx.createRadialGradient(gx - r * 0.32, cy - r * 0.34, r * 0.14, gx, cy, r * 1.15);
      grad.addColorStop(0, '#D9A066');
      grad.addColorStop(0.55, '#B3743B');
      grad.addColorStop(1, '#7A481F');
      ctx.fillStyle = grad;
      ctx.fill();

      // Clip to walnut body and project 3D seam & shell grooves
      ctx.save();
      traceNut();
      ctx.clip();

      const draw3dCurve = (pts, strokeStyle, lw) => {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        let open = false;
        ctx.beginPath();
        for (const p of pts) {
          const tx = m[0] * p[0] + m[1] * p[1] + m[2] * p[2];
          const ty = m[3] * p[0] + m[4] * p[1] + m[5] * p[2];
          const tz = m[6] * p[0] + m[7] * p[1] + m[8] * p[2];
          if (tz > -0.05) {
            const sx = gx + tx * rx;
            const sy = cy - ty * ry;
            if (!open) { ctx.moveTo(sx, sy); open = true; }
            else ctx.lineTo(sx, sy);
          } else {
            open = false;
          }
        }
        ctx.stroke();
      };

      // Organic carved grooves
      for (const ridge of ridges) {
        draw3dCurve(ridge, 'rgba(72, 39, 14, 0.42)', Math.max(1.2, r * 0.085));
      }
      // Iconic walnut center seam (dark groove + light lip)
      draw3dCurve(seamPts, '#5C3212', Math.max(1.9, r * 0.13));
      draw3dCurve(seamPts, 'rgba(242, 198, 148, 0.48)', Math.max(0.85, r * 0.055));

      // Subtle glossy top highlight
      ctx.beginPath();
      ctx.ellipse(gx - r * 0.28, cy - r * 0.34, r * 0.28, r * 0.15, -0.5, 0, TAU);
      ctx.fillStyle = 'rgba(255, 236, 210, 0.26)';
      ctx.fill();
      ctx.restore();

      ctx.restore();
    }

    return {
      b: ball,
      bounds: setBounds,
      step,
      push,
      carry,
      draw,
      onBounce(fn) {
        bounceCb = fn;
      },
      hit(x, y) {
        return Math.hypot(x - ball.x, y - (ball.z * SE - (ball.r + ball.y) * CE)) <= ball.r + 12;
      },
    };
  }

  global.CatController = {
    create: createController,
    Shake: ShakeDetector,
    TUNE,
  };

  global.YarnBall = {
    create: createYarnBall,
  };

  global.OrnamentBall = {
    create: createOrnamentBall,
  };

  global.SnowballToy = {
    create: createSnowballToy,
  };

  global.WalnutToy = {
    create: createWalnutToy,
  };

  global.HolidayEffects = {
    create: createHolidayEffects,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
