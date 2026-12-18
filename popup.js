const api = globalThis.browser ?? globalThis.chrome;
const el = (id) => document.getElementById(id);
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0";

let pending = null;
let keyTimer = 0;
let scaleTimer = 0;

function pill(state, text) {
  el("statusPill").className = "pill " + state;
  el("statusPill").textContent = text;
}

function message(text, kind) {
  el("message").textContent = text;
  el("summary").className = "card" + (kind ? " " + kind : "");
}

async function patchCfg(partial) {
  const { cfg = {} } = await api.storage.local.get("cfg");
  await api.storage.local.set({ cfg: Object.assign({}, cfg, partial) });
}

function refreshKey() {
  clearTimeout(keyTimer);
  keyTimer = setTimeout(() => {
    const xml = el("xml").value.trim();
    if (!xml) { el("key").textContent = "-"; el("err").textContent = ""; return; }
    try {
      el("key").textContent = configKeyOf(xml);
      el("err").textContent = "";
    } catch (e) {
      el("key").textContent = "-";
      el("err").textContent = e.message;
    }
  }, 120);
}

function syncRows() {
  const mode = el("bekMode").value;
  el("versionRow").hidden = mode !== "auto";
  el("bekRow").hidden = mode !== "manual";
}

async function loadVersions(force) {
  el("versionInfo").textContent = "lade …";
  try {
    const info = await api.runtime.sendMessage({ type: "bekVersions", refresh: !!force });
    if (!info || !info.versions) throw new Error(info && info.error ? info.error : "keine Antwort");
    el("bekVersion").textContent = "";
    for (const v of info.versions) {
      const o = document.createElement("option");
      o.value = v.buildVersion;
      o.textContent = v.label || v.buildVersion;
      el("bekVersion").append(o);
    }
    const saved = el("bekVersion").dataset.saved;
    const wanted = info.versions.some((v) => v.buildVersion === saved) ? saved : info.defaultVersion;
    if (wanted) el("bekVersion").value = wanted;
    el("versionInfo").textContent = info.versions.length + " Build(s), Quelle: " + info.source;
    el("bekStatus").textContent = "";
  } catch (e) {
    el("versionInfo").textContent = "";
    el("bekStatus").textContent = "Katalog nicht ladbar: " + e.message;
  }
}

function renderLog(entries) {
  const list = el("log");
  list.textContent = "";
  if (!entries || !entries.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Keine Einträge. Ausführliches Protokoll einschalten.";
    list.append(li);
    return;
  }
  for (const line of entries.slice().reverse()) {
    const li = document.createElement("li");
    li.textContent = line;
    list.append(li);
  }
}

api.storage.local.get(["cfg", "log"]).then(({ cfg, log }) => {
  cfg = cfg || {};
  el("on").checked = cfg.on !== false;
  el("host").value = cfg.host || "";
  el("cmid").value = cfg.cmid || "";
  el("mode").value = cfg.urlMode || "full";
  el("bekMode").value = cfg.bekMode || "auto";
  el("bek").value = cfg.bekMode === "manual" ? (cfg.bek || "") : "";
  el("ua").value = cfg.ua || DEFAULT_UA;
  el("debug").checked = !!cfg.debug;
  el("barMode").value = cfg.barMode || "auto";
  el("barScale").value = String(cfg.barScale || 100);
  el("showReloadButton").checked = cfg.showReloadButton !== false;
  el("showTime").checked = cfg.showTime !== false;
  el("bekVersion").dataset.saved = cfg.bekVersion || "";
  if (cfg.xml) el("xml").value = cfg.xml;
  refreshKey();
  syncRows();
  loadVersions(false);
  renderLog(log);

  if (cfg.host && cfg.configKey) {
    pill("ready", "aktiv");
    message("ConfigKey für " + cfg.host + " gesetzt.");
  } else {
    pill("idle", "bereit");
  }
});

api.storage.onChanged.addListener((ch) => {
  if (ch.log) renderLog(ch.log.newValue);
});

for (const tab of document.querySelectorAll(".viewTab")) {
  tab.addEventListener("click", () => {
    for (const t of document.querySelectorAll(".viewTab")) {
      const active = t === tab;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
      t.tabIndex = active ? 0 : -1;
      el(t.dataset.view + "View").hidden = !active;
    }
  });
}

el("bekMode").addEventListener("change", syncRows);
el("xml").addEventListener("input", refreshKey);
el("refreshVersions").addEventListener("click", () => loadVersions(true));
el("clearLog").addEventListener("click", () => api.runtime.sendMessage({ type: "clearLog" }));

el("file").addEventListener("change", async (ev) => {
  const f = ev.target.files && ev.target.files[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b[0] === 0x53 && b[1] === 0x45 && b[2] === 0x42 && b[3] === 0x43) {
    pending = buf;
    el("pwrow").hidden = false;
    el("err").textContent = "verschlüsselt - Passwort eingeben";
    return;
  }
  pending = null;
  el("pwrow").hidden = true;
  el("xml").value = new TextDecoder().decode(buf);
  refreshKey();
});

