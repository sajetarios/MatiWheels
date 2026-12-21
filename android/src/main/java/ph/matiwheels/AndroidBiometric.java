package ph.matiwheels;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Native Android BiometricPrompt + hardware-backed AndroidKeyStore ES256
 * passkey bridge. Supports Face Unlock (Class 2 & 3), Fingerprint, and device
 * credential fallback on Android 9+ (API 28+) without storing passwords or
 * exposing private keys to JavaScript.
 */
final class AndroidBiometric {
 private static final String PREFS = "mw-biometric-creds";
 private static final String KEY_LIST = "items";
 private static final String KEYSTORE = "AndroidKeyStore";

 interface Callback {
  void onSuccess(JSONObject credential);
  void onError(String code, String message);
 }

 private final Activity activity;
 private final String origin;
 private final String expectedRpId;
 private CancellationSignal activeSignal;

 AndroidBiometric(Activity activity, String origin) {
  this.activity = activity;
  this.origin = origin;
  String host = Uri.parse(origin).getHost();
  this.expectedRpId = host != null ? host : "";
 }

 boolean active() {
  return activeSignal != null;
 }

 void cancel() {
  CancellationSignal s = activeSignal;
  activeSignal = null;
  if (s != null) {
   try { s.cancel(); } catch (RuntimeException ignored) {}
  }
 }

 boolean available() {
  if (Build.VERSION.SDK_INT < 28) return false;
  try {
   if (Build.VERSION.SDK_INT >= 30) {
    BiometricManager bm = activity.getSystemService(BiometricManager.class);
    if (bm == null) return false;
    int status = bm.canAuthenticate(
     BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.BIOMETRIC_WEAK
    );
    return status == BiometricManager.BIOMETRIC_SUCCESS;
   }
   if (Build.VERSION.SDK_INT == 29) {
    BiometricManager bm = activity.getSystemService(BiometricManager.class);
    return bm != null && bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
   }
   PackageManager pm = activity.getPackageManager();
   KeyguardManager km = activity.getSystemService(KeyguardManager.class);
   boolean hw = pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
   return hw && km != null && km.isDeviceSecure();
  } catch (RuntimeException ignored) {
   return false;
  }
 }

 private SharedPreferences prefs() {
  return activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
 }

 private synchronized JSONArray loadList() {
  try {
   return new JSONArray(prefs().getString(KEY_LIST, "[]"));
  } catch (Exception ignored) {
   return new JSONArray();
  }
 }

 private synchronized void saveList(JSONArray arr) {
  prefs().edit().putString(KEY_LIST, arr.toString()).commit();
 }

 private KeyStore openKeyStore() throws Exception {
  KeyStore ks = KeyStore.getInstance(KEYSTORE);
  ks.load(null);
  return ks;
 }

 private boolean keyExists(String alias) {
  try {
   return openKeyStore().containsAlias(alias);
  } catch (Exception ignored) {
   return false;
  }
 }

 synchronized boolean hasEnrolled() {
  JSONArray list = loadList();
  for (int i = 0; i < list.length(); i++) {
   JSONObject item = list.optJSONObject(i);
   if (item != null && keyExists(item.optString("alias", ""))) return true;
  }
  return false;
 }

 synchronized void remove(String credId) {
  if (credId == null || credId.isEmpty()) return;
  JSONArray list = loadList();
  JSONArray kept = new JSONArray();
  for (int i = 0; i < list.length(); i++) {
   JSONObject item = list.optJSONObject(i);
   if (item == null) continue;
   if (credId.equals(item.optString("credId"))) {
    String alias = item.optString("alias", "");
    if (!alias.isEmpty()) {
     try { openKeyStore().deleteEntry(alias); } catch (Exception ignored) {}
    }
   } else {
    kept.put(item);
   }
  }
  saveList(kept);
 }

