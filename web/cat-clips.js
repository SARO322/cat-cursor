/**
 * CatCursor 16 Frame-by-Frame & Procedural Skeletal Animation Clips
 *
 * Exposes `window.CatClips` with all 16 clips:
 * idle, walk, run, sit, loading, lieDown, sleep, wake,
 * pawLeft, pawRight, pawBoth, spinFall, purr360, stretch, meow, roll.
 */
(function (global) {
  'use strict';

  const CatPose = global.CatPose;
  const { make, DEG } = CatPose;
  const TAU = Math.PI * 2;

  const sin1 = (u) => Math.sin(u * TAU);
  const cos1 = (u) => Math.cos(u * TAU);
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const ss = (a, b, v) => {
    const u = clamp((v - a) / (b - a));
    return u * u * (3 - 2 * u);
  };
  const frac = (v) => v - Math.floor(v);
  const bump = (u, center, halfWidth) => {
    const d = Math.abs(u - center) / halfWidth;
    return d >= 1 ? 0 : (1 + Math.cos(d * Math.PI)) / 2;
  };
  const win = (u, start, end, fade) => ss(start, start + fade, u) * (1 - ss(end - fade, end, u));

  function clonePose(p) {
    const out = {};
    for (const k in p) out[k] = Object.assign({}, p[k]);
    return out;
  }

  function overPose(base, patch) {
    return CatPose.merge(clonePose(base), patch);
  }

  /** Monotonic cubic Hermite keyframe sequence evaluator with optional per-part overlap lag. */
  function buildSequence(keyframes, lagByGroup = {}) {
    const n = keyframes.length;
    const times = keyframes.map((kf) => kf[0]);
    const groups = Object.keys(keyframes[0][1]);
    const tracks = {};

    for (const g of groups) {
      tracks[g] = {};
      for (const prop in keyframes[0][1][g]) {
        const vals = keyframes.map((kf) => kf[1][g][prop]);
        const slopes = [];
        const mIn = new Array(n).fill(0);
        const mOut = new Array(n).fill(0);

        for (let i = 0; i < n - 1; i++) {
          slopes.push((vals[i + 1] - vals[i]) / (times[i + 1] - times[i]));
        }
        for (let i = 1; i < n - 1; i++) {
          if (keyframes[i][2] === 'hit') {
            mIn[i] = 2 * slopes[i - 1];
            mOut[i] = 0;
            continue;
          }
          if (slopes[i - 1] * slopes[i] > 0) {
            const dt0 = times[i] - times[i - 1];
            const dt1 = times[i + 1] - times[i];
            const w1 = 2 * dt1 + dt0;
            const w2 = dt1 + 2 * dt0;
            mIn[i] = mOut[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
          }
        }
        tracks[g][prop] = { v: vals, mi: mIn, mo: mOut };
      }
    }

    const evalTrack = (tr, u) => {
      let i = 0;
      while (i < n - 2 && u >= times[i + 1]) i++;
      const dt = times[i + 1] - times[i];
      const t = clamp((u - times[i]) / dt);
      const t2 = t * t;
      const t3 = t2 * t;
      return (
        (2 * t3 - 3 * t2 + 1) * tr.v[i] +
        (t3 - 2 * t2 + t) * dt * tr.mo[i] +
        (3 * t2 - 2 * t3) * tr.v[i + 1] +
        (t3 - t2) * dt * tr.mi[i + 1]
      );
    };

    return (u) => {
      const out = {};
      for (const g of groups) {
        const lag = lagByGroup[g] || 0;
        const ug = lag ? clamp(u - lag * ss(0, 3 * lag, u) * (1 - ss(1 - 3 * lag, 1, u))) : u;
        out[g] = {};
        for (const prop in tracks[g]) {
          out[g][prop] = evalTrack(tracks[g][prop], ug);
        }
      }
      return out;
    };
  }

  // --- Base Standing Posture ---
  const makeStand = (patch) =>
    CatPose.merge(
      make({
        pelvis: { y: 28, z: -16.5 },
        chest: { y: 29.5, z: 14 },
        head: { y: 53, z: 23 },
      }),
      patch || {}
    );

  const STAND_BASE = makeStand({
    tail: { lift: 50 * DEG, curlUp: 55 * DEG, side: 0, curlSide: 0 },
  });

  // 1. Idle (32 frames, 4.0s)
  function poseIdle(u) {
    const p = clonePose(STAND_BASE);
    const breath = 0.5 - 0.5 * cos1(2 * u);
    p.chest.y += 0.9 * breath;
    p.pelvis.y += 0.5 * breath;
    p.head.y += 1.4 * (0.5 - 0.5 * cos1(2 * u - 0.08));
    p.head.x += 0.9 * sin1(u);
    p.head.yaw += 6 * DEG * bump(u, 0.62, 0.2);
    p.head.roll += 4 * DEG * bump(u, 0.62, 0.22);
    p.pelvis.x += 0.7 * sin1(u);
    p.chest.x += 0.7 * sin1(u);
    p.tail.side += 14 * DEG * sin1(u);
    p.tail.curlSide += 30 * DEG * sin1(u - 0.14);
    p.tail.curlUp += 8 * DEG * sin1(2 * u - 0.2);
    p.eyes.open = 1 - bump(u, 0.3, 0.035);
    const twitch = bump(u, 0.545, 0.022) + 0.7 * bump(u, 0.6, 0.022);
    p.earL.splay += 24 * DEG * twitch;
    p.earL.pitch += 14 * DEG * twitch;
    return p;
  }

  const IDLE_ZERO = poseIdle(0);

  // Gait helper
  function evalFootCycle(phase, stride, duty, liftH) {
    phase = frac(phase);
    const halfSpan = (stride * duty) / 2;
    if (phase < duty) {
      return { z: halfSpan - stride * phase, y: 0, curl: 0, swing: 0 };
    }
    const s = (phase - duty) / (1 - duty);
    const airFrac = 1 - duty;
    const endSlope = -stride * airFrac;
    const s2 = s * s;
    const s3 = s2 * s;
    const z = (2 * s3 - 3 * s2 + 1) * -halfSpan + (s3 - 2 * s2 + s) * endSlope + (3 * s2 - 2 * s3) * halfSpan + (s3 - s2) * endSlope;
    const y = liftH * Math.pow(Math.sin(Math.PI * Math.pow(s, 0.85)), 1.25);
    return {
      z,
      y,
      curl: Math.pow(Math.sin(Math.PI * Math.pow(s, 0.7)), 2),
      swing: Math.sin(Math.PI * s),
    };
  }

  // 2. Walk (16 frames, 0.72s)
  const WALK_SPEC = { stride: 40, duty: 0.62 };
  const WALK_PHASE = { legBL: 0, legFL: 0.25, legBR: 0.5, legFR: 0.75 };

  function poseWalk(u) {
    const p = makeStand();
    for (const legName in WALK_PHASE) {
      const cyc = evalFootCycle(u - WALK_PHASE[legName], WALK_SPEC.stride, WALK_SPEC.duty, legName[3] === 'F' ? 10.5 : 9);
      const side = legName[4] === 'L' ? 1 : -1;
      const leg = p[legName];
      leg.z += cyc.z;
      leg.y = cyc.y;
      leg.curl = 0.8 * cyc.curl;
      leg.x = side * (8.6 - 1.4 * cyc.swing);
    }
    p.pelvis.y = 27.4 + 1.3 * cos1(2 * u - 0.62);
    p.chest.y = 29 + 1.3 * cos1(2 * u - 1.12);
    p.pelvis.x = 1.6 * cos1(u - 0.31);
    p.chest.x = 1.4 * cos1(u - 0.56);
    p.pelvis.roll = 6 * DEG * cos1(u - 0.31);
    p.chest.roll = 5 * DEG * cos1(u - 0.56);
    p.head.y = 52 + 1.2 * cos1(2 * u - 1.28);
    p.head.z = 24.5 + 0.8 * cos1(2 * u - 0.3);
    p.head.x = 1.0 * cos1(u - 0.62);
    p.head.pitch = 3 * DEG + 2.2 * DEG * cos1(2 * u - 0.2);
    p.head.roll = -2 * DEG * cos1(u - 0.6);
    p.earL.pitch = p.earR.pitch = 5 * DEG + 3 * DEG * cos1(2 * u - 0.45);
    Object.assign(p.tail, {
      lift: 48 * DEG + 4 * DEG * cos1(2 * u - 0.8),
      curlUp: 62 * DEG + 9 * DEG * cos1(2 * u - 1.05),
      side: 12 * DEG * cos1(u - 0.45),
      curlSide: 30 * DEG * cos1(u - 0.68),
    });
    return p;
  }

  // 3. Run (12 frames, 0.44s)
  const RUN_SPEC = { stride: 100, duty: 0.27 };
  const RUN_PHASE = { legBL: 0, legBR: 0.07, legFR: 0.43, legFL: 0.51 };

  function poseRun(u) {
    const p = makeStand();
    const ext = cos1(u - 0.36);
    const hop = 0.5 + 0.5 * cos1(2 * u - 0.74);
    for (const legName in RUN_PHASE) {
      const isFront = legName[3] === 'F';
      const side = legName[4] === 'L' ? 1 : -1;
      const cyc = evalFootCycle(u - RUN_PHASE[legName], RUN_SPEC.stride, RUN_SPEC.duty, isFront ? 13 : 12);
      const leg = p[legName];
      leg.z = (isFront ? 22 : -16) + cyc.z;
      leg.y = cyc.y;
      leg.curl = 0.9 * cyc.curl;
      leg.x = side * (isFront ? 7.5 : 9);
    }
    p.pelvis.y = 26 + 4 * hop + 4.5 * cos1(u - 0.86);
    p.chest.y = 27 + 4 * hop + 4 * cos1(u - 0.3);
    p.pelvis.z = -16 - 4.5 * ext;
    p.chest.z = 14 + 5 * ext;
    p.head.y = 47 + 4 * hop + 2.6 * cos1(u - 0.36);
    p.head.z = 27 + 5 * ext;
    p.head.pitch = 7 * DEG - 6 * DEG * cos1(u - 0.42);
    p.earL.pitch = p.earR.pitch = 18 * DEG + 7 * DEG * cos1(u - 0.62);
    p.earL.splay = p.earR.splay = 6 * DEG;
    Object.assign(p.tail, {
      lift: 20 * DEG + 13 * DEG * cos1(u - 0.16),
      curlUp: 12 * DEG + 28 * DEG * cos1(u - 0.42),
      side: 5 * DEG * sin1(u),
      curlSide: 10 * DEG * sin1(u - 0.15),
      wave: 0.1,
      phase: -TAU * u,
    });
    p.shadow.scale = 1 - 0.1 * hop;
    p.shadow.alpha = 1 - 0.15 * hop;
    return p;
  }

  // 4. Sit (32 frames, 4.0s) & 5. Loading (32 frames, 3.2s)
  const SIT_BASE = make({
    pelvis: { y: 14, z: -6 },
    chest: { y: 33, z: 3.5 },
    head: { y: 62.5, z: 12, yaw: 0.47, roll: 0.15, pitch: -0.04 },
    legFL: { x: 7.5, z: 18 },
    legFR: { x: -7.5, z: 18 },
    legBL: { x: 16, z: 8 },
    legBR: { x: -16, z: 8 },
    tail: { lift: 0, side: 2.35, curlUp: 0, curlSide: -2.1 },
  });

  function poseSit(u) {
    const p = clonePose(SIT_BASE);
    const breath = 0.5 - 0.5 * cos1(2 * u);
    p.chest.y += 0.9 * breath;
    p.head.y += 1.3 * (0.5 - 0.5 * cos1(2 * u - 0.08));
    p.head.x += 0.5 * sin1(u);
    p.head.roll += 3 * DEG * sin1(u);
    p.tail.curlSide += 16 * DEG * sin1(u - 0.1);
    p.tail.side += 4 * DEG * sin1(u);
    p.tail.curlUp += 14 * DEG * bump(u, 0.55, 0.13);
    p.eyes.open = 1 - bump(u, 0.4, 0.035);
    const twitch = bump(u, 0.7, 0.025);
    p.earR.splay += 22 * DEG * twitch;
    p.earR.pitch += 12 * DEG * twitch;
    return p;
  }

  function poseLoading(u) {
    const p = clonePose(SIT_BASE);
    const breath = 0.5 - 0.5 * cos1(2 * u);
    p.chest.y += 0.8 * breath;
    p.head.y += 1.3 * (0.5 - 0.5 * cos1(2 * u - 0.08));
    const tiltL = win(u, 0.12, 0.46, 0.09);
    const tiltR = win(u, 0.58, 0.92, 0.09);
    p.head.roll += 9 * DEG * tiltL - 8 * DEG * tiltR;
    p.head.x += 1.6 * tiltL - 1.4 * tiltR;
    p.earL.splay += 5 * DEG * tiltL;
    p.earR.splay += 5 * DEG * tiltR;
    p.eyes.lookX = 0;
    p.eyes.open = 1 - bump(u, 0.53, 0.03);
    p.tail.curlSide += 16 * DEG * sin1(u - 0.1);
    p.tail.side += 4 * DEG * sin1(u);
    p.spinner.alpha = 1;
    p.spinner.phase = frac(0.75 + 4 * u);
    return p;
  }

  // 6. Sleep (32 frames, 3.6s) & 7. LieDown (32 frames, 2.1s -> sleep)
  // Three alternating sleep poses: 0 = Curled ball, 1 = Cat Loaf («Буханка»), 2 = Sploot («Супермен»)
  const SLEEP_CURL = make({
    pelvis: { x: 6, y: 12, z: -15 },
    chest: { x: -2, y: 12, z: 5 },
    head: { x: 4, y: 14, z: 22, yaw: 52 * DEG, pitch: 10 * DEG, roll: 14 * DEG },
    earL: { pitch: 8 * DEG, splay: 6 * DEG },
    earR: { pitch: 8 * DEG, splay: 4 * DEG },
    legFL: { x: 13, z: 9, curl: 1 },
    legFR: { x: -4, z: 16, curl: 1 },
    legBL: { x: 17, z: 1, curl: 0.6 },
    legBR: { x: -9, z: -10, curl: 0.6 },
    tail: { lift: -10 * DEG, side: 84 * DEG, curlUp: 0, curlSide: 140 * DEG },
    eyes: { open: 0 },
    shadow: { scale: 1.05 },
  });

  const SLEEP_LOAF = make({
    pelvis: { x: 0, y: 15, z: -13 },
    chest: { x: 0, y: 16, z: 6 },
    head: { x: 0, y: 26, z: 22, yaw: 5 * DEG, pitch: 18 * DEG, roll: 3 * DEG },
    earL: { pitch: 10 * DEG, splay: 5 * DEG },
    earR: { pitch: 10 * DEG, splay: 5 * DEG },
    legFL: { x: 6, y: 0, z: 12, curl: 1 },
    legFR: { x: -6, y: 0, z: 12, curl: 1 },
    legBL: { x: 9, y: 0, z: -11, curl: 1 },
    legBR: { x: -9, y: 0, z: -11, curl: 1 },
    tail: { lift: -12 * DEG, side: 92 * DEG, curlUp: 0, curlSide: 132 * DEG },
    eyes: { open: 0 },
    shadow: { scale: 0.98 },
  });

  const SLEEP_SPLOOT = make({
    pelvis: { x: 0, y: 10, z: -19 },
    chest: { x: 0, y: 11, z: 7 },
    head: { x: 0, y: 13, z: 25, yaw: 7 * DEG, pitch: 14 * DEG, roll: 5 * DEG },
    earL: { pitch: 12 * DEG, splay: 10 * DEG },
    earR: { pitch: 12 * DEG, splay: 8 * DEG },
    legFL: { x: 7, y: 0, z: 34, curl: 0 },
    legFR: { x: -7, y: 0, z: 34, curl: 0 },
    legBL: { x: 7, y: 0, z: -36, curl: 0 },
    legBR: { x: -7, y: 0, z: -36, curl: 0 },
    tail: { lift: -14 * DEG, side: 14 * DEG, curlUp: 6 * DEG, curlSide: 18 * DEG },
    eyes: { open: 0 },
    shadow: { scale: 1.18 },
  });

  const SLEEP_BASE = SLEEP_CURL;
  let sleepVariant = 0;

  function getSleepBase() {
    return sleepVariant === 1 ? SLEEP_LOAF : sleepVariant === 2 ? SLEEP_SPLOOT : SLEEP_CURL;
  }

  function nextSleepVariant() {
    // Pick a different variant from the current one for natural variety
    sleepVariant = (sleepVariant + 1 + (Math.random() < 0.5 ? 0 : 1)) % 3;
    return sleepVariant;
  }

  function poseSleep(u) {
    const p = clonePose(getSleepBase());
    const breath = 0.5 - 0.5 * cos1(u);
    p.root.squash = 1 + 0.035 * breath;
    p.chest.y += 1.3 * breath;
    p.pelvis.y += 1.0 * breath;
    p.head.y += 0.7 * (0.5 - 0.5 * cos1(u - 0.08));
    if (sleepVariant === 1) {
      // Cat Loaf: gentle drowsy head nod in rhythm with breathing
      p.head.pitch += 4.5 * DEG * breath;
      p.head.roll += 2 * DEG * sin1(u);
      p.tail.curlSide += 4 * DEG * breath;
    } else if (sleepVariant === 2) {
      // Sploot: lazy slow tail tip sway
      p.tail.side += 6 * DEG * sin1(u);
      p.tail.curlSide += 8 * DEG * sin1(u - 0.15);
    } else {
      p.tail.curlSide += 5 * DEG * breath;
    }
    const twitch = bump(u, 0.72, 0.03) + 0.6 * bump(u, 0.79, 0.03);
    p.earL.splay += 14 * DEG * twitch;
    p.fx.zzz = 1;
    p.fx.phase = u;
    return p;
  }

  const SLEEP_BASES = [SLEEP_CURL, SLEEP_LOAF, SLEEP_SPLOOT];
  const SLEEP_ZEROS = SLEEP_BASES.map((base) => {
    const p = clonePose(base);
    p.fx.zzz = 1;
    p.fx.phase = 0;
    return p;
  });

  const lieDownSeqs = SLEEP_BASES.map((base, idx) => {
    const sleepZero = SLEEP_ZEROS[idx];
    const sitPose = overPose(SIT_BASE, { eyes: { open: 1 }, head: { pitch: 3 * DEG } });
    const crouchPose = overPose(SIT_BASE, {
      pelvis: { y: 11, z: -12 },
      chest: { y: 12, z: 6 },
      head: { y: 32, z: 16, pitch: 6 * DEG, yaw: 8 * DEG },
      legFL: { x: 8, z: 24 },
      legFR: { x: -8, z: 24 },
      legBL: { x: 13, z: -5 },
      legBR: { x: -12, z: -6 },
      tail: { side: 112 * DEG, curlSide: 0 },
      eyes: { open: 0.78 },
    });
    const transitionPose = idx === 1
      ? overPose(base, {
          pelvis: { y: 17 },
          chest: { y: 18 },
          head: { y: 30, pitch: 10 * DEG },
          legFL: { z: 17, curl: 0.7 },
          legFR: { z: 17, curl: 0.7 },
          tail: { curlSide: 96 * DEG },
          eyes: { open: 0.12 },
        })
      : idx === 2
        ? overPose(base, {
            pelvis: { y: 13, z: -16 },
            chest: { y: 14, z: 6 },
            head: { y: 20, pitch: 8 * DEG },
            legFL: { z: 28, curl: 0.15 },
            legFR: { z: 28, curl: 0.15 },
            legBL: { z: -26, curl: 0.15 },
            legBR: { z: -26, curl: 0.15 },
            eyes: { open: 0.12 },
          })
        : overPose(base, {
            pelvis: { y: 13 },
            head: { y: 22, x: 5, z: 21, yaw: 36 * DEG, roll: 5 * DEG, pitch: 2 * DEG },
            chest: { y: 13 },
            legFL: { z: 19, curl: 0.6 },
            legFR: { z: 19, curl: 0.6 },
            tail: { curlSide: 100 * DEG },
            eyes: { open: 0.08 },
          });
    const settlePose = overPose(sleepZero, {
      root: { squash: 0.95 },
      head: { y: base.head.y - 0.8 },
      fx: { zzz: 0 },
    });
    return buildSequence(
      [
        [0, IDLE_ZERO],
        [0.26, sitPose],
        [0.36, overPose(sitPose, { head: { y: 61 } })],
        [0.58, crouchPose],
        [0.78, transitionPose],
        [0.9, settlePose],
        [1, sleepZero],
      ],
      { tail: 0.05, earL: 0.03, earR: 0.03, head: 0.02 }
    );
  });

  function poseLieDown(u) {
    const p = lieDownSeqs[sleepVariant](u);
    p.eyes.open *= 1 - bump(u, 0.33, 0.045);
    p.legBL.y += 3.5 * bump(u, 0.12, 0.07);
    p.legBR.y += 3.5 * bump(u, 0.19, 0.07);
    p.legFL.y += 3 * bump(u, 0.43, 0.05);
    p.legFR.y += 3 * bump(u, 0.5, 0.05);
    p.fx.zzz = ss(0.92, 1, u);
    p.fx.phase = 0;
    return p;
  }

  // 8. Wake up (42 frames, 2.8s -> idle)
  function applyHeadShake(pose, u, u0, u1, cycles) {
    if (u <= u0 || u >= u1) return;
    const t = (u - u0) / (u1 - u0);
    const env = Math.pow(Math.sin(Math.PI * t), 1.2);
    const w1 = sin1(cycles * t);
    const w2 = sin1(cycles * t - 0.16);
    pose.head.roll += 15 * DEG * env * w1;
    pose.head.yaw += 13 * DEG * env * w1;
    pose.earL.splay += 20 * DEG * env * (0.6 - w2);
    pose.earR.splay += 20 * DEG * env * (0.6 + w2);
    pose.chest.roll += 4 * DEG * env * sin1(cycles * t - 0.1);
    pose.tail.curlSide -= 14 * DEG * env * sin1(cycles * t - 0.3);
    pose.eyes.open *= 1 - 0.95 * ss(0, 0.2, t) * (1 - ss(0.8, 1, t));
  }

  const wakeSeqs = SLEEP_BASES.map((base, idx) => {
    const sleepZero = SLEEP_ZEROS[idx];
    const liftHead = overPose(base, {
      head: {
        y: Math.max(base.head.y + 8, 24),
        x: idx === 0 ? 8 : 2,
        yaw: idx === 0 ? 26 * DEG : 6 * DEG,
        roll: 4 * DEG,
        pitch: 0,
      },
      eyes: { open: 0.55 },
      fx: { zzz: 0 },
    });
    const pushUp = overPose(IDLE_ZERO, {
      pelvis: { y: 21, z: -14 },
      chest: { y: 19, z: 7 },
      head: { y: 40, z: 18, pitch: 4 * DEG },
      legFL: { z: 20 },
      legFR: { z: 20 },
      tail: { lift: 30 * DEG, side: 20 * DEG, curlSide: 30 * DEG },
      eyes: { open: 0.6 },
    });
    const bigStretch = overPose(IDLE_ZERO, {
      pelvis: { y: 32, z: -18 },
      chest: { y: 13, z: 7 },
      head: { y: 27, z: 21, pitch: -8 * DEG },
      legFL: { x: 11, z: 38 },
      legFR: { x: -11, z: 38 },
      legBL: { x: 11, z: -18 },
      legBR: { x: -11, z: -18 },
      earL: { pitch: 13 * DEG, splay: 10 * DEG },
      earR: { pitch: 13 * DEG, splay: 10 * DEG },
      tail: { lift: 88 * DEG, curlUp: 55 * DEG },
      eyes: { open: 0 },
    });
    const peakStretch = overPose(bigStretch, {
      pelvis: { y: 33.5, z: -19 },
      chest: { y: 11.5 },
      head: { y: 25, pitch: -14 * DEG },
      legFL: { z: 40 },
      legFR: { z: 40 },
      tail: { lift: 96 * DEG, curlUp: 40 * DEG },
    });
    const standBack = overPose(IDLE_ZERO, {
      pelvis: { y: 27 },
      chest: { y: 31, z: 15 },
      head: { y: 55, z: 24, pitch: -3 * DEG },
      eyes: { open: 0.35 },
    });
    return buildSequence(
      [
        [0, sleepZero],
        [0.13, liftHead],
        [0.2, overPose(liftHead, { head: { y: liftHead.head.y + 0.6 } })],
        [0.34, pushUp],
        [0.46, bigStretch],
        [0.6, peakStretch],
        [0.74, standBack],
        [0.9, overPose(IDLE_ZERO, {})],
        [1, IDLE_ZERO],
      ],
      { tail: 0.035, earL: 0.025, earR: 0.025 }
    );
  });

  function poseWake(u) {
    const p = wakeSeqs[sleepVariant](u);
    p.fx.zzz = 1 - ss(0, 0.09, u);
    p.fx.phase = 0;
    p.legFL.y += 4 * bump(u, 0.27, 0.05) + 3 * bump(u, 0.4, 0.05) + 5 * bump(u, 0.66, 0.05);
    p.legFR.y += 4 * bump(u, 0.31, 0.05) + 3 * bump(u, 0.43, 0.05) + 5 * bump(u, 0.7, 0.05);
    const shiver = win(u, 0.44, 0.62, 0.05) * Math.sin(u * 230);
    p.tail.curlSide += 8 * DEG * shiver;
    applyHeadShake(p, u, 0.76, 0.93, 3.5);
    p.eyes.open *= 1 - bump(u, 0.17, 0.03);
    return p;
  }

  // 9. Left paw, 10. Right paw, 11. Both paws
  const HIT_TIME = 0.4;
  const PAW_REACH = { x: 5, z: 40 };
  const DEFAULT_YAW = -45 * DEG;

  function mirrorPose(p) {
    const out = clonePose(p);
    for (const prefix of ['ear', 'leg']) {
      for (const k in p) {
        if (k.startsWith(prefix) && k.endsWith('L')) {
          const rk = k.slice(0, -1) + 'R';
          out[k] = Object.assign({}, p[rk]);
          out[rk] = Object.assign({}, p[k]);
        }
      }
    }
    for (const g in out) {
      for (const prop of ['x', 'yaw', 'roll', 'side', 'curlSide', 'lookX']) {
        if (prop in out[g]) out[g][prop] = -out[g][prop] || 0;
      }
    }
    const tmp = out.fx.impactL;
    out.fx.impactL = out.fx.impactR;
    out.fx.impactR = tmp;
    return out;
  }

  function buildSinglePawSeq(base, wideAngle) {
    const windup = wideAngle
      ? overPose(base, {
          root: { yaw: 24 * DEG },
          pelvis: { x: 0, y: 21, z: -13 },
          chest: { x: -4, y: 36, z: 7, roll: 10 * DEG },
          head: { x: -9, y: 57, z: 14, yaw: 2 * DEG, pitch: 2 * DEG, roll: -16 * DEG },
          legFL: { x: 38, y: 55, z: 10, curl: 0.1 },
        })
      : overPose(base, {
          root: { yaw: 0 },
          pelvis: { x: 0, y: 21, z: -15 },
          chest: { x: -4, y: 36, z: 2, roll: 10 * DEG },
          head: { x: -9, y: 57, z: 6, yaw: 4 * DEG, pitch: 2 * DEG, roll: -14 * DEG },
          legFL: { x: 27, y: 47, z: 26, curl: 0.15 },
        });
    CatPose.merge(windup, {
      legFR: { z: 16 },
      earL: { pitch: 10 * DEG },
      earR: { pitch: 10 * DEG },
      tail: { side: -10 * DEG, curlSide: -24 * DEG },
    });

    const strike = overPose(base, {
      pelvis: { x: 0, y: 26.5, z: -12 },
      chest: { x: 2, y: 20.5, z: 18, roll: 7 * DEG },
      head: { x: 0, y: 39, z: 25, yaw: 6 * DEG, pitch: 14 * DEG, roll: 5 * DEG },
      legFL: { x: PAW_REACH.x, y: 0, z: PAW_REACH.z, curl: 0 },
      legFR: { z: 16 },
      earL: { pitch: 24 * DEG, splay: 6 * DEG },
      earR: { pitch: 24 * DEG, splay: 6 * DEG },
      tail: { lift: 60 * DEG, side: 4 * DEG, curlSide: 4 * DEG },
    });

    const hold = overPose(strike, {
      chest: { y: 19.8 },
      head: { y: 38 },
      legFL: { z: PAW_REACH.z + 0.6 },
    });

    const recover = overPose(base, {
      chest: { y: 28, z: 14.5 },
      head: { y: 50, z: 23.5, pitch: 4 * DEG },
      legFL: { x: 9, y: 7, z: 25, curl: 0.5 },
    });

    return buildSequence(
      [
        [0, base],
        [0.24, windup],
        [HIT_TIME, strike, 'hit'],
        [0.55, hold],
        [0.76, recover],
        [1, base],
      ],
      { tail: 0.07, earL: 0.03, earR: 0.03 }
    );
  }

  const makeDirectionalPaw = (base) => {
    const wide = buildSinglePawSeq(base, true);
    const narrow = buildSinglePawSeq(base, false);
    return (u, blend) => CatPose.lerp(narrow(u), wide(u), blend);
  };

  const evalLeftPawBlend = makeDirectionalPaw(IDLE_ZERO);
  const evalRightPawBlend = makeDirectionalPaw(mirrorPose(IDLE_ZERO));

  function evalSinglePaw(u, blend, sign) {
    const p = (sign > 0 ? evalLeftPawBlend : evalRightPawBlend)(u, blend);
    const cy = Math.cos(p.root.yaw), sy = Math.sin(p.root.yaw);
    for (const k of ['legFR', 'legBL', 'legBR']) {
      const leg = p[k];
      const lx = leg.x, lz = leg.z;
      leg.x = lx * cy - lz * sy;
      leg.z = lz * cy + lx * sy;
    }
    p.fx.impactL = u < HIT_TIME ? 0 : Math.pow(clamp(1 - (u - HIT_TIME) / 0.36), 1.4);
    if (u >= HIT_TIME) p.fx.phase = u < 1 ? clamp((u - HIT_TIME) / 0.36) : 0;
    return sign > 0 ? p : mirrorPose(p);
  }

  const pawAngleBlend = (yaw, sign) => Math.max(ss(-0.6, 0.6, -sign * Math.sin(yaw)), ss(-0.1, 0.6, -Math.cos(yaw)));
  const posePawLeft = (u, yaw = DEFAULT_YAW) => evalSinglePaw(u, pawAngleBlend(yaw, 1), 1);
  const posePawRight = (u, yaw = DEFAULT_YAW) => evalSinglePaw(u, pawAngleBlend(yaw, -1), -1);

  const evalBothPawsSeq = (() => {
    const sym = (bodyPatch, frontLeg) =>
      overPose(
        IDLE_ZERO,
        Object.assign(bodyPatch, {
          legFL: frontLeg,
          legFR: Object.assign({}, frontLeg, { x: -frontLeg.x }),
        })
      );
    const crouch = sym(
      {
        pelvis: { y: 22, z: -15 },
        chest: { y: 25, z: 9 },
        head: { x: 0, y: 46, z: 19, pitch: 6 * DEG },
        earL: { pitch: 8 * DEG },
        earR: { pitch: 8 * DEG },
      },
      { x: 11, y: 4, z: 19, curl: 0.5 }
    );
    const rearUp = sym(
      {
        pelvis: { x: 0, y: 21, z: -13 },
        chest: { x: 0, y: 43, z: 0 },
        head: { x: 0, y: 65, z: 6, yaw: 0, pitch: -4 * DEG, roll: 0 },
        earL: { pitch: 10 * DEG, splay: 8 * DEG },
        earR: { pitch: 10 * DEG, splay: 8 * DEG },
        tail: { lift: 25 * DEG, curlUp: 50 * DEG, side: 0, curlSide: 0 },
        eyes: { open: 1.12 },
      },
      { x: 39, y: 58, z: 9, curl: 0.1 }
    );
    const slam = sym(
      {
        pelvis: { x: 0, y: 28, z: -11 },
        chest: { x: 0, y: 19.5, z: 18 },
        head: { x: 0, y: 37, z: 26, yaw: 0, pitch: 16 * DEG, roll: 0 },
        earL: { pitch: 28 * DEG, splay: 10 * DEG },
        earR: { pitch: 28 * DEG, splay: 10 * DEG },
        tail: { lift: 72 * DEG, side: 0, curlSide: 0 },
      },
      { x: 7.5, y: 0, z: PAW_REACH.z, curl: 0 }
    );
    const hold = overPose(slam, { chest: { y: 18.6 }, head: { y: 35.5 } });
    const recover = sym(
      {
        chest: { y: 28, z: 14.5 },
        head: { x: 0, y: 50, z: 23.5, pitch: 4 * DEG },
      },
      { x: 9.5, y: 6, z: 25, curl: 0.5 }
    );
    return buildSequence(
      [
        [0, IDLE_ZERO],
        [0.07, crouch],
        [0.27, rearUp],
        [HIT_TIME, slam, 'hit'],
        [0.56, hold],
        [0.78, recover],
        [1, IDLE_ZERO],
      ],
      { tail: 0.07, earL: 0.03, earR: 0.03 }
    );
  })();

  function posePawBoth(u, yaw = DEFAULT_YAW) {
    const p = evalBothPawsSeq(u);
    const twist = -38 * DEG * Math.sin(yaw) * ss(0.04, 0.24, u) * (1 - ss(0.28, HIT_TIME, u));
    p.root.yaw += twist;
    for (const k of ['legBL', 'legBR']) {
      const leg = p[k];
      const lx = leg.x, lz = leg.z;
      leg.x = lx * Math.cos(twist) - lz * Math.sin(twist);
      leg.z = lz * Math.cos(twist) + lx * Math.sin(twist);
    }
    p.fx.impactL = p.fx.impactR = u < HIT_TIME ? 0 : Math.pow(clamp(1 - (u - HIT_TIME) / 0.36), 1.4);
    if (u >= HIT_TIME) p.fx.phase = u < 1 ? clamp((u - HIT_TIME) / 0.36) : 0;
    return p;
  }

  // Turn-stepping helper for Purr360 & SpinFall
  function applyTurnSteps(pose, yawTurn, stepArc, duty, liftH, weight, phases) {
    for (const legName in phases) {
      const ph = frac(yawTurn / stepArc - phases[legName]);
      const leg = pose[legName];
      let ang, lift = 0, curl = 0;
      if (ph < duty) {
        ang = stepArc * (duty / 2 - ph);
      } else {
        const s = (ph - duty) / (1 - duty);
        ang = stepArc * duty * (ss(0, 1, s) - 0.5);
        lift = Math.sin(Math.PI * s);
        curl = lift * lift;
      }
      ang *= weight;
      const lx = leg.x, lz = leg.z;
      leg.x = lx * Math.cos(ang) + lz * Math.sin(ang);
      leg.z = lz * Math.cos(ang) - lx * Math.sin(ang);
      leg.y += liftH * weight * lift;
      leg.curl = Math.max(leg.curl, 0.9 * weight * curl);
    }
  }

  const TURN_FEET = { legFL: 0, legBR: 0.04, legFR: 0.5, legBL: 0.54 };

  // 13. Purr and turn (40 frames, 2.6s -> idle)
  const evalPurrSeq = (() => {
    const dip = overPose(IDLE_ZERO, {
      chest: { y: 27 },
      head: { y: 49, pitch: 6 * DEG },
      pelvis: { y: 26 },
      tail: { lift: 60 * DEG },
    });
    const proud = overPose(IDLE_ZERO, {
      chest: { y: 32, z: 14 },
      pelvis: { y: 29.5 },
      head: { y: 57, z: 22, pitch: -7 * DEG },
      tail: { lift: 90 * DEG, curlUp: 6 * DEG },
    });
    return buildSequence(
      [
        [0, IDLE_ZERO],
        [0.07, dip],
        [0.17, proud],
        [0.84, proud],
        [0.93, overPose(IDLE_ZERO, { chest: { y: 28.5 }, head: { y: 51 } })],
        [1, IDLE_ZERO],
      ],
      { tail: 0.03, earL: 0.02, earR: 0.02 }
    );
  })();

  function posePurr360(u) {
    const p = evalPurrSeq(u);
    const env = win(u, 0.07, 0.95, 0.1);
    const s = clamp((u - 0.09) / 0.8);
    const easeK = 0.16;
    const turnAngle =
      (TAU * (s < easeK ? (s * s) / (2 * easeK) : s > 1 - easeK ? 1 - easeK - ((1 - s) * (1 - s)) / (2 * easeK) : s - easeK / 2)) /
      (1 - easeK);
    p.root.yaw = u >= 0.89 ? TAU : turnAngle;
    const steps = 6;
    const cyc = (p.root.yaw / TAU) * steps;
    applyTurnSteps(p, p.root.yaw, TAU / steps, 0.56, 12, win(u, 0.08, 0.92, 0.07), TURN_FEET);
    const bob = 0.5 - 0.5 * cos1(2 * cyc - 0.05);
    p.chest.y += 1.9 * env * bob;
    p.pelvis.y += 1.6 * env * (0.5 - 0.5 * cos1(2 * cyc - 0.12));
    p.head.y += 2.0 * env * (0.5 - 0.5 * cos1(2 * cyc - 0.16));
    p.head.roll += 7 * DEG * env * sin1(cyc - 0.1);
    p.head.yaw += 14 * DEG * env;
    p.chest.roll += 4 * DEG * env * sin1(cyc);
    p.pelvis.roll -= 4 * DEG * env * sin1(cyc);
    p.tail.wave += 0.1 * env;
    p.tail.phase = -TAU * 9 * u;
    p.tail.curlSide += 9 * DEG * env * Math.sin(TAU * 17 * u) - 10 * DEG * env * win(u, 0.1, 0.9, 0.15);
    p.eyes.happy = ss(0.09, 0.14, u) * (1 - ss(0.9, 0.95, u));
    p.fx.purr = env;
    p.fx.hearts = win(u, 0.16, 0.97, 0.1);
    p.fx.phase = u < 1 ? frac(u * 2) : 0;
    return p;
  }

  // 12. Spin and fall (48 frames, 3.6s -> idle)
  const SPIN_CFG = { a: 0.05, b: 0.4, turns: 3 };
  const evalSpinCurve = (() => {
    const rate = (x) => Math.min(1, x / 0.14) * Math.pow(1 - x, 0.75);
    const table = [0];
    for (let i = 0; i < 200; i++) table.push(table[i] + rate((i + 0.5) / 200));
    return (u) => {
      const idxF = clamp((u - SPIN_CFG.a) / (SPIN_CFG.b - SPIN_CFG.a)) * 200;
      const idx = Math.min(199, Math.floor(idxF));
      return (SPIN_CFG.turns * TAU * mix(table[idx], table[idx + 1], idxF - idx)) / table[200];
    };
  })();

  const evalSpinFallSeq = (() => {
    const wideStance = {
      legFL: { x: 14, z: 19 },
      legFR: { x: -14, z: 19 },
      legBL: { x: 14, z: -19 },
      legBR: { x: -14, z: -19 },
    };
    const brace = overPose(IDLE_ZERO, {
      root: { yaw: -26 * DEG },
      chest: { y: 22 },
      pelvis: { y: 21 },
      head: { y: 42, yaw: -14 * DEG },
      tail: { side: 20 * DEG, curlSide: 40 * DEG },
      earL: { pitch: 8 * DEG },
      earR: { pitch: 8 * DEG },
    });
    const spinPose = overPose(overPose(IDLE_ZERO, wideStance), {
      chest: { y: 26 },
      pelvis: { y: 24 },
      head: { y: 48, pitch: -2 * DEG },
      earL: { pitch: 8 * DEG, splay: 14 * DEG },
      earR: { pitch: 8 * DEG, splay: 14 * DEG },
      tail: { lift: 30 * DEG, curlUp: 10 * DEG, side: -25 * DEG, curlSide: -95 * DEG },
      eyes: { dizzy: 0.7 },
    });
    const wobbleL = overPose(overPose(IDLE_ZERO, wideStance), {
      root: { roll: -10 * DEG },
      chest: { x: 6, y: 24 },
      pelvis: { x: 3, y: 22 },
      head: { x: 12, y: 44, roll: -18 * DEG, pitch: 4 * DEG },
      tail: { lift: 45 * DEG, side: 25 * DEG, curlSide: 60 * DEG },
      eyes: { dizzy: 1 },
      legFR: { y: 9, x: -14, z: 21, curl: 0.3 },
      legBR: { y: 4 },
    });
    const wobbleR = overPose(overPose(IDLE_ZERO, wideStance), {
      root: { roll: 13 * DEG, yaw: -10 * DEG },
      chest: { x: -6, y: 25 },
      pelvis: { x: -4, y: 22 },
      head: { x: -14, y: 45, roll: 20 * DEG, pitch: -6 * DEG },
      tail: { lift: 60 * DEG, side: -20 * DEG, curlSide: -50 * DEG },
      eyes: { dizzy: 1 },
      legFL: { y: 17, x: 18, z: 22, curl: 0.2 },
      legBL: { y: 9, x: 17 },
    });
    const topple = overPose(IDLE_ZERO, {
      root: { roll: 90 * DEG, yaw: -30 * DEG, x: 24, z: 6, y: 7 },
      chest: { y: 25, z: 11 },
      pelvis: { y: 25 },
      head: { x: -2, y: 38, z: 27, yaw: 8 * DEG, pitch: 40 * DEG },
      legFL: { x: 12, y: -6, z: 18 },
      legFR: { x: -6, y: -8, z: 23 },
      legBL: { x: 12, y: -6, z: -18 },
      legBR: { x: -6, y: -8, z: -23 },
      tail: { lift: 25 * DEG, side: -10 * DEG, curlUp: 25 * DEG, curlSide: 0 },
      eyes: { dizzy: 1 },
    });
    const sprawled = overPose(topple, {
      root: { roll: 150 * DEG, yaw: -35 * DEG, x: 12, z: 9, y: 9 },
      head: { y: 34, yaw: -25 * DEG, pitch: 62 * DEG },
      legFL: { x: 24, y: -13, z: 13 },
      legFR: { x: -24, y: -9, z: 12 },
      legBL: { x: 26, y: -8, z: -22 },
      legBR: { x: -18, y: -13, z: -22 },
      tail: { side: 0, curlUp: -20 * DEG, curlSide: -55 * DEG },
    });
    const impactBounce = overPose(sprawled, {
      root: { roll: 162 * DEG, y: 13 },
      head: { pitch: 50 * DEG },
      legFL: { x: 28, y: -14, z: 18 },
      legBL: { x: 30, y: -8, z: -28 },
      legFR: { x: -23, y: -10 },
      legBR: { x: -21, y: -14 },
      tail: { curlUp: 20 * DEG },
    });
    const pushBackUp = overPose(IDLE_ZERO, {
      root: { roll: 34 * DEG, yaw: -14 * DEG, x: 8, y: 3 },
      chest: { y: 18 },
      pelvis: { y: 17 },
      head: { x: 5, y: 37, z: 21, pitch: 14 * DEG, roll: -16 * DEG },
      eyes: { dizzy: 0.5 },
      legFL: { x: 15, z: 20 },
      legFR: { x: -6, z: 17 },
      legBL: { x: 14 },
      legBR: { x: -7 },
    });
    const recover = overPose(overPose(IDLE_ZERO, wideStance), {
      chest: { y: 25 },
      pelvis: { y: 23.5 },
      head: { y: 46, pitch: 5 * DEG },
    });

    return buildSequence(
      [
        [0, IDLE_ZERO],
        [0.05, brace],
        [0.13, spinPose],
        [0.34, spinPose],
        [0.43, wobbleL],
        [0.51, wobbleR],
        [0.57, topple, 'hit'],
        [0.61, impactBounce],
        [0.65, sprawled],
        [0.82, sprawled],
        [0.885, pushBackUp],
        [0.925, recover],
        [1, IDLE_ZERO],
      ],
      { tail: 0.02, earL: 0.012, earR: 0.012 }
    );
  })();

  function bakeRootOffsetIntoBody(p) {
    const rx = p.root.x, rz = p.root.z;
    const cr = Math.cos(p.root.roll), sr = Math.sin(p.root.roll);
    p.root.x = p.root.z = 0;
    for (const part of ['pelvis', 'chest', 'head', 'legFL', 'legFR', 'legBL', 'legBR']) {
      p[part].x += rx * cr;
      p[part].y -= rx * sr;
      p[part].z += rz;
    }
    return p;
  }

  function poseSpinFall(u) {
    const p = bakeRootOffsetIntoBody(evalSpinFallSeq(u));
    const spinProg = clamp((u - SPIN_CFG.a) / (SPIN_CFG.b - SPIN_CFG.a));
    const yawSpin = evalSpinCurve(u);
    const spinEnv = win(u, 0.07, 0.43, 0.05);
    p.root.yaw += yawSpin;
    applyTurnSteps(p, yawSpin, TAU * 0.42, 0.5, 12, spinEnv, TURN_FEET);
    p.root.x += 3.5 * spinEnv * sin1(yawSpin / TAU);
    p.root.z += 3.5 * spinEnv * cos1(yawSpin / TAU);
    p.root.roll += 6 * DEG * spinEnv * sin1(spinProg * 3);
    p.head.roll += 9 * DEG * spinEnv * sin1(spinProg * 3 - 0.12);

    const dazeEnv = win(u, 0.64, 0.85, 0.05);
    const dazePh = (u - 0.64) / 0.115;
    p.legFL.z += 3.5 * dazeEnv * sin1(dazePh);
    p.legBL.z += 3.0 * dazeEnv * sin1(dazePh - 0.3);
    p.legFR.z += 2.0 * dazeEnv * sin1(dazePh - 0.5);
    p.legBR.y += 2.0 * dazeEnv * sin1(dazePh - 0.2);
    p.head.roll += 7 * DEG * dazeEnv * sin1(dazePh * 0.5);
    p.tail.curlUp += 40 * DEG * bump(u, 0.745, 0.05);
    p.eyes.dizzy = ss(0.12, 0.2, u) * (1 - ss(0.885, 0.9, u));
    applyHeadShake(p, u, 0.885, 0.985, 3);
    p.eyes.phase = u < 0.92 ? 3 * u * TAU : 0;
    p.fx.stars = ss(0.52, 0.6, u) * (1 - ss(0.85, 0.9, u));
    p.fx.phase = u < 0.95 ? frac(u * 3) : 0;
    return p;
  }

  // 14. Stretch / Yarn Grab (24 frames, 2.8s, loop)
  function stretchAt(u, grabHeight) {
    const hNorm = clamp(grabHeight / 34);
    const b2 = 0.5 - 0.5 * cos1(2 * u);
    const b1 = 0.5 - 0.5 * cos1(u);
    const p = overPose(IDLE_ZERO, {
      pelvis: { x: 0, y: 32 - 2 * hNorm, z: -20 - 1.5 * b1 },
      chest: { x: 0, y: 15.5 + 8 * hNorm + 0.6 * b2, z: 11 - b1 },
      head: { x: 0, y: 32 + 27 * hNorm + 0.8 * b2, z: 21 - 9 * hNorm - b1, yaw: 0, roll: 3 * DEG * sin1(u), pitch: (4 - 2 * hNorm) * DEG },
      earL: { pitch: 14 * DEG, splay: 8 * DEG },
      earR: { pitch: 14 * DEG, splay: 8 * DEG },
      tail: { lift: 74 * DEG, curlUp: 34 * DEG, side: 12 * DEG * sin1(u), curlSide: 34 * DEG * sin1(u - 0.14) },
    });
    for (const side of [1, -1]) {
      const fLeg = p[side > 0 ? 'legFL' : 'legFR'];
      const bLeg = p[side > 0 ? 'legBL' : 'legBR'];
      fLeg.x = side * (6.5 - hNorm);
      fLeg.y = grabHeight;
      fLeg.z = PAW_REACH.z;
      fLeg.curl = 0;
      bLeg.z = -22;
    }
    p.eyes.open = 1 - bump(u, 0.5, 0.05);
    return p;
  }

  const poseStretch = (u) => stretchAt(u, 0);

  // 15. Meow (28 frames, 1.1s -> idle)
  const MEOW_ADD = {
    pelvis: { y: -1.5 },
    chest: { y: 3, z: 1.5 },
    head: { y: 6, z: 3, pitch: -19 * DEG },
    earL: { pitch: 20 * DEG, splay: 16 * DEG },
    earR: { pitch: 20 * DEG, splay: 16 * DEG },
    tail: { lift: 16 * DEG, curlUp: -22 * DEG },
  };
  const MEOW_TIMING = { up: 0.17, down: 0.72, end: 0.95 };
  const meowAt = (u) => ss(0.03, MEOW_TIMING.up, u) * (1 - ss(MEOW_TIMING.down, MEOW_TIMING.end, u)) - 0.16 * bump(u, 0.03, 0.05);

  function screamOverlay(pose, env, loud, clockSec) {
    const bodyAmp = env * (0.6 + 0.4 * loud);
    const posEnv = clamp(env);
    const vib = Math.max(0, env) * loud;
    for (const g in MEOW_ADD) {
      for (const prop in MEOW_ADD[g]) {
        pose[g][prop] += MEOW_ADD[g][prop] * bodyAmp;
      }
    }
    pose.mouth.open = Math.max(pose.mouth.open, posEnv * (0.62 + 0.38 * loud) * (1 + 0.07 * Math.sin(clockSec * 41)));
    pose.head.x += 0.5 * vib * Math.sin(clockSec * 67);
    pose.head.roll += 1.6 * DEG * vib * Math.sin(clockSec * 53);
    pose.eyes.happy = Math.max(pose.eyes.happy, ss(0.3, 0.7, env));
    pose.fx.meow = Math.max(pose.fx.meow, posEnv);
    pose.fx.loud = loud;
    pose.fx.boil = Math.floor(clockSec * 7) % 3;
    return pose;
  }

  function poseMeow(u) {
    return screamOverlay(clonePose(IDLE_ZERO), meowAt(u), 1, u * 1.1);
  }

  // 16. Roll (24 frames, 0.64s, loop)
  const ROLL_BASE = make({
    root: { pivotY: 22 },
    pelvis: { y: 18, z: -10 },
    chest: { y: 26, z: 0 },
    head: { y: 21, z: 14, pitch: 32 * DEG },
    legFL: { x: 7, y: 3, z: 6, curl: 1 },
    legFR: { x: -7, y: 3, z: 6, curl: 1 },
    legBL: { x: 9, y: 2, z: -2, curl: 1 },
    legBR: { x: -9, y: 2, z: -2, curl: 1 },
    tail: { lift: -115 * DEG, curlUp: -120 * DEG, ground: 0 },
  });

  function poseRoll(u) {
    const p = clonePose(ROLL_BASE);
    const pitch = TAU * u;
    p.root.pitch = pitch;
    const tuck = Math.pow(0.5 + 0.5 * Math.cos(pitch - 130 * DEG), 1.5);
    p.earL.pitch = p.earR.pitch = (10 + 85 * tuck) * DEG;
    p.root.y = 2 * tuck;
    p.shadow.scale = 1 - 0.06 * tuck;
    return p;
  }

  // --- Registry of all 16 clips ---
  const clips = {
    idle: { label: 'Idle', duration: 4.0, loop: true, frames: 32, pose: poseIdle },
    walk: { label: 'Walk', duration: 0.72, loop: true, frames: 16, pose: poseWalk, strideLength: WALK_SPEC.stride },
    run: { label: 'Run', duration: 0.44, loop: true, frames: 12, pose: poseRun, strideLength: RUN_SPEC.stride },
    sit: { label: 'Sit', duration: 4.0, loop: true, frames: 32, pose: poseSit },
    loading: { label: 'Loading', duration: 3.2, loop: true, frames: 32, pose: poseLoading },
    lieDown: { label: 'Lie down', duration: 2.1, loop: false, frames: 32, pose: poseLieDown, next: 'sleep' },
    sleep: { label: 'Sleep', duration: 3.6, loop: true, frames: 32, pose: poseSleep },
    wake: { label: 'Wake up', duration: 2.8, loop: false, frames: 42, pose: poseWake, next: 'idle' },
    pawLeft: { label: 'Left paw', duration: 0.42, loop: false, frames: 16, pose: posePawLeft, next: 'idle', hit: HIT_TIME, reach: { x: PAW_REACH.x, z: PAW_REACH.z } },
    pawRight: { label: 'Right paw', duration: 0.42, loop: false, frames: 16, pose: posePawRight, next: 'idle', hit: HIT_TIME, reach: { x: -PAW_REACH.x, z: PAW_REACH.z } },
    pawBoth: { label: 'Both paws', duration: 0.52, loop: false, frames: 20, pose: posePawBoth, next: 'idle', hit: HIT_TIME, reach: { x: 0, z: PAW_REACH.z } },
    spinFall: { label: 'Spin and fall', duration: 3.6, loop: false, frames: 48, pose: poseSpinFall, next: 'idle' },
    purr360: { label: 'Purr and turn', duration: 2.6, loop: false, frames: 40, pose: posePurr360, next: 'idle' },
    stretch: { label: 'Stretch', duration: 2.8, loop: true, frames: 24, pose: poseStretch },
    meow: { label: 'Meow', duration: 1.1, loop: false, frames: 28, pose: poseMeow, next: 'idle' },
    roll: { label: 'Roll', duration: 0.64, loop: true, frames: 24, pose: poseRoll },
  };

  global.CatClips = {
    clips,
    names: Object.keys(clips),
    scream: screamOverlay,
    meowAt,
    MEOW: MEOW_TIMING,
    stretchAt,
    strideLength: { walk: WALK_SPEC.stride, run: RUN_SPEC.stride },
    nextSleepVariant,
    getSleepVariant: () => sleepVariant,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
