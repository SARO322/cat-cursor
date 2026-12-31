using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Win32;

namespace CatCursor;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        using var mutex = new Mutex(true, "CatCursorWindowsSingleInstance", out bool createdNew);
        if (!createdNew) return;

        using var context = new CatCursorAppContext();
        Application.Run(context);
    }
}

internal sealed class CatCursorAppContext : ApplicationContext
{
    private const string StartupRegKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupApprovedRegKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    private const string StartupValueName = "CatCursor";
    private const uint CURSOR_SHOWING = 0x00000001;
    private static readonly IntPtr IDC_WAIT = new(32514);
    private static readonly IntPtr IDC_APPSTARTING = new(32650);

    private readonly OverlayForm _overlay;
    private readonly MouseHook _mouseHook;
    private readonly CursorHider _cursorHider;
    private readonly NotifyIcon _trayIcon;
    private readonly UpdateService _updater;
    private readonly System.Windows.Forms.Timer _initialUpdateTimer;
    private readonly System.Windows.Forms.Timer _periodicUpdateTimer;
    private readonly System.Windows.Forms.Timer _waitCursorTimer;
    private readonly System.Windows.Forms.Timer? _firstRunTimer;
    private readonly IntPtr _waitCursorHandle;
    private readonly IntPtr _appStartingCursorHandle;
    private bool _lastSystemLoading;
    private SettingsForm? _settingsForm;

    // Persisted preferences
    private string _uiTheme = "system";
    private string _petType = "cat";
    private bool _isEnabled = true;
    private bool _hideCursor;
    private bool _soundEnabled = true;
    private int _volume = 60;
    private bool _yarnVisible;
    private bool _walnutVisible;
    private double _catScale = 1.0;
    private int _catOpacity = 100;
    private bool _showClickRipples = true;
    private int _cursorDistance;
    private double _followSpeed = 1.0;
    private int _sleepDelay = 3;
    private bool _allowClickSwat = true;
    private bool _reducedMotion;
    private bool _autoLoadingSpinner = true;
    private bool _allowSleep = true;
    private bool _allowSleepSounds = true;
    private bool _allowScrollRoll = true;
    private bool _allowShake = true;
    private bool _santaHat;
    private bool _earHats;
    private bool _reindeerAntlers;
    private bool _festiveScarf;
    private bool _ornamentVisible;
    private bool _snowballVisible;
    private bool _snowballGrow;
    private bool _snowEffects;
    private bool _sleepSnowfall;
    private bool _holidaySounds;
    private bool _autoCheckUpdates = true;
    private string _skippedVersion = "";
    private string _lastNotifiedVersion = "";
    private bool _startupPromptShown;

    // Dynamic tray menu items (compact)
    private readonly ToolStripMenuItem _updateAvailableItem;
    private readonly ToolStripSeparator _updateSeparator;
    private readonly ToolStripMenuItem _activeItem;
    private readonly ToolStripMenuItem _voiceItem;
    private readonly ToolStripMenuItem _soundItem;
    private readonly ToolStripMenuItem _startupItem;

    private static string SettingsPath => Path.Combine(
        OverlayForm.AppDataDir,
        "settings.json");

