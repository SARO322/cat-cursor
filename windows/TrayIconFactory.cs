using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

namespace CatCursor;

/// <summary>
/// Generates a crisp vector Black Cat icon with amber eyes for the Windows system tray.
/// </summary>
public static class TrayIconFactory
{
    public static Icon CreateCatTrayIcon()
    {
        const int sz = 32;
        using var bmp = new Bitmap(sz, sz);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);

            using var path = new GraphicsPath();
            // Black cat head silhouette with pointed ears
            path.AddPolygon(new[]
            {
                new PointF(5f, 12f),
                new PointF(6f, 2f),
                new PointF(12.5f, 8.5f),
                new PointF(19.5f, 8.5f),
                new PointF(26f, 2f),
                new PointF(27f, 12f),
                new PointF(28.5f, 20f),
                new PointF(24f, 27.5f),
                new PointF(16f, 29.5f),
                new PointF(8f, 27.5f),
                new PointF(3.5f, 20f),
            });

            // Sticker white outline so it stands out on both light and dark Windows taskbars
            using var outlinePen = new Pen(Color.FromArgb(246, 246, 243), 2.4f)
            {
                LineJoin = LineJoin.Round
            };
            g.DrawPath(outlinePen, path);

            using var furBrush = new SolidBrush(Color.FromArgb(12, 12, 12));
            g.FillPath(furBrush, path);

            // Golden amber eyes (#EAB73C)
            using var eyeBrush = new SolidBrush(Color.FromArgb(234, 183, 60));
            g.FillEllipse(eyeBrush, 9.2f, 14.5f, 4.4f, 4.4f);
            g.FillEllipse(eyeBrush, 18.4f, 14.5f, 4.4f, 4.4f);

            // Vertical pupils
            using var pupilBrush = new SolidBrush(Color.FromArgb(10, 10, 10));
            g.FillEllipse(pupilBrush, 10.7f, 15.1f, 1.4f, 3.2f);
            g.FillEllipse(pupilBrush, 19.9f, 15.1f, 1.4f, 3.2f);
        }

        IntPtr hIcon = bmp.GetHicon();
        try
        {
            using var tmp = Icon.FromHandle(hIcon);
            return (Icon)tmp.Clone();
        }
        finally
        {
            DestroyIcon(hIcon);
        }
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DestroyIcon(IntPtr hIcon);
}
