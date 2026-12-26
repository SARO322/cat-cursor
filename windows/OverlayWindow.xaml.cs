using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;
using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

namespace CatCursor;

/// <summary>
/// Transparent, borderless, click-through topmost overlay window hosting the shared Cat Cursor WebView2 engine.
/// </summary>
public partial class OverlayWindow : Window
{
    private const int GWL_EXSTYLE = -20;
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

    private readonly List<string> _pendingScripts = new();
    private bool _isLoaded;
    private IntPtr _hwnd = IntPtr.Zero;
    private Drawing.Rectangle _activeBounds;
    private double _dpiScaleX = 1.0;
    private double _dpiScaleY = 1.0;

    private int _moveQueued;
    private int _lastMoveX;
    private int _lastMoveY;

    public OverlayWindow()
    {
        InitializeComponent();
        WebView.DefaultBackgroundColor = Drawing.Color.Transparent;

        var primary = Forms.Screen.PrimaryScreen ?? Forms.Screen.AllScreens[0];
        _activeBounds = primary.Bounds;

        Loaded += OnLoaded;
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        _hwnd = new WindowInteropHelper(this).Handle;

        // Make WPF composition target & DWM frame fully transparent so WebView2 composites over the desktop
        var source = HwndSource.FromHwnd(_hwnd);
        if (source != null)
        {
            if (source.CompositionTarget != null)
            {
                source.CompositionTarget.BackgroundColor = System.Windows.Media.Colors.Transparent;
            }
            source.AddHook(WndProc);
        }
        var margins = new MARGINS { cxLeftWidth = -1, cxRightWidth = -1, cyTopHeight = -1, cyBottomHeight = -1 };
        DwmExtendFrameIntoClientArea(_hwnd, ref margins);

        ApplyClickThroughStyles();
        MoveToMonitorBounds(_activeBounds);
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WM_NCHITTEST)
        {
            handled = true;
            return HTTRANSPARENT;
        }
        if (msg == WM_MOUSEACTIVATE)
        {
            handled = true;
            return MA_NOACTIVATE;
        }
        return IntPtr.Zero;
    }

    private void ApplyClickThroughStyles()
    {
        if (_hwnd == IntPtr.Zero) return;

        int exStyle = GetWindowLong(_hwnd, GWL_EXSTYLE);
        SetWindowLong(_hwnd, GWL_EXSTYLE, exStyle | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE);
        SetLayeredWindowAttributes(_hwnd, 0, 255, LWA_ALPHA);

        // Also make all WebView2/Chromium child HWNDs non-interactive and click-through
        EnumChildWindows(_hwnd, (childHwnd, _) =>
        {
            int childEx = GetWindowLong(childHwnd, GWL_EXSTYLE);
            SetWindowLong(childHwnd, GWL_EXSTYLE, childEx | WS_EX_TRANSPARENT);
            EnableWindow(childHwnd, false);
            return true;
        }, IntPtr.Zero);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            string appData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CatCursor");
            string webDir = Path.Combine(appData, "web");
            string userDataDir = Path.Combine(appData, "WebView2Data");

            ExtractEmbeddedWebAssets(webDir);

            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir, options);
            await WebView.EnsureCoreWebView2Async(env);

            var core = WebView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsStatusBarEnabled = false;

            core.SetVirtualHostNameToFolderMapping(
                "catcursor.local",
                webDir,
                CoreWebView2HostResourceAccessKind.Allow);

            core.NavigationCompleted += (_, _) =>
            {
                ApplyClickThroughStyles();
                _isLoaded = true;
                var scripts = _pendingScripts.ToArray();
                _pendingScripts.Clear();
                foreach (var js in scripts)
                {
                    _ = WebView.ExecuteScriptAsync(js);
                }
            };

            ApplyClickThroughStyles();
            core.Navigate("https://catcursor.local/overlay.html");
        }
        catch (Exception ex)
        {
            System.Windows.MessageBox.Show(
                $"Failed to initialize WebView2 overlay:\n{ex.Message}\n\nMake sure Microsoft Edge WebView2 Runtime is installed.",
                "CatCursor",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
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

    private void MoveToMonitorBounds(Drawing.Rectangle bounds)
    {
        _activeBounds = bounds;
        UpdateMonitorDpi(bounds);

        if (_hwnd != IntPtr.Zero)
        {
            SetWindowPos(_hwnd, HWND_TOPMOST, bounds.X, bounds.Y, bounds.Width, bounds.Height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
        else
        {
            Left = bounds.X / _dpiScaleX;
            Top = bounds.Y / _dpiScaleY;
            Width = bounds.Width / _dpiScaleX;
            Height = bounds.Height / _dpiScaleY;
        }
    }

    private void UpdateMonitorDpi(Drawing.Rectangle bounds)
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
            var screen = Forms.Screen.FromPoint(new Drawing.Point(screenX, screenY));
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
        if (_isLoaded && WebView.CoreWebView2 != null)
        {
            _ = WebView.ExecuteScriptAsync(script);
        }
        else
        {
            _pendingScripts.Add(script);
        }
    }

    // MARK: - CatBridge Helpers (matching macOS OverlayWindowController)

    public void SendMoveFromHook(int screenX, int screenY)
    {
        Volatile.Write(ref _lastMoveX, screenX);
        Volatile.Write(ref _lastMoveY, screenY);

        if (Interlocked.Exchange(ref _moveQueued, 1) == 0)
        {
            Dispatcher.BeginInvoke(() =>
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

    public void SendMouseDown(int screenX, int screenY, int button)
    {
        Dispatcher.BeginInvoke(() =>
        {
            var (lx, ly) = ToLocalCssPoint(screenX, screenY);
            RunJS(string.Format(CultureInfo.InvariantCulture,
                "window.CatBridge && window.CatBridge.down({0:F1}, {1:F1}, {2});", lx, ly, button));
        });
    }

    public void SendMouseUp(int screenX, int screenY, int button)
    {
        Dispatcher.BeginInvoke(() =>
        {
            var (lx, ly) = ToLocalCssPoint(screenX, screenY);
            RunJS(string.Format(CultureInfo.InvariantCulture,
                "window.CatBridge && window.CatBridge.up({0:F1}, {1:F1}, {2});", lx, ly, button));
        });
    }

    public void SendScroll(double dx, double dy)
    {
        Dispatcher.BeginInvoke(() =>
        {
            RunJS(string.Format(CultureInfo.InvariantCulture,
                "window.CatBridge && window.CatBridge.scroll({0:F2}, {1:F2});", dx, dy));
        });
    }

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

    public void TriggerMeow() =>
        RunJS("window.CatBridge && window.CatBridge.meow();");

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

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetLayeredWindowAttributes(IntPtr hWnd, uint crKey, byte bAlpha, uint dwFlags);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnableWindow(IntPtr hWnd, [MarshalAs(UnmanagedType.Bool)] bool bEnable);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);
}