    public CatCursorAppContext()
    {
        AppDomain.CurrentDomain.ProcessExit += (_, _) => _cursorHider?.Dispose();
        AppDomain.CurrentDomain.UnhandledException += (_, _) => _cursorHider?.Dispose();
        Application.ThreadException += (_, _) => _cursorHider?.Dispose();

        LoadPreferences();

        _cursorHider = new CursorHider();
        _overlay = new OverlayForm();
        _overlay.Show();
        ApplySettingsToOverlay();

        _updater = new UpdateService();
        _updater.StateChanged += OnUpdateStateChanged;
        _updater.UpdateAvailable += OnUpdateAvailable;

        // Build tray menu
        var menu = new ContextMenuStrip();
        menu.Opening += (_, _) => RefreshMenuStates();

        _updateAvailableItem = new ToolStripMenuItem("Доступно обновление…", null, (_, _) => OpenSettings())
        {
            Visible = false,
            Font = new Font(menu.Font, FontStyle.Bold)
        };
        _updateSeparator = new ToolStripSeparator { Visible = false };
        menu.Items.Add(_updateAvailableItem);
        menu.Items.Add(_updateSeparator);

        var settingsItem = new ToolStripMenuItem("Настройки…", null, (_, _) => OpenSettings())
        {
            Font = new Font(menu.Font, FontStyle.Bold)
        };
        menu.Items.Add(settingsItem);

        menu.Items.Add(new ToolStripSeparator());

        _activeItem = new ToolStripMenuItem("Кот активен", null, (_, _) => ToggleActive());
        menu.Items.Add(_activeItem);

        _voiceItem = new ToolStripMenuItem("Мяу!", null, (_, _) => _overlay.TriggerMeow());
        menu.Items.Add(_voiceItem);

        _soundItem = new ToolStripMenuItem("Звук вкл/выкл", null, (_, _) => ToggleSound());
        menu.Items.Add(_soundItem);

        menu.Items.Add(new ToolStripSeparator());

        _startupItem = new ToolStripMenuItem("Запускать вместе с системой", null, (_, _) => ToggleLaunchAtStartup());
        menu.Items.Add(_startupItem);

        menu.Items.Add(new ToolStripMenuItem("Проверить обновления…", null, (_, _) => CheckUpdatesManual()));

        menu.Items.Add(new ToolStripSeparator());

        menu.Items.Add(new ToolStripMenuItem("Выход", null, (_, _) => QuitApp()));

        _trayIcon = new NotifyIcon
        {
            Icon = TrayIconFactory.CreateCatTrayIcon(),
            Text = $"Cat Cursor v{_updater.CurrentVersion}",
            ContextMenuStrip = menu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => OpenSettings();
        _trayIcon.BalloonTipClicked += (_, _) => OpenSettings();

        RefreshMenuStates();

        _mouseHook = new MouseHook();
        _mouseHook.MouseMove += (x, y) =>
        {
            if (_isEnabled) _overlay.SendMoveFromHook(x, y);
        };
        _mouseHook.MouseDown += (x, y, btn) =>
        {
            if (_isEnabled) _overlay.SendMouseDown(x, y, btn);
        };
        _mouseHook.MouseUp += (x, y, btn) =>
        {
            if (_isEnabled) _overlay.SendMouseUp(x, y, btn);
        };
        _mouseHook.MouseScroll += (dx, dy) =>
        {
            if (_isEnabled) _overlay.SendScroll(dx, dy);
        };
        _mouseHook.Start();

        if (_hideCursor && _isEnabled)
        {
            _cursorHider.SetHidden(true);
        }

        // Keep Windows autostart registration healthy if the .exe was moved or downloaded with MOTW
        RepairStartupRegistrationIfNeeded();

        // First-run prompt to launch at startup
        if (!_startupPromptShown && !IsLaunchAtStartupEnabled())
        {
            _firstRunTimer = new System.Windows.Forms.Timer { Interval = 650 };
            _firstRunTimer.Tick += (_, _) =>
            {
                _firstRunTimer.Stop();
                OpenSettings();
            };
            _firstRunTimer.Start();
        }

        // Update checker timers: initial check after 8s, then every 3h
        _initialUpdateTimer = new System.Windows.Forms.Timer { Interval = 8000 };
        _initialUpdateTimer.Tick += (_, _) =>
        {
            _initialUpdateTimer.Stop();
            if (_autoCheckUpdates)
            {
                _ = _updater.CheckForUpdatesAsync(manual: false, _skippedVersion);
            }
        };
        _initialUpdateTimer.Start();

        _periodicUpdateTimer = new System.Windows.Forms.Timer { Interval = 3 * 60 * 60 * 1000 };
        _periodicUpdateTimer.Tick += (_, _) =>
        {
            if (_autoCheckUpdates)
            {
                _ = _updater.CheckForUpdatesAsync(manual: false, _skippedVersion);
            }
        };
        _periodicUpdateTimer.Start();

        // System wait-cursor monitor for automatic head spinner
        _waitCursorHandle = LoadCursor(IntPtr.Zero, IDC_WAIT);
        _appStartingCursorHandle = LoadCursor(IntPtr.Zero, IDC_APPSTARTING);
        _waitCursorTimer = new System.Windows.Forms.Timer { Interval = 150 };
        _waitCursorTimer.Tick += (_, _) => PollSystemWaitCursor();
        _waitCursorTimer.Start();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _waitCursorTimer.Dispose();
            _initialUpdateTimer.Dispose();
            _periodicUpdateTimer.Dispose();
            _firstRunTimer?.Dispose();
            _updater.Dispose();
            _settingsForm?.ForceClose();
            _settingsForm?.Dispose();
            _cursorHider.Dispose();
            _mouseHook.Dispose();
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _overlay.Close();
            _overlay.Dispose();
        }
        base.Dispose(disposing);
    }

