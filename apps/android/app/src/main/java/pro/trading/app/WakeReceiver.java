package pro.trading.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After the phone restarts, the app updates, or Android closed it: carry on if strategies were running. */
public final class WakeReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        if (c.getSharedPreferences("shell", Context.MODE_PRIVATE).getInt("count", 0) == 0) return;
        Page.later(c); TradingService.start(c);
    }
}
