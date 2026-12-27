using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace CatCursor;

public sealed class SettingsForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19;

    private static readonly Color LightBg = Color.FromArgb(234, 234, 234);
    private static readonly Color DarkBg = Color.FromArgb(20, 20, 22);

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly WebView2 _webView;
    private bool _isLoaded;
    private bool _forceClose;
    private string _uiTheme = "system";
    private object? _pendingState;
    private object? _pendingUpdateState;

    public event Action<string, JsonElement>? ActionReceived;

    public SettingsForm(string initialTheme = "system")
    {
        _uiTheme = NormalizeTheme(initialTheme);
        bool isDark = ResolveIsDark(_uiTheme);
        Color bg = isDark ? DarkBg : LightBg;

        Text = "Настройки — Cat Cursor";
        Icon = TrayIconFactory.CreateCatTrayIcon();
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(860, 760);
        BackColor = bg;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = bg
        };
        Controls.Add(_webView);

        SystemEvents.UserPreferenceChanged += OnSystemPreferenceChanged;
        Load += OnFormLoad;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyNativeTheme();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            SystemEvents.UserPreferenceChanged -= OnSystemPreferenceChanged;
        }
        base.Dispose(disposing);
    }

    public void ApplyTheme(string theme)
    {
        _uiTheme = NormalizeTheme(theme);
        RunOnUi(ApplyNativeTheme);
    }

    private void OnSystemPreferenceChanged(object? sender, UserPreferenceChangedEventArgs e)
    {
        if (_uiTheme == "system" && e.Category == UserPreferenceCategory.General)
        {
            RunOnUi(ApplyNativeTheme);
        }
    }

    private void ApplyNativeTheme()
    {
        bool isDark = ResolveIsDark(_uiTheme);
        Color bg = isDark ? DarkBg : LightBg;
        BackColor = bg;
        _webView.DefaultBackgroundColor = bg;

        if (IsHandleCreated)
        {
            int useDark = isDark ? 1 : 0;
            if (DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref useDark, sizeof(int)) != 0)
            {
                DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, ref useDark, sizeof(int));
            }
        }
    }

    private static string NormalizeTheme(string? raw) =>
        raw is "dark" or "light" ? raw : "system";

    private static bool ResolveIsDark(string theme)
    {
        if (theme == "dark") return true;
        if (theme == "light") return false;
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", false);
            if (key?.GetValue("AppsUseLightTheme") is int val)
            {
                return val == 0;
            }
        }
        catch
        {
        }
        return false;
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public void ShowOrActivate()
    {
        if (!Visible)
        {
            Show();
        }
        if (WindowState == FormWindowState.Minimized)
        {
            WindowState = FormWindowState.Normal;
        }
        Activate();
        BringToFront();
    }

    public void ForceClose()
    {
        _forceClose = true;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!_forceClose && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
            return;
        }
        base.OnFormClosing(e);
    }

    private async void OnFormLoad(object? sender, EventArgs e)
    {
        try
        {
            OverlayForm.EnsureWebAssetsExtracted();

            var env = await OverlayForm.GetSharedWebViewEnvironmentAsync();
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsStatusBarEnabled = false;

            core.SetVirtualHostNameToFolderMapping(
                "catcursor.local",
                OverlayForm.WebDir,
                CoreWebView2HostResourceAccessKind.Allow);

            core.WebMessageReceived += (_, args) =>
            {
                try
                {
                    using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                    var root = doc.RootElement.Clone();
                    if (root.TryGetProperty("action", out var actionEl))
                    {
                        string? action = actionEl.GetString();
                        if (!string.IsNullOrEmpty(action))
                        {
                            ActionReceived?.Invoke(action, root);
                        }
                    }
                }
                catch
                {
                }
            };

            core.NavigationCompleted += (_, _) =>
            {
                _isLoaded = true;
                if (_pendingState != null) PushState(_pendingState);
                if (_pendingUpdateState != null) PushUpdateState(_pendingUpdateState);
            };

            core.Navigate("https://catcursor.local/settings.html");
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"Не удалось открыть окно настроек:\n{ex.Message}",
                "CatCursor",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    public void PushState(object state)
    {
        _pendingState = state;
        if (!_isLoaded || _webView.CoreWebView2 == null || IsDisposed) return;
        string json = JsonSerializer.Serialize(state, JsonOptions);
        RunOnUi(() => _ = _webView.ExecuteScriptAsync($"window.SettingsUI && window.SettingsUI.setState({json});"));
    }

    public void PushUpdateState(object updateState)
    {
        _pendingUpdateState = updateState;
        if (!_isLoaded || _webView.CoreWebView2 == null || IsDisposed) return;
        string json = JsonSerializer.Serialize(updateState, JsonOptions);
        RunOnUi(() => _ = _webView.ExecuteScriptAsync($"window.SettingsUI && window.SettingsUI.setUpdateState({json});"));
    }

    private void RunOnUi(Action action)
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            if (InvokeRequired) BeginInvoke(action);
            else action();
        }
        catch
        {
        }
    }
}
