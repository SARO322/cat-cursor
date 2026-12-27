/**
 * CatCursor 16 Procedural Skeletal Animation Clips — Hyacinth Macaw Edition
 *
 * Exposes `window.MacawClips` with the exact same 16 clip keys as `window.CatClips`:
 * idle, walk, run (flight!), sit, loading, lieDown, sleep (beak tucked under wing),
 * wake, pawLeft (peck L), pawRight (peck R), pawBoth (double-wing flap),
 * spinFall (dizzy faint), purr360 (petting), stretch, meow (chirp/squawk), roll (barrel roll).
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

  // Stately, upright perched macaw base posture (sleeker torso, sturdy legs)
  const PERCH_BASE = make({
    pelvis: { x: 0, y: 15.0, z: -5.5, roll: 0 },
    chest: { x: 0, y: 33.5, z: 4.5, roll: 0 },
    head: { x: 0, y: 52.0, z: 9.5, yaw: 0, pitch: 0, roll: 0 },
    legFL: { x: 7.4, y: 0, z: 2.5, curl: 0 },
    legFR: { x: -7.4, y: 0, z: 2.5, curl: 0 },
    legBL: { x: 7.4, y: 0, z: -5.5, curl: 0 },
    legBR: { x: -7.4, y: 0, z: -5.5, curl: 0 },
    tail: { lift: -10 * DEG, side: 0, curlUp: -3 * DEG, curlSide: 0, wave: 0, phase: 0, ground: 1 },
    wingL: { flap: 0, spread: 0, fold: 1, sweep: 0 },
    wingR: { flap: 0, spread: 0, fold: 1, sweep: 0 },
    fluff: { amount: 0 },
  });

  // 1. Idle (32 frames, 4.0s) — perched, breathing, curious head tilt, occasional wing shuffle
  function poseIdle(u) {
    const p = clonePose(PERCH_BASE);
    const breath = 0.5 - 0.5 * cos1(2 * u);
    p.chest.y += 1.0 * breath;
    p.head.y += 1.3 * (0.5 - 0.5 * cos1(2 * u - 0.08));
    p.head.yaw += 14 * DEG * bump(u, 0.58, 0.22) - 8 * DEG * bump(u, 0.22, 0.16);
    p.head.roll += 9 * DEG * bump(u, 0.58, 0.22);
    p.head.pitch += 4 * DEG * sin1(u);
    p.tail.lift += 5 * DEG * sin1(2 * u - 0.15);
    p.tail.side += 6 * DEG * sin1(u);
    p.eyes.open = 1 - bump(u, 0.32, 0.035) - bump(u, 0.82, 0.03);
    // Quick cozy wing shuffle
    const shuf = bump(u, 0.72, 0.07);
    p.wingL.fold = 1 - 0.14 * shuf;
    p.wingR.fold = 1 - 0.14 * shuf;
    p.wingL.flap = 0.12 * shuf;
    p.wingR.flap = 0.12 * shuf;
    return p;
  }

  // 2. Walk (16 frames, 0.58s) — cute waddling/hopping parrot gait on ground
  function evalFootStep(phase, stride) {
    const ph = frac(phase);
    const duty = 0.55;
    if (ph < duty) {
      const s = ph / duty;
      return { z: mix(stride * 0.5, -stride * 0.5, s), y: 0, curl: 0 };
    }
    const s = (ph - duty) / (1 - duty);
    return {
      z: mix(-stride * 0.5, stride * 0.5, s),
      y: 7.5 * Math.sin(Math.PI * s),
      curl: 0.65 * Math.sin(Math.PI * s),
    };
  }

  function poseWalk(u) {
    const p = clonePose(PERCH_BASE);
    const stride = 19;
    const fL = evalFootStep(u, stride);
    const fR = evalFootStep(u + 0.5, stride);

    p.legFL.z = 2.0 + fL.z;
    p.legFL.y = fL.y * 0.85;
    p.legFL.curl = fL.curl;
    p.legFR.z = 2.0 + fR.z;
    p.legFR.y = fR.y * 0.85;
    p.legFR.curl = fR.curl;

    // Characteristic parrot side-to-side waddle
    const waddle = sin1(u);
    const bob = 0.5 + 0.5 * cos1(2 * u);
    p.root.roll = 9 * DEG * waddle;
    p.pelvis.y = 14.5 + 1.8 * bob;
    p.chest.y = 32.0 + 2.0 * bob;
    p.chest.z = 6.0;
    p.head.y = 49.5 + 1.6 * bob;
    p.head.z = 12.8 + 1.4 * cos1(2 * u - 0.25);
    p.head.pitch = 8 * DEG;
    p.head.roll = -5 * DEG * waddle;
    p.tail.lift = -10 * DEG + 4 * DEG * bob;
    p.tail.side = -14 * DEG * waddle;
    // Slight wing balance
    p.wingL.fold = 0.88;
    p.wingR.fold = 0.88;
    p.wingL.flap = 0.08 * waddle;
    p.wingR.flap = -0.08 * waddle;
    return p;
  }

  // 3. Run (12 frames, 0.36s) — FLIGHT! Lifts off ground with wide 3D wingbeats
  function poseRun(u) {
    const p = clonePose(PERCH_BASE);
    // Asymmetric downstroke (faster, powerful) & upstroke (smooth recovery)
    const flapPhase = sin1(u) + 0.18 * sin1(2 * u);
    const liftBob = -cos1(u - 0.12);

    // Airborne altitude + horizontal streamlined flight body
    p.root.y = 26 + 5.0 * liftBob;
    p.root.pitch = 6 * DEG - 4 * DEG * flapPhase;

    p.pelvis.y = 22;
    p.pelvis.z = -12;
    p.chest.y = 26 + 1.5 * liftBob;
    p.chest.z = 8;
    p.head.y = 33 + 1.2 * liftBob;
    p.head.z = 26;
    p.head.pitch = -6 * DEG;

    // Tucked feet under belly
    p.legFL = { x: 5.5, y: 12, z: -8, curl: 0.95 };
    p.legFR = { x: -5.5, y: 12, z: -8, curl: 0.95 };

    // Wide powerful 3D wingbeats
    const flapAng = 0.88 * flapPhase + 0.12;
    const spread = 0.72 + 0.28 * clamp(-flapPhase, 0, 1);
    const sweep = -0.25 * cos1(u);
    p.wingL = { flap: flapAng, spread, fold: 0, sweep };
    p.wingR = { flap: flapAng, spread, fold: 0, sweep };

    // Streamlined horizontal tail
    p.tail.lift = -4 * DEG + 5 * DEG * liftBob;
    p.tail.curlUp = 3 * DEG;
    p.tail.wave = 0.08;
    p.tail.phase = -TAU * u;
    p.tail.ground = 0;

    p.shadow.scale = 0.85 - 0.08 * liftBob;
    p.shadow.alpha = 0.75 - 0.1 * liftBob;
    return p;
  }

  // 4. Sit (32 frames, 4.0s) — relaxed, slightly fluffed perch
  function poseSit(u) {
    const p = clonePose(PERCH_BASE);
    p.pelvis.y = 13.8;
    p.chest.y = 28.8;
    p.head.y = 46.8;
    p.head.z = 8.0;
    p.head.yaw = 0.35;
    p.head.roll = 0.1;
    p.fluff.amount = 0.32;

    const breath = 0.5 - 0.5 * cos1(2 * u);
    p.chest.y += 0.9 * breath;
    p.head.y += 1.1 * (0.5 - 0.5 * cos1(2 * u - 0.08));
    p.head.roll += 4 * DEG * sin1(u);
    p.tail.lift = -14 * DEG + 4 * DEG * sin1(u);
    p.tail.side = 5 * DEG * sin1(u);
    p.eyes.open = 1 - bump(u, 0.42, 0.035);
    return p;
  }

  // 5. Loading (32 frames, 3.2s) — curious tilted head + spinner above crown
  function poseLoading(u) {
    const p = poseSit(u);
    const tiltL = win(u, 0.12, 0.46, 0.09);
    const tiltR = win(u, 0.58, 0.92, 0.09);
    p.head.roll = 14 * DEG * tiltL - 13 * DEG * tiltR;
    p.head.yaw = 0.25 + 12 * DEG * (tiltL - tiltR);
    p.head.x += 1.8 * tiltL - 1.6 * tiltR;
    p.eyes.lookX = 0;
    p.eyes.open = 1 - bump(u, 0.53, 0.03);
    p.spinner.alpha = 1;
    p.spinner.phase = frac(0.75 + 4 * u);
    return p;
  }

  // 6. Sleep (32 frames, 3.6s) — two alternating authentic parrot sleep poses:
  //    Variant 0: Classic beak tucked low into lifted wing/back plumage + left foot tucked
  //    Variant 1: Relaxed head-tilted nap with gentle nodding breath + right foot tucked
  const SLEEP_TUCK = make({
    root: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: -4 * DEG, pivotY: 0, squash: 1 },
    pelvis: { x: 0, y: 14.0, z: -5.0, roll: 0 },
    chest: { x: 0, y: 27.5, z: 2.0, roll: 0 },
    head: { x: 4.2, y: 34.0, z: -3.2, yaw: 128 * DEG, pitch: 30 * DEG, roll: 16 * DEG },
    legFL: { x: 4.5, y: 11.5, z: -2.0, curl: 0.95 },
    legFR: { x: -2.2, y: 0, z: 1.5, curl: 0.15 },
    tail: { lift: -12 * DEG, side: 4 * DEG, curlUp: -3 * DEG, curlSide: 0, wave: 0, phase: 0, ground: 1 },
    wingL: { flap: 0.24, spread: 0.22, fold: 0.78, sweep: 0.20 },
    wingR: { flap: 0.05, spread: 0.04, fold: 0.96, sweep: 0 },
    fluff: { amount: 0.80 },
    eyes: { open: 0, lookX: 0, lookY: 0, happy: 0, dizzy: 0, phase: 0 },
  });

  const SLEEP_FLUFF = make({
    root: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 4 * DEG, pivotY: 0, squash: 1 },
    pelvis: { x: 0, y: 14.2, z: -5.0, roll: 0 },
    chest: { x: 0, y: 30.2, z: 3.5, roll: 0 },
    head: { x: 1.4, y: 44.2, z: 7.5, yaw: 24 * DEG, pitch: 22 * DEG, roll: 26 * DEG },
    legFL: { x: 2.2, y: 0, z: 1.5, curl: 0.15 },
    legFR: { x: -4.5, y: 11.5, z: -2.0, curl: 0.95 },
    tail: { lift: -12 * DEG, side: -4 * DEG, curlUp: -3 * DEG, curlSide: 0, wave: 0, phase: 0, ground: 1 },
    wingL: { flap: 0.08, spread: 0.08, fold: 0.90, sweep: 0.05 },
    wingR: { flap: 0.08, spread: 0.08, fold: 0.90, sweep: 0.05 },
    fluff: { amount: 0.84 },
    eyes: { open: 0, lookX: 0, lookY: 0, happy: 0, dizzy: 0, phase: 0 },
  });

  let sleepVariant = 0;
  function getSleepBase() {
    return sleepVariant === 0 ? SLEEP_TUCK : SLEEP_FLUFF;
  }
  function nextSleepVariant() {
    sleepVariant = (sleepVariant + 1) % 2;
    return sleepVariant;
  }

  function poseSleep(u) {
    const p = clonePose(getSleepBase());
    const breath = 0.5 - 0.5 * cos1(u);
    p.chest.y += 1.0 * breath;
    p.head.y += 0.85 * (0.5 - 0.5 * cos1(u - 0.08));
    if (sleepVariant === 1) {
      // Gentle sleepy head-nodding in rhythm with breathing
      p.head.pitch += 4.5 * DEG * breath;
      p.head.roll += 2.5 * DEG * breath;
    } else {
      // Subtle wing breathing rise while cradling beak
      p.wingL.flap += 0.04 * breath;
    }
    p.fluff.amount = clamp(p.fluff.amount + 0.08 * breath, 0, 1);
    p.fx.zzz = 1;
    p.fx.phase = u;
    return p;
  }

  // 7. LieDown (32 frames, 2.0s) — settles down, fluffs feathers, tucks one foot & enters active sleep variant
  function poseLieDown(u) {
    const s0 = poseSit(0);
    const s1 = poseSleep(0);
    const tFluff = ss(0.0, 0.55, u);
    const tHead = ss(0.30, 0.95, u);
    const p = CatPose.lerp(s0, s1, tFluff);
    p.head.x = mix(s0.head.x, s1.head.x, tHead);
    p.head.y = mix(s0.head.y, s1.head.y, tHead);
    p.head.z = mix(s0.head.z, s1.head.z, tHead);
    p.head.yaw = s0.head.yaw + CatPose.wrap(s1.head.yaw - s0.head.yaw) * tHead;
    p.head.pitch = mix(s0.head.pitch, s1.head.pitch, tHead);
    p.head.roll = mix(s0.head.roll, s1.head.roll, tHead);
    p.eyes.open = 1 - ss(0.18, 0.62, u);
    p.fx.zzz = ss(0.82, 1.0, u);
    return p;
  }

  // 8. Wake (28 frames, 1.4s) — pulls beak out from wing, shakes feathers, stands up
  function poseWake(u) {
    const s0 = poseSleep(0);
    const s1 = poseIdle(0);
    const tUnfold = ss(0.0, 0.55, u);
    const p = CatPose.lerp(s0, s1, tUnfold);
    const shake = win(u, 0.48, 0.85, 0.08);
    p.root.roll += 9 * DEG * Math.sin(u * TAU * 6) * shake;
    p.wingL.fold = mix(1, 0.65, shake);
    p.wingR.fold = mix(1, 0.65, shake);
    p.wingL.flap = 0.25 * shake;
    p.wingR.flap = 0.25 * shake;
    p.eyes.open = ss(0.22, 0.52, u);
    p.fx.zzz = 0;
    return p;
  }

  // 9 & 10. PawLeft / PawRight (12 frames, 0.42s) — snappy directional beak peck!
  function makePeck(side) {
    return (u) => {
      const p = clonePose(PERCH_BASE);
      const wind = bump(u, 0.18, 0.18);
      const strike = bump(u, 0.46, 0.16);
      const hitImp = bump(u, 0.48, 0.14);

      p.root.pitch = -8 * DEG * wind + 22 * DEG * strike;
      p.chest.z += -2.5 * wind + 7.5 * strike;
      p.chest.y += 2.0 * wind - 4.5 * strike;
      p.head.z += -3.5 * wind + 15.0 * strike;
      p.head.y += 4.0 * wind - 15.0 * strike;
      p.head.x += side * 5.0 * strike;
      p.head.yaw = side * 14 * DEG * strike;
      p.head.pitch = -18 * DEG * wind + 38 * DEG * strike;
      p.mouth.open = 0.45 * wind + 0.25 * strike;

      // Subtle wing lift for balance
      p.wingL.fold = 1 - 0.35 * strike;
      p.wingR.fold = 1 - 0.35 * strike;
      p.wingL.flap = 0.32 * strike;
      p.wingR.flap = 0.32 * strike;
      p.tail.lift += 16 * DEG * strike;

      if (side > 0) p.fx.impactL = hitImp;
      else p.fx.impactR = hitImp;
      return p;
    };
  }

  // 11. PawBoth (14 frames, 0.50s) — dramatic double-wing flap & hop (middle click!)
  function poseWingFlapBoth(u) {
    const p = clonePose(PERCH_BASE);
    const hop = Math.sin(Math.PI * clamp(u / 0.85));
    const flapUp = bump(u, 0.22, 0.22);
    const flapDown = bump(u, 0.52, 0.22);
    const open = win(u, 0.04, 0.92, 0.12);

    p.root.y = 14 * hop;
    p.root.pitch = -10 * DEG * flapUp + 8 * DEG * flapDown;
    p.chest.y += 2.5 * hop;
    p.head.y += 3.5 * hop;
    p.mouth.open = 0.55 * flapDown;

    const flapAng = 0.95 * flapUp - 0.82 * flapDown;
    p.wingL = { flap: flapAng, spread: 0.95 * open, fold: 1 - open, sweep: 0.1 * flapDown };
    p.wingR = { flap: flapAng, spread: 0.95 * open, fold: 1 - open, sweep: 0.1 * flapDown };

    p.legFL.y = 4 * hop;
    p.legFR.y = 4 * hop;
    p.legFL.curl = 0.6 * hop;
    p.legFR.curl = 0.6 * hop;

    const imp = bump(u, 0.52, 0.16);
    p.fx.impactL = imp;
    p.fx.impactR = imp;
    return p;
  }

  // 12. SpinFall (28 frames, 1.55s) — smooth continuous dizzy spin -> tumble -> recover (zero pop!)
  function poseSpinFall(u) {
    const p = clonePose(PERCH_BASE);
    const spinU = ss(0.0, 0.44, u);
    const spinActive = 1 - ss(0.32, 0.46, u);
    const fallT = ss(0.34, 0.60, u);
    const recoverT = ss(0.76, 1.0, u);
    const down = fallT * (1 - recoverT);

    // Smoothly decelerating spin & flutter blending cleanly into side faint
    p.root.yaw = TAU * 2 * spinU;
    p.root.y = 15 * Math.sin(spinU * Math.PI) * spinActive;
    p.root.roll = 78 * DEG * down;

    p.pelvis.y = mix(15.0, 10.5, down);
    p.chest.y = mix(33.5, 14.5, down);
    p.head.y = mix(52.0, 19.5, down);
    p.head.roll = 25 * DEG * down;

    const flutterL = 0.7 * sin1(spinU * 4) * spinActive;
    const flutterR = -0.7 * sin1(spinU * 4) * spinActive;
    p.wingL = {
      flap: flutterL - 0.25 * down,
      spread: clamp(0.9 * spinActive + 0.55 * down, 0, 1),
      fold: clamp(1 - 0.85 * spinActive - 0.65 * down, 0.12, 1),
      sweep: -0.2 * down,
    };
    p.wingR = {
      flap: flutterR + 0.35 * down,
      spread: clamp(0.9 * spinActive + 0.45 * down, 0, 1),
      fold: clamp(1 - 0.85 * spinActive - 0.55 * down, 0.12, 1),
      sweep: 0.15 * down,
    };
    p.legFL.curl = 0.8 * down + 0.4 * spinActive;
    p.legFR.curl = 0.8 * down + 0.4 * spinActive;

    p.eyes.dizzy = ss(0.15, 0.32, u) * (1 - ss(0.84, 1.0, u));
    p.eyes.phase = u * 2.5;
    p.fx.stars = ss(0.32, 0.48, u) * (1 - ss(0.82, 1.0, u));
    p.fx.phase = u * 2.0;
    return p;
  }

  // 13. Purr360 (32 frames, 2.2s) — happy petting reaction (fluffed up, happy eyes, hearts!)
  function posePurr360(u) {
    const p = clonePose(PERCH_BASE);
    const sway = sin1(u * 2);
    const bob = 0.5 - 0.5 * cos1(u * 4);
    p.fluff.amount = 0.82;
    p.pelvis.y = 14.5;
    p.chest.y = 29.0 + 1.4 * bob;
    p.head.y = 46.5 + 1.8 * bob;
    p.head.roll = 14 * DEG * sway;
    p.head.yaw = 16 * DEG * sway;
    p.head.pitch = -8 * DEG + 5 * DEG * bob;
    // Happy gentle wing-flutter
    const flut = 0.15 + 0.12 * bob;
    p.wingL = { flap: 0.18 * bob, spread: 0.25, fold: 1 - flut, sweep: 0 };
    p.wingR = { flap: 0.18 * bob, spread: 0.25, fold: 1 - flut, sweep: 0 };
    p.tail.side = 12 * DEG * sway;
    p.eyes.happy = 1;
    p.eyes.open = 0.3;
    p.fx.hearts = win(u, 0.05, 0.95, 0.12);
    p.fx.purr = win(u, 0.05, 0.95, 0.12);
    p.fx.phase = u;
    return p;
  }

  // 14. Stretch (24 frames, 1.45s) — classic parrot wing-and-leg stretch!
  function poseStretch(u) {
    const p = clonePose(PERCH_BASE);
    const st = win(u, 0.1, 0.88, 0.18);
    p.root.roll = -10 * DEG * st;
    p.chest.y = 31.0 - 2.8 * st;
    p.head.y = 49.5 - 2.0 * st;
    p.head.pitch = -8 * DEG * st;
    // Extend left wing & left leg smoothly backward together
    p.wingL = { flap: -0.25 * st, spread: 0.95 * st, fold: 1 - 0.92 * st, sweep: -0.65 * st };
    p.wingR = { flap: 0.08 * st, spread: 0.1 * st, fold: 0.95, sweep: 0 };
    p.legFL = { x: 10 + 4 * st, y: 7 * st, z: 2.5 - 16 * st, curl: 0.4 * st };
    p.tail.side = -14 * DEG * st;
    p.eyes.happy = 0.65 * st;
    return p;
  }

  // 15. Meow -> Chirp / Squawk (16 frames, 0.72s)
  function poseMeow(u) {
    const p = clonePose(PERCH_BASE);
    const call = win(u, 0.12, 0.78, 0.14);
    const peak = bump(u, 0.42, 0.24);
    p.chest.y += 2.2 * call;
    p.head.y += 4.5 * call;
    p.head.pitch = -20 * DEG * peak;
    p.mouth.open = 0.95 * call;
    p.wingL.fold = 1 - 0.25 * peak;
    p.wingR.fold = 1 - 0.25 * peak;
    p.wingL.flap = 0.24 * peak;
    p.wingR.flap = 0.24 * peak;
    p.tail.lift += 10 * DEG * peak;
    p.fx.meow = win(u, 0.14, 0.88, 0.14);
    p.fx.boil = Math.floor(u * 8);
    return p;
  }

  // 16. Roll (16 frames, 0.56s) — aerial barrel roll on mouse scroll!
  function poseRoll(u) {
    const p = clonePose(PERCH_BASE);
    p.root.y = 26;
    p.root.pivotY = 28;
    p.root.roll = TAU * u;
    p.pelvis.y = 22;
    p.pelvis.z = -10;
    p.chest.y = 28;
    p.chest.z = 8;
    p.head.y = 34;
    p.head.z = 24;
    p.legFL = { x: 5, y: 12, z: -6, curl: 0.95 };
    p.legFR = { x: -5, y: 12, z: -6, curl: 0.95 };
    // Swept aerodynamic wings during barrel roll
    p.wingL = { flap: 0.18, spread: 0.85, fold: 0.12, sweep: -0.45 };
    p.wingR = { flap: 0.18, spread: 0.85, fold: 0.12, sweep: -0.45 };
    p.tail.lift = -2 * DEG;
    p.tail.ground = 0;
    p.shadow.scale = 0.72;
    p.shadow.alpha = 0.6;
    return p;
  }

  // 17. Display (32 frames, 2.4s) — Royal "Big Wings" display: full wingspan + fanned tail!
  function poseDisplay(u) {
    const p = clonePose(PERCH_BASE);
    const open = win(u, 0.05, 0.93, 0.20);
    const hold = win(u, 0.20, 0.78, 0.14);
    const shimmer = sin1((u - 0.22) * 2.5) * hold;

    p.root.pitch = -8 * DEG * open;
    p.pelvis.y = 15.0 + 1.2 * open;
    p.chest.y = 33.5 + 3.2 * open + 0.8 * shimmer;
    p.head.y = 52.0 + 4.4 * open + 0.6 * shimmer;
    p.head.yaw = 18 * DEG * sin1(u * 1.4) * hold;
    p.head.pitch = -12 * DEG * open;
    p.head.roll = 6 * DEG * shimmer;
    p.mouth.open = 0.38 * bump(u, 0.42, 0.18);

    // Full majestic wingspan held proudly high & wide
    p.wingL = {
      flap: 0.42 * open + 0.14 * shimmer,
      spread: open,
      fold: 1 - open,
      sweep: 0.14 * open,
    };
    p.wingR = {
      flap: 0.42 * open + 0.14 * shimmer,
      spread: open,
      fold: 1 - open,
      sweep: 0.14 * open,
    };

    // Tail lifted & spread into a broad royal fan
    p.tail.lift = mix(-10 * DEG, -2 * DEG, open);
    p.tail.side = 7 * DEG * shimmer;
    p.tail.fan = open;
    p.fluff.amount = 0.22 * open;
    p.eyes.happy = 0.55 * hold;
    return p;
  }

  const CLIPS = {
    idle: { name: 'idle', label: 'Idle', frames: 32, duration: 4.0, loop: true, pose: poseIdle },
    walk: { name: 'walk', label: 'Walk', frames: 16, duration: 0.58, loop: true, strideLength: 19, pose: poseWalk },
    run: { name: 'run', label: 'Fly', frames: 12, duration: 0.36, loop: true, strideLength: 88, pose: poseRun },
    sit: { name: 'sit', label: 'Perch', frames: 32, duration: 4.0, loop: true, pose: poseSit },
    loading: { name: 'loading', label: 'Loading', frames: 32, duration: 3.2, loop: true, pose: poseLoading },
    lieDown: { name: 'lieDown', label: 'Tuck in', frames: 32, duration: 2.0, loop: false, next: 'sleep', pose: poseLieDown },
    sleep: { name: 'sleep', label: 'Sleep', frames: 32, duration: 3.6, loop: true, pose: poseSleep },
    wake: { name: 'wake', label: 'Wake', frames: 28, duration: 1.4, loop: false, next: 'idle', pose: poseWake },
    pawLeft: { name: 'pawLeft', label: 'Peck L', frames: 12, duration: 0.42, loop: false, next: 'idle', pose: makePeck(1) },
    pawRight: { name: 'pawRight', label: 'Peck R', frames: 12, duration: 0.42, loop: false, next: 'idle', pose: makePeck(-1) },
    pawBoth: { name: 'pawBoth', label: 'Wing flap', frames: 14, duration: 0.50, loop: false, next: 'idle', pose: poseWingFlapBoth },
    spinFall: { name: 'spinFall', label: 'Dizzy faint', frames: 28, duration: 1.55, loop: false, next: 'idle', pose: poseSpinFall },
    purr360: { name: 'purr360', label: 'Petting', frames: 32, duration: 2.2, loop: true, pose: posePurr360 },
    stretch: { name: 'stretch', label: 'Stretch', frames: 24, duration: 1.45, loop: false, next: 'idle', pose: poseStretch },
    meow: { name: 'meow', label: 'Chirp', frames: 16, duration: 0.72, loop: false, next: 'idle', pose: poseMeow },
    roll: { name: 'roll', label: 'Barrel roll', frames: 16, duration: 0.56, loop: true, pose: poseRoll },
    display: { name: 'display', label: 'Big wings', frames: 32, duration: 2.4, loop: false, next: 'idle', pose: poseDisplay },
  };

  global.MacawClips = {
    clips: CLIPS,
    names: Object.keys(CLIPS),
    strideLength: { walk: 19, run: 88 },
    nextSleepVariant,
    getSleepVariant: () => sleepVariant,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
