/**
 * CatCursor Web Application (#play & Frame-by-Frame #sheet) — Black Cat Edition
 */
(function () {
  'use strict';

  const $id = (id) => document.getElementById(id);
  let petType = 'cat';
  const getClipBank = () => (petType === 'macaw' && window.MacawClips ? window.MacawClips : window.CatClips);
  const getRig = () => (petType === 'macaw' && window.MacawRig ? window.MacawRig : window.CatRig);
  let CLIPS = window.CatClips.clips;
  const CLIP_NAMES = window.CatClips.names;
  const CatRig = window.CatRig;
  const CatController = window.CatController;
  const YarnBall = window.YarnBall;
  const OrnamentBall = window.OrnamentBall;
  const SnowballToy = window.SnowballToy;
  const HolidayEffects = window.HolidayEffects;
  const CatAudio = window.CatAudio;

  const TAU = Math.PI * 2;
  const SE = Math.sin(CatRig.ELEVATION);
  const CE = Math.cos(CatRig.ELEVATION);
  const DEFAULT_YAW = -Math.PI / 4;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  const docEl = document.documentElement;
  const reducedMotionMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const hoverMQ = matchMedia('(any-hover: hover)');
  docEl.style.setProperty('--tilt', String(SE));

  // Cursor hide toggle (persisted)
  let hideCursorPref = true;
  try {
    const savedHide = localStorage.getItem('cat-cursor-hide');
    if (savedHide != null) hideCursorPref = savedHide !== 'off';
  } catch (_) {}

  const btnHideCursor = $id('hide-cursor');
  function syncHideCursorUI() {
    docEl.classList.toggle('live', hideCursorPref);
    if (btnHideCursor) {
      btnHideCursor.setAttribute('aria-pressed', String(hideCursorPref));
    }
  }
  syncHideCursorUI();
  if (btnHideCursor) {
    btnHideCursor.addEventListener('click', () => {
      hideCursorPref = !hideCursorPref;
      try {
        localStorage.setItem('cat-cursor-hide', hideCursorPref ? 'on' : 'off');
      } catch (_) {}
      syncHideCursorUI();
    });
    for (const ev of ['pointerdown', 'pointerup']) {
      btnHideCursor.addEventListener(ev, (e) => e.stopPropagation());
    }
  }

  function setupCanvas2D(canvas, w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ctx = canvas.getContext('2d');
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function drawClipAt(ctx, clipName, u, yaw, drawOpts) {
    const pose = CLIPS[clipName].pose(u, yaw);
    pose.root.yaw += yaw;
    getRig().draw(ctx, pose, drawOpts);
  }

  // --- Viewport & Controller ---
  const catCanvas = $id('cat');
  const overCanvas = $id('over');
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let catCtx = setupCanvas2D(catCanvas, viewW, viewH);
  let overCtx = null;
  let isTouchMode = matchMedia('(hover: none)').matches;
  let activeView = '';

  const isSmallScreen = () => Math.min(viewW, viewH) < 560;
  const playTopY = () => (isSmallScreen() ? 62 : 74);
  const playBotY = () => ($id('moves').offsetTop || viewH - 144) - 16;
  const catBaseScale = () => (activeView !== 'play' && activeView ? 0.85 : isSmallScreen() ? 1.3 : 1.16);

  const routeFromHash = () => (location.hash === '#sheet' ? 'sheet' : 'play');

  const controller = CatController.create({
    x: viewW / 2 - 34,
    y: routeFromHash() === 'sheet' ? 98 : viewH * 0.54,
    scale: catBaseScale(),
    reducedMotion: reducedMotionMQ.matches,
  });
  controller.setBounds(viewW, viewH);

  let currentCatState = 'idle';
  let lastSnapshot = null;
  let mousePos = null;
  let controllerAttached = false;

  controller.on('state', (e) => {
    currentCatState = e.state;
  });

  function ensureAttached() {
    if (controllerAttached) return;
    controllerAttached = true;
    controller.attach(window);
    if (mousePos && !isTouchMode) {
      controller.pointerMove(mousePos.x, mousePos.y, performance.now());
    }
  }

  // --- Audio & Volume Slider (#vol) ---
  const audio = CatAudio.create();
  const btnSound = $id('sound');

  // --- Pet Switcher Pill (Cat / Hyacinth Macaw) ---
  const btnPetToggle = $id('pet-toggle');
  if (btnPetToggle) {
    try {
      const savedPet = localStorage.getItem('cat-cursor-pet');
      if (savedPet === 'macaw') {
        petType = 'macaw';
        CLIPS = getClipBank().clips;
        controller.setPetType('macaw');
        audio.setPetType('macaw');
      }
    } catch (_) {}
    const syncPetBtn = () => {
      btnPetToggle.textContent = petType === 'macaw' ? 'Ара' : 'Кот';
      btnPetToggle.setAttribute('aria-pressed', String(petType === 'macaw'));
    };
    syncPetBtn();
    btnPetToggle.addEventListener('click', () => {
      petType = petType === 'macaw' ? 'cat' : 'macaw';
      CLIPS = getClipBank().clips;
      controller.setPetType(petType);
      audio.setPetType(petType);
      try { localStorage.setItem('cat-cursor-pet', petType); } catch (_) {}
      syncPetBtn();
      if (typeof invalidateAllStrips === 'function') invalidateAllStrips();
    });
    for (const ev of ['pointerdown', 'pointerup']) {
      btnPetToggle.addEventListener(ev, (e) => e.stopPropagation());
    }
  }
  const volEl = $id('vol');
  const volState = {
    level: audio.getVolume(),
    mute: audio.isMuted(),
    pointerId: null,
    hideTimer: 0,
    pulseTimer: 0,
  };

  function syncSoundButton() {
    const on = !audio.isMuted();
    btnSound.setAttribute('aria-pressed', String(on));
    btnSound.title = on ? 'Sound on' : 'Sound off';
  }

  function renderVolBar(shownLevel) {
    const isMuted = volState.mute || shownLevel <= 0;
    volEl.classList.toggle('mute', volState.mute);
    volEl.setAttribute('aria-valuenow', String(Math.round(shownLevel)));
    volEl.setAttribute('aria-valuetext', volState.mute ? 'Muted' : Math.round(shownLevel) + '%');
    volEl.firstElementChild.style.transform = `scaleY(${clamp(shownLevel, 0, 100) / 100})`;
    for (const [cls, show] of [['w1', !isMuted], ['w2', !isMuted && shownLevel > 50], ['x', isMuted]]) {
      const node = volEl.querySelector('.' + cls);
      if (node) node.style.display = show ? '' : 'none';
    }
  }

  function revealVolBar() {
    clearTimeout(volState.hideTimer);
    volEl.classList.toggle('on', activeView === 'play');
    volState.hideTimer = setTimeout(() => {
      if (volState.pointerId == null) volEl.classList.remove('on');
    }, 1600);
  }

  function setVolumeLevel(val) {
    clearTimeout(volState.pulseTimer);
    volState.level = clamp(val, 0, 100);
    audio.setVolume(volState.level);
    audio.setMuted(volState.mute);
    syncSoundButton();
    renderVolBar(volState.level);
    revealVolBar();
  }

  function pulseVolBar() {
    clearTimeout(volState.pulseTimer);
    if (volState.mute) {
      volState.mute = false;
      audio.setMuted(false);
      syncSoundButton();
    }
    renderVolBar(volState.level > 80 ? volState.level - 20 : volState.level + 20);
    revealVolBar();
    volState.pulseTimer = setTimeout(() => {
      renderVolBar(volState.level);
      revealVolBar();
    }, 800);
  }

  function layoutVolBar() {
    const top = playTopY();
    const avail = playBotY() - top;
    const w = isSmallScreen() ? 32 : 40;
    const h = Math.min(isSmallScreen() ? 200 : 230, Math.max(120, avail - 28));
    const left = isSmallScreen() ? 14 : 28;
    const y = top + (avail - h) / 2;
    Object.assign(volEl.style, {
      left: left + 'px',
      top: y + 'px',
      width: w + 'px',
      height: h + 'px',
    });
  }

  function scrubVolumeFromEvent(e) {
    const rect = volEl.getBoundingClientRect();
    const prev = volState.level;
    const next = clamp(Math.round(((rect.bottom - e.clientY) / rect.height) * 100), 0, 100);
    volState.mute = false;
    setVolumeLevel(next);
    if (next !== prev) controller.meow(next > prev ? 1 : 0);
  }

  btnSound.addEventListener('click', () => {
    volState.mute = !volState.mute;
    audio.setMuted(volState.mute);
    if (!volState.mute) audio.unlock();
    syncSoundButton();
    renderVolBar(volState.level);
    revealVolBar();
  });
  for (const ev of ['pointerdown', 'pointerup']) {
    btnSound.addEventListener(ev, (e) => e.stopPropagation());
  }

  for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend']) {
    window.addEventListener(ev, () => audio.unlock(), { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.stopAll();
  });

  window.addEventListener(
    'keydown',
    (e) => {
      const m = /Volume(Up|Down|Mute)$/.exec(e.key || '') || /Volume(Up|Down|Mute)$/.exec(e.code || '');
      if (m) {
        if (m[1] === 'Mute') {
          if (!e.repeat) volState.mute = !volState.mute;
          setVolumeLevel(volState.level);
        } else {
          volState.mute = false;
          setVolumeLevel(volState.level + (m[1] === 'Up' ? 4 : -4));
        }
      }
    },
    true
  );

  volEl.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button || volState.pointerId != null) return;
    volState.pointerId = e.pointerId;
    volEl.classList.add('held');
    try {
      volEl.setPointerCapture(e.pointerId);
    } catch (_) {}
    scrubVolumeFromEvent(e);
  });
  volEl.addEventListener('pointermove', (e) => {
    if (e.pointerId === volState.pointerId) scrubVolumeFromEvent(e);
    else revealVolBar();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    volEl.addEventListener(ev, (e) => {
      e.stopPropagation();
      if (e.pointerId === volState.pointerId) {
        volState.pointerId = null;
        volEl.classList.remove('held');
        revealVolBar();
      }
    });
  }
  volEl.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 4, ArrowRight: 4, ArrowDown: -4, ArrowLeft: -4 }[e.key];
    if (step) {
      e.preventDefault();
      volState.mute = false;
      setVolumeLevel(volState.level + step);
      controller.meow(step > 0 ? 1 : 0);
    }
  });

  syncSoundButton();
  renderVolBar(volState.level);

  controller.on('hit', (e) => audio.paw(e.side));
  controller.on('meow', (e) => audio.meow(e.loud, e.sleepy));
  controller.on('state', (e) => audio.change(e.state, e.prev));

  // --- Holiday Features State (All Off by Default) ---
  const holiday = {
    santaHat: false,
    earHats: false,
    reindeerAntlers: false,
    festiveScarf: false,
    yarnVisible: true,
    ornamentVisible: false,
    snowballVisible: false,
    snowballGrow: false,
    snowEffects: false,
    sleepSnowfall: false,
    holidaySounds: false,
  };
  const holidayState = CatRig.createHolidayState();
  const holidayFx = HolidayEffects.create();
  let prevCatScreen = null;
  let bellAccum = 0;

  const btnHoliday = $id('holiday-toggle');
  const holidayPanel = $id('holiday-panel');
  if (btnHoliday && holidayPanel) {
    const syncHolidayPanel = () => {
      const inputs = holidayPanel.querySelectorAll('input[data-h]');
      inputs.forEach((inp) => {
        const k = inp.getAttribute('data-h');
        inp.checked = !!holiday[k];
        if (k === 'snowballGrow') {
          inp.closest('label').classList.toggle('disabled', !holiday.snowballVisible);
        }
      });
    };
    syncHolidayPanel();

    btnHoliday.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextOpen = holidayPanel.hidden;
      holidayPanel.hidden = !nextOpen;
      btnHoliday.setAttribute('aria-expanded', String(nextOpen));
    });
    for (const ev of ['pointerdown', 'pointerup']) {
      btnHoliday.addEventListener(ev, (e) => e.stopPropagation());
      holidayPanel.addEventListener(ev, (e) => e.stopPropagation());
    }
    holidayPanel.addEventListener('change', (e) => {
      const inp = e.target;
      const k = inp && inp.getAttribute && inp.getAttribute('data-h');
      if (!k || !(k in holiday)) return;
      holiday[k] = !!inp.checked;
      if (k === 'ornamentVisible' && holiday.ornamentVisible) {
        ornament.bounds(0, viewW, playTopY(), playBotY(), isSmallScreen() ? 1.2 : 1.15, true);
      }
      if (k === 'snowballVisible' && holiday.snowballVisible) {
        snowball.bounds(0, viewW, playTopY(), playBotY(), isSmallScreen() ? 1.2 : 1.15, true);
      }
      if (k === 'snowballGrow') {
        snowball.setGrow(holiday.snowballGrow);
      }
      if (k === 'holidaySounds') {
        audio.setHolidaySounds(holiday.holidaySounds);
      }
      if ((k === 'snowEffects' || k === 'sleepSnowfall') && !holiday.snowEffects && !holiday.sleepSnowfall) {
        holidayFx.clear();
      }
      syncHolidayPanel();
      lastPlayerSig = '';
    });
    window.addEventListener('pointerdown', (e) => {
      if (!holidayPanel.hidden && !(e.target.closest && e.target.closest('.holiday-menu-wrap'))) {
        holidayPanel.hidden = true;
        btnHoliday.setAttribute('aria-expanded', 'false');
      }
    });
  }

  // --- Toys & Click Ripples ---
  const yarn = YarnBall.create();
  const ornament = OrnamentBall.create();
  const snowball = SnowballToy.create();
  const allToys = [yarn, ornament, snowball];
  const isToyVisible = (t) =>
    t === yarn ? holiday.yarnVisible : t === ornament ? holiday.ornamentVisible : holiday.snowballVisible;

  const clickRipples = [];
  let prevCatFootprint = null;
  const heldToys = new WeakSet();

  controller.on('state', (e) => {
    if (holiday.festiveScarf && holiday.holidaySounds && (e.state === 'run' || e.state === 'roll' || e.state === 'spinFall')) {
      audio.bell(e.state === 'roll' ? 1.05 : 0.88);
      bellAccum = 0;
    }
  });

  controller.on('hit', ({ side, x, y }) => {
    if (activeView !== 'play') return;
    const sc = catBaseScale();
    if (!reducedMotionMQ.matches) {
      clickRipples.push({ x, y, t: 0, s: side === 'both' ? sc * 1.4 : sc, snow: holiday.snowEffects });
      if (holiday.snowEffects) {
        holidayFx.emitClickSnow(x, y, sc, side === 'both');
      }
    }
    const yaw = lastSnapshot ? lastSnapshot.pose.root.yaw : DEFAULT_YAW;
    for (const toy of allToys) {
      if (!isToyVisible(toy)) continue;
      const b = toy.b;
      const dx = b.x - x;
      const dz = b.z - y / SE;
      const dist = Math.hypot(dx, dz);
      if (dist > b.r + 26 * sc) continue;

      const sideBias = side === 'both' ? 0 : side === 'left' ? -0.22 : 0.22;
      const launchAng = yaw + sideBias;
      const pushOut = dist > 4 ? 0.45 / dist : 0;
      const lx = Math.sin(launchAng) + dx * pushOut;
      const lz = Math.cos(launchAng) + dz * pushOut;
      const lNorm = Math.hypot(lx, lz) || 1;
      const impulse = (760 + 160 * sc) * (side === 'both' ? 1.4 : 1);
      b.vx *= 0.2;
      b.vz *= 0.2;
      toy.push((lx / lNorm) * impulse, (lz / lNorm) * impulse, 210, side === 'both');
      if (holiday.holidaySounds) {
        if (toy === ornament) audio.ornament(side === 'both' ? 1.2 : 0.95);
        else if (toy === snowball) audio.snow(side === 'both' ? 1.25 : 0.95);
      }
    }
  });

  function collideCatWithToys(snap, dt, draggedToy) {
    const sc = snap.scale;
    const yaw = snap.pose.root.yaw;
    const catZ = snap.y / SE;
    const cx = snap.x + Math.sin(yaw) * 6 * sc;
    const cz = catZ + Math.cos(yaw) * 6 * sc;
    const vx = prevCatFootprint ? (snap.x - prevCatFootprint.x) / dt : 0;
    const vz = prevCatFootprint ? (catZ - prevCatFootprint.z) / dt : 0;
    prevCatFootprint = { x: snap.x, z: catZ };

    for (const toy of allToys) {
      if (!isToyVisible(toy) || toy === draggedToy) continue;
      const b = toy.b;
      if (b.y > b.r * 1.5) continue;
      const dx = b.x - cx;
      const dz = b.z - cz;
      const dist = Math.hypot(dx, dz) || 1;
      const minDist = 13 * sc + b.r;
      if (dist >= minDist) continue;

      const nx = dx / dist, nz = dz / dist;
      const relV = (vx - b.vx) * nx + (vz - b.vz) * nz;
      b.x += nx * (minDist - dist);
      b.z += nz * (minDist - dist);
      if (relV > 0) {
        toy.push(nx * relV * 1.12, nz * relV * 1.12, relV > 500 ? 90 : 0, false);
        if (holiday.holidaySounds && relV > 65) {
          const inten = Math.max(0.55, Math.min(1.2, relV / 420));
          if (toy === ornament) audio.ornament(inten);
          else if (toy === snowball) audio.snow(inten);
        }
      }
    }
  }

  // --- macOS Finder Desktop File Manager (meow.txt) ---
  const desktopFiles = (() => {
    const files = [];
    const trash = [];
    const TAG_COLORS = {
      Red: '#ff5147',
      Orange: '#ff9f0a',
      Yellow: '#ffd012',
      Green: '#32d058',
      Blue: '#2f8cff',
      Purple: '#bf5af2',
      Gray: '#98989d',
    };

    const DOC_PATH = 'M13 3.5h25.5L53 18v40.5a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2v-53a2 2 0 0 1 2-2z';
    const TXT_LINES = '<path d="M18 25h28M18 30h24M18 35h27M18 40h16" stroke="#c9c9ce" stroke-width="1.6" stroke-linecap="round"/>';
    const ZIP_ZIPPER = '<path d="M31 4v32" stroke="#a9a9ae" stroke-width="4" stroke-dasharray="2.4 2.4"/><rect x="28" y="35" width="6" height="9" rx="1.6" fill="#a9a9ae"/>';

    const iconSVG = (f) =>
      `<svg viewBox="0 0 64 64" aria-hidden="true">` +
      `<path d="${DOC_PATH}" fill="#fdfdfd" stroke="rgba(0,0,0,.2)" stroke-width=".7"/>` +
      `${f.kind === 'zip' ? ZIP_ZIPPER : TXT_LINES}` +
      `<path d="M38.5 3.5V16a2 2 0 0 0 2 2H53z" fill="#e9e9ec" stroke="rgba(0,0,0,.18)" stroke-width=".7" stroke-linejoin="round"/>` +
      `<text x="32" y="54.5" text-anchor="middle" font-size="9.5" font-weight="600" fill="#8c8c91">${f.kind === 'zip' ? 'ZIP' : 'TXT'}</text>` +
      `${
        f.kind === 'alias'
          ? '<rect x="6" y="46" width="16" height="16" rx="3" fill="#fff" stroke="rgba(0,0,0,.25)" stroke-width=".7"/><path d="M10 58.5c0-5 2.5-7 7-7M14 48.7l3.5 2.8-3.5 2.8" fill="none" stroke="#111" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
          : ''
      }</svg>`;

    const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    const deskBounds = () => {
      const k = isSmallScreen() ? 0.86 : 1;
      const top = playTopY();
      return {
        k,
        x: 0,
        y: top,
        w: Math.max(40, viewW - 92 * k),
        h: Math.max(0, playBotY() - top - 100 * k),
      };
    };

    function applyPos(f) {
      const b = deskBounds();
      f.el.style.setProperty('--k', String(b.k));
      f.el.style.left = b.x + f.x * b.w + 'px';
      f.el.style.top = b.y + f.y * b.h + 'px';
    }

    function moveFile(f, px, py) {
      const b = deskBounds();
      f.x = clamp((px - b.x) / b.w, 0, 1);
      f.y = b.h ? clamp((py - b.y) / b.h, 0, 1) : 0;
      applyPos(f);
    }

    function renderFile(f) {
      f.el.querySelector('.pic').innerHTML = iconSVG(f);
      f.el.querySelector('.name').innerHTML = (f.tag ? `<u style="background:${TAG_COLORS[f.tag]}"></u>` : '') + escHtml(f.name);
      f.el.setAttribute('aria-label', f.name);
    }

    function placeFreeSlot(f) {
      const b = deskBounds();
      const stepX = 96 * b.k;
      const stepY = 104 * b.k;
      for (let col = 0; col < 9; col++) {
        for (let row = 0; row * stepY <= b.h + 1; row++) {
          const sx = b.x + b.w - 10 * b.k - col * stepX;
          const sy = b.y + 6 * b.k + row * stepY;
          if (sx < b.x) break;
          if (
            files.every(
              (other) =>
                other === f ||
                Math.abs(parseFloat(other.el.style.left) - sx) > stepX * 0.7 ||
                Math.abs(parseFloat(other.el.style.top) - sy) > stepY * 0.7
            )
          ) {
            moveFile(f, sx, Math.min(sy, b.y + b.h));
            return;
          }
        }
      }
      f.x = Math.random();
      f.y = Math.random();
      applyPos(f);
    }

    function addFile(name, kind) {
      const el = document.createElement('div');
      const f = { el, name, kind, tag: '', x: 1, y: 0 };
      el.className = 'file';
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-haspopup', 'menu');
      el.innerHTML = '<span class="pic"></span><span class="name"></span>';
      el.file = f;

      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (!e.target.closest('input')) openContextMenu(f, e.clientX, e.clientY);
      });
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        openTextModal(f);
      });
      el.addEventListener('keydown', (e) => {
        if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        if (e.key === ' ') {
          openTextModal(f);
          return;
        }
        const r = el.getBoundingClientRect();
        openContextMenu(f, r.left + r.width / 2, r.top + r.height / 2, true);
      });

      $id('view-play').append(el);
      renderFile(f);
      files.push(f);
      placeFreeSlot(f);
      return f;
    }

    const uniqueName = (raw) => {
      const [, stem, ext] = /^(.*?)(\.[^.]*)?$/.exec(raw);
      let candidate = raw;
      let n = 2;
      while (files.some((f) => f.name === candidate)) {
        candidate = `${stem} ${n++}${ext || ''}`;
      }
      return candidate;
    };

    const copyName = (raw) => {
      const [, stem, ext] = /^(.*?)(\.[^.]*)?$/.exec(raw);
      return uniqueName(stem.replace(/ copy( \d+)?$/, '') + ' copy' + (ext || ''));
    };

    const selectFile = (target) => {
      for (const f of files) f.el.classList.toggle('sel', f === target);
    };

    const spawnExtra = (name, kind) => {
      if (files.length < 12) selectFile(addFile(name, kind));
    };

    function moveToTrash(f) {
      f.el.classList.add('gone');
      const idx = files.indexOf(f);
      if (idx >= 0) files.splice(idx, 1);
      trash.push(f);
      if (!files.length) {
        setTimeout(() => {
          if (!files.length) restoreTrash(true);
        }, 4000);
      }
    }

    function restoreTrash(preferTxt) {
      const idx = preferTxt ? trash.findIndex((f) => f.kind === 'txt') : trash.length - 1;
      const f = trash.splice(Math.max(0, idx), 1)[0];
      if (f) {
        files.push(f);
        applyPos(f);
        void f.el.offsetWidth;
        f.el.classList.remove('gone', 'sel');
      }
    }

    function startRename(f) {
      const nameSpan = f.el.querySelector('.name');
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.value = f.name;
      inp.spellcheck = false;
      inp.autocomplete = 'off';
      inp.setAttribute('aria-label', 'File name');
      nameSpan.style.display = 'none';
      f.el.append(inp);
      inp.focus();
      const dot = f.name.lastIndexOf('.');
      inp.setSelectionRange(0, dot > 0 ? dot : f.name.length);
      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        const val = inp.value.trim();
        if (commit && val && val !== f.name) f.name = uniqueName(val);
        inp.remove();
        nameSpan.style.display = '';
        renderFile(f);
      };
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      });
      inp.addEventListener('blur', () => finish(true));
    }

    let modalEl = null;
    function closeModal() {
      if (modalEl) modalEl.remove();
      modalEl = null;
    }

    function showModal(title, bodyHtml, width, height) {
      closeModal();
      modalEl = document.createElement('section');
      modalEl.className = 'mw';
      modalEl.setAttribute('role', 'dialog');
      modalEl.setAttribute('aria-label', title);
      modalEl.innerHTML = `<header><button type="button" aria-label="Close"></button><i></i><i></i><b>${escHtml(title)}</b></header>${bodyHtml}`;
      const b = deskBounds();
      const w = Math.min(width, viewW - 24);
      modalEl.style.width = w + 'px';
      if (height) modalEl.style.height = height + 'px';
      document.body.append(modalEl);
      modalEl.style.left = (viewW - w) / 2 + 'px';
      modalEl.style.top = Math.max(b.y + 4, (b.y + playBotY() - modalEl.offsetHeight) / 2) + 'px';
      modalEl.querySelector('button').onclick = closeModal;
    }

    const fileBodyText = (f) =>
      f.kind === 'zip'
        ? 'meow.txt\n(squeezed, but still a cat)'
        : 'meow\nmeow meow\nmeow meow meow\n\nTo do\n1. Nap\n2. Catch the yarn\n3. Nap again';

    const openTextModal = (f) => {
      showModal(f.name, `<div class="txt">${escHtml(fileBodyText(f))}</div>`, 340, 220);
      controller.meow(0.85);
    };

    function openInfoModal(f) {
      const kindLabel = { txt: 'Plain Text Document', zip: 'ZIP archive', alias: 'Alias' }[f.kind];
      const bytes = f.kind === 'zip' ? 214 : fileBodyText(f).length;
      const dateStr = new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
      showModal(
        f.name + ' Info',
        `<dl><dt>Kind:</dt><dd>${kindLabel}</dd><dt>Size:</dt><dd>${bytes} bytes (4 KB on disk)</dd><dt>Where:</dt><dd>Macintosh HD · Users · cat · Desktop</dd><dt>Created:</dt><dd>${dateStr}</dd><dt>Tags:</dt><dd>${f.tag || 'None'}</dd></dl>`,
        290
      );
    }

    let openMenus = [];
    let menuClosing = false;
    let submenuTimer = 0;

    const buildMenuSpec = (f) => [
      ['Open', () => openTextModal(f)],
      ['Open With', [['TextEdit (default)', () => openTextModal(f)], '-', ['App Store…'], ['Other…']]],
      '-',
      ['Move to Trash', () => moveToTrash(f)],
      '-',
      ['Get Info', () => openInfoModal(f)],
      ['Rename', () => startRename(f)],
      [`Compress “${f.name}”`, () => spawnExtra(uniqueName(f.name.replace(/\.zip$/, '') + '.zip'), 'zip')],
      ['Duplicate', () => spawnExtra(copyName(f.name), f.kind)],
      ['Make Alias', () => spawnExtra(uniqueName(f.name + ' alias'), 'alias')],
      ['Quick Look', () => openTextModal(f)],
      '-',
      ['Copy'],
      ['Share…'],
      '-',
      { tags: f },
      ['Tags…'],
      '-',
      ['Services', [['New TextEdit Window Containing Selection', () => openTextModal(f)]]],
    ];

    function closeMenusFrom(level = 0) {
      clearTimeout(submenuTimer);
      for (const m of openMenus.splice(level)) m.remove();
      if (!level) menuClosing = false;
    }

    function flashAndRunMenuAction(action, itemEl) {
      if (menuClosing) return;
      menuClosing = true;
      clearTimeout(submenuTimer);
      const snapshot = openMenus;
      itemEl.classList.remove('on');
      setTimeout(() => itemEl.classList.add('on'), 60);
      setTimeout(() => {
        if (openMenus !== snapshot && openMenus.length) return;
        for (const m of snapshot) m.classList.add('out');
        openMenus = [];
        menuClosing = false;
        if (action) action();
        setTimeout(() => {
          for (const m of snapshot) m.remove();
        }, 220);
      }, 130);
    }

    function mountMenu(items, x, y, altLeft) {
      const menu = document.createElement('div');
      const level = openMenus.length;
      menu.className = 'mm';
      menu.setAttribute('role', 'menu');
      menu.tabIndex = -1;

      const highlight = (el) => {
        for (const cur of menu.querySelectorAll('.on')) {
          if (cur !== el) cur.classList.remove('on');
        }
        if (el) el.classList.add('on');
      };

      for (const entry of items) {
        if (entry === '-') {
          menu.append(document.createElement('hr'));
          continue;
        }
        const row = document.createElement('div');
        if (entry.tags) {
          row.className = 'tags';
          for (const tagName in TAG_COLORS) {
            const dot = document.createElement('b');
            dot.style.backgroundColor = TAG_COLORS[tagName];
            dot.setAttribute('role', 'menuitemradio');
            dot.setAttribute('aria-label', tagName + ' tag');
            dot.setAttribute('aria-checked', String(entry.tags.tag === tagName));
            if (entry.tags.tag === tagName) dot.className = 'has';
            dot.onpointerenter = () => highlight(dot);
            dot.onclick = () =>
              flashAndRunMenuAction(() => {
                entry.tags.tag = entry.tags.tag === tagName ? '' : tagName;
                renderFile(entry.tags);
              }, dot);
            row.append(dot);
          }
          row.onpointerenter = () => {
            highlight(null);
            closeMenusFrom(level + 1);
          };
          menu.append(row);
          continue;
        }

        const [label, handler] = entry;
        const hasSub = Array.isArray(handler);
        row.setAttribute('role', 'menuitem');
        row.textContent = label;
        if (hasSub) {
          row.setAttribute('aria-haspopup', 'menu');
          row.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 6 9"><path d="M1.2 1l3.6 3.5L1.2 8"/></svg>');
        }
        const openSub = () => {
          if (openMenus[level + 1] && openMenus[level + 1].from === row) return;
          closeMenusFrom(level + 1);
          const r = row.getBoundingClientRect();
          mountMenu(handler, r.right + 1, r.top - 5, r.left - 1).from = row;
        };
        row.onpointerenter = () => {
          if (menuClosing) return;
          highlight(row);
          clearTimeout(submenuTimer);
          if (hasSub) submenuTimer = setTimeout(openSub, 120);
          else closeMenusFrom(level + 1);
        };
        row.onclick = () => (hasSub ? openSub() : flashAndRunMenuAction(handler, row));
        row.act = () => (hasSub ? openSub() : flashAndRunMenuAction(handler, row));
        menu.append(row);
      }

      menu.onpointerleave = () => {
        if (!menuClosing && !openMenus[level + 1]) highlight(null);
      };
      for (const ev of ['pointerdown', 'pointerup']) {
        menu.addEventListener(ev, (e) => {
          if (e.button === 2) e.preventDefault();
        });
      }

      document.body.append(menu);
      openMenus.push(menu);
      const mw = menu.offsetWidth, mh = menu.offsetHeight;
      if (x + mw > viewW - 4) x = altLeft != null ? altLeft - mw : x - mw;
      x = clamp(x, 4, Math.max(4, viewW - mw - 4));
      y = clamp(y, 4, Math.max(4, viewH - mh - 4));
      menu.style.left = Math.round(x) + 'px';
      menu.style.top = Math.round(y) + 'px';
      menu.light = highlight;
      return menu;
    }

    function openContextMenu(f, x, y, focusFirst) {
      closeMenusFrom(0);
      selectFile(f);
      const m = mountMenu(buildMenuSpec(f), x + 1, y + 1);
      m.owner = f;
      if (focusFirst) m.light(m.querySelector('[role="menuitem"]'));
    }

    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && trash.length && docEl.classList.contains('play') && !e.target.closest('input')) {
          e.preventDefault();
          restoreTrash(false);
          return;
        }
        if (!openMenus.length) {
          if (e.key === 'Escape') closeModal();
          return;
        }
        const topMenu = openMenus[openMenus.length - 1];
        const items = [...topMenu.querySelectorAll('[role="menuitem"]')];
        const idx = items.findIndex((el) => el.classList.contains('on'));
        const cur = items[idx];
        if (e.key === 'Escape') {
          const owner = openMenus[0].owner;
          closeMenusFrom(0);
          if (owner) owner.el.focus({ preventScroll: true });
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          topMenu.light(items[(idx + (e.key === 'ArrowDown' ? 1 : idx < 0 ? 0 : -1) + items.length) % items.length]);
        } else if (e.key === 'ArrowRight' && cur && cur.getAttribute('aria-haspopup')) {
          cur.act();
          const sub = openMenus[openMenus.length - 1];
          if (sub !== topMenu) sub.light(sub.querySelector('[role="menuitem"]'));
        } else if (e.key === 'ArrowLeft' && openMenus.length > 1) {
          closeMenusFrom(openMenus.length - 1);
        } else if ((e.key === 'Enter' || e.key === ' ') && cur) {
          cur.act();
        } else {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
      },
      true
    );

    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.target.closest && e.target.closest('.mm, .mw')) return;
        const fEl = e.target.closest && e.target.closest('.file');
        if (openMenus.length) closeMenusFrom(0);
        selectFile(fEl ? fEl.file : null);
      },
      true
    );

    return {
      add: addFile,
      move: moveFile,
      openMenu: openContextMenu,
      openFile: openTextModal,
      relayout() {
        for (const f of files) applyPos(f);
      },
      leave() {
        closeMenusFrom(0);
        closeModal();
        selectFile(null);
      },
      get any() {
        return files.length;
      },
      get busy() {
        return !!(openMenus.length || modalEl);
      },
      overMenu(pt) {
        return (
          !!pt &&
          !isTouchMode &&
          openMenus.some((m) => {
            const r = m.getBoundingClientRect();
            return pt.x > r.left && pt.x < r.right && pt.y > r.top && pt.y < r.bottom;
          })
        );
      },
    };
  })();

  // --- Dragging Yarn / Desktop File & Auto-Drag Demo ---
  let activeDrag = null;
  let autoYarnDemo = null;

  function beginCatGrab() {
    if (!activeDrag || activeDrag.on) return;
    clearTimeout(activeDrag.late);
    ensureAttached();
    const d = activeDrag;
    const dragToy = d.toy || yarn;
    const r = dragToy.b.r;
    if (d.touch) controller.pointerMove(d.px, d.py - 44, performance.now());
    const ok =
      d.what === 'toy'
        ? controller.grab({ height: (r * 1.45) / catBaseScale(), dy: r * CE })
        : controller.grab({ height: 2, dy: 0 });
    if (ok) d.on = true;
    else if (d.what !== 'file') activeDrag = null;
  }

  function startAutoYarnDemo() {
    if (autoYarnDemo || (activeDrag && activeDrag.on)) return;
    ensureAttached();
    const c = yarn.center();
    const dir = c.x > viewW / 2 ? -1 : 1;
    autoYarnDemo = {
      t: 0,
      wait: 0,
      x: c.x,
      y: c.y,
      dir,
      w: Math.min(300, viewW * 0.5),
      h: Math.min(110, (c.y - playTopY()) * 0.4),
    };
    controller.pointerMove(c.x, c.y, performance.now());
  }

  function stopAutoYarnDemo() {
    if (!autoYarnDemo) return;
    autoYarnDemo = null;
    if (activeDrag && activeDrag.id === -1) {
      activeDrag = null;
      controller.drop();
      yarn.b.vx = yarn.b.vz = 0;
    }
    if (mousePos && !isTouchMode) {
      controller.pointerMove(mousePos.x, mousePos.y, performance.now());
    }
  }

  function stepAutoYarnDemo(snap, dt) {
    const demo = autoYarnDemo;
    const c = yarn.center();
    if (!activeDrag) {
      demo.wait += dt;
      demo.x = c.x;
      demo.y = c.y;
      controller.pointerMove(c.x, c.y, performance.now());
      if (snap.away > 40 && demo.wait < 2.5) return;
      if (!controller.grab({ height: (yarn.b.r * 1.45) / catBaseScale(), dy: yarn.b.r * CE })) {
        stopAutoYarnDemo();
        return;
      }
      activeDrag = { id: -1, what: 'toy', toy: yarn, on: true, t: 0 };
    }
    demo.t += dt;
    const u = clamp((demo.t - 0.35) / 2.9, 0, 1);
    const ang = u * u * (3 - 2 * u) * TAU;
    controller.pointerMove(
      demo.x + (demo.dir * demo.w * (1 - Math.cos(ang))) / 2,
      demo.y - (demo.h * (1 - Math.cos(ang))) / 2 - demo.h * 0.35 * Math.sin(ang),
      performance.now()
    );
    if (demo.t > 3.6) stopAutoYarnDemo();
  }

  for (const ev of ['pointermove', 'pointerdown']) {
    window.addEventListener(
      ev,
      (e) => {
        const touch = e.pointerType !== 'mouse';
        if (!touch && (!hoverMQ.matches || (!mousePos && e.type === 'pointermove' && !e.clientX && !e.clientY))) {
          e.stopImmediatePropagation();
          return;
        }
        if (touch !== isTouchMode) {
          isTouchMode = touch;
          syncDockLabels();
        }
        if (touch && (activeView !== 'play' || (e.target.closest && e.target.closest('header')))) {
          e.stopPropagation();
        }
        if (!touch) mousePos = { x: e.clientX, y: e.clientY };
        ensureAttached();
      },
      { capture: true, passive: true }
    );
  }

  window.addEventListener(
    'pointerdown',
    (e) => {
      if (autoYarnDemo) stopAutoYarnDemo();
      if (activeDrag || e.button !== 0 || e.ctrlKey) return;
      const touch = e.pointerType !== 'mouse';
      const inPopup = e.target.closest && e.target.closest('.mm, .mw, .file input, .holiday-panel');
      const fileEl = e.target.closest && e.target.closest('.file');
      let hitToy = null;
      if (!inPopup && activeView === 'play' && !(e.target.closest && e.target.closest('button, a, #vol'))) {
        for (const toy of allToys) {
          if (isToyVisible(toy) && toy.hitTest(e.clientX, e.clientY, e.pointerType)) {
            hitToy = toy;
            break;
          }
        }
      }
      const kind = inPopup
        ? ''
        : hitToy
          ? 'toy'
          : fileEl
            ? 'file'
            : !touch && e.target === $id('scrub')
              ? 'slider'
              : '';
      if (!kind) return;
      e.stopPropagation();
      activeDrag = {
        id: e.pointerId,
        what: kind,
        toy: hitToy,
        x: e.clientX,
        y: e.clientY,
        px: e.clientX,
        py: e.clientY,
        touch,
        on: false,
        t: 0,
        late: setTimeout(beginCatGrab, 220),
      };
      if (kind === 'file') {
        const r = fileEl.getBoundingClientRect();
        activeDrag.file = fileEl.file;
        activeDrag.dx = r.left - e.clientX;
        activeDrag.dy = r.top - e.clientY;
      }
    },
    { capture: true }
  );

  window.addEventListener(
    'pointermove',
    (e) => {
      if (autoYarnDemo) {
        if (e.pointerType === 'mouse') {
          mousePos = { x: e.clientX, y: e.clientY };
          e.stopPropagation();
        }
        return;
      }
      if (!activeDrag || e.pointerId !== activeDrag.id) return;
      if (!activeDrag.touch && !(e.buttons & 1)) {
        endPointerDrag(e);
        return;
      }
      activeDrag.px = e.clientX;
      activeDrag.py = e.clientY;
      const dist = Math.hypot(e.clientX - activeDrag.x, e.clientY - activeDrag.y);
      if (activeDrag.file && (activeDrag.moved || dist > (activeDrag.touch ? 9 : 4))) {
        activeDrag.moved = true;
        activeDrag.file.el.classList.add('drag');
        desktopFiles.move(activeDrag.file, e.clientX + activeDrag.dx, e.clientY + activeDrag.dy);
      }
      if (!activeDrag.on && dist > (activeDrag.touch ? 9 : 4)) beginCatGrab();
      if (activeDrag && activeDrag.on && activeDrag.touch) {
        controller.pointerMove(e.clientX, e.clientY - 44, performance.now());
      }
    },
    { capture: true, passive: true }
  );

  function endPointerDrag(e) {
    if (!activeDrag || e.pointerId !== activeDrag.id) return;
    const d = activeDrag;
    activeDrag = null;
    clearTimeout(d.late);
    if (d.file) {
      d.file.el.classList.remove('drag');
      if (!d.moved && e.type === 'pointerup') {
        const now = performance.now();
        if (d.file._lastClick && now - d.file._lastClick < 360) {
          desktopFiles.openFile(d.file);
          d.file._lastClick = 0;
        } else {
          d.file._lastClick = now;
        }
      }
    }
    if (d.on) {
      controller.drop();
      if (d.what === 'toy' && d.toy) {
        const b = d.toy.b;
        const spd = Math.hypot(b.vx, b.vz);
        const k = spd < 60 ? 0 : Math.min(1, 1100 / spd);
        b.vx *= k;
        b.vz *= k;
      }
    } else if (e.type === 'pointerup' && d.what !== 'file') {
      ensureAttached();
      controller.press('left', d.x, d.y, performance.now());
    }
  }

  window.addEventListener('pointerup', endPointerDrag, { capture: true });
  window.addEventListener('pointercancel', endPointerDrag, { capture: true });
  window.addEventListener('blur', () => {
    if (activeDrag) endPointerDrag({ pointerId: activeDrag.id, type: 'blur' });
  });
  window.addEventListener('contextmenu', (e) => {
    if (activeView === 'play') e.preventDefault();
  });
  reducedMotionMQ.addEventListener('change', () => controller.setReducedMotion(reducedMotionMQ.matches));

  // --- Bottom 11-Action Demo Dock (#moves) ---
  const DOCK_ACTIONS = [
    { id: 'move', mouse: 'Move', touch: 'Walk', clip: 'walk', still: 0.3, s: 1, states: ['walk', 'run'] },
    { id: 'left', mouse: 'Left click', touch: 'Tap', clip: 'pawLeft', still: 0.27, s: 1, states: ['pawLeft'] },
    { id: 'right', mouse: 'Right click', touch: 'Long press', clip: 'pawRight', still: 0.27, s: 1, states: ['pawRight'] },
    { id: 'both', mouse: 'Middle click', touch: 'Three fingers', clip: 'pawBoth', still: 0.27, s: 0.94, states: ['pawBoth'] },
    { id: 'drag', mouse: 'Drag yarn', touch: 'Drag yarn', clip: 'stretch', still: 0.2, s: 0.94, states: ['stretch'] },
    { id: 'load', mouse: 'Load', touch: 'Load', clip: 'loading', still: 0, s: 1, states: ['loading'] },
    { id: 'scroll', mouse: 'Scroll', touch: 'Two fingers', clip: 'roll', still: 0.86, s: 1, states: ['roll'] },
    { id: 'meow', mouse: 'Volume', touch: 'Meow', clip: 'meow', still: 0.4, s: 0.84, states: ['meow'] },
    { id: 'gentle', mouse: 'Shake gently', touch: 'Shake gently', clip: 'purr360', still: 0.18, s: 0.94, states: ['purr360'] },
    { id: 'hard', mouse: 'Shake hard', touch: 'Shake hard', clip: 'spinFall', still: 0.74, s: 0.84, states: ['spinFall'] },
    { id: 'rest', mouse: 'Rest', touch: 'Rest', clip: 'sleep', still: 0.4, s: 1, states: ['sit', 'lieDown', 'sleep'] },
  ];

  const movesEl = $id('moves');
  movesEl.innerHTML = DOCK_ACTIONS.map(
    (a) => `<button type="button" id="move-${a.id}"><i></i><canvas aria-hidden="true"></canvas><span></span></button>`
  ).join('');

  const LOAD_DURATION = 4.0;
  let loadRemaining = 0;
  let dockFrameSkip = false;
  let dockSoloTimer = 0;
  let dockSoloIdx = -1;

  function triggerDockAction(id) {
    ensureAttached();
    if (id === 'load') {
      stopAutoYarnDemo();
      loadRemaining = loadRemaining > 0 ? 0 : LOAD_DURATION;
      controller.setLoading(loadRemaining > 0);
      return;
    }
    if (loadRemaining > 0) {
      loadRemaining = 0;
      controller.setLoading(false);
    }
    if (id === 'drag' && activeView === 'play') {
      startAutoYarnDemo();
      return;
    }
    stopAutoYarnDemo();
    if (id === 'meow') pulseVolBar();
    const map = {
      move: 'walk',
      left: 'pawLeft',
      right: 'pawRight',
      both: 'pawBoth',
      gentle: 'purr360',
      hard: 'spinFall',
      scroll: 'roll',
      meow: 'meow',
      drag: 'stretch',
      rest: 'lieDown',
    };
    controller.trigger(map[id]);
  }

  for (const item of DOCK_ACTIONS) {
    item.el = $id('move-' + item.id);
    item.cv = item.el.querySelector('canvas');
    item.text = item.el.querySelector('span');
    item.disc = item.el.querySelector('i');
    item.el.addEventListener('click', () => triggerDockAction(item.id));
    item.el.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') item.hover = true;
    });
    item.el.addEventListener('pointerleave', () => {
      item.hover = false;
    });
    for (const ev of ['pointerdown', 'pointerup']) {
      item.el.addEventListener(ev, (e) => e.stopPropagation());
    }
  }

  function syncDockLabels() {
    for (const item of DOCK_ACTIONS) {
      const lbl = isTouchMode ? item.touch : item.mouse;
      if (item.text.textContent !== lbl) item.text.textContent = lbl;
    }
  }
  syncDockLabels();

  window.addEventListener('keydown', (e) => {
    if (
      (e.key || '').toLowerCase() === 'l' &&
      !e.repeat &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !(e.target.closest && e.target.closest('input'))
    ) {
      triggerDockAction('load');
    }
  });
  $id('move-load').setAttribute('aria-keyshortcuts', 'L');

  function renderDockIcon(item, u) {
    const w = item.cv.clientWidth;
    const h = item.cv.clientHeight;
    if (!w) return;
    const ctx = setupCanvas2D(item.cv, w, h);
    const sc = (h / 132) * item.s;
    ctx.clearRect(0, 0, w, h);
    drawClipAt(ctx, item.clip, u, DEFAULT_YAW, {
      x: w / 2 + (item.clip === 'loading' ? -6 * sc : 0),
      y: h * 0.805,
      scale: sc,
    });
  }

  function updateDock(dt) {
    dockSoloTimer += dt;
    dockFrameSkip = !dockFrameSkip;
    const activeItem = DOCK_ACTIONS.find((a) => (loadRemaining > 0 ? a.id === 'load' : a.states.includes(currentCatState)));

    if (!reducedMotionMQ.matches && dockSoloTimer > 2.6) {
      dockSoloTimer = -1.2;
      dockSoloIdx = (dockSoloIdx + 1) % DOCK_ACTIONS.length;
      DOCK_ACTIONS[dockSoloIdx].solo = 0;
    }

    for (const item of DOCK_ACTIONS) {
      const isOn = item === activeItem;
      const isFocus = item.hover || (item.el === document.activeElement && item.el.matches(':focus-visible'));
      if (isOn !== item.on) {
        item.on = isOn;
        item.el.classList.toggle('on', isOn);
        if (item.id !== 'load') {
          if (isOn) item.el.setAttribute('aria-current', 'true');
          else item.el.removeAttribute('aria-current');
        }
      }

      const clip = CLIPS[item.clip];
      let u = item.still;
      if ((isOn || isFocus) && !reducedMotionMQ.matches) {
        item.clock = (item.clock || 0) + dt;
        item.solo = null;
        const pad = clip.loop ? 0 : 0.5;
        const cycle = clip.duration + pad;
        const t = item.clock % cycle;
        u = clip.loop ? t / clip.duration : Math.min(1, t / clip.duration);
      } else if (item.solo != null) {
        item.clock = 0;
        item.solo += dt;
        const tot = clip.loop ? Math.max(1, Math.round(2.2 / clip.duration)) * clip.duration : clip.duration;
        if (item.solo < tot) {
          u = (item.still + item.solo / clip.duration) % 1;
        } else {
          item.solo = null;
        }
        dockSoloTimer = Math.min(dockSoloTimer, 0);
      } else {
        item.clock = 0;
      }

      if (u !== item.shown && (u === item.still || dockFrameSkip)) {
        item.shown = u;
        renderDockIcon(item, u);
      }
    }

    const loadProg = loadRemaining > 0 ? 1 - loadRemaining / LOAD_DURATION : 0;
    const loadItem = DOCK_ACTIONS.find((a) => a.id === 'load');
    if (loadProg !== loadItem.p) {
      loadItem.p = loadProg;
      loadItem.el.setAttribute('aria-pressed', String(loadProg > 0));
      loadItem.disc.style.background = loadProg > 0 ? `conic-gradient(var(--amber) ${loadProg * 100}%, #d0d0cd 0)` : '';
    }
  }

  // --- #sheet View: Interactive Frame-by-Frame Player & 16 Horizontal Sprite Strips ---
  const DIR_NAMES = ['down', 'down right', 'right', 'up right', 'up', 'up left', 'left', 'down left'];
  const DIR_GRID = [5, 4, 3, 6, null, 2, 7, 0, 1];
  const SPEEDS = [0.25, 0.5, 1];
  const STRIP_CELL_SPECS = {
    run: [138, 13],
    spinFall: [138, 7],
    lieDown: [122, 11],
    sit: [118, 7],
    loading: [118, 7],
    pawLeft: [118, -8],
    pawRight: [118, -8],
    pawBoth: [118, -4],
  };

  const sheetState = {
    clip: 'walk',
    dir: 6, // Facing left (-90° / 270°) by default
    playing: !reducedMotionMQ.matches,
    speed: 1,
    bones: false,
    clock: 0,
    frame: 0,
    seen: true,
  };
  let lastPlayerSig = '';

  const sheetYaw = () => (sheetState.dir * Math.PI) / 4;
  const frameNormTime = (clip, f) => (clip.loop ? f / clip.frames : f / (clip.frames - 1));
  const pillBtn = (attrs, html, pressed) => `<button type="button" class="b" ${attrs} aria-pressed="${!!pressed}">${html}</button>`;

  $id('clips').innerHTML = CLIP_NAMES.map(
    (name) => (name === 'wake' || name === 'spinFall' ? '<hr aria-hidden="true">' : '') + pillBtn(`data-clip="${name}"`, CLIPS[name].label)
  ).join('');

  $id('dirs').innerHTML = DIR_GRID.map((d) =>
    d == null
      ? '<p></p>'
      : pillBtn(
          `data-dir="${d}" aria-label="Facing ${DIR_NAMES[d]}"`,
          `<svg viewBox="0 0 20 20" style="transform:rotate(${180 - d * 45}deg)"><path d="M10 16V4M5 9l5-5 5 5"/></svg>`
        )
  ).join('');

  $id('speed').innerHTML = SPEEDS.map((s) => pillBtn(`data-speed="${s}" aria-label="Speed ${s}x"`, s + 'x')).join('');

  function syncPressedGroup(containerId, dataKey, val) {
    for (const child of $id(containerId).children) {
      if (child.dataset[dataKey] != null) {
        child.setAttribute('aria-pressed', String(child.dataset[dataKey] === String(val)));
      }
    }
  }

  function syncPlayerControls() {
    const clip = CLIPS[sheetState.clip];
    syncPressedGroup('clips', 'clip', sheetState.clip);
    syncPressedGroup('dirs', 'dir', sheetState.dir);
    syncPressedGroup('speed', 'speed', sheetState.speed);
    $id('bones').setAttribute('aria-pressed', String(sheetState.bones));
    $id('scrub').max = String(clip.frames - 1);
    $id('run').setAttribute('aria-label', sheetState.playing ? 'Pause' : 'Play');
    $id('run')
      .querySelector('path')
      .setAttribute('d', sheetState.playing ? 'M5.5 4h2.5v12H5.5zM12 4h2.5v12H12z' : 'M6 4l10 6-10 6z');
    lastPlayerSig = '';
  }

  function selectSheetClip(clipName, frameIdx = 0) {
    sheetState.clip = clipName;
    sheetState.frame = frameIdx;
    sheetState.clock = frameNormTime(CLIPS[clipName], sheetState.frame) * CLIPS[clipName].duration;
    syncPlayerControls();
  }

  function stepSheetFrame(nextFrame) {
    const total = CLIPS[sheetState.clip].frames;
    sheetState.playing = false;
    selectSheetClip(sheetState.clip, ((nextFrame % total) + total) % total);
  }

  $id('clips').onclick = (e) => {
    const btn = e.target.closest('[data-clip]');
    if (!btn) return;
    selectSheetClip(btn.dataset.clip, 0);
    if (!reducedMotionMQ.matches) {
      sheetState.playing = true;
      syncPlayerControls();
    }
  };
  $id('dirs').onclick = (e) => {
    const btn = e.target.closest('[data-dir]');
    if (!btn) return;
    sheetState.dir = +btn.dataset.dir;
    syncPlayerControls();
    invalidateAllStrips();
  };
  $id('speed').onclick = (e) => {
    const btn = e.target.closest('[data-speed]');
    if (!btn) return;
    sheetState.speed = +btn.dataset.speed;
    syncPlayerControls();
  };
  $id('bones').onclick = () => {
    sheetState.bones = !sheetState.bones;
    syncPlayerControls();
    invalidateAllStrips();
  };
  $id('run').onclick = () => {
    sheetState.playing = !sheetState.playing;
    syncPlayerControls();
  };
  $id('prev').onclick = () => stepSheetFrame(sheetState.frame - 1);
  $id('next').onclick = () => stepSheetFrame(sheetState.frame + 1);
  $id('scrub').oninput = (e) => stepSheetFrame(+e.target.value);

  // Keyboard frame stepping in #sheet
  window.addEventListener('keydown', (e) => {
    if (activeView !== 'sheet' || (e.target.closest && e.target.closest('input, button, a'))) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepSheetFrame(sheetState.frame - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepSheetFrame(sheetState.frame + 1);
    } else if (e.key === ' ') {
      e.preventDefault();
      sheetState.playing = !sheetState.playing;
      syncPlayerControls();
    }
  });

  // Build 16 Sprite Sheet Strip Rows
  const rowsContainer = $id('rows');
  const stripRows = CLIP_NAMES.map((name) => {
    const clip = CLIPS[name];
    const sec = document.createElement('section');
    sec.innerHTML =
      `<h3>${clip.label}<span class="meta"></span></h3>` +
      `<div class="strip"><div class="over" hidden></div><div class="now" hidden></div>` +
      `<canvas role="img" aria-label="${clip.label}, frame by frame"></canvas></div>`;
    rowsContainer.append(sec);

    const row = {
      name,
      el: sec,
      cv: sec.querySelector('canvas'),
      now: sec.querySelector('.now'),
      over: sec.querySelector('.over'),
      meta: sec.querySelector('.meta'),
      done: false,
      near: false,
    };

    const cellIndexAt = (ev) => {
      const r = row.cv.getBoundingClientRect();
      return Math.floor((ev.clientX - r.left) / row.cw) + row.cols * Math.floor((ev.clientY - r.top) / row.ch);
    };

    row.cv.addEventListener('pointermove', (ev) => {
      const idx = cellIndexAt(ev);
      row.over.hidden = ev.pointerType !== 'mouse' || !(idx >= 0 && idx < row.n);
      if (!row.over.hidden) positionStripDisc(row, row.over, idx);
    });
    row.cv.addEventListener('pointerleave', () => {
      row.over.hidden = true;
    });
    row.cv.addEventListener('click', (ev) => {
      const idx = cellIndexAt(ev);
      if (idx >= 0 && idx < row.n) {
        sheetState.playing = false;
        selectSheetClip(name, row.frames[idx]);
        window.scrollTo({ top: 0, behavior: reducedMotionMQ.matches ? 'auto' : 'smooth' });
      }
    });

    return row;
  });

  function positionStripDisc(row, discEl, cellIdx) {
    const w = row.s * 88;
    Object.assign(discEl.style, {
      width: w + 'px',
      height: w * SE + 'px',
      left: (cellIdx % row.cols + 0.5) * row.cw + row.dx * Math.sin(sheetYaw()) - w / 2 + 'px',
      top: Math.floor(cellIdx / row.cols) * row.ch + row.ch * 0.81 - (w * SE) / 2 + 'px',
    });
  }

  function syncActiveStripDisc() {
    for (const row of stripRows) {
      const active = row.name === sheetState.clip;
      if (row.now.hidden === active) row.now.hidden = !active;
      if (!active || !row.frames) continue;
      let cellIdx = row.n - 1;
      while (cellIdx > 0 && row.frames[cellIdx] > sheetState.frame) cellIdx--;
      positionStripDisc(row, row.now, cellIdx);
    }
  }

  function invalidateAllStrips() {
    for (const row of stripRows) row.done = false;
    lastPlayerSig = '';
  }

  function layoutSheetStrips() {
    const totalW = rowsContainer.clientWidth;
    if (!totalW) return;
    for (const row of stripRows) {
      const clip = CLIPS[row.name];
      row.cols = totalW >= 1100 ? 16 : totalW >= 640 ? 8 : 4;
      row.n = Math.min(clip.frames, totalW >= 640 ? 16 : 8);
      row.w = totalW;
      row.cw = totalW / row.cols;
      const spec = STRIP_CELL_SPECS[row.name] || [118, 0];
      row.s = row.cw / spec[0];
      row.dx = spec[1] * row.s;
      row.ch = Math.round((row.cw / 118) * 132);
      row.h = row.ch * Math.ceil(row.n / row.cols);
      row.frames = Array.from({ length: row.n }, (_, i) =>
        clip.loop ? Math.floor((i * clip.frames) / row.n) : Math.round((i * (clip.frames - 1)) / (row.n - 1))
      );
      row.cv.style.height = row.h + 'px';
      row.meta.textContent = `${row.n < clip.frames ? row.n + ' of ' : ''}${clip.frames} frames, ${+clip.duration.toFixed(2)} s`;
    }
    invalidateAllStrips();
  }

  function renderStripRow(row) {
    const ctx = setupCanvas2D(row.cv, row.w, row.h);
    const clip = CLIPS[row.name];
    const yaw = sheetYaw();
    ctx.clearRect(0, 0, row.w, row.h);
    row.frames.forEach((frameIdx, cellIdx) => {
      drawClipAt(ctx, row.name, frameNormTime(clip, frameIdx), yaw, {
        x: (cellIdx % row.cols + 0.5) * row.cw + row.dx * Math.sin(yaw),
        y: Math.floor(cellIdx / row.cols) * row.ch + row.ch * 0.81,
        scale: row.s,
        debug: sheetState.bones,
      });
    });
    row.done = true;
  }

  function updateSheetPlayer(dt) {
    const clip = CLIPS[sheetState.clip];
    if (sheetState.playing) {
      sheetState.clock += dt * sheetState.speed;
      const tot = clip.duration + (clip.loop ? 0 : 0.6);
      if (sheetState.clock >= tot) sheetState.clock %= tot;
      const prog = Math.min(sheetState.clock / clip.duration, 1);
      sheetState.frame = Math.min(clip.frames - 1, clip.loop ? Math.floor(prog * clip.frames) : Math.round(prog * (clip.frames - 1)));
    }
    const u = Math.min(sheetState.clock / clip.duration, 1);
    const sig = `${sheetState.clip}:${u.toFixed(4)}:${sheetState.dir}:${sheetState.bones}`;
    if (sig !== lastPlayerSig) {
      lastPlayerSig = sig;
      $id('frame').textContent = `Frame ${sheetState.frame + 1} of ${clip.frames}`;
      $id('scrub').value = String(sheetState.frame);
      syncActiveStripDisc();
      if (!sheetState.seen) return;

      const viewCv = $id('view');
      const w = viewCv.clientWidth;
      const h = viewCv.clientHeight;
      if (!w || !h) return;
      const ctx = setupCanvas2D(viewCv, w, h);
      const sc = Math.min(w / 158, h / 146);
      const groundY = h * 0.79;
      const discR = 66 * sc;

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#e0e0dd';
      ctx.beginPath();
      ctx.ellipse(w / 2, groundY, discR, discR * SE, 0, 0, TAU);
      ctx.fill();

      for (let d = 0; d < 8; d++) {
        const ang = (d * Math.PI) / 4;
        const rad = discR * 0.9;
        const isSel = d === sheetState.dir;
        const dotR = isSel ? 9 : 4;
        ctx.fillStyle = isSel ? '#E9B53A' : '#bdbdba';
        ctx.beginPath();
        ctx.ellipse(w / 2 + Math.sin(ang) * rad, groundY + Math.cos(ang) * rad * SE, dotR, dotR * SE, 0, 0, TAU);
        ctx.fill();
      }

      drawClipAt(ctx, sheetState.clip, u, sheetYaw(), {
        x: w / 2,
        y: groundY,
        scale: sc,
        debug: sheetState.bones,
        view: [0, 0, w, h],
        accessories: holiday,
      });
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.target === $id('view')) {
          sheetState.seen = entry.isIntersecting;
          lastPlayerSig = '';
        } else {
          const r = stripRows.find((s) => s.el === entry.target);
          if (r) r.near = entry.isIntersecting;
        }
      }
    },
    { rootMargin: '300px 0px' }
  );
  observer.observe($id('view'));
  for (const row of stripRows) observer.observe(row.el);

  // --- Route Switching & Layout ---
  let resetYarnOnResize = false;

  function applyRoute(nextView) {
    if (nextView === activeView) return;
    const wasPlay = activeView === 'play';
    activeView = nextView;
    docEl.classList.toggle('play', nextView === 'play');
    $id('view-play').hidden = nextView !== 'play';
    $id('view-sheet').hidden = nextView !== 'sheet';

    for (const link of document.querySelectorAll('nav a')) {
      if (link.hash === '#' + nextView) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }

    window.scrollTo(0, 0);
    clickRipples.length = 0;
    resetYarnOnResize = !wasPlay;
    loadRemaining = 0;
    controller.setLoading(false);
    stopAutoYarnDemo();
    if (activeDrag) endPointerDrag({ pointerId: activeDrag.id, type: 'view' });
    ensureAttached();
    handleResize();

    if (nextView === 'sheet' && !mousePos) {
      controller.pointerMove(viewW / 2 - 34, 98, performance.now());
    } else if (nextView === 'play' && !mousePos) {
      controller.pointerMove(viewW / 2 - 20 * catBaseScale(), (playTopY() + playBotY()) / 2 + 20, performance.now());
    }
  }

  function handleResize() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    catCtx = setupCanvas2D(catCanvas, viewW, viewH);
    catCtx.clearRect(0, 0, viewW, viewH);
    controller.setBounds(viewW, viewH);
    controller.setScale(catBaseScale());
    overCanvas.hidden = true;

    if (activeView === 'play') {
      const toySc = isSmallScreen() ? 1.2 : 1.15;
      yarn.bounds(0, viewW, playTopY(), playBotY(), toySc, resetYarnOnResize);
      ornament.bounds(0, viewW, playTopY(), playBotY(), toySc, resetYarnOnResize);
      snowball.bounds(0, viewW, playTopY(), playBotY(), toySc, resetYarnOnResize);
      resetYarnOnResize = false;
      layoutVolBar();
    } else {
      volEl.classList.remove('on');
    }

    prevCatFootprint = null;
    syncDockLabels();
    for (const item of DOCK_ACTIONS) item.shown = null;

    desktopFiles.leave();
    if (desktopFiles.any) desktopFiles.relayout();
    else if (activeView === 'play') desktopFiles.add('meow.txt', 'txt');

    if (activeView === 'sheet') {
      layoutSheetStrips();
      syncPlayerControls();
    }
  }

  document.querySelector('nav').addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (!link || !link.getAttribute('href').startsWith('#') || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const target = link.hash.slice(1);
    if (target !== activeView) {
      try {
        history.pushState(null, '', '#' + target);
      } catch (_) {}
      applyRoute(target);
    }
  });
  window.addEventListener('hashchange', () => applyRoute(routeFromHash()));

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(handleResize);
  });

  // --- Main Render Loop ---
  let hotspotAlpha = 0;
  let menuShrink = 0;

  function drawHotspotDot(snap, dt) {
    const shouldShow =
      hideCursorPref &&
      mousePos &&
      !isTouchMode &&
      snap.away > (currentCatState === 'spinFall' || currentCatState === 'purr360' ? 16 : 70);
    hotspotAlpha += ((shouldShow ? 1 : 0) - hotspotAlpha) * (1 - Math.exp(-dt / (shouldShow ? 0.1 : 0.06)));
    if (hotspotAlpha < 0.02) {
      hotspotAlpha = 0;
      return;
    }
    const { x, y } = snap.hotspot;
    for (const [r, a] of [[7.5, 0.1], [6, 0.18], [4.5, 0.32]]) {
      catCtx.beginPath();
      catCtx.arc(x, y, r, 0, TAU);
      catCtx.fillStyle = `rgba(60,60,58,${a * hotspotAlpha})`;
      catCtx.fill();
    }
  }

  function drawClickRipple(rip) {
    const u = rip.t / 0.5;
    const ease = 1 - Math.pow(1 - u, 3);
    const rad = rip.s * (8 + 34 * ease);
    catCtx.beginPath();
    catCtx.ellipse(rip.x, rip.y, rad, rad * SE, 0, 0, TAU);
    catCtx.fillStyle = rip.snow ? `rgba(210,235,255,${0.1 * (1 - u)})` : `rgba(0,0,0,${0.07 * (1 - u)})`;
    catCtx.fill();
    catCtx.lineWidth = 2.5 * (1 - u) + 0.5;
    catCtx.strokeStyle = rip.snow ? `rgba(235,248,255,${1 - u})` : `rgba(246,246,243,${1 - u})`;
    catCtx.stroke();
  }

  function updateMainCat(dt, nowMs) {
    const showLiveCat = activeView === 'play' || (!isTouchMode && (mousePos || (viewW >= 760 && window.scrollY < 30)));
    if (loadRemaining > 0) {
      loadRemaining = Math.max(0, loadRemaining - dt);
      if (!loadRemaining) controller.setLoading(false);
    }

    catCtx.clearRect(0, 0, viewW, viewH);
    if (!overCanvas.hidden && overCtx) overCtx.clearRect(0, 0, viewW, viewH);

    if (!showLiveCat) {
      lastSnapshot = null;
      audio.frame('');
      return;
    }

    if (!(activeDrag && activeDrag.on)) {
      const overMenu = desktopFiles.overMenu(mousePos) ? 1 : 0;
      if (menuShrink !== overMenu) {
        menuShrink = Math.abs(overMenu - menuShrink) < 0.01 ? overMenu : menuShrink + (overMenu - menuShrink) * (1 - Math.exp(-dt / 0.07));
        controller.setScale(catBaseScale() * (1 - 0.42 * menuShrink));
      }
    }

    const snap = (lastSnapshot = controller.update(dt, nowMs));
    audio.frame(currentCatState, snap.sleepPurr);

    const catVx = prevCatScreen ? (snap.x - prevCatScreen.x) / dt : 0;
    const catVy = prevCatScreen ? (snap.y - prevCatScreen.y) / dt : 0;
    const catSpd = Math.hypot(catVx, catVy);
    prevCatScreen = { x: snap.x, y: snap.y };

    if (activeView === 'play') {
      if (holiday.snowEffects && (currentCatState === 'run' || catSpd > 260)) {
        holidayFx.emitTrail(snap.x, snap.y, catVx, catVy, snap.scale, dt);
      }
      if (holiday.sleepSnowfall && (currentCatState === 'sleep' || currentCatState === 'lieDown')) {
        holidayFx.emitSleepSnow(snap.x, snap.y, snap.scale, dt);
      }
      if (holiday.festiveScarf && holiday.holidaySounds) {
        if (currentCatState === 'run' || currentCatState === 'roll') {
          bellAccum += dt * (currentCatState === 'roll' ? 2.6 : 2.1);
          if (bellAccum >= 1) {
            bellAccum -= 1;
            audio.bell(currentCatState === 'roll' ? 0.95 : 0.82);
          }
        } else {
          bellAccum = Math.min(0.75, bellAccum + dt * 0.5);
        }
      }
      holidayFx.step(dt);

      if (autoYarnDemo) stepAutoYarnDemo(snap, dt);
      const draggedToy = activeDrag && activeDrag.on && activeDrag.what === 'toy' ? activeDrag.toy : null;

      if (draggedToy && isToyVisible(draggedToy)) {
        const b = draggedToy.b;
        activeDrag.t += dt;
        const gripW = snap.grip ? snap.grip.g : 0;
        const hx = snap.hotspot.x;
        const hy = snap.hotspot.y + b.r * CE;
        const followK = Math.max(1 - Math.exp(-dt / 0.035), Math.min(1, activeDrag.t / 0.3));
        const yaw = snap.pose.root.yaw;
        const gx = snap.grip ? snap.grip.x + Math.sin(yaw) * b.r * 0.85 : 0;
        const gy = snap.grip ? snap.grip.y + Math.cos(yaw) * b.r * 0.85 * SE : 0;
        const tx = hx + (gx - hx) * gripW;
        const ty = hy + (gy - hy) * gripW;
        draggedToy.carry(b.x + (tx - b.x) * followK, b.z + (ty / SE - b.z) * followK, dt);
        prevCatFootprint = null;
      }

      const aimOverAny =
        mousePos &&
        !isTouchMode &&
        !autoYarnDemo &&
        allToys.some((t) => isToyVisible(t) && t.hitTest(mousePos.x, mousePos.y, 'aim'));
      if (!aimOverAny) {
        collideCatWithToys(snap, dt, draggedToy);
      } else {
        prevCatFootprint = null;
      }

      for (const toy of allToys) {
        if (!isToyVisible(toy)) continue;
        const b = toy.b;
        const isDrag = toy === draggedToy;
        const wasHeld = heldToys.has(toy);
        const nowHeld =
          (isDrag && !!snap.grip) ||
          (wasHeld && !!snap.grip) ||
          (wasHeld && Math.hypot(b.x - snap.x, b.z - snap.y / SE) < 30 * snap.scale + b.r);
        if (nowHeld) heldToys.add(toy);
        else heldToys.delete(toy);
        toy.step(dt, isDrag);
      }

      for (let i = clickRipples.length - 1; i >= 0; i--) {
        clickRipples[i].t += dt;
        if (clickRipples[i].t >= 0.5) clickRipples.splice(i, 1);
        else drawClickRipple(clickRipples[i]);
      }
    }

    const useTopOverlay = activeView === 'play' && desktopFiles.busy;
    if (overCanvas.hidden === useTopOverlay) {
      overCanvas.hidden = !useTopOverlay;
      if (useTopOverlay) overCtx = setupCanvas2D(overCanvas, viewW, viewH);
    }

    if (!useTopOverlay) drawHotspotDot(snap, dt);

    const toysBehind = [];
    const toysInFront = [];
    if (activeView === 'play') {
      for (const toy of allToys) {
        if (!isToyVisible(toy)) continue;
        const inFront = !heldToys.has(toy) && toy.b.z * SE > snap.y;
        if (inFront) toysInFront.push(toy);
        else toysBehind.push(toy);
      }
      toysBehind.sort((a, b) => a.b.z - b.b.z);
      toysInFront.sort((a, b) => a.b.z - b.b.z);
    }

    for (const toy of toysBehind) toy.draw(catCtx);

    getRig().draw(useTopOverlay ? overCtx : catCtx, snap.pose, {
      x: snap.x,
      y: snap.y,
      scale: snap.scale,
      view: [0, 0, viewW, viewH],
      accessories: holiday,
      holidayState,
      dt,
    });

    for (const toy of toysInFront) toy.draw(catCtx);
    if (activeView === 'play') holidayFx.draw(catCtx);
  }

  let prevRafTime = 0;
  document.addEventListener('visibilitychange', () => {
    prevRafTime = 0;
  });

  function frameLoop(rafTime) {
    requestAnimationFrame(frameLoop);
    const dt = Math.min((rafTime - (prevRafTime || rafTime - 16)) / 1000, 0.05);
    prevRafTime = rafTime;
    if (dt <= 0) return;

    updateMainCat(dt, performance.now());
    if (activeView === 'play') {
      updateDock(dt);
    } else {
      updateSheetPlayer(dt);
      const nextStrip = stripRows.find((r) => r.near && !r.done);
      if (nextStrip) {
        renderStripRow(nextStrip);
        syncActiveStripDisc();
      }
    }
  }

  applyRoute(routeFromHash());
  requestAnimationFrame(frameLoop);
})();
