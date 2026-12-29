package pro.trading.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import java.io.OutputStream;
import org.json.JSONException;
import org.json.JSONObject;

/** What the page may ask of the phone. See apps/web/src/lib/native.ts. Called on a background thread. */
final class Bridge {
    private final Page page;
    private final KeyBox keys;
    Bridge(Page p) { page = p; keys = new KeyBox(p.prefs); }

    @JavascriptInterface public int version() { return 1; }
    @JavascriptInterface public void http(int id, String request) {
        if (!page.trusted()) return;
        Http.send(id, request, (reply) -> page.main.post(() -> page.js("window.__tpHttp&&window.__tpHttp(" + reply + ")")));
    }
    @JavascriptInterface public void running(int count, String text) { if (page.trusted()) page.main.post(() -> page.running(count, text)); }
    @JavascriptInterface public void beat() { page.main.post(page::beat); }
    @JavascriptInterface public void alert(String title, String body, boolean urgent) { if (page.trusted() && page.screen() == null) Alerts.say(page.app, Alerts.next(), title, body, urgent); }
    @JavascriptInterface public void saveKey(String k) { if (page.trusted()) keys.save(k); }
    @JavascriptInterface public String readKey() { return page.trusted() ? keys.read() : ""; }
    @JavascriptInterface public void clearKey() { if (page.trusted()) keys.clear(); }
    @JavascriptInterface public String setup() {
        try { return new JSONObject().put("battery", page.app.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(page.app.getPackageName())).put("alerts", Alerts.allowed(page.app)).put("maker", Build.MANUFACTURER.isEmpty() ? "" : Build.MANUFACTURER.substring(0, 1).toUpperCase(java.util.Locale.ROOT) + Build.MANUFACTURER.substring(1)).toString(); }
        catch (JSONException e) { return "{}"; }
    }
    @JavascriptInterface public void fix(String what) { if (page.trusted()) page.main.post(() -> { if (page.screen() instanceof MainActivity) ((MainActivity) page.screen()).fix(what); }); }
    @JavascriptInterface public void copy(String text) { if (page.trusted()) page.app.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Trading Pro", text)); }
    @JavascriptInterface public boolean save(String name, String mime, String base64) {
        if (!page.trusted() || Build.VERSION.SDK_INT < 29) return false;
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, name.replaceAll("[\\\\/:*?\"<>|]", "-")); v.put(MediaStore.Downloads.MIME_TYPE, mime); v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        try {
            Uri u = page.app.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (u == null) return false;
            try (OutputStream o = page.app.getContentResolver().openOutputStream(u)) { if (o == null) return false; o.write(Base64.decode(base64, Base64.DEFAULT)); }
            return true;
        } catch (Exception e) { return false; }
    }
}
