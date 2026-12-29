package pro.trading.app;

import android.app.Presentation;
import android.content.Context;
import android.graphics.SurfaceTexture;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Surface;
import android.view.View;
import android.view.WindowManager;

/**
 * A display of the app's own that nobody can see. Android's browser engine freezes a page five minutes after it was
 * last in view, which would stop trading in silence. In a window on this display the page counts as in view, with the
 * real screen off too. Measured on an emulator: telling the page it is visible, or pausing and resuming it, is not enough.
 */
final class OffScreen {
    private VirtualDisplay display;
    private Presentation window;
    private SurfaceTexture texture;
    private Surface surface;

    void hold(Context app, View page) {
        release();
        try {
            DisplayMetrics m = app.getResources().getDisplayMetrics();
            texture = new SurfaceTexture(false); texture.setDefaultBufferSize(m.widthPixels, m.heightPixels); surface = new Surface(texture);
            display = app.getSystemService(DisplayManager.class).createVirtualDisplay("Trading Pro", m.widthPixels, m.heightPixels, m.densityDpi, surface, 0);
            window = new Presentation(app, display.getDisplay());
            window.getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
            window.setContentView(page); window.show();
        } catch (RuntimeException e) {
            Log.w(Page.TAG, "No display of its own", e); release();
            Alerts.say(app, Alerts.STUCK, "Keep Trading Pro open", "This phone doesn't let it trade off screen. Trading may pause a few minutes after you leave the app.", true);
        }
    }
    void release() {
        if (window != null) { android.view.ViewGroup c = window.findViewById(android.R.id.content); if (c != null) c.removeAllViews(); window.dismiss(); window = null; }
        if (display != null) { display.release(); display = null; }
        if (surface != null) { surface.release(); surface = null; }
        if (texture != null) { texture.release(); texture = null; }
    }
}
