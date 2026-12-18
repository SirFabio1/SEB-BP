const api = globalThis.browser ?? globalThis.chrome;
const QUIZ_RE = /\/mod\/quiz\/(?:view|attempt|startattempt|summary|review)\.php/;
const VIEW_RE = /\/mod\/quiz\/view\.php/;
const CONFIG_RE = /\/mod\/quiz\/accessrule\/seb\/config\.php$/;
const DEFAULT_BUILD = "3.10.2.920";
const PULL_TTL = 120000;

let cfg = {
  host: "", ua: "", xml: "", on: true, urlMode: "full", debug: false,
  bekMode: "auto", bek: "", bekVersion: "",
};
let resolved = { configKey: "", bek: "" };

const hashCache = new Map();
const lastPull = new Map();
const sebsSeen = new Set();

let logChain = Promise.resolve();
function log(msg) {
  if (!cfg.debug) return;
  const line = new Date().toISOString().slice(11, 19) + " " + msg;
  logChain = logChain
    .then(async () => {
      const { log: prev = [] } = await api.storage.local.get("log");
      await api.storage.local.set({ log: prev.concat(line).slice(-200) });
    })
    .catch(() => {});
}

const setHeader = (hs, name, value) => {
  const i = hs.findIndex((h) => h.name.toLowerCase() === name.toLowerCase());
  if (i >= 0) hs[i].value = value;
  else hs.push({ name, value });
};

function hostOk(host) {
  if (!cfg.host) return true;
  const h = host.toLowerCase();
  return h === cfg.host || h.endsWith("." + cfg.host);
}

const SEB_TOKEN = /(^|\s)seb\/\d/i;
function uaValue() {
  const base = (cfg.ua || navigator.userAgent).trim();
  const token = "SEB/" + (cfg.bekVersion || DEFAULT_BUILD);
  return SEB_TOKEN.test(base) ? base : base + " " + token;
}

function hashFor(url, secret) {
  const id = url + "|" + secret;
  let v = hashCache.get(id);
  if (!v) {
    v = sha256Hex(url + secret);
    if (hashCache.size > 500) hashCache.clear();
    hashCache.set(id, v);
  }
  return v;
}

function requestUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (cfg.urlMode === "noquery") return u.origin + u.pathname;
  return u.origin + u.pathname + u.search;
}

function onBeforeSendHeaders(d) {
  if (!cfg.on) return;
  let u;
  try { u = new URL(d.url); } catch (e) { return; }
  if (!hostOk(u.hostname)) return;
  const target = requestUrl(d.url);
  if (!target) return;
  const h = d.requestHeaders;
  setHeader(h, "User-Agent", uaValue());
  if (resolved.configKey) setHeader(h, "X-SafeExamBrowser-ConfigKeyHash", hashFor(target, resolved.configKey));
  if (resolved.bek) setHeader(h, "X-SafeExamBrowser-RequestHash", hashFor(target, resolved.bek));
  return { requestHeaders: h };
}

const reqFilter = { urls: ["<all_urls>"], types: ["main_frame", "sub_frame", "xmlhttprequest", "other"] };
try {
  api.webRequest.onBeforeSendHeaders.addListener(onBeforeSendHeaders, reqFilter, ["blocking", "requestHeaders", "extraHeaders"]);
} catch (e) {
  api.webRequest.onBeforeSendHeaders.addListener(onBeforeSendHeaders, reqFilter, ["blocking", "requestHeaders"]);
}

api.webRequest.onBeforeRequest.addListener((d) => {
  if (!cfg.on) return;
  let u;
  try { u = new URL(d.url); } catch (e) { return; }
  if (u.protocol !== "sebs:") return;
  if (!hostOk(u.hostname)) return;
  const cmid = u.searchParams.get("cmid") || u.searchParams.get("id");
  const to = CONFIG_RE.test(u.pathname) && cmid
    ? "https://" + u.hostname + "/mod/quiz/view.php?id=" + encodeURIComponent(cmid)
    : "https://" + u.hostname + u.pathname + u.search;
  log("sebs -> " + to);
  return { redirectUrl: to };
}, { urls: ["<all_urls>"], types: ["main_frame"] }, ["blocking"]);

