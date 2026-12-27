using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Text;
using System.Text.Json;

namespace CatCursor;

public sealed class UpdateStateDto
{
    public string Status { get; set; } = "idle"; // idle | checking | upToDate | available | downloading | installing | error
    public string LatestVersion { get; set; } = "";
    public string Notes { get; set; } = "";
    public int Progress { get; set; }
    public string Message { get; set; } = "";
    public bool CanAutoInstall { get; set; } = true;
}

public sealed class UpdateService : IDisposable
{
    private const string LatestReleaseApi = "https://api.github.com/repos/SARO322/cat-cursor/releases/latest";
    private const string FallbackReleasesUrl = "https://github.com/SARO322/cat-cursor/releases/latest";

    private readonly HttpClient _http;
    private bool _isBusy;

    public string CurrentVersion { get; }
    public UpdateStateDto State { get; private set; } = new();
    public string LatestDownloadUrl { get; private set; } = "";
    public string LatestReleaseUrl { get; private set; } = FallbackReleasesUrl;
    public long LatestAssetSize { get; private set; }

    public event Action<UpdateStateDto>? StateChanged;
    public event Action<string, string>? UpdateAvailable;

    public UpdateService()
    {
        var ver = Assembly.GetExecutingAssembly().GetName().Version;
        CurrentVersion = ver != null
            ? $"{ver.Major}.{ver.Minor}.{Math.Max(0, ver.Build)}"
            : "1.2.0";

        _http = new HttpClient
        {
            Timeout = TimeSpan.FromSeconds(15)
        };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"CatCursor-Windows/{CurrentVersion}");
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
    }

    public void Dispose()
    {
        _http.Dispose();
    }

    private void PublishState(UpdateStateDto next)
    {
        State = next;
        StateChanged?.Invoke(next);
    }

    public async Task CheckForUpdatesAsync(bool manual, string? skippedVersion)
    {
        if (_isBusy) return;
        _isBusy = true;

        if (manual)
        {
            PublishState(new UpdateStateDto
            {
                Status = "checking",
                Message = "Проверяем обновления…"
            });
        }

        try
        {
            using var resp = await _http.GetAsync(LatestReleaseApi);
            if (!resp.IsSuccessStatusCode)
            {
                if (manual)
                {
                    PublishState(new UpdateStateDto
                    {
                        Status = "error",
                        Message = $"Не удалось проверить обновления (HTTP {(int)resp.StatusCode})"
                    });
                }
                return;
            }

            string json = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            string tag = root.TryGetProperty("tag_name", out var tagEl) ? (tagEl.GetString() ?? "") : "";
            string cleanVer = tag.Trim().TrimStart('v', 'V');
            string body = root.TryGetProperty("body", out var bodyEl) ? (bodyEl.GetString() ?? "") : "";
            string htmlUrl = root.TryGetProperty("html_url", out var urlEl) ? (urlEl.GetString() ?? FallbackReleasesUrl) : FallbackReleasesUrl;

            string downloadUrl = "";
            long assetSize = 0;
            if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var asset in assetsEl.EnumerateArray())
                {
                    string name = asset.TryGetProperty("name", out var nEl) ? (nEl.GetString() ?? "") : "";
                    if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                    {
                        downloadUrl = asset.TryGetProperty("browser_download_url", out var dEl) ? (dEl.GetString() ?? "") : "";
                        assetSize = asset.TryGetProperty("size", out var sEl) && sEl.TryGetInt64(out long sz) ? sz : 0;
                        if (string.Equals(name, "CatCursor.exe", StringComparison.OrdinalIgnoreCase)) break;
                    }
                }
            }

            LatestReleaseUrl = string.IsNullOrEmpty(htmlUrl) ? FallbackReleasesUrl : htmlUrl;
            LatestDownloadUrl = downloadUrl;
            LatestAssetSize = assetSize;

            if (IsNewerVersion(cleanVer, CurrentVersion))
            {
                if (string.IsNullOrEmpty(downloadUrl))
                {
                    if (manual)
                    {
                        PublishState(new UpdateStateDto
                        {
                            Status = "upToDate",
                            Message = $"Обновление v{cleanVer} ещё собирается для Windows. Попробуйте позже."
                        });
                    }
                    return;
                }

                bool isSkipped = !manual
                    && !string.IsNullOrWhiteSpace(skippedVersion)
                    && string.Equals(skippedVersion.Trim().TrimStart('v', 'V'), cleanVer, StringComparison.OrdinalIgnoreCase);

                if (isSkipped)
                {
                    return;
                }

                PublishState(new UpdateStateDto
                {
                    Status = "available",
                    LatestVersion = cleanVer,
                    Notes = body,
                    CanAutoInstall = true
                });
                UpdateAvailable?.Invoke(cleanVer, body);
            }
            else if (manual)
            {
                PublishState(new UpdateStateDto
                {
                    Status = "upToDate",
                    Message = $"Установлена последняя версия (v{CurrentVersion})"
                });
            }
        }
        catch
        {
            if (manual)
            {
                PublishState(new UpdateStateDto
                {
                    Status = "error",
                    Message = "Нет подключения к GitHub. Попробуйте позже."
                });
            }
        }
        finally
        {
            _isBusy = false;
        }
    }

    public async Task DownloadAndInstallAsync(Action prepareExit)
    {
        if (_isBusy) return;
        if (string.IsNullOrEmpty(LatestDownloadUrl))
        {
            OpenUrl(LatestReleaseUrl);
            return;
        }

        _isBusy = true;
        string targetVersion = State.LatestVersion;

        try
        {
            PublishState(new UpdateStateDto
            {
                Status = "downloading",
                LatestVersion = targetVersion,
                Progress = 0,
                CanAutoInstall = true
            });

            string updatesDir = Path.Combine(OverlayForm.AppDataDir, "updates");
            Directory.CreateDirectory(updatesDir);
            string tempExe = Path.Combine(updatesDir, $"CatCursor-v{targetVersion}.exe");

            using var dlClient = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            dlClient.DefaultRequestHeaders.UserAgent.ParseAdd($"CatCursor-Windows/{CurrentVersion}");

            using var response = await dlClient.GetAsync(LatestDownloadUrl, HttpCompletionOption.ResponseHeadersRead);
            response.EnsureSuccessStatusCode();

            long totalBytes = response.Content.Headers.ContentLength ?? LatestAssetSize;
            await using var src = await response.Content.ReadAsStreamAsync();
            await using (var dst = File.Create(tempExe))
            {
                byte[] buffer = new byte[81920];
                long downloaded = 0;
                int lastReported = -1;
                int read;
                while ((read = await src.ReadAsync(buffer)) > 0)
                {
                    await dst.WriteAsync(buffer.AsMemory(0, read));
                    downloaded += read;
                    if (totalBytes > 0)
                    {
                        int pct = (int)Math.Clamp(downloaded * 100L / totalBytes, 0, 100);
                        if (pct != lastReported)
                        {
                            lastReported = pct;
                            PublishState(new UpdateStateDto
                            {
                                Status = "downloading",
                                LatestVersion = targetVersion,
                                Progress = pct,
                                CanAutoInstall = true
                            });
                        }
                    }
                }
            }

            var fi = new FileInfo(tempExe);
            if (!fi.Exists || fi.Length < 1_000_000)
            {
                throw new InvalidOperationException("Скачанный файл повреждён.");
            }

            string? currentExe = Environment.ProcessPath;
            bool canSwapInPlace = !string.IsNullOrEmpty(currentExe)
                && currentExe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
                && CanWriteToDirectory(Path.GetDirectoryName(currentExe));

            if (!canSwapInPlace || string.IsNullOrEmpty(currentExe))
            {
                PublishState(new UpdateStateDto
                {
                    Status = "idle",
                    Message = "Файл скачан. Запустите новый CatCursor.exe из открывшейся папки."
                });
                Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{tempExe}\"") { UseShellExecute = true });
                return;
            }

            PublishState(new UpdateStateDto
            {
                Status = "installing",
                LatestVersion = targetVersion,
                Progress = 100,
                CanAutoInstall = true
            });

            int pid = Environment.ProcessId;
            string scriptPath = Path.Combine(Path.GetTempPath(), $"catcursor-update-{pid}.cmd");
            string script = $@"@echo off
