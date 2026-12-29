package pro.trading.app;

import android.annotation.SuppressLint;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

/** Alive while at least one strategy runs. Holds the phone's processor and Wi-Fi awake, and shows the permanent notification. */
public final class TradingService extends Service {
    private static TradingService live;
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;

    static void start(Context c) {
        if (live != null) { live.show(); return; }
        try { c.startForegroundService(new Intent(c, TradingService.class)); }
        catch (RuntimeException e) {
            Log.w(Page.TAG, "Android refused to start in the background", e);
            Alerts.say(c, Alerts.STUCK, "Open Trading Pro to keep trading", "Android stopped it from starting by itself. Allow it to run without battery limits under Connections.", true);
        }
    }
    static void stop(Context c) { if (live != null) c.stopService(new Intent(c, TradingService.class)); }

    private void show() {
        Page p = Page.get(this);
        android.app.Notification n = Alerts.running(this, Math.max(1, p.count()), p.text());
        if (Build.VERSION.SDK_INT >= 34) startForeground(Alerts.RUNNING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE); else startForeground(Alerts.RUNNING, n);
    }
    @SuppressLint("WakelockTimeout") @SuppressWarnings("deprecation")
    @Override public void onCreate() {
        super.onCreate(); live = this; show();
        cpu = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TradingPro:strategies"); cpu.setReferenceCounted(false); cpu.acquire();
        wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "TradingPro:strategies"); wifi.setReferenceCounted(false); wifi.acquire();
    }
    @Override public int onStartCommand(Intent i, int flags, int id) {
        show();
        if (Page.get(this).count() == 0) { stopSelf(); return START_NOT_STICKY; }
        return START_STICKY;
    }
    @Override public void onDestroy() { live = null; if (cpu != null) cpu.release(); if (wifi != null) wifi.release(); super.onDestroy(); }
    @Override public IBinder onBind(Intent i) { return null; }
}