el("dec").addEventListener("click", async () => {
  if (!pending) return;
  try {
    el("xml").value = await decryptSeb(pending, el("pw").value);
    el("pwrow").hidden = true;
    el("pw").value = "";
    refreshKey();
  } catch (e) {
    el("err").textContent = "Entschlüsselung fehlgeschlagen";
  }
});

el("pullButton").addEventListener("click", () => {
  const host = el("host").value.trim();
  const cmid = el("cmid").value.trim();
  if (!host || !cmid) {
    el("err").textContent = "Host und Quiz-ID nötig";
    return;
  }
  pill("warn", "hole …");
  api.runtime.sendMessage({ type: "fetchConfig", host, cmid }, (r) => {
    if (!r || !r.ok) {
      pill("error", "fehlgeschlagen");
      message("Kein plist zurück - Session abgelaufen oder falscher Modus?", "error");
      el("err").textContent = "config.php lieferte kein plist";
      return;
    }
    el("xml").value = r.text;
    el("err").textContent = "";
    refreshKey();
    pill("ready", "geladen");
    message("Config geladen. Jetzt speichern.");
  });
});

el("save").addEventListener("click", async () => {
  const host = el("host").value.trim().toLowerCase();
  const cmid = el("cmid").value.trim();
  const mode = el("bekMode").value;
  const ua = el("ua").value.trim();
  const bek = el("bek").value.trim().toLowerCase();

  if (!ua) {
    el("err").textContent = "User-Agent darf nicht leer sein";
    return;
  }
  if (host && /[/:\s]/.test(host)) {
    el("err").textContent = "Host ohne Schema und Pfad angeben";
    return;
  }
  if (cmid && !/^\d+$/.test(cmid)) {
    el("err").textContent = "Quiz-ID muss numerisch sein";
    return;
  }
  if (mode === "manual" && bek && !/^[a-f0-9]{64}$/.test(bek)) {
    el("err").textContent = "BEK braucht 64 Hex-Zeichen";
    return;
  }

  let key = "";
  try { key = configKeyOf(el("xml").value); } catch (e) { key = ""; }

  const cfg = {
    host, cmid, urlMode: el("mode").value, ua,
    bekMode: mode, bekVersion: el("bekVersion").value,
    bek: mode === "manual" ? bek : "",
    barMode: el("barMode").value,
    barScale: Math.min(300, Math.max(50, Math.round(Number(el("barScale").value) || 100))),
    showReloadButton: el("showReloadButton").checked,
    showTime: el("showTime").checked,
    xml: el("xml").value, on: el("on").checked, debug: el("debug").checked,
    configKey: key,
  };
  await api.storage.local.set({ cfg });
  el("err").textContent = "";

  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (tab && /\/mod\/quiz\//.test(tab.url || "")) {
    await api.tabs.reload(tab.id);
    pill("ready", "aktiv");
    message("Gespeichert, Tab neu geladen.");
  } else {
    pill("ready", "gespeichert");
    message("Gespeichert. Quiz-Seite öffnen, dann greift der Handshake.");
  }
});

el("reset").addEventListener("click", async () => {
  await api.storage.local.set({ cfg: { on: true, urlMode: "full", bekMode: "auto", ua: DEFAULT_UA, barMode: "auto", barScale: 100, showReloadButton: true, showTime: true } });
  el("xml").value = "";
  el("key").textContent = "-";
  el("bek").value = "";
  el("host").value = "";
  el("cmid").value = "";
  el("err").textContent = "";
  pill("idle", "bereit");
  message("Zurückgesetzt.");
});

el("barMode").addEventListener("change", () => {
  patchCfg({ barMode: el("barMode").value });
  el("barStatus").textContent = el("barMode").value === "hide"
    ? "Taskbar ausgeblendet." : "Taskbar-Einstellung übernommen.";
});

el("barScale").addEventListener("input", () => {
  clearTimeout(scaleTimer);
  scaleTimer = setTimeout(() => {
    const n = Math.min(300, Math.max(50, Math.round(Number(el("barScale").value) || 100)));
    el("barScale").value = String(n);
    patchCfg({ barScale: n });
    el("barStatus").textContent = "Größe " + n + " %.";
  }, 250);
});

el("showReloadButton").addEventListener("change", () => {
  patchCfg({ showReloadButton: el("showReloadButton").checked });
  el("barStatus").textContent = "Neu laden " + (el("showReloadButton").checked ? "sichtbar." : "ausgeblendet.");
});

el("showTime").addEventListener("change", () => {
  patchCfg({ showTime: el("showTime").checked });
  el("barStatus").textContent = "Uhrzeit " + (el("showTime").checked ? "sichtbar." : "ausgeblendet.");
});

el("on").addEventListener("change", () => patchCfg({ on: el("on").checked }));
el("debug").addEventListener("change", () => patchCfg({ debug: el("debug").checked }));

if (sha256Hex("abc") !== "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
  el("err").textContent = "SHA-256-Selbsttest fehlgeschlagen";
}