    // MARK: - Settings Window

    private void OpenSettings()
    {
        if (_settingsForm == null || _settingsForm.IsDisposed)
        {
            _settingsForm = new SettingsForm(_uiTheme);
            _settingsForm.ActionReceived += OnSettingsAction;
        }
        else
        {
            _settingsForm.ApplyTheme(_uiTheme);
        }
        PushSettingsState();
        _settingsForm.PushUpdateState(_updater.State);
        _settingsForm.ShowOrActivate();
    }

    private void PushSettingsState()
    {
        if (_settingsForm == null || _settingsForm.IsDisposed) return;
        bool autostart = IsLaunchAtStartupEnabled();
        _settingsForm.PushState(new
        {
            version = _updater.CurrentVersion,
            platform = "windows",
            uiTheme = _uiTheme,
            petType = _petType,
            isEnabled = _isEnabled,
            catScale = _catScale,
            catOpacity = _catOpacity,
            hideCursor = _hideCursor,
            yarnVisible = _yarnVisible,
            walnutVisible = _walnutVisible,
            showClickRipples = _showClickRipples,
            cursorDistance = _cursorDistance,
            followSpeed = _followSpeed,
            sleepDelay = _sleepDelay,
            allowClickSwat = _allowClickSwat,
            reducedMotion = _reducedMotion,
            autoLoadingSpinner = _autoLoadingSpinner,
            soundEnabled = _soundEnabled,
            volume = _volume,
            allowSleep = _allowSleep,
            allowSleepSounds = _allowSleepSounds,
            allowScrollRoll = _allowScrollRoll,
            allowShake = _allowShake,
            santaHat = _santaHat,
            earHats = _earHats,
            reindeerAntlers = _reindeerAntlers,
            festiveScarf = _festiveScarf,
            ornamentVisible = _ornamentVisible,
            snowballVisible = _snowballVisible,
            snowballGrow = _snowballGrow,
            snowEffects = _snowEffects,
            sleepSnowfall = _sleepSnowfall,
            holidaySounds = _holidaySounds,
            launchAtStartup = autostart,
            autoCheckUpdates = _autoCheckUpdates,
            showStartupPrompt = !_startupPromptShown && !autostart
        });
    }

    private void OnSettingsAction(string action, JsonElement payload)
    {
        switch (action)
        {
            case "ready":
                PushSettingsState();
                _settingsForm?.PushUpdateState(_updater.State);
                break;

            case "setSetting":
                if (payload.TryGetProperty("key", out var keyEl) && payload.TryGetProperty("value", out var valEl))
                {
                    ApplySettingFromUi(keyEl.GetString() ?? "", valEl);
                }
                break;

            case "completeStartupPrompt":
                _startupPromptShown = true;
                bool enable = payload.TryGetProperty("enable", out var enEl) && enEl.ValueKind == JsonValueKind.True;
                if (enable && !IsLaunchAtStartupEnabled())
                {
                    SetLaunchAtStartup(true);
                }
                SavePreferences();
                RefreshMenuStates();
                PushSettingsState();
                break;

            case "triggerMeow":
                _overlay.TriggerMeow();
                break;

            case "toggleLoading":
                _overlay.ToggleLoading();
                break;

            case "resetSettings":
                ResetSettings();
                break;

            case "checkUpdates":
                _ = _updater.CheckForUpdatesAsync(manual: true, skippedVersion: null);
                break;

            case "installUpdate":
                _ = _updater.DownloadAndInstallAsync(() =>
                {
                    _overlay.BeginInvoke(() => QuitApp());
                });
                break;

            case "skipUpdate":
                if (!string.IsNullOrEmpty(_updater.State.LatestVersion))
                {
                    _skippedVersion = _updater.State.LatestVersion;
                    SavePreferences();
                }
                _updateAvailableItem.Visible = false;
                _updateSeparator.Visible = false;
                _settingsForm?.PushUpdateState(new UpdateStateDto
                {
                    Status = "idle",
                    Message = "Версия пропущена. Вы всегда можете нажать «Проверить»."
                });
                break;

            case "openReleasePage":
                _updater.OpenReleasePage();
                break;
        }
    }

