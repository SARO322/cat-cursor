/**
 * CatCursor 2D Sticker Rig over 3D Analytical IK Skeleton (Black Cat Edition)
 *
 * Modules exposed on globalThis / window:
 * - CatPose: Hierarchical 3D pose dictionary + angle-aware interpolation.
 * - CatRig:  22° isometric projection, 2-bone analytical leg IK, 12-segment
 *            floor-aware tail, metaball SDF + Marching Squares + Chaikin
 *            quadratic curves, crisp #F6F6F3 sticker outline, #050505 fur,
 *            3D depth-occlusion #414141 rim highlights, #EAB73C golden eyes,
 *            hand-drawn boil FX, and color-coded bone debug overlay.
 */
(function (global) {
  'use strict';

  // =========================================================================
  // 1. CatPose
  // =========================================================================
  const DEG = Math.PI / 180;

  function restPose() {
    return {
      root: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, pivotY: 0, squash: 1 },
      pelvis: { x: 0, y: 25, z: -15, roll: 0 },
      chest: { x: 0, y: 27, z: 13, roll: 0 },
      head: { x: 0, y: 50, z: 22, yaw: 0, pitch: 0, roll: 0 },
      earL: { pitch: 0, splay: 0 },
      earR: { pitch: 0, splay: 0 },
      legFL: { x: 10, y: 0, z: 17, curl: 0 },
      legFR: { x: -10, y: 0, z: 17, curl: 0 },
      legBL: { x: 10, y: 0, z: -17, curl: 0 },
      legBR: { x: -10, y: 0, z: -17, curl: 0 },
      tail: { lift: 35 * DEG, side: 0, curlUp: 40 * DEG, curlSide: 0, wave: 0, phase: 0, ground: 1, fan: 0 },
      wingL: { flap: 0, spread: 0, fold: 1, sweep: 0 },
      wingR: { flap: 0, spread: 0, fold: 1, sweep: 0 },
      fluff: { amount: 0 },
      eyes: { open: 1, lookX: 0, lookY: 0, happy: 0, dizzy: 0, phase: 0 },
      mouth: { open: 0 },
      spinner: { alpha: 0, phase: 0 },
      shadow: { alpha: 1, scale: 1 },
      fx: { zzz: 0, hearts: 0, stars: 0, impactL: 0, impactR: 0, purr: 0, meow: 0, loud: 1, boil: 0, phase: 0 },
    };
  }

  const ANGLE_KEYS = new Set(['root.yaw', 'root.roll', 'root.pitch', 'head.yaw', 'tail.phase']);

  function wrapAngle(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  function mergePose(target, patch) {
    if (!patch) return target;
    for (const group in patch) {
      if (target[group]) Object.assign(target[group], patch[group]);
    }
    return target;
  }

  function makePose(patch) {
    return mergePose(restPose(), patch || {});
  }

  function lerpPose(a, b, t) {
    const out = {};
    for (const group in a) {
      out[group] = {};
      for (const key in a[group]) {
        const va = a[group][key];
        const vb = b[group][key];
        out[group][key] = ANGLE_KEYS.has(group + '.' + key)
          ? va + wrapAngle(vb - va) * t
          : va + (vb - va) * t;
      }
    }
    return out;
  }

  const CatPose = {
    rest: restPose,
    make: makePose,
    merge: mergePose,
    lerp: lerpPose,
    wrap: wrapAngle,
    DEG,
  };

  global.CatPose = CatPose;

  // =========================================================================
  // 2. CatRig (Black Cat Only)
  // =========================================================================
  const { sin, cos, sqrt, abs, min, max, PI, hypot, atan2 } = Math;
  const TAU = PI * 2;

  const ELEV_DEG = 22;
  const ELEVATION = ELEV_DEG * DEG;
  const SE = sin(ELEVATION);
  const CE = cos(ELEVATION);
  const HEAD_SCALE = 0.8;
  const HEAD_PULL = 0.85;

  const COLORS = {
    ink: '#050505',
    sticker: '#F6F6F3',
    rim: '#414141',
    amber: '#EAB73C',
    grey: '#8d8d8d',
    shadow: '0,0,0',
  };

  const DIM = {
    skull: [26, 20, 21.5],
    thigh: 11.5,
    shin: 11,
    upper: 10.5,
    fore: 10.5,
    tailN: 12,
    tailLen: 52,
    tailR0: 4.5,
    tailR1: 1.7,
    outline: 3.1,
    eyeAz: 0.485,
    eyeEl: 0.12,
    eyeR: 5.6,
    eyeW: 1.5,
    spinEl: 0.99,
    spinR: 7.4,
    spokeL: 5.4,
    spokeW: 3.5,
  };

  const BLACK_COAT = {
    label: 'Black cat',
    fur: COLORS.ink,
    rim: COLORS.rim,
    eye: COLORS.amber,
    lid: COLORS.amber,
    pupil: null,
    spin: [[255, 255, 255], [62, 62, 62]],
    mouth: '#A32A38',
  };

  const COATS = {
    black: BLACK_COAT,
  };

  const BODY_PROFILE = {
    pelvis: [14.8, 19],
    mid: [14.4, 19],
    chest: [14.6, 16.4],
    neck: [10.6, 12.6],
    front: [7.4, 6.4],
    back: [[8.6, 12], [7.2, 9.5]],
    paw: 5.1,
    foot: [4.5, 7, 5.2],
  };

  const EAR_MELT = 2;

  // --- Math & 3D Vector Utilities ---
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
  const bezier3 = (a, b, c, t) => {
    const u = 1 - t;
    const u2 = u * u;
    const m = 2 * u * t;
    const t2 = t * t;
    return V3(a.x * u2 + b.x * m + c.x * t2, a.y * u2 + b.y * m + c.y * t2, a.z * u2 + b.z * m + c.z * t2);
  };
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
      const stretch = min(dist / maxReach, 1.7);
      l1 *= stretch;
      l2 *= stretch;
      if (dist > maxReach * 1.7) {
        end = add3(hip, diff, (maxReach * 1.7) / dist);
        diff = sub3(end, hip);
        dist = maxReach * 1.7;
      }
    }

    const dir = norm3(diff, V3(0, -1, 0));
    const effDist = max(dist, abs(l1 - l2) + 0.5);
    let perp = add3(bendHint, dir, -dot3(bendHint, dir));
    if (len3(perp) < 0.05) perp = add3(V3(0, 1, 0), dir, -dir.y);
    perp = norm3(perp, V3(0, 1, 0));

    const along = clamp((l1 * l1 - l2 * l2 + effDist * effDist) / (2 * effDist), -l1, l1);
    const out = sqrt(max(0, l1 * l1 - along * along));
    return {
      knee: add3(add3(hip, dir, along), perp, out),
      paw: end,
    };
  }

  // Ear geometry
  const EAR_SPEC = { tipX: 15.5, tipY: 41, tipZ: -2.5, H: 25 };
  const earCurve = (d, amp, p) => amp * Math.pow(1 - Math.pow(1 - min(d / 34, 1), p), 0.86);
  const earProfile = (d) => ({
    o: 1 + earCurve(d, 10.4, 1.9),
    i: 1 + earCurve(d, 12.5, 1.6),
    th: 1 + earCurve(d, 9.5, 1.5),
  });

  function sampleEarSlice(side, earPose, distFromTip) {
    const prof = earProfile(distFromTip);
    const weight = smoothstep(-distFromTip, -34, -10);
    const lx = EAR_SPEC.tipX + (prof.o - prof.i) / 2;
    const ly = EAR_SPEC.tipY - distFromTip;
    const lz = EAR_SPEC.tipZ + 0.06 * distFromTip;

    const pivX = 15, pivY = 13, pivZ = -2;
    const pitchA = -(earPose.pitch || 0) * weight;
    const splayA = -(earPose.splay || 0) * weight;

    let dx = lx - pivX;
    let dy = ly - pivY;
    let dz = lz - pivZ;
    let tmp;

    tmp = dy * cos(pitchA) - dz * sin(pitchA);
    dz = dy * sin(pitchA) + dz * cos(pitchA);
    dy = tmp;

    tmp = dx * cos(splayA) - dy * sin(splayA);
    dy = dx * sin(splayA) + dy * cos(splayA);
    dx = tmp;

    return {
      x: side * (pivX + dx),
      y: pivY + dy,
      z: pivZ + dz,
      hw: (prof.o + prof.i) / 2,
      th: prof.th,
      a: pitchA,
      b: side * splayA,
    };
  }

  function solveSkeleton(pose) {
    const F = makeRootFrame(pose.root);
    const pel = V3(pose.pelvis.x, pose.pelvis.y, pose.pelvis.z);
    const chs = V3(pose.chest.x, pose.chest.y, pose.chest.z);
    const spineVec = sub3(chs, pel);
    const spineDir = norm3(spineVec);
    const spineLen = len3(spineVec);
    const upright = smoothstep(spineDir.y, 0.05, 0.85);
    const fwd = norm3(V3(spineVec.x, 0, max(spineVec.z, -6) + 9 + 6 * upright));
    const right = V3(fwd.z, 0, -fwd.x);

    const placeShoulder = (origin, side, outX, downY, fwdZ, rollAngle) => {
      const cr = cos(rollAngle), sr = sin(rollAngle);
      const sx = side * outX;
      const sy = -downY;
      const rx = sx * cr - sy * sr;
      const ry = sx * sr + sy * cr;
      return add3(add3(V3(origin.x, origin.y + ry, origin.z), right, rx), fwd, fwdZ);
    };

    let backDir = V3(-fwd.x * upright, 1 - upright, -fwd.z * upright);
    backDir = norm3(add3(backDir, spineDir, -dot3(backDir, spineDir)), V3(0, 1, 0));

    const arch = clamp(1.5 + (28 - spineLen) * 0.35, -2, 7);
    const midSpine = add3(lerp3(pel, chs, 0.5), backDir, arch);
    const floorClearance = 8 - min(F.pt(pel).y - pose.root.y, F.pt(chs).y - pose.root.y);
    F.lift = max(0, floorClearance);

    // Head axes
    const hd = pose.head;
    const hcy = cos(hd.yaw), hsy = sin(hd.yaw);
    const hcp = cos(hd.pitch), hsp = sin(hd.pitch);
    const hcr = cos(hd.roll), hsr = sin(hd.roll);
    const rotHead = (x, y, z) => {
      const rx = x * hcr - y * hsr;
      const ry = x * hsr + y * hcr;
      const py = ry * hcp - z * hsp;
      const pz = ry * hsp + z * hcp;
      return V3(rx * hcy + pz * hsy, py, -rx * hsy + pz * hcy);
    };

    const hx = F.vec(rotHead(HEAD_SCALE, 0, 0));
    const hy = F.vec(rotHead(0, HEAD_SCALE, 0));
    const hz = F.vec(rotHead(0, 0, HEAD_SCALE));
    const headCenter = F.pt(lerp3(chs, V3(hd.x, hd.y, hd.z), HEAD_PULL));
    const sk = DIM.skull;
    const minHeadY = hypot(hx.y * sk[0], hy.y * sk[1], hz.y * sk[2]);
    headCenter.y += max(0, minHeadY - (headCenter.y - pose.root.y));

    const headPoint = (lx, ly, lz) => V3(
      headCenter.x + hx.x * lx + hy.x * ly + hz.x * lz,
      headCenter.y + hx.y * 0 + (hx.y * lx + hy.y * ly + hz.y * lz),
      headCenter.z + hx.z * lx + hy.z * ly + hz.z * lz
    );

    // 4 Legs analytical IK
    const legs = {};
    const solveLeg = (name, side, isFront, legPose) => {
      const hipLocal = isFront
        ? placeShoulder(chs, side, 8.6, 5 + 1 * upright, 1 + 9.5 * upright, pose.chest.roll || 0)
        : placeShoulder(pel, side, 9.2 + 2 * upright, 5 - 4 * upright, 2.5 * upright, pose.pelvis.roll || 0);
      const liftAmt = smoothstep(legPose.y, 4, 16);
      const curlAmt = clamp(legPose.curl || 0, 0, 1);
      const restFootDir = norm3(add3(V3(0.1 * side, 0, 1), fwd, 0.6));
      const ankleTarget = V3(legPose.x, legPose.y + 4.6, legPose.z);
      const legRay = norm3(sub3(ankleTarget, hipLocal), V3(0, -1, 0));
      const bendCross = cross3(legRay, right);
      const kneeSign = isFront ? -1 : 1;
      const bendHint = add3(
        add3(
          V3(bendCross.x * kneeSign, bendCross.y * kneeSign, bendCross.z * kneeSign),
          isFront ? V3(0, 1, 0) : fwd,
          0.7 * kneeSign * Math.pow(dot3(legRay, right), 2)
        ),
        right,
        0.28 * side
      );
      const ik = isFront
        ? solveTwoBoneIK(hipLocal, ankleTarget, DIM.upper, DIM.fore, bendHint)
        : solveTwoBoneIK(hipLocal, ankleTarget, DIM.thigh, DIM.shin, bendHint);
      const shinDir = norm3(add3(norm3(sub3(ik.paw, ik.knee), V3(0, -1, 0)), fwd, isFront ? 0.9 : 0));
      let footDir = norm3(lerp3(restFootDir, shinDir, liftAmt * 0.85), restFootDir);
      footDir = norm3(lerp3(footDir, V3(0, -1, -0.25), curlAmt * 0.8), restFootDir);
      const footPos = add3(ik.paw, footDir, 1.8);
      footPos.y -= 0.2;

      legs[name] = {
        hip: F.pt(hipLocal),
        knee: F.pt(ik.knee),
        paw: F.pt(ik.paw),
        foot: F.pt(footPos),
        toe: F.pt(add3(footPos, footDir, 6.5)),
        dir: footDir,
        _side: side,
        _front: isFront,
        floor: F.pt(V3(legPose.x, legPose.y, legPose.z)),
      };
    };

    solveLeg('legFL', 1, true, pose.legFL);
    solveLeg('legFR', -1, true, pose.legFR);
    solveLeg('legBL', 1, false, pose.legBL);
    solveLeg('legBR', -1, false, pose.legBR);

    // 12-Segment Tail with Floor Contact
    const tl = pose.tail;
    const tailN = DIM.tailN;
    const segLen = DIM.tailLen / tailN;
    let tDir = V3(-fwd.x * cos(tl.lift), sin(tl.lift), -fwd.z * cos(tl.lift));
    let tUp = V3(fwd.x * sin(tl.lift), cos(tl.lift), fwd.z * sin(tl.lift));
    tDir = rotateAxis(tDir, V3(0, 1, 0), -tl.side);
    tUp = rotateAxis(tUp, V3(0, 1, 0), -tl.side);

    const tailBaseLocal = add3(add3(add3(pel, spineDir, -9 - 1 * upright), fwd, -3 - 7 * upright), backDir, 3 * (1 - upright));
    tDir = F.dir(tDir);
    tUp = F.dir(tUp);

    const tailPts = [F.pt(tailBaseLocal)];
    const floorY = pose.root.y;
    const groundK = clamp(tl.ground == null ? 1 : tl.ground, 0, 1);
    const tailRadius = (idx) => mix(DIM.tailR0, DIM.tailR1, Math.pow(idx / tailN, 0.9));

    if (groundK) {
      tailPts[0].y = max(tailPts[0].y, mix(tailPts[0].y, floorY + tailRadius(0), groundK));
    }

    let prevWave = 0;
    let horiz = { x: 0, z: 1 };
    {
      const hVec = F.dir(rotateAxis(V3(-fwd.x, 0, -fwd.z), V3(0, 1, 0), -tl.side));
      const hLen = hypot(hVec.x, hVec.z);
      horiz = hLen > 0.05 ? { x: hVec.x / hLen, z: hVec.z / hLen } : { x: 0, z: 1 };
    }

    for (let i = 1; i <= tailN; i++) {
      const sideVec = cross3(tUp, tDir);
      const frac = i / tailN;
      const waveVal = (tl.wave || 0) * sin((tl.phase || 0) - 3.6 * frac) * (0.15 + 0.85 * frac);
      const dSide = (tl.curlSide || 0) / tailN + (waveVal - prevWave);
      const dUp = (tl.curlUp || 0) / tailN;
      prevWave = waveVal;

      const bentSide = norm3(add3(tDir, sideVec, -Math.tan(clamp(dSide, -1.2, 1.2))));
      const bentFull = add3(V3(bentSide.x * cos(dUp), bentSide.y * cos(dUp), bentSide.z * cos(dUp)), tUp, sin(dUp));
      tUp = norm3(add3(tUp, bentSide, -sin(dUp) / max(0.2, cos(dUp))));
      tDir = norm3(bentFull);
      tUp = norm3(add3(tUp, tDir, -dot3(tUp, tDir)));

      const prevPt = tailPts[i - 1];
      let nextPt = add3(prevPt, tDir, segLen);
      const minFloorY = floorY + tailRadius(i);

      if (groundK && nextPt.y < minFloorY) {
        const rawNext = nextPt;
        const rawUp = tUp;
        const pen = min(1, (minFloorY - nextPt.y) / segLen);
        const clampedY = mix(nextPt.y, minFloorY, groundK);
        const dy = clamp(clampedY - prevPt.y, -segLen, segLen);
        const planarR = sqrt(max(0.05, segLen * segLen - dy * dy));
        const pushOut = max(0, 0.45 - (tDir.x * horiz.x + tDir.z * horiz.z));
        let px = tDir.x + horiz.x * pushOut;
        let pz = tDir.z + horiz.z * pushOut;
        const pLen = hypot(px, pz) || 1;
        px /= pLen;
        pz /= pLen;
        nextPt = V3(prevPt.x + px * planarR, clampedY, prevPt.z + pz * planarR);
        tDir = norm3(sub3(nextPt, prevPt));
        tUp = add3(tUp, V3(0, 1, 0), 3 * pen * groundK);
        tUp = norm3(add3(tUp, tDir, -dot3(tUp, tDir)), V3(0, 1, 0));
        if (groundK < 1) {
          nextPt = lerp3(rawNext, nextPt, groundK);
          tDir = norm3(sub3(nextPt, prevPt));
          tUp = lerp3(rawUp, tUp, groundK);
          tUp = norm3(add3(tUp, tDir, -dot3(tUp, tDir)), rawUp);
        }
      }

      const hMag = hypot(tDir.x, tDir.z);
      const hxNew = horiz.x * (1 - hMag) + tDir.x;
      const hzNew = horiz.z * (1 - hMag) + tDir.z;
      const hNorm = hypot(hxNew, hzNew) || 1;
      horiz = { x: hxNew / hNorm, z: hzNew / hNorm };
      tailPts.push(nextPt);
    }

    const neckCtlLocal = add3(chs, spineDir, 6);
    const neckPt = lerp3(F.pt(neckCtlLocal), headCenter, 0.45);
    const solveEarEnds = (side, earPose) => {
      const tip = sampleEarSlice(side, earPose, 0);
      const base = sampleEarSlice(side, earPose, EAR_SPEC.H);
      return {
        base: headPoint(base.x, base.y, base.z),
        tip: headPoint(tip.x, tip.y, tip.z),
      };
    };

    const skel = {
      root: V3(pose.root.x, pose.root.y, pose.root.z),
      pelvis: F.pt(pel),
      spine: F.pt(lerp3(lerp3(pel, chs, 0.5), midSpine, 0.5)),
      chest: F.pt(chs),
      neck: neckPt,
      head: headCenter,
      earL: solveEarEnds(1, pose.earL),
      earR: solveEarEnds(-1, pose.earR),
      legFL: legs.legFL,
      legFR: legs.legFR,
      legBL: legs.legBL,
      legBR: legs.legBR,
      tail: tailPts,
      headAxes: { x: hx, y: hy, z: hz },
    };

    skel.tail.forEach((pt, idx) => {
      skel['tail' + idx] = pt;
    });

    Object.defineProperty(skel, '_', {
      value: {
        F,
        mid: F.pt(midSpine),
        neckCtl: F.pt(neckCtlLocal),
        back: F.dir(backDir),
        up: upright,
        sl: spineLen,
        tr: tailRadius,
        hp: headPoint,
      },
      enumerable: false,
    });

    return skel;
  }

  // =========================================================================
  // 3. Projected Ellipsoid Metaball SDF + Marching Squares + 3D Rim Occlusion
  // =========================================================================
  const MAX_BLOBS = 150;
  const N_DIRS = 48;
  const dirCos = new Float64Array(N_DIRS);
  const dirSin = new Float64Array(N_DIRS);
  for (let i = 0; i < N_DIRS; i++) {
    dirCos[i] = cos((i / N_DIRS) * TAU);
    dirSin[i] = sin((i / N_DIRS) * TAU);
  }

  const bPart = new Uint8Array(MAX_BLOBS);
  const bWorldY = new Float64Array(MAX_BLOBS);
  const bCx = new Float64Array(MAX_BLOBS);
  const bCy = new Float64Array(MAX_BLOBS);
  const bDepth = new Float64Array(MAX_BLOBS);
  const bQxx = new Float64Array(MAX_BLOBS);
  const bQxy = new Float64Array(MAX_BLOBS);
  const bQyy = new Float64Array(MAX_BLOBS);
  const bQxz = new Float64Array(MAX_BLOBS);
  const bQyz = new Float64Array(MAX_BLOBS);
  const bInvXX = new Float64Array(MAX_BLOBS);
  const bInvXY = new Float64Array(MAX_BLOBS);
  const bInvYY = new Float64Array(MAX_BLOBS);
  const bDzX = new Float64Array(MAX_BLOBS);
  const bDzY = new Float64Array(MAX_BLOBS);
  const bDz0 = new Float64Array(MAX_BLOBS);
  const bBound2 = new Float64Array(MAX_BLOBS);
  const bAvgR = new Float64Array(MAX_BLOBS);

  // Shadow projection buffers
  const sCx = new Float64Array(MAX_BLOBS);
  const sCz = new Float64Array(MAX_BLOBS);
  const sQxx = new Float64Array(MAX_BLOBS);
  const sQxz = new Float64Array(MAX_BLOBS);
  const sQzz = new Float64Array(MAX_BLOBS);
  const sMinR = new Float64Array(MAX_BLOBS);

  const supX = new Float64Array(MAX_BLOBS * N_DIRS);
  const supY = new Float64Array(MAX_BLOBS * N_DIRS);
  const supH = new Float64Array(MAX_BLOBS * N_DIRS);
  const supTmp = new Float64Array(MAX_BLOBS * N_DIRS);

  const PART_BODY = 0;
  const PART_TAIL = 5;
  const PART_SKULL = 6;
  const PART_EARL = 7;
  const PART_EARR = 8;

  let blobCount = 0;
  let partChains = [];

  function pushBlob(part, center, cXX, cXY, cXZ, cYY, cYZ, cZZ, floorSquishY) {
    const idx = blobCount++;
    if (floorSquishY != null) {
      const ry = sqrt(cYY);
      const clearance = center.y - floorSquishY;
      if (clearance < ry) {
        const k = max(0.3, clearance / ry);
        const expand = Math.pow(k, -0.22);
        cXY *= k * expand;
        cYZ *= k * expand;
        cYY *= k * k;
        cXX *= expand * expand;
        cXZ *= expand * expand;
        cZZ *= expand * expand;
      }
    }

    bPart[idx] = part;
    bWorldY[idx] = center.y;
    bCx[idx] = center.x;
    bCy[idx] = center.z * SE - center.y * CE;
    bDepth[idx] = center.z * CE + center.y * SE;

    const qxx = cXX;
    const qxy = cXZ * SE - cXY * CE;
    const qyy = cZZ * SE * SE - 2 * cYZ * SE * CE + cYY * CE * CE;
    const qxz = cXZ * CE + cXY * SE;
    const qyz = cZZ * SE * CE + cYZ * (SE * SE - CE * CE) - cYY * SE * CE;
    const qzz = cZZ * CE * CE + 2 * cYZ * SE * CE + cYY * SE * SE;

    bQxx[idx] = qxx;
    bQxy[idx] = qxy;
    bQyy[idx] = qyy;
    bQxz[idx] = qxz;
    bQyz[idx] = qyz;

    const det = max(qxx * qyy - qxy * qxy, 1e-6);
    bInvXX[idx] = qyy / det;
    bInvXY[idx] = -qxy / det;
    bInvYY[idx] = qxx / det;
    bDzX[idx] = bInvXX[idx] * qxz + bInvXY[idx] * qyz;
    bDzY[idx] = bInvXY[idx] * qxz + bInvYY[idx] * qyz;
    bDz0[idx] = max(0, qzz - (bDzX[idx] * qxz + bDzY[idx] * qyz));
    bBound2[idx] = qxx + qyy;
    bAvgR[idx] = sqrt((qxx + qyy) / 2);

    // Ground shadow covariance
    const falloff = Math.exp(-max(0, center.y) / 34);
    const lx = 0.34 * falloff;
    const lz = 0.13 * falloff;
    const shift = 34 * (1 - falloff);
    sCx[idx] = center.x + 0.34 * shift;
    sCz[idx] = center.z + 0.13 * shift;
    sQxx[idx] = cXX + 2 * lx * cXY + lx * lx * cYY;
    sQxz[idx] = cXZ + lx * cYZ + lz * cXY + lx * lz * cYY;
    sQzz[idx] = cZZ + 2 * lz * cYZ + lz * lz * cYY;
    const mid = (sQxx[idx] + sQzz[idx]) / 2;
    const rad = hypot((sQxx[idx] - sQzz[idx]) / 2, sQxz[idx]);
    sMinR[idx] = sqrt(max(0, part >= PART_EARL ? mid + rad : mid - rad));

    return idx;
  }

  function buildBlobs(skel, pose, hiRes) {
    blobCount = 0;
    partChains = [];
    const meta = skel._;
    const F = meta.F;
    const up = meta.up;
    const floorY = pose.root.y;

    const ax = F.vec(V3(1, 0, 0));
    const ay = F.vec(V3(0, 1, 0));
    const az = F.vec(V3(0, 0, 1));
    const axes = [ax, ay, az];
    const metric = (k1, k2) => axes[0][k1] * axes[0][k2] + axes[1][k1] * axes[1][k2] + axes[2][k1] * axes[2][k2];
    const mCov = [metric('x', 'x'), metric('x', 'y'), metric('x', 'z'), metric('y', 'y'), metric('y', 'z'), metric('z', 'z')];

    const addSphere = (part, pt, r, floor) => {
      const r2 = r * r;
      return pushBlob(part, pt, mCov[0] * r2, mCov[1] * r2, mCov[2] * r2, mCov[3] * r2, mCov[4] * r2, mCov[5] * r2, floor);
    };
    const addChain = (part, startIdx, rimKind) => {
      partChains.push({ part, a: startIdx, b: blobCount - 1, rim: rimKind });
    };

    // Torso + Neck
    let start = blobCount;
    const plump = clamp(Math.pow(28 / max(meta.sl, 8), 0.25), 0.93, 1.13);
    const rPel = mix(BODY_PROFILE.pelvis[0], BODY_PROFILE.pelvis[1], up) * plump;
    const rMid = mix(BODY_PROFILE.mid[0], BODY_PROFILE.mid[1], up) * plump;
    const rChs = mix(BODY_PROFILE.chest[0], BODY_PROFILE.chest[1], up) * plump;
    const rNeck = mix(BODY_PROFILE.neck[0], BODY_PROFILE.neck[1], up);
    const nSpine = hiRes ? 10 : 5;
    const nNeck = hiRes ? 8 : 3;

    for (let i = 0; i <= nSpine; i++) {
      const t = i / nSpine;
      const r = (1 - t) * (1 - t) * rPel + 2 * t * (1 - t) * rMid + t * t * rChs;
      addSphere(PART_BODY, bezier3(skel.pelvis, meta.mid, skel.chest, t), r, floorY);
    }
    for (let i = 1; i <= nNeck; i++) {
      const t = i / nNeck;
      addSphere(PART_BODY, bezier3(skel.chest, meta.neckCtl, skel.head, t), mix(rChs, rNeck, sqrt(t)), floorY);
    }
    addChain(PART_BODY, start, 0);
    meta.chestAt = start + nSpine;

    // 4 Legs + Feet
    ['legFL', 'legFR', 'legBL', 'legBR'].forEach((name, idx) => {
      const leg = skel[name];
      const rootPt = lerp3(leg.hip, leg._front ? skel.chest : skel.pelvis, 0.22);
      start = blobCount;
      const ctl = V3(
        leg.knee.x * 1.7 - (leg.hip.x + leg.paw.x) * 0.35,
        leg.knee.y * 1.7 - (leg.hip.y + leg.paw.y) * 0.35,
        leg.knee.z * 1.7 - (leg.hip.z + leg.paw.z) * 0.35
      );
      const rTop = leg._front ? BODY_PROFILE.front[0] : mix(BODY_PROFILE.back[0][0], BODY_PROFILE.back[0][1], up);
      const rMidLeg = leg._front ? BODY_PROFILE.front[1] : mix(BODY_PROFILE.back[1][0], BODY_PROFILE.back[1][1], up);
      const rPaw = BODY_PROFILE.paw;
      const nLeg = hiRes ? 8 : 4;

      for (let i = 0; i <= nLeg; i++) {
        const t = i / nLeg;
        const r = (1 - t) * (1 - t) * rTop + 2 * t * (1 - t) * rMidLeg + t * t * rPaw;
        addSphere(1 + idx, bezier3(rootPt, ctl, leg.paw, t), r, floorY);
      }

      const fDir = F.vec(leg.dir);
      const fBase = BODY_PROFILE.foot[0] * BODY_PROFILE.foot[0];
      const fLen = BODY_PROFILE.foot[1] * BODY_PROFILE.foot[1] - fBase;
      const sideLat = norm3(cross3(V3(0, 1, 0), leg.dir), V3(1, 0, 0));
      const fSide = F.vec(sideLat);
      const fWid = BODY_PROFILE.foot[2] * BODY_PROFILE.foot[2] - fBase;

      pushBlob(
        1 + idx,
        leg.foot,
        mCov[0] * fBase + fDir.x * fDir.x * fLen + fSide.x * fSide.x * fWid,
        mCov[1] * fBase + fDir.x * fDir.y * fLen + fSide.x * fSide.y * fWid,
        mCov[2] * fBase + fDir.x * fDir.z * fLen + fSide.x * fSide.z * fWid,
        mCov[3] * fBase + fDir.y * fDir.y * fLen + fSide.y * fSide.y * fWid,
        mCov[4] * fBase + fDir.y * fDir.z * fLen + fSide.y * fSide.z * fWid,
        mCov[5] * fBase + fDir.z * fDir.z * fLen + fSide.z * fSide.z * fWid,
        floorY
      );
      addChain(1 + idx, start, 1);
    });

    // Tail (with Catmull-Rom subdivision at hiRes)
    start = blobCount;
    const tailN = DIM.tailN;
    for (let i = 0; i <= tailN; i++) {
      addSphere(PART_TAIL, skel.tail[i], meta.tr(i));
      if (hiRes && i < tailN) {
        const p0 = skel.tail[max(0, i - 1)];
        const p1 = skel.tail[i];
        const p2 = skel.tail[i + 1];
        const p3 = skel.tail[min(tailN, i + 2)];
        addSphere(
          PART_TAIL,
          V3(
            (9 * (p1.x + p2.x) - p0.x - p3.x) / 16,
            (9 * (p1.y + p2.y) - p0.y - p3.y) / 16,
            (9 * (p1.z + p2.z) - p0.z - p3.z) / 16
          ),
          meta.tr(i + 0.5)
        );
      }
    }
    addChain(PART_TAIL, start, 1);

    // Skull & Pointed Ears
    const hAx = skel.headAxes;
    const sk = DIM.skull;
    const addEllipsoid = (part, pt, ux, uy, uz, rx, ry, rz) => {
      const x2 = rx * rx, y2 = ry * ry, z2 = rz * rz;
      return pushBlob(
        part,
        pt,
        ux.x * ux.x * x2 + uy.x * uy.x * y2 + uz.x * uz.x * z2,
        ux.x * ux.y * x2 + uy.x * uy.y * y2 + uz.x * uz.y * z2,
        ux.x * ux.z * x2 + uy.x * uy.z * y2 + uz.x * uz.z * z2,
        ux.y * ux.y * x2 + uy.y * uy.y * y2 + uz.y * uz.y * z2,
        ux.y * ux.z * x2 + uy.y * uy.z * y2 + uz.y * uz.z * z2,
        ux.z * ux.z * x2 + uy.z * uy.z * y2 + uz.z * uz.z * z2
      );
    };

    start = blobCount;
    addEllipsoid(PART_SKULL, skel.head, hAx.x, hAx.y, hAx.z, sk[0], sk[1], sk[2]);
    addChain(PART_SKULL, start, 2);

    [
      [PART_EARL, 1, pose.earL],
      [PART_EARR, -1, pose.earR],
    ].forEach(([part, side, earPose]) => {
      start = blobCount;
      const nSlices = hiRes ? 12 : 6;
      for (let i = 0; i < nSlices; i++) {
        const u = i / (nSlices - 1);
        const d = EAR_SPEC.H * (0.4 * u + 0.6 * u * u);
        const sl = sampleEarSlice(side, earPose, d);
        const ca = cos(sl.a), sa = sin(sl.a);
        const cb = cos(sl.b), sb = sin(sl.b);
        const earAxis = (ex, ey, ez) => {
          const y1 = ey * ca - ez * sa;
          const z1 = ey * sa + ez * ca;
          const x2 = ex * cb - y1 * sb;
          const y2 = ex * sb + y1 * cb;
          return V3(
            hAx.x.x * x2 + hAx.y.x * y2 + hAx.z.x * z1,
            hAx.x.y * x2 + hAx.y.y * y2 + hAx.z.y * z1,
            hAx.x.z * x2 + hAx.y.z * y2 + hAx.z.z * z1
          );
        };
        addEllipsoid(part, meta.hp(sl.x, sl.y, sl.z), earAxis(1, 0, 0), earAxis(0, 1, 0), earAxis(0, 0, 1), sl.hw, 1 + 0.03 * d, sl.th);
      }
      addChain(part, start, 3);
      start = blobCount - 1;
      addEllipsoid(PART_SKULL, skel.head, hAx.x, hAx.y, hAx.z, sk[0] * 0.995, sk[1] * 0.995, sk[2] * 0.995);
      addChain(part, start, 0);
    });
  }

  function computeSupportPoints(step) {
    for (let i = 0; i < blobCount; i++) {
      const qxx = bQxx[i], qxy = bQxy[i], qyy = bQyy[i];
      const cx = bCx[i], cy = bCy[i];
      const base = i * N_DIRS;
      for (let d = 0; d < N_DIRS; d += step) {
        const dx = dirCos[d], dy = dirSin[d];
        const gx = qxx * dx + qxy * dy;
        const gy = qxy * dx + qyy * dy;
        const norm = sqrt(gx * dx + gy * dy);
        supX[base + d] = cx + gx / norm;
        supY[base + d] = cy + gy / norm;
        supH[base + d] = cx * dx + cy * dy + norm;
      }
    }
  }

  function depthAt(px, py, ignoreMask) {
    let best = -1e9;
    for (let i = 0; i < blobCount; i++) {
      if ((ignoreMask >> bPart[i]) & 1) continue;
      const dx = px - bCx[i];
      const dy = py - bCy[i];
      if (dx * dx + dy * dy > bBound2[i]) continue;
      const inside = 1 - (dx * dx * bInvXX[i] + 2 * dx * dy * bInvXY[i] + dy * dy * bInvYY[i]);
      if (inside <= 0) continue;
      const z = bDepth[i] + bDzX[i] * dx + bDzY[i] * dy + sqrt(inside * bDz0[i]);
      if (z > best) best = z;
    }
    return best;
  }

  function drawGroundShadow(ctx, pose, hiRes) {
    const alpha = clamp(pose.shadow.alpha, 0, 1) * 0.16;
    if (alpha <= 0.002) return;
    const scale = pose.shadow.scale == null ? 1 : pose.shadow.scale;
    const passes = hiRes ? 11 : 8;
    const rx = pose.root.x, rz = pose.root.z;
    const step = 4;

    ctx.save();
    ctx.transform(1, 0, 0, SE, 0, 0);
    for (let i = 0; i < blobCount; i++) {
      const base = i * N_DIRS;
      const cx = rx + (sCx[i] - rx) * scale;
      const cz = rz + (sCz[i] - rz) * scale;
      const qxx = sQxx[i] * scale * scale;
      const qxz = sQxz[i] * scale * scale;
      const qzz = sQzz[i] * scale * scale;
      for (let d = 0; d < N_DIRS; d += step) {
        const dx = dirCos[d], dz = dirSin[d];
        const gx = qxx * dx + qxz * dz;
        const gz = qxz * dx + qzz * dz;
        const norm = sqrt(gx * dx + gz * dz);
        supX[base + d] = cx + gx / norm;
        supY[base + d] = cz + gz / norm;
        supH[base + d] = cx * dx + cz * dz + norm;
        supTmp[base + d] = norm * 0.95;
      }
    }

    ctx.fillStyle = 'rgba(' + COLORS.shadow + ',' + (1 - Math.pow(1 - alpha, 1 / passes)).toFixed(5) + ')';
    for (let p = 0; p < passes; p++) {
      const pad = mix(-4.5, 4.5, p / (passes - 1));
      ctx.beginPath();
      for (const ch of partChains) {
        const stride = ch.part >= PART_EARL && ch.b > ch.a ? ch.b - ch.a : ch.a === ch.b ? 1 : ch.part === PART_TAIL ? 2 : 1;
        const end = max(ch.b, ch.a + 1);
        for (let i = ch.a; i < end; i += stride) {
          const j = min(i + stride, ch.b);
          const bi = i * N_DIRS, bj = j * N_DIRS;
          const offI = pad * (0.55 + max(0, bWorldY[i]) / 38);
          const offJ = pad * (0.55 + max(0, bWorldY[j]) / 38);
          if (offI < -sMinR[i] && offJ < -sMinR[j]) continue;
          for (let d = 0; d < N_DIRS; d += step) {
            const dx = dirCos[d], dz = dirSin[d];
            const hi = supH[bi + d], hj = supH[bj + d];
            const oi = max(offI, -supTmp[bi + d]);
            const oj = max(offJ, -supTmp[bj + d]);
            const pickI = hi + oi >= hj + oj;
            const k = (pickI ? bi : bj) + d;
            const off = pickI ? oi : oj;
            if (d) ctx.lineTo(supX[k] + dx * off, supY[k] + dz * off);
            else ctx.moveTo(supX[k] + dx * off, supY[k] + dz * off);
          }
          ctx.closePath();
        }
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // SDF Grid Buffers
  const SDF_PAD = 7;
  const SDF_FAR = 30;
  let gW = 0, gH = 0, gX0 = 0, gY0 = 0, gStep = 1, gCap = 0;
  let partFields = [];
  let fieldUnion = null;
  let fieldRaw = null;
  let fieldBlurTmp = null;
  let marchNext = null;

  function setupSDFGrid(pixelScale) {
    let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (let i = 0; i < blobCount; i++) {
      const rx = sqrt(bQxx[i]), ry = sqrt(bQyy[i]);
      minX = min(minX, bCx[i] - rx);
      maxX = max(maxX, bCx[i] + rx);
      minY = min(minY, bCy[i] - ry);
      maxY = max(maxY, bCy[i] + ry);
    }
    gStep = pixelScale > 3 ? 0.55 : clamp(3.2 / pixelScale, 1, 1.25);
    gX0 = Math.floor((minX - SDF_PAD) / gStep) * gStep;
    gY0 = Math.floor((minY - SDF_PAD) / gStep) * gStep;
    gW = Math.ceil((maxX + SDF_PAD - gX0) / gStep) + 1;
    gH = Math.ceil((maxY + SDF_PAD - gY0) / gStep) + 1;

    const total = gW * gH;
    if (total > gCap) {
      gCap = Math.ceil(total * 1.3);
      partFields = Array.from({ length: 9 }, () => new Float32Array(gCap));
      fieldUnion = new Float32Array(gCap);
      fieldRaw = new Float32Array(gCap);
      fieldBlurTmp = new Float32Array(gCap);
      marchNext = new Int32Array(gCap * 2);
    }
  }

  function splatCapsuleToField(field, i, j, dirStep, smoothK, shrink = 0) {
    const bi = i * N_DIRS, bj = j * N_DIRS;
    const hBuf = supTmp;
    const eighth = N_DIRS / 8;
    for (let d = 0; d < N_DIRS; d += dirStep) {
      hBuf[d] = max(supH[bi + d], supH[bj + d]) - shrink;
    }

    const xLo = max(0, Math.floor((-hBuf[N_DIRS / 2] - SDF_PAD - gX0) / gStep));
    const xHi = min(gW - 1, Math.ceil((hBuf[0] + SDF_PAD - gX0) / gStep));
    const yLo = max(0, Math.floor((-hBuf[(N_DIRS * 3) / 4] - SDF_PAD - gY0) / gStep));
    const yHi = min(gH - 1, Math.ceil((hBuf[N_DIRS / 4] + SDF_PAD - gY0) / gStep));

    const h0 = hBuf[0], h1 = hBuf[eighth], h2 = hBuf[2 * eighth], h3 = hBuf[3 * eighth];
    const h4 = hBuf[4 * eighth], h5 = hBuf[5 * eighth], h6 = hBuf[6 * eighth], h7 = hBuf[7 * eighth];
    const mx = (bCx[i] + bCx[j]) / 2;
    const my = (bCy[i] + bCy[j]) / 2;
    const radBound =
      max(sqrt(max(bQxx[i], bQyy[i]) + abs(bQxy[i])), sqrt(max(bQxx[j], bQyy[j]) + abs(bQxy[j]))) +
      hypot(bCx[i] - bCx[j], bCy[i] - bCy[j]) / 2 -
      shrink;

    for (let gy = yLo; gy <= yHi; gy++) {
      const py = gY0 + gy * gStep;
      const dy2 = (py - my) * (py - my);
      for (let gx = xLo; gx <= xHi; gx++) {
        const px = gX0 + gx * gStep;
        const cell = gy * gW + gx;
        const cur = field[cell];
        if (cur < -7) continue;
        const maxR = radBound + (cur + smoothK < SDF_PAD ? cur + smoothK : SDF_PAD);
        if (maxR < 0 || (px - mx) * (px - mx) + dy2 > maxR * maxR) continue;

        const d1 = (px + py) * Math.SQRT1_2;
        const d2 = (py - px) * Math.SQRT1_2;
        let best = px - h0, bestDir = 0, cand = d1 - h1;
        if (cand > best) { best = cand; bestDir = eighth; }
        cand = py - h2; if (cand > best) { best = cand; bestDir = 2 * eighth; }
        cand = d2 - h3; if (cand > best) { best = cand; bestDir = 3 * eighth; }
        cand = -px - h4; if (cand > best) { best = cand; bestDir = 4 * eighth; }
        cand = -d1 - h5; if (cand > best) { best = cand; bestDir = 5 * eighth; }
        cand = -py - h6; if (cand > best) { best = cand; bestDir = 6 * eighth; }
        cand = -d2 - h7; if (cand > best) { best = cand; bestDir = 7 * eighth; }
        if (best > cur + smoothK || best > SDF_PAD) continue;

        let nextD = bestDir + dirStep;
        if (nextD === N_DIRS) nextD = 0;
        let vNext = px * dirCos[nextD] + py * dirSin[nextD] - hBuf[nextD];
        let prevD = bestDir ? bestDir - dirStep : N_DIRS - dirStep;
        let vPrev = px * dirCos[prevD] + py * dirSin[prevD] - hBuf[prevD];

        if (vNext > best) {
          do {
            vPrev = best;
            best = vNext;
            bestDir = bestDir + dirStep === N_DIRS ? 0 : bestDir + dirStep;
            nextD = bestDir + dirStep === N_DIRS ? 0 : bestDir + dirStep;
            vNext = px * dirCos[nextD] + py * dirSin[nextD] - hBuf[nextD];
          } while (vNext > best);
        } else {
          while (vPrev > best) {
            vNext = best;
            best = vPrev;
            bestDir = bestDir ? bestDir - dirStep : N_DIRS - dirStep;
            prevD = bestDir ? bestDir - dirStep : N_DIRS - dirStep;
            vPrev = px * dirCos[prevD] + py * dirSin[prevD] - hBuf[prevD];
          }
        }

        const curv = 2 * best - vPrev - vNext;
        if (curv > 1e-6) best += ((vNext - vPrev) * (vNext - vPrev)) / (8 * curv);

        if (smoothK) {
          const h = max(smoothK - abs(best - cur), 0) / smoothK;
          field[cell] = min(best, cur) - (h * h * smoothK) / 4;
        } else if (best < cur) {
          field[cell] = best;
        }
      }
    }
  }

  function blurField(field, passes, box) {
    for (; passes > 0; passes--) {
      const [x0, y0, x1, y1] = box || [0, 0, gW - 1, gH - 1];
      for (let y = y0; y <= y1; y++) {
        const a = y * gW + x0, b = y * gW + x1;
        fieldBlurTmp[a] = field[a];
        fieldBlurTmp[b] = field[b];
        for (let idx = a + 1; idx < b; idx++) {
          fieldBlurTmp[idx] = (field[idx - 1] + 2 * field[idx] + field[idx + 1]) * 0.25;
        }
      }
      for (let y = y0 + 1; y < y1; y++) {
        for (let idx = y * gW + x0, end = y * gW + x1; idx <= end; idx++) {
          field[idx] = (fieldBlurTmp[idx - gW] + 2 * fieldBlurTmp[idx] + fieldBlurTmp[idx + gW]) * 0.25;
        }
      }
    }
  }

  function partGridBounds(part) {
    let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    for (let i = 0; i < blobCount; i++) {
      if (bPart[i] === part || (part >= PART_EARL && bPart[i] === PART_SKULL)) {
        const pad = bAvgR[i] * 1.5 + 4;
        minX = min(minX, bCx[i] - pad);
        maxX = max(maxX, bCx[i] + pad);
        minY = min(minY, bCy[i] - pad);
        maxY = max(maxY, bCy[i] + pad);
      }
    }
    return [
      max(0, Math.floor((minX - gX0) / gStep)),
      max(0, Math.floor((minY - gY0) / gStep)),
      min(gW - 1, Math.ceil((maxX - gX0) / gStep)),
      min(gH - 1, Math.ceil((maxY - gY0) / gStep)),
    ];
  }

  function evaluateSDF(pixelScale, dirStep, skel, pose) {
    setupSDFGrid(pixelScale);
    const total = gW * gH;
    const active = [];

    for (const ch of partChains) {
      const f = partFields[ch.part];
      if (!active[ch.part]) {
        active[ch.part] = true;
        f.fill(SDF_FAR, 0, total);
      }
      const end = max(ch.b, ch.a + 1);
      const isFootEnd = ch.rim === 1 && ch.part !== PART_TAIL;
      for (let i = ch.a; i < end; i++) {
        splatCapsuleToField(f, i, min(i + 1, ch.b), dirStep, isFootEnd && i === end - 1 ? 2.5 : 0);
      }
    }

    const floorY = pose.root.y;
    const up = skel._.up;
    const loafFactor = (1 - smoothstep(skel.pelvis.y - floorY, 17, 24)) * (1 - smoothstep(abs(pose.root.roll), 0.2, 0.6));
    if (loafFactor > 0.02) {
      const paws = partChains
        .filter((c) => c.rim === 1 && c.part !== PART_TAIL)
        .map((c) => ({ i: c.b, up: max(0, bWorldY[c.b] - floorY - 5) }));
      for (let a = 0; a < 4; a++) {
        for (let b = a + 1; b < 4; b++) {
          splatCapsuleToField(partFields[PART_BODY], paws[a].i, paws[b].i, dirStep, 0, 14 * (1 - loafFactor) + 1.2 * max(paws[a].up, paws[b].up));
        }
        if (a < 2 && up > 0.05) {
          splatCapsuleToField(partFields[PART_BODY], skel._.chestAt, paws[a].i, dirStep, 0, 14 * (1 - loafFactor * up) + 1.2 * paws[a].up);
        }
      }
    }

    const legBlendK = 0.5 + 4.5 * (1 - loafFactor);
    const fBody = partFields[PART_BODY];
    const smin = (a, b, k) => {
      const h = k - abs(a - b);
      return (a < b ? a : b) - (h > 0 ? (h * h) / k / 4 : 0);
    };
    const blurIters = (r) => Math.round((2 * r * r) / (gStep * gStep));

    for (let p = 1; p <= 4; p++) {
      if (active[p]) blurField(partFields[p], blurIters(1.1), partGridBounds(p));
    }

    const fSkull = partFields[PART_SKULL];
    const fEarL = partFields[PART_EARL];
    const fEarR = partFields[PART_EARR];
    const fTail = partFields[PART_TAIL];

    for (let i = 0; i < total; i++) {
      let d = smin(fBody[i], fSkull[i], 4);
      for (let p = 1; p <= 4; p++) {
        const dl = smin(fBody[i], partFields[p][i], legBlendK);
        if (dl < d) d = dl;
      }
      fieldUnion[i] = min(d, smin(fSkull[i], min(fEarL[i], fEarR[i]), EAR_MELT));
    }

    fieldRaw.set(fieldUnion.subarray(0, total));
    blurField(fieldUnion, blurIters(1.7));

    // Preserve sharp pointed ear tips!
    const tipL = project(skel.earL.tip);
    const tipR = project(skel.earR.tip);
    for (let y = 0, idx = 0; y < gH; y++) {
      for (let x = 0; x < gW; x++, idx++) {
        const px = gX0 + x * gStep;
        const py = gY0 + y * gStep;
        const dL2 = (px - tipL.x) * (px - tipL.x) + (py - tipL.y) * (py - tipL.y);
        const dR2 = (px - tipR.x) * (px - tipR.x) + (py - tipR.y) * (py - tipR.y);
        const d2 = dL2 < dR2 ? dL2 : dR2;
        if (d2 < 144) {
          fieldUnion[idx] = mix(fieldRaw[idx], fieldUnion[idx], smoothstep(sqrt(d2), 4, 12));
        }
        fieldUnion[idx] = smin(fieldUnion[idx], fTail[idx], 5);
      }
    }
    blurField(fieldUnion, 1);
  }

  function extractContours(field, iso, smoothPasses, box) {
    const total = gW * gH;
    const loops = [];
    marchNext.fill(-1, 0, total * 2);
    const [x0, y0, x1, y1] = box || [0, 0, gW - 1, gH - 1];

    for (let y = y0; y < y1; y++) {
      for (let c = y * gW + x0, end = y * gW + x1; c < end; c++) {
        const mask =
          (field[c] < iso ? 1 : 0) |
          (field[c + 1] < iso ? 2 : 0) |
          (field[c + gW + 1] < iso ? 4 : 0) |
          (field[c + gW] < iso ? 8 : 0);
        if (mask === 0 || mask === 15) continue;
        const eTop = c * 2;
        const eRight = (c + 1) * 2 + 1;
        const eBot = (c + gW) * 2;
        const eLeft = c * 2 + 1;
        switch (mask) {
          case 1: marchNext[eLeft] = eTop; break;
          case 2: marchNext[eTop] = eRight; break;
          case 3: marchNext[eLeft] = eRight; break;
          case 4: marchNext[eRight] = eBot; break;
          case 6: marchNext[eTop] = eBot; break;
          case 7: marchNext[eLeft] = eBot; break;
          case 8: marchNext[eBot] = eLeft; break;
          case 9: marchNext[eBot] = eTop; break;
          case 11: marchNext[eBot] = eRight; break;
          case 12: marchNext[eRight] = eLeft; break;
          case 13: marchNext[eRight] = eTop; break;
          case 14: marchNext[eTop] = eLeft; break;
          case 5: marchNext[eLeft] = eTop; marchNext[eRight] = eBot; break;
          case 10: marchNext[eTop] = eRight; marchNext[eBot] = eLeft; break;
        }
      }
    }

    for (let startE = y0 * gW * 2, maxE = min(total, (y1 + 1) * gW) * 2; startE < maxE; startE++) {
      if (marchNext[startE] < 0) continue;
      let pts = [];
      for (let e = startE; e >= 0 && marchNext[e] >= 0; ) {
        const cell = e >> 1;
        const vert = e & 1;
        const v0 = field[cell];
        const v1 = field[vert ? cell + gW : cell + 1];
        const frac = clamp((iso - v0) / (v1 - v0), 0, 1);
        const cx = cell % gW;
        const cy = (cell - cx) / gW;
        pts.push(gX0 + (cx + (vert ? 0 : frac)) * gStep, gY0 + (cy + (vert ? frac : 0)) * gStep);
        const nxt = marchNext[e];
        marchNext[e] = -1;
        e = nxt;
      }
      if (pts.length >= 12) {
        for (let s = 0; s < smoothPasses; s++) {
          const n = pts.length;
          const nextPts = new Array(n);
          for (let k = 0; k < n; k++) {
            nextPts[k] = (pts[(k - 2 + n) % n] + 2 * pts[k] + pts[(k + 2) % n]) / 4;
          }
          pts = nextPts;
        }
        loops.push(pts);
      }
    }
    return loops;
  }

  function traceSmoothLoops(ctx, loops) {
    ctx.beginPath();
    for (const pts of loops) {
      const n = pts.length;
      ctx.moveTo((pts[n - 2] + pts[0]) / 2, (pts[n - 1] + pts[1]) / 2);
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        ctx.quadraticCurveTo(pts[i], pts[i + 1], (pts[i] + pts[j]) / 2, (pts[i + 1] + pts[j + 1]) / 2);
      }
      ctx.closePath();
    }
  }

  function drawDepthRimContours(ctx, pixelScale, skel) {
    const widthScale = max(0.85, 1 / pixelScale);
    ctx.fillStyle = BLACK_COAT.rim;
    ctx.beginPath();

    for (const ch of partChains) {
      if (!ch.rim) continue;
      const rimKind = ch.rim;
      const selfBit = 1 << ch.part;
      const ignoreMask =
        rimKind === 1 ? selfBit : rimKind === 2 ? selfBit | (1 << PART_EARL) | (1 << PART_EARR) : selfBit | (1 << PART_SKULL);
      const loZ = rimKind === 3 ? 5 : rimKind === 2 ? 0.8 : 0.6;
      const hiZ = rimKind === 3 ? 14 : rimKind === 2 ? 5 : 3.6;
      const earTip = rimKind === 3 ? project((ch.part === PART_EARL ? skel.earL : skel.earR).tip) : null;

      for (const loop of extractContours(partFields[ch.part], 0, 3, partGridBounds(ch.part))) {
        const n = loop.length / 2;
        let w = new Float32Array(n);
        const nx = new Float32Array(n);
        const ny = new Float32Array(n);
        let hasRim = false;

        for (let i = 0; i < n; i++) {
          const im = (i - 2 + n) % n;
          const ip = (i + 2) % n;
          const tx = loop[ip * 2] - loop[im * 2];
          const ty = loop[ip * 2 + 1] - loop[im * 2 + 1];
          const tl = hypot(tx, ty) || 1;
          nx[i] = ty / tl;
          ny[i] = -tx / tl;

          const px = loop[i * 2], py = loop[i * 2 + 1];
          let zSum = 0, wSum = 0;
          for (let b = ch.a; b <= ch.b; b++) {
            const dx = px - bCx[b], dy = py - bCy[b];
            const dist = sqrt(dx * dx + dy * dy) - bAvgR[b];
            if (dist > 12) continue;
            const wt = dist > 0 ? Math.exp(-dist / 1.5) : 1;
            zSum += wt * (bDepth[b] + bDzX[b] * dx + bDzY[b] * dy);
            wSum += wt;
          }
          if (wSum < 1e-9) continue;
          const zSelf = zSum / wSum;
          const zBehind = depthAt(px + nx[i] * 0.6, py + ny[i] * 0.6, ignoreMask);
          const insideDepth = -fieldUnion[clamp(Math.round((py - gY0) / gStep), 0, gH - 1) * gW + clamp(Math.round((px - gX0) / gStep), 0, gW - 1)];

          if (zBehind > -1e8 && zBehind < zSelf + 0.4) {
            w[i] =
              smoothstep(zSelf - zBehind, loZ, hiZ) *
              smoothstep(insideDepth, 0.8, 2.6) *
              (earTip ? 1 - smoothstep(hypot(px - earTip.x, py - earTip.y), 7, 15) : 1);
            if (w[i] > 0) hasRim = true;
          }
        }
        if (!hasRim) continue;

        const rad = max(1, Math.round(2.6 / gStep));
        const morph = (fn) => {
          const out = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            let acc = w[i];
            for (let k = -rad; k <= rad; k++) acc = fn(acc, w[(i + k + n) % n]);
            out[i] = acc;
          }
          w = out;
        };
        morph(max); morph(min); morph(min); morph(max);

        for (let pass = 0; pass < 2; pass++) {
          const out = new Float32Array(n);
          for (let i = 0; i < n; i++) {
            let sum = 0;
            for (let k = -rad; k <= rad; k++) sum += w[(i + k + n) % n];
            out[i] = sum / (2 * rad + 1);
          }
          w = out;
        }

        let offset = 0;
        while (offset < n && w[offset] > 0.04) offset++;
        if (offset === n) offset = 0;

        for (let i = 0; i < n; ) {
          if (w[(offset + i) % n] <= 0.04) {
            i++;
            continue;
          }
          let end = i, arcLen = 0, peak = 0;
          while (end < n && w[(offset + end) % n] > 0.04) {
            const u = (offset + end) % n;
            const v = (u + 1) % n;
            arcLen += hypot(loop[v * 2] - loop[u * 2], loop[v * 2 + 1] - loop[u * 2 + 1]);
            peak = max(peak, w[u]);
            end++;
          }
          if (arcLen > 9 && peak > 0.45) {
            for (let k = i; k < end; k++) {
              const u = (offset + k) % n;
              if (k === i) ctx.moveTo(loop[u * 2], loop[u * 2 + 1]);
              else ctx.lineTo(loop[u * 2], loop[u * 2 + 1]);
            }
            for (let k = end - 1; k >= i; k--) {
              const u = (offset + k) % n;
              const th = w[u] * widthScale;
              ctx.lineTo(loop[u * 2] - nx[u] * th, loop[u * 2 + 1] - ny[u] * th);
            }
            ctx.closePath();
          }
          i = end;
        }
      }
    }
    ctx.fill();
  }

  // =========================================================================
  // 4. Face Decals (Eyes, Mouth, Loading Pinwheel) & Hand-Drawn Boil FX
  // =========================================================================
  function makeSkullDecal(skel, az, el, zBias = 0.3) {
    const sk = DIM.skull;
    const hp = skel._.hp;
    const ax = skel.headAxes;
    const dx = sin(az) * cos(el);
    const dy = sin(el);
    const dz = cos(az) * cos(el);
    const inv = 1 / sqrt((dx / sk[0]) ** 2 + (dy / sk[1]) ** 2 + (dz / sk[2]) ** 2);
    const sx = dx * inv, sy = dy * inv, sz = dz * inv;
    const nrm = norm3(V3(sx / sk[0] ** 2, sy / sk[1] ** 2, sz / sk[2] ** 2));
    const tU = norm3(V3(nrm.z, 0, -nrm.x), V3(1, 0, 0));
    const tV = cross3(nrm, tU);

    return (u, v) => {
      let px = sx + tU.x * u + tV.x * v;
      let py = sy + tU.y * u + tV.y * v;
      let pz = sz + tU.z * u + tV.z * v;
      const k = 1 / sqrt((px / sk[0]) ** 2 + (py / sk[1]) ** 2 + (pz / sk[2]) ** 2);
      px *= k; py *= k; pz *= k;
      const nx = px / sk[0] ** 2, ny = py / sk[1] ** 2, nz = pz / sk[2] ** 2;
      const nl = hypot(nx, ny, nz);
      const wy = ax.x.y * nx + ax.y.y * ny + ax.z.y * nz;
      const wz = ax.x.z * nx + ax.y.z * ny + ax.z.z * nz;
      const wp = hp(px, py, pz);
      const facing = (wy * SE + wz * CE) / nl / HEAD_SCALE;
      const sx2 = wp.x;
      const sy2 = wp.z * SE - wp.y * CE;
      const depth = wp.z * CE + wp.y * SE;
      return {
        u: sx2,
        v: sy2,
        f: facing,
        ok: facing > 0.06 && depthAt(sx2, sy2, 1 << PART_SKULL) < depth + zBias,
      };
    };
  }

  function strokeDecalCurve(ctx, pts, closed, baseWidth, minWidth) {
    const n = pts.length;
    let fSum = 0, visCount = 0;
    for (const p of pts) {
      if (p.ok) {
        fSum += p.f;
        visCount++;
      }
    }
    if (visCount < 2) return;
    ctx.lineWidth = max(minWidth, baseWidth * (0.45 + 0.55 * clamp((fSum / visCount) * 1.15, 0, 1)));
    ctx.beginPath();
    if (closed && visCount === n) {
      pts.forEach((p, i) => (i ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v)));
      ctx.closePath();
    } else {
      let start = 0;
      if (closed) {
        while (start < n && pts[start].ok) start++;
      }
      let pen = false;
      for (let i = 0; i < n; i++) {
        const p = pts[(start + i) % n];
        if (p.ok) {
          if (pen) ctx.lineTo(p.u, p.v);
          else ctx.moveTo(p.u, p.v);
          pen = true;
        } else {
          pen = false;
        }
      }
    }
    ctx.stroke();
  }

  function drawFaceAndSpinner(ctx, skel, pose, pixelScale, hiRes) {
    const eyes = pose.eyes;
    const minW = 0.95 / pixelScale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const baseAlpha = ctx.globalAlpha;
    const open = clamp(eyes.open, 0, 1.25);
    const happy = clamp(eyes.happy || 0, 0, 1);
    const dizzy = clamp(eyes.dizzy || 0, 0, 1);

    for (const side of [1, -1]) {
      const decal = makeSkullDecal(
        skel,
        side * DIM.eyeAz + clamp(eyes.lookX || 0, -1, 1) * 0.09,
        DIM.eyeEl + clamp(eyes.lookY || 0, -1, 1) * 0.09
      );
      const vis = smoothstep(decal(0, 0).f, 0.08, 0.26);
      if (vis <= 0) continue;
      ctx.globalAlpha = baseAlpha * vis;

      const pts = [];
      const lidAmt = max(happy, 1 - smoothstep(open, 0.3, 0.55));
      ctx.strokeStyle = dizzy > 0.5 || lidAmt > 0.5 ? BLACK_COAT.lid : BLACK_COAT.eye;

      if (dizzy > 0.5) {
        const segs = hiRes ? 44 : 30;
        const ph = (eyes.phase || 0) * side;
        const rad = DIM.eyeR + 0.5;
        for (let i = 0; i <= segs; i++) {
          const u = i / segs;
          const ang = u * TAU * 2.15 + ph;
          const r = rad * (0.06 + 0.94 * u);
          pts.push(decal(cos(ang) * r * side, sin(ang) * r));
        }
        strokeDecalCurve(ctx, pts, false, DIM.eyeW * 0.92, minW);
        continue;
      }

      const rx = DIM.eyeR * mix(1, 0.75, dizzy * 2);
      const segs = hiRes ? 40 : 26;
      const op = min(open, 1);
      let topK = op > 0.12 ? mix(0.3, 1, (op - 0.12) / 0.88) : mix(-0.5, 0.3, op / 0.12);
      let botK = mix(-0.5, -1, min(1, op / 0.3));
      const slant = 0.16 * smoothstep(op, 0, 0.3) * (1 - smoothstep(op, 0.45, 0.95)) * (1 - happy) * side;
      if (open > 1) {
        topK = open;
        botK = -open;
      }
      topK = mix(topK, 0.62, happy);
      botK = mix(botK, 0.62, happy);
      const shiftY = mix(mix(1.2, 0, op), -2, happy);

      for (let i = 0; i < segs; i++) {
        const ang = (i / segs) * TAU;
        const s = sin(ang);
        pts.push(
          decal(
            cos(ang) * rx * mix(1, 1.04, max(happy, 1 - op)),
            shiftY + rx * ((s > 0 ? topK * s : -botK * s) - (s > 0 ? slant * cos(ang) * s : 0))
          )
        );
      }
      strokeDecalCurve(ctx, pts, true, DIM.eyeW * mix(1, 1.12, happy), minW);
    }

    ctx.globalAlpha = baseAlpha;

    // Open mouth (Meow)
    const mouthOpen = clamp((pose.mouth && pose.mouth.open) || 0, 0, 1.15);
    if (mouthOpen > 0.03) {
      const mDecal = makeSkullDecal(skel, 0, -0.3, 0.6);
      const vis = smoothstep(mDecal(0, 0).f, 0.06, 0.24);
      if (vis > 0) {
        const mw = mix(2.8, 8, Math.sqrt(min(1, mouthOpen)));
        const mh = 12.5 * mouthOpen;
        const cy = 3.2;
        const fillDecalPoly = (coords, color) => {
          const projected = coords.map((c) => mDecal(c[0], c[1])).filter((p) => p.ok);
          if (projected.length < 3) return;
          ctx.fillStyle = color;
          ctx.beginPath();
          projected.forEach((p, idx) => (idx ? ctx.lineTo(p.u, p.v) : ctx.moveTo(p.u, p.v)));
          ctx.closePath();
          ctx.fill();
        };
        const mouthRimPt = (ang, sc) => {
          const s = sin(ang);
          return [cos(ang) * mw * sc * (s < 0 ? 1 - 0.1 * s * s : 1), cy - 1.6 * mouthOpen + s * (s > 0 ? 2.2 * mouthOpen : mh) * sc];
        };
        const segs = hiRes ? 36 : 22;
        const angles = Array.from({ length: segs }, (_, idx) => (idx / segs) * TAU);
        ctx.globalAlpha = baseAlpha * vis;
        fillDecalPoly(angles.map((a) => mouthRimPt(a, 1)), BLACK_COAT.mouth);
        fillDecalPoly(
          angles.map((a) => {
            const s = sin(a);
            return [cos(a) * mw * 0.62, cy - 1.6 * mouthOpen - mh * 0.72 + s * mh * (s > 0 ? 0.26 : 0.2)];
          }),
          '#F2878C'
        );
        if (mouthOpen > 0.35) {
          for (const side of [1, -1]) {
            fillDecalPoly(
              [
                [side * mw * 0.74, cy - 0.5 * mouthOpen],
                [side * mw * 0.34, cy + 0.3 * mouthOpen],
                [side * mw * 0.52, cy - 4.2 * mouthOpen],
              ],
              '#FFFFFF'
            );
          }
        }
        ctx.globalAlpha = baseAlpha;
      }
    }

    // Loading 8-spoke pinwheel spinner above head
    const sp = pose.spinner;
    const spAlpha = clamp(sp.alpha || 0, 0, 1) * smoothstep(skel.headAxes.z.y * SE + skel.headAxes.z.z * CE, -0.5, -0.15);
    if (spAlpha > 0.01) {
      const sDecal = makeSkullDecal(skel, 0, DIM.spinEl, 5);
      const rad = DIM.spinR;
      const halfLen = (DIM.spokeL - DIM.spokeW) / 2;
      const halfW = DIM.spokeW / 2;
      const ph = (((sp.phase || 0) % 1) + 1) % 1;

      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * TAU;
        const sa = sin(ang), ca = cos(ang);
        const mapSpoke = (lx, ly) => sDecal(-(sa * lx) - ca * ly, ca * lx - sa * ly);
        const center = mapSpoke(rad, 0);
        const vis = center.ok ? smoothstep(center.f, 0.16, 0.42) : 0;
        if (vis < 0.02) continue;

        const age = (((ph - i / 8) % 1) + 1) % 1;
        const fade = smoothstep(age, 0.12, 0.98);
        const rgb = [0, 1, 2].map((c) => Math.round(mix(BLACK_COAT.spin[0][c], BLACK_COAT.spin[1][c], fade)));
        ctx.fillStyle = 'rgba(' + rgb + ',' + spAlpha * vis + ')';
        ctx.beginPath();
        for (let k = 0; k < 14; k++) {
          const endSign = k < 7 ? 1 : -1;
          const capA = ((k % 7) / 6) * PI - PI / 2 + (endSign < 0 ? PI : 0);
          const pt = mapSpoke(rad + endSign * halfLen + cos(capA) * halfW, sin(capA) * halfW);
          if (k) ctx.lineTo(pt.u, pt.v);
          else ctx.moveTo(pt.u, pt.v);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // Hand-drawn MEOW! speech bubble & Sticker FX
  function drawStickerShape(ctx, traceFn, fillCol, strokeCol, lineW) {
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = COLORS.sticker;
    ctx.lineWidth = (strokeCol ? lineW : 0) + 2.6;
    traceFn();
    ctx.stroke();
    if (fillCol) {
      ctx.fillStyle = fillCol;
      traceFn();
      ctx.fill();
    }
    if (strokeCol) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lineW;
      traceFn();
      ctx.stroke();
    }
  }

  const LETTERS = {
    M: [10.6, [[0.2, 10.3], [0.9, 0.1], [4.7, 6.6], [8.5, -0.3], [9.5, 10]]],
    E: [6.6, [[6.3, 0.2], [0.5, 0], [0, 9.8], [6.6, 10.1]], [[-0.3, 5.1], [5.3, 4.6]]],
    O: [9.4, [[5.4, -0.2], [1.5, 0.9], [-0.1, 5.2], [1.8, 9.4], [5.2, 10.1], [8.8, 8], [9.3, 4], [7.3, 0.6], [4, 0.1]]],
    W: [12, [[0, -0.2], [2.8, 10.1], [6, 2.6], [8.9, 9.8], [12.1, -0.6]]],
    C: [7.4, [[7.1, 1.4], [4.2, 0], [1.2, 1.6], [0, 5.1], [1.4, 8.7], [4.6, 10.1], [7.3, 8.6]]],
    H: [7.8, [[0.4, 0], [0.2, 10.1]], [[7.4, 0], [7.2, 10.1]], [[0.3, 5.0], [7.3, 4.8]]],
    I: [3.2, [[1.6, 0.1], [1.5, 10.0]]],
    R: [7.4, [[0.4, 10.1], [0.4, 0.1], [5.2, 0.1], [6.8, 2.1], [5.4, 4.9], [0.4, 5.1]], [[3.8, 5.0], [7.1, 10.1]]],
    P: [7.2, [[0.4, 10.1], [0.4, 0.1], [5.1, 0.1], [6.8, 2.2], [5.2, 5.2], [0.4, 5.3]]],
    '!': [1.2, [[0.9, -0.9], [0.4, 6.3]], [[0.1, 9.7], [0.4, 10]]],
  };
  const LETTER_TILT = [[-7, 0.7], [4, -0.8], [-3, 0.5], [6, -0.3], [9, -0.9]];
  const hashNoise = (seed) => {
    const r = Math.sin(seed * 127.1 + 3.7) * 43758.5453;
    return (r - Math.floor(r)) * 2 - 1;
  };

  function fillVariableInkStroke(ctx, pts, widthFn) {
    const n = pts.length;
    const left = [], right = [];
    pts.forEach((pt, i) => {
      const p0 = pts[max(0, i - 1)];
      const p1 = pts[min(n - 1, i + 1)];
      const dl = hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
      const hw = widthFn(i / (n - 1)) / 2;
      const nx = (-(p1[1] - p0[1]) / dl) * hw;
      const ny = ((p1[0] - p0[0]) / dl) * hw;
      left.push([pt[0] + nx, pt[1] + ny]);
      right.push([pt[0] - nx, pt[1] - ny]);
    });
    ctx.beginPath();
    left.concat(right.reverse()).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fill();
    for (const [pt, u] of [[pts[0], 0], [pts[n - 1], 1]]) {
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], widthFn(u) / 2, 0, TAU);
      ctx.fill();
    }
  }

  function drawMeowBubble(ctx, skel, fx, opts, baseAlpha) {
    const loud = fx.loud == null ? 1 : clamp(fx.loud, 0, 1);
    const amt = clamp(fx.meow, 0, 1);
    const text = (opts.bubbleWord || 'MEOW') + (loud > 0.5 ? '!' : '');
    const kern = 3.1;
    const boil = (fx.boil || 0) * 31;
    const sc = mix(0.72, 1, loud) * mix(0.35, 1, amt);
    const wordW = [...text].reduce((sum, ch) => sum + LETTERS[ch][0] + kern, -kern);
    const rx = (wordW / 2 + 10.5) * sc;
    const ry = 13.6 * sc;
    const head2D = project(skel.head);
    const facingX = clamp((skel.headAxes.z.x / HEAD_SCALE) * 1.5, -1, 1);
    let bx = head2D.x + facingX * 24;
    let by = head2D.y - 53.5 - 4 * loud;

    if (opts.view) {
      bx = clamp(bx, opts.view[0] + rx + 5, opts.view[2] - rx - 5);
      by = clamp(by, opts.view[1] + ry + 4.5, opts.view[3]);
    }

    const wobbleOval = (cx, cy, w, h, ang, ph, wob) => {
      const ca = cos(ang), sa = sin(ang);
      const rMod = 1 + wob * (sin(2 * ang + ph) * 0.5 + sin(3 * ang + ph * 1.7) * 0.35 + sin(5 * ang + ph * 2.3) * 0.18);
      const pw = w > 9 * sc ? 0.86 : 1;
      return [
        cx + Math.sign(ca) * Math.pow(abs(ca), pw) * w * rMod,
        cy + Math.sign(sa) * Math.pow(abs(sa), pw) * h * rMod,
      ];
    };

    const drawBubbleBlob = (cx, cy, w, h, ph, wob, overlap, strokeW) => {
      const ptAt = (a) => wobbleOval(cx, cy, w, h, a, ph, wob);
      const segs = w > 9 * sc ? 64 : 24;
      const a0 = -2.2;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      for (let i = 0; i < segs; i++) {
        const p = ptAt(a0 + (i / segs) * TAU);
        if (i) ctx.lineTo(p[0], p[1]);
        else ctx.moveTo(p[0], p[1]);
      }
      ctx.closePath();
      ctx.fill();

      const rimPts = [];
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const p = ptAt(a0 + u * (TAU + overlap));
        const flare = 1 + wob * 1.5 * (smoothstep(u, 0.8, 1) - smoothstep(1 - u, 0.86, 1) * 0.5);
        rimPts.push([cx + (p[0] - cx) * flare, cy + (p[1] - cy) * flare]);
      }
      if (w < 9 * sc) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = strokeW + 3 * sc;
        ctx.stroke();
      }
      ctx.fillStyle = COLORS.ink;
      fillVariableInkStroke(ctx, rimPts, (u) => strokeW * (0.8 + 0.3 * sin(u * 9 + ph) * sin(u * 4 + 1)) * (0.45 + 0.55 * smoothstep(min(u, 1 - u), 0, 0.09)));
    };

    ctx.globalAlpha = baseAlpha * smoothstep(amt, 0.05, 0.4);
    ctx.lineJoin = ctx.lineCap = 'round';
    const mouthX = head2D.x + facingX * 5;
    const stemX = bx + clamp((mouthX - bx) * 0.55, -rx * 0.62, rx * 0.62);
    const stemY = ry * Math.sqrt(1 - Math.pow((stemX - bx) / rx, 2)) + 1.2 * sc;
    const drift = clamp(mouthX - stemX, -8, 8) * sc;

    drawBubbleBlob(stemX + drift * 0.35, by + stemY + 4.6 * sc, 3.9 * sc, 3 * sc, 1.3 + boil, 0.1, 0.4, 1.7 * sc);
    drawBubbleBlob(stemX + drift, by + stemY + 11.2 * sc, 2.2 * sc, 1.8 * sc, 4.1 + boil, 0.1, 0.4, 1.4 * sc);
    drawBubbleBlob(bx, by, rx, ry, 0.6 + boil * 0.4, 0.045, 0.3, 3 * sc);

    ctx.strokeStyle = COLORS.ink;
    let cursorX = bx - (wordW / 2) * sc;
    [...text].forEach((ch, idx) => {
      const [cw, ...strokes] = LETTERS[ch];
      const tilt = LETTER_TILT[idx % LETTER_TILT.length];
      const ang = ((tilt[0] + 1.6 * hashNoise(idx + boil)) * PI) / 180;
      const ca = cos(ang), sa = sin(ang);

      strokes.forEach((poly, sIdx) => {
        const pts = poly.map(([lx, ly], pIdx) => {
          const seed = idx * 40 + sIdx * 9 + pIdx + boil;
          const px = (lx - cw / 2 + hashNoise(seed) * 0.32) * sc;
          const py = (ly - 5 + hashNoise(seed + 0.5) * 0.32) * sc;
          return [cursorX + (cw / 2) * sc + px * ca - py * sa, by + tilt[1] * sc + px * sa + py * ca];
        });
        ctx.lineWidth = (2.45 + 0.35 * hashNoise(idx * 3 + sIdx)) * sc;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) {
          const prev = pts[k - 1], cur = pts[k];
          if (ch === 'O') {
            const nxt = pts[k + 1];
            if (nxt) ctx.quadraticCurveTo(cur[0], cur[1], (cur[0] + nxt[0]) / 2, (cur[1] + nxt[1]) / 2);
            else ctx.lineTo(cur[0], cur[1]);
          } else {
            const bow = 0.045 * hashNoise(idx * 7 + sIdx * 3 + k);
            ctx.quadraticCurveTo((prev[0] + cur[0]) / 2 - (cur[1] - prev[1]) * bow, (prev[1] + cur[1]) / 2 + (cur[0] - prev[0]) * bow, cur[0], cur[1]);
          }
        }
        ctx.stroke();
      });
      cursorX += (cw + kern) * sc;
    });
  }

  function drawFx(ctx, pose, options, preSolved) {
    const opts = options || {};
    const fx = pose.fx || {};
    const layer = opts.layer;
    if (
      !(
        (fx.zzz || 0) > 0.01 ||
        (fx.hearts || 0) > 0.01 ||
        (fx.stars || 0) > 0.01 ||
        (fx.impactL || 0) > 0.01 ||
        (fx.impactR || 0) > 0.01 ||
        (fx.purr || 0) > 0.01 ||
        (fx.meow || 0) > 0.01
      )
    ) {
      return;
    }

    const skel = preSolved || solveSkeleton(pose);
    const ph = (((fx.phase || 0) % 1) + 1) % 1;
    const isFront = layer !== 'back';
    const isBack = layer !== 'front';

    ctx.save();
    if (!preSolved) {
      ctx.translate(opts.x || 0, opts.y || 0);
      ctx.scale(opts.scale || 1, opts.scale || 1);
    }

    const head2D = project(skel.head);
    const baseAlpha = ctx.globalAlpha;

    // Orbiting dizzy stars
    if (fx.stars > 0.01) {
      const orbitR = 24 * (0.7 + 0.3 * fx.stars);
      const starY = skel.head.y + 40;
      const ring = [];
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5 + ph) * TAU;
        ring.push(V3(skel.head.x + cos(ang) * orbitR, starY + 1.5 * sin(ang * 2), skel.head.z + sin(ang) * orbitR));
      }
      ring.sort((a, b) => a.z - b.z);
      for (const pt3 of ring) {
        if (pt3.z < skel.head.z ? !isBack : !isFront) continue;
        const p2 = project(pt3);
        const r = 4.1 * (0.85 + (0.15 * (pt3.z - skel.head.z)) / orbitR) * mix(0.4, 1, fx.stars);
        ctx.globalAlpha = baseAlpha * clamp(fx.stars * 1.5, 0, 1);
        drawStickerShape(
          ctx,
          () => {
            ctx.beginPath();
            for (let k = 0; k < 10; k++) {
              const a = -PI / 2 + (k * PI) / 5;
              const rad = k & 1 ? r * 0.52 : r;
              if (k) ctx.lineTo(p2.x + cos(a) * rad, p2.y + sin(a) * rad);
              else ctx.moveTo(p2.x + cos(a) * rad, p2.y + sin(a) * rad);
            }
            ctx.closePath();
          },
          COLORS.amber,
          null,
          0
        );
      }
    }

    // Floating Zzz
    if (isFront && fx.zzz > 0.01) {
      for (let i = 0; i < 3; i++) {
        const u = (ph + i / 3) % 1;
        const a = smoothstep(u, 0, 0.18) * (1 - smoothstep(u, 0.72, 1)) * fx.zzz;
        if (a < 0.02) continue;
        const sz = mix(2.4, 5.4, u);
        const zx = head2D.x + 17 + u * 17 + sin(u * 7) * 2.2;
        const zy = head2D.y - 20 - u * 30;
        ctx.globalAlpha = baseAlpha * a;
        ctx.save();
        ctx.translate(zx, zy);
        ctx.rotate(-0.14 + 0.1 * sin(u * 6));
        drawStickerShape(
          ctx,
          () => {
            ctx.beginPath();
            ctx.moveTo(-sz * 0.8, -sz);
            ctx.lineTo(sz * 0.8, -sz);
            ctx.lineTo(-sz * 0.8, sz);
            ctx.lineTo(sz * 0.8, sz);
          },
          null,
          '#3a3a3a',
          mix(1.5, 2.2, u)
        );
        ctx.restore();
      }
    }

    // Floating Hearts (Purr)
    if (isFront && fx.hearts > 0.01) {
      for (let i = 0; i < 3; i++) {
        const u = (ph + i / 3) % 1;
        const a = smoothstep(u, 0, 0.15) * (1 - smoothstep(u, 0.7, 1)) * fx.hearts;
        if (a < 0.02) continue;
        const side = i === 1 ? -1 : 1;
        const sz = mix(2.6, 4.8, smoothstep(u, 0, 0.5));
        const hx = head2D.x + side * (22 + 9 * u + 2.5 * sin(u * 9 + i));
        const hy = head2D.y - 14 - u * 32;
        ctx.globalAlpha = baseAlpha * a;
        ctx.save();
        ctx.translate(hx, hy);
        ctx.rotate(0.16 * sin(u * 8 + i));
        ctx.scale(sz, sz);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = COLORS.sticker;
        ctx.lineWidth = 2.6 / sz;
        ctx.beginPath();
        ctx.moveTo(0, 1);
        ctx.bezierCurveTo(-1.5, -0.05, -1.15, -1.15, -0.5, -1.05);
        ctx.bezierCurveTo(-0.2, -1, 0, -0.75, 0, -0.5);
        ctx.bezierCurveTo(0, -0.75, 0.2, -1, 0.5, -1.05);
        ctx.bezierCurveTo(1.15, -1.15, 1.5, -0.05, 0, 1);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = COLORS.amber;
        ctx.fill();
        ctx.restore();
      }
    }

    // MEOW! bubble
    if (isFront && fx.meow > 0.01) {
      drawMeowBubble(ctx, skel, fx, opts, baseAlpha);
    }

    // Purr vibration arcs
    if (isBack && fx.purr > 0.01) {
      const center = project(lerp3(skel.chest, skel.head, 0.15));
      const leftX = min(skel.pelvis.x - 17, skel.chest.x - 18, head2D.x - 24);
      const rightX = max(skel.pelvis.x + 17, skel.chest.x + 18, head2D.x + 24);
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const u = (ph * 2 + i / 3) % 1;
          const rad = 29 + u * 11;
          const a = smoothstep(u, 0, 0.25) * (1 - smoothstep(u, 0.55, 1)) * fx.purr;
          if (a < 0.02) continue;
          ctx.globalAlpha = baseAlpha * a;
          ctx.strokeStyle = COLORS.grey;
          ctx.lineWidth = 1.5;
          const span = 0.3;
          ctx.beginPath();
          ctx.arc(side > 0 ? rightX - 24 : leftX + 24, center.y, rad, side > 0 ? -span : PI - span, side > 0 ? span : PI + span);
          ctx.stroke();
        }
      }
    }

    // Paw swat / Macaw beak peck radial impact bursts
    const fwd3 = skel._.F.dir(V3(0, 0, 1));
    const impL = fx.impactL || 0;
    const impR = fx.impactR || 0;
    const both = impL > 0.01 && impR > 0.01;
    if (fwd3.z > 0.1 ? isFront : isBack) {
      const useBeak = !both && !!skel.beakTip;
      const list = both
        ? [[max(impL, impR), lerp3(skel.legFL.foot, skel.legFR.foot, 0.5), pose.root.y]]
        : useBeak
          ? [[max(impL, impR), skel.beakTip, skel.beakTip.y]]
          : [[impL, skel.legFL.foot, pose.root.y], [impR, skel.legFR.foot, pose.root.y]];
      for (const [amt, hitPt, hitY] of list) {
        if (amt < 0.01) continue;
        const r0 = (both ? 17 : useBeak ? 8 : 11) + (1 - amt) * 7;
        const rayLen = (3 + 5 * amt) * (both ? 1.15 : 1);
        const baseAng = atan2(fwd3.x, fwd3.z);
        ctx.globalAlpha = baseAlpha * clamp(amt * 1.8, 0, 1);
        ctx.lineCap = 'round';
        for (const pass of [0, 1]) {
          ctx.beginPath();
          for (let k = -2; k <= 2; k++) {
            const ang = baseAng + k * 0.62;
            const lenK = k & 1 ? 0.6 : 1;
            const sa = sin(ang), ca = cos(ang);
            ctx.moveTo(hitPt.x + sa * r0, (hitPt.z + ca * r0) * SE - hitY * CE);
            ctx.lineTo(hitPt.x + sa * (r0 + rayLen * lenK), (hitPt.z + ca * (r0 + rayLen * lenK)) * SE - hitY * CE);
          }
          ctx.strokeStyle = pass ? '#2b2b2b' : COLORS.sticker;
          ctx.lineWidth = pass ? 2 : 4.4;
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }

  // Color-coded "Show bones" debug overlay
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
    drawChain([skel.chest, skel.legFL.hip, skel.legFL.knee, skel.legFL.paw, skel.legFL.toe], '#33b5e5');
    drawChain([skel.pelvis, skel.legBL.hip, skel.legBL.knee, skel.legBL.paw, skel.legBL.toe], '#33b5e5');
    drawChain([skel.chest, skel.legFR.hip, skel.legFR.knee, skel.legFR.paw, skel.legFR.toe], '#ff5d73');
    drawChain([skel.pelvis, skel.legBR.hip, skel.legBR.knee, skel.legBR.paw, skel.legBR.toe], '#ff5d73');
    drawChain([skel.pelvis].concat(skel.tail), '#b07cff');
    drawChain([skel.head, skel.earL.base, skel.earL.tip], '#5fd38d');
    drawChain([skel.head, skel.earR.base, skel.earR.tip], '#5fd38d');
    drawChain([skel.pelvis, skel.spine, skel.chest, skel.neck, skel.head], '#EAB73C');
  }

  // =========================================================================
  // 5. 3D Festive Accessories (Analytical Z-Buffer Occlusion via depthAt)
  // =========================================================================
  function createHolidayState() {
    return {
      hat: { ox: 0, oy: 0, vx: 0, vy: 0, px: null, py: null },
      scarf: { ox: 0, oy: 0, vx: 0, vy: 0, px: null, py: null },
    };
  }

  function stepSpring2D(st, wx, wy, dt, stiffness, damping, maxOff, impulseGain) {
    if (st.px == null || !(dt > 0)) {
      st.px = wx;
      st.py = wy;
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
      st.ox *= k;
      st.oy *= k;
      st.vx *= 0.65;
      st.vy *= 0.65;
    }
  }

  // Analytical 3D visibility test against the cat's actual 3D ellipsoid z-buffer
  function isVisibleInFront(x, y, depth, bias = 2.0, ignoreMask = 0) {
    return depthAt(x, y, ignoreMask) <= depth + bias;
  }

  // Group contiguous visible points into smooth polylines (prevents dotted-line seams!)
  function collectRuns(pts, visFlags, closed) {
    const n = pts.length;
    const runs = [];
    let cur = [];
    for (let i = 0; i < n; i++) {
      if (visFlags[i]) {
        cur.push(pts[i]);
      } else if (cur.length) {
        if (cur.length >= 2) runs.push(cur);
        cur = [];
      }
    }
    if (cur.length >= 2) runs.push(cur);
    if (closed && runs.length > 1 && visFlags[0] && visFlags[n - 1]) {
      runs[0] = runs.pop().concat(runs[0]);
    }
    return runs;
  }

  function traceRuns(ctx, runs) {
    ctx.beginPath();
    for (const run of runs) {
      ctx.moveTo(run[0].x, run[0].y);
      for (let i = 1; i < run.length; i++) {
        ctx.lineTo(run[i].x, run[i].y);
      }
    }
  }

  function drawFestiveScarf(ctx, skel, opts, layer, hState, dt) {
    const neck = skel.neck;
    const chest = skel.chest;
    const head = skel.head;
    const neckUp = norm3(sub3(head, chest), V3(0, 1, 0));
    const headFwd = norm3(skel.headAxes.z, V3(0, 0, 1));
    let fwd = add3(headFwd, neckUp, -dot3(headFwd, neckUp));
    if (len3(fwd) < 0.08) fwd = skel._.F.dir(V3(0, 0, 1));
    fwd = norm3(fwd, V3(0, 0, 1));
    const right = norm3(cross3(neckUp, fwd), V3(1, 0, 0));

    const anchor = lerp3(chest, neck, 0.54);
    const neck2 = project(anchor);
    const rx = 13.0;
    const rz = 12.2;

    if (layer === 'front' && hState && dt > 0) {
      const sc = opts.scale || 1;
      const wx = (opts.x || 0) / sc + neck2.x;
      const wy = (opts.y || 0) / sc + neck2.y;
      stepSpring2D(hState.scarf, wx, wy, dt, 62, 6.4, 21, 0.72);
    }

    // 3D collar ring sampled around neck; continuous smooth runs prevent any dotted seams
    const N = 24;
    const ring = [];
    const ringVis = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const p3 = add3(add3(anchor, right, cos(a) * rx), fwd, sin(a) * rz);
      const p2 = project(p3);
      p2.idx = i;
      ring.push(p2);
      const vis = isVisibleInFront(p2.x, p2.y, p2.depth, 2.4, 0);
      ringVis.push(layer === 'front' ? vis : !vis);
    }
    const collarRuns = collectRuns(ring, ringVis, true);

    // Trailing scarf tail oriented in 3D space + 2D spring sway
    const tailBase3 = add3(add3(anchor, fwd, rz * 0.92), right, rx * 0.42);
    const tailCtrl3 = add3(add3(add3(tailBase3, fwd, 4.2), right, 2.8), V3(0, -1, 0), 8.2);
    const tailTip3 = add3(add3(add3(tailBase3, fwd, 7.0), right, 5.2), V3(0, -1, 0), 16.0);
    const tailBase2 = project(tailBase3);
    const tailCtrl2 = project(tailCtrl3);
    const tailTip2 = project(tailTip3);
    const sw = hState ? hState.scarf : { ox: 0, oy: 0 };
    const tipX = tailTip2.x + sw.ox;
    const tipY = tailTip2.y + sw.oy * 0.65 + min(4, abs(sw.ox) * 0.14);
    const ctrlX = tailCtrl2.x + sw.ox * 0.46;
    const ctrlY = tailCtrl2.y + sw.oy * 0.3;

    const tailMidX = (tailBase2.x + 2 * ctrlX + tipX) * 0.25;
    const tailMidY = (tailBase2.y + 2 * ctrlY + tipY) * 0.25;
    const tailMidD = (tailBase2.depth + tailTip2.depth) * 0.5;
    const tailVis = isVisibleInFront(tailMidX, tailMidY, tailMidD + 0.8, 2.4, 0);

    if ((layer === 'front' && tailVis) || (layer === 'back' && !tailVis)) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(tailBase2.x, tailBase2.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 9.6;
      ctx.stroke();

      ctx.strokeStyle = '#D62828';
      ctx.lineWidth = 5.4;
      ctx.stroke();

      const gx0 = mix(ctrlX, tipX, 0.55);
      const gy0 = mix(ctrlY, tipY, 0.55);
      const gx1 = mix(ctrlX, tipX, 0.78);
      const gy1 = mix(ctrlY, tipY, 0.78);
      ctx.beginPath();
      ctx.moveTo(gx0, gy0);
      ctx.lineTo(gx1, gy1);
      ctx.strokeStyle = '#E9B53A';
      ctx.lineWidth = 4.8;
      ctx.stroke();
      ctx.restore();
    }

    if (collarRuns.length) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      traceRuns(ctx, collarRuns);
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 10.0;
      ctx.stroke();

      traceRuns(ctx, collarRuns);
      ctx.strokeStyle = '#C9242B';
      ctx.lineWidth = 5.8;
      ctx.stroke();

      // Subtle festive stripes along continuous collar
      for (const run of collarRuns) {
        for (let i = 0; i < run.length - 1; i++) {
          if (run[i].idx % 4 === 0) {
            ctx.beginPath();
            ctx.moveTo(run[i].x, run[i].y);
            ctx.lineTo(run[i + 1].x, run[i + 1].y);
            ctx.strokeStyle = run[i].idx % 8 === 0 ? '#E9B53A' : '#267346';
            ctx.lineWidth = 5.0;
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    // Golden jingle bell at front of collar
    const bell3 = add3(add3(anchor, fwd, rz * 1.12), neckUp, -2.2);
    const bell2 = project(bell3);
    const bx = bell2.x + sw.ox * 0.14;
    const by = bell2.y + sw.oy * 0.08;
    const bellVis = isVisibleInFront(bx, by, bell2.depth, 2.2, 0);
    if ((layer === 'front' && bellVis) || (layer === 'back' && !bellVis)) {
      const r = 4.0;
      ctx.save();
      ctx.beginPath();
      ctx.arc(bx, by, r + 1.8, 0, TAU);
      ctx.fillStyle = COLORS.sticker;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(bx, by, r, 0, TAU);
      ctx.fillStyle = '#E9B53A';
      ctx.fill();

      ctx.strokeStyle = '#B27E14';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(bx - r * 0.55, by + r * 0.25);
      ctx.lineTo(bx + r * 0.55, by + r * 0.25);
      ctx.strokeStyle = '#5C3D06';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(bx, by + r * 0.25, 0.9, 0, TAU);
      ctx.fillStyle = '#5C3D06';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(bx - r * 0.32, by - r * 0.32, r * 0.28, 0, TAU);
      ctx.fillStyle = '#FFF4C8';
      ctx.fill();
      ctx.restore();
    }
  }

  function drawReindeerAntlers(ctx, skel, layer) {
    const hp = skel._.hp;
    const hAx = skel.headAxes;
    const sk = DIM.skull;
    const skullMask = 1 << PART_SKULL;
    const headAndEarsMask = skullMask | (1 << PART_EARL) | (1 << PART_EARR);

    // Camera-facing helper for points on the skull ellipsoid
    const skullFacing = (lx, ly, lz) => {
      const nlx = lx / (sk[0] * sk[0]);
      const nly = ly / (sk[1] * sk[1]);
      const nlz = lz / (sk[2] * sk[2]);
      const wn = norm3(
        V3(
          hAx.x.x * nlx + hAx.y.x * nly + hAx.z.x * nlz,
          hAx.x.y * nlx + hAx.y.y * nly + hAx.z.y * nlz,
          hAx.x.z * nlx + hAx.y.z * nly + hAx.z.z * nlz
        ),
        V3(0, 1, 0)
      );
      return wn.z * CE + wn.y * SE;
    };

    const headFwdNorm = norm3(hAx.z, V3(0, 0, 1));
    const headFwdCam = headFwdNorm.z * CE + headFwdNorm.y * SE;
    const facingAway = headFwdCam < -0.22;

    // 1. 3D Festive Headband (обруч) sitting snugly on the skull, forward of the ears (lz ≈ 5.0)
    const N = 24;
    const bandPts = [];
    const bandVis = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const ang = mix(-1.12, 1.12, t);
      const lx = sin(ang) * 26.0;
      const ly = cos(ang) * 20.6 + 0.6;
      const lz = 5.4 - cos(ang) * 0.6;
      const p2 = project(hp(lx, ly, lz));
      bandPts.push(p2);

      const facing = skullFacing(lx, ly, lz);
      const bodyClear = isVisibleInFront(p2.x, p2.y, p2.depth, 2.0, headAndEarsMask);
      let vis;
      if (facingAway) {
        // Viewed from behind: ears sit in front of the headband; only the unobstructed crown peeks through
        vis = bodyClear && abs(ang) < 0.72 && facing > 0.12 && isVisibleInFront(p2.x, p2.y, p2.depth, 1.4, skullMask);
      } else {
        // Viewed from front, 3/4, or side: headband sits forward of ears, so ear base metaballs don't chop it
        vis = bodyClear && facing > -0.1;
      }
      bandVis.push(layer === 'front' ? vis : !vis);
    }
    const bandRuns = collectRuns(bandPts, bandVis, false);

    if (bandRuns.length) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      traceRuns(ctx, bandRuns);
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 7.0;
      ctx.stroke();

      traceRuns(ctx, bandRuns);
      ctx.strokeStyle = '#C9242B';
      ctx.lineWidth = 3.4;
      ctx.stroke();

      traceRuns(ctx, bandRuns);
      ctx.strokeStyle = '#E8484E';
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.restore();
    }

    // 2. Two whole, continuous antlers mounted cleanly on the headband (lz ≈ 4.9, forward of ears)
    const antData = [1, -1]
      .map((side) => {
        const rx = side * 11.4;
        const ry = 19.2;
        const rz = 4.9;
        const root = hp(rx, ry, rz);
        const mid = hp(side * 17.5, 31.6, 4.4);
        const top = hp(side * 23.6, 43.6, 2.8);
        const t1b = hp(side * 15.2, 27.6, 4.6);
        const t1t = hp(side * 9.2, 36.6, 8.2);
        const t2b = hp(side * 19.6, 36.8, 3.6);
        const t2t = hp(side * 27.4, 38.8, 6.2);
        const t3b = hp(side * 20.2, 38.2, 3.4);
        const t3t = hp(side * 16.8, 46.0, 2.0);
        const pts = [root, mid, top, t1b, t1t, t2b, t2t, t3b, t3t].map(project);

        const bodyClear = isVisibleInFront(pts[1].x, pts[1].y, pts[1].depth, 2.5, headAndEarsMask);
        const rootFacing = skullFacing(rx, ry, rz);
        // When facing away, antlers sit in 'back' so ears naturally overlap their bases while branches rise above
        const rootVis = !facingAway && bodyClear && rootFacing > -0.14;
        return { depth: pts[0].depth, pts, rootVis };
      })
      .sort((a, b) => a.depth - b.depth);

    for (const ant of antData) {
      if ((layer === 'front' && !ant.rootVis) || (layer === 'back' && ant.rootVis)) continue;

      const [root, mid, top, t1b, t1t, t2b, t2t, t3b, t3t] = ant.pts;
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(root.x, root.y);
        ctx.quadraticCurveTo(mid.x, mid.y, top.x, top.y);
        ctx.moveTo(t1b.x, t1b.y);
        ctx.lineTo(t1t.x, t1t.y);
        ctx.moveTo(t2b.x, t2b.y);
        ctx.lineTo(t2t.x, t2t.y);
        ctx.moveTo(t3b.x, t3b.y);
        ctx.lineTo(t3t.x, t3t.y);
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      trace();
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 7.4;
      ctx.stroke();

      trace();
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(root.x - 0.5, root.y - 0.5);
      ctx.quadraticCurveTo(mid.x - 0.5, mid.y - 0.5, top.x - 0.5, top.y - 0.5);
      ctx.strokeStyle = '#A36E44';
      ctx.lineWidth = 1.15;
      ctx.stroke();

      // Red velvet base cuff on headband
      ctx.beginPath();
      ctx.arc(root.x, root.y, 2.8, 0, TAU);
      ctx.fillStyle = '#C9242B';
      ctx.fill();
      ctx.restore();
    }
  }

  function drawEarHats(ctx, skel, layer) {
    const ears = [
      { ear: skel.earL, part: PART_EARL },
      { ear: skel.earR, part: PART_EARR },
    ].map(({ ear, part }) => {
      const cuffCenter = lerp3(ear.base, ear.tip, 0.56);
      const earDir = norm3(sub3(ear.tip, ear.base), V3(0, 1, 0));
      const hatTip3 = add3(ear.tip, earDir, 6.8);
      const c2 = project(cuffCenter);
      const t2 = project(hatTip3);
      const midX = (c2.x + t2.x) * 0.5;
      const midY = (c2.y + t2.y) * 0.5;
      const midD = (c2.depth + t2.depth) * 0.5;
      return { part, c2, t2, midX, midY, midD };
    }).sort((a, b) => a.midD - b.midD);

    for (const { part, c2, t2, midX, midY, midD } of ears) {
      const selfMask = 1 << part;
      const isFront = isVisibleInFront(midX, midY, midD, 1.8, selfMask);
      if ((layer === 'front' && !isFront) || (layer === 'back' && isFront)) continue;

      const dx = t2.x - c2.x;
      const dy = t2.y - c2.y;
      const len = hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const halfW = 5.8;

      const lX = c2.x + nx * halfW;
      const lY = c2.y + ny * halfW;
      const rX = c2.x - nx * halfW;
      const rY = c2.y - ny * halfW;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      ctx.beginPath();
      ctx.moveTo(lX, lY);
      ctx.lineTo(t2.x, t2.y);
      ctx.lineTo(rX, rY);
      ctx.closePath();
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 5.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(t2.x, t2.y, 4.4, 0, TAU);
      ctx.fillStyle = COLORS.sticker;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(lX, lY);
      ctx.lineTo(t2.x, t2.y);
      ctx.lineTo(rX, rY);
      ctx.closePath();
      ctx.fillStyle = '#D62828';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(lX, lY);
      ctx.lineTo(rX, rY);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4.0;
      ctx.stroke();
      ctx.strokeStyle = '#DFDFD9';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(t2.x, t2.y, 2.6, 0, TAU);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#DFDFD9';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawSantaHat(ctx, skel, opts, layer, hState, dt) {
    const hp = skel._.hp;
    const headMask = (1 << PART_SKULL) | (1 << PART_EARL) | (1 << PART_EARR);
    const brimC = project(hp(0, 18.8, 0.2));

    if (layer === 'front' && hState && dt > 0) {
      const sc = opts.scale || 1;
      const wx = (opts.x || 0) / sc + brimC.x;
      const wy = (opts.y || 0) / sc + brimC.y;
      stepSpring2D(hState.hat, wx, wy, dt, 70, 6.0, 22, 0.85);
    }

    // Whole hat goes behind body/tail if curled or rolled so body occludes head
    const hatInFront = isVisibleInFront(brimC.x, brimC.y, brimC.depth, 2.0, headMask);

    // 3D Brim ring sitting snugly on the crown between the ears
    const N = 20;
    const brimPts = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const lx = cos(a) * 13.8;
      const lz = sin(a) * 11.6 + 0.2;
      const ly = 18.2 - 0.8 * cos(a) * cos(a);
      brimPts.push(project(hp(lx, ly, lz)));
    }

    // Find leftmost and rightmost projected brim points and trace the camera-facing 3D arc between them
    let leftIdx = 0;
    let rightIdx = 0;
    for (let i = 1; i < N; i++) {
      if (brimPts[i].x < brimPts[leftIdx].x) leftIdx = i;
      if (brimPts[i].x > brimPts[rightIdx].x) rightIdx = i;
    }

    const buildArc = (step) => {
      const arc = [];
      let depthSum = 0;
      let idx = leftIdx;
      for (let k = 0; k <= N; k++) {
        arc.push(brimPts[idx]);
        depthSum += brimPts[idx].depth;
        if (idx === rightIdx) break;
        idx = (idx + step + N) % N;
      }
      return { arc, avgDepth: depthSum / arc.length };
    };
    const arcA = buildArc(1);
    const arcB = buildArc(-1);
    const frontArc = arcA.avgDepth >= arcB.avgDepth ? arcA.arc : arcB.arc;
    const leftPt = frontArc[0];
    const rightPt = frontArc[frontArc.length - 1];
    const brimMid = frontArc[Math.floor(frontArc.length / 2)];

    const mid2 = project(hp(2.5, 36.8, -2.5));
    const tip2 = project(hp(17.8, 27.6, -6.2));
    const sw = hState ? hState.hat : { ox: 0, oy: 0 };
    const pomX = tip2.x + sw.ox;
    const pomY = tip2.y + sw.oy;
    const ctrlX = mid2.x + sw.ox * 0.45;
    const ctrlY = mid2.y + sw.oy * 0.42;

    // Direction-aware cone silhouette (prevents twisting/pinching when cat turns 180°)
    const pomRight = pomX >= brimC.x;
    const outerPt = pomRight ? leftPt : rightPt;
    const innerPt = pomRight ? rightPt : leftPt;
    const s = pomRight ? 1 : -1;

    const outerCtrlX = ctrlX - s * 4.5;
    const outerCtrlY = min(ctrlY - 4.0, min(outerPt.y, pomY) - 4.0);
    const innerCtrlX = mix(innerPt.x, pomX, 0.45) - s * 1.5;
    const innerCtrlY = mix(innerPt.y, pomY, 0.55) - 2.0;

    // Pompom can tuck behind skull when drooping directly behind the head
    const pomInFront = hatInFront && isVisibleInFront(pomX, pomY, tip2.depth, 3.5, 0);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawPompom = () => {
      ctx.beginPath();
      ctx.arc(pomX, pomY, 7.2, 0, TAU);
      ctx.fillStyle = COLORS.sticker;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(pomX, pomY, 4.9, 0, TAU);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#DCDCD5';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    };

    const traceFrontArc = (yOff = 0) => {
      ctx.beginPath();
      ctx.moveTo(frontArc[0].x, frontArc[0].y + yOff);
      for (let i = 1; i < frontArc.length; i++) {
        ctx.lineTo(frontArc[i].x, frontArc[i].y + yOff);
      }
    };

    if (layer === 'back' && !pomInFront) {
      drawPompom();
    }

    if ((layer === 'front' && hatInFront) || (layer === 'back' && !hatInFront)) {
      const traceCone = () => {
        ctx.beginPath();
        ctx.moveTo(outerPt.x, outerPt.y);
        ctx.quadraticCurveTo(outerCtrlX, outerCtrlY, pomX, pomY);
        ctx.quadraticCurveTo(innerCtrlX, innerCtrlY, innerPt.x, innerPt.y);
        if (pomRight) {
          for (let i = frontArc.length - 2; i >= 0; i--) {
            ctx.lineTo(frontArc[i].x, frontArc[i].y);
          }
        } else {
          for (let i = 1; i < frontArc.length; i++) {
            ctx.lineTo(frontArc[i].x, frontArc[i].y);
          }
        }
        ctx.closePath();
      };

      // 1. Clean single sticker outline for entire hat + 3D brim
      traceCone();
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 6.0;
      ctx.stroke();

      traceFrontArc(0);
      ctx.strokeStyle = COLORS.sticker;
      ctx.lineWidth = 11.4;
      ctx.stroke();

      // 2. Smooth crimson cone fill + direction-aware shadow fold on drooping side
      traceCone();
      ctx.fillStyle = '#D62828';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(innerPt.x, innerPt.y);
      ctx.quadraticCurveTo(innerCtrlX, innerCtrlY, pomX, pomY);
      ctx.quadraticCurveTo(mix(brimMid.x, pomX, 0.55), mix(ctrlY, pomY, 0.35), brimMid.x + s * 1.5, brimMid.y);
      ctx.closePath();
      ctx.fillStyle = '#B01E1E';
      ctx.fill();

      // 3. Smooth fluffy white 3D brim cuff
      traceFrontArc(0);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 7.0;
      ctx.stroke();

      traceFrontArc(2.0);
      ctx.strokeStyle = '#DCDCD5';
      ctx.lineWidth = 1.0;
      ctx.stroke();
    }

    if (layer === 'front' && pomInFront) {
      drawPompom();
    }

    ctx.restore();
  }

  function drawAccessories(ctx, skel, opts, layer) {
    const acc = opts.accessories;
    if (!acc) return;
    const hState = opts.holidayState || null;
    const dt = opts.dt || 0;
    if (acc.festiveScarf) drawFestiveScarf(ctx, skel, opts, layer, hState, dt);
    if (acc.reindeerAntlers) drawReindeerAntlers(ctx, skel, layer);
    if (acc.earHats) drawEarHats(ctx, skel, layer);
    if (acc.santaHat) drawSantaHat(ctx, skel, opts, layer, hState, dt);
  }

  function drawCat(ctx, pose, options) {
    const opts = options || {};
    const scale = opts.scale || 1;
    let pixelScale = scale;
    if (ctx.getTransform) {
      const m = ctx.getTransform();
      pixelScale *= hypot(m.a, m.b) || 1;
    }

    const hiRes = pixelScale > 3;
    const dirStep = hiRes ? 1 : 2;
    const skel = solveSkeleton(pose);

    buildBlobs(skel, pose, false);
    ctx.save();
    ctx.translate(opts.x || 0, opts.y || 0);
    ctx.scale(scale, scale);

    if (opts.shadow !== false) drawGroundShadow(ctx, pose, hiRes);
    if (opts.fx !== false) drawFx(ctx, pose, { layer: 'back' }, skel);
    if (opts.accessories) drawAccessories(ctx, skel, opts, 'back');

    if (hiRes) buildBlobs(skel, pose, true);
    computeSupportPoints(dirStep);
    evaluateSDF(pixelScale, dirStep, skel, pose);

    if (opts.outline !== false) {
      ctx.fillStyle = COLORS.sticker;
      traceSmoothLoops(ctx, extractContours(fieldUnion, DIM.outline, 6));
      ctx.fill();
    }

    ctx.fillStyle = BLACK_COAT.fur;
    traceSmoothLoops(ctx, extractContours(fieldUnion, 0, 1));
    ctx.fill();

    drawFaceAndSpinner(ctx, skel, pose, pixelScale, hiRes);
    if (opts.rim !== false) drawDepthRimContours(ctx, pixelScale, skel);
    if (opts.accessories) drawAccessories(ctx, skel, opts, 'front');

    if (opts.fx !== false) {
      drawFx(
        ctx,
        pose,
        {
          layer: 'front',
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

  const CatRig = {
    solve: solveSkeleton,
    draw: drawCat,
    drawFx,
    createHolidayState,
    project,
    DIM,
    COLORS,
    COATS,
    ELEVATION,
    coat: 'black',
  };

  global.CatRig = CatRig;
})(typeof globalThis !== 'undefined' ? globalThis : window);
