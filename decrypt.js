// SEB-Dateiformat: "SEBC" | algorithm(u32) | mode(u32) | salt(32) | iv(16) | configKey(32) | ciphertext
// Ableitung: PBKDF2-HMAC-SHA256, 1000 Runden, AES-256-CBC. Der Config-Key-Block wird übersprungen.
const SEB_ROUNDS = 1000;

async function decryptSeb(buffer, password) {
  const b = new Uint8Array(buffer);
  if (b.length < 92) throw new Error("Datei zu kurz");
  if (b[0] !== 0x53 || b[1] !== 0x45 || b[2] !== 0x42 || b[3] !== 0x43) {
    throw new Error("keine SEBC-Datei");
  }
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(4) !== 0) throw new Error("unbekannter Algorithmus");
  if (dv.getUint32(8) !== 0) throw new Error("unbekannter Modus");
  const salt = b.slice(12, 44);
  const iv = b.slice(44, 60);
  const ct = b.slice(92);
  const base = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: SEB_ROUNDS, hash: "SHA-256" },
    base, { name: "AES-CBC", length: 256 }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-CBC", iv }, key, ct);
  return new TextDecoder().decode(plain);
}