    private void ApplySettingFromUi(string key, JsonElement val)
    {
        switch (key)
        {
            case "uiTheme":
                if (val.ValueKind == JsonValueKind.String)
                {
                    string raw = val.GetString() ?? "system";
                    _uiTheme = raw is "dark" or "light" ? raw : "system";
                    _settingsForm?.ApplyTheme(_uiTheme);
                    SavePreferences();
                }
                break;

            case "petType":
                if (val.ValueKind == JsonValueKind.String)
                {
                    string raw = val.GetString() ?? "cat";
                    _petType = raw == "macaw" ? "macaw" : "cat";
                    PushConfigToOverlay();
                    SavePreferences();
                    RefreshMenuStates();
                }
                break;

            case "isEnabled":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    SetEnabled(val.GetBoolean());
                }
                break;

            case "catScale":
                if (val.TryGetDouble(out double s))
                {
                    _catScale = Math.Clamp(s, 0.5, 1.8);
                    _overlay.SetScale(_catScale);
                    SavePreferences();
                    RefreshMenuStates();
                }
                break;

            case "hideCursor":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _hideCursor = val.GetBoolean();
                    bool activeHide = _hideCursor && _isEnabled;
                    _cursorHider.SetHidden(activeHide);
                    _overlay.SetHideCursor(activeHide);
                    SavePreferences();
                    RefreshMenuStates();
                }
                break;

