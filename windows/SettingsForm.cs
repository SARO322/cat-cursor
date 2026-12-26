using System.Drawing;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CatCursor;

public sealed class SettingsForm : Form
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly WebView2 _webView;
    private bool _isLoaded;
    private bool _forceClose;
    private object? _pendingState;
    private object? _pendingUpdateState;

    public event Action<string, JsonElement>? ActionReceived;

    public SettingsForm()
    {
        Text = "Настройки — Cat Cursor";
        Icon = TrayIconFactory.CreateCatTrayIcon();
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(476, 680);
        BackColor = Color.FromArgb(234, 234, 234);

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(234, 234, 234)
        };
        Controls.Add(_webView);

        Load += OnFormLoad;
    }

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
