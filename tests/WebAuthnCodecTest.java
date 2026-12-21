package ph.matiwheels;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;

final class WebAuthnCodecTest {
 static void require(boolean ok, String msg) {
  if (!ok) throw new AssertionError(msg);
 }

 public static void main(String[] args) throws Exception {
  // 1. toFixed32 edge cases: high-bit set (33 bytes with leading 0x00) and short values
  byte[] max32 = new byte[32];
  for (int i = 0; i < 32; i++) max32[i] = (byte) 0xff;
  BigInteger high = new BigInteger(1, max32);
  require(high.toByteArray().length == 33, "expected 33-byte signed representation");
  byte[] normHigh = WebAuthnCodec.toFixed32(high);
  require(normHigh.length == 32 && (normHigh[0] & 0xff) == 0xff && (normHigh[31] & 0xff) == 0xff, "high norm failed");

  byte[] normSmall = WebAuthnCodec.toFixed32(BigInteger.valueOf(0x1234));
  require(normSmall.length == 32 && normSmall[0] == 0 && normSmall[30] == 0x12 && normSmall[31] == 0x34, "small norm failed");

  // 2. ClientDataJSON strict validation
  String challenge = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef0123456789-_";
  String origin = "https://app.matiwheels.com";
  String rpId = "app.matiwheels.com";
  byte[] regClientData = WebAuthnCodec.buildClientDataJson("webauthn.create", challenge, origin);
  String regJson = new String(regClientData, StandardCharsets.UTF_8);
  require(regJson.equals("{\"type\":\"webauthn.create\",\"challenge\":\"" + challenge + "\",\"origin\":\"" + origin + "\",\"crossOrigin\":false}"), "bad clientDataJSON");
  try {
   WebAuthnCodec.buildClientDataJson("webauthn.other", challenge, origin);
   throw new AssertionError("should reject bad type");
  } catch (IllegalArgumentException expected) {}
  try {
   WebAuthnCodec.buildClientDataJson("webauthn.get", "short", origin);
   throw new AssertionError("should reject short challenge");
  } catch (IllegalArgumentException expected) {}
  try {
   WebAuthnCodec.buildClientDataJson("webauthn.get", challenge, "http://insecure.test");
   throw new AssertionError("should reject http origin");
  } catch (IllegalArgumentException expected) {}

  // 3. Real EC P-256 keypair, CBOR attestationObject, and ES256 assertion signature
  KeyPairGenerator kpg = KeyPairGenerator.getInstance("EC");
  kpg.initialize(new ECGenParameterSpec("secp256r1"));
  KeyPair kp = kpg.generateKeyPair();
  ECPublicKey pub = (ECPublicKey) kp.getPublic();
  byte[] x32 = WebAuthnCodec.toFixed32(pub.getW().getAffineX());
  byte[] y32 = WebAuthnCodec.toFixed32(pub.getW().getAffineY());

  byte[] credBytes = new byte[32];
  new SecureRandom().nextBytes(credBytes);
  String credId = WebAuthnCodec.base64UrlEncode(credBytes);

  byte[] regAuthData = WebAuthnCodec.buildAttestedAuthData(rpId, credBytes, x32, y32);
  require(regAuthData[32] == 0x45, "expected UP|UV|AT flags");
  require(regAuthData[53] == 0 && regAuthData[54] == 32, "expected credIdLen=32");
  byte[] attObj = WebAuthnCodec.buildAttestationObject(regAuthData);
  require((attObj[0] & 0xff) == 0xa3, "expected 3-entry CBOR map");

  byte[] authClientData = WebAuthnCodec.buildClientDataJson("webauthn.get", challenge, origin);
  byte[] assertAuthData = WebAuthnCodec.buildAssertionAuthData(rpId, 7);
  require(assertAuthData.length == 37 && assertAuthData[32] == 0x05 && assertAuthData[36] == 7, "bad assertion authData");
  byte[] signedPayload = WebAuthnCodec.buildSignedPayload(assertAuthData, authClientData);
  require(signedPayload.length == 69, "expected 37 + 32 signed payload");

  Signature signer = Signature.getInstance("SHA256withECDSA");
  signer.initSign(kp.getPrivate());
  signer.update(signedPayload);
  byte[] sig = signer.sign();

  Signature verifier = Signature.getInstance("SHA256withECDSA");
  verifier.initVerify(pub);
  verifier.update(signedPayload);
  require(verifier.verify(sig), "ECDSA self-verify failed");

  if (args.length == 3 && "--emit".equals(args[0])) {
   String regCh = args[1];
   String authCh = args[2];
   byte[] rCd = WebAuthnCodec.buildClientDataJson("webauthn.create", regCh, origin);
   byte[] aCd = WebAuthnCodec.buildClientDataJson("webauthn.get", authCh, origin);
   byte[] aAd = WebAuthnCodec.buildAssertionAuthData(rpId, 1);
   byte[] payload = WebAuthnCodec.buildSignedPayload(aAd, aCd);
   Signature s2 = Signature.getInstance("SHA256withECDSA");
   s2.initSign(kp.getPrivate());
   s2.update(payload);
   byte[] sig2 = s2.sign();
   System.out.println("{\"credId\":\"" + credId + "\","
    + "\"regClientData\":\"" + WebAuthnCodec.base64UrlEncode(rCd) + "\","
    + "\"attestationObject\":\"" + WebAuthnCodec.base64UrlEncode(attObj) + "\","
    + "\"authClientData\":\"" + WebAuthnCodec.base64UrlEncode(aCd) + "\","
    + "\"authenticatorData\":\"" + WebAuthnCodec.base64UrlEncode(aAd) + "\","
    + "\"signature\":\"" + WebAuthnCodec.base64UrlEncode(sig2) + "\"}");
   return;
  }

  System.out.println("WebAuthnCodecTest passed");
 }
}
