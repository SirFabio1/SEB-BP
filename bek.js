const REMOTE_URL = "https://raw.githubusercontent.com/63kitsune/OEB/refs/heads/main/bek.json";
const INDEX_URL = "bek/index.json";
const LAST_REFRESH_KEY = "bekLastRefresh";
const REFRESH_INTERVAL = 6 * 60 * 60 * 1000;
const VERSION_RE = /^\d{1,5}\.\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const HEX64 = /^[a-f0-9]{64}$/i;
const SHA40 = /^[a-f0-9]{40}$/i;

let memory = null;

const toHex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sha256Bytes(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function fetchBytes(url) {
  const r = await fetch(url, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return new Uint8Array(await r.arrayBuffer());
}

function checkProfile(e, seen) {
  if (!e || !VERSION_RE.test(e.buildVersion) || seen.has(e.buildVersion)) return false;
  if (e.platform !== "windows-x64" || e.algorithm !== "seb-windows-native-v1") return false;
  if (!HEX64.test(e.prefixSha256 || "") || !SHA40.test(e.integritySalt || "")) return false;
  seen.add(e.buildVersion);
  return true;
}

async function verifyProfile(buildVersion, label, prefix, expectedHash, integritySalt) {
  if (!prefix.length || prefix.length > 512 * 1024) throw new Error("Profilgroesse falsch: " + buildVersion);
  if (toHex(await sha256Bytes(prefix)) !== expectedHash.toLowerCase()) {
    throw new Error("Profil-Pruefsumme falsch: " + buildVersion);
  }
  return { buildVersion, label: String(label).slice(0, 80), prefix, integritySalt: integritySalt.toLowerCase() };
}

async function loadBundled() {
  let index;
  try {
    index = JSON.parse(new TextDecoder().decode(await fetchBytes(api.runtime.getURL(INDEX_URL))));
  } catch (e) {
    throw new Error("bek/index.json fehlt - tools/build-bek.mjs ausfuehren");
  }
  if (index.schemaVersion !== 1 || !Array.isArray(index.profiles) || !index.profiles.length) {
    throw new Error("BEK-Index ungueltig");
  }
  const seen = new Set();
  const profiles = [];
  for (const e of index.profiles) {
    if (!checkProfile(e, seen)) continue;
    const prefix = await fetchBytes(api.runtime.getURL("bek/" + e.file));
    profiles.push(await verifyProfile(e.buildVersion, e.label, prefix, e.prefixSha256, e.integritySalt));
  }
  if (!profiles.length) throw new Error("keine verwendbaren BEK-Profile");
  const defaultVersion = profiles.some((p) => p.buildVersion === index.defaultVersion)
    ? index.defaultVersion
    : profiles[0].buildVersion;
  return { defaultVersion, profiles, source: "bundled" };
}

async function loadRemote() {
  const r = await fetch(REMOTE_URL, {
    credentials: "omit", cache: "no-store", headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const raw = await r.json();
  if (raw.schemaVersion !== 1 || !Array.isArray(raw.profiles) || raw.profiles.length > 32) {
    throw new Error("Katalogformat ungueltig");
  }
  const seen = new Set();
  const profiles = [];
  for (const e of raw.profiles) {
    if (!checkProfile(e, seen)) continue;
    let prefix;
    try { prefix = fromB64(e.prefixBase64); } catch (err) { continue; }
    profiles.push(await verifyProfile(e.buildVersion, e.label ?? "SEB " + e.buildVersion, prefix, e.prefixSha256, e.integritySalt));
  }
  if (!profiles.length) throw new Error("keine verwendbaren Profile");
  const defaultVersion = profiles.some((p) => p.buildVersion === raw.defaultVersion)
    ? raw.defaultVersion
    : profiles[0].buildVersion;
  return { defaultVersion, profiles, source: "remote" };
}

async function getCatalog() {
  if (memory) return memory;
  memory = await loadBundled();
  return memory;
}

async function maybeRefresh() {
  const { [LAST_REFRESH_KEY]: last = 0 } = await api.storage.local.get(LAST_REFRESH_KEY);
  if (Date.now() - last < REFRESH_INTERVAL) return;
  await api.storage.local.set({ [LAST_REFRESH_KEY]: Date.now() });
  try {
    const fresh = await loadRemote();
    const bundled = memory && memory.source === "bundled" ? memory : null;
    if (bundled && fresh.profiles.length < bundled.profiles.length) return;
    memory = fresh;
  } catch (err) {
    if (typeof log === "function") log("bek-refresh: " + err.message);
  }
}

function resetCatalog() {
  memory = null;
}

function examSaltHex(xml) {
  const m = /<key>\s*examKeySalt\s*<\/key>\s*<data>([\s\S]*?)<\/data>/.exec(xml);
  if (!m) return "";
  const b64 = m[1].replace(/\s+/g, "");
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) {
    throw new Error("examKeySalt kein Base64");
  }
  return toHex(fromB64(b64));
}

async function computeBek(xml, configKey, wantedVersion) {
  if (!HEX64.test(configKey || "")) throw new Error("ConfigKey ungueltig");
  const catalog = await getCatalog();
  const version = wantedVersion || catalog.defaultVersion;
  const profile = catalog.profiles.find((p) => p.buildVersion === version);
  if (!profile) throw new Error("kein Profil fuer Build " + version);
  const saltHex = examSaltHex(xml);
  const suffix = new TextEncoder().encode(configKey.toLowerCase() + saltHex + profile.integritySalt);
  const input = new Uint8Array(profile.prefix.length + suffix.length);
  input.set(profile.prefix, 0);
  input.set(suffix, profile.prefix.length);
  return toHex(await sha256Bytes(input));
}

async function bekVersions() {
  const catalog = await getCatalog();
  return {
    defaultVersion: catalog.defaultVersion,
    source: catalog.source,
    versions: catalog.profiles.map((p) => ({ buildVersion: p.buildVersion, label: p.label })),
  };
}