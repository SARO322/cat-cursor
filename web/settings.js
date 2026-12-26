(function (global) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const el = {
    version: $('app-version'),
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
    hideCursor: $('opt-hide-cursor'),
    yarn: $('opt-yarn'),
    sound: $('opt-sound'),
    volume: $('opt-volume'),
    volumeValue: $('volume-value'),
    volumeBlock: $('volume-block'),
    sleepSounds: $('opt-sleep-sounds'),
    allowSleep: $('opt-allow-sleep'),
    allowScroll: $('opt-allow-scroll'),
    allowShake: $('opt-allow-shake'),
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
    version: '1.1.0',
    platform: 'browser',
    isEnabled: true,
    catScale: 1.0,
    hideCursor: false,
    yarnVisible: false,
    soundEnabled: true,
    volume: 60,
    allowSleep: true,
    allowSleepSounds: true,
    allowScrollRoll: true,
    allowShake: true,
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

  function renderState() {
    el.version.textContent = 'v' + String(state.version || '1.1.0').replace(/^v/i, '');
    el.enabled.checked = !!state.isEnabled;
    el.activeLabel.textContent = state.isEnabled ? 'Активен' : 'Пауза';

    const scale = Math.max(0.5, Math.min(1.8, Number(state.catScale) || 1.0));
    el.scale.value = scale.toFixed(2);
    el.scaleValue.textContent = scale.toFixed(2) + '×';
    el.scaleChips.forEach((chip) => {
      const target = Number(chip.getAttribute('data-scale'));
      chip.classList.toggle('active', Math.abs(target - scale) < 0.03);
    });

    el.hideCursor.checked = !!state.hideCursor;
    el.yarn.checked = !!state.yarnVisible;

    el.sound.checked = !!state.soundEnabled;
    const vol = Math.max(0, Math.min(100, Math.round(Number(state.volume) || 0)));
    el.volume.value = String(vol);
    el.volumeValue.textContent = vol + '%';
    el.volumeBlock.classList.toggle('disabled', !state.soundEnabled);

    el.sleepSounds.checked = !!state.allowSleepSounds;
    el.allowSleep.checked = !!state.allowSleep;
    el.allowScroll.checked = !!state.allowScrollRoll;
    el.allowShake.checked = !!state.allowShake;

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
  el.enabled.addEventListener('change', () => updateSetting('isEnabled', el.enabled.checked));

  el.scale.addEventListener('input', () => {
    const val = parseFloat(el.scale.value);
    updateSetting('catScale', val);
  });

  el.scaleChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const val = parseFloat(chip.getAttribute('data-scale'));
      updateSetting('catScale', val);
    });
  });

  el.hideCursor.addEventListener('change', () => updateSetting('hideCursor', el.hideCursor.checked));
  el.yarn.addEventListener('change', () => updateSetting('yarnVisible', el.yarn.checked));

  el.sound.addEventListener('change', () => updateSetting('soundEnabled', el.sound.checked));
  el.volume.addEventListener('input', () => {
    const vol = parseInt(el.volume.value, 10);
    updateSetting('volume', vol);
  });

  el.sleepSounds.addEventListener('change', () => updateSetting('allowSleepSounds', el.sleepSounds.checked));
  el.allowSleep.addEventListener('change', () => updateSetting('allowSleep', el.allowSleep.checked));
  el.allowScroll.addEventListener('change', () => updateSetting('allowScrollRoll', el.allowScroll.checked));
  el.allowShake.addEventListener('change', () => updateSetting('allowShake', el.allowShake.checked));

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
  if (!hasNativeHost()) {
    // Helpful preview state when opened directly in a browser
    state.showStartupPrompt = true;
  }
  renderState();
  renderUpdateState();
  postToHost('ready');
})(window);
