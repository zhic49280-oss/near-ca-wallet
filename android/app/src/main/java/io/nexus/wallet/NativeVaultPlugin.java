package io.nexus.wallet;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * NativeVault: Android Keystore 包裹「vault key」，BiometricPrompt.CryptoObject 绑定认证与解密。
 *
 * - setup(): 生成不可导出的 Keystore wrapping key；生成随机 vault key；用生物识别授权加密并保存 vault key。
 * - unlock(): 生物识别/系统凭据授权后解出 vault key，只在原生内存中保留到 lock()/destroy()。
 * - encrypt()/decrypt(): 用内存中的 vault key 做 AES-256-GCM；不把 vault key 交给 JS。
 *
 * 安全边界：设备被 root/调试时仍可能读进程内存；生物识别变更、覆盖安装/重签名需真机验证。
 */
@CapacitorPlugin(name = "NativeVault")
public class NativeVaultPlugin extends Plugin {

    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final String WRAP_KEY_ALIAS = "nexus_vault_wrap_key_v1";
    private static final String PREFS_NAME = "nexus_native_vault";
    private static final String PREF_WRAPPED_KEY = "wrapped_key_b64";
    private static final String PREF_WRAP_IV = "wrap_iv_b64";
    private static final String PREF_VERSION = "vault_version";
    private static final String CIPHER_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;
    private static final int KEY_BYTES = 32;

    private byte[] sessionKey = null;
    private CancellationSignal activeSignal = null;

    @Override
    protected void handleOnDestroy() {
        if (activeSignal != null) {
            try {
                activeSignal.cancel();
            } catch (Exception ignored) {
            }
            activeSignal = null;
        }
        clearSession();
        super.handleOnDestroy();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private KeyStore keyStore() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        return ks;
    }

    private SecretKey wrappingKey() throws Exception {
        KeyStore.Entry entry = keyStore().getEntry(WRAP_KEY_ALIAS, null);
        if (!(entry instanceof KeyStore.SecretKeyEntry)) return null;
        return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
    }

    private void generateWrappingKey() throws Exception {
        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec.Builder builder = new KeyGenParameterSpec.Builder(
                WRAP_KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(false);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setUserAuthenticationParameters(
                    0,
                    KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL
            );
        } else {
            builder.setUserAuthenticationValidityDurationSeconds(-1);
        }
        keyGenerator.init(builder.build());
        keyGenerator.generateKey();
    }

    private void clearSession() {
        if (sessionKey != null) {
            Arrays.fill(sessionKey, (byte) 0);
            sessionKey = null;
        }
    }

    private void cleanupVault() {
        clearSession();
        try {
            KeyStore ks = keyStore();
            if (ks.containsAlias(WRAP_KEY_ALIAS)) ks.deleteEntry(WRAP_KEY_ALIAS);
        } catch (Exception ignored) {
        }
        prefs().edit().clear().apply();
    }

    private void reject(PluginCall call, String message, String code) {
        call.reject(message != null ? message : code, code);
    }

    private interface CipherResult {
        void onSuccess(Cipher cipher);

        void onError(String code, String message);
    }

