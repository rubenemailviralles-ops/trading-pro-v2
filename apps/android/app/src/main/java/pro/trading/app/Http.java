package pro.trading.app;

import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** Requests to brokers, made by the app because several brokers refuse them from a web page. Nothing is logged but the host. */
final class Http {
    private static final Set<String> HOSTS = new HashSet<>(Arrays.asList(
        "api.bybit.com", "api-demo.bybit.com", "fapi.binance.com", "demo-fapi.binance.com", "api.alpaca.markets", "paper-api.alpaca.markets", "data.alpaca.markets",
        "api-fxtrade.oanda.com", "api-fxpractice.oanda.com", "openapi.ctrader.com", "www.bitstamp.net"));
    private static final int MAX = 32 * 1024 * 1024;
    private static final ExecutorService POOL = Executors.newFixedThreadPool(8);

    static void send(int id, String request, Consumer<String> done) {
        POOL.execute(() -> {
            JSONObject out = new JSONObject();
            try {
                out.put("id", id);
                try { call(new JSONObject(request), out); }
                catch (IOException | SecurityException e) { out.put("error", e instanceof SecurityException ? "This address isn't allowed" : "No connection"); }
            } catch (JSONException e) { Log.w(Page.TAG, "Bad request from the page"); return; }
            done.accept(out.toString());
        });
    }
    private static void call(JSONObject r, JSONObject out) throws JSONException, IOException {
        URL u = new URL(r.getString("url"));
        if (!"https".equals(u.getProtocol()) || !HOSTS.contains(u.getHost()) || (u.getPort() != -1 && u.getPort() != 443) || u.getUserInfo() != null) throw new SecurityException();
        if (!BuildConfig.TEST_HOST.isEmpty()) u = new URL(BuildConfig.TEST_HOST + "/" + u.getHost() + u.getFile());
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        try {
            c.setConnectTimeout(12_000); c.setReadTimeout(14_000); c.setInstanceFollowRedirects(false); c.setUseCaches(false);
            String method = r.getString("method"); c.setRequestMethod(method);
            JSONObject h = r.getJSONObject("headers");
            for (Iterator<String> i = h.keys(); i.hasNext(); ) { String k = i.next(); c.setRequestProperty(k, h.getString(k)); }
            boolean writes = !method.equals("GET") && !method.equals("DELETE");
            if (writes) {
                byte[] b = r.isNull("body") ? new byte[0] : r.getString("body").getBytes(StandardCharsets.UTF_8);
                // A fixed length also stops Android from quietly sending an order twice when a connection drops.
                c.setDoOutput(true); c.setFixedLengthStreamingMode(b.length);
                try (OutputStream o = c.getOutputStream()) { o.write(b); }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            out.put("status", status); out.put("type", c.getContentType() == null ? "" : c.getContentType()); out.put("body", in == null ? "" : read(in));
        } finally { c.disconnect(); }
    }
    private static String read(InputStream in) throws IOException {
        try (InputStream i = in) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[16_384];
            for (int n; (n = i.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > MAX) throw new IOException("Too large"); }
            return o.toString("UTF-8");
        }
    }
    private Http() {}
}
