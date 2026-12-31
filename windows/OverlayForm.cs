using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CatCursor;

/// <summary>
/// Transparent, borderless, 100% click-through topmost WinForms overlay hosting WebView2.
/// Uses WS_EX_LAYERED | WS_EX_TRANSPARENT + DwmExtendFrameIntoClientArea so Windows passes
/// all clicks straight through while compositing the WebView2 alpha channel over the desktop.
/// </summary>
public sealed class OverlayForm : Form
{
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TOPMOST = 0x00000008;
    private const int WS_EX_TRANSPARENT = 0x00000020;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int WS_EX_LAYERED = 0x00080000;
    private const int WS_EX_NOACTIVATE = 0x08000000;
    private const uint LWA_ALPHA = 0x00000002;
    private const int WM_NCHITTEST = 0x0084;
    private const int WM_MOUSEACTIVATE = 0x0021;
    private static readonly IntPtr HTTRANSPARENT = new(-1);
    private static readonly IntPtr MA_NOACTIVATE = new(3);

    private static readonly IntPtr HWND_TOPMOST = new(-1);
    private const uint SWP_NOACTIVATE = 0x0010;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const uint MONITOR_DEFAULTTONEAREST = 2;

    private readonly WebView2 _webView;
    private readonly List<string> _pendingScripts = new();
    private bool _isLoaded;
    private Rectangle _activeBounds;
    private double _dpiScaleX = 1.0;
    private double _dpiScaleY = 1.0;

    private int _moveQueued;
    private int _lastMoveX;
    private int _lastMoveY;

    protected override bool ShowWithoutActivation => true;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST;
            return cp;
        }
    }

    public OverlayForm()
    {
        Text = "CatCursor Overlay";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.Black; // Black + DwmExtendFrameIntoClientArea(-1) = 100% transparent DWM surface

        var primary = Screen.PrimaryScreen ?? Screen.AllScreens[0];
        _activeBounds = primary.Bounds;
        Bounds = _activeBounds;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.Transparent,
            Enabled = false
        };
        Controls.Add(_webView);

        Load += OnFormLoad;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyDwmAndClickThrough();
        MoveToMonitorBounds(_activeBounds);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_NCHITTEST)
        {
            m.Result = HTTRANSPARENT;
            return;
        }
        if (m.Msg == WM_MOUSEACTIVATE)
        {
            m.Result = MA_NOACTIVATE;
            return;
        }
        base.WndProc(ref m);
    }

    private void ApplyDwmAndClickThrough()
    {
        if (!IsHandleCreated) return;

        var margins = new MARGINS { cxLeftWidth = -1, cxRightWidth = -1, cyTopHeight = -1, cyBottomHeight = -1 };
        DwmExtendFrameIntoClientArea(Handle, ref margins);

        int exStyle = GetWindowLong(Handle, GWL_EXSTYLE);
        SetWindowLong(Handle, GWL_EXSTYLE, exStyle | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST);
        SetLayeredWindowAttributes(Handle, 0, 255, LWA_ALPHA);

        EnumChildWindows(Handle, (childHwnd, _) =>
        {
            int childEx = GetWindowLong(childHwnd, GWL_EXSTYLE);
            SetWindowLong(childHwnd, GWL_EXSTYLE, childEx | WS_EX_TRANSPARENT);
            EnableWindow(childHwnd, false);
            return true;
        }, IntPtr.Zero);
    }

    public static string AppDataDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "CatCursor");

    public static string WebDir => Path.Combine(AppDataDir, "web");
    public static string UserDataDir => Path.Combine(AppDataDir, "WebView2Data");

    private static bool _assetsExtracted;
    private static Task<CoreWebView2Environment>? _sharedEnvTask;

    public static Task<CoreWebView2Environment> GetSharedWebViewEnvironmentAsync()
    {
        if (_sharedEnvTask == null || _sharedEnvTask.IsFaulted || _sharedEnvTask.IsCanceled)
        {
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
            _sharedEnvTask = CoreWebView2Environment.CreateAsync(null, UserDataDir, options);
        }
        return _sharedEnvTask;
    }

    private async void OnFormLoad(object? sender, EventArgs e)
    {
        Exception? lastError = null;
        for (int attempt = 1; attempt <= 3; attempt++)
        {
            try
            {
                EnsureWebAssetsExtracted();

                var env = await GetSharedWebViewEnvironmentAsync();
                await _webView.EnsureCoreWebView2Async(env);

                var core = _webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsStatusBarEnabled = false;

                core.SetVirtualHostNameToFolderMapping(
                    "catcursor.local",
                    WebDir,
                    CoreWebView2HostResourceAccessKind.Allow);

                core.NavigationCompleted += (_, _) =>
                {
                    ApplyDwmAndClickThrough();
                    _isLoaded = true;
                    var scripts = _pendingScripts.ToArray();
                    _pendingScripts.Clear();
                    foreach (var js in scripts)
                    {
                        _ = _webView.ExecuteScriptAsync(js);
                    }
                };

                ApplyDwmAndClickThrough();
                core.Navigate("https://catcursor.local/overlay.html");
                return;
            }
            catch (Exception ex)
            {
                lastError = ex;
                LogStartupError($"Overlay init attempt {attempt}/3 failed: {ex.Message}");
                if (attempt < 3)
                {
                    _sharedEnvTask = null;
                    await Task.Delay(1500);
                }
            }
        }

        if (lastError != null)
        {
            MessageBox.Show(
                $"Failed to initialize WebView2 overlay:\n{lastError.Message}\n\nMake sure Microsoft Edge WebView2 Runtime is installed.",
                "CatCursor",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private static void LogStartupError(string message)
    {
        try
        {
            Directory.CreateDirectory(AppDataDir);
            string logPath = Path.Combine(AppDataDir, "startup.log");
            File.AppendAllText(logPath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {message}{Environment.NewLine}");
        }
        catch
        {
        }
    }

    public static void EnsureWebAssetsExtracted()
    {
        if (_assetsExtracted) return;
        ExtractEmbeddedWebAssets(WebDir);
        _assetsExtracted = true;
    }

    private static void ExtractEmbeddedWebAssets(string targetDir)
    {
        Directory.CreateDirectory(targetDir);
        var asm = Assembly.GetExecutingAssembly();
        foreach (string resName in asm.GetManifestResourceNames())
        {
            if (!resName.StartsWith("web/", StringComparison.Ordinal)) continue;
            string fileName = resName.Substring("web/".Length);
            string destPath = Path.Combine(targetDir, fileName);
            using Stream? src = asm.GetManifestResourceStream(resName);
            if (src == null) continue;
            using FileStream dst = File.Create(destPath);
            src.CopyTo(dst);
        }
    }

    private void MoveToMonitorBounds(Rectangle bounds)
    {
        _activeBounds = bounds;
        UpdateMonitorDpi(bounds);

        if (IsHandleCreated)
        {
            SetWindowPos(Handle, HWND_TOPMOST, bounds.X, bounds.Y, bounds.Width, bounds.Height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        else
        {
            Bounds = bounds;
        }
    }

    private void UpdateMonitorDpi(Rectangle bounds)
    {
        var pt = new POINT { X = bounds.X + bounds.Width / 2, Y = bounds.Y + bounds.Height / 2 };
        IntPtr hMon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
        if (hMon != IntPtr.Zero && GetDpiForMonitor(hMon, 0, out uint dpiX, out uint dpiY) == 0 && dpiX > 0 && dpiY > 0)
        {
            _dpiScaleX = dpiX / 96.0;
            _dpiScaleY = dpiY / 96.0;
        }
        else
        {
            _dpiScaleX = 1.0;
            _dpiScaleY = 1.0;
        }
    }

    private (double x, double y) ToLocalCssPoint(int screenX, int screenY)
    {
        if (!_activeBounds.Contains(screenX, screenY))
        {
            var screen = Screen.FromPoint(new Point(screenX, screenY));
            if (screen.Bounds != _activeBounds)
            {
                MoveToMonitorBounds(screen.Bounds);
            }
        }

        double localX = (screenX - _activeBounds.X) / _dpiScaleX;
        double localY = (screenY - _activeBounds.Y) / _dpiScaleY;
        return (localX, localY);
    }

    private void RunJS(string script)
    {
        if (_isLoaded && _webView.CoreWebView2 != null)
        {
            _ = _webView.ExecuteScriptAsync(script);
        }
        else
        {
            _pendingScripts.Add(script);
        }
    }

    private void PostUI(Action action)
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            BeginInvoke(action);
        }
        catch (ObjectDisposedException)
        {
        }
        catch (InvalidOperationException)
        {
        }
    }

    // MARK: - CatBridge Helpers

    public void SendMoveFromHook(int screenX, int screenY)
    {
        Volatile.Write(ref _lastMoveX, screenX);
        Volatile.Write(ref _lastMoveY, screenY);

        if (Interlocked.Exchange(ref _moveQueued, 1) == 0)
        {
            PostUI(() =>
            {
                Interlocked.Exchange(ref _moveQueued, 0);
                int x = Volatile.Read(ref _lastMoveX);
                int y = Volatile.Read(ref _lastMoveY);
                var (lx, ly) = ToLocalCssPoint(x, y);
                RunJS(string.Format(CultureInfo.InvariantCulture,
                    "window.CatBridge && window.CatBridge.move({0:F1}, {1:F1});", lx, ly));
            });
        }
    }

    public void SendMouseDown(int screenX, int screenY, int button) =>
        PostUI(() =>
        {
            var (lx, ly) = ToLocalCssPoint(screenX, screenY);
            RunJS(string.Format(CultureInfo.InvariantCulture,
                "window.CatBridge && window.CatBridge.down({0:F1}, {1:F1}, {2});", lx, ly, button));
        });

    public void SendMouseUp(int screenX, int screenY, int button) =>
        PostUI(() =>
        {
            var (lx, ly) = ToLocalCssPoint(screenX, screenY);
            RunJS(string.Format(CultureInfo.InvariantCulture,
                "window.CatBridge && window.CatBridge.up({0:F1}, {1:F1}, {2});", lx, ly, button));
        });

    public void SendScroll(double dx, double dy) =>
        PostUI(() =>
        {
            RunJS(string.Format(CultureInfo.InvariantCulture,
                "window.CatBridge && window.CatBridge.scroll({0:F2}, {1:F2});", dx, dy));
        });

    public void SetScale(double scale) =>
        RunJS(string.Format(CultureInfo.InvariantCulture,
            "window.CatBridge && window.CatBridge.setScale({0:F2});", scale));

    public void SetEnabled(bool enabled) =>
        RunJS($"window.CatBridge && window.CatBridge.setEnabled({(enabled ? "true" : "false")});");

    public void SetSound(bool enabled) =>
        RunJS($"window.CatBridge && window.CatBridge.setSound({(enabled ? "true" : "false")});");

    public void SetVolume(int volume)
    {
        int clamped = Math.Clamp(volume, 0, 100);
        RunJS($"window.CatBridge && window.CatBridge.setVolume({clamped});");
    }

    public void SetHideCursor(bool hidden) =>
        RunJS($"window.CatBridge && window.CatBridge.setHideCursor({(hidden ? "true" : "false")});");

    public void SetYarn(bool visible) =>
        RunJS($"window.CatBridge && window.CatBridge.setYarn({(visible ? "true" : "false")});");

    public void ToggleLoading() =>
        RunJS("window.CatBridge && window.CatBridge.toggleLoading();");

    public void SetSystemLoading(bool loading) =>
        RunJS($"window.CatBridge && window.CatBridge.setSystemLoading({(loading ? "true" : "false")});");

    public void TriggerMeow() =>
        RunJS("window.CatBridge && window.CatBridge.meow();");

    public void SetConfig(object config)
    {
        string json = JsonSerializer.Serialize(config);
        RunJS($"window.CatBridge && window.CatBridge.setConfig({json});");
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct MARGINS
    {
        public int cxLeftWidth;
        public int cxRightWidth;
        public int cyTopHeight;
        public int cyBottomHeight;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X;
        public int Y;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint crKey, byte bAlpha, uint dwFlags);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnableWindow(IntPtr hWnd, [MarshalAs(UnmanagedType.Bool)] bool bEnable);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);
}
