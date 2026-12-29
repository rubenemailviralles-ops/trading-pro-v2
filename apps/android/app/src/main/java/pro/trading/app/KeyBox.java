package pro.trading.app;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Holds one small secret, encrypted by a key that lives in the phone's own key store and can't be copied off it. */
final class KeyBox {
    private static final String STORE = "AndroidKeyStore", NAME = "trading-pro", HOW = "AES/GCM/NoPadding";
    private final SharedPreferences prefs;
    KeyBox(SharedPreferences p) { prefs = p; }

    private SecretKey key() throws GeneralSecurityException {
        try {
            KeyStore s = KeyStore.getInstance(STORE); s.load(null);
            SecretKey k = (SecretKey) s.getKey(NAME, null);
            if (k != null) return k;
        } catch (java.io.IOException e) { throw new GeneralSecurityException(e); }
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        g.init(new KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }
    void save(String secret) {
        try {
            Cipher c = Cipher.getInstance(HOW); c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV(), d = c.doFinal(secret.getBytes(StandardCharsets.UTF_8));
            prefs.edit().putString("key", b64(iv) + "." + b64(d)).commit();
        } catch (GeneralSecurityException e) { Log.w(Page.TAG, "The key store refused: the PIN will be needed after a restart"); }
    }
    String read() {
        String[] p = prefs.getString("key", "").split("\\.");
        if (p.length != 2) return "";
        try {
            Cipher c = Cipher.getInstance(HOW); c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException e) { clear(); return ""; }
    }
    void clear() { prefs.edit().remove("key").commit(); }
    private static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }
}
