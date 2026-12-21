package ph.matiwheels;

import java.io.ByteArrayOutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

/**
 * Pure-Java WebAuthn Level 2 / FIDO2 ES256 binary codec for native Android
 * BiometricPrompt + AndroidKeyStore passkeys. Keeps cryptographic framing
 * isolated from Android UI classes so it can be unit-tested on any JVM.
 */
final class WebAuthnCodec {
 static String base64UrlEncode(byte[] bytes) {
  return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
 }

 static byte[] sha256(byte[] input) throws Exception {
  return MessageDigest.getInstance("SHA-256").digest(input);
 }

 /** Normalizes an unsigned EC P-256 affine coordinate to exact 32-byte big-endian. */
 static byte[] toFixed32(BigInteger value) {
  if (value == null || value.signum() < 0) throw new IllegalArgumentException("Invalid EC coordinate");
  byte[] raw = value.toByteArray();
  int start = 0;
  int len = raw.length;
  if (len == 33 && raw[0] == 0) {
   start = 1;
   len = 32;
  }
  if (len > 32) throw new IllegalArgumentException("EC coordinate overflow");
  byte[] out = new byte[32];
  System.arraycopy(raw, start, out, 32 - len, len);
  return out;
 }

 static byte[] buildClientDataJson(String type, String challenge, String origin) {
  if (!"webauthn.create".equals(type) && !"webauthn.get".equals(type))
   throw new IllegalArgumentException("Invalid WebAuthn type");
  if (challenge == null || !challenge.matches("[A-Za-z0-9_-]{16,256}"))
   throw new IllegalArgumentException("Invalid WebAuthn challenge");
  if (origin == null || !origin.startsWith("https://") || origin.indexOf('"') >= 0 || origin.indexOf('\\') >= 0)
   throw new IllegalArgumentException("Invalid WebAuthn origin");
  String json = "{\"type\":\"" + type + "\",\"challenge\":\"" + challenge + "\",\"origin\":\"" + origin + "\",\"crossOrigin\":false}";
  return json.getBytes(StandardCharsets.UTF_8);
 }

 private static void writeCborHeader(ByteArrayOutputStream out, int major, int len) {
  int prefix = major << 5;
  if (len < 24) {
   out.write(prefix | len);
  } else if (len < 256) {
   out.write(prefix | 24);
   out.write(len);
  } else if (len < 65536) {
   out.write(prefix | 25);
   out.write((len >> 8) & 0xff);
   out.write(len & 0xff);
  } else {
   throw new IllegalArgumentException("CBOR item too large");
  }
 }

 private static void writeCborText(ByteArrayOutputStream out, String text) {
  byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
  writeCborHeader(out, 3, bytes.length);
  out.write(bytes, 0, bytes.length);
 }

 private static void writeCborBytes(ByteArrayOutputStream out, byte[] bytes) {
  writeCborHeader(out, 2, bytes.length);
  out.write(bytes, 0, bytes.length);
 }

 /** Canonical COSE_Key CBOR map for EC2 P-256 ES256 (-7). */
 static byte[] buildCoseEs256Key(byte[] x32, byte[] y32) {
  if (x32 == null || y32 == null || x32.length != 32 || y32.length != 32)
   throw new IllegalArgumentException("Expected 32-byte P-256 coordinates");
  ByteArrayOutputStream out = new ByteArrayOutputStream(80);
  out.write(0xa5); // map(5)
  out.write(0x01); out.write(0x02); // 1 (kty): 2 (EC2)
  out.write(0x03); out.write(0x26); // 3 (alg): -7 (ES256)
  out.write(0x20); out.write(0x01); // -1 (crv): 1 (P-256)
  out.write(0x21); writeCborBytes(out, x32); // -2 (x)
  out.write(0x22); writeCborBytes(out, y32); // -3 (y)
  return out.toByteArray();
 }

 /** Attested authenticatorData with UP (0x01) + UV (0x04) + AT (0x40) = 0x45. */
 static byte[] buildAttestedAuthData(String rpId, byte[] credentialId, byte[] x32, byte[] y32) throws Exception {
  if (rpId == null || rpId.isEmpty()) throw new IllegalArgumentException("Missing RP ID");
  if (credentialId == null || credentialId.length < 16 || credentialId.length > 64)
   throw new IllegalArgumentException("Invalid credential ID");
  byte[] rpHash = sha256(rpId.getBytes(StandardCharsets.UTF_8));
  byte[] coseKey = buildCoseEs256Key(x32, y32);
  ByteArrayOutputStream out = new ByteArrayOutputStream(55 + credentialId.length + coseKey.length);
  out.write(rpHash, 0, 32);
  out.write(0x45); // UP | UV | AT
  out.write(0); out.write(0); out.write(0); out.write(0); // signCount = 0
  for (int i = 0; i < 16; i++) out.write(0); // zero AAGUID for attestation "none"
  out.write((credentialId.length >> 8) & 0xff);
  out.write(credentialId.length & 0xff);
  out.write(credentialId, 0, credentialId.length);
  out.write(coseKey, 0, coseKey.length);
  return out.toByteArray();
 }

 /** CBOR attestationObject { fmt: "none", attStmt: {}, authData: <bytes> }. */
 static byte[] buildAttestationObject(byte[] authData) {
  if (authData == null || authData.length < 55) throw new IllegalArgumentException("Invalid authData");
  ByteArrayOutputStream out = new ByteArrayOutputStream(authData.length + 40);
  out.write(0xa3); // map(3)
  writeCborText(out, "fmt");
  writeCborText(out, "none");
  writeCborText(out, "attStmt");
  out.write(0xa0); // empty map
  writeCborText(out, "authData");
  writeCborBytes(out, authData);
  return out.toByteArray();
 }

 /** Assertion authenticatorData with UP (0x01) + UV (0x04) = 0x05 and monotonic signCount. */
 static byte[] buildAssertionAuthData(String rpId, int signCount) throws Exception {
  if (rpId == null || rpId.isEmpty()) throw new IllegalArgumentException("Missing RP ID");
  byte[] rpHash = sha256(rpId.getBytes(StandardCharsets.UTF_8));
  byte[] out = new byte[37];
  System.arraycopy(rpHash, 0, out, 0, 32);
  out[32] = 0x05; // UP | UV
  out[33] = (byte) ((signCount >>> 24) & 0xff);
  out[34] = (byte) ((signCount >>> 16) & 0xff);
  out[35] = (byte) ((signCount >>> 8) & 0xff);
  out[36] = (byte) (signCount & 0xff);
  return out;
 }

 /** WebAuthn assertion payload signed by ES256: authenticatorData || SHA-256(clientDataJSON). */
 static byte[] buildSignedPayload(byte[] authData, byte[] clientDataBytes) throws Exception {
  byte[] clientHash = sha256(clientDataBytes);
  byte[] out = new byte[authData.length + clientHash.length];
  System.arraycopy(authData, 0, out, 0, authData.length);
  System.arraycopy(clientHash, 0, out, authData.length, clientHash.length);
  return out;
 }
}
