const api = globalThis.browser ?? globalThis.chrome;
const FRAME_ID = "seb-taskbar-frame";

function settings() {
  return api.storage.local.get("cfg").then(({ cfg }) => cfg || {});
}

function configFlag(xml, key) {
  const m = new RegExp("<key>\\s*" + key + "\\s*</key>\\s*<(true|false)\\s*/?>").exec(xml || "");
  return m ? m[1] === "true" : null;
}

function quit() {
  window.close();
  setTimeout(() => {
    if (!document.hidden) location.href = "about:blank";
  }, 350);
}

function onMessage(ev) {
  const frame = document.getElementById(FRAME_ID);
  if (!frame || ev.source !== frame.contentWindow || !ev.data || !ev.data.sebTaskbar) return;
  if (ev.data.sebTaskbar === "reload") location.reload();
  else if (ev.data.sebTaskbar === "quit") quit();
}

function unmount() {
  const frame = document.getElementById(FRAME_ID);
  if (frame) frame.remove();
  document.documentElement.classList.remove("seb-taskbar-on");
  document.documentElement.style.removeProperty("--seb-taskbar-height");
}

async function mount() {
  unmount();
  const cfg = await settings();
  if (cfg.barMode === "hide") return;
  if (cfg.barMode !== "show" && configFlag(cfg.xml, "showTaskBar") === false) return;

  const scale = Math.min(3, Math.max(0.5, (Number(cfg.barScale) || 100) / 100));
  const height = Math.round(40 * scale);
  const params = new URLSearchParams({
    scale: String(scale),
    reload: cfg.showReloadButton === false ? "0" : "1",
    time: cfg.showTime === false ? "0" : "1",
  });

  const frame = document.createElement("iframe");
  frame.id = FRAME_ID;
  frame.src = api.runtime.getURL("taskbar.html") + "?" + params;
  frame.setAttribute("scrolling", "no");
  frame.setAttribute("title", "Safe Exam Browser Taskbar");
  frame.style.height = height + "px";
  document.documentElement.style.setProperty("--seb-taskbar-height", height + "px");
  document.documentElement.classList.add("seb-taskbar-on");
  document.body.appendChild(frame);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount, { once: true });
} else {
  mount();
}

window.addEventListener("message", onMessage);

api.storage.onChanged.addListener((ch) => {
  if (!ch.cfg) return;
  const a = ch.cfg.oldValue || {};
  const b = ch.cfg.newValue || {};
  if (a.barMode !== b.barMode || a.barScale !== b.barScale
      || a.showReloadButton !== b.showReloadButton || a.showTime !== b.showTime
      || a.xml !== b.xml) {
    mount();
  }
});