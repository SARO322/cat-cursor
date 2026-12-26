using System.IO;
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
    private const string StartupValueName = "CatCursor";

    private readonly OverlayForm _overlay;
    private readonly MouseHook _mouseHook;
    private readonly CursorHider _cursorHider;
    private readonly NotifyIcon _trayIcon;

    // Persisted preferences (Black Cat Only)
    private bool _isEnabled = true;
    private bool _hideCursor;
    private bool _soundEnabled = true;
    private int _volume = 60;
    private bool _yarnVisible;
    private double _catScale = 1.0;

    // Dynamic tray menu items
    private readonly ToolStripMenuItem _activeItem;
    private readonly ToolStripMenuItem _hideCursorItem;
    private readonly ToolStripMenuItem _yarnItem;
    private readonly ToolStripMenuItem _soundItem;
    private readonly ToolStripMenuItem _startupItem;
    private readonly Dictionary<int, ToolStripMenuItem> _volumeItems = new();
    private readonly Dictionary<double, ToolStripMenuItem> _sizeItems = new();

    private static string SettingsPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "CatCursor",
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

        // Build tray menu
        var menu = new ContextMenuStrip();
        menu.Opening += (_, _) => RefreshMenuStates();

        _activeItem = new ToolStripMenuItem("Cat Active", null, (_, _) => ToggleActive());
        menu.Items.Add(_activeItem);

        menu.Items.Add(new ToolStripSeparator());

        _hideCursorItem = new ToolStripMenuItem("Hide System Cursor", null, (_, _) => ToggleHideCursor());
        menu.Items.Add(_hideCursorItem);

        _yarnItem = new ToolStripMenuItem("Yarn Ball", null, (_, _) => ToggleYarn());
        menu.Items.Add(_yarnItem);

        menu.Items.Add(new ToolStripMenuItem("Loading Spinner", null, (_, _) => _overlay.ToggleLoading()));

        _soundItem = new ToolStripMenuItem("Sound Effects", null, (_, _) => ToggleSound());
        menu.Items.Add(_soundItem);

        var volParent = new ToolStripMenuItem("Volume");
        foreach (var (label, level) in new[] { ("Mute (0%)", 0), ("25%", 25), ("50%", 50), ("75%", 75), ("100%", 100) })
        {
            int captured = level;
            var item = new ToolStripMenuItem(label, null, (_, _) => SelectVolume(captured));
            volParent.DropDownItems.Add(item);
            _volumeItems[level] = item;
        }
        menu.Items.Add(volParent);

        menu.Items.Add(new ToolStripMenuItem("Meow!", null, (_, _) => _overlay.TriggerMeow()));

        var sizeParent = new ToolStripMenuItem("Cat Size");
        foreach (var (label, scale) in new[] { ("Small (0.75×)", 0.75), ("Normal (1.0×)", 1.0), ("Large (1.35×)", 1.35) })
        {
            double captured = scale;
            var item = new ToolStripMenuItem(label, null, (_, _) => SelectSize(captured));
            sizeParent.DropDownItems.Add(item);
            _sizeItems[scale] = item;
        }
        menu.Items.Add(sizeParent);

        menu.Items.Add(new ToolStripSeparator());

        _startupItem = new ToolStripMenuItem("Launch at Startup", null, (_, _) => ToggleLaunchAtStartup());
        menu.Items.Add(_startupItem);

        menu.Items.Add(new ToolStripSeparator());

        menu.Items.Add(new ToolStripMenuItem("Quit Cat Cursor", null, (_, _) => QuitApp()));

        _trayIcon = new NotifyIcon
        {
            Icon = TrayIconFactory.CreateCatTrayIcon(),
            Text = "Cat Cursor",
            ContextMenuStrip = menu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => _overlay.TriggerMeow();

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
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _cursorHider.Dispose();
            _mouseHook.Dispose();
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _overlay.Close();
            _overlay.Dispose();
        }
        base.Dispose(disposing);
    }

    private void ApplySettingsToOverlay()
    {
        _overlay.SetScale(_catScale);
        _overlay.SetSound(_soundEnabled && _volume > 0);
        _overlay.SetVolume(_volume);
        _overlay.SetHideCursor(_hideCursor && _isEnabled);
        _overlay.SetYarn(_yarnVisible);
        _overlay.SetEnabled(_isEnabled);
    }

    private void RefreshMenuStates()
    {
        _activeItem.Checked = _isEnabled;
        _hideCursorItem.Checked = _hideCursor;
        _yarnItem.Checked = _yarnVisible;
        _soundItem.Checked = _soundEnabled && _volume > 0;

        int effectiveVol = _soundEnabled ? _volume : 0;
        foreach (var (lvl, item) in _volumeItems)
        {
            item.Checked = lvl == effectiveVol;
        }

        foreach (var (scale, item) in _sizeItems)
        {
            item.Checked = Math.Abs(scale - _catScale) < 0.05;
        }

        _startupItem.Checked = IsLaunchAtStartupEnabled();
    }

    private void ToggleActive()
    {
        _isEnabled = !_isEnabled;
        _overlay.SetEnabled(_isEnabled);
        _overlay.SetHideCursor(_hideCursor && _isEnabled);
        if (_isEnabled)
        {
            _overlay.Show();
            if (_hideCursor) _cursorHider.SetHidden(true);
        }
        else
        {
            _cursorHider.SetHidden(false);
            _overlay.Hide();
        }
        RefreshMenuStates();
    }

    private void ToggleHideCursor()
    {
        _hideCursor = !_hideCursor;
        bool activeHide = _hideCursor && _isEnabled;
        _cursorHider.SetHidden(activeHide);
        _overlay.SetHideCursor(activeHide);
        SavePreferences();
        RefreshMenuStates();
    }

    private void ToggleYarn()
    {
        _yarnVisible = !_yarnVisible;
        _overlay.SetYarn(_yarnVisible);
        RefreshMenuStates();
    }

    private void ToggleSound()
    {
        _soundEnabled = !_soundEnabled;
        if (_soundEnabled && _volume == 0) _volume = 60;
        _overlay.SetVolume(_volume);
        _overlay.SetSound(_soundEnabled && _volume > 0);
        if (_soundEnabled) _overlay.TriggerMeow();
        SavePreferences();
        RefreshMenuStates();
    }

    private void SelectVolume(int level)
    {
        _volume = level;
        _soundEnabled = level > 0;
        _overlay.SetVolume(_volume);
        _overlay.SetSound(_soundEnabled);
        if (_soundEnabled) _overlay.TriggerMeow();
        SavePreferences();
        RefreshMenuStates();
    }

    private void SelectSize(double scale)
    {
        _catScale = scale;
        _overlay.SetScale(_catScale);
        SavePreferences();
        RefreshMenuStates();
    }

    private static bool IsLaunchAtStartupEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(StartupRegKey, false);
        return key?.GetValue(StartupValueName) is string s && !string.IsNullOrEmpty(s);
    }

    private void ToggleLaunchAtStartup()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(StartupRegKey, true);
            if (key == null) return;

            if (IsLaunchAtStartupEnabled())
            {
                key.DeleteValue(StartupValueName, false);
            }
            else
            {
                string? exePath = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exePath))
                {
                    key.SetValue(StartupValueName, $"\"{exePath}\"");
                }
            }
        }
        catch
        {
            // Ignore registry errors
        }
        RefreshMenuStates();
    }

    private void QuitApp()
    {
        _cursorHider.SetHidden(false);
        ExitThread();
    }

    private sealed class SettingsModel
    {
        public bool SoundEnabled { get; set; } = true;
        public int Volume { get; set; } = 60;
        public bool HideCursor { get; set; }
        public double CatScale { get; set; } = 1.0;
    }

    private void LoadPreferences()
    {
        try
        {
            if (!File.Exists(SettingsPath)) return;
            var model = JsonSerializer.Deserialize<SettingsModel>(File.ReadAllText(SettingsPath));
            if (model == null) return;
            _soundEnabled = model.SoundEnabled;
            _volume = Math.Clamp(model.Volume, 0, 100);
            _hideCursor = model.HideCursor;
            if (model.CatScale > 0.4) _catScale = model.CatScale;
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
                SoundEnabled = _soundEnabled,
                Volume = _volume,
                HideCursor = _hideCursor,
                CatScale = _catScale
            };
            File.WriteAllText(SettingsPath, JsonSerializer.Serialize(model, new JsonSerializerOptions { WriteIndented = true }));
        }
        catch
        {
        }
    }
}