api.tabs.onUpdated.addListener((tabId, info, tab) => {
  const url = (info.url || tab.url || "");
  if (!/^sebs:/i.test(url)) return;
  if (sebsSeen.has(tabId)) return;
  sebsSeen.add(tabId);
  setTimeout(() => sebsSeen.delete(tabId), 4000);

  let u;
  try { u = new URL(url); } catch (e) { return; }
  const cmid = u.searchParams.get("cmid") || u.searchParams.get("id");
  const to = CONFIG_RE.test(u.pathname) && cmid
    ? "https://" + u.hostname + "/mod/quiz/view.php?id=" + encodeURIComponent(cmid)
    : "https://" + u.hostname + u.pathname + u.search;
  log("sebs-fallback -> " + to);
  api.tabs.update(tabId, { url: to });
});

async function pull(host, cmid) {
  for (const scheme of ["https", "http"]) {
    try {
      const r = await fetch(
        scheme + "://" + host + "/mod/quiz/accessrule/seb/config.php?cmid=" + encodeURIComponent(cmid),
        { credentials: "include", cache: "no-store" },
      );
      if (!r.ok) continue;
      const t = await r.text();
      if (/<plist/i.test(t)) return t;
    } catch (e) {}
  }
  return null;
}

async function refreshResolved() {
  if (!cfg.xml) {
    resolved = { configKey: "", bek: "" };
    return;
  }
  let key = "";
  try {
    key = configKeyOf(cfg.xml);
  } catch (e) {
    log("configkey: " + e.message);
  }
  let bek = "";
  if (cfg.bekMode === "manual") {
    bek = cfg.bek || "";
  } else if (cfg.bekMode !== "off" && key) {
    try {
      bek = await computeBek(cfg.xml, key, cfg.bekVersion);
      log("bek berechnet, build " + (cfg.bekVersion || "default"));
    } catch (e) {
      log("bek: " + e.message);
    }
  }
  resolved = { configKey: key, bek };
}

api.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0 || !QUIZ_RE.test(d.url)) return;
  if (d.transitionType === "form_submit" && !VIEW_RE.test(d.url)) return;
  let u;
  try { u = new URL(d.url); } catch (e) { return; }
  if (!hostOk(u.hostname)) return;
  const cmid = u.searchParams.get("id") || u.searchParams.get("cmid");
  if (!cmid) return;

  const guard = u.hostname + "|" + cmid;
  const now = Date.now();
  for (const [k, t] of lastPull) if (now - t > PULL_TTL) lastPull.delete(k);
  if (now - (lastPull.get(guard) || 0) < 6000) return;
  lastPull.set(guard, now);

  const xml = await pull(u.hostname, cmid);
  if (!xml) {
    log("pull leer: " + u.hostname + " cmid " + cmid);
    return;
  }

  const beforeKey = resolved.configKey;
  const beforeBek = resolved.bek;
  cfg = Object.assign(cfg, { host: u.hostname, xml, on: true });
  await api.storage.local.set({ cfg });
  await refreshResolved();

  if (resolved.configKey !== beforeKey || (!beforeBek && resolved.bek)) {
    log("header neu, reload " + cmid);
    api.tabs.reload(d.tabId);
  }
});

let resolveTimer = 0;
function scheduleResolve() {
  clearTimeout(resolveTimer);
  resolveTimer = setTimeout(() => {
    refreshResolved().catch((e) => log("resolve: " + e.message));
  }, 200);
}

api.runtime.onMessage.addListener((m, s, respond) => {
  if (m.type === "fetchConfig") {
    pull(m.host, m.cmid).then((x) => respond({ ok: !!x, text: x || "" }));
    return true;
  }
  if (m.type === "bekVersions") {
    if (m.refresh) api.storage.local.remove(LAST_REFRESH_KEY).then(resetCatalog);
    bekVersions()
      .then((i) => respond(i))
      .catch((e) => respond({ error: e.message, versions: [] }));
    return true;
  }
  if (m.type === "clearLog") {
    logChain = Promise.resolve();
    api.storage.local.set({ log: [] }).then(() => respond({ ok: true }));
    return true;
  }
});

function applyCfg(next) {
  const prev = cfg;
  cfg = Object.assign({}, cfg, next || {});
  if (prev.host !== cfg.host) hashCache.clear();
  if (prev.xml !== cfg.xml || prev.bekMode !== cfg.bekMode
      || prev.bekVersion !== cfg.bekVersion || prev.bek !== cfg.bek) {
    scheduleResolve();
  }
}

api.storage.local.get("cfg", (r) => {
  if (r.cfg) applyCfg(r.cfg);
  refreshResolved().catch(() => {});
  getCatalog().then(maybeRefresh).catch((e) => log("bek-init: " + e.message));
});
api.storage.onChanged.addListener((ch) => { if (ch.cfg) applyCfg(ch.cfg.newValue); });