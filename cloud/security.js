const encode = (x) => new TextEncoder().encode(x);
const hex = (x) =>
  Array.from(new Uint8Array(x), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
export const id = () => crypto.randomUUID().replaceAll("-", "");
export function check(
  ok,
  message = "Selection changed. Refresh and try again.",
  status = 409,
) {
  if (!ok) throw new Response(JSON.stringify({ error: message }), { status });
}
export const integer = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;
export async function sign(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encode(value)));
}
export const equal = (a, b) =>
  typeof a === "string" &&
  a.length === b.length &&
  crypto.subtle.timingSafeEqual(encode(a), encode(b));
export async function verify(password, salt, pepper) {
  const key = await crypto.subtle.importKey(
    "raw",
    encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", iterations: 100000, salt: encode(salt) },
    key,
    256,
  );
  return sign(pepper, "password:" + hex(bits));
}
// Baseline JPEG only. Strip APP/COM (including GPS EXIF) and reject extra
// segments after the single scan. Android and Safari transcode on selection.
export function cleanPhoto(value) {
  check(
    typeof value === "string" &&
      value.length <= 87500 &&
      value.startsWith("/9j/"),
  );
  const raw = atob(value),
    b = (i) => raw.charCodeAt(i),
    word = (i) => b(i) * 256 + b(i + 1);
  let out = raw.slice(0, 2),
    frame = false;
  for (let i = 2; i < raw.length;) {
    check(b(i) === 255);
    const marker = b(i + 1),
      size = word(i + 2),
      end = i + size + 2;
    check(size >= 2 && end <= raw.length);
    if (marker === 192) {
      check(
        !frame &&
          size >= 11 &&
          integer(word(i + 5), 32, 2048) &&
          integer(word(i + 7), 32, 2048),
      );
      frame = true;
    }
    if (marker === 218) {
      check(
        frame &&
          raw.endsWith("\xff\xd9") &&
          !/\xff[^\x00\xd0-\xd7]/.test(raw.slice(end, -2)),
      );
      return out + raw.slice(i);
    }
    if (marker !== 254 && (marker < 224 || marker > 239)) {
      check([192, 196, 219, 221].includes(marker));
      out += raw.slice(i, end);
    }
    i = end;
  }
  check(false);
}
export async function photo(secret, tag, value, read = false) {
  const key = await crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest("SHA-256", encode(secret)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const input = read ? atob(value) : cleanPhoto(value);
  const bytes = Uint8Array.from(input, (c) => c.charCodeAt(0));
  const iv = read
    ? bytes.slice(0, 12)
    : crypto.getRandomValues(new Uint8Array(12));
  const args = { name: "AES-GCM", iv, additionalData: encode(tag) };
  const result = read
    ? await crypto.subtle.decrypt(args, key, bytes.slice(12))
    : await crypto.subtle.encrypt(args, key, bytes);
  let raw = read ? "" : String.fromCharCode(...iv);
  for (let i = 0; i < result.byteLength; i += 8192)
    raw += String.fromCharCode(...new Uint8Array(result.slice(i, i + 8192)));
  return btoa(raw);
}
