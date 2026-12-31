/**
 * CatCursor 2D Sticker Rig over 3D Analytical Skeleton — Hyacinth Macaw Edition
 *
 * Exposes `window.MacawRig` with the same high-level interface as `window.CatRig`:
 * - 22° isometric projection, full 360° yaw/pitch/roll root frame
 * - Deep cobalt-blue plumage (#1B49B8 / #2E68E6 / #10328C / #0B205E)
 * - Signature Hyacinth Macaw golden-yellow eye rings & lower-mandible patch (#F5C52C)
 * - Heavy curved charcoal-black hooked beak with articulated lower mandible
 * - 3D articulated wings (folded along flanks or spread & flapping in flight)
 * - Long stepped wedge-shaped macaw tail with ground-aware physics
 * - Two-pass crisp #F6F6F3 sticker outline + z-sorted feather layers
 * - Compatible with CatRig.drawFx (CHIRP! bubble, stars, hearts, zzz, impacts)
 *   and Holiday accessories (Santa hat, antlers, festive scarf).
 */
(function (global) {
  'use strict';

  const { sin, cos, sqrt, abs, min, max, PI, hypot, atan2 } = Math;
  const TAU = PI * 2;
  const DEG = PI / 180;

  const ELEV_DEG = 22;
  const ELEVATION = ELEV_DEG * DEG;
  const SE = sin(ELEVATION);
  const CE = cos(ELEVATION);
  const HEAD_SCALE = 0.8;

  const COLORS = {
    sticker: '#F6F6F3',
    cobalt: '#1B49B8',
    cobaltLight: '#2E68E6',
    cobaltRim: '#4E86FF',
    cobaltMid: '#153B9E',
    cobaltDark: '#0E2873',
    cobaltDeep: '#091A52',
    yellow: '#F5C52C',
    yellowWarm: '#E0A814',
    beak: '#191C24',
    beakDark: '#0D1016',
    beakHi: '#4D5569',
    mouth: '#8F293B',
    eye: '#090B10',
    foot: '#2C313B',
    footDark: '#1C2028',
    shadow: '0,0,0',
    spin: [[255, 255, 255], [62, 62, 62]],
  };

  const DIM = {
    outline: 3.1,
    tailN: 12,
    tailLen: 60,
    spinEl: 0.96,
    spinR: 7.2,
    spokeL: 5.2,
    spokeW: 3.4,
  };

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const smoothstep = (v, a, b) => {
    const u = clamp((v - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };
  const mix = (a, b, t) => a + (b - a) * t;
  const V3 = (x, y, z) => ({ x, y, z });
  const add3 = (a, b, s = 1) => V3(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
  const sub3 = (a, b) => V3(a.x - b.x, a.y - b.y, a.z - b.z);
  const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  const len3 = (a) => hypot(a.x, a.y, a.z);
  const norm3 = (a, fallback) => {
    const l = len3(a);
    return l > 1e-6 ? V3(a.x / l, a.y / l, a.z / l) : fallback || V3(0, 0, 1);
  };
  const lerp3 = (a, b, t) => V3(mix(a.x, b.x, t), mix(a.y, b.y, t), mix(a.z, b.z, t));
  const cross3 = (a, b) => V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  const rotateAxis = (v, axis, angle) => {
    const c = cos(angle);
    const s = sin(angle);
    const k = dot3(v, axis) * (1 - c);
    const cr = cross3(axis, v);
    return V3(v.x * c + cr.x * s + axis.x * k, v.y * c + cr.y * s + axis.y * k, v.z * c + cr.z * s + axis.z * k);
  };

  const project = (p) => ({
    x: p.x,
    y: p.z * SE - p.y * CE,
    depth: p.z * CE + p.y * SE,
  });

  function makeRootFrame(root) {
    const sq = clamp(root.squash == null ? 1 : root.squash, 0.4, 2);
    const kx = 1 / sqrt(sq);
    const pivY = root.pivotY || 0;
    const cy = cos(root.yaw), sy = sin(root.yaw);
    const cp = cos(root.pitch), sp = sin(root.pitch);
    const cr = cos(root.roll), sr = sin(root.roll);

    const rot = (x, y, z) => {
      const rx = x * cr - y * sr;
      const ry = x * sr + y * cr;
      const py = ry * cp - z * sp;
      const pz = ry * sp + z * cp;
      return V3(rx * cy + pz * sy, py, -rx * sy + pz * cy);
    };

    const frame = {
      lift: 0,
      kx,
      sq,
      dir: (v) => rot(v.x, v.y, v.z),
      vec: (v) => rot(v.x * kx, v.y * sq, v.z * kx),
      pt: (v) => {
        const w = rot(v.x * kx, v.y * sq - pivY, v.z * kx);
        return V3(w.x + root.x, w.y + pivY + root.y + frame.lift, w.z + root.z);
      },
    };
    return frame;
  }

  function solveTwoBoneIK(hip, target, l1, l2, bendHint) {
    let diff = sub3(target, hip);
    let dist = len3(diff);
    const maxReach = (l1 + l2) * 0.985;
    let end = target;
    if (dist > maxReach) {
      const stretch = min(dist / maxReach, 1.5);
      l1 *= stretch;
      l2 *= stretch;
      if (dist > maxReach * 1.5) {
        end = add3(hip, diff, (maxReach * 1.5) / dist);
        diff = sub3(end, hip);
        dist = maxReach * 1.5;
      }
    }
    const dir = norm3(diff, V3(0, -1, 0));
    const effDist = max(dist, abs(l1 - l2) + 0.4);
    let perp = add3(bendHint, dir, -dot3(bendHint, dir));
    if (len3(perp) < 0.05) perp = add3(V3(0, 0, -1), dir, -dir.z);
    perp = norm3(perp, V3(0, 0, -1));
    const along = clamp((l1 * l1 - l2 * l2 + effDist * effDist) / (2 * effDist), -l1, l1);
    const out = sqrt(max(0, l1 * l1 - along * along));
    return {
      knee: add3(add3(hip, dir, along), perp, out),
      paw: end,
    };
  }

  // =========================================================================
  // 1. 3D Skeleton Solver
  // =========================================================================
  function solveSkeleton(pose) {
    const F = makeRootFrame(pose.root);
    const pelvis = F.pt(pose.pelvis);
    const chest = F.pt(pose.chest);
    const head = F.pt(pose.head);
    const neck = lerp3(chest, head, 0.52);

    const torsoDir = norm3(sub3(chest, pelvis), V3(0, 1, 0));
    const bodyFwd = norm3(F.dir(V3(0, 0, 1)), V3(0, 0, 1));
    const bodyUp = norm3(F.dir(V3(0, 1, 0)), V3(0, 1, 0));
    const bodyRight = norm3(F.dir(V3(1, 0, 0)), V3(1, 0, 0));

    // Head local axes (matching CatRig convention so drawFx & accessories align)
    const hy = pose.head.yaw || 0;
    const hp = pose.head.pitch || 0;
    const hr = pose.head.roll || 0;
    const chy = cos(hy), shy = sin(hy);
    const chp = cos(hp), shp = sin(hp);
    const chr = cos(hr), shr = sin(hr);
    const headRot = (v) => {
      const rx = v.x * chr - v.y * shr;
      const ry = v.x * shr + v.y * chr;
      const py = ry * chp - v.z * shp;
      const pz = ry * shp + v.z * chp;
      return F.dir(V3(rx * chy + pz * shy, py, -rx * shy + pz * chy));
    };
    const hx = headRot(V3(1, 0, 0));
    const hyA = headRot(V3(0, 1, 0));
    const hz = headRot(V3(0, 0, 1));
    const headAxes = {
      x: add3(V3(0, 0, 0), hx, HEAD_SCALE),
      y: add3(V3(0, 0, 0), hyA, HEAD_SCALE),
      z: add3(V3(0, 0, 0), hz, HEAD_SCALE),
    };
    const headPt = (lx, ly, lz) => add3(add3(add3(head, hx, lx), hyA, ly), hz, lz);

    // Beak anchor & tip (compact, deeply hooked Hyacinth Macaw beak close to face)
    const beakBase = headPt(0, 1.4, 9.8);
    const beakTip = headPt(0, -10.4, 14.0);

    // Legs (sturdy parrot legs proportioned for natural walking without IK over-stretch)
    const solveBirdLeg = (side, legPose) => {
      const hip = add3(add3(pelvis, bodyRight, side * 6.4), bodyUp, -2.8);
      const target = F.pt(V3(legPose.x, legPose.y, legPose.z));
      const bend = add3(add3(V3(0, 0, 0), bodyFwd, -0.85), bodyUp, -0.25);
      const ik = solveTwoBoneIK(hip, target, 7.8, 8.4, bend);
      const toe = add3(ik.paw, bodyFwd, 5.4 * (1 - 0.55 * (legPose.curl || 0)));
      return {
        hip,
        knee: ik.knee,
        paw: ik.paw,
        foot: ik.paw,
        toe,
        curl: legPose.curl || 0,
      };
    };

    const legFL = solveBirdLeg(1, pose.legFL);
    const legFR = solveBirdLeg(-1, pose.legFR);
    const legBL = { hip: legFL.hip, knee: legFL.knee, paw: legFL.paw, foot: legFL.foot, toe: legFL.toe };
    const legBR = { hip: legFR.hip, knee: legFR.knee, paw: legFR.paw, foot: legFR.foot, toe: legFR.toe };

    // Wings (sleek, close-fitting folded wings & swept sabre-like flight wings)
    const solveWing = (side, wPose) => {
      const wp = wPose || { flap: 0, spread: 0, fold: 1, sweep: 0 };
      const fold = clamp(wp.fold == null ? 1 : wp.fold, 0, 1);
      const spread = clamp(wp.spread == null ? 0 : wp.spread, 0, 1);
      const flap = wp.flap || 0;
      const sweep = wp.sweep || 0;

      const shoulder = add3(add3(add3(chest, bodyRight, side * 9.6), bodyUp, 2.0), bodyFwd, -1.8);

      // Folded wing points hugging the sleek torso and converging neatly over the tail base
      const foldedElbow = add3(add3(add3(chest, bodyRight, side * 11.6), bodyUp, -4.0), bodyFwd, -6.0);
      const foldedWrist = add3(add3(add3(pelvis, bodyRight, side * 9.4), bodyUp, 0.4), bodyFwd, -9.6);
      const foldedTip = add3(add3(add3(pelvis, bodyRight, side * 3.6), bodyUp, -6.8), bodyFwd, -21.5);

      // Extended wing vectors (sleeker sabre-like macaw flight profile)
      const outDir = norm3(
        add3(add3(add3(V3(0, 0, 0), bodyRight, side * cos(flap)), bodyUp, sin(flap)), bodyFwd, sweep * 0.45),
        bodyRight
      );
      const chordDown = norm3(
        add3(add3(V3(0, 0, 0), bodyRight, side * sin(flap) * 0.45), bodyUp, -0.78),
        V3(0, -1, 0)
      );
      const backDir = norm3(add3(add3(V3(0, 0, 0), bodyFwd, -0.78), chordDown, 0.62), V3(0, -0.5, -0.86));

      const openElbow = add3(add3(shoulder, outDir, 17.0), backDir, 2.8);
      const openWrist = add3(add3(openElbow, outDir, 18.0), backDir, 1.6 - sweep * 4.5);
      const openTip = add3(add3(openWrist, outDir, 20.5 + 4.5 * spread), backDir, 6.2);

      const elbow = lerp3(openElbow, foldedElbow, fold);
      const wrist = lerp3(openWrist, foldedWrist, fold);
      const tip = lerp3(openTip, foldedTip, fold);

      // Rich, dense macaw wing surface in flight/display, sleek & tucked when folded
      const trailIn = lerp3(
        add3(add3(shoulder, backDir, 23.5 + 4.5 * spread), outDir, 4.4),
        add3(add3(add3(pelvis, bodyRight, side * 8.4), bodyUp, 1.5), bodyFwd, -4.2),
        fold
      );
      const trailMid = lerp3(
        add3(add3(elbow, backDir, 26.5 + 5.2 * spread), outDir, 4.8),
        add3(add3(add3(pelvis, bodyRight, side * 7.8), bodyUp, -4.0), bodyFwd, -10.2),
        fold
      );
      const trailOut = lerp3(
        add3(add3(wrist, backDir, 21.5 + 4.5 * spread), outDir, 6.2),
        add3(add3(add3(pelvis, bodyRight, side * 5.2), bodyUp, -6.8), bodyFwd, -16.2),
        fold
      );

      return {
        side,
        fold,
        spread,
        flap,
        shoulder,
        elbow,
        wrist,
        tip,
        trailIn,
        trailMid,
        trailOut,
        outDir,
        backDir,
      };
    };

    const wingL = solveWing(1, pose.wingL);
    const wingR = solveWing(-1, pose.wingR);

    // Long stepped macaw tail (anchored deep inside pelvis for seamless rear view)
    const tail = [];
    const tp = pose.tail || {};
    const tLift = tp.lift == null ? -10 * DEG : tp.lift;
    const tSide = tp.side || 0;
    const tCurlUp = tp.curlUp || 0;
    const tCurlSide = tp.curlSide || 0;
    const tWave = tp.wave || 0;
    const tPhase = tp.phase || 0;
    const segLen = DIM.tailLen / DIM.tailN;

    let tPos = add3(add3(pelvis, bodyFwd, -5.5), bodyUp, -3.0);
    tail.push(tPos);

    let dir = norm3(
      add3(
        add3(add3(V3(0, 0, 0), bodyFwd, -cos(tLift) * cos(tSide)), bodyUp, sin(tLift)),
        bodyRight,
        cos(tLift) * sin(tSide)
      ),
      V3(0, -0.2, -0.98)
    );

    const floorY = 2.6;
    for (let i = 1; i <= DIM.tailN; i++) {
      const u = i / DIM.tailN;
      const dUp = (tCurlUp / DIM.tailN) * 0.4;
      const dSide = (tCurlSide / DIM.tailN) * 0.5 + tWave * sin(tPhase + u * TAU) * 0.12;
      dir = rotateAxis(dir, bodyRight, -dUp);
      dir = rotateAxis(dir, bodyUp, dSide);
      dir = norm3(dir, V3(0, 0, -1));
      let next = add3(tPos, dir, segLen);
      if (tp.ground !== 0 && next.y < floorY) {
        next = V3(next.x, mix(next.y, floorY, 0.55), next.z);
        dir = norm3(sub3(next, tPos), dir);
      }
      tail.push(next);
      tPos = next;
    }

    const earL = { base: headPt(6, 10, -2), tip: headPt(7, 15, -4) };
    const earR = { base: headPt(-6, 10, -2), tip: headPt(-7, 15, -4) };

    return {
      pelvis,
      chest,
      neck,
      head,
      headAxes,
      headPt,
      hx,
      hy: hyA,
      hz,
      beakBase,
      beakTip,
      torsoDir,
      bodyFwd,
      bodyUp,
      bodyRight,
      legFL,
      legFR,
      legBL,
      legBR,
      wingL,
      wingR,
      tail,
      earL,
      earR,
      fluff: clamp((pose.fluff && pose.fluff.amount) || 0, 0, 1),
      _: { F },
    };
  }

  // =========================================================================
  // 2. Ground Shadow
  // =========================================================================
  function drawGroundShadow(ctx, pose) {
    const sh = pose.shadow || { alpha: 1, scale: 1 };
    const alt = max(0, pose.root.y || 0);
    const altFade = clamp(1 - alt / 78, 0.25, 1);
    const altScale = clamp(1 - alt / 95, 0.48, 1);
    const alpha = clamp((sh.alpha == null ? 1 : sh.alpha) * altFade, 0, 1);
    if (alpha < 0.02) return;

    const sc = (sh.scale == null ? 1 : sh.scale) * altScale;
    const cx = pose.root.x;
    const cy = pose.root.z * SE;
    const rx = 24 * sc;
    const ry = rx * SE * 1.15;

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, rx, ry, 0, 0, TAU);
    ctx.fillStyle = `rgba(${COLORS.shadow},${0.16 * alpha})`;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, rx * 0.68, ry * 0.68, 0, 0, TAU);
    ctx.fillStyle = `rgba(${COLORS.shadow},${0.14 * alpha})`;
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // 3. Drawable Z-Sorted Primitives (Pass 1 = Sticker Outline, Pass 2 = Fill)
  // =========================================================================
  const OUTLINE_W = DIM.outline * 2; // 6.2px stroke around fill gives 3.1px outer border

  function strokeAndFillSticker(ctx, traceFn) {
    ctx.fillStyle = COLORS.sticker;
    ctx.strokeStyle = COLORS.sticker;
    ctx.lineWidth = OUTLINE_W;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    traceFn(ctx);
    ctx.stroke();
    ctx.fill();
  }

  function strokeOnlySticker(ctx, traceFn, baseWidth) {
    ctx.strokeStyle = COLORS.sticker;
    ctx.lineWidth = baseWidth + OUTLINE_W;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    traceFn(ctx);
    ctx.stroke();
  }

  // 2D Monotone-Chain Convex Hull + Smooth Midpoint Quadratic Curve
  function convexHull2D(pts) {
    if (pts.length <= 3) return pts;
    const sorted = pts.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
    const cross2 = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = sorted[i];
      while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function buildCircleHull(circles, segsPerCircle) {
    const pts = [];
    const n = segsPerCircle || 12;
    for (let c = 0; c < circles.length; c++) {
      const { x, y, r } = circles[c];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        pts.push({ x: x + cos(a) * r, y: y + sin(a) * r });
      }
    }
    return convexHull2D(pts);
  }

  function traceSmoothClosed(ctx, pts) {
    const n = pts.length;
    if (n < 3) return;
    ctx.beginPath();
    const startX = (pts[n - 1].x + pts[0].x) * 0.5;
    const startY = (pts[n - 1].y + pts[0].y) * 0.5;
    ctx.moveTo(startX, startY);
    for (let i = 0; i < n; i++) {
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) * 0.5, (curr.y + next.y) * 0.5);
    }
    ctx.closePath();
  }

  function traceTaperedSegment(ctx, a, ra, b, rb) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = hypot(dx, dy);
    if (d < 0.4) {
      ctx.beginPath();
      ctx.arc(a.x, a.y, max(ra, rb), 0, TAU);
      return;
    }
    const ang = atan2(dy, dx);
    const nx = -dy / d;
    const ny = dx / d;
    ctx.beginPath();
    ctx.moveTo(a.x + nx * ra, a.y + ny * ra);
    ctx.lineTo(b.x + nx * rb, b.y + ny * rb);
    ctx.arc(b.x, b.y, rb, ang + PI / 2, ang - PI / 2, true);
    ctx.lineTo(a.x - nx * ra, a.y - ny * ra);
    ctx.arc(a.x, a.y, ra, ang - PI / 2, ang + PI / 2, true);
    ctx.closePath();
  }

  function traceFeatherBlade(ctx, base, tip, maxHalfW) {
    const dx = tip.x - base.x;
    const dy = tip.y - base.y;
    const len = hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const m1x = mix(base.x, tip.x, 0.36);
    const m1y = mix(base.y, tip.y, 0.36);
    const m2x = mix(base.x, tip.x, 0.74);
    const m2y = mix(base.y, tip.y, 0.74);
    ctx.beginPath();
    ctx.moveTo(base.x + nx * maxHalfW * 0.55, base.y + ny * maxHalfW * 0.55);
    ctx.bezierCurveTo(
      m1x + nx * maxHalfW, m1y + ny * maxHalfW,
      m2x + nx * maxHalfW * 0.72, m2y + ny * maxHalfW * 0.72,
      tip.x, tip.y
    );
    ctx.bezierCurveTo(
      m2x - nx * maxHalfW * 0.72, m2y - ny * maxHalfW * 0.72,
      m1x - nx * maxHalfW, m1y - ny * maxHalfW,
      base.x - nx * maxHalfW * 0.55, base.y - ny * maxHalfW * 0.55
    );
    ctx.closePath();
  }

  function buildPrimitives(skel, pose) {
    const prims = [];
    const fluff = skel.fluff;

    // Single bird-space plumage gradient shared across ALL blue parts (head, neck, torso, wings, drumsticks, tail)
    // so overlapping joints match pixel-for-pixel with zero visible seams in motion!
    const pel2 = project(skel.pelvis);
    const ch2 = project(skel.chest);
    const head2 = project(skel.head);
    const crownTop2 = project(skel.headPt(0, 12.0, 0));
    const gradTopY = min(crownTop2.y, ch2.y - 18);
    const gradBotY = max(pel2.y + 20, ch2.y + 24);
    let cachedPlumageGrad = null;
    const getPlumageGrad = (ctx) => {
      if (!cachedPlumageGrad) {
        const g = ctx.createLinearGradient(head2.x, gradTopY, pel2.x, gradBotY);
        g.addColorStop(0, '#316CF0');
        g.addColorStop(0.46, COLORS.cobalt);
        g.addColorStop(1, '#0E2B7E');
        cachedPlumageGrad = g;
      }
      return cachedPlumageGrad;
    };

    // --- A. Long Stepped Macaw Tail (3D-stable lateral width, deep indigo tip) ---
    const tail3 = skel.tail;
    const tail2 = tail3.map(project);
    const tailAnchorDepth = project(lerp3(tail3[0], tail3[min(3, tail3.length - 1)], 0.5)).depth;

    const traceTailBlade3D = (ctx, pts3, halfW0, halfW1, lateralOff) => {
      const n = pts3.length;
      const left = [];
      const right = [];
      const off = lateralOff || 0;
      const rAxis = skel.bodyRight;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        const w = mix(halfW0, halfW1, Math.pow(u, 0.72)) * (1 - 0.84 * Math.pow(u, 2.15));
        const c3 = add3(pts3[i], rAxis, off * (0.35 + 0.65 * u));
        const pL = project(add3(c3, rAxis, w));
        const pR = project(add3(c3, rAxis, -w));
        // Ensure a subtle minimum visual blade thickness when viewed strictly edge-on
        const sdx = pL.x - pR.x;
        const sdy = pL.y - pR.y;
        const sl = hypot(sdx, sdy);
        const minW = max(1.2, w * 0.42);
        if (sl < minW * 2) {
          const p0 = project(pts3[max(0, i - 1)]);
          const p1 = project(pts3[min(n - 1, i + 1)]);
          const tdx = p1.x - p0.x;
          const tdy = p1.y - p0.y;
          const tl = hypot(tdx, tdy) || 1;
          const nx = -tdy / tl;
          const ny = tdx / tl;
          const c2 = project(c3);
          left.push([c2.x + nx * minW, c2.y + ny * minW]);
          right.push([c2.x - nx * minW, c2.y - ny * minW]);
        } else {
          left.push([pL.x, pL.y]);
          right.push([pR.x, pR.y]);
        }
      }
      // Smooth quadratic curve along left edge, pointed tip, smooth right edge, rounded base
      const tip3 = add3(pts3[n - 1], rAxis, off);
      const prev3 = add3(pts3[n - 2], rAxis, off * 0.94);
      const tipDir = norm3(sub3(tip3, prev3), V3(0, 0, -1));
      const tipExt = project(add3(tip3, tipDir, 4.4));
      const baseMidX = (left[0][0] + right[0][0]) * 0.5;
      const baseMidY = (left[0][1] + right[0][1]) * 0.5;
      const bdx = (left[1][0] + right[1][0]) * 0.5 - baseMidX;
      const bdy = (left[1][1] + right[1][1]) * 0.5 - baseMidY;
      const baseCtrlX = baseMidX - bdx * 0.45;
      const baseCtrlY = baseMidY - bdy * 0.45;

      ctx.beginPath();
      ctx.moveTo(left[0][0], left[0][1]);
      for (let i = 1; i < n - 1; i++) {
        const mx = (left[i][0] + left[i + 1][0]) * 0.5;
        const my = (left[i][1] + left[i + 1][1]) * 0.5;
        ctx.quadraticCurveTo(left[i][0], left[i][1], mx, my);
      }
      ctx.quadraticCurveTo(left[n - 1][0], left[n - 1][1], tipExt.x, tipExt.y);
      ctx.quadraticCurveTo(right[n - 1][0], right[n - 1][1], (right[n - 1][0] + right[n - 2][0]) * 0.5, (right[n - 1][1] + right[n - 2][1]) * 0.5);
      for (let i = n - 2; i >= 1; i--) {
        const mx = (right[i][0] + right[i - 1][0]) * 0.5;
        const my = (right[i][1] + right[i - 1][1]) * 0.5;
        ctx.quadraticCurveTo(right[i][0], right[i][1], mx, my);
      }
      ctx.quadraticCurveTo(baseCtrlX, baseCtrlY, left[0][0], left[0][1]);
      ctx.closePath();
    };

    const flankPts3 = tail3.slice(0, max(5, Math.floor(tail3.length * 0.64)));
    const outerFanPts3 = tail3.slice(0, max(5, Math.floor(tail3.length * 0.52)));
    const tailFan = clamp((pose.tail && pose.tail.fan) || 0, 0, 1);
    const flankOff = mix(2.0, 6.2, tailFan);
    const outerOff = 11.4 * tailFan;

    prims.push({
      depth: tailAnchorDepth,
      outline(ctx) {
        if (tailFan > 0.08) {
          strokeAndFillSticker(ctx, (c) => traceTailBlade3D(c, outerFanPts3, 3.8 * tailFan, 1.3 * tailFan, -outerOff));
          strokeAndFillSticker(ctx, (c) => traceTailBlade3D(c, outerFanPts3, 3.8 * tailFan, 1.3 * tailFan, outerOff));
        }
        strokeAndFillSticker(ctx, (c) => traceTailBlade3D(c, flankPts3, 4.2, 1.4, -flankOff));
        strokeAndFillSticker(ctx, (c) => traceTailBlade3D(c, flankPts3, 4.2, 1.4, flankOff));
        strokeAndFillSticker(ctx, (c) => traceTailBlade3D(c, tail3, 5.4, 1.6, 0));
      },
      fill(ctx) {
        const baseGrad = getPlumageGrad(ctx);
        const pStart = tail2[0];
        const pEnd = tail2[tail2.length - 1];
        const tipShade = ctx.createLinearGradient(pStart.x, pStart.y, pEnd.x, pEnd.y);
        tipShade.addColorStop(0, 'rgba(7,18,62,0)');
        tipShade.addColorStop(0.42, 'rgba(7,18,62,0.22)');
        tipShade.addColorStop(1, 'rgba(7,18,62,0.58)');

        if (tailFan > 0.08) {
          for (const off of [-outerOff, outerOff]) {
            traceTailBlade3D(ctx, outerFanPts3, 3.6 * tailFan, 1.3 * tailFan, off);
            ctx.fillStyle = baseGrad;
            ctx.fill();
            ctx.fillStyle = tipShade;
            ctx.fill();
          }
        }

        for (const off of [-flankOff, flankOff]) {
          traceTailBlade3D(ctx, flankPts3, 4.0, 1.4, off);
          ctx.fillStyle = baseGrad;
          ctx.fill();
          ctx.fillStyle = tipShade;
          ctx.fill();
        }

        traceTailBlade3D(ctx, tail3, 5.2, 1.5, 0);
        ctx.fillStyle = baseGrad;
        ctx.fill();
        ctx.fillStyle = tipShade;
        ctx.fill();
      },
    });

    // --- B. Avian Legs & True Zygodactyl Claws (2 forward, 2 back) ---
    const addLegPrim = (leg, side) => {
      const hip2 = project(leg.hip);
      const knee2 = project(leg.knee);
      const paw2 = project(leg.paw);
      const cScale = 1 - 0.5 * leg.curl;
      const toeF1 = project(add3(add3(leg.paw, skel.bodyFwd, 5.4 * cScale), skel.bodyRight, side * 2.2));
      const toeF2 = project(add3(add3(leg.paw, skel.bodyFwd, 5.7 * cScale), skel.bodyRight, -side * 1.4));
      const toeB1 = project(add3(add3(leg.paw, skel.bodyFwd, -4.3 * cScale), skel.bodyRight, side * 1.9));
      const toeB2 = project(add3(add3(leg.paw, skel.bodyFwd, -3.9 * cScale), skel.bodyRight, -side * 1.5));
      const legDepth = (hip2.depth + knee2.depth + paw2.depth) / 3;

      const traceAllParts = (ctx) => {
        traceTaperedSegment(ctx, hip2, 4.1, knee2, 2.4);
        ctx.fill(); ctx.stroke();
        traceTaperedSegment(ctx, knee2, 2.05, paw2, 1.6);
        ctx.fill(); ctx.stroke();
        traceTaperedSegment(ctx, paw2, 1.5, toeF1, 0.8);
        ctx.fill(); ctx.stroke();
        traceTaperedSegment(ctx, paw2, 1.5, toeF2, 0.8);
        ctx.fill(); ctx.stroke();
        traceTaperedSegment(ctx, paw2, 1.4, toeB1, 0.75);
        ctx.fill(); ctx.stroke();
        traceTaperedSegment(ctx, paw2, 1.4, toeB2, 0.75);
        ctx.fill(); ctx.stroke();
      };

      prims.push({
        depth: legDepth,
        outline(ctx) {
          ctx.fillStyle = COLORS.sticker;
          ctx.strokeStyle = COLORS.sticker;
          ctx.lineWidth = OUTLINE_W;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          traceAllParts(ctx);
        },
        fill(ctx) {
          ctx.fillStyle = COLORS.footDark;
          traceTaperedSegment(ctx, paw2, 1.45, toeF1, 0.78);
          ctx.fill();
          traceTaperedSegment(ctx, paw2, 1.45, toeF2, 0.78);
          ctx.fill();
          traceTaperedSegment(ctx, paw2, 1.35, toeB1, 0.72);
          ctx.fill();
          traceTaperedSegment(ctx, paw2, 1.35, toeB2, 0.72);
          ctx.fill();

          ctx.fillStyle = COLORS.foot;
          traceTaperedSegment(ctx, knee2, 2.0, paw2, 1.55);
          ctx.fill();

          // Feathered drumstick uses unified plumage gradient so it melts seamlessly into belly
          ctx.fillStyle = getPlumageGrad(ctx);
          traceTaperedSegment(ctx, hip2, 4.2, knee2, 2.4);
          ctx.fill();
        },
      });
    };
    addLegPrim(skel.legFL, 1);
    addLegPrim(skel.legFR, -1);

    // --- C. Sleeker Stately Macaw Torso + Neck Silhouette ---
    const midTorso2 = project(lerp3(skel.pelvis, skel.chest, 0.52));
    const shL2 = project(add3(skel.chest, skel.bodyRight, 3.6));
    const shR2 = project(add3(skel.chest, skel.bodyRight, -3.6));
    const neck2 = project(skel.neck);
    const headBase2 = project(lerp3(skel.neck, skel.head, 0.72));
    const torsoDepth = (pel2.depth + ch2.depth) * 0.5;
    const fluffBoost = 1 + 0.28 * fluff;

    const rPel = 12.2 * fluffBoost;
    const rMid = 14.2 * fluffBoost;
    const rChest = 14.4 * fluffBoost;
    const rSh = 12.2 * fluffBoost;
    const rNeck = 10.6 * (1 + 0.16 * fluff);
    const rHeadJoin = 9.8 * (1 + 0.10 * fluff);

    const bodyHull = buildCircleHull([
      { x: pel2.x, y: pel2.y, r: rPel },
      { x: midTorso2.x, y: midTorso2.y, r: rMid },
      { x: ch2.x, y: ch2.y, r: rChest },
      { x: shL2.x, y: shL2.y, r: rSh },
      { x: shR2.x, y: shR2.y, r: rSh },
      { x: neck2.x, y: neck2.y, r: rNeck },
      { x: headBase2.x, y: headBase2.y, r: rHeadJoin },
    ], 14);

    const traceBodyAndNeck = (ctx) => traceSmoothClosed(ctx, bodyHull);

    prims.push({
      depth: torsoDepth,
      outline(ctx) {
        strokeAndFillSticker(ctx, traceBodyAndNeck);
      },
      fill(ctx) {
        traceBodyAndNeck(ctx);
        ctx.fillStyle = getPlumageGrad(ctx);
        ctx.fill();

        // Luminous chest glow when facing front (direct shape fill — zero clipping risk)
        const fwdDot = skel.bodyFwd.z;
        if (fwdDot > 0.05) {
          const hiAlpha = smoothstep(fwdDot, 0.05, 0.85) * 0.22;
          const chestHi = ctx.createRadialGradient(
            ch2.x, ch2.y + 1, 2.0,
            ch2.x, ch2.y + 2, rChest * 1.05
          );
          chestHi.addColorStop(0, `rgba(110,168,255,${hiAlpha})`);
          chestHi.addColorStop(1, 'rgba(110,168,255,0)');
          traceBodyAndNeck(ctx);
          ctx.fillStyle = chestHi;
          ctx.fill();
        }
      },
    });

    // --- D. Monolithic Articulated 3D Wings (Seamless shoulder melt + Cat-style subtle free-edge rim) ---
    const torsoRef3 = lerp3(skel.chest, skel.pelvis, 0.42);
    const torsoRefDepth = project(torsoRef3).depth;

    const addWingPrim = (w) => {
      const sh2 = project(w.shoulder);
      const el2 = project(w.elbow);
      const wr2 = project(w.wrist);
      const tip2 = project(w.tip);
      const tIn2 = project(w.trailIn);
      const tMid2 = project(w.trailMid);
      const tOut2 = project(w.trailOut);

      const wingCenter3 = lerp3(w.shoulder, w.elbow, 0.55);
      const wingCenterDepth = project(wingCenter3).depth;
      const relDepth = wingCenterDepth - torsoRefDepth;
      const wingDepth = relDepth >= 0
        ? max(wingCenterDepth, torsoDepth + 1.6)
        : min(wingCenterDepth, torsoDepth - 1.6);

      const traceWingShape = (ctx) => {
        // G1-smooth midpoint spline around shoulder/elbow/wrist/trailing edge, crisp aerodynamic wingtip
        const mInShX = (tIn2.x + sh2.x) * 0.5, mInShY = (tIn2.y + sh2.y) * 0.5;
        const mShElX = (sh2.x + el2.x) * 0.5, mShElY = (sh2.y + el2.y) * 0.5;
        const mElWrX = (el2.x + wr2.x) * 0.5, mElWrY = (el2.y + wr2.y) * 0.5;
        const mOutMidX = (tOut2.x + tMid2.x) * 0.5, mOutMidY = (tOut2.y + tMid2.y) * 0.5;
        const mMidInX = (tMid2.x + tIn2.x) * 0.5, mMidInY = (tMid2.y + tIn2.y) * 0.5;
        ctx.beginPath();
        ctx.moveTo(mInShX, mInShY);
        ctx.quadraticCurveTo(sh2.x, sh2.y, mShElX, mShElY);
        ctx.quadraticCurveTo(el2.x, el2.y, mElWrX, mElWrY);
        ctx.quadraticCurveTo(wr2.x, wr2.y, tip2.x, tip2.y);
        ctx.quadraticCurveTo(tOut2.x, tOut2.y, mOutMidX, mOutMidY);
        ctx.quadraticCurveTo(tMid2.x, tMid2.y, mMidInX, mMidInY);
        ctx.quadraticCurveTo(tIn2.x, tIn2.y, mInShX, mInShY);
        ctx.closePath();
      };

      const openAmt = 1 - w.fold;
      const featherTips = [];
      if (openAmt > 0.14) {
        const nFeathers = 5;
        for (let i = 0; i < nFeathers; i++) {
          const u = i / (nFeathers - 1);
          const base = lerp3(w.wrist, w.tip, 0.22 + u * 0.76);
          const fanDir = norm3(
            add3(add3(V3(0, 0, 0), w.outDir, 0.48 + 0.52 * u), w.backDir, 0.92 - 0.54 * u),
            w.backDir
          );
          const fLen = (15.5 + 6.5 * sin(u * PI)) * openAmt * (0.74 + 0.26 * w.spread);
          featherTips.push({
            b: project(base),
            t: project(add3(base, fanDir, fLen)),
            hw: mix(3.7, 2.5, u) * openAmt,
          });
        }
      }

      prims.push({
        depth: wingDepth,
        outline(ctx) {
          strokeAndFillSticker(ctx, traceWingShape);
          for (const f of featherTips) {
            strokeAndFillSticker(ctx, (c) => traceFeatherBlade(c, f.b, f.t, f.hw));
          }
        },
        fill(ctx) {
          const baseGrad = getPlumageGrad(ctx);
          // Single unified wingtip shading gradient shared by main wing AND flight feathers (zero seam!)
          const tipShade = ctx.createLinearGradient(sh2.x, sh2.y, tip2.x, tip2.y);
          tipShade.addColorStop(0, 'rgba(7,18,62,0)');
          tipShade.addColorStop(0.45, 'rgba(7,18,62,0.12)');
          tipShade.addColorStop(1, 'rgba(7,18,62,0.50)');

          // Primary flight feather blades share exact same wing gradient -> seamless junction
          for (const f of featherTips) {
            traceFeatherBlade(ctx, f.b, f.t, f.hw);
            ctx.fillStyle = baseGrad;
            ctx.fill();
            ctx.fillStyle = tipShade;
            ctx.fill();
          }

          // Main wing surface shares EXACT unified plumage gradient -> ZERO shoulder seam!
          traceWingShape(ctx);
          ctx.fillStyle = baseGrad;
          ctx.fill();

          // Deep indigo wingtip & flight-feather shading (direct shape fill — never clips!)
          traceWingShape(ctx);
          ctx.fillStyle = tipShade;
          ctx.fill();

          // Clean sticker-style wing readability on near folded wing (edge rim + subtle covert contour)
          if (relDepth >= 0 && w.fold > 0.35) {
            const rimAlpha = smoothstep(w.fold, 0.35, 0.9) * 0.42;
            const rimGrad = ctx.createLinearGradient(tIn2.x, tIn2.y, tip2.x, tip2.y);
            rimGrad.addColorStop(0, 'rgba(120,178,255,0)');
            rimGrad.addColorStop(0.32, `rgba(120,178,255,${rimAlpha})`);
            rimGrad.addColorStop(1, `rgba(120,178,255,${rimAlpha * 0.55})`);
            ctx.beginPath();
            ctx.moveTo(mix(sh2.x, tIn2.x, 0.48), mix(sh2.y, tIn2.y, 0.48));
            ctx.quadraticCurveTo(tMid2.x, tMid2.y, tOut2.x, tOut2.y);
            ctx.lineTo(tip2.x, tip2.y);
            ctx.strokeStyle = rimGrad;
            ctx.lineWidth = 1.5;
            ctx.lineCap = 'round';
            ctx.stroke();

            // Subtle dark-indigo inner fold separation line along covert edge
            ctx.beginPath();
            ctx.moveTo(mix(sh2.x, el2.x, 0.45), mix(sh2.y, el2.y, 0.45));
            ctx.quadraticCurveTo(mix(el2.x, tMid2.x, 0.52), mix(el2.y, tMid2.y, 0.52), mix(wr2.x, tOut2.x, 0.48), mix(wr2.y, tOut2.y, 0.48));
            ctx.strokeStyle = `rgba(7,18,62,${rimAlpha * 0.65})`;
            ctx.lineWidth = 1.25;
            ctx.lineCap = 'round';
            ctx.stroke();
          }
        },
      });
    };
    addWingPrim(skel.wingL);
    addWingPrim(skel.wingR);

    // --- E. Anatomical Hyacinth Macaw Head (Sloped brow, sleek elongated occiput, smooth nape) ---
    const mouthOpen = clamp((pose.mouth && pose.mouth.open) || 0, 0, 1);

    const skullCircles = [
      { p: skel.headPt(0, 4.4, 6.2), r: 6.4 },    // sloped brow flowing smoothly into upper beak
      { p: skel.headPt(0, 6.2, -1.5), r: 7.4 },   // sleek crown
      { p: skel.headPt(5.2, 2.4, 0.2), r: 6.6 },  // upper cheek L
      { p: skel.headPt(-5.2, 2.4, 0.2), r: 6.6 }, // upper cheek R
      { p: skel.headPt(0, 3.6, -8.8), r: 7.4 },   // elongated macaw occiput
      { p: skel.headPt(0, -4.5, -7.2), r: 7.8 },  // smooth nape into neck
      { p: skel.headPt(5.4, -2.2, 1.8), r: 7.0 }, // lower cheek L
      { p: skel.headPt(-5.4, -2.2, 1.8), r: 7.0 },// lower cheek R
      { p: skel.headPt(0, -6.2, 2.8), r: 6.8 },   // throat/chin
    ].map((s) => {
      const q = project(s.p);
      return { x: q.x, y: q.y, r: s.r };
    });
    const headHull = buildCircleHull(skullCircles, 12);
    const traceAnatomicalHead = (ctx) => traceSmoothClosed(ctx, headHull);

    const drawEyes = (ctx) => {
      const eyes = pose.eyes || { open: 1, lookX: 0, lookY: 0, happy: 0, dizzy: 0, phase: 0 };
      const open = clamp(eyes.open == null ? 1 : eyes.open, 0, 1);
      const happy = clamp(eyes.happy || 0, 0, 1);
      const dizzy = clamp(eyes.dizzy || 0, 0, 1);

      for (const side of [-1, 1]) {
        // Lateral parrot eye placement with crisp, signature golden-yellow eye ring
        const az = side * 0.94;
        const el = 0.16;
        const lx = sin(az) * cos(el);
        const ly = sin(el);
        const lz = cos(az) * cos(el);
        const normal = norm3(add3(add3(add3(V3(0, 0, 0), skel.hx, lx), skel.hy, ly), skel.hz, lz));
        const vis = normal.z * CE + normal.y * SE;
        if (vis < 0.14) continue;

        const eyePos3 = skel.headPt(lx * 10.8, ly * 9.6 + 1.6, lz * 11.4);
        const e2 = project(eyePos3);
        const foreshorten = clamp(sqrt(vis), 0.36, 1);
        const ringR = 4.35;

        ctx.save();
        ctx.translate(e2.x, e2.y);

        ctx.beginPath();
        ctx.ellipse(0, 0, ringR * foreshorten * 1.05, ringR * 0.88, 0, 0, TAU);
        ctx.fillStyle = COLORS.yellow;
        ctx.fill();

        if (dizzy > 0.25) {
          const ph = (eyes.phase || 0) * TAU;
          ctx.strokeStyle = COLORS.eye;
          ctx.lineWidth = 1.4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let i = 0; i <= 18; i++) {
            const t = i / 18;
            const a = ph + t * TAU * 1.6 * side;
            const r = t * 2.65;
            const px = cos(a) * r * foreshorten;
            const py = sin(a) * r;
            if (i) ctx.lineTo(px, py);
            else ctx.moveTo(px, py);
          }
          ctx.stroke();
        } else if (happy > 0.35 || open < 0.22) {
          ctx.strokeStyle = COLORS.eye;
          ctx.lineWidth = 1.75;
          ctx.lineCap = 'round';
          ctx.beginPath();
          const w = 2.5 * foreshorten;
          if (happy > 0.35) {
            ctx.moveTo(-w, 0.7);
            ctx.quadraticCurveTo(0, -2.1, w, 0.7);
          } else {
            ctx.moveTo(-w, 0);
            ctx.quadraticCurveTo(0, 1.3, w, 0);
          }
          ctx.stroke();
        } else {
          const er = 2.65;
          const pinRaw = max(
            eyes.pin || 0,
            (pose.fx && pose.fx.meow) || 0,
            pose.mouth && pose.mouth.open > 0.35 ? (pose.mouth.open - 0.35) * 1.15 : 0
          );
          const pin = clamp(pinRaw, 0, 1);
          const lookOx = clamp((eyes.lookX || 0) * 0.9, -0.9, 0.9) * foreshorten;
          const lookOy = clamp((eyes.lookY || 0) * 0.9, -0.85, 0.85);
          const openY = max(0.18, open);

          if (pin > 0.08) {
            // Subtle warm-amber iris ring revealed during parrot eye pinning
            ctx.beginPath();
            ctx.ellipse(lookOx, lookOy, er * foreshorten, er * openY, 0, 0, TAU);
            ctx.fillStyle = '#524432';
            ctx.fill();
          }

          const pr = mix(er, 1.48, pin);
          ctx.beginPath();
          ctx.ellipse(lookOx, lookOy, pr * foreshorten, pr * openY, 0, 0, TAU);
          ctx.fillStyle = COLORS.eye;
          ctx.fill();

          if (open > 0.45) {
            const hlR = mix(0.92, 0.64, pin) * clamp(foreshorten, 0.65, 1);
            ctx.beginPath();
            ctx.arc(lookOx - 0.62 * foreshorten, lookOy - 0.72, hlR, 0, TAU);
            ctx.fillStyle = '#FFFFFF';
            ctx.fill();
          }
        }
        ctx.restore();
      }
    };

    prims.push({
      depth: head2.depth,
      outline(ctx) {
        strokeAndFillSticker(ctx, traceAnatomicalHead);
      },
      fill(ctx) {
        const baseGrad = getPlumageGrad(ctx);
        traceAnatomicalHead(ctx);
        ctx.fillStyle = baseGrad;
        ctx.fill();

        // Luminous crown highlight (direct shape fill — zero clipping risk)
        const crownHi = project(skel.headPt(0, 7.6, 0.5));
        const rimGrad = ctx.createRadialGradient(
          crownHi.x, crownHi.y - 2.0, 1.5,
          crownHi.x, crownHi.y, 12.0
        );
        rimGrad.addColorStop(0, 'rgba(120,175,255,0.34)');
        rimGrad.addColorStop(1, 'rgba(120,175,255,0)');
        traceAnatomicalHead(ctx);
        ctx.fillStyle = rimGrad;
        ctx.fill();

        drawEyes(ctx);
      },
    });

    // --- F. Life-Accurate Hyacinth Macaw Hooked Beak (Tighter reach, steep downward arch, crisp smile rim) ---
    const bTopBase = project(skel.headPt(0, 6.6, 8.8));
    const bCenterBase = project(skel.headPt(0, -1.4, 8.8));
    const bBridge = project(skel.headPt(0, 4.8, 13.8));
    const bHookMid = project(skel.headPt(0, -1.2, 16.6));
    const bTip = project(skel.headPt(0, -10.4, 14.0));
    const bInner = project(skel.headPt(0, -3.4, 11.4));
    const bCheekL = project(skel.headPt(4.4, 0.2, 9.6));
    const bCheekR = project(skel.headPt(-4.4, 0.2, 9.6));
    const bSideMidL = project(skel.headPt(3.0, 1.8, 12.6));
    const bSideMidR = project(skel.headPt(-3.0, 1.8, 12.6));

    // Smooth front-view taper (only widens near yaw ≈ 0 so profile/3/4 keeps a crisp concave hook)
    const frontVis = smoothstep(0.62 - abs(skel.hz.x), 0, 0.42) * smoothstep(skel.hz.z, 0.25, 0.68);
    const bHookL = project(skel.headPt(1.9 * frontVis, -2.4, 15.0));
    const bHookR = project(skel.headPt(-1.9 * frontVis, -2.4, 15.0));

    const jawDrop = mouthOpen * 5.8;
    const jBaseL = project(skel.headPt(3.9, -2.8, 9.2));
    const jBaseR = project(skel.headPt(-3.9, -2.8, 9.2));
    const jMid = project(skel.headPt(0, -6.8 - jawDrop * 0.7, 11.6 - jawDrop * 0.2));
    const jTip = project(skel.headPt(0, -4.4 - jawDrop, 13.6 - jawDrop * 0.35));

    // Narrow, signature Hyacinth Macaw golden-yellow "smile" ribbon hugging the lower mandible rim
    const yCornerL = project(skel.headPt(4.6, -1.5, 9.6));
    const yLowL = project(skel.headPt(4.2, -4.9 - jawDrop * 0.28, 10.2));
    const yChin = project(skel.headPt(0, -7.2 - jawDrop * 0.45, 11.4));
    const yLowR = project(skel.headPt(-4.2, -4.9 - jawDrop * 0.28, 10.2));
    const yCornerR = project(skel.headPt(-4.6, -1.5, 9.6));

    // Base cap strictly on upper-rear attachment (never webs across the concave underside of the hook)
    const upperBeakCapHull = convexHull2D([
      bTopBase, bCenterBase, bCheekL, bCheekR, bSideMidL, bSideMidR,
    ]);
    const traceUpperBeakCap = (ctx) => traceSmoothClosed(ctx, upperBeakCapHull);

    const traceUpperBeakHook = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(bTopBase.x, bTopBase.y);
      ctx.quadraticCurveTo(bBridge.x, bBridge.y, bHookMid.x, bHookMid.y);
      ctx.quadraticCurveTo(mix(bHookMid.x, bTip.x, 0.72), mix(bHookMid.y, bTip.y, 0.72), bTip.x, bTip.y);
      ctx.quadraticCurveTo(bInner.x, bInner.y, bCenterBase.x, bCenterBase.y);
      ctx.closePath();
    };

    const traceFrontBeakTaper = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(bSideMidL.x, bSideMidL.y);
      ctx.quadraticCurveTo(bHookL.x, bHookL.y, bTip.x, bTip.y);
      ctx.quadraticCurveTo(bHookR.x, bHookR.y, bSideMidR.x, bSideMidR.y);
      ctx.closePath();
    };

    const lowerBeakHull = convexHull2D([jBaseL, jBaseR, bCenterBase, jMid, jTip]);
    const traceLowerBeak = (ctx) => traceSmoothClosed(ctx, lowerBeakHull);

    const traceYellowSmile = (ctx) => {
      ctx.beginPath();
      ctx.moveTo(yCornerL.x, yCornerL.y);
      ctx.quadraticCurveTo(yLowL.x, yLowL.y, yChin.x, yChin.y);
      ctx.quadraticCurveTo(yLowR.x, yLowR.y, yCornerR.x, yCornerR.y);
    };

    const beakDepth = project(skel.headPt(0, -0.5, 12.6)).depth;

    prims.push({
      depth: beakDepth,
      outline(ctx) {
        strokeOnlySticker(ctx, traceYellowSmile, 3.2);
        strokeAndFillSticker(ctx, traceLowerBeak);
        strokeAndFillSticker(ctx, traceUpperBeakCap);
        strokeAndFillSticker(ctx, traceUpperBeakHook);
        if (frontVis > 0.05) strokeAndFillSticker(ctx, traceFrontBeakTaper);
      },
      fill(ctx) {
        // Open mouth interior (warm crimson tongue/throat)
        if (mouthOpen > 0.06) {
          const mouthHull = convexHull2D([jBaseL, jBaseR, bInner, jTip]);
          traceSmoothClosed(ctx, mouthHull);
          ctx.fillStyle = COLORS.mouth;
          ctx.fill();
        }

        // Crisp golden-yellow bare skin "smile" rim hugging the lower mandible
        ctx.save();
        traceYellowSmile(ctx);
        ctx.strokeStyle = COLORS.yellow;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();

        // Compact charcoal-black lower mandible tucked under upper hook
        traceLowerBeak(ctx);
        ctx.fillStyle = COLORS.beakDark;
        ctx.fill();

        // Steep curved charcoal-black upper beak
        const bGrad = ctx.createLinearGradient(bTopBase.x, bTopBase.y, bTip.x, bTip.y);
        bGrad.addColorStop(0, '#2C3242');
        bGrad.addColorStop(0.55, COLORS.beak);
        bGrad.addColorStop(1, COLORS.beakDark);

        traceUpperBeakCap(ctx);
        ctx.fillStyle = bGrad;
        ctx.fill();
        if (frontVis > 0.05) {
          traceFrontBeakTaper(ctx);
          ctx.fillStyle = bGrad;
          ctx.fill();
        }
        traceUpperBeakHook(ctx);
        ctx.fillStyle = bGrad;
        ctx.fill();

        // Subtle sunlit ridge highlight along upper beak arch
        ctx.beginPath();
        ctx.moveTo(mix(bTopBase.x, bBridge.x, 0.22), mix(bTopBase.y, bBridge.y, 0.22) + 0.9);
        ctx.quadraticCurveTo(
          mix(bBridge.x, bHookMid.x, 0.48),
          mix(bBridge.y, bHookMid.y, 0.48) + 0.6,
          mix(bHookMid.x, bTip.x, 0.36),
          mix(bHookMid.y, bTip.y, 0.36)
        );
        ctx.strokeStyle = 'rgba(115,128,158,0.58)';
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.stroke();
      },
    });

    prims.sort((a, b) => a.depth - b.depth);
    return prims;
  }

  // =========================================================================
  // 4. Loading Spinner & Holiday Accessories (Macaw-Fitted)
  // =========================================================================
  function drawSpinner(ctx, skel, pose) {
    const sp = pose.spinner;
    if (!sp || (sp.alpha || 0) < 0.02) return;
    const crown = project(skel.headPt(0, 19.5, -1.0));
    const phase = (sp.phase || 0) * TAU;
    const nSpokes = 8;

    ctx.save();
    ctx.globalAlpha = clamp(sp.alpha, 0, 1);
    ctx.lineCap = 'round';
    for (let i = 0; i < nSpokes; i++) {
      const a = phase + (i / nSpokes) * TAU;
      const u = i / (nSpokes - 1);
      const r0 = DIM.spinR * 0.48;
      const r1 = DIM.spinR + DIM.spokeL * 0.55;
      const x0 = crown.x + cos(a) * r0;
      const y0 = crown.y + sin(a) * r0 * 0.85;
      const x1 = crown.x + cos(a) * r1;
      const y1 = crown.y + sin(a) * r1 * 0.85;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = DIM.spokeW + 2.4;
      ctx.stroke();

      const c0 = COLORS.spin[0];
      const c1 = COLORS.spin[1];
      const cr = Math.round(mix(c1[0], c0[0], u));
      const cg = Math.round(mix(c1[1], c0[1], u));
      const cb = Math.round(mix(c1[2], c0[2], u));
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = `rgb(${cr},${cg},${cb})`;
      ctx.lineWidth = DIM.spokeW;
      ctx.stroke();
    }
    ctx.restore();
  }

  function stepSpring2D(st, wx, wy, dt, stiffness, damping, maxOff, impulseGain) {
    if (!st || st.px == null || !(dt > 0)) {
      if (st) { st.px = wx; st.py = wy; }
      return;
    }
    const cdt = min(dt, 0.05);
    const dvx = (wx - st.px) / cdt;
    const dvy = (wy - st.py) / cdt;
    st.px = wx;
    st.py = wy;
    st.vx -= clamp(dvx, -1100, 1100) * impulseGain * cdt;
    st.vy -= clamp(dvy, -1100, 1100) * impulseGain * cdt;
    const fx = -stiffness * st.ox - damping * st.vx;
    const fy = -stiffness * st.oy - damping * st.vy;
    st.vx += fx * cdt;
    st.vy += fy * cdt;
    st.ox += st.vx * cdt;
    st.oy += st.vy * cdt;
    const len = hypot(st.ox, st.oy);
    if (len > maxOff) {
      const k = maxOff / len;
      st.ox *= k; st.oy *= k;
      st.vx *= 0.65; st.vy *= 0.65;
    }
  }

  function drawMacawAccessories(ctx, skel, opts, layer) {
    const acc = opts.accessories;
    if (!acc) return;
    const hState = opts.holidayState || null;
    const dt = opts.dt || 0;

    // 1. Festive Scarf around macaw neck
    if (acc.festiveScarf) {
      const neck2 = project(skel.neck);
      const collarL = project(add3(skel.neck, skel.bodyRight, 10.2));
      const collarR = project(add3(skel.neck, skel.bodyRight, -10.2));
      const collarF = project(add3(add3(skel.neck, skel.bodyFwd, 9.5), skel.bodyUp, -3.2));
      const frontVisible = skel.bodyFwd.z > -0.2;

      if (hState && layer === 'front') {
        stepSpring2D(hState.scarf, (opts.x || 0) + neck2.x, (opts.y || 0) + neck2.y, dt, 130, 12, 14, 0.08);
      }
      const ox = hState ? hState.scarf.ox : 0;
      const oy = hState ? hState.scarf.oy : 0;

      if (layer === 'front') {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Scarf wrap band
        const traceBand = () => {
          ctx.beginPath();
          ctx.moveTo(collarL.x, collarL.y);
          ctx.quadraticCurveTo(collarF.x, collarF.y + 3, collarR.x, collarR.y);
        };
        traceBand();
        ctx.strokeStyle = COLORS.sticker;
        ctx.lineWidth = 10.5;
        ctx.stroke();
        traceBand();
        ctx.strokeStyle = '#D62828';
        ctx.lineWidth = 6.2;
        ctx.stroke();

        // Trailing scarf tail + golden jingle bell
        if (frontVisible) {
          const tailEndX = collarF.x + 7 + ox * 0.8;
          const tailEndY = collarF.y + 15 + oy * 0.6;
          ctx.beginPath();
          ctx.moveTo(collarF.x, collarF.y + 2);
          ctx.quadraticCurveTo(collarF.x + 5 + ox * 0.4, collarF.y + 9, tailEndX, tailEndY);
          ctx.strokeStyle = COLORS.sticker;
          ctx.lineWidth = 9.0;
          ctx.stroke();
          ctx.strokeStyle = '#D62828';
          ctx.lineWidth = 5.0;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(collarF.x, collarF.y + 4, 4.4, 0, TAU);
          ctx.fillStyle = COLORS.sticker;
          ctx.fill();
          ctx.beginPath();
          ctx.arc(collarF.x, collarF.y + 4, 2.8, 0, TAU);
          ctx.fillStyle = COLORS.yellow;
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 2. Reindeer Antlers on macaw crown
    if (acc.reindeerAntlers && layer === 'front') {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const side of [-1, 1]) {
        const b = project(skel.headPt(side * 4.6, 9.8, -1.8));
        const m = project(skel.headPt(side * 10.8, 20.0, -2.5));
        const t = project(skel.headPt(side * 15.0, 28.0, -2.0));
        const br = project(skel.headPt(side * 6.8, 23.5, 1.0));
        const trace = () => {
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(m.x, m.y);
          ctx.lineTo(t.x, t.y);
          ctx.moveTo(m.x, m.y);
          ctx.lineTo(br.x, br.y);
        };
        trace();
        ctx.strokeStyle = COLORS.sticker;
        ctx.lineWidth = 7.4;
        ctx.stroke();
        trace();
        ctx.strokeStyle = '#7A4B2A';
        ctx.lineWidth = 3.6;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Santa Hat on macaw crown
    if (acc.santaHat && layer === 'front') {
      const brimL = project(skel.headPt(8.2, 8.2, -0.5));
      const brimR = project(skel.headPt(-8.2, 8.2, -0.5));
      const brimMid = project(skel.headPt(0, 10.2, 4.5));
      const crownTop = project(skel.headPt(0, 24.5, -4.5));

      if (hState) {
        stepSpring2D(hState.hat, (opts.x || 0) + crownTop.x, (opts.y || 0) + crownTop.y, dt, 150, 11, 13, 0.085);
      }
      const ox = hState ? hState.hat.ox : 0;
      const oy = hState ? hState.hat.oy : 0;
      const pomX = crownTop.x + 11.5 + ox;
      const pomY = crownTop.y + 4.5 + oy;

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      const traceCone = () => {
        ctx.beginPath();
        ctx.moveTo(brimL.x, brimL.y);
        ctx.quadraticCurveTo(crownTop.x - 4, crownTop.y - 4, pomX, pomY);
        ctx.quadraticCurveTo(crownTop.x + 4, crownTop.y + 4, brimR.x, brimR.y);
        ctx.quadraticCurveTo(brimMid.x, brimMid.y, brimL.x, brimL.y);
        ctx.closePath();
      };

      // Sticker outline
      traceCone();
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 5.8;
      ctx.stroke();

      // Crimson cone
      traceCone();
      ctx.fillStyle = '#D62828';
      ctx.fill();

      // White brim cuff
      ctx.beginPath();
      ctx.moveTo(brimL.x, brimL.y);
      ctx.quadraticCurveTo(brimMid.x, brimMid.y, brimR.x, brimR.y);
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 10.2;
      ctx.stroke();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 6.2;
      ctx.stroke();

      // Fluffy pompom
      ctx.beginPath();
      ctx.arc(pomX, pomY, 6.2, 0, TAU);
      ctx.fillStyle = COLORS.sticker;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(pomX, pomY, 4.2, 0, TAU);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();
    }
  }

  // =========================================================================
  // 5. Debug Bones Overlay
  // =========================================================================
  function drawBonesOverlay(ctx, skel, scale) {
    const inv = 1 / scale;
    const drawChain = (pts, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = max(1.1, 1.4 * inv);
      ctx.beginPath();
      pts.forEach((pt, i) => {
        const p2 = project(pt);
        if (i) ctx.lineTo(p2.x, p2.y);
        else ctx.moveTo(p2.x, p2.y);
      });
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      pts.forEach((pt) => {
        const p2 = project(pt);
        ctx.beginPath();
        ctx.arc(p2.x, p2.y, max(1.15, 1.5 * inv), 0, TAU);
        ctx.fill();
        ctx.lineWidth = max(0.5, 0.7 * inv);
        ctx.stroke();
      });
    };
    ctx.lineCap = ctx.lineJoin = 'round';
    drawChain([skel.pelvis, skel.chest, skel.neck, skel.head, skel.beakTip], '#f5c52c');
    drawChain([skel.chest, skel.wingL.shoulder, skel.wingL.elbow, skel.wingL.wrist, skel.wingL.tip], '#33b5e5');
    drawChain([skel.chest, skel.wingR.shoulder, skel.wingR.elbow, skel.wingR.wrist, skel.wingR.tip], '#ff5d73');
    drawChain([skel.pelvis, skel.legFL.hip, skel.legFL.knee, skel.legFL.paw, skel.legFL.toe], '#5fd38d');
    drawChain([skel.pelvis, skel.legFR.hip, skel.legFR.knee, skel.legFR.paw, skel.legFR.toe], '#ffa94d');
    drawChain([skel.pelvis].concat(skel.tail), '#b07cff');
  }

  // =========================================================================
  // 6. Main Draw Entry Point
  // =========================================================================
  function drawMacaw(ctx, pose, options) {
    const opts = options || {};
    const scale = opts.scale || 1;
    const skel = solveSkeleton(pose);
    const prims = buildPrimitives(skel, pose);
    const drawFxFn = global.CatRig && global.CatRig.drawFx;

    ctx.save();
    ctx.translate(opts.x || 0, opts.y || 0);
    ctx.scale(scale, scale);

    if (opts.shadow !== false) drawGroundShadow(ctx, pose);
    if (opts.fx !== false && drawFxFn) {
      drawFxFn(ctx, pose, { layer: 'back', bubbleWord: 'CHIRP' }, skel);
    }
    if (opts.accessories) drawMacawAccessories(ctx, skel, opts, 'back');

    // Pass 1: Unified crisp #F6F6F3 sticker outline
    if (opts.outline !== false) {
      for (const p of prims) p.outline(ctx);
    }

    // Pass 2: Z-sorted colored feather & beak layers
    for (const p of prims) p.fill(ctx);

    drawSpinner(ctx, skel, pose);
    if (opts.accessories) drawMacawAccessories(ctx, skel, opts, 'front');

    if (opts.fx !== false && drawFxFn) {
      drawFxFn(
        ctx,
        pose,
        {
          layer: 'front',
          bubbleWord: 'CHIRP',
          view: opts.view && [
            (opts.view[0] - (opts.x || 0)) / scale,
            (opts.view[1] - (opts.y || 0)) / scale,
            (opts.view[2] - (opts.x || 0)) / scale,
            (opts.view[3] - (opts.y || 0)) / scale,
          ],
        },
        skel
      );
    }

    if (opts.debug) drawBonesOverlay(ctx, skel, scale);
    ctx.restore();
    return skel;
  }

  global.MacawRig = {
    solve: solveSkeleton,
    draw: drawMacaw,
    project,
    DIM,
    COLORS,
    ELEVATION,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