    private void runCipherPrompt(Activity activity, Cipher cipher, String title, String subtitle, CipherResult result) {
        activity.runOnUiThread(() -> {
            try {
                BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                        .setTitle(title)
                        .setSubtitle(subtitle);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    builder.setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_STRONG
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                    );
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    builder.setDeviceCredentialAllowed(true);
                }

                BiometricPrompt prompt = builder.build();
                CancellationSignal signal = new CancellationSignal();
                if (activeSignal != null) {
                    try {
                        activeSignal.cancel();
                    } catch (Exception ignored) {
                    }
                }
                activeSignal = signal;
                NativeSecurityPlugin.isAuthenticating = true;

                prompt.authenticate(
                        new BiometricPrompt.CryptoObject(cipher),
                        signal,
                        activity.getMainExecutor(),
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult authResult) {
                                NativeSecurityPlugin.isAuthenticating = false;
                                if (activeSignal == signal) activeSignal = null;
                                BiometricPrompt.CryptoObject cryptoObject = authResult != null ? authResult.getCryptoObject() : null;
                                Cipher authorized = cryptoObject != null ? cryptoObject.getCipher() : null;
                                if (authorized == null) {
                                    result.onError("AUTH_NO_CRYPTO", "Authentication did not authorize the vault key");
                                    return;
                                }
                                result.onSuccess(authorized);
                            }

                            @Override
                            public void onAuthenticationError(int errorCode, CharSequence errString) {
                                NativeSecurityPlugin.isAuthenticating = false;
                                if (activeSignal == signal) activeSignal = null;
                                boolean cancelled = errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                                        || errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                                        || errorCode == 13;
                                result.onError(
                                        cancelled ? "AUTH_CANCELLED" : "AUTH_FAILED",
                                        errString != null ? errString.toString() : "Authentication failed"
                                );
                            }

                            @Override
                            public void onAuthenticationFailed() {
                                // Keep the prompt open for retry.
                            }
                        }
                );
            } catch (Exception ex) {
                NativeSecurityPlugin.isAuthenticating = false;
                result.onError(
                        "AUTH_UNAVAILABLE",
                        ex.getMessage() != null ? ex.getMessage() : "Biometric prompt unavailable"
                );
            }
        });
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        boolean hasVault = false;
        try {
            hasVault = keyStore().containsAlias(WRAP_KEY_ALIAS) && prefs().contains(PREF_WRAPPED_KEY);
        } catch (Exception ignored) {
        }

        KeyguardManager keyguardManager = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        boolean supportsPasscode = keyguardManager != null && keyguardManager.isDeviceSecure();
        boolean supportsBiometrics = false;
        String biometryType = "none";

        PackageManager pm = getContext().getPackageManager();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            BiometricManager biometricManager = (BiometricManager) getContext().getSystemService(Context.BIOMETRIC_SERVICE);
            if (biometricManager != null) {
                supportsBiometrics = biometricManager.canAuthenticate(
                        BiometricManager.Authenticators.BIOMETRIC_STRONG
                                | BiometricManager.Authenticators.BIOMETRIC_WEAK
                ) == BiometricManager.BIOMETRIC_SUCCESS;
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            supportsBiometrics = pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
        }

        if (supportsBiometrics) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && pm.hasSystemFeature(PackageManager.FEATURE_FACE)) {
                biometryType = "face";
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && pm.hasSystemFeature(PackageManager.FEATURE_IRIS)) {
                biometryType = "iris";
            } else {
                biometryType = "fingerprint";
            }
        } else if (supportsPasscode) {
            biometryType = "passcode";
        }

        JSObject out = new JSObject();
        out.put("platform", "android");
        out.put("hasVault", hasVault);
        out.put("available", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && (supportsBiometrics || supportsPasscode));
        out.put("supportsBiometrics", supportsBiometrics);
        out.put("supportsPasscode", supportsPasscode);
        out.put("biometryType", biometryType);
        call.resolve(out);
    }

    @PluginMethod
    public void setup(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            reject(call, "Android 9+ is required for biometric vault", "AUTH_UNAVAILABLE");
            return;
        }
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            reject(call, "Activity unavailable", "AUTH_UNAVAILABLE");
            return;
        }

        try {
            KeyStore ks = keyStore();
            SharedPreferences p = prefs();
            if (ks.containsAlias(WRAP_KEY_ALIAS) || p.contains(PREF_WRAPPED_KEY)) {
                reject(call, "Vault already exists", "VAULT_ALREADY_INITIALIZED");
                return;
            }

            generateWrappingKey();
            SecretKey wrappingKey = wrappingKey();
            if (wrappingKey == null) {
                reject(call, "Failed to create wrapping key", "VAULT_SETUP_FAILED");
                return;
            }

            final byte[] vaultKey = new byte[KEY_BYTES];
            new SecureRandom().nextBytes(vaultKey);
            final Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, wrappingKey);

            runCipherPrompt(activity, cipher, "Set up Nexus Wallet", "Authenticate to create the encrypted vault", new CipherResult() {
                @Override
                public void onSuccess(Cipher authorized) {
                    try {
                        byte[] wrapped = authorized.doFinal(vaultKey);
                        byte[] iv = authorized.getIV();
                        p.edit()
                                .putString(PREF_WRAPPED_KEY, Base64.encodeToString(wrapped, Base64.NO_WRAP))
                                .putString(PREF_WRAP_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                                .putInt(PREF_VERSION, 1)
                                .apply();
                        sessionKey = vaultKey;
                        JSObject out = new JSObject();
                        out.put("hasVault", true);
                        out.put("created", true);
                        call.resolve(out);
                    } catch (Exception ex) {
                        cleanupVault();
                        reject(call, ex.getMessage(), "VAULT_SETUP_FAILED");
                    }
                }

                @Override
                public void onError(String code, String message) {
                    cleanupVault();
                    reject(call, message, code);
                }
            });
        } catch (Exception ex) {
            cleanupVault();
            reject(call, ex.getMessage(), "VAULT_SETUP_FAILED");
        }
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        if (sessionKey != null) {
            JSObject out = new JSObject();
            out.put("authenticated", true);
            out.put("type", "session");
            call.resolve(out);
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            reject(call, "Android 9+ is required for biometric vault", "AUTH_UNAVAILABLE");
            return;
        }
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            reject(call, "Activity unavailable", "AUTH_UNAVAILABLE");
            return;
        }

        try {
            SharedPreferences p = prefs();
            String wrappedB64 = p.getString(PREF_WRAPPED_KEY, null);
            String ivB64 = p.getString(PREF_WRAP_IV, null);
            if (wrappedB64 == null || ivB64 == null) {
                reject(call, "Vault is not initialized", "VAULT_NOT_INITIALIZED");
                return;
            }
            SecretKey wrappingKey = wrappingKey();
            if (wrappingKey == null) {
                reject(call, "Vault wrapping key missing", "VAULT_NOT_INITIALIZED");
                return;
            }

            final byte[] wrapped = Base64.decode(wrappedB64, Base64.NO_WRAP);
            final byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            final Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, wrappingKey, new GCMParameterSpec(GCM_TAG_BITS, iv));

            String reason = call.getString("reason", "Unlock Nexus Wallet");
            runCipherPrompt(activity, cipher, "Unlock Nexus Wallet", reason, new CipherResult() {
                @Override
                public void onSuccess(Cipher authorized) {
                    try {
                        byte[] key = authorized.doFinal(wrapped);
                        if (key.length != KEY_BYTES) {
                            Arrays.fill(key, (byte) 0);
                            reject(call, "Vault key has invalid length", "VAULT_DECRYPT_FAILED");
                            return;
                        }
                        sessionKey = key;
                        JSObject out = new JSObject();
                        out.put("authenticated", true);
                        out.put("type", "biometric");
                        call.resolve(out);
                    } catch (Exception ex) {
                        reject(call, ex.getMessage(), "VAULT_DECRYPT_FAILED");
                    }
                }

                @Override
                public void onError(String code, String message) {
                    reject(call, message, code);
                }
            });
        } catch (Exception ex) {
            reject(call, ex.getMessage(), "VAULT_UNLOCK_FAILED");
        }
    }

    @PluginMethod
    public void encrypt(PluginCall call) {
        byte[] key = sessionKey;
        if (key == null) {
            reject(call, "Vault is locked", "VAULT_LOCKED");
            return;
        }
        String plaintext = call.getString("plaintext");
        if (plaintext == null) {
            reject(call, "plaintext is required", "VAULT_PAYLOAD_INVALID");
            return;
        }

        try {
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"));
            byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            byte[] iv = cipher.getIV();
            long now = System.currentTimeMillis();

            JSObject envelope = new JSObject();
            envelope.put("v", 1);
            envelope.put("alg", "AES-256-GCM");
            envelope.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP));
            envelope.put("ct", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
            envelope.put("createdAt", now);
            envelope.put("updatedAt", now);

            JSObject out = new JSObject();
            out.put("envelope", envelope);
            call.resolve(out);
        } catch (Exception ex) {
            reject(call, ex.getMessage(), "VAULT_ENCRYPT_FAILED");
        }
    }

    @PluginMethod
    public void decrypt(PluginCall call) {
        byte[] key = sessionKey;
        if (key == null) {
            reject(call, "Vault is locked", "VAULT_LOCKED");
            return;
        }
        String ciphertextJson = call.getString("ciphertext");
        if (ciphertextJson == null) {
            reject(call, "ciphertext is required", "VAULT_ENVELOPE_INVALID");
            return;
        }

        try {
            JSONObject envelope = new JSONObject(ciphertextJson);
            String ivB64 = envelope.getString("iv");
            String ctB64 = envelope.getString("ct");
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(ctB64, Base64.NO_WRAP);

            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plaintext = cipher.doFinal(ciphertext);

            JSObject out = new JSObject();
            out.put("plaintext", new String(plaintext, StandardCharsets.UTF_8));
            call.resolve(out);
        } catch (Exception ex) {
            reject(call, ex.getMessage(), "VAULT_DECRYPT_FAILED");
        }
    }

    @PluginMethod
    public void lock(PluginCall call) {
        clearSession();
        call.resolve();
    }

    @PluginMethod
    public void destroy(PluginCall call) {
        cleanupVault();
        call.resolve();
    }
}
