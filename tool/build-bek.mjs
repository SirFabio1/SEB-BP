#!/usr/bin/env node
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const DEFAULT_SOURCE = "https://raw.githubusercontent.com/63kitsune/OEB/refs/heads/main/bek.json";
const VERSION_RE = /^\d{1,5}\.\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const OUT = path.resolve("bek");

const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const source = arg("--source") || DEFAULT_SOURCE;
const only = (arg("--only") || "").split(",").map((s) => s.trim()).filter(Boolean);
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const raw = source.startsWith("http")
  ? await (await fetch(source, { redirect: "error" })).json()
  : JSON.parse(await readFile(source, "utf8"));

if (raw.schemaVersion !== 1 || !Array.isArray(raw.profiles) || !raw.profiles.length) {
  throw new Error("Unerwartetes Katalogformat");
}

const chosen = raw.profiles.filter((e) => {
  if (!VERSION_RE.test(e.buildVersion)) return false;
  if (e.platform !== "windows-x64" || e.algorithm !== "seb-windows-native-v1") return false;
  if (!/^[a-f0-9]{40}$/i.test(e.integritySalt || "")) return false;
  return only.length ? only.includes(e.buildVersion) : true;
});
if (!chosen.length) throw new Error("Keine passenden Profile");

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

const profiles = [];
for (const entry of chosen) {
  const prefix = Buffer.from(entry.prefixBase64, "base64");
  const hash = sha256(prefix);
  if (hash !== entry.prefixSha256.toLowerCase()) throw new Error(`Pruefsumme falsch fuer ${entry.buildVersion}`);
  const file = `${entry.buildVersion}.bin`;
  await writeFile(path.join(OUT, file), prefix);
  profiles.push({
    buildVersion: entry.buildVersion,
    platform: entry.platform,
    algorithm: entry.algorithm,
    label: entry.label ?? `SEB ${entry.buildVersion} · Windows`,
    prefixSha256: hash,
    integritySalt: entry.integritySalt.toLowerCase(),
    file,
    bytes: prefix.length,
  });
  console.log(`${entry.buildVersion}  ${prefix.length} Bytes  ${hash.slice(0, 12)}…`);
}

const cmp = (a, b) => {
  const x = a.buildVersion.split(".").map(Number);
  const y = b.buildVersion.split(".").map(Number);
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
};
profiles.sort(cmp);

const defaultVersion = profiles.some((p) => p.buildVersion === raw.defaultVersion)
  ? raw.defaultVersion
  : profiles[0].buildVersion;

await writeFile(
  path.join(OUT, "index.json"),
  JSON.stringify({ schemaVersion: 1, defaultVersion, builtAt: new Date().toISOString(), profiles }, null, 2) + "\n",
);
console.log(`\n${profiles.length} Profile, default ${defaultVersion} -> ${OUT}`);