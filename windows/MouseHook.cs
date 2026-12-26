using System.Diagnostics;
using System.Runtime.InteropServices;

namespace CatCursor;

/// <summary>
/// Global low-level Windows mouse hook (WH_MOUSE_LL) capturing move, clicks, and scroll across all apps.
/// </summary>
public sealed class MouseHook : IDisposable
{
    private const int WH_MOUSE_LL = 14;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_LBUTTONUP = 0x0202;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_RBUTTONUP = 0x0205;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MBUTTONUP = 0x0208;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_MOUSEHWHEEL = 0x020E;

    private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

    private readonly LowLevelMouseProc _proc;
    private IntPtr _hookId = IntPtr.Zero;

    public event Action<int, int>? MouseMove;
    public event Action<int, int, int>? MouseDown;
    public event Action<int, int, int>? MouseUp;
    public event Action<double, double>? MouseScroll;

    public MouseHook()
    {
        _proc = HookCallback;
    }

    public void Start()
    {
        if (_hookId != IntPtr.Zero) return;
        using var curProcess = Process.GetCurrentProcess();
        using var curModule = curProcess.MainModule;
        IntPtr moduleHandle = curModule != null ? GetModuleHandle(curModule.ModuleName) : IntPtr.Zero;
        _hookId = SetWindowsHookEx(WH_MOUSE_LL, _proc, moduleHandle, 0);
    }

    public void Stop()
    {
        if (_hookId == IntPtr.Zero) return;
        UnhookWindowsHookEx(_hookId);
        _hookId = IntPtr.Zero;
    }

    public void Dispose() => Stop();

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            int msg = wParam.ToInt32();
            var info = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);

            switch (msg)
            {
                case WM_MOUSEMOVE:
                    MouseMove?.Invoke(info.pt.x, info.pt.y);
                    break;
                case WM_LBUTTONDOWN:
                    MouseDown?.Invoke(info.pt.x, info.pt.y, 0);
                    break;
                case WM_LBUTTONUP:
                    MouseUp?.Invoke(info.pt.x, info.pt.y, 0);
                    break;
                case WM_MBUTTONDOWN:
                    MouseDown?.Invoke(info.pt.x, info.pt.y, 1);
                    break;
                case WM_MBUTTONUP:
                    MouseUp?.Invoke(info.pt.x, info.pt.y, 1);
                    break;
                case WM_RBUTTONDOWN:
                    MouseDown?.Invoke(info.pt.x, info.pt.y, 2);
                    break;
                case WM_RBUTTONUP:
                    MouseUp?.Invoke(info.pt.x, info.pt.y, 2);
                    break;
                case WM_MOUSEWHEEL:
                {
                    short wheelDelta = (short)((info.mouseData >> 16) & 0xFFFF);
                    // Normalize notch (120) to match web wheel delta (~100 per notch, inverted so down is positive)
                    double dy = -(wheelDelta / 120.0) * 100.0;
                    MouseScroll?.Invoke(0, dy);
                    break;
                }
                case WM_MOUSEHWHEEL:
                {
                    short wheelDelta = (short)((info.mouseData >> 16) & 0xFFFF);
                    double dx = (wheelDelta / 120.0) * 100.0;
                    MouseScroll?.Invoke(dx, 0);
                    break;
                }
            }
        }

        return CallNextHookEx(_hookId, nCode, wParam, lParam);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int x;
        public int y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);
}
