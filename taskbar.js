const q = new URLSearchParams(location.search);
const scale = Math.min(3, Math.max(0.5, parseFloat(q.get("scale")) || 1));
document.documentElement.style.setProperty("--s", String(scale));

if (q.get("reload") === "0") document.getElementById("reload").hidden = true;

const clock = document.getElementById("clock");
if (q.get("time") === "0") clock.hidden = true;

const timeEl = document.getElementById("time");
const dateEl = document.getElementById("date");

function tick() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  timeEl.textContent = p(d.getHours()) + ":" + p(d.getMinutes());
  dateEl.textContent = p(d.getDate()) + "." + p(d.getMonth() + 1) + "." + d.getFullYear();
}

if (!clock.hidden) {
  tick();
  setInterval(tick, 10000);
}

const send = (what) => parent.postMessage({ sebTaskbar: what }, "*");
document.getElementById("reload").addEventListener("click", () => send("reload"));
document.getElementById("quit").addEventListener("click", () => send("quit"));