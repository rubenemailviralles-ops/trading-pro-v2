package pro.trading.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import java.util.concurrent.atomic.AtomicInteger;

final class Alerts {
    static final int RUNNING = 1, STUCK = 2;
    private static final AtomicInteger seq = new AtomicInteger((int) (System.currentTimeMillis() / 1000 % 1_000_000) + 10);
    static int next() { return seq.incrementAndGet(); }

    private static NotificationManager manager(Context c) {
        NotificationManager m = c.getSystemService(NotificationManager.class);
        m.createNotificationChannel(new NotificationChannel("running", "Running strategies", NotificationManager.IMPORTANCE_LOW));
        m.createNotificationChannel(new NotificationChannel("trades", "Trades", NotificationManager.IMPORTANCE_DEFAULT));
        m.createNotificationChannel(new NotificationChannel("problems", "Problems", NotificationManager.IMPORTANCE_HIGH));
        return m;
    }
    static boolean allowed(Context c) { return manager(c).areNotificationsEnabled(); }
    private static Notification.Builder base(Context c, String channel) {
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(c, channel).setSmallIcon(R.drawable.status).setContentIntent(open).setColor(c.getColor(R.color.sel));
    }
    static Notification running(Context c, int n, String text) {
        manager(c);
        Notification.Builder b = base(c, "running").setContentTitle(n == 1 ? "1 strategy running" : n + " strategies running").setContentText(text).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false);
        if (android.os.Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }
    static void show(Context c, int id, Notification n) { if (allowed(c)) manager(c).notify(id, n); }
    static void say(Context c, int id, String title, String body, boolean urgent) {
        show(c, id, base(c, urgent ? "problems" : "trades").setContentTitle(title).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body)).setAutoCancel(true).build());
    }
    static void clear(Context c, int id) { manager(c).cancel(id); }
    private Alerts() {}
}