            case "yarnVisible":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _yarnVisible = val.GetBoolean();
                    _overlay.SetYarn(_yarnVisible);
                    SavePreferences();
                    RefreshMenuStates();
                }
                break;

            case "soundEnabled":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _soundEnabled = val.GetBoolean();
                    if (_soundEnabled && _volume == 0) _volume = 60;
                    _overlay.SetVolume(_volume);
                    _overlay.SetSound(_soundEnabled && _volume > 0);
                    SavePreferences();
                    RefreshMenuStates();
                    PushSettingsState();
                }
                break;

            case "volume":
                if (val.TryGetInt32(out int v))
                {
                    _volume = Math.Clamp(v, 0, 100);
                    _soundEnabled = _volume > 0;
                    _overlay.SetVolume(_volume);
                    _overlay.SetSound(_soundEnabled);
                    SavePreferences();
                    RefreshMenuStates();
                }
                break;

            case "allowSleep":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _allowSleep = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "allowSleepSounds":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _allowSleepSounds = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "allowScrollRoll":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _allowScrollRoll = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "allowShake":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _allowShake = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "catOpacity":
                if (val.TryGetInt32(out int op))
                {
                    _catOpacity = Math.Clamp(op, 30, 100);
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "showClickRipples":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _showClickRipples = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "cursorDistance":
                if (val.TryGetInt32(out int dist))
                {
                    _cursorDistance = Math.Clamp(dist, 0, 100);
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "followSpeed":
                if (val.TryGetDouble(out double spd))
                {
                    _followSpeed = Math.Clamp(spd, 0.5, 2.0);
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "sleepDelay":
                if (val.TryGetInt32(out int delay))
                {
                    _sleepDelay = Math.Clamp(delay, 2, 60);
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "allowClickSwat":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _allowClickSwat = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "reducedMotion":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _reducedMotion = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "autoLoadingSpinner":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _autoLoadingSpinner = val.GetBoolean();
                    if (!_autoLoadingSpinner && _lastSystemLoading)
                    {
                        _lastSystemLoading = false;
                        _overlay.SetSystemLoading(false);
                    }
                    SavePreferences();
                }
                break;

            case "santaHat":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _santaHat = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "earHats":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _earHats = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "reindeerAntlers":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _reindeerAntlers = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "festiveScarf":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _festiveScarf = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "ornamentVisible":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _ornamentVisible = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "walnutVisible":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _walnutVisible = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "snowballVisible":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _snowballVisible = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "snowballGrow":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _snowballGrow = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "snowEffects":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _snowEffects = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "sleepSnowfall":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _sleepSnowfall = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "holidaySounds":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _holidaySounds = val.GetBoolean();
                    PushConfigToOverlay();
                    SavePreferences();
                }
                break;

            case "launchAtStartup":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _startupPromptShown = true;
                    SetLaunchAtStartup(val.GetBoolean());
                    SavePreferences();
                    RefreshMenuStates();
                    PushSettingsState();
                }
                break;

            case "autoCheckUpdates":
                if (val.ValueKind is JsonValueKind.True or JsonValueKind.False)
                {
                    _autoCheckUpdates = val.GetBoolean();
                    SavePreferences();
                }
                break;
        }
    }

    private void ResetSettings()
    {
        _uiTheme = "system";
        _petType = "cat";
        _isEnabled = true;
        _hideCursor = false;
        _soundEnabled = true;
        _volume = 60;
        _yarnVisible = false;
        _walnutVisible = false;
        _catScale = 1.0;
        _catOpacity = 100;
        _showClickRipples = true;
        _cursorDistance = 0;
        _followSpeed = 1.0;
        _sleepDelay = 3;
        _allowClickSwat = true;
        _reducedMotion = false;
        _autoLoadingSpinner = true;
        _allowSleep = true;
        _allowSleepSounds = true;
        _allowScrollRoll = true;
        _allowShake = true;
        _santaHat = false;
        _earHats = false;
        _reindeerAntlers = false;
        _festiveScarf = false;
        _ornamentVisible = false;
        _snowballVisible = false;
        _snowballGrow = false;
        _snowEffects = false;
        _sleepSnowfall = false;
        _holidaySounds = false;
        _autoCheckUpdates = true;
        _skippedVersion = "";

        _cursorHider.SetHidden(false);
        _overlay.Show();
        _settingsForm?.ApplyTheme(_uiTheme);
        ApplySettingsToOverlay();
        SavePreferences();
        RefreshMenuStates();
        PushSettingsState();
    }

    // MARK: - Updates

    private void OnUpdateStateChanged(UpdateStateDto state)
    {
        if (!_overlay.IsDisposed && _overlay.IsHandleCreated)
        {
            _overlay.BeginInvoke(() =>
            {
                bool hasUpdate = state.Status is "available" or "downloading" or "installing";
                _updateAvailableItem.Visible = hasUpdate;
                _updateSeparator.Visible = hasUpdate;
                if (hasUpdate && !string.IsNullOrEmpty(state.LatestVersion))
                {
                    _updateAvailableItem.Text = $"Доступно обновление v{state.LatestVersion}…";
                }
                _settingsForm?.PushUpdateState(state);
            });
        }
    }

    private void OnUpdateAvailable(string version, string notes)
    {
        if (string.Equals(_lastNotifiedVersion, version, StringComparison.OrdinalIgnoreCase))
            return;
        _lastNotifiedVersion = version;

        if (!_overlay.IsDisposed && _overlay.IsHandleCreated)
        {
            _overlay.BeginInvoke(() =>
            {
                _trayIcon.BalloonTipTitle = $"Cat Cursor v{version}";
                _trayIcon.BalloonTipText = "Доступно обновление! Нажмите, чтобы обновить котика в 1 клик.";
                _trayIcon.BalloonTipIcon = ToolTipIcon.Info;
                _trayIcon.ShowBalloonTip(7000);
            });
        }
    }

    private void CheckUpdatesManual()
    {
        OpenSettings();
        _ = _updater.CheckForUpdatesAsync(manual: true, skippedVersion: null);
    }

    // MARK: - Overlay & Tray Helpers

    private void PushConfigToOverlay()
    {
        _overlay.SetConfig(new
        {
            petType = _petType,
            allowSleep = _allowSleep,
            allowSleepSounds = _allowSleepSounds,
            allowScrollRoll = _allowScrollRoll,
            allowShake = _allowShake,
            catOpacity = _catOpacity,
            showClickRipples = _showClickRipples,
            cursorDistance = _cursorDistance,
            followSpeed = _followSpeed,
            sleepDelay = _sleepDelay,
            allowClickSwat = _allowClickSwat,
            reducedMotion = _reducedMotion,
            santaHat = _santaHat,
            earHats = _earHats,
            reindeerAntlers = _reindeerAntlers,
            festiveScarf = _festiveScarf,
            ornamentVisible = _ornamentVisible,
            walnutVisible = _walnutVisible,
            snowballVisible = _snowballVisible,
            snowballGrow = _snowballGrow,
            snowEffects = _snowEffects,
            sleepSnowfall = _sleepSnowfall,
            holidaySounds = _holidaySounds
        });
    }

    private void ApplySettingsToOverlay()
    {
        _overlay.SetScale(_catScale);
        _overlay.SetSound(_soundEnabled && _volume > 0);
        _overlay.SetVolume(_volume);
        _overlay.SetHideCursor(_hideCursor && _isEnabled);
        _overlay.SetYarn(_yarnVisible);
        PushConfigToOverlay();
        _overlay.SetEnabled(_isEnabled);
    }

    private void RefreshMenuStates()
    {
        bool isMacaw = _petType == "macaw";
        _activeItem.Text = isMacaw ? "Попугай активен" : "Кот активен";
        _voiceItem.Text = isMacaw ? "Чирик!" : "Мяу!";
        _activeItem.Checked = _isEnabled;
        _soundItem.Checked = _soundEnabled && _volume > 0;
        _startupItem.Checked = IsLaunchAtStartupEnabled();
    }

    private void PollSystemWaitCursor()
    {
        if (!_isEnabled || !_autoLoadingSpinner)
        {
            if (_lastSystemLoading)
            {
                _lastSystemLoading = false;
                _overlay.SetSystemLoading(false);
            }
            return;
        }

        var ci = new CURSORINFO { cbSize = Marshal.SizeOf<CURSORINFO>() };
        bool isWaiting = GetCursorInfo(ref ci)
            && (ci.flags & CURSOR_SHOWING) != 0
            && (ci.hCursor == _waitCursorHandle || ci.hCursor == _appStartingCursorHandle);

        if (isWaiting != _lastSystemLoading)
        {
            _lastSystemLoading = isWaiting;
            _overlay.SetSystemLoading(isWaiting);
        }
    }

    private void SetEnabled(bool enabled)
    {
        _isEnabled = enabled;
        _overlay.SetEnabled(_isEnabled);
        _overlay.SetHideCursor(_hideCursor && _isEnabled);
        if (_isEnabled)
        {
            _overlay.Show();
            if (_hideCursor) _cursorHider.SetHidden(true);
        }
        else
        {
            if (_lastSystemLoading)
            {
                _lastSystemLoading = false;
                _overlay.SetSystemLoading(false);
            }
            _cursorHider.SetHidden(false);
            _overlay.Hide();
        }
        RefreshMenuStates();
        PushSettingsState();
    }

    private void ToggleActive() => SetEnabled(!_isEnabled);

    private void ToggleSound()
    {
        _soundEnabled = !_soundEnabled;
        if (_soundEnabled && _volume == 0) _volume = 60;
        _overlay.SetVolume(_volume);
        _overlay.SetSound(_soundEnabled && _volume > 0);
        if (_soundEnabled) _overlay.TriggerMeow();
        SavePreferences();
        RefreshMenuStates();
        PushSettingsState();
    }

    private static string ExtractExePathFromStartupValue(string raw)
    {
        string trimmed = raw.Trim();
        if (trimmed.StartsWith('"'))
        {
            int endQuote = trimmed.IndexOf('"', 1);
            if (endQuote > 1) return trimmed[1..endQuote];
        }
        int space = trimmed.IndexOf(' ');
        return space > 0 ? trimmed[..space] : trimmed;
    }

    private static bool IsStartupDisabledByWindows()
    {
        try
        {
            using var approved = Registry.CurrentUser.OpenSubKey(StartupApprovedRegKey, false);
            if (approved?.GetValue(StartupValueName) is byte[] data && data.Length > 0)
            {
                // 0x03 / 0x07 indicate Disabled in Task Manager StartupApproved
                return data[0] == 0x03 || data[0] == 0x07;
            }
        }
        catch
        {
        }
        return false;
    }

    private static void ClearZoneIdentifier(string? exePath)
    {
        if (string.IsNullOrEmpty(exePath)) return;
        try
        {
            DeleteFileW(exePath + ":Zone.Identifier");
        }
        catch
        {
        }
    }

    private static void RepairStartupRegistrationIfNeeded()
    {
        try
        {
            string? currentExe = Environment.ProcessPath;
            if (string.IsNullOrEmpty(currentExe) || !File.Exists(currentExe)) return;

            ClearZoneIdentifier(currentExe);

            using var key = Registry.CurrentUser.OpenSubKey(StartupRegKey, true);
            if (key?.GetValue(StartupValueName) is not string raw || string.IsNullOrWhiteSpace(raw)) return;
            if (IsStartupDisabledByWindows()) return;

            string registeredPath = ExtractExePathFromStartupValue(raw);
            if (!string.Equals(registeredPath, currentExe, StringComparison.OrdinalIgnoreCase))
            {
                key.SetValue(StartupValueName, $"\"{currentExe}\"");
            }
        }
        catch
        {
        }
    }

    private static bool IsLaunchAtStartupEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(StartupRegKey, false);
            if (key?.GetValue(StartupValueName) is not string raw || string.IsNullOrWhiteSpace(raw))
                return false;

            if (IsStartupDisabledByWindows())
                return false;

            string exePath = ExtractExePathFromStartupValue(raw);
            return !string.IsNullOrEmpty(exePath) && File.Exists(exePath);
        }
        catch
        {
            return false;
        }
    }

    private static void SetLaunchAtStartup(bool enable)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(StartupRegKey, true);
            if (key == null) return;

            if (!enable)
            {
                key.DeleteValue(StartupValueName, false);
            }
            else
            {
                string? exePath = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exePath))
                {
                    ClearZoneIdentifier(exePath);
                    key.SetValue(StartupValueName, $"\"{exePath}\"");

                    // Clear any Task Manager StartupApproved disabled flag
                    try
                    {
                        using var approved = Registry.CurrentUser.OpenSubKey(StartupApprovedRegKey, true);
                        approved?.DeleteValue(StartupValueName, false);
                    }
                    catch
                    {
                    }
                }
            }
        }
        catch
        {
        }
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool DeleteFileW(string lpFileName);

    private void ToggleLaunchAtStartup()
    {
        _startupPromptShown = true;
        SetLaunchAtStartup(!IsLaunchAtStartupEnabled());
        SavePreferences();
        RefreshMenuStates();
        PushSettingsState();
    }

    private void QuitApp()
    {
        _cursorHider.SetHidden(false);
        ExitThread();
    }

    private sealed class SettingsModel
    {
        public string UiTheme { get; set; } = "system";
        public string PetType { get; set; } = "cat";
        public bool SoundEnabled { get; set; } = true;
        public int Volume { get; set; } = 60;
        public bool HideCursor { get; set; }
        public double CatScale { get; set; } = 1.0;
        public int CatOpacity { get; set; } = 100;
        public bool YarnVisible { get; set; }
        public bool WalnutVisible { get; set; }
        public bool ShowClickRipples { get; set; } = true;
        public int CursorDistance { get; set; }
        public double FollowSpeed { get; set; } = 1.0;
        public int SleepDelay { get; set; } = 3;
        public bool AllowClickSwat { get; set; } = true;
        public bool ReducedMotion { get; set; }
        public bool AutoLoadingSpinner { get; set; } = true;
        public bool AllowSleep { get; set; } = true;
        public bool AllowSleepSounds { get; set; } = true;
        public bool AllowScrollRoll { get; set; } = true;
        public bool AllowShake { get; set; } = true;
        public bool SantaHat { get; set; }
        public bool EarHats { get; set; }
        public bool ReindeerAntlers { get; set; }
        public bool FestiveScarf { get; set; }
        public bool OrnamentVisible { get; set; }
        public bool SnowballVisible { get; set; }
        public bool SnowballGrow { get; set; }
        public bool SnowEffects { get; set; }
        public bool SleepSnowfall { get; set; }
        public bool HolidaySounds { get; set; }
        public bool AutoCheckUpdates { get; set; } = true;
        public string SkippedVersion { get; set; } = "";
        public bool StartupPromptShown { get; set; }
    }

    private void LoadPreferences()
    {
        try
        {
            if (!File.Exists(SettingsPath)) return;
            var model = JsonSerializer.Deserialize<SettingsModel>(File.ReadAllText(SettingsPath));
            if (model == null) return;
            _uiTheme = model.UiTheme is "dark" or "light" ? model.UiTheme : "system";
            _petType = model.PetType == "macaw" ? "macaw" : "cat";
            _soundEnabled = model.SoundEnabled;
            _volume = Math.Clamp(model.Volume, 0, 100);
            _hideCursor = model.HideCursor;
            if (model.CatScale >= 0.5 && model.CatScale <= 1.8) _catScale = model.CatScale;
            _catOpacity = Math.Clamp(model.CatOpacity, 30, 100);
            _yarnVisible = model.YarnVisible;
            _walnutVisible = model.WalnutVisible;
            _showClickRipples = model.ShowClickRipples;
            _cursorDistance = Math.Clamp(model.CursorDistance, 0, 100);
            if (model.FollowSpeed >= 0.5 && model.FollowSpeed <= 2.0) _followSpeed = model.FollowSpeed;
            _sleepDelay = Math.Clamp(model.SleepDelay, 2, 60);
            _allowClickSwat = model.AllowClickSwat;
            _reducedMotion = model.ReducedMotion;
            _autoLoadingSpinner = model.AutoLoadingSpinner;
            _allowSleep = model.AllowSleep;
            _allowSleepSounds = model.AllowSleepSounds;
            _allowScrollRoll = model.AllowScrollRoll;
            _allowShake = model.AllowShake;
            _santaHat = model.SantaHat;
            _earHats = model.EarHats;
            _reindeerAntlers = model.ReindeerAntlers;
            _festiveScarf = model.FestiveScarf;
            _ornamentVisible = model.OrnamentVisible;
            _snowballVisible = model.SnowballVisible;
            _snowballGrow = model.SnowballGrow;
            _snowEffects = model.SnowEffects;
            _sleepSnowfall = model.SleepSnowfall;
            _holidaySounds = model.HolidaySounds;
            _autoCheckUpdates = model.AutoCheckUpdates;
            _skippedVersion = model.SkippedVersion ?? "";
            _startupPromptShown = model.StartupPromptShown;
        }
        catch
        {
        }
    }

    private void SavePreferences()
    {
        try
        {
            string? dir = Path.GetDirectoryName(SettingsPath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var model = new SettingsModel
            {
                UiTheme = _uiTheme,
                PetType = _petType,
                SoundEnabled = _soundEnabled,
                Volume = _volume,
                HideCursor = _hideCursor,
                CatScale = _catScale,
                CatOpacity = _catOpacity,
                YarnVisible = _yarnVisible,
                WalnutVisible = _walnutVisible,
                ShowClickRipples = _showClickRipples,
                CursorDistance = _cursorDistance,
                FollowSpeed = _followSpeed,
                SleepDelay = _sleepDelay,
                AllowClickSwat = _allowClickSwat,
                ReducedMotion = _reducedMotion,
                AutoLoadingSpinner = _autoLoadingSpinner,
                AllowSleep = _allowSleep,
                AllowSleepSounds = _allowSleepSounds,
                AllowScrollRoll = _allowScrollRoll,
                AllowShake = _allowShake,
                SantaHat = _santaHat,
                EarHats = _earHats,
                ReindeerAntlers = _reindeerAntlers,
                FestiveScarf = _festiveScarf,
                OrnamentVisible = _ornamentVisible,
                SnowballVisible = _snowballVisible,
                SnowballGrow = _snowballGrow,
                SnowEffects = _snowEffects,
                SleepSnowfall = _sleepSnowfall,
                HolidaySounds = _holidaySounds,
                AutoCheckUpdates = _autoCheckUpdates,
                SkippedVersion = _skippedVersion,
                StartupPromptShown = _startupPromptShown
            };
            File.WriteAllText(SettingsPath, JsonSerializer.Serialize(model, new JsonSerializerOptions { WriteIndented = true }));
        }
        catch
        {
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int x;
        public int y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CURSORINFO
    {
        public int cbSize;
        public uint flags;
        public IntPtr hCursor;
        public POINT ptScreenPos;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetCursorInfo(ref CURSORINFO pci);

    [DllImport("user32.dll")]
    private static extern IntPtr LoadCursor(IntPtr hInstance, IntPtr lpCursorName);
}
