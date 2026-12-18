const BACKSLASH = "ؼҷҍԴ";

function parsePlist(xml) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("XML nicht lesbar");
  let root = doc.documentElement;
  if (!root) throw new Error("kein plist-Inhalt");
  if (root.nodeName === "plist") root = root.firstElementChild;
  if (!root) throw new Error("kein plist-Inhalt");
  return root;
}

function isoDate(raw) {
  const d = new Date(raw.trim());
  if (isNaN(d)) throw new Error("Datum unlesbar: " + raw);
  const p = (n) => String(n).padStart(2, "0");
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) +
    "T" + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + "+00:00";
}

function convert(node) {
  switch (node.nodeName) {
    case "dict": {
      const kids = [...node.children];
      const obj = {};
      for (let i = 0; i + 1 < kids.length; i += 2) {
        if (kids[i].nodeName !== "key") continue;
        const key = kids[i].textContent;
        if (key === "originatorVersion") continue;
        obj[key] = convert(kids[i + 1]);
      }
      return { t: "dict", v: obj };
    }
    case "array":
      return { t: "array", v: [...node.children].map(convert) };
    case "data":
      return { t: "str", v: node.textContent.replace(/\s+/g, "") };
    case "date":
      return { t: "str", v: isoDate(node.textContent) };
    case "integer":
      return { t: "int", v: parseInt(node.textContent, 10) };
    case "real":
      return { t: "real", v: parseFloat(node.textContent) };
    case "true":
      return { t: "bool", v: true };
    case "false":
      return { t: "bool", v: false };
    default:
      return { t: "str", v: node.textContent.split("\\").join(BACKSLASH) };
  }
}

function prune(v) {
  if (v.t === "dict") {
    for (const k of Object.keys(v.v)) {
      prune(v.v[k]);
      const c = v.v[k];
      if (c.t === "dict" && !Object.keys(c.v).length) delete v.v[k];
    }
  } else if (v.t === "array") {
    for (const c of v.v) prune(c);
    v.v = v.v.filter((c) => !(c.t === "dict" && !Object.keys(c.v).length));
  }
  return v;
}

const cmp = (a, b) => {
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (x < y) return -1;
  if (x > y) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

function num(v, real) {
  if (!real) return String(v);
  if (Number.isInteger(v)) return v + ".0";
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-4 || a >= 1e15)) {
    let s = v.toExponential().replace("e", "E");
    if (!s.includes(".")) s = s.replace("E", ".0E");
    return s;
  }
  return String(v);
}

function esc(s) {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\f") out += "\\f";
    else if (ch === "\b") out += "\\b";
    else if (c < 0x20) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

function serialize(v) {
  switch (v.t) {
    case "dict": {
      const keys = Object.keys(v.v).sort(cmp);
      return "{" + keys.map((k) => esc(k) + ":" + serialize(v.v[k])).join(",") + "}";
    }
    case "array":
      return "[" + v.v.map(serialize).join(",") + "]";
    case "int":
      return num(v.v, false);
    case "real":
      return num(v.v, true);
    case "bool":
      return v.v ? "true" : "false";
    default:
      return esc(v.v);
  }
}

function sebJson(xml) {
  return serialize(prune(convert(parsePlist(xml)))).split(BACKSLASH).join("\\");
}

function configKeyOf(xml) {
  return sha256Hex(sebJson(xml));
}