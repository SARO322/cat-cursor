using System.Runtime.InteropServices;

namespace CatCursor;

/// <summary>
/// Safely hides and restores the Windows system cursor by swapping standard cursors
/// with a transparent 1x1 cursor and restoring via SPI_SETCURSORS on disable/exit.
/// </summary>
public sealed class CursorHider : IDisposable
{
    private const uint SPI_SETCURSORS = 0x0057;
    private static readonly uint[] StandardCursorIds =
    {
        32512, // OCR_NORMAL (Arrow)
        32513, // OCR_IBEAM
        32514, // OCR_WAIT
        32515, // OCR_CROSS
        32516, // OCR_UP
        32642, // OCR_SIZENWSE
        32643, // OCR_SIZENESW
        32644, // OCR_SIZEWE
        32645, // OCR_SIZENS
        32646, // OCR_SIZEALL
        32648, // OCR_NO
        32649, // OCR_HAND
        32650  // OCR_APPSTARTING
    };

    private bool _isHidden;

    public void SetHidden(bool hidden)
    {
        if (hidden == _isHidden) return;
        _isHidden = hidden;

        if (hidden)
        {
            ApplyTransparentCursors();
        }
        else
        {
            RestoreSystemCursors();
        }
    }

    public void Dispose()
    {
        if (_isHidden)
        {
            _isHidden = false;
            RestoreSystemCursors();
        }
    }

    private static void ApplyTransparentCursors()
    {
        byte[] andMask = { 0xFF };
        byte[] xorMask = { 0x00 };

        foreach (uint id in StandardCursorIds)
        {
            IntPtr blank = CreateCursor(IntPtr.Zero, 0, 0, 1, 1, andMask, xorMask);
            if (blank != IntPtr.Zero)
            {
                // SetSystemCursor destroys the passed cursor handle when done
                SetSystemCursor(blank, id);
            }
        }
    }

    public static void RestoreSystemCursors()
    {
        SystemParametersInfo(SPI_SETCURSORS, 0, IntPtr.Zero, 0);
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr CreateCursor(
        IntPtr hInst, int xHotSpot, int yHotSpot, int nWidth, int nHeight,
        byte[] pvANDPlane, byte[] pvXORPlane);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetSystemCursor(IntPtr hcur, uint id);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, IntPtr pvParam, uint fWinIni);
}
