package pro.trading.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.MutableContextWrapper;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * The one copy of Trading Pro on this phone. The screen shows it while the app is open; the rest of the time it
 * belongs to nobody and keeps running, because TradingService holds the phone awake for it.
 */
final class Page {
    static final String TAG = "TradingPro";
    private static final long PULSE = 2_000, SILENT = 120_000, RETRY = 10_000, CHECK = 15 * 60_000;
    @SuppressLint("StaticFieldLeak") private static Page one;

    final Context app;
    final SharedPreferences prefs;
    final Handler main = new Handler(Looper.getMainLooper());
    private final MutableContextWrapper wrap;
    private WebView web;
    private final OffScreen offScreen = new OffScreen();
    private boolean away;
    private volatile MainActivity screen;
    private volatile boolean trusted = true;
    private boolean failed, warned;
    private long loadedAt, beatAt, hiddenAt;
    private volatile int count;
    private volatile String text;

    /** Main thread only. */
    static Page get(Context c) { if (one == null) one = new Page(c.getApplicationContext()); return one; }

    private Page(Context c) {
        app = c; wrap = new MutableContextWrapper(c);
        prefs = c.getSharedPreferences("shell", Context.MODE_PRIVATE);
        count = prefs.getInt("count", 0); text = "Starting";
        build();
        // Started by the phone rather than by a person, after a restart for example.
        if (count > 0) main.post(() -> { if (screen == null) settle(); });
        main.postDelayed(this::pulse, PULSE);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void build() {
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(wrap);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setBackgroundColor(app.getColor(R.color.bg));
        // Off screen, the page must not be the first thing Android drops.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.addJavascriptInterface(new Bridge(this), "TPNative");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) { return screen != null && screen.pick(done, p); }
        });
        web.setDownloadListener((url, agent, disposition, mime, length) -> outside(Uri.parse(url)));
        load();
    }
    private void load() { failed = false; loadedAt = beatAt = SystemClock.elapsedRealtime(); web.loadUrl(BuildConfig.SITE); }
    private void rebuild() {
        if (away) { away = false; offScreen.release(); }
        WebView old = web; if (old.getParent() != null) ((ViewGroup) old.getParent()).removeView(old);
        build(); old.destroy();
        if (screen != null) show(screen); else settle();
    }

    // ---------- The screen
    void show(MainActivity a) {
        long now = SystemClock.elapsedRealtime();
        // The site updates by itself. A copy that has been open for half a day, unseen, is replaced on the way in.
        if (screen == null && hiddenAt > 0 && now - hiddenAt > 30 * 60_000 && now - loadedAt > 12 * 3_600_000) web.reload();
        screen = a; wrap.setBaseContext(a);
        settle();
        a.frame.addView(web, 0, new ViewGroup.LayoutParams(-1, -1));
        web.onResume(); a.offline(failed);
        // The page looks for a newer version of itself on the way in. Off screen it can't tell that it is off screen.
        js("window.dispatchEvent(new Event('tp-open'))");
    }
    void hide(MainActivity a) {
        if (screen != a) return;
        screen = null; hiddenAt = SystemClock.elapsedRealtime();
        a.frame.removeView(web); wrap.setBaseContext(app);
        settle();
    }
    /** Off screen, the page works on while strategies run and rests when none do. */
    private void settle() {
        boolean need = screen == null && count > 0;
        if (need && !away) { away = true; web.onResume(); offScreen.hold(app, web); }
        else if (!need && away) { away = false; offScreen.release(); }
        if (screen == null && count == 0) web.onPause();
        if (screen != null && web.getParent() != null) ((ViewGroup) web.getParent()).removeView(web);
    }
    Activity screen() { return screen; }
    boolean back() { if (!web.canGoBack()) return false; web.goBack(); return true; }
    /** Only pages of this site may use the bridge. Everything else opens in the browser. */
    boolean trusted() { return trusted; }
    void outside(Uri u) {
        if (!"https".equals(u.getScheme())) return;
        try { app.startActivity(new Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); } catch (RuntimeException e) { Log.w(TAG, "No app opens " + u.getHost()); }
    }

    // ---------- Keeping it going
    int count() { return count; }
    String text() { return text; }
    void running(int n, String t) {
        count = Math.max(0, n); text = t;
        prefs.edit().putInt("count", count).apply();
        if (screen == null) settle();
        if (count > 0) { TradingService.start(app); later(app); } else TradingService.stop(app);
    }
    void beat() { beatAt = SystemClock.elapsedRealtime(); if (warned) { warned = false; Alerts.clear(app, Alerts.STUCK); } }
    void js(String code) { web.evaluateJavascript(code, null); }
    private void pulse() {
        main.postDelayed(this::pulse, PULSE);
        if (count == 0) return;
        js("window.__tpPulse&&window.__tpPulse()");
        long now = SystemClock.elapsedRealtime(), quiet = now - beatAt;
        if (quiet > SILENT && now - loadedAt > SILENT) { Log.w(TAG, "The page went quiet, loading it again"); long since = beatAt; load(); beatAt = since; }
        if (quiet > 5 * 60_000 && !warned) { warned = true; Alerts.say(app, Alerts.STUCK, "Strategies are not running", "Trading Pro can't load. Check the internet connection. Stops already at your broker stay in place.", true); }
    }
    /** If Android ends the app anyway, this wakes it again within about fifteen minutes. */
    static void later(Context c) {
        PendingIntent p = PendingIntent.getBroadcast(c, 0, new Intent(c, WakeReceiver.class).setAction("pro.trading.app.CHECK"), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + CHECK, p);
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            if (!r.isForMainFrame()) return true;
            if (ours(r.getUrl())) return false;
            outside(r.getUrl()); return true;
        }
        @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { trusted = ours(Uri.parse(url)); }
        @Override public void onPageFinished(WebView v, String url) { if (screen != null) screen.offline(failed); }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) retry(); }
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) { if (r.isForMainFrame()) retry(); }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { Log.w(TAG, "The page's process ended, starting it again"); if (v == web) rebuild(); return true; }
        private void retry() {
            failed = true; if (screen != null) screen.offline(true);
            main.postDelayed(() -> { if (failed) load(); }, RETRY);
        }
    }
    private static boolean ours(Uri u) { Uri s = Uri.parse(BuildConfig.SITE); return s.getScheme().equals(u.getScheme()) && s.getAuthority().equals(u.getAuthority()) && u.getPath() != null && u.getPath().startsWith(s.getPath()) && !u.getPath().contains(".."); }
}