setlocal
set ""SRC={tempExe}""
set ""DST={currentExe}""
:waitloop
tasklist /FI ""PID eq {pid}"" 2>NUL | find /I ""{pid}"" >NUL
if not errorlevel 1 (
    timeout /t 1 /nobreak >NUL
    goto waitloop
)
for /L %%i in (1,1,15) do (
    move /Y ""%SRC%"" ""%DST%"" >NUL 2>&1
    if exist ""%DST%"" if not exist ""%SRC%"" goto launch
    timeout /t 1 /nobreak >NUL
)
:launch
start """" ""%DST%""
del ""%~f0"" >NUL 2>&1
";
            File.WriteAllText(scriptPath, script, new UTF8Encoding(false));

            Process.Start(new ProcessStartInfo
            {
                FileName = "cmd.exe",
                Arguments = $"/c \"\"{scriptPath}\"\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            });

            prepareExit();
        }
        catch (Exception ex)
        {
            PublishState(new UpdateStateDto
            {
                Status = "error",
                Message = $"Ошибка обновления: {ex.Message}"
            });
        }
        finally
        {
            _isBusy = false;
        }
    }

    public void OpenReleasePage() => OpenUrl(LatestReleaseUrl);

    private static void OpenUrl(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch
        {
        }
    }

    private static bool CanWriteToDirectory(string? dir)
    {
        if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return false;
        string probe = Path.Combine(dir, $".catcursor-write-test-{Guid.NewGuid():N}.tmp");
        try
        {
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static bool IsNewerVersion(string candidate, string current)
    {
        if (!TryParseSemVer(candidate, out var c)) return false;
        if (!TryParseSemVer(current, out var cur)) return false;
        return c > cur;
    }

    private static bool TryParseSemVer(string raw, out Version version)
    {
        version = new Version(0, 0, 0);
        if (string.IsNullOrWhiteSpace(raw)) return false;
        string cleaned = raw.Trim().TrimStart('v', 'V');
        int dash = cleaned.IndexOf('-');
        if (dash >= 0) cleaned = cleaned[..dash];
        var parts = cleaned.Split('.');
        if (parts.Length < 2) return false;
        if (!int.TryParse(parts[0], out int maj)) return false;
        if (!int.TryParse(parts[1], out int min)) return false;
        int pat = parts.Length >= 3 && int.TryParse(parts[2], out int p) ? p : 0;
        version = new Version(maj, min, pat);
        return true;
    }
}
