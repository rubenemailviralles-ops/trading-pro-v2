package pro.trading.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.widget.FrameLayout;
import android.widget.TextView;

/** The screen. It only borrows the page: closing it changes nothing about what is running. */
public final class MainActivity extends Activity {
    FrameLayout frame;
    private TextView note;
    private ValueCallback<Uri[]> picking;
    private Updater updater;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        frame = new FrameLayout(this);
        note = new TextView(this); note.setText("Can't reach Trading Pro. Check your internet connection. Trying again every few seconds."); note.setTextSize(16); note.setGravity(Gravity.CENTER); note.setPadding(72, 0, 72, 0); note.setBackgroundColor(getColor(R.color.bg)); note.setVisibility(View.GONE);
        frame.addView(note, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        updater = new Updater(this);
    }
    void offline(boolean yes) { note.setVisibility(yes ? View.VISIBLE : View.GONE); }
    @Override protected void onStart() { super.onStart(); Page.get(this).show(this); updater.check(); }
    @Override protected void onDestroy() { updater.close(); super.onDestroy(); }
    @Override protected void onStop() { Page.get(this).hide(this); super.onStop(); }
    @SuppressLint("GestureBackNavigation") @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { if (!Page.get(this).back()) moveTaskToBack(true); }

    boolean pick(ValueCallback<Uri[]> done, WebChromeClient.FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = done;
        try { startActivityForResult(p.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE), 1); return true; }
        catch (RuntimeException e) { picking = null; return false; }
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        if (request != 1 || picking == null) return;
        Uri[] out = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) { out = new Uri[data.getClipData().getItemCount()]; for (int i = 0; i < out.length; i++) out[i] = data.getClipData().getItemAt(i).getUri(); }
            else if (data.getData() != null) out = new Uri[]{data.getData()};
        }
        picking.onReceiveValue(out); picking = null;
    }
    @SuppressLint("BatteryLife")
    void fix(String what) {
        Uri me = Uri.parse("package:" + getPackageName());
        try {
            if (what.equals("battery")) startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, me));
            else if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !Page.get(this).prefs.getBoolean("asked", false)) { Page.get(this).prefs.edit().putBoolean("asked", true).apply(); requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2); }
            else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        } catch (RuntimeException e) { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, me)); }
    }
}
