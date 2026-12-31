(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const el = {
    version: $('app-version'),
    badgeCat: $('badge-cat'),
    badgeMacaw: $('badge-macaw'),
    brandSub: $('brand-sub'),
    petBtns: Array.from(document.querySelectorAll('[data-pet]')),
    labelScale: $('label-scale'),
    descHideCursor: $('desc-hide-cursor'),
    descRipples: $('desc-ripples'),
    descSound: $('desc-sound'),
    descSleepSounds: $('desc-sleep-sounds'),
    descSleep: $('desc-sleep'),
    descClick: $('desc-click'),
    titleScroll: $('title-scroll'),
    descScroll: $('desc-scroll'),
    descShake: $('desc-shake'),
    descReduced: $('desc-reduced'),
    earHatsRow: $('ear-hats-row'),
    descEarHats: $('desc-ear-hats'),
    themeBtns: Array.from(document.querySelectorAll('[data-theme-opt]')),
    enabled: $('opt-enabled'),
    activeLabel: $('active-label'),
    startupBanner: $('startup-banner'),
    startupPromptCheck: $('startup-prompt-check'),
    btnStartupAccept: $('btn-startup-accept'),
    btnStartupLater: $('btn-startup-later'),
    updateBanner: $('update-banner'),
    updateTitle: $('update-title'),
    updateNotes: $('update-notes'),
    updateProgressWrap: $('update-progress-wrap'),
    updateProgressFill: $('update-progress-fill'),
    updateProgressText: $('update-progress-text'),
    updateActions: $('update-actions'),
    btnUpdateInstall: $('btn-update-install'),
    btnUpdateSkip: $('btn-update-skip'),
    btnUpdateOpen: $('btn-update-open'),

    scale: $('opt-scale'),
    scaleValue: $('scale-value'),
    scaleChips: Array.from(document.querySelectorAll('[data-scale]')),
    opacity: $('opt-opacity'),
    opacityValue: $('opacity-value'),
    opacityChips: Array.from(document.querySelectorAll('[data-opacity]')),
    hideCursor: $('opt-hide-cursor'),
    yarn: $('opt-yarn'),
    walnut: $('opt-walnut'),
    walnutBlock: $('walnut-block'),
    clickRipples: $('opt-click-ripples'),
    ripplesRow: $('ripples-row'),

    distance: $('opt-distance'),
    distanceValue: $('distance-value'),
    distanceChips: Array.from(document.querySelectorAll('[data-distance]')),
    speed: $('opt-speed'),
    speedValue: $('speed-value'),
    speedChips: Array.from(document.querySelectorAll('[data-speed]')),
    allowSleep: $('opt-allow-sleep'),
    sleepDelay: $('opt-sleep-delay'),
    sleepDelayValue: $('sleep-delay-value'),
    sleepDelayBlock: $('sleep-delay-block'),
    sleepDelayChips: Array.from(document.querySelectorAll('[data-sleep-delay]')),
    allowClick: $('opt-allow-click'),
    allowScroll: $('opt-allow-scroll'),
    allowShake: $('opt-allow-shake'),
    reducedMotion: $('opt-reduced-motion'),
    autoLoading: $('opt-auto-loading'),

    sound: $('opt-sound'),
    volume: $('opt-volume'),
    volumeValue: $('volume-value'),
    volumeBlock: $('volume-block'),
    sleepSounds: $('opt-sleep-sounds'),
    sleepSoundsRow: $('sleep-sounds-row'),

    holidayCountBadge: $('holiday-count-badge'),
    santaHat: $('opt-santa-hat'),
    earHats: $('opt-ear-hats'),
    reindeerAntlers: $('opt-reindeer-antlers'),
    festiveScarf: $('opt-festive-scarf'),
    ornamentVisible: $('opt-ornament'),
    snowballVisible: $('opt-snowball'),
    snowballGrow: $('opt-snowball-grow'),
    snowballGrowBlock: $('snowball-grow-block'),
    snowEffects: $('opt-snow-effects'),
    sleepSnowfall: $('opt-sleep-snowfall'),
    holidaySounds: $('opt-holiday-sounds'),
    holidaySoundsRow: $('holiday-sounds-row'),

    startup: $('opt-startup'),
    autoUpdate: $('opt-auto-update'),
    updateStatusText: $('update-status-text'),
    btnCheckUpdates: $('btn-check-updates'),
    btnTestMeow: $('btn-test-meow'),
    btnActionMeow: $('btn-action-meow'),
    btnActionLoading: $('btn-action-loading'),
    btnActionReset: $('btn-action-reset'),
  };

  let state = {
    version: '1.3.0',
    platform: 'browser',
    uiTheme: 'system',
    petType: 'cat',
    isEnabled: true,
    catScale: 1.0,
    catOpacity: 100,
    hideCursor: false,
    yarnVisible: false,
    walnutVisible: false,
    showClickRipples: true,
    cursorDistance: 0,
    followSpeed: 1.0,
    sleepDelay: 3,
    allowClickSwat: true,
    reducedMotion: false,
    autoLoadingSpinner: true,
    soundEnabled: true,
    volume: 60,
    allowSleep: true,
    allowSleepSounds: true,
    allowScrollRoll: true,
    allowShake: true,
    santaHat: false,
    earHats: false,
    reindeerAntlers: false,
    festiveScarf: false,
    ornamentVisible: false,
    snowballVisible: false,
    snowballGrow: false,
    snowEffects: false,
    sleepSnowfall: false,
    holidaySounds: false,
    launchAtStartup: false,
    autoCheckUpdates: true,
    showStartupPrompt: false,
  };

  let updateState = {
    status: 'idle', // idle | checking | upToDate | available | downloading | installing | error
    latestVersion: '',
    notes: '',
    progress: 0,
    message: '',
    canAutoInstall: true,
  };

  function hasNativeHost() {
    return !!(
      (global.chrome && global.chrome.webview && typeof global.chrome.webview.postMessage === 'function') ||
      (global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.catSettings)
    );
  }

  function postToHost(action, payload) {
    const msg = Object.assign({ action: action }, payload || {});
    try {
      if (global.chrome && global.chrome.webview && typeof global.chrome.webview.postMessage === 'function') {
        global.chrome.webview.postMessage(msg);
        return;
      }
      if (global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.catSettings) {
        global.webkit.messageHandlers.catSettings.postMessage(msg);
        return;
      }
    } catch (_) {
      // Fallback handled below
    }
  }

  function formatNotes(raw) {
    if (!raw) return 'Вышла новая версия Cat Cursor с улучшениями и исправлениями.';
    const clean = String(raw)
      .replace(/[#*_`>]/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 4)
      .join('\n');
    return clean.length > 260 ? clean.slice(0, 257) + '…' : clean;
  }

  function applyTheme(raw) {
    const theme = raw === 'dark' || raw === 'light' ? raw : 'system';
    document.documentElement.setAttribute('data-theme', theme);
    el.themeBtns.forEach((btn) => {
      const isActive = btn.getAttribute('data-theme-opt') === theme;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    });
  }

  function renderState() {
    el.version.textContent = 'v' + String(state.version || '1.3.0').replace(/^v/i, '');
    applyTheme(state.uiTheme);

    const isMacaw = state.petType === 'macaw';
    if (el.badgeCat) el.badgeCat.toggleAttribute('hidden', isMacaw);
    if (el.badgeMacaw) el.badgeMacaw.toggleAttribute('hidden', !isMacaw);
    if (el.brandSub) el.brandSub.textContent = isMacaw ? 'Синий ара-курсор' : 'Чёрный кот-курсор';
    el.petBtns.forEach((btn) => {
      const active = btn.getAttribute('data-pet') === (isMacaw ? 'macaw' : 'cat');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    // Dynamic pet-specific labels & descriptions
    if (el.labelScale) el.labelScale.textContent = isMacaw ? 'Размер попугая' : 'Размер котика';
    if (el.descHideCursor) el.descHideCursor.textContent = isMacaw ? 'Точка-прицел, когда курсор далеко от попугая' : 'Точка-прицел, когда курсор далеко от кота';
    if (el.descRipples) el.descRipples.textContent = isMacaw ? 'Мягкая волна на экране при клевке или взмахе крыльев' : 'Мягкая волна на экране при шлепке лапкой';
    if (el.descSound) el.descSound.textContent = isMacaw ? 'Чириканье ары, стук клюва, крылья и курлыканье' : 'Мяуканье, шлепки лап, мурчание и кувырки';
    if (el.descSleepSounds) el.descSleepSounds.textContent = isMacaw ? 'Тихое сонное курлыканье и посапывание во сне' : 'Тихие сонные мяу и мурчание во сне';
    if (el.descSleep) el.descSleep.textContent = isMacaw ? 'Попугай нахохливается и прячет клюв под крыло' : 'Кот садится и засыпает без движения';
    if (el.descClick) el.descClick.textContent = isMacaw ? 'Клевки на ЛКМ/ПКМ и взмах крыльями на СКМ' : 'Шлепки лапкой по левому, правому и среднему клику';
    if (el.titleScroll) el.titleScroll.textContent = isMacaw ? 'Воздушная бочка при прокрутке' : 'Кувырок при прокрутке';
    if (el.descScroll) el.descScroll.textContent = isMacaw ? 'Взлетает и крутит бочку в воздухе при скролле' : 'Сворачивается в клубок при скролле колёсиком';
    if (el.descShake) el.descShake.textContent = isMacaw ? 'Курлыканье при поглаживании, обморок со звёздочками при тряске' : 'Мурчание при поглаживании, звёздочки при тряске';
    if (el.descReduced) el.descReduced.textContent = isMacaw ? 'Мягкие анимации без полётов, прыжков и вращений' : 'Мягкие анимации без бега, прыжков и вращений';
    if (el.btnTestMeow) el.btnTestMeow.textContent = isMacaw ? 'Чирик!' : 'Мяу!';
    if (el.btnActionMeow) el.btnActionMeow.textContent = isMacaw ? 'Чирикнуть' : 'Мяукнуть';
    if (el.earHatsRow) el.earHatsRow.classList.toggle('disabled', isMacaw);
    if (el.earHats) el.earHats.disabled = isMacaw;
    if (el.descEarHats) el.descEarHats.textContent = isMacaw ? 'Доступно только для котика' : 'Две крошечные шапочки на каждое ушко';

    el.enabled.checked = !!state.isEnabled;
    el.activeLabel.textContent = state.isEnabled ? 'Активен' : 'Пауза';

    // Appearance
    const scale = Math.max(0.5, Math.min(1.8, Number(state.catScale) || 1.0));
    el.scale.value = scale.toFixed(2);
    el.scaleValue.textContent = scale.toFixed(2) + '×';
    el.scaleChips.forEach((chip) => {
      const target = Number(chip.getAttribute('data-scale'));
      chip.classList.toggle('active', Math.abs(target - scale) < 0.03);
    });

    const opacity = Math.max(30, Math.min(100, Math.round(Number(state.catOpacity ?? 100))));
    el.opacity.value = String(opacity);
    el.opacityValue.textContent = opacity + '%';
    el.opacityChips.forEach((chip) => {
      const target = Number(chip.getAttribute('data-opacity'));
      chip.classList.toggle('active', Math.abs(target - opacity) <= 2);
    });

    el.hideCursor.checked = !!state.hideCursor;
    el.yarn.checked = !!state.yarnVisible;
    if (el.walnutBlock) el.walnutBlock.toggleAttribute('hidden', !isMacaw);
    if (el.walnut) el.walnut.checked = !!state.walnutVisible;
    el.clickRipples.checked = !!state.showClickRipples;
    el.ripplesRow.classList.toggle('disabled', !state.allowClickSwat);

    // Behavior
    const dist = Math.max(0, Math.min(100, Math.round(Number(state.cursorDistance) || 0)));
    el.distance.value = String(dist);
    el.distanceValue.textContent = dist === 0 ? '0 px' : dist + ' px';
    el.distanceChips.forEach((chip) => {
      const target = Number(chip.getAttribute('data-distance'));
      chip.classList.toggle('active', Math.abs(target - dist) <= 2);
    });

    const speed = Math.max(0.5, Math.min(2.0, Number(state.followSpeed) || 1.0));
    el.speed.value = speed.toFixed(1);
    el.speedValue.textContent = speed.toFixed(1) + '×';
    el.speedChips.forEach((chip) => {
      const target = Number(chip.getAttribute('data-speed'));
      chip.classList.toggle('active', Math.abs(target - speed) < 0.06);
    });

    el.allowSleep.checked = !!state.allowSleep;
    const sleepDelay = Math.max(2, Math.min(60, Math.round(Number(state.sleepDelay) || 3)));
    el.sleepDelay.value = String(sleepDelay);
    el.sleepDelayValue.textContent = sleepDelay + ' с';
    el.sleepDelayBlock.classList.toggle('disabled', !state.allowSleep);
    el.sleepDelayChips.forEach((chip) => {
      const target = Number(chip.getAttribute('data-sleep-delay'));
      chip.classList.toggle('active', target === sleepDelay);
    });

    el.allowClick.checked = !!state.allowClickSwat;
    el.allowScroll.checked = !!state.allowScrollRoll;
    el.allowShake.checked = !!state.allowShake;
    el.reducedMotion.checked = !!state.reducedMotion;
    el.autoLoading.checked = state.autoLoadingSpinner !== false;

    // Sound
    el.sound.checked = !!state.soundEnabled;
    const vol = Math.max(0, Math.min(100, Math.round(Number(state.volume) || 0)));
    el.volume.value = String(vol);
    el.volumeValue.textContent = vol + '%';
    el.volumeBlock.classList.toggle('disabled', !state.soundEnabled);

    el.sleepSounds.checked = !!state.allowSleepSounds;
    el.sleepSoundsRow.classList.toggle('disabled', !state.soundEnabled || !state.allowSleep);

    // Holiday features
    el.santaHat.checked = !!state.santaHat;
    el.earHats.checked = !!state.earHats;
    el.reindeerAntlers.checked = !!state.reindeerAntlers;
    el.festiveScarf.checked = !!state.festiveScarf;
    el.ornamentVisible.checked = !!state.ornamentVisible;
    el.snowballVisible.checked = !!state.snowballVisible;
    el.snowballGrow.checked = !!state.snowballGrow;
    el.snowballGrowBlock.classList.toggle('disabled', !state.snowballVisible);
    el.snowEffects.checked = !!state.snowEffects;
    el.sleepSnowfall.checked = !!state.sleepSnowfall;
    el.holidaySounds.checked = !!state.holidaySounds;
    el.holidaySoundsRow.classList.toggle('disabled', !state.soundEnabled);

    const activeHolidayCount = [
      state.santaHat,
      state.earHats,
      state.reindeerAntlers,
      state.festiveScarf,
      state.ornamentVisible,
      state.snowballVisible,
      state.snowballVisible && state.snowballGrow,
      state.snowEffects,
      state.sleepSnowfall,
      state.holidaySounds,
    ].filter(Boolean).length;
    el.holidayCountBadge.textContent = activeHolidayCount > 0 ? 'Вкл: ' + activeHolidayCount : 'Выкл';

    // System
    el.startup.checked = !!state.launchAtStartup;
    el.autoUpdate.checked = !!state.autoCheckUpdates;

    el.startupBanner.hidden = !(state.showStartupPrompt && !state.launchAtStartup);
  }

  function renderUpdateState() {
    const u = updateState || {};
    const status = u.status || 'idle';

    el.btnCheckUpdates.disabled = status === 'checking' || status === 'downloading' || status === 'installing';

    if (status === 'checking') {
      el.updateStatusText.textContent = 'Проверяем обновления…';
      el.updateBanner.hidden = true;
      return;
    }

    if (status === 'upToDate') {
      el.updateStatusText.textContent = 'Установлена последняя версия';
      el.updateBanner.hidden = true;
      return;
    }

    if (status === 'idle') {
      el.updateStatusText.textContent = u.message || 'Нажмите «Проверить» для поиска новой версии';
      el.updateBanner.hidden = true;
      return;
    }

    if (status === 'error') {
      el.updateStatusText.textContent = u.message || 'Не удалось проверить обновления';
      el.updateBanner.hidden = true;
      return;
    }

    // available | downloading | installing
    el.updateBanner.hidden = false;
    const verLabel = u.latestVersion ? 'v' + String(u.latestVersion).replace(/^v/i, '') : 'новая версия';
    el.updateStatusText.textContent = 'Доступно обновление ' + verLabel;

    if (status === 'available') {
      el.updateTitle.textContent = 'Доступно обновление ' + verLabel;
      el.updateNotes.textContent = formatNotes(u.notes);
      el.updateProgressWrap.hidden = true;
      el.btnUpdateInstall.disabled = false;
      el.btnUpdateInstall.textContent = u.canAutoInstall === false ? 'Скачать обновление' : 'Обновить сейчас';
      el.btnUpdateSkip.hidden = false;
    } else if (status === 'downloading') {
      const pct = Math.max(0, Math.min(100, Math.round(Number(u.progress) || 0)));
      el.updateTitle.textContent = 'Скачивание ' + verLabel + '…';
      el.updateNotes.textContent = 'После загрузки котик обновится и перезапустится сам.';
      el.updateProgressWrap.hidden = false;
      el.updateProgressFill.style.width = pct + '%';
      el.updateProgressText.textContent = pct + '%';
      el.btnUpdateInstall.disabled = true;
      el.btnUpdateInstall.textContent = 'Загрузка…';
      el.btnUpdateSkip.hidden = true;
    } else if (status === 'installing') {
      el.updateTitle.textContent = 'Устанавливаем ' + verLabel + '…';
      el.updateNotes.textContent = 'Перезапускаем Cat Cursor…';
      el.updateProgressWrap.hidden = false;
      el.updateProgressFill.style.width = '100%';
      el.updateProgressText.textContent = '100%';
      el.btnUpdateInstall.disabled = true;
      el.btnUpdateInstall.textContent = 'Перезапуск…';
      el.btnUpdateSkip.hidden = true;
    }
  }

  function updateSetting(key, value) {
    state[key] = value;
    renderState();
    postToHost('setSetting', { key: key, value: value });
  }

  // Bind UI events
  el.petBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-pet') === 'macaw' ? 'macaw' : 'cat';
      updateSetting('petType', next);
    });
  });

  el.themeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-theme-opt') || 'system';
      updateSetting('uiTheme', next);
    });
  });

  el.enabled.addEventListener('change', () => updateSetting('isEnabled', el.enabled.checked));

  el.scale.addEventListener('input', () => updateSetting('catScale', parseFloat(el.scale.value)));
  el.scaleChips.forEach((chip) => {
    chip.addEventListener('click', () => updateSetting('catScale', parseFloat(chip.getAttribute('data-scale'))));
  });

  el.opacity.addEventListener('input', () => updateSetting('catOpacity', parseInt(el.opacity.value, 10)));
  el.opacityChips.forEach((chip) => {
    chip.addEventListener('click', () => updateSetting('catOpacity', parseInt(chip.getAttribute('data-opacity'), 10)));
  });

  el.hideCursor.addEventListener('change', () => updateSetting('hideCursor', el.hideCursor.checked));
  el.yarn.addEventListener('change', () => updateSetting('yarnVisible', el.yarn.checked));
  el.clickRipples.addEventListener('change', () => updateSetting('showClickRipples', el.clickRipples.checked));

  el.distance.addEventListener('input', () => updateSetting('cursorDistance', parseInt(el.distance.value, 10)));
  el.distanceChips.forEach((chip) => {
    chip.addEventListener('click', () => updateSetting('cursorDistance', parseInt(chip.getAttribute('data-distance'), 10)));
  });

  el.speed.addEventListener('input', () => updateSetting('followSpeed', parseFloat(el.speed.value)));
  el.speedChips.forEach((chip) => {
    chip.addEventListener('click', () => updateSetting('followSpeed', parseFloat(chip.getAttribute('data-speed'))));
  });

  el.allowSleep.addEventListener('change', () => updateSetting('allowSleep', el.allowSleep.checked));
  el.sleepDelay.addEventListener('input', () => updateSetting('sleepDelay', parseInt(el.sleepDelay.value, 10)));
  el.sleepDelayChips.forEach((chip) => {
    chip.addEventListener('click', () => updateSetting('sleepDelay', parseInt(chip.getAttribute('data-sleep-delay'), 10)));
  });

  el.allowClick.addEventListener('change', () => updateSetting('allowClickSwat', el.allowClick.checked));
  el.allowScroll.addEventListener('change', () => updateSetting('allowScrollRoll', el.allowScroll.checked));
  el.allowShake.addEventListener('change', () => updateSetting('allowShake', el.allowShake.checked));
  el.reducedMotion.addEventListener('change', () => updateSetting('reducedMotion', el.reducedMotion.checked));
  el.autoLoading.addEventListener('change', () => updateSetting('autoLoadingSpinner', el.autoLoading.checked));

  el.sound.addEventListener('change', () => updateSetting('soundEnabled', el.sound.checked));
  el.volume.addEventListener('input', () => updateSetting('volume', parseInt(el.volume.value, 10)));
  el.sleepSounds.addEventListener('change', () => updateSetting('allowSleepSounds', el.sleepSounds.checked));

  el.santaHat.addEventListener('change', () => updateSetting('santaHat', el.santaHat.checked));
  el.earHats.addEventListener('change', () => updateSetting('earHats', el.earHats.checked));
  el.reindeerAntlers.addEventListener('change', () => updateSetting('reindeerAntlers', el.reindeerAntlers.checked));
  el.festiveScarf.addEventListener('change', () => updateSetting('festiveScarf', el.festiveScarf.checked));
  el.ornamentVisible.addEventListener('change', () => updateSetting('ornamentVisible', el.ornamentVisible.checked));
  if (el.walnut) el.walnut.addEventListener('change', () => updateSetting('walnutVisible', el.walnut.checked));
  el.snowballVisible.addEventListener('change', () => updateSetting('snowballVisible', el.snowballVisible.checked));
  el.snowballGrow.addEventListener('change', () => updateSetting('snowballGrow', el.snowballGrow.checked));
  el.snowEffects.addEventListener('change', () => updateSetting('snowEffects', el.snowEffects.checked));
  el.sleepSnowfall.addEventListener('change', () => updateSetting('sleepSnowfall', el.sleepSnowfall.checked));
  el.holidaySounds.addEventListener('change', () => updateSetting('holidaySounds', el.holidaySounds.checked));

  el.startup.addEventListener('change', () => {
    state.showStartupPrompt = false;
    updateSetting('launchAtStartup', el.startup.checked);
  });

  el.autoUpdate.addEventListener('change', () => updateSetting('autoCheckUpdates', el.autoUpdate.checked));

  // First-run startup prompt
  el.btnStartupAccept.addEventListener('click', () => {
    const enable = !!el.startupPromptCheck.checked;
    state.showStartupPrompt = false;
    if (enable) state.launchAtStartup = true;
    renderState();
    postToHost('completeStartupPrompt', { enable: enable });
  });

  el.btnStartupLater.addEventListener('click', () => {
    state.showStartupPrompt = false;
    renderState();
    postToHost('completeStartupPrompt', { enable: false });
  });

  // Quick actions
  el.btnTestMeow.addEventListener('click', () => postToHost('triggerMeow'));
  el.btnActionMeow.addEventListener('click', () => postToHost('triggerMeow'));
  el.btnActionLoading.addEventListener('click', () => postToHost('toggleLoading'));
  el.btnActionReset.addEventListener('click', () => postToHost('resetSettings'));

  // Update actions
  el.btnCheckUpdates.addEventListener('click', () => postToHost('checkUpdates'));
  el.btnUpdateInstall.addEventListener('click', () => postToHost('installUpdate'));
  el.btnUpdateSkip.addEventListener('click', () => postToHost('skipUpdate'));
  el.btnUpdateOpen.addEventListener('click', () => postToHost('openReleasePage'));

  // Public API called by native host (Windows WebView2 / macOS WKWebView)
  global.SettingsUI = {
    setState(next) {
      if (!next || typeof next !== 'object') return;
      state = Object.assign({}, state, next);
      renderState();
    },
    setUpdateState(next) {
      if (!next || typeof next !== 'object') return;
      updateState = Object.assign({}, updateState, next);
      renderUpdateState();
    },
  };

  // Initial render + notify host that UI is ready
  renderState();
  renderUpdateState();
  postToHost('ready');
})(window);