 private void prompt(String title, String subtitle, Runnable onVerified, Callback cb) {
  if (Build.VERSION.SDK_INT < 28 || !available()) {
   cb.onError("unavailable", "Face or fingerprint sign-in is not set up on this phone.");
   return;
  }
  if (activeSignal != null) {
   cb.onError("busy", "Biometric verification is already open.");
   return;
  }
  CancellationSignal signal = new CancellationSignal();
  activeSignal = signal;
  try {
   BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
    .setTitle(title)
    .setSubtitle(subtitle);
   if (Build.VERSION.SDK_INT >= 30) {
    builder.setAllowedAuthenticators(
     BiometricManager.Authenticators.BIOMETRIC_STRONG
      | BiometricManager.Authenticators.BIOMETRIC_WEAK
      | BiometricManager.Authenticators.DEVICE_CREDENTIAL
    );
   } else if (Build.VERSION.SDK_INT == 29) {
    builder.setDeviceCredentialAllowed(true);
   } else {
    builder.setNegativeButton("Cancel", activity.getMainExecutor(), (d, w) -> {
     if (activeSignal == signal) activeSignal = null;
     cb.onError("cancelled", "Biometric verification was cancelled.");
    });
   }
   builder.build().authenticate(signal, activity.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
    @Override
    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
     if (activeSignal == signal) activeSignal = null;
     onVerified.run();
    }
    @Override
    public void onAuthenticationError(int errorCode, CharSequence errString) {
     if (activeSignal == signal) activeSignal = null;
     boolean cancelled = errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
      || errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED;
     cb.onError(cancelled ? "cancelled" : "error",
      cancelled ? "Biometric verification was cancelled." : String.valueOf(errString));
    }
   });
  } catch (RuntimeException e) {
   if (activeSignal == signal) activeSignal = null;
   cb.onError("unavailable", "Could not open biometric verification.");
  }
 }

 void create(String role, String challenge, String rpId, String label, Callback cb) {
  if (!expectedRpId.equals(rpId)) {
   cb.onError("origin", "Biometric domain mismatch.");
   return;
  }
  String roleTitle = "driver".equals(role) ? "Driver" : "Passenger";
  String cleanLabel = label != null && !label.trim().isEmpty()
   ? label.trim().substring(0, Math.min(label.trim().length(), 48))
   : (Build.MODEL != null && !Build.MODEL.isEmpty() ? Build.MODEL : "Android Phone");

  prompt(
   "Enable Face or Fingerprint",
   "Confirm your identity to sign in to MatiWheels (" + roleTitle + ").",
   () -> {
    try {
     byte[] credBytes = new byte[32];
     new SecureRandom().nextBytes(credBytes);
     String credId = WebAuthnCodec.base64UrlEncode(credBytes);
     String alias = "mw_pk_" + credId.substring(0, 16);

     KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
     kpg.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .build());
     KeyPair kp = kpg.generateKeyPair();
     ECPublicKey pub = (ECPublicKey) kp.getPublic();

     byte[] x32 = WebAuthnCodec.toFixed32(pub.getW().getAffineX());
     byte[] y32 = WebAuthnCodec.toFixed32(pub.getW().getAffineY());
     byte[] clientData = WebAuthnCodec.buildClientDataJson("webauthn.create", challenge, origin);
     byte[] authData = WebAuthnCodec.buildAttestedAuthData(rpId, credBytes, x32, y32);
     byte[] attObj = WebAuthnCodec.buildAttestationObject(authData);

     synchronized (AndroidBiometric.this) {
      JSONArray list = loadList();
      JSONObject entry = new JSONObject();
      entry.put("credId", credId);
      entry.put("alias", alias);
      entry.put("role", role);
      entry.put("label", cleanLabel);
      entry.put("signCount", 0);
      list.put(entry);
      saveList(list);
     }

     JSONObject response = new JSONObject();
     response.put("clientDataJSON", WebAuthnCodec.base64UrlEncode(clientData));
     response.put("attestationObject", WebAuthnCodec.base64UrlEncode(attObj));
     JSONObject credential = new JSONObject();
     credential.put("id", credId);
     credential.put("rawId", credId);
     credential.put("type", "public-key");
     credential.put("transports", new JSONArray().put("internal"));
     credential.put("response", response);
     cb.onSuccess(credential);
    } catch (Exception e) {
     cb.onError("error", "Could not create device biometric key.");
    }
   },
   cb
  );
 }

 void authenticate(String targetRole, String challenge, String rpId, List<String> allowIds, Callback cb) {
  if (!expectedRpId.equals(rpId)) {
   cb.onError("origin", "Biometric domain mismatch.");
   return;
  }
  List<JSONObject> matches = new ArrayList<>();
  synchronized (this) {
   JSONArray list = loadList();
   JSONArray healthy = new JSONArray();
   boolean pruned = false;
   for (int i = 0; i < list.length(); i++) {
    JSONObject item = list.optJSONObject(i);
    if (item == null) continue;
    String alias = item.optString("alias", "");
    if (!keyExists(alias)) {
     pruned = true;
     continue;
    }
    healthy.put(item);
    String cid = item.optString("credId", "");
    String role = item.optString("role", "");
    if (allowIds != null && !allowIds.isEmpty()) {
     if (allowIds.contains(cid)) matches.add(item);
    } else if ("passenger".equals(targetRole) || "driver".equals(targetRole)) {
     if (targetRole.equals(role)) matches.add(item);
    } else {
     matches.add(item);
    }
   }
   if (pruned) saveList(healthy);
  }

  if (matches.isEmpty()) {
   cb.onError("no_credential", "No Face or Fingerprint sign-in is set up on this phone yet.");
   return;
  }
  if (matches.size() == 1) {
   signWithEntry(matches.get(0), challenge, rpId, cb);
   return;
  }

  CharSequence[] choices = new CharSequence[matches.size()];
  for (int i = 0; i < matches.size(); i++) {
   JSONObject m = matches.get(i);
   String r = "driver".equals(m.optString("role")) ? "Driver" : "Passenger";
   choices[i] = r + " · " + m.optString("label", "This device");
  }
  new AlertDialog.Builder(activity)
   .setTitle("Choose account")
   .setItems(choices, (d, which) -> signWithEntry(matches.get(which), challenge, rpId, cb))
   .setNegativeButton("Cancel", (d, w) -> cb.onError("cancelled", "Biometric sign-in was cancelled."))
   .setOnCancelListener(d -> cb.onError("cancelled", "Biometric sign-in was cancelled."))
   .show();
 }

 private void signWithEntry(JSONObject chosen, String challenge, String rpId, Callback cb) {
  String credId = chosen.optString("credId", "");
  String alias = chosen.optString("alias", "");
  String roleTitle = "driver".equals(chosen.optString("role")) ? "Driver" : "Passenger";

  prompt(
   "Sign in to MatiWheels",
   "Verify with Face Unlock or Fingerprint (" + roleTitle + ").",
   () -> {
    try {
     int nextCount = bumpSignCount(credId);
     KeyStore ks = openKeyStore();
     PrivateKey key = (PrivateKey) ks.getKey(alias, null);
     if (key == null) {
      remove(credId);
      cb.onError("no_credential", "Stored biometric key is no longer available. Sign in with password and re-enable.");
      return;
     }
     byte[] clientData = WebAuthnCodec.buildClientDataJson("webauthn.get", challenge, origin);
     byte[] authData = WebAuthnCodec.buildAssertionAuthData(rpId, nextCount);
     byte[] signedPayload = WebAuthnCodec.buildSignedPayload(authData, clientData);

     Signature signer = Signature.getInstance("SHA256withECDSA");
     signer.initSign(key);
     signer.update(signedPayload);
     byte[] derSig = signer.sign();

     JSONObject response = new JSONObject();
     response.put("clientDataJSON", WebAuthnCodec.base64UrlEncode(clientData));
     response.put("authenticatorData", WebAuthnCodec.base64UrlEncode(authData));
     response.put("signature", WebAuthnCodec.base64UrlEncode(derSig));
     JSONObject credential = new JSONObject();
     credential.put("id", credId);
     credential.put("rawId", credId);
     credential.put("type", "public-key");
     credential.put("response", response);
     cb.onSuccess(credential);
    } catch (Exception e) {
     cb.onError("error", "Biometric verification failed. Please try again or sign in with your password.");
    }
   },
   cb
  );
 }

 private synchronized int bumpSignCount(String credId) throws Exception {
  JSONArray list = loadList();
  for (int i = 0; i < list.length(); i++) {
   JSONObject item = list.optJSONObject(i);
   if (item != null && credId.equals(item.optString("credId"))) {
    int next = item.optInt("signCount", 0) + 1;
    item.put("signCount", next);
    saveList(list);
    return next;
   }
  }
  throw new IllegalStateException("Credential missing");
 }
}
