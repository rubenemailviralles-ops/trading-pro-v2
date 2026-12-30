package pro.trading.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.widget.ProgressBar;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Offers a newer version of this app when the person opens it, and installs it over this one, which keeps strategies
 * and keys. Android itself refuses a file that isn't signed with the key this copy was signed with.
 * The site inside the app updates separately, without any of this.
 */
final class Updater {
    // The tag android.yml gives each release. Its number is the versionCode.
    private static final Pattern RELEASE = Pattern.compile("/releases/tag/(android-(\\d{1,9}))$");
    private static final long AGAIN = 3_600_000, LATER = 12 * 3_600_000;
    private static final int TIMEOUT = 20_000;
    /** The copy on the screen, for the installer's answers. Main thread only. */
    private static Updater shown;

    private final Activity activity;
    private static long next;
    private boolean busy;
    private AlertDialog dialog;

    Updater(Activity a) { activity = a; shown = this; }
    void close() { if (shown == this) shown = null; dismiss(); }

    /** Silent when offline or up to date. */
    void check() {
        long now = SystemClock.elapsedRealtime();
        if (busy || now < next) return;
        next = now + AGAIN;
        new Thread(() -> {
            try {
                Matcher m = RELEASE.matcher(latest());
                if (m.find() && Integer.parseInt(m.group(2)) > BuildConfig.VERSION_CODE) { String tag = m.group(1); onScreen(() -> offer(tag)); }
            } catch (IOException | RuntimeException e) { Log.i(Page.TAG, "Could not check for an update: " + e); }
        }, "update-check").start();
    }
    /** GitHub answers this address by pointing to the newest release. */
    private static String latest() throws IOException {
        HttpURLConnection c = open(BuildConfig.RELEASES + "/latest");
        try { c.setInstanceFollowRedirects(false); String to = c.getHeaderField("Location"); return to == null ? "" : to; } finally { c.disconnect(); }
    }
    private void offer(String tag) {
        next = SystemClock.elapsedRealtime() + LATER;
        String running = Page.get(activity).count() > 0 ? " Running strategies pause for a moment and then carry on. Stops at your broker stay in place." : "";
        show(new AlertDialog.Builder(activity).setTitle("Update available")
            .setMessage("A new version of Trading Pro is ready. Your strategies, keys and settings stay as they are." + running + " The app closes to install it, so open it again afterwards.")
            .setPositiveButton("Update", (d, w) -> download(tag)).setNegativeButton("Later", null));
    }

    private void download(String tag) {
        busy = true;
        ProgressBar bar = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        int pad = Math.round(24 * activity.getResources().getDisplayMetrics().density);
        bar.setPadding(pad, pad, pad, pad); bar.setIndeterminate(true);
        show(new AlertDialog.Builder(activity).setTitle("Downloading update").setView(bar).setCancelable(false));
        Context app = activity.getApplicationContext();
        new Thread(() -> {
            PackageInstaller installer = app.getPackageManager().getPackageInstaller();
            int id = -1;
            try {
                // Leftovers of updates that were never finished.
                for (PackageInstaller.SessionInfo old : installer.getMySessions()) installer.abandonSession(old.getSessionId());
                PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                p.setAppPackageName(app.getPackageName());
                id = installer.createSession(p);
                try (PackageInstaller.Session s = installer.openSession(id)) {
                    copy(BuildConfig.RELEASES + "/download/" + tag + "/Trading-Pro.apk", s, bar);
                    // Android adds the outcome to this intent, so it has to be changeable. Only our own receiver gets it.
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                    s.commit(PendingIntent.getBroadcast(app, 1, new Intent(app, Result.class), flags).getIntentSender());
                }
            } catch (IOException | RuntimeException e) {
                Log.e(Page.TAG, "Downloading the update failed", e);
                if (id != -1) try { installer.abandonSession(id); } catch (RuntimeException gone) { /* already */ }
                onScreen(() -> fail("The update could not be downloaded. Check your internet connection, then close and open the app to try again."));
            }
        }, "update").start();
    }
    private void copy(String url, PackageInstaller.Session s, ProgressBar bar) throws IOException {
        HttpURLConnection c = open(url);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            long size = c.getContentLengthLong(), done = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = s.openWrite("app", 0, size)) {
                byte[] part = new byte[64 * 1024];
                for (int n; (n = in.read(part)) != -1; ) {
                    out.write(part, 0, n); done += n;
                    if (size > 0) { int percent = (int) (done * 100 / size); onScreen(() -> { bar.setIndeterminate(false); bar.setProgress(percent); }); }
                }
                if (size > 0 && done != size) throw new IOException("Got " + done + " of " + size + " bytes");
                s.fsync(out);
            }
        } finally { c.disconnect(); }
    }

    /** What Android's installer answers. Not reachable for other apps. */
    public static final class Result extends BroadcastReceiver {
        @SuppressWarnings("deprecation")
        @Override public void onReceive(Context c, Intent i) {
            int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            Updater u = shown;
            if (u == null || status == PackageInstaller.STATUS_SUCCESS) return;
            u.busy = false; u.dismiss();
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                // Android's own install screen. The first time it also explains how to allow installs from this app.
                Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) u.activity.startActivity(confirm);
            } else if (status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                Log.e(Page.TAG, "Installing the update failed: " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
                u.fail("Android could not install the update. This version and your data are unchanged. Check that the phone has free space, then close and open the app to try again.");
            }
        }
    }

    private void fail(String why) { busy = false; next = 0; show(new AlertDialog.Builder(activity).setMessage(why).setPositiveButton(android.R.string.ok, null)); }
    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(TIMEOUT); c.setReadTimeout(TIMEOUT); return c;
    }
    private void onScreen(Runnable r) { activity.runOnUiThread(() -> { if (!activity.isFinishing() && !activity.isDestroyed()) r.run(); }); }
    private void show(AlertDialog.Builder b) { dismiss(); dialog = b.show(); }
    private void dismiss() { if (dialog != null) { dialog.dismiss(); dialog = null; } }
}
