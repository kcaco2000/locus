/**
 * Isolated-world content script.
 * Relays captured requests, maps them to DOM regions, and renders the
 * annotation overlay plus a floating request panel.
 */
(function () {
  "use strict";

  const CHANNEL = "__LOCUS_CAPTURE_V1__";
  const MAX_RECORDS = 500;
  const TIMING_WINDOW_MS = 1500;
  const MAX_SCAN_NODES = 8000;
  const MAX_VALUES = 80;
  const HOST_TAG = "locus-root";
  const isTop = window === window.top;
  const { LocusFieldMode } = globalThis;

  const PALETTE = [
    "#e85d04", "#0a9396", "#9b2226", "#5a189a", "#0077b6",
    "#ca6702", "#2d6a4f", "#c9184a", "#3a0ca3", "#168aad",
    "#bb3e03", "#40916c", "#6a040f", "#7209b7", "#014f86",
    "#dc2f02", "#1d3557", "#b08968", "#fb8500", "#52796f"
  ];

  const STOP_WORDS = new Set([
    "true", "false", "null", "undefined", "success", "error", "ok", "yes", "no",
    "none", "n/a", "na", "data", "item", "items", "id", "name", "status", "type",
    "value", "key", "msg", "message", "code", "result", "results", "list", "count",
    "total", "page", "limit", "offset", "token", "uid", "uuid", "user", "users",
    "info", "content", "text", "title", "desc", "description", "url", "href", "src",
    "get", "post", "put", "patch", "delete", "head", "options", "http", "https",
    "www", "com", "active", "inactive", "enabled", "disabled", "pending", "complete",
    "completed", "failed", "default", "normal", "empty", "unknown", "on", "off",
    "是", "否", "无", "有", "成功", "失败", "错误", "正常", "完成", "进行中"
  ]);

  const BLOCK_TAGS = new Set([
    "LI", "TR", "ARTICLE", "SECTION", "FIGURE", "TD", "DD", "BLOCKQUOTE",
    "FIELDSET", "ASIDE", "HEADER", "FOOTER", "MAIN", "FORM", "TABLE", "UL",
    "OL", "NAV", "DL", "TBODY"
  ]);

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK",
    "LOCUS-ROOT"
  ]);

  const ATTRS = ["src", "href", "title", "value", "alt", "placeholder", "aria-label"];

  const state = {
    records: [],
    mappings: new Map(),
    annotateOn: false,
    panelOpen: false,
    fieldMode: LocusFieldMode.DEFAULT,
    fieldHits: [],
    urlRules: { keepQuery: true, rules: [] },
    selectedId: null,
    view: "list",
    listRatio: 0.4,
    panelWidth: 0,
    panelHeight: 0,
    filters: { q: "", method: "", status: "", minDuration: 0 },
    hiddenEndpoints: [],
    hiddenOpen: false,
    collapsedSections: new Set(),
    host: null,
    uiBound: false
  };

  const fieldMatchCache = new Map();
  let matchedNodes = new Map();

  function colorFor(id) {
    let h = 0;
    const s = String(id || "");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function urlPath(url) {
    try {
      const u = new URL(url, location.href);
      return u.pathname + u.search;
    } catch (_) {
      return url || "";
    }
  }

  function pathnameOnly(url) {
    try { return new URL(url, location.href).pathname; } catch (_) { return url || ""; }
  }

  function normalizeEndpoint(url) {
    try {
      const u = new URL(url, location.href);
      const parts = u.pathname.split("/").map((seg) => {
        if (!seg) return seg;
        if (/^\d+$/.test(seg)) return ":id";
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(seg)) return ":id";
        if (/^[0-9a-f]{16,}$/i.test(seg)) return ":id";
        if (/^[A-Za-z0-9_-]{20,}$/.test(seg) && /\d/.test(seg)) return ":id";
        return seg;
      });
      return u.origin + parts.join("/");
    } catch (_) {
      return url || "";
    }
  }

  function parseQuery(url) {
    try { return [...new URL(url, location.href).searchParams.entries()]; } catch (_) { return []; }
  }

  function statusClass(status, error) {
    if (error || !status) return "fail";
    if (status >= 500) return "s5";
    if (status >= 400) return "s4";
    if (status >= 300) return "s3";
    if (status >= 200) return "s2";
    return "fail";
  }

  /* -------------------- capture relay -------------------- */

  window.addEventListener("message", function (event) {
    try {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      if (data.type === CHANNEL && data.payload) {
        ingest(data.payload);
        return;
      }
      if (data.type === "__LOCUS_CMD_V1__" && data.cmd) {
        const cmd = data.cmd;
        if (cmd === "set-annotate") setAnnotate(!!data.payload);
        else if (cmd === "toggle-annotate") setAnnotate(!state.annotateOn);
        else if (cmd === "set-panel") setPanel(!!data.payload);
        else if (cmd === "toggle-panel") setPanel(!state.panelOpen);
        else if (cmd === "clear") clearAll();
      }
    } catch (_) {}
  });

  function ingest(record) {
    if (!record || !record.id) return;
    if (record.url && /^(chrome|chrome-extension|moz-extension|about|devtools|edge):/i.test(record.url)) return;
    if (isHiddenRecord(record)) return;
    const existing = state.records.findIndex((r) => r.id === record.id);
    if (existing >= 0) state.records[existing] = record;
    else state.records.push(record);
    if (state.records.length > MAX_RECORDS) {
      const dropped = state.records.splice(0, state.records.length - MAX_RECORDS);
      dropped.forEach((r) => {
        state.mappings.delete(r.id);
      });
    }
    try {
      chrome.runtime.sendMessage({ type: "capture", record: record }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
    scheduleMatch();
    if (isTop) renderPanelSoft();
    updateDebug();
  }

  /* -------------------- value extraction -------------------- */

  function hasCjk(s) {
    return /[\u3400-\u9fff]/.test(s || "");
  }

  function trimFixed(n, digits) {
    return n.toFixed(digits).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }

  function numberForms(n) {
    const forms = [];
    const seen = new Set();
    function add(s) {
      if (s == null || s === "" || seen.has(s)) return;
      seen.add(s);
      forms.push(String(s));
    }
    if (!Number.isFinite(n)) return forms;
    add(String(n));
    const abs = Math.abs(n);
    if (Number.isInteger(n) && abs >= 1000) {
      add(String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","));
    }
    if (abs >= 1000) {
      add(trimFixed(n / 1000, 1) + "k");
      add(trimFixed(n / 1000, 1) + "K");
    }
    if (abs >= 10000) {
      add(trimFixed(n / 10000, 1) + "万");
      add(trimFixed(n / 10000, 2) + "万");
    }
    if (abs > 0 && abs <= 1) {
      const p = n * 100;
      add(trimFixed(p, 0) + "%");
      add(trimFixed(p, 1) + "%");
    }
    if (abs >= 1e12 && abs < 1e14) {
      try { add(new Date(n).toISOString().slice(0, 10)); } catch (_) {}
    }
    return forms;
  }

  function parseLooseNumber(text) {
    if (text == null) return null;
    const t = String(text).trim();
    if (!t || t.length > 40) return null;
    let m = t.match(/^([+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)\s*(%|万|[kK])$/);
    if (m) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      const scale = m[2] === "%" ? 0.01 : m[2] === "万" ? 10000 : 1000;
      const digits = (m[1].split(".")[1] || "").length;
      return Number.isFinite(n) && digits <= 20
        ? { value: n * scale, shown: n, scale: scale, digits: digits,
          kind: m[2] === "%" ? "percent" : m[2] === "万" ? "wan" : "k" } : null;
    }
    m = t.match(/^[¥￥$€]\s*([+-]?[\d,]+(?:\.\d+)?)$/);
    if (m) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      return Number.isFinite(n) ? { value: n, kind: "plain" } : null;
    }
    m = t.match(/^([+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/);
    if (m) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      return Number.isFinite(n) ? { value: n, kind: "plain" } : null;
    }
    if (/^[+-]?\d+(\.\d+)?$/.test(t)) {
      const n = parseFloat(t);
      return Number.isFinite(n) ? { value: n, kind: "plain" } : null;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { value: t, kind: "date" };
    return null;
  }

  function numbersClose(raw, loose) {
    if (!loose || loose.kind === "date") return false;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return false;
    const got = loose.value;
    if (typeof got !== "number" || !Number.isFinite(got)) return false;
    if (loose.scale) {
      if (loose.kind === "percent" && Math.abs(raw) > 1) return false;
      return Number((raw / loose.scale).toFixed(loose.digits)) === loose.shown;
    }
    return Math.abs(raw - got) <= 1e-6;
  }

  function fieldWeight(value, kind) {
    if (kind === "number") {
      const abs = Math.abs(Number(value));
      if (abs > 0 && abs <= 1) return 0.72;
      if (abs >= 100000) return 0.9;
      if (abs >= 10000) return 0.82;
      if (abs >= 1000) return 0.66;
      if (abs >= 100) return 0.42;
      return 0.12;
    }
    const s = String(value || "");
    if (s.indexOf("@") !== -1 && s.length >= 6) return 1;
    if (s.length >= 18) return 1;
    if (hasCjk(s) && s.length >= 6) return 0.95;
    if (hasCjk(s) && s.length >= 4) return 0.82;
    if (hasCjk(s) && s.length >= 2) return 0.52;
    if (s.length >= 12) return 0.86;
    if (s.length >= 8) return 0.7;
    if (s.length >= 4) return 0.38;
    return 0.12;
  }

  function extractFields(body, contentType) {
    const fields = [];
    if (!body || typeof body !== "string") return fields;
    const ct = (contentType || "").toLowerCase();
    let data = body;
    if (ct.indexOf("json") !== -1 || /^\s*[{[]/.test(body)) {
      try { data = JSON.parse(body); } catch (_) { data = body; }
    }
    const seen = new Set();
    function push(path, value) {
      if (value == null) return;
      const t = typeof value;
      if (t === "number") {
        if (!Number.isFinite(value)) return;
        const text = String(value);
        const key = path + "|" + text;
        if (seen.has(key) || fields.length > 140) return;
        seen.add(key);
        fields.push({
          path: path || "value",
          text: text,
          numeric: value,
          kind: "number",
          weight: fieldWeight(value, "number"),
          forms: numberForms(value)
        });
        return;
      }
      if (t !== "string") return;
      const str = value.trim();
      if (str.length < 2 || str.length > 180) return;
      if (STOP_WORDS.has(str.toLowerCase())) return;
      if (/^\d{1,2}$/.test(str)) return;
      const key = path + "|" + str.toLowerCase();
      if (seen.has(key) || fields.length > 140) return;
      seen.add(key);
      const numeric = numericString(str, path);
      fields.push({
        path: path || "text",
        text: str,
        numeric: numeric,
        kind: numeric === null ? "string" : "number",
        weight: fieldWeight(numeric === null ? str : numeric, numeric === null ? "string" : "number"),
        forms: numeric === null ? [str] : numberForms(numeric)
      });
    }
    function walk(v, path, depth) {
      if (v == null || depth > 8) return;
      const t = typeof v;
      if (t === "string" || t === "number") push(path, v);
      else if (Array.isArray(v)) {
        for (let i = 0; i < v.length && i < 40; i++) walk(v[i], (path ? path : "") + "[" + i + "]", depth + 1);
      } else if (t === "object") {
        const keys = Object.keys(v);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          walk(v[k], path ? path + "." + k : k, depth + 1);
        }
      }
    }
    if (typeof data === "string") push("text", data);
    else walk(data, "", 0);
    return fields;
  }

  function ensureFields(rec) {
    if (!rec) return [];
    if (!rec._fields || rec._fieldsBody !== rec.responseBody) {
      rec._fields = extractFields(rec.responseBody || "", contentTypeOf(rec));
      rec._fieldsBody = rec.responseBody;
    }
    return rec._fields;
  }

  function numericString(value, path) {
    // Identifiers must retain leading zeros and full precision; never round them.
    const key = String(path || "").split(".").pop().replace(/\[\d+\]/g, "");
    if (/(?:id|code|no|number|phone|mobile|tel|zip|postal|card|token|date|time|version)$/i.test(key)) return null;
    if (!/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) || value.replace(/\D/g, "").length > 15) return null;
    const n = Number(value);
    return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : null;
  }

  function requestFamily(record) {
    try {
      const url = new URL(record.url, location.href);
      return (record.method || "GET").toUpperCase() + " " + url.origin + url.pathname;
    } catch (_) { return (record.method || "GET") + " " + record.url; }
  }

  function buildOwnerMap() {
    const map = new Map();
    for (let i = 0; i < state.records.length; i++) {
      const fields = ensureFields(state.records[i]);
      const family = requestFamily(state.records[i]);
      const seen = new Set();
      for (let j = 0; j < fields.length; j++) {
        const key = String(fields[j].text).trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (!map.has(key)) map.set(key, new Set());
        map.get(key).add(family);
      }
    }
    return new Map(Array.from(map, function ([key, families]) { return [key, families.size]; }));
  }

  function compositeNumber(el) {
    if (!el || isOurNode(el) || el.childNodes.length > 6 || !el.children.length) return null;
    // Only join small inline fragments. Never concatenate separate cards/cells.
    const parts = [];
    let visited = 0;
    function read(node) {
      if (++visited > 12) return false;
      if (node.nodeType === 3) { parts.push(node.nodeValue); return true; }
      if (node.nodeType !== 1 || !/^(SPAN|B|STRONG|EM|I|SMALL|SUP|SUB)$/.test(node.tagName) || !isVisible(node)) return false;
      if (!/^(inline|inline-block|inline-flex)$/.test(getComputedStyle(node).display)) return false;
      return Array.from(node.childNodes).every(read);
    }
    if (!Array.from(el.childNodes).every(read)) return null;
    const text = parts.join("").replace(/\s+/g, " ").trim();
    return parts.length >= 2 && parseLooseNumber(text) ? text : null;
  }

  function collectTexts() {
    const out = [];
    const root = document.body || document.documentElement;
    if (!root) return out;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        const p = node.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName) || isOurNode(p)) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let scanned = 0;
    const composites = new Set();
    let node;
    while ((node = walker.nextNode()) && scanned < MAX_SCAN_NODES) {
      scanned++;
      const el = node.parentElement;
      if (!el || !isVisible(el)) continue;
      const trimmed = node.nodeValue.replace(/\s+/g, " ").trim();
      if (!trimmed) continue;
      out.push({ el: el, node: node, trimmed: trimmed, loose: parseLooseNumber(trimmed) });
      let parent = el;
      for (let depth = 0; depth < 2 && parent && out.length < MAX_SCAN_NODES; depth++, parent = parent.parentElement) {
        if (composites.has(parent)) continue;
        composites.add(parent);
        const text = compositeNumber(parent);
        if (text && text !== trimmed) out.push({ el: parent, composite: true, trimmed: text, loose: parseLooseNumber(text) });
      }
      if (out.length >= MAX_SCAN_NODES) break;
    }
    return out;
  }

  function scoreFieldNode(field, node, penalty) {
    const w = field.weight * penalty;
    if (w < 0.2) return null;
    if (node.trimmed === field.text) return { score: w, how: "exact" };
    if (field.kind === "number") {
      for (let i = 0; i < field.forms.length; i++) {
        if (node.trimmed === field.forms[i]) return { score: w * 0.98, how: "format" };
      }
      for (let i = 0; i < field.forms.length; i++) {
        const form = field.forms[i];
        if (form.length >= 3 && form !== field.text && textHasValue(node.trimmed, form)) {
          return { score: w * 0.9, how: "format", text: form };
        }
      }
      if (node.loose && node.loose.kind === "date") {
        for (let i = 0; i < field.forms.length; i++) {
          if (field.forms[i] === node.trimmed) return { score: w * 0.92, how: "date" };
        }
      } else if (numbersClose(field.numeric, node.loose)) {
        return { score: w * 0.95, how: "loose" };
      }
      return null;
    }
    if (field.weight >= 0.7 && field.text.length >= 8 && textHasValue(node.trimmed, field.text)) {
      return { score: w * 0.62, how: "substr" };
    }
    return null;
  }

  function mergeEntryGroup(list, target) {
    const all = [];
    for (let i = 0; i < list.length; i++) list[i][1].forEach(function (h) { all.push(h); });
    return [target, all];
  }

  function clusterBy(entries, ancestor) {
    if (entries.length < 2) return entries;
    const groups = new Map();
    for (let i = 0; i < entries.length; i++) {
      const key = ancestor(entries[i][0]);
      const bucket = key && !isTooLarge(key) && !isOurNode(key) ? key : null;
      if (!groups.has(bucket)) groups.set(bucket, []);
      groups.get(bucket).push(entries[i]);
    }
    const out = [];
    groups.forEach(function (list, key) {
      if (key && list.length >= 2) out.push(mergeEntryGroup(list, key));
      else list.forEach(function (e) { out.push(e); });
    });
    return out;
  }

  function promoteContainers(entries) {
    if (entries.length < 2) return entries;
    let cur = clusterBy(entries, function (el) { return el.parentElement; });
    cur = clusterBy(cur, function (el) { return el.parentElement && el.parentElement.parentElement; });
    cur = clusterBy(cur, function (el) {
      let n = el;
      for (let i = 0; i < 5 && n; i++) {
        if (n.tagName === "TABLE") return n;
        n = n.parentElement;
      }
      return null;
    });
    cur = clusterBy(cur, function (el) {
      let n = el;
      for (let i = 0; i < 5 && n; i++) {
        if (n.tagName === "SECTION") return n;
        n = n.parentElement;
      }
      return null;
    });
    return cur;
  }

  function setFieldHits(recordId, hits) {
    state.fieldHits = state.fieldHits.filter(function (h) { return h.recordId !== recordId; });
    const seen = new Map();
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (!h.el) continue;
      const key = h.field.path + "|" + h.text;
      if (!seen.has(h.el)) seen.set(h.el, new Set());
      if (seen.get(h.el).has(key)) continue;
      seen.get(h.el).add(key);
      state.fieldHits.push({
        el: h.el,
        recordId: recordId,
        path: h.field.path,
        text: h.text,
        node: h.node,
        composite: h.composite,
        matchedText: h.matchedText,
        raw: h.field.text,
        numeric: h.field.kind === "number",
        score: h.score
      });
    }
  }

  /* -------------------- DOM search (legacy helpers kept for geometry) -------------------- */


  function isOurNode(el) {
    if (!el) return false;
    const tag = el.tagName || "";
    if (tag === "LOCUS-ROOT") return true;
    try {
      if (el.getRootNode && el.getRootNode() instanceof ShadowRoot) {
        const host = el.getRootNode().host;
        if (host && host.tagName === "LOCUS-ROOT") return true;
      }
      if (el.closest && el.closest(HOST_TAG)) return true;
    } catch (_) {}
    return false;
  }

  function isVisible(el) {
    try {
      if (!el || !el.isConnected) return false;
      if (isOurNode(el)) return false;
      const style = window.getComputedStyle(el);
      if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0 || el.offsetWidth > 0 || el.offsetHeight > 0;
    } catch (_) {
      return false;
    }
  }

  function contentTypeOf(rec) {
    const h = rec.responseHeaders || {};
    for (const k in h) {
      if (k.toLowerCase() === "content-type") return h[k] || "";
    }
    return "";
  }

  function hasBoundary(text, value, idx) {
    const before = idx <= 0 ? "" : text.charAt(idx - 1);
    const after = idx + value.length >= text.length ? "" : text.charAt(idx + value.length);
    const word = /[A-Za-z0-9_\u00C0-\u024F]/;
    const v0 = value.charAt(0);
    const v1 = value.charAt(value.length - 1);
    if (before && word.test(before) && word.test(v0)) return false;
    if (after && word.test(after) && word.test(v1)) return false;
    return true;
  }

  function textHasValue(text, value) {
    if (!text || !value) return false;
    let idx = text.indexOf(value);
    if (idx !== -1) return hasBoundary(text, value, idx);
    if (value.length >= 4) {
      const lower = text.toLowerCase();
      const needle = value.toLowerCase();
      idx = lower.indexOf(needle);
      if (idx !== -1) return hasBoundary(text, value, idx);
    }
    return false;
  }

  function isTooLarge(el) {
    try {
      if (!el || el === document.body || el === document.documentElement) return true;
      const id = (el.id || "").toLowerCase();
      const rect = el.getBoundingClientRect();
      const vw = Math.max(window.innerWidth, 1);
      const vh = Math.max(document.documentElement.scrollHeight || window.innerHeight, window.innerHeight, 1);
      const covers = rect.height > window.innerHeight * 0.88 && rect.width > vw * 0.88;
      if (covers && (id === "root" || id === "app" || id === "__next" || id === "app-root")) return true;
      if (rect.height > vh * 0.7 && rect.width > vw * 0.9) return true;
      if ((el.tagName === "MAIN" || el.tagName === "BODY") && el.querySelectorAll("section, article, aside").length >= 3) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  function walkUpToBlock(el) {
    let cur = el;
    let candidate = el;
    let steps = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && steps < 12) {
      steps++;
      if (BLOCK_TAGS.has(cur.tagName)) return cur;
      let role = "";
      try { role = (cur.getAttribute && cur.getAttribute("role")) || ""; } catch (_) {}
      if (role === "listitem" || role === "article" || role === "row" || role === "group") return cur;
      let cls = "";
      try {
        cls = typeof cur.className === "string" ? cur.className.toLowerCase() : "";
      } catch (_) {}
      if (/\b(card|item|row|tile|user|stat|widget|panel|block|entry|post|comment|section|module|cell)\b/.test(cls)) {
        return cur;
      }
      try {
        const style = window.getComputedStyle(cur);
        const display = style && style.display;
        if ((display === "block" || display === "flex" || display === "grid") && cur.offsetHeight >= 40 && cur.offsetWidth >= 60) {
          candidate = cur;
          const parent = cur.parentElement;
          if (parent && parent.children && parent.children.length >= 2) {
            let similar = 0;
            for (let i = 0; i < parent.children.length; i++) {
              if (parent.children[i].tagName === cur.tagName) similar++;
            }
            if (similar >= 2 && similar >= parent.children.length * 0.5) return cur;
          }
        }
      } catch (_) {}
      cur = cur.parentElement;
    }
    return candidate;
  }

  function lca(a, b) {
    const parents = new Set();
    let n = a;
    let guard = 0;
    while (n && guard++ < 40) {
      parents.add(n);
      n = n.parentElement;
    }
    n = b;
    guard = 0;
    while (n && guard++ < 40) {
      if (parents.has(n)) return n;
      n = n.parentElement;
    }
    return null;
  }

  function nearestCommonContainers(elements) {
    const uniq = [];
    const seen = new Set();
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (!el || !el.isConnected || seen.has(el)) continue;
      seen.add(el);
      uniq.push(el);
    }
    if (!uniq.length) return [];
    if (uniq.length === 1) {
      const block = walkUpToBlock(uniq[0]);
      return [isTooLarge(block) ? uniq[0] : block];
    }

    let common = uniq[0];
    for (let i = 1; i < uniq.length; i++) {
      common = lca(common, uniq[i]);
      if (!common || common === document.body || common === document.documentElement) break;
    }

    if (common && !isTooLarge(common) && common !== document.body && common !== document.documentElement) {
      return [common];
    }

    const blocks = [];
    const blockSet = new Set();
    for (let i = 0; i < uniq.length; i++) {
      const b = walkUpToBlock(uniq[i]);
      const use = b && !isTooLarge(b) ? b : uniq[i];
      if (!blockSet.has(use)) {
        blockSet.add(use);
        blocks.push(use);
      }
    }

    const byParent = new Map();
    for (let i = 0; i < blocks.length; i++) {
      const p = blocks[i].parentElement;
      if (!p || isTooLarge(p)) continue;
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(blocks[i]);
    }
    const merged = [];
    const used = new Set();
    byParent.forEach(function (kids, parent) {
      if (kids.length >= 2 && kids.length >= Math.ceil(blocks.length * 0.5) && !isTooLarge(parent)) {
        merged.push(parent);
        kids.forEach(function (k) { used.add(k); });
      }
    });
    for (let i = 0; i < blocks.length; i++) {
      if (!used.has(blocks[i])) merged.push(blocks[i]);
    }
    return merged.length ? merged : blocks;
  }

  /* -------------------- mapping -------------------- */

  function getMapping(id) {
    if (!state.mappings.has(id)) {
      state.mappings.set(id, { containers: [], reason: "", confidence: 0, values: [] });
    }
    return state.mappings.get(id);
  }

  function overlaps(a, b) {
    if (!a || !b) return false;
    return a === b || (a.contains && a.contains(b)) || (b.contains && b.contains(a));
  }

  function elementAlreadyDataMatched(el, exceptId) {
    for (const [id, m] of state.mappings) {
      if (id === exceptId) continue;
      for (let i = 0; i < m.containers.length; i++) {
        const c = m.containers[i];
        if (c.reason === "data" && overlaps(c.el, el)) return true;
      }
    }
    return false;
  }

  function purgeOverlappingTiming(keepEl, keepId) {
    state.mappings.forEach(function (m, id) {
      const before = m.containers.length;
      m.containers = m.containers.filter(function (c) {
        if (id === keepId && c.reason === "data") return true;
        if (c.reason !== "timing") return true;
        return !overlaps(c.el, keepEl);
      });
      if (m.containers.length !== before && !m.containers.some(function (c) { return c.reason === "data"; })) {
        const hasTiming = m.containers.some(function (c) { return c.reason === "timing"; });
        m.reason = hasTiming ? "timing" : "";
        m.confidence = hasTiming ? 0.4 : 0;
      }
    });
  }

  function setDataMapping(record, containers, values) {
    const m = getMapping(record.id);
    m.values = values;
    const next = [];
    for (let i = 0; i < containers.length; i++) {
      const item = containers[i];
      const el = item && item.el ? item.el : item;
      const confidence = item && item.confidence != null ? item.confidence : 0.9;
      if (!el || !el.isConnected || isOurNode(el) || isTooLarge(el)) continue;
      if (confidence < 0.5) continue;
      next.push({ el: el, reason: "data", confidence: confidence, evidence: item.evidence || confidence });
    }
    if (!next.length) return false;
    const timingOnly = m.containers.filter(function (c) { return c.reason === "timing"; });
    m.containers = next.concat(
      timingOnly.filter(function (c) { return c.el && c.el.isConnected && next.every(function (n) { return !overlaps(n.el, c.el); }); })
    );
    m.reason = "data";
    m.confidence = next.reduce(function (acc, c) { return Math.max(acc, c.confidence); }, 0);
    next.forEach(function (n) { purgeOverlappingTiming(n.el, record.id); });
    return true;
  }

  function addTimingMapping(record, el) {
    if (!el || !el.isConnected || isOurNode(el) || isTooLarge(el)) return;
    if (SKIP_TAGS.has(el.tagName) || el.tagName === "HTML" || el.tagName === "BODY") return;
    const m = getMapping(record.id);
    if (m.containers.some(function (c) { return c.reason === "data"; })) return;
    if (elementAlreadyDataMatched(el, record.id)) return;
    const fields = record._fields || [];
    const owners = buildOwnerMap();
    let blob = "";
    try { blob = (el.innerText || "").slice(0, 600); } catch (_) { blob = ""; }
    let strong = false;
    for (let i = 0; i < fields.length; i++) {
      if (fields[i].weight >= 0.7 && (owners.get(fields[i].text.toLowerCase()) || 1) === 1 &&
          textHasValue(blob, fields[i].text)) { strong = true; break; }
    }
    if (!strong) return;
    const block = walkUpToBlock(el);
    const target = block && !isTooLarge(block) ? block : el;
    if (isTooLarge(target) || isOurNode(target) || SKIP_TAGS.has(target.tagName)) return;
    if (elementAlreadyDataMatched(target, record.id)) return;
    for (let i = 0; i < m.containers.length; i++) {
      const c = m.containers[i];
      if (c.el === target || (c.el && (c.el.contains(target) || target.contains(c.el)))) return;
    }
    m.containers.push({ el: target, reason: "timing", confidence: 0.62 });
    if (!m.reason) {
      m.reason = "timing";
      m.confidence = 0.62;
    }
  }

  function lowInfoValue(value) {
    if (value == null) return true;
    if (typeof value === "number") return !isFinite(value) || Math.abs(value) < 10;
    const s = String(value).trim();
    if (!s || s.length <= 1) return true;
    if (/^\d{1,2}$/.test(s)) return true;
    return ["男", "女", "未知", "其他", "是", "否", "有", "无", "居民身份证", "身份证", "户口本", "护照"].indexOf(s) !== -1;
  }

  function formsOf(value, path) {
    if (typeof value === "number" && isFinite(value)) return numberForms(value);
    if (value == null || typeof value === "object") return [];
    const s = String(value).trim();
    const numeric = numericString(s, path);
    if (numeric !== null) return numberForms(numeric);
    return s ? [s] : [];
  }

  function maskMatch(shown, raw) {
    const s = String(shown || "").replace(/\s/g, "");
    const v = String(raw || "").replace(/\s/g, "");
    if (!s || !v || s === v) return s === v && !!s;
    if (!/^\S\*+\S$/.test(s) || v.length < 6) return false;
    return s.charAt(0) === v.charAt(0) && s.charAt(s.length - 1) === v.charAt(v.length - 1);
  }

  function cellParts(td) {
    let text = "";
    try { text = (td.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
    let title = "";
    try {
      title = td.getAttribute("title") || "";
      if (!title) {
        const node = td.querySelector("[title]");
        if (node) title = node.getAttribute("title") || "";
      }
    } catch (_) {}
    return { el: td, text: text, title: String(title || "").trim() };
  }

  function matchHow(value, cell, path) {
    const forms = formsOf(value, path);
    const blobs = [];
    if (cell.text) blobs.push(cell.text);
    if (cell.title && cell.title !== cell.text) blobs.push(cell.title);
    for (let i = 0; i < blobs.length; i++) {
      const blob = blobs[i];
      for (let j = 0; j < forms.length; j++) {
        if (blob === forms[j]) return "exact";
      }
      const numeric = typeof value === "number" ? value : numericString(String(value), path);
      if (numeric !== null && numbersClose(numeric, parseLooseNumber(blob))) return "format";
      if (maskMatch(blob, value)) return "mask";
      const raw = String(value);
      const clipped = blob.replace(/[…\.]+$/g, "");
      if (clipped && clipped.length >= 4 && raw.indexOf(clipped) === 0 && clipped !== raw) return "prefix";
    }
    return "";
  }

  function findRecordArrays(node, path, out, depth) {
    if (node == null || depth > 5) return;
    if (Array.isArray(node)) {
      const objs = [];
      for (let i = 0; i < node.length && objs.length < 40; i++) {
        const item = node[i];
        if (item && typeof item === "object" && !Array.isArray(item)) objs.push(item);
      }
      if (objs.length >= 2 && Object.keys(objs[0]).length >= 2) out.push({ path: path || "records", items: objs });
      return;
    }
    if (typeof node !== "object") return;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      findRecordArrays(node[keys[i]], path ? path + "." + keys[i] : keys[i], out, depth + 1);
    }
  }

  function mainTableRows(table) {
    const scope = table.querySelector(".el-table__body-wrapper") || table;
    const rows = scope.querySelectorAll("tbody tr");
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].querySelector("td") && isVisible(rows[i])) out.push(rows[i]);
    }
    return out;
  }

  function tablesOnPage() {
    const found = [];
    const els = document.querySelectorAll(".el-table, table");
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (!isVisible(el)) continue;
      if (el.closest && el.closest(".el-table__fixed, .el-table__fixed-right")) continue;
      if (el.tagName === "TABLE" && el.closest && el.closest(".el-table")) continue;
      if (!mainTableRows(el).length) continue;
      found.push(el);
    }
    return found;
  }

  function scoreTableRow(row, item, arrayPath, index) {
    const cells = row.querySelectorAll("td");
    const infos = [];
    for (let i = 0; i < cells.length; i++) infos.push(cellParts(cells[i]));
    const keys = Object.keys(item);
    let strong = 0;
    const used = new Set();
    const hits = [];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const value = item[key];
      if (value == null || typeof value === "object") continue;
      let chosen = -1;
      for (let c = 0; c < infos.length; c++) {
        if (used.has(c)) continue;
        const named = infos[c].el.getAttribute && infos[c].el.getAttribute("data-k");
        if (named === key && matchHow(value, infos[c], key)) { chosen = c; break; }
      }
      if (chosen < 0) {
        for (let c = 0; c < infos.length; c++) {
          if (used.has(c)) continue;
          if (!matchHow(value, infos[c], key)) continue;
          chosen = c;
          break;
        }
      }
      if (chosen < 0) continue;
      used.add(chosen);
      if (!lowInfoValue(value)) strong++;
      hits.push({
        el: infos[chosen].el,
        path: arrayPath + "[" + index + "]." + key,
        text: infos[chosen].text || infos[chosen].title,
        matchedText: infos[chosen].text,
        matchedTitle: infos[chosen].title,
        raw: String(value),
        numeric: typeof value === "number",
        score: lowInfoValue(value) ? 0.45 : 0.92
      });
    }
    return { strong: strong, hits: hits };
  }

  function alignRecord(record) {
    let data = null;
    try { data = JSON.parse(record.responseBody || ""); } catch (_) { data = null; }
    if (!data) return null;
    const arrays = [];
    findRecordArrays(data, "", arrays, 0);
    if (!arrays.length) return null;
    const tables = tablesOnPage();
    let best = null;
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      for (let t = 0; t < tables.length; t++) {
        const table = tables[t];
        if (isTooLarge(table) || isOurNode(table)) continue;
        const rows = mainTableRows(table);
        const ranked = [];
        for (let r = 0; r < rows.length; r++) {
          let top = null;
          for (let i = 0; i < arr.items.length; i++) {
            const scored = scoreTableRow(rows[r], arr.items[i], arr.path, i);
            if (scored.strong >= 2 && (!top || scored.strong > top.strong)) {
              top = { row: r, index: i, strong: scored.strong, hits: scored.hits };
            }
          }
          if (top) ranked.push(top);
        }
        ranked.sort(function (x, y) { return y.strong - x.strong; });
        const usedRow = new Set();
        const usedItem = new Set();
        const chosen = [];
        for (let i = 0; i < ranked.length; i++) {
          if (usedRow.has(ranked[i].row) || usedItem.has(ranked[i].index)) continue;
          usedRow.add(ranked[i].row);
          usedItem.add(ranked[i].index);
          chosen.push(ranked[i]);
        }
        if (chosen.length < 2) continue;
        if (!best || chosen.length > best.rows) {
          const hits = [];
          for (let i = 0; i < chosen.length; i++) {
            for (let j = 0; j < chosen[i].hits.length; j++) hits.push(chosen[i].hits[j]);
          }
          best = { table: table, rows: chosen.length, hits: hits, completedAt: record.completedAt || 0, record: record };
        }
      }
    }
    return best;
  }

  function dropInsideTable(recordId, tableEl, fieldsOnly) {
    const m = fieldsOnly ? null : state.mappings.get(recordId);
    if (m) {
      m.containers = (m.containers || []).filter(function (c) {
        return !(c.el && overlaps(c.el, tableEl));
      });
      if (!m.containers.some(function (c) { return c.reason === "data"; })) {
        const timing = m.containers.some(function (c) { return c.reason === "timing"; });
        m.reason = timing ? "timing" : "";
        m.confidence = timing ? 0.4 : 0;
      }
    }
    state.fieldHits = state.fieldHits.filter(function (h) {
      if (h.recordId !== recordId) return true;
      return !(h.el && (tableEl === h.el || (tableEl.contains && tableEl.contains(h.el))));
    });
  }

  function applyTableClaim(claim, fieldsOnly) {
    const record = claim.record;
    const tableEl = claim.table;
    if (!fieldsOnly) {
      const m = getMapping(record.id);
      const kept = (m.containers || []).filter(function (c) {
        return c.el && c.reason === "data" && !overlaps(c.el, tableEl);
      }).map(function (c) { return { el: c.el, confidence: c.confidence || 0.8 }; });
      kept.push({ el: tableEl, confidence: 0.94 });
      setDataMapping(record, kept, claim.hits.map(function (h) { return h.raw; }));
    }
    state.fieldHits = state.fieldHits.filter(function (h) {
      if (h.recordId !== record.id) return true;
      return !(h.el && (tableEl === h.el || tableEl.contains(h.el)));
    });
    for (let i = 0; i < claim.hits.length; i++) {
      const h = claim.hits[i];
      state.fieldHits.push({ ...h, recordId: record.id });
    }
  }

  function reconcileTables(fieldsOnly = false) {
    state.fieldHits = state.fieldHits.filter(function (h) { return h.el && h.el.isConnected; });
    const claims = [];
    for (let i = 0; i < state.records.length; i++) {
      const claim = alignRecord(state.records[i]);
      if (claim) claims.push(claim);
    }
    const used = new Set();
    for (let i = 0; i < claims.length; i++) {
      if (used.has(i)) continue;
      const group = [claims[i]];
      used.add(i);
      for (let j = i + 1; j < claims.length; j++) {
        if (used.has(j)) continue;
        if (overlaps(claims[i].table, claims[j].table)) {
          group.push(claims[j]);
          used.add(j);
        }
      }
      group.sort(function (a, b) {
        if (b.rows !== a.rows) return b.rows - a.rows;
        return (b.completedAt || 0) - (a.completedAt || 0);
      });
      const winner = group[0];
      applyTableClaim(winner, fieldsOnly);
      for (let r = 0; r < state.records.length; r++) {
        if (state.records[r].id === winner.record.id) continue;
        dropInsideTable(state.records[r].id, winner.table, fieldsOnly);
      }
    }
    alignKeyValueTables(fieldsOnly);
  }

  function flattenObjectLeaves(node, path, out, depth) {
    if (node == null || depth > 6) return;
    if (typeof node !== "object") {
      if (path) out.push({ path: path, value: node });
      return;
    }
    if (Array.isArray(node)) return;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      flattenObjectLeaves(node[key], path ? path + "." + key : key, out, depth + 1);
    }
  }

  function keyValueRows(table) {
    const all = table.rows ? Array.from(table.rows) : [];
    const rows = [];
    for (let i = 0; i < all.length && rows.length < 40; i++) {
      const cells = Array.from(all[i].cells || []);
      const header = cells.find(function (cell) { return cell.tagName === "TH" && cell.scope !== "col"; });
      const value = cells.find(function (cell) { return cell.tagName === "TD"; });
      if (header && value) rows.push({ header: header, value: value });
    }
    if (rows.length < 2 || rows.length < all.length * 0.6) return [];
    return rows;
  }

  function scoreKeyValue(rows, record) {
    let data = null;
    try { data = JSON.parse(record.responseBody || ""); } catch (_) { data = null; }
    if (!data || typeof data !== "object") return null;
    const leaves = [];
    flattenObjectLeaves(data, "", leaves, 0);
    if (!leaves.length) return null;
    const used = new Set();
    const hits = [];
    let strong = 0;
    for (let r = 0; r < rows.length; r++) {
      const parts = cellParts(rows[r].value);
      const named = rows[r].value.getAttribute && rows[r].value.getAttribute("data-k");
      let chosen = -1;
      if (named) {
        for (let i = 0; i < leaves.length; i++) {
          if (used.has(i)) continue;
          if (leaves[i].path.split(".").pop() === named && matchHow(leaves[i].value, parts, leaves[i].path)) {
            chosen = i;
            break;
          }
        }
      }
      if (chosen < 0) {
        for (let i = 0; i < leaves.length; i++) {
          if (used.has(i)) continue;
          if (!matchHow(leaves[i].value, parts, leaves[i].path)) continue;
          chosen = i;
          break;
        }
      }
      if (chosen < 0) continue;
      used.add(chosen);
      const leaf = leaves[chosen];
      if (!lowInfoValue(leaf.value)) strong++;
      hits.push({
        el: rows[r].value,
        path: leaf.path,
        text: parts.text || parts.title,
        matchedText: parts.text,
        matchedTitle: parts.title,
        raw: String(leaf.value),
        numeric: typeof leaf.value === "number",
        score: lowInfoValue(leaf.value) ? 0.45 : 0.92
      });
    }
    if (strong < 2) return null;
    return { strong: strong, hits: hits };
  }

  function alignKeyValueTables(fieldsOnly) {
    const tables = document.querySelectorAll("table");
    for (let t = 0; t < tables.length; t++) {
      const table = tables[t];
      if (!isVisible(table) || isOurNode(table) || isTooLarge(table)) continue;
      if (table.closest && table.closest(".el-table__fixed, .el-table__fixed-right, .el-table")) continue;
      const rows = keyValueRows(table);
      if (!rows.length) continue;
      let best = null;
      for (let i = 0; i < state.records.length; i++) {
        const record = state.records[i];
        const scored = scoreKeyValue(rows, record);
        if (!scored) continue;
        if (!best || scored.strong > best.strong ||
          (scored.strong === best.strong && (record.completedAt || 0) > (best.record.completedAt || 0))) {
          best = { table: table, hits: scored.hits, strong: scored.strong, record: record };
        }
      }
      if (best) applyTableClaim(best, fieldsOnly);
    }
  }

  function matchRecord(record, scan) {
    try {
    if (!record || (record.error && !record.responseBody)) return;
    const ct = contentTypeOf(record);
    if (ct && !/json|text|javascript|xml|html/i.test(ct) && !/^\s*[{[]/.test(record.responseBody || "")) return;
    const fields = ensureFields(record);
    if (!fields.length) return;
    const owners = scan.owners;
    const nodes = scan.nodes;
    if (!nodes.length) return;

    const hits = [];
    for (let f = 0; f < fields.length; f++) {
      const field = fields[f];
      const ownersN = owners.get(String(field.text).trim().toLowerCase()) || 1;
      const penalty = ownersN > 1 ? 0.15 : 1;
      if (field.weight * penalty < 0.2) continue;
      // Cache unpenalized scores: ownership can change without any DOM change.
      const cacheKey = field.kind + "|" + field.text;
      if (!scan.hits.has(cacheKey)) {
        const cached = fieldMatchCache.get(cacheKey);
        const matches = cached ? cached.filter(function (hit) { return scan.liveNodes.has(hit.node); }) : [];
        const changed = cached ? scan.changedNodes : nodes;
        for (const node of changed) {
          const scored = scoreFieldNode(field, node, 1);
          if (scored && scored.score >= 0.2) matches.push({ node: node, scored: scored });
        }
        fieldMatchCache.set(cacheKey, matches);
        scan.hits.set(cacheKey, matches);
      }
      for (const { node, scored } of scan.hits.get(cacheKey)) {
        const score = scored.score * penalty;
        if (score < 0.2) continue;
        hits.push({
          field: field,
          el: node.el,
          node: node.node,
          composite: node.composite,
          text: scored.text || node.trimmed,
          matchedText: node.trimmed,
          score: score,
          how: scored.how
        });
      }
    }
    if (!hits.length) return;

    const byText = new Map();
    for (let i = 0; i < hits.length; i++) {
      const key = hits[i].field.text;
      if (!byText.has(key)) byText.set(key, []);
      byText.get(key).push(hits[i]);
    }
    const dropped = new Set();
    byText.forEach(function (list, key) {
      const blocks = [];
      const seen = new Set();
      for (let i = 0; i < list.length; i++) {
        const b = walkUpToBlock(list[i].el) || list[i].el;
        if (!seen.has(b)) { seen.add(b); blocks.push(b); }
      }
      let groups = blocks.length;
      if (blocks.length >= 2 && blocks.every(function (b) { return b.parentElement && b.parentElement === blocks[0].parentElement; })) {
        groups = 1;
      }
      const best = list.reduce(function (m, h) { return Math.max(m, h.score); }, 0);
      if (groups >= 4) dropped.add(key);
      else if (groups >= 2 && best < 0.8) dropped.add(key);
    });

    const kept = hits.filter(function (h) { return !dropped.has(h.field.text); });
    if (!kept.length) return;

    const buckets = new Map();
    for (let i = 0; i < kept.length; i++) {
      const h = kept[i];
      const block = walkUpToBlock(h.el) || h.el;
      const container = block && !isTooLarge(block) ? block : h.el;
      if (!container || isTooLarge(container) || isOurNode(container)) continue;
      if (!buckets.has(container)) buckets.set(container, []);
      buckets.get(container).push(h);
    }
    let entries = [];
    buckets.forEach(function (list, el) { entries.push([el, list]); });
    entries = promoteContainers(entries);

    const accepted = [];
    entries.forEach(function (pair) {
      const el = pair[0];
      const list = pair[1];
      if (!el || isTooLarge(el) || isOurNode(el)) return;
      const bestByValue = new Map();
      for (let i = 0; i < list.length; i++) {
        const h = list[i];
        const prev = bestByValue.get(h.field.text) || 0;
        if (h.score > prev) bestByValue.set(h.field.text, h.score);
      }
      let total = 0;
      let best = 0;
      bestByValue.forEach(function (s) { total += s; if (s > best) best = s; });
      const formatted = list.some(function (h) { return h.how === "format" || h.how === "loose" || h.how === "date"; });
      const exactText = list.some(function (h) {
        return h.how === "exact" && h.field.kind === "string" && h.score >= 0.48 && h.field.text.length >= 3;
      });
      if (!(total >= 0.8 || best >= 0.75 || (formatted && best >= 0.55) || exactText)) return;
      accepted.push({ el: el, confidence: Math.max(0.55, Math.min(0.97, best)), evidence: total, fields: list });
    });
    if (!accepted.length) return;
    const finalC = accepted.filter(function (a) {
      return !accepted.some(function (b) { return b !== a && b.el.contains(a.el); });
    });
    const values = [];
    const seenV = new Set();
    const keptHits = [];
    finalC.forEach(function (c) {
      c.fields.forEach(function (h) {
        if (!seenV.has(h.field.text)) { seenV.add(h.field.text); values.push(h.field.text); }
        if (c.el === h.el || c.el.contains(h.el)) keptHits.push(h);
      });
    });
    // Fields-only refresh must make the same ownership decision as a full scan.
    setDataMapping(record, finalC, values);
    setFieldHits(record.id, keptHits);
    } catch (err) {
      try {
        const host = document.querySelector(HOST_TAG);
        if (host) host.setAttribute("data-locus-match-error", String(err && err.stack || err));
      } catch (_) {}
    }
  }


  function reconcileRequestRegions() {
    const families = new Map();
    state.records.forEach(function (record, index) {
      const family = requestFamily(record);
      if (!families.has(family)) families.set(family, []);
      const m = state.mappings.get(record.id);
      if (!m) return;
      m.containers.forEach(function (container) {
        families.get(family).push({ record: record, index: index, container: container });
      });
    });
    families.forEach(function (claims) {
      claims.sort(function (a, b) {
        return (b.container.evidence || 0) - (a.container.evidence || 0) ||
          (b.record.completedAt || 0) - (a.record.completedAt || 0) || b.index - a.index;
      });
      const winners = [];
      claims.forEach(function (claim) {
        if (!winners.some(function (winner) { return winner.record.id !== claim.record.id && overlaps(winner.container.el, claim.container.el); })) {
          winners.push(claim);
          return;
        }
        const m = state.mappings.get(claim.record.id);
        m.containers = m.containers.filter(function (c) { return c !== claim.container; });
        state.fieldHits = state.fieldHits.filter(function (h) {
          return h.recordId !== claim.record.id || !claim.container.el.contains(h.el);
        });
      });
    });
  }

  function rematchRecords(fieldsOnly = false) {
    const previous = state.mappings;
    state.mappings = new Map();
    state.fieldHits = [];
    const nodes = collectTexts().map(function (node) {
      const old = matchedNodes.get(node.node || node.el);
      return old && old.el === node.el && old.trimmed === node.trimmed ? old : node;
    });
    const previousNodes = new Set(matchedNodes.values());
    matchedNodes = new Map(nodes.map(function (node) { return [node.node || node.el, node]; }));
    const scan = { owners: buildOwnerMap(), nodes: nodes, hits: new Map(),
      liveNodes: new Set(nodes), changedNodes: nodes.filter(function (node) { return !previousNodes.has(node); }) };
    for (const record of state.records) matchRecord(record, scan);
    // Also discard skipped values (e.g. newly shared text), so re-enabling them
    // cannot reuse scores from a snapshot they did not observe.
    for (const key of fieldMatchCache.keys()) {
      if (!scan.hits.has(key)) fieldMatchCache.delete(key);
    }
    reconcileTables();
    reconcileRequestRegions();
    if (fieldsOnly) state.mappings = previous;
  }

  function scheduleMatch() {
    if (!mutTimer) mutTimer = setTimeout(flushMutations, 120);
  }

  /* -------------------- mutation observer (timing + rematch) -------------------- */

  let mutTimer = null;
  let pendingMuts = [];

  function flushMutations() {
    const batch = pendingMuts;
    pendingMuts = [];
    mutTimer = null;
    try {
      const now = Date.now();
      // A DOM change can invalidate old regions or reveal a cached response long
      // after capture. Share one bounded snapshot across all retained requests.
      if (state.records.length) rematchRecords();

      const recent = state.records.filter(function (r) {
        return r.completedAt && now - r.completedAt <= TIMING_WINDOW_MS && !r.error;
      });
      if (recent.length) {
        const newest = recent[recent.length - 1];
        const roots = new Set();
        for (let i = 0; i < batch.length; i++) {
          const m = batch[i];
          if (m.type === "childList") {
            const added = m.addedNodes;
            for (let j = 0; j < added.length; j++) {
              const n = added[j];
              if (n.nodeType === 1) {
                if (!isOurNode(n)) roots.add(n);
              } else if (n.nodeType === 3 && n.parentElement && !isOurNode(n.parentElement)) {
                roots.add(n.parentElement);
              }
            }
          } else if (m.type === "characterData" && m.target && m.target.parentElement && !isOurNode(m.target.parentElement)) {
            roots.add(m.target.parentElement);
          }
        }
        roots.forEach(function (el) {
          addTimingMapping(newest, el);
        });
      }

      if (state.annotateOn) renderOverlays();
      refreshFieldDisplay();
      if (isTop) renderPanelSoft();
      updateDebug();
    } catch (_) {}
  }

  function startObserver() {
    const root = document.documentElement;
    if (!root || startObserver.started) return;
    startObserver.started = true;
    try {
      const obs = new MutationObserver(function (mutations) {
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (m.target && isOurNode(m.target)) continue;
          if (m.type === "attributes" && m.attributeName === "style" && headerPads.has(m.target)) continue;
          if (m.type === "childList" && [...m.addedNodes, ...m.removedNodes].every(isOurNode)) continue;
          pendingMuts.push(m);
        }
        if (pendingMuts.length > 400) pendingMuts = pendingMuts.slice(-200);
        if (pendingMuts.length) scheduleMatch();
      });
      obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["hidden", "style", "class", "title"] });
    } catch (_) {}
  }

  /* -------------------- UI -------------------- */

  const CSS = `
:host {
  all: initial;
  display: block !important;
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  pointer-events: none !important;
  z-index: 2147483646 !important;
  --ink: #f4f1ea;
  --muted: #a39e93;
  --line: rgba(255,255,255,.1);
  --surface: #14161c;
  --raised: #1c1f27;
  --sunken: #101218;
  --accent: #e85d04;
  --teal: #2ec4b6;
  font-family: "IBM Plex Sans", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
  color: var(--ink);
  line-height: 1.45;
  font-size: 13px;
}
* { box-sizing: border-box; }
.overlays { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.box {
  position: absolute;
  border: 1.5px solid var(--c, var(--accent));
  border-radius: 8px;
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.22);
  background: color-mix(in srgb, var(--c, var(--accent)) 12%, transparent);
  pointer-events: none;
  transition: background .16s ease, box-shadow .16s ease;
}
.box.hot, .box.selected {
  background: color-mix(in srgb, var(--c, var(--accent)) 20%, transparent);
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), 0 8px 22px color-mix(in srgb, var(--c, var(--accent)) 35%, transparent);
}
.box.selected { border-width: 2px; }
.box.low { border-style: dashed; }
.badges { position: absolute; top: -11px; left: 8px; display: flex; gap: 4px; pointer-events: none; }
.badge {
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
  background: var(--c, var(--accent)); color: #fff; font-size: 11px; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  border: 1px solid rgba(255,255,255,.45);
  box-shadow: 0 0 0 1px rgba(0,0,0,.5);
  font-variant-numeric: tabular-nums;
}
.tooltip, .ctx, .panel, .toast {
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  box-shadow: 0 16px 40px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35);
}
.tooltip {
  position: absolute; pointer-events: none; max-width: 340px; border-radius: 10px;
  padding: 8px 10px; z-index: 3; font-size: 12px;
}
.tooltip .row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tooltip .path { color: #d9d3c7; word-break: break-all; margin-top: 6px; font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11px; }
.tooltip .meta { color: var(--muted); margin-top: 4px; }
.chip {
  display: inline-flex; align-items: center; justify-content: center; min-width: 36px;
  padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700; letter-spacing: .04em;
  background: #2a2e38; color: #e7e2d8;
}
.chip.get, .chip.s2 { background: #0f6e68; color: #fff; }
.chip.post, .chip.s4 { background: #c45212; color: #fff; }
.chip.put, .chip.patch { background: #5a3d8a; color: #fff; }
.chip.delete, .chip.s5, .chip.fail { background: #8d2d32; color: #fff; }
.chip.s3 { background: #1d5f8a; color: #fff; }
.panel {
  --panel-fit-width: clamp(min(340px, 100vw), var(--panel-width, min(740px, calc(100vw - 16px))), 100vw);
  --panel-fit-height: clamp(min(280px, 100vh), var(--panel-height, min(700px, calc(100vh - 88px))), 100vh);
  position: absolute;
  width: var(--panel-fit-width); height: var(--panel-fit-height);
  left: clamp(0px, var(--panel-left, calc(100vw - var(--panel-fit-width) - 16px)), calc(100vw - var(--panel-fit-width)));
  top: clamp(0px, var(--panel-top, 64px), calc(100vh - var(--panel-fit-height)));
  pointer-events: auto; display: flex; flex-direction: column; z-index: 5;
  border-radius: 16px; overflow: hidden;
  --list-ratio: 0.4;
}
.panel[hidden], .tooltip[hidden], .hint[hidden], .ctx[hidden], .res-modal-backdrop[hidden] { display: none !important; }
.hint {
  position: absolute; z-index: 11; pointer-events: none; white-space: nowrap;
  padding: 4px 8px; border-radius: 8px; font-size: 12px; line-height: 1.3;
  background: var(--raised); color: var(--ink);
  border: 1px solid rgba(232,93,4,.55);
  box-shadow: 0 10px 24px rgba(0,0,0,.45);
}
.panel-head {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  background: var(--raised); cursor: grab; user-select: none; border-bottom: 1px solid var(--line);
}
.panel-head:active { cursor: grabbing; }
.grip {
  width: 10px; height: 16px; flex: none; opacity: .7;
  background:
    radial-gradient(circle, #c8c2b6 1.1px, transparent 1.2px) 0 0 / 5px 5px;
}
.logo {
  width: 22px; height: 22px; border-radius: 6px; flex: none;
  display: grid; place-items: center; overflow: hidden;
}
.logo svg { width: 100%; height: 100%; display: block; pointer-events: none; }
.head-copy { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.panel-head h1 { font-size: 13px; margin: 0; font-weight: 680; letter-spacing: .01em; }
.panel-head .counts {
  min-width: 0; max-width: 100%;
  font-size: 11px; line-height: 1.35; color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.icon-btn, .btn {
  appearance: none; border: 1px solid transparent; background: transparent; color: #d9d3c7;
  width: 28px; height: 28px; border-radius: 8px; cursor: pointer; flex: none;
  display: inline-flex; align-items: center; justify-content: center; padding: 0;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.icon-btn:hover, .btn:hover { background: rgba(255,255,255,.08); color: #fff; }
.icon-btn:focus-visible, .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.icon-btn.on { background: rgba(232,93,4,.22); color: #ffc09a; border-color: rgba(232,93,4,.45); }
.icon-btn.danger:hover { background: rgba(157,45,50,.35); color: #ffb4ae; }
.toolbar, .durbar, .toolrow {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  padding: 10px 12px; min-width: 0;
  background: var(--surface); border-bottom: 1px solid var(--line);
}
.toolbar input[type="search"], .toolbar select {
  height: 30px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--sunken); color: var(--ink); font: inherit; font-size: 12px;
}
.toolbar input[type="search"] { flex: 1 1 140px; min-width: 0; padding: 0 10px; outline: none; }
.toolbar input[type="search"]:focus, .toolbar select:focus { border-color: var(--accent); }
.toolbar select { flex: none; padding: 0 6px; max-width: 100%; }
.durbar input[type="number"] {
  width: 112px; max-width: 100%; flex: none; height: 28px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--sunken); color: var(--ink); font: inherit; font-size: 12px; padding: 0 8px;
}
.durbar input[type="number"]:focus { outline: none; border-color: var(--accent); }
.durbar input[type="number"]::-webkit-outer-spin-button,
.durbar input[type="number"]::-webkit-inner-spin-button { appearance: none; margin: 0; }
.presets { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; }
.presets button {
  appearance: none; height: 26px; padding: 0 8px; border-radius: 999px;
  border: 1px solid var(--line); background: transparent; color: var(--muted);
  font: inherit; font-size: 11px; cursor: pointer;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.presets button:hover { color: var(--ink); background: rgba(255,255,255,.06); }
.presets button.on { background: rgba(232,93,4,.22); color: #ffc09a; border-color: rgba(232,93,4,.5); }
.tabs { display: flex; background: var(--sunken); border-radius: 9px; padding: 2px; border: 1px solid var(--line); }
.tabs button {
  appearance: none; border: 0; background: transparent; color: var(--muted);
  height: 26px; padding: 0 12px; border-radius: 7px; cursor: pointer; font: inherit; font-size: 12px;
}
.tabs button.on { background: var(--raised); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,.3); }
.actions {
  display: flex; gap: 4px; margin-left: auto; align-items: center;
  flex-wrap: wrap; justify-content: flex-end; min-width: 0;
}
.toolrow { position: relative; z-index: 2; }
.field-mode { position: relative; flex: none; }
.field-mode-trigger {
  appearance: none; display: inline-flex; align-items: center; gap: 6px;
  height: 28px; padding: 0 8px 0 10px; border-radius: 8px; border: 1px solid transparent;
  background: transparent; color: #d9d3c7; font: inherit; font-size: 12px; line-height: 1;
  cursor: pointer; white-space: nowrap;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.field-mode-k { color: var(--muted); }
.field-mode-value { color: var(--ink); }
.field-mode-trigger .chevron { flex: none; }
.field-mode-trigger:hover, .field-mode.open .field-mode-trigger { background: rgba(255,255,255,.08); color: #fff; }
.field-mode-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.field-mode-menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 3;
  min-width: 112px; margin: 0; padding: 4px; border-radius: 9px;
  background: var(--surface); color: var(--ink); border: 1px solid var(--line);
  box-shadow: 0 16px 40px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35);
}
.field-mode-menu[hidden] { display: none !important; }
.field-mode-menu button {
  appearance: none; display: flex; align-items: center; width: 100%; height: 28px;
  padding: 0 10px; border: 0; border-radius: 7px; background: transparent; color: var(--muted);
  font: inherit; font-size: 12px; line-height: 1; cursor: pointer; text-align: left;
}
.field-mode-menu button:hover, .field-mode-menu button:focus-visible {
  background: rgba(255,255,255,.08); color: #fff; outline: none;
}
.field-mode-menu button[aria-selected="true"] { background: var(--raised); color: var(--ink); }
.sep { width: 1px; height: 16px; background: var(--line); margin: 0 4px; flex: none; align-self: center; }
.panel-foot {
  flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  padding: 6px 12px; border-top: 1px solid var(--line); background: var(--raised);
  color: var(--muted); font-size: 11px;
}
.reload {
  position: relative; flex: none; width: 28px; height: 28px; padding: 0; border-radius: 7px;
  border: 1px solid rgba(255,255,255,.12); background: transparent; color: #a39e93;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  appearance: none; font: inherit;
}
.reload svg { display: block; }
.reload:hover { color: #e8620c; background: rgba(255,255,255,.08); }
.reload:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.reload .tip {
  display: none; position: absolute; left: 0; bottom: calc(100% + 6px); z-index: 4;
  padding: 3px 6px; border-radius: 6px; background: var(--sunken); color: var(--ink);
  border: 1px solid rgba(255,255,255,.12); font-size: 11px; line-height: 1.3;
  white-space: nowrap; pointer-events: none;
  box-shadow: 0 8px 18px rgba(0,0,0,.45);
}
.reload:hover .tip, .reload:focus-visible .tip { display: block; }
.body { flex: 1; min-height: 0; display: flex; flex-direction: row; align-items: stretch; background: var(--surface); }
.list-col { flex: 0 0 calc((100% - 6px) * var(--list-ratio)); min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.list, .stats { flex: 1; min-height: 0; overflow: auto; }
.list { padding: 4px 0; }
.split {
  flex: none; width: 6px; cursor: col-resize; position: relative; touch-action: none; user-select: none;
}
.split::before {
  content: ""; position: absolute; top: 10px; bottom: 10px; left: 2px; width: 2px; border-radius: 2px;
  background: rgba(255,255,255,.16);
}
.split:hover::before, .split.dragging::before { background: var(--accent); }
.panel.stacked .body { flex-direction: column; }
.panel.stacked .split { display: none; }
.panel.stacked .list-col { flex: 1 1 auto; width: auto; }
.panel.stacked .details { flex: 0 0 44%; width: auto; border-left: 0; border-top: 1px solid var(--line); }
.panel.stats-mode .list-col,
.panel.stats-mode .split,
.panel.stats-mode .details { display: none !important; }
.panel.stats-mode .stats { flex: 1 1 auto; width: 100%; }
.row, .srow {
  display: grid; gap: 8px; align-items: center; cursor: pointer;
  transition: background .12s ease;
}
.row { grid-template-columns: 52px minmax(0, 1fr); align-items: start; padding: 8px 12px; border-left: 3px solid transparent; }
.row .method { margin-top: 1px; }
.row:hover, .srow:hover { background: rgba(255,255,255,.045); }
.row.on { background: rgba(232,93,4,.16); border-left-color: var(--c, var(--accent)); }
.row .url, .srow .ep, .hide-row .ep {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px; color: #ddd6ca;
}
.url-cell { min-width: 0; }
.row .meta { display: flex; gap: 10px; align-items: baseline; margin-top: 2px; }
.row .sub {
  display: block; margin-top: 2px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 10.5px; color: var(--muted);
}
.row-hide {
  display: none; margin-top: 3px; height: 20px; padding: 0 8px; border-radius: 999px;
  border: 1px solid rgba(232,93,4,.45); background: rgba(232,93,4,.16); color: #ffc09a;
  font: inherit; font-size: 10.5px; line-height: 1; cursor: pointer;
}
.row:hover .row-hide, .row:focus-within .row-hide { display: inline-flex; align-items: center; }
.hidden-wrap { position: relative; flex: none; }
.hidden-wrap[hidden], .hide-pop[hidden] { display: none !important; }
.hidden-chip {
  appearance: none; height: 26px; padding: 0 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(232,93,4,.5); background: rgba(232,93,4,.22); color: #ffc09a;
  font: inherit; font-size: 12px;
}
.hidden-chip[aria-expanded="true"] { background: rgba(232,93,4,.32); }
.hide-pop {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 4;
  width: 300px; max-height: 240px; overflow: auto; padding: 8px; border-radius: 12px;
  background: var(--surface); border: 1px solid var(--line);
  box-shadow: 0 16px 40px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35);
}
.hide-pop h3 { margin: 2px 6px 8px; font-size: 12px; font-weight: 650; }
.hide-row {
  display: grid; grid-template-columns: 52px minmax(0, 1fr) auto;
  gap: 8px; align-items: center; padding: 4px 6px;
}
.hide-restore {
  appearance: none; height: 24px; padding: 0 8px; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line); background: var(--raised); color: var(--ink);
  font: inherit; font-size: 11px;
}
.hide-note { margin: 6px 6px 2px; color: var(--muted); font-size: 11px; line-height: 1.45; }
.row .st, .row .dur { font-size: 11px; font-variant-numeric: tabular-nums; text-align: left; color: var(--muted); }
.row .st.s2 { color: var(--teal); }
.row .st.s4, .row .st.s5, .row .st.fail { color: #ff8f70; }
.empty { padding: 36px 20px; text-align: center; color: var(--muted); }
.empty strong { display: block; color: var(--ink); font-size: 13px; margin-bottom: 4px; }
.empty p { margin: 0; font-size: 12px; }
.details {
  flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto;
  scroll-padding-top: 84px;
  border-left: 1px solid var(--line); background: var(--sunken);
}
.details > .empty { margin: 48px 16px; }
.urlbar {
  position: sticky; top: 0; z-index: 1; display: flex; flex-direction: column; gap: 6px;
  padding: 10px 12px; background: var(--raised); border-bottom: 1px solid var(--line);
}
.url-line {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; align-items: center;
}
.detail-body { padding: 4px 14px 18px; }
.details .full-url { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 12px; word-break: break-all; color: #eee8de; margin: 0; }
.details .full-url.raw { color: var(--muted); font-size: 10px; }
.url-actions { display: flex; margin: 0; flex: none; }
.res-meta { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 0 0 8px; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.subh { font-size: 11px; color: var(--muted); margin: 8px 0 4px; }
.kv { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 8px; }
.kv td { padding: 3px 0; vertical-align: top; }
.kv td.k { color: var(--muted); padding-right: 12px; white-space: nowrap; }
.kv td.v { word-break: break-all; font-family: "IBM Plex Mono", ui-monospace, monospace; }
.sec { margin-top: 12px; }
.sec-h { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: #cfc8bb; margin-bottom: 6px; font-weight: 650; letter-spacing: .04em; }
.sec-h.subline { margin-top: 10px; }
.sec-toggle {
  appearance: none; border: 0; background: transparent; color: inherit;
  font: inherit; letter-spacing: inherit; font-weight: inherit;
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 6px 2px 2px; margin-left: -2px; border-radius: 6px;
  cursor: pointer; min-width: 0;
  transition: background .12s ease, color .12s ease;
}
.sec-toggle:hover { background: rgba(255,255,255,.07); color: #fff; }
.sec-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.sec-chevron { flex: none; color: var(--muted); transition: transform .14s ease, color .12s ease; }
.sec-toggle:hover .sec-chevron { color: var(--ink); }
.sec-toggle[aria-expanded="false"] .sec-chevron { transform: rotate(-90deg); }
.sec-count { font-size: 10.5px; font-weight: 500; letter-spacing: 0; color: var(--muted); font-variant-numeric: tabular-nums; }
.sec-content[hidden] { display: none !important; }
.sec-actions { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.sec-h .btn, .url-actions .btn { width: auto; height: 26px; padding: 0 8px; font-size: 11px; letter-spacing: 0; font-weight: 500; border: 1px solid var(--line); background: var(--raised); white-space: nowrap; }
.sec-h .btn.btn-expand { width: 26px; padding: 0; }
.sec-h .btn.btn-expand:hover:not(:disabled) { background: rgba(255,255,255,.09); border-color: rgba(232,93,4,.55); color: #fff; }
.url-actions .btn { width: 92px; }
.sec-h .btn:disabled { opacity: .4; cursor: not-allowed; }
.sec-h .btn.copied, .res-modal-copy.copied { color: var(--teal); border-color: rgba(46,196,182,.7); }
.tip-wrap { display: inline-flex; }
.pre {
  background: #0c0e13; border: 1px solid var(--line); border-radius: 8px;
  padding: 8px; font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11px;
  white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; color: #e6e0d6;
}
.pre.res-code { padding: 6px 0; white-space: normal; word-break: normal; line-height: 1.55; }
.pre .meta { color: var(--muted); font-size: 11px; padding: 6px 10px 2px; border-top: 1px dashed var(--line); margin-top: 4px; }
.code-lines { display: flex; flex-direction: column; font-family: "IBM Plex Mono", ui-monospace, monospace; }
.code-lines.wrap { width: 100%; }
.code-lines.nowrap { width: max-content; min-width: 100%; }
.code-row { display: flex; align-items: stretch; }
.code-row.folded-child { display: none; }
.code-row.hit-row { background: rgba(232,93,4,.09); }
.code-ln {
  flex: none; width: 48px; padding: 0 10px 0 8px; text-align: right;
  color: rgba(163,158,147,.38); border-right: 1px solid rgba(255,255,255,.06);
  user-select: none; font-variant-numeric: tabular-nums; font-size: 11.5px;
}
.code-fold {
  flex: none; width: 20px; display: inline-flex; align-items: flex-start; justify-content: center;
  user-select: none;
}
.pre.res-code .code-fold { width: 16px; padding-left: 2px; }
.fold-btn {
  appearance: none; border: 0; background: transparent; color: var(--muted);
  width: 16px; height: 20px; padding: 0; border-radius: 4px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 11px; line-height: 1;
  transition: background .12s ease, color .12s ease;
}
.pre.res-code .fold-btn { width: 14px; height: 17px; font-size: 10px; }
.fold-btn:hover { background: rgba(255,255,255,.1); color: var(--ink); }
.fold-btn:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 0; }
.code-txt { flex: 1 1 auto; min-width: 0; padding: 0 10px 0 4px; color: #e6e0d6; }
.pre.res-code .code-lines:not(.has-fold) .code-txt { padding: 0 10px; }
.code-lines.wrap .code-txt { white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.code-lines.nowrap .code-txt { flex: 1 0 auto; white-space: pre; }
.fold-summary {
  display: none; margin-left: 3px; padding: 0 5px; border-radius: 4px;
  background: rgba(255,255,255,.07); color: var(--muted); cursor: pointer;
  font-size: .92em; user-select: none;
}
.fold-summary:hover { background: rgba(232,93,4,.22); color: #ffc09a; }
.code-row.is-folded .fold-summary { display: inline; }
.j-key { color: var(--teal); }
.j-str { color: #f4a261; }
.j-num { color: #e9c46a; }
.j-bool, .j-null { color: #c77dff; }
.j-punct { color: #9a958b; }
mark.hl { background: rgba(232,93,4,.32); color: #fff3e8; border-radius: 3px; padding: 0 1px; }
mark.hl.active { background: var(--accent); color: #fff; box-shadow: 0 0 0 1px rgba(255,192,154,.5); }
.res-modal-backdrop {
  position: fixed; inset: 0; z-index: 10; pointer-events: auto;
  display: flex; align-items: center; justify-content: center;
  background: rgba(8,10,14,.62); backdrop-filter: blur(4px);
}
.res-modal {
  width: min(880px, calc(100vw - 32px)); height: min(76vh, calc(100vh - 48px)); max-height: 760px;
  display: flex; flex-direction: column; overflow: hidden; outline: none;
  background: var(--surface); color: var(--ink);
  border: 1px solid rgba(255,255,255,.14); border-radius: 16px;
  box-shadow: 0 24px 64px rgba(0,0,0,.65), 0 0 0 1px rgba(0,0,0,.4);
}
.res-modal-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 12px 16px; background: var(--raised); border-bottom: 1px solid var(--line);
}
.res-modal-meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.res-modal-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.res-modal-title-row h2 { margin: 0; font-size: 13.5px; font-weight: 680; letter-spacing: .01em; color: var(--ink); }
.res-modal-stats { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.res-modal-url {
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px; color: var(--muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.res-modal-head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.res-modal-copy {
  width: auto; height: 28px; padding: 0 10px; font-size: 12px; font-weight: 500;
  border-radius: 8px; border: 1px solid rgba(255,255,255,.14);
  background: rgba(255,255,255,.04); color: var(--ink); white-space: nowrap;
}
.res-modal-bar {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 8px 16px; background: var(--surface); border-bottom: 1px solid var(--line);
}
.res-search {
  display: flex; align-items: center; gap: 6px; flex: 1 1 220px; max-width: 360px; min-width: 0;
  height: 30px; padding: 0 8px 0 10px; border-radius: 8px;
  border: 1px solid var(--line); background: var(--sunken);
  transition: border-color .12s ease;
}
.res-search:focus-within { border-color: var(--accent); }
.res-search svg { color: var(--muted); flex: none; }
.res-search input {
  flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink);
  font: inherit; font-size: 12px; outline: none;
}
.res-search input::placeholder { color: #79756c; }
.res-search-count { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.res-search-count.empty { color: #ff8f70; }
.res-search-nav { display: inline-flex; align-items: center; gap: 2px; flex: none; }
.res-search-nav[hidden], .res-search-count[hidden] { display: none !important; }
.res-search-nav button {
  appearance: none; width: 20px; height: 20px; border: 0; border-radius: 5px; background: transparent;
  color: var(--muted); display: inline-flex; align-items: center; justify-content: center;
  padding: 0; cursor: pointer;
}
.res-search-nav button:hover:not(:disabled) { background: rgba(255,255,255,.08); color: var(--ink); }
.res-search-nav button:disabled { opacity: .35; cursor: not-allowed; }
.res-modal-tools { display: flex; align-items: center; gap: 8px; flex: none; flex-wrap: wrap; }
.res-modal-bar .tabs button { height: 24px; padding: 0 10px; font-size: 11.5px; }
.modal-tool-btn, .wrap-btn {
  appearance: none; height: 28px; padding: 0 10px; border-radius: 8px;
  border: 1px solid var(--line); background: transparent; color: var(--muted);
  font: inherit; font-size: 11.5px; display: inline-flex; align-items: center; gap: 5px;
  cursor: pointer; white-space: nowrap;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.modal-tool-btn:hover, .wrap-btn:hover { background: rgba(255,255,255,.06); color: var(--ink); }
.modal-tool-btn:focus-visible, .wrap-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.wrap-btn.on { background: rgba(232,93,4,.18); color: #ffc09a; border-color: rgba(232,93,4,.48); }
.res-modal-body { flex: 1; min-height: 0; overflow: auto; background: #0c0e13; overscroll-behavior: contain; }
.res-modal-body .code-lines { padding: 10px 0; font-size: 12.5px; line-height: 1.65; }
.res-modal-body .code-lines:not(.has-fold) .code-txt { padding: 0 18px 0 16px; }
.res-modal-body .code-lines.has-fold .code-txt { padding: 0 18px 0 4px; }
.res-modal-foot {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 7px 16px; background: var(--raised); border-top: 1px solid var(--line);
  font-size: 11px; color: var(--muted);
}
.res-modal-foot-left { display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; }
.res-modal-warn { color: #ff8f70; }
.res-modal-foot kbd {
  display: inline-block; padding: 0 5px; margin: 0 2px;
  border: 1px solid rgba(255,255,255,.14); border-radius: 4px;
  background: var(--sunken); color: #d9d3c7;
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 10.5px; line-height: 1.5;
}
.reason { font-size: 11px; color: var(--muted); margin: 4px 0 8px; }
.stats { flex: 1; overflow: auto; }
.srow {
  grid-template-columns: 52px minmax(0, 1fr) 36px 132px 40px;
  padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,.04); font-size: 11px;
}
.shead { color: var(--muted); font-size: 10px; letter-spacing: .06em; cursor: default; }
.srow .timing { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
.resize {
  position: absolute; z-index: 6; touch-action: none; user-select: none;
}
.resize[data-edge="top"], .resize[data-edge="bottom"] { left: 12px; right: 12px; height: 6px; cursor: ns-resize; }
.resize[data-edge="top"] { top: 0; }
.resize[data-edge="bottom"] { bottom: 0; }
.resize[data-edge="left"], .resize[data-edge="right"] { top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }
.resize[data-edge="left"] { left: 0; }
.resize[data-edge="right"] { right: 0; }
.resize[data-edge="top-left"], .resize[data-edge="top-right"],
.resize[data-edge="bottom-left"], .resize[data-edge="bottom-right"] {
  width: 12px; height: 12px; z-index: 7;
}
.resize[data-edge="top-left"] { top: 0; left: 0; cursor: nwse-resize; }
.resize[data-edge="top-right"] { top: 0; right: 0; cursor: nesw-resize; }
.resize[data-edge="bottom-left"] { bottom: 0; left: 0; cursor: nesw-resize; }
.resize[data-edge="bottom-right"] { bottom: 0; right: 0; cursor: nwse-resize; }
.resize .line {
  position: absolute; pointer-events: none; border-radius: 1px;
}
.resize[data-edge="top"] .line, .resize[data-edge="bottom"] .line {
  left: 4px; right: 4px; height: 2px; background: #e85d04;
}
.resize[data-edge="top"] .line { top: 1px; }
.resize[data-edge="bottom"] .line { bottom: 1px; }
.resize[data-edge="left"] .line, .resize[data-edge="right"] .line {
  top: 4px; bottom: 4px; width: 2px; background: #e85d04;
}
.resize[data-edge="left"] .line { left: 1px; }
.resize[data-edge="right"] .line { right: 1px; }
.resize[data-edge="top-left"] .line { top: 1px; left: 1px; width: 18px; height: 18px; border-top: 2px solid #e85d04; border-left: 2px solid #e85d04; }
.resize[data-edge="top-right"] .line { top: 1px; right: 1px; width: 18px; height: 18px; border-top: 2px solid #e85d04; border-right: 2px solid #e85d04; }
.resize[data-edge="bottom-left"] .line { bottom: 1px; left: 1px; width: 18px; height: 18px; border-bottom: 2px solid #e85d04; border-left: 2px solid #e85d04; }
.resize[data-edge="bottom-right"] .line { bottom: 1px; right: 1px; width: 18px; height: 18px; border-bottom: 2px solid #e85d04; border-right: 2px solid #e85d04; }
.ctx {
  position: absolute; min-width: 210px; max-width: 340px;
  max-height: min(420px, calc(100vh - 16px)); overflow: auto;
  pointer-events: auto; z-index: 7; border-radius: 12px; padding: 6px;
}
.ctx-h {
  font-size: 11px; color: #d9d3c7; font-weight: 650; padding: 6px 8px 4px;
  font-family: "IBM Plex Mono", ui-monospace, monospace;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.ctx-group + .ctx-group { border-top: 1px solid var(--line); margin-top: 4px; padding-top: 4px; }
.ctx button {
  display: block; width: 100%; text-align: left; appearance: none; border: 0; background: transparent;
  color: var(--ink); font: inherit; font-size: 13px; padding: 7px 8px; border-radius: 8px; cursor: pointer;
}
.ctx button:hover, .ctx button:focus { background: rgba(232,93,4,.18); outline: none; }
.field-columns { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 3; }
.field-column-label {
  position: absolute; z-index: 1; pointer-events: auto; box-sizing: border-box;
  height: 16px; padding: 0 4px; border: 1px solid #f7b887; border-radius: 4px;
  background: #fffaf6; color: #e85d04;
  font: 700 11px/16px ui-monospace, monospace;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  user-select: none;
}
.field-column-label.active { border-color: #e85d04; background: #fff2e6; }
.field-column-highlight {
  position: absolute; border-inline: 1px solid #f97316; background: rgba(249,115,22,.13);
}
.field-column-highlight.header { border-top: 1px solid #f97316; border-radius: 4px 4px 0 0; }
.field-column-status {
  position: absolute; z-index: 4; pointer-events: auto; display: flex; align-items: center; flex-wrap: wrap;
  gap: 3px 10px; padding: 6px 9px; border: 1px solid #f7b887; border-radius: 7px;
  background: #fffaf6; color: #2e211b; box-shadow: 0 5px 16px rgba(51,26,11,.15);
  max-height: calc(100vh - 16px); overflow: auto;
}
.field-column-status .field-path { font-size: 12px; }
.field-column-status .field-request { margin: 0; }
.field-column-status .field-copy { flex: none; }
.field-outline {
  position: absolute; pointer-events: none; z-index: 4;
  border: 1.5px solid #f97316; border-radius: 4px;
}
.field-card {
  position: absolute; z-index: 4; pointer-events: auto; width: min(320px, calc(100vw - 16px));
}
.field-card::before {
  content: ""; position: absolute; width: 10px; height: 10px; left: var(--arrow-x);
  top: 0; transform: translate(-50%, -45%) rotate(45deg);
  background: #fffaf6; border-left: 1px solid #f7b887; border-top: 1px solid #f7b887;
}
.field-card.above::before { top: auto; bottom: 0; transform: translate(-50%, 45%) rotate(225deg); }
.field-card-body {
  position: relative; overflow: auto; overscroll-behavior: contain; padding: 12px; border-radius: 11px;
  background: #fffaf6; color: #2e211b; border: 1px solid #f7b887;
  box-shadow: 0 8px 26px rgba(51,26,11,.2);
}
.field-path, .field-request, .field-value { overflow-wrap: anywhere; font-family: ui-monospace, monospace; }
.field-path { font-size: 14px; font-weight: 700; }
.field-request { display: flex; align-items: start; gap: 6px; margin: 6px 0; color: #644e40; font-size: 11px; }
.field-request .chip { flex: none; }
.field-value { font-size: 12px; }
.field-card-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.field-copy {
  border: 1px solid #f7b887; border-radius: 6px; background: #fff2e6; color: #943b08;
  font: inherit; font-size: 12px; cursor: pointer; padding: 3px 8px;
}
.field-copy:hover { background: #ffe2c9; }
.field-copy:focus-visible { outline: 2px solid #943b08; outline-offset: 1px; }
.field-feedback { color: #674638; font-size: 12px; }
.toast {
  position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%);
  padding: 7px 14px; border-radius: 999px; font-size: 12px; pointer-events: none; z-index: 12;
  border-color: rgba(232,93,4,.7);
}
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: #343844; border-radius: 8px; }
`;

  function ensureHost() {
    if (state.host && state.host.isConnected) return state.host;
    let host = document.querySelector(HOST_TAG);
    if (!host) host = document.createElement(HOST_TAG);
    if (!host.shadowRoot) {
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML =
        "<style>" + CSS + "</style>" +
        '<div class="overlays"></div>' +
        '<div class="field-columns" aria-hidden="true"></div>' +
        '<div class="tooltip" hidden></div>' +
        '<div class="panel" hidden></div>' +
        '<div class="res-modal-backdrop" hidden></div>' +
        '<div class="hint" role="tooltip" hidden></div>' +
        '<div class="ctx" hidden role="menu"></div>' +
        '<div class="toast" hidden></div>';
    }
    const parent = document.documentElement;
    if (parent && host.parentNode !== parent) parent.appendChild(host);
    state.host = host;
    return host;
  }

  function shadow() {
    const h = ensureHost();
    return h.shadowRoot;
  }

  function toast(msg) {
    if (!isTop) return;
    const el = shadow().querySelector(".toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 1600);
  }

  function liveContainers(id) {
    const m = state.mappings.get(id);
    if (!m) return [];
    return m.containers.filter(function (c) {
      return c.el && c.el.isConnected && (c.confidence == null || c.confidence >= 0.5);
    });
  }

  function allRegions() {
    const list = [];
    for (let i = 0; i < state.records.length; i++) {
      const rec = state.records[i];
      const cons = liveContainers(rec.id);
      for (let j = 0; j < cons.length; j++) {
        list.push({ rec: rec, recIndex: i + 1, mapping: cons[j] });
      }
    }
    return list;
  }

  function groupRegionsByElement() {
    const map = new Map();
    const regions = allRegions();
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      if (!map.has(r.mapping.el)) map.set(r.mapping.el, []);
      map.get(r.mapping.el).push(r);
    }
    return map;
  }

  function renderOverlays() {
    const host = ensureHost();
    const ov = host.shadowRoot.querySelector(".overlays");
    if (!state.annotateOn) {
      ov.innerHTML = "";
      return;
    }
    const grouped = groupRegionsByElement();
    const html = [];
    grouped.forEach(function (items, el) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 && rect.height < 2) return;
      const primary = items[0];
      const color = colorFor(primary.rec.id);
      const selected = items.some(function (it) { return it.rec.id === state.selectedId; });
      const topConf = items.reduce(function (m, it) { return Math.max(m, (it.mapping && it.mapping.confidence) || 0); }, 0);
      const badges = items.map(function (it) {
        return '<span class="badge" data-id="' + esc(it.rec.id) + '" style="--c:' + colorFor(it.rec.id) + '">' + it.recIndex + "</span>";
      }).join("");
      const ids = items.map(function (it) { return it.rec.id; }).join(",");
      html.push(
        '<div class="box' + (selected ? " selected" : "") + (topConf && topConf < 0.75 ? " low" : "") + '" data-ids="' + esc(ids) + '" style="--c:' + color +
        ";top:" + rect.top + "px;left:" + rect.left + "px;width:" + rect.width + "px;height:" + rect.height + 'px">' +
        '<div class="badges">' + badges + "</div></div>"
      );
    });
    ov.innerHTML = html.join("");
    syncRegionObservers();
  }

  let regionResizeObserver = null;
  let regionResizeObserved = new Set();

  function syncRegionObservers() {
    if (typeof ResizeObserver !== "function") return;
    if (!regionResizeObserver) {
      regionResizeObserver = new ResizeObserver(function () {
        scheduleOverlaySync();
        scheduleColumns();
      });
    }
    const next = new Set();
    if (state.annotateOn) {
      groupRegionsByElement().forEach(function (_items, el) {
        if (el && el.isConnected) next.add(el);
      });
    }
    for (const header of headerPads.keys()) {
      const root = header.closest(".el-table, table");
      if (root && root.isConnected) next.add(root);
    }
    for (const el of regionResizeObserved) {
      if (!next.has(el)) regionResizeObserver.unobserve(el);
    }
    for (const el of next) {
      if (!regionResizeObserved.has(el)) regionResizeObserver.observe(el);
    }
    regionResizeObserved = next;
  }

  function fieldPathsFor(id) {
    const nums = [];
    const rest = [];
    for (let i = 0; i < state.fieldHits.length; i++) {
      const h = state.fieldHits[i];
      if (h.recordId !== id) continue;
      if (h.numeric && nums.indexOf(h.path) === -1) nums.push(h.path);
      else if (!h.numeric && rest.indexOf(h.path) === -1) rest.push(h.path);
    }
    return nums.concat(rest).slice(0, 8);
  }

  function findFieldHit(el) {
    let n = el;
    let textHit = null;
    for (let depth = 0; n && n.nodeType === 1 && depth < 5; depth++) {
      for (let i = 0; i < state.fieldHits.length; i++) {
        const h = state.fieldHits[i];
        if (h.el !== n) continue;
        if (h.numeric) return h;
        if (!textHit) textHit = h;
      }
      n = n.parentElement;
    }
    return textHit;
  }

  /* -------------------- field display -------------------- */

  const displayHits = new Map();
  const columnViews = new Map();
  const rowHeaderViews = new Map();
  const headerPads = new Map();
  const LABEL_H = 16;
  const LABEL_PAD = 20;
  let fieldHoverSignals = null;
  let columnSignals = null;
  let columnFrame = 0;
  let columnLeaveTimer = 0;
  let activeColumn = null;
  let activeFieldCard = null;

  function viewportRect() {
    const root = document.compatMode === "BackCompat" ? document.body : document.documentElement;
    if (!root) return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    return new DOMRect(0, 0, root.clientWidth, root.clientHeight);
  }

  function rectsIntersect(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function currentFieldValue(hit) {
    if (!hit.el.isConnected) return null;
    if (hit.composite) return compositeNumber(hit.el) === hit.matchedText ? hit.text : null;
    if (hit.node) {
      const text = hit.node.nodeValue.replace(/\s+/g, " ").trim();
      return hit.node.parentElement === hit.el && text === hit.matchedText ? hit.text : null;
    }
    const cell = cellParts(hit.el);
    return cell.text === hit.matchedText && cell.title === hit.matchedTitle ? cell.text : null;
  }

  function fieldAnchor(hit) {
    return hit.el.closest("td, [role=cell], [role=gridcell]") || hit.el;
  }

  function fieldPageElementAt(x, y) {
    return document.elementsFromPoint(x, y).find(function (el) { return !isOurNode(el); });
  }

  function indexTableCells(rows) {
    const cells = new Map();
    let blockedUntil = [];
    let section = null;
    let scanned = 0;
    for (let row = 0; row < rows.length && scanned < MAX_SCAN_NODES; row++) {
      if (rows[row].parentElement !== section) {
        section = rows[row].parentElement;
        blockedUntil = [];
      }
      let column = 0;
      for (const cell of rows[row].cells) {
        if (scanned++ >= MAX_SCAN_NODES) break;
        while (blockedUntil[column] > row) column++;
        if (cell.colSpan === 1) cells.set(cell, { column, row });
        const endRow = cell.rowSpan ? row + cell.rowSpan : Infinity;
        for (let i = column; i < column + cell.colSpan; i++) blockedUntil[i] = endRow;
        column += cell.colSpan;
      }
    }
    return cells;
  }

  function tableHeaders(table) {
    const rows = table?.tHead?.rows;
    const first = table?.rows[0];
    const headerRows = rows || (first?.cells.length && Array.from(first.cells).every(function (cell) {
      return cell.tagName === "TH" && cell.scope !== "row";
    }) ? [first] : []);
    const headers = new Map();
    for (const [cell, slot] of indexTableCells(headerRows)) {
      if (cell.scope !== "row" && cell.tagName === "TH") headers.set(slot.column, cell);
    }
    return headers;
  }

  function bodyRows(table) {
    return Array.from(table.rows).slice(0, MAX_SCAN_NODES).filter(function (row) {
      return Array.from(row.cells).some(function (cell) { return cell.tagName === "TD"; });
    });
  }

  function columnPath(path) {
    return path.replace(/\[\d+\]/g, "[]");
  }

  function headerTextRect(header) {
    try {
      const walker = document.createTreeWalker(header, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      });
      const text = walker.nextNode();
      if (!text) return header.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = range.getBoundingClientRect();
      if (!(box.width || box.height)) return header.getBoundingClientRect();
      const parent = text.parentElement || header;
      const style = getComputedStyle(parent);
      const fontSize = parseFloat(style.fontSize) || 14;
      let width = box.width;
      try {
        const canvas = headerTextRect.canvas || (headerTextRect.canvas = document.createElement("canvas"));
        const ctx = canvas.getContext("2d");
        ctx.font = style.font;
        width = ctx.measureText(text.nodeValue.replace(/\s+/g, " ").trim()).width;
      } catch (_) {}
      const glyphHeight = Math.min(box.height, fontSize * 1.35);
      const mid = (box.top + box.bottom) / 2;
      return new DOMRect(box.left, mid - glyphHeight / 2, Math.min(box.width, width), glyphHeight);
    } catch (_) {}
    return header.getBoundingClientRect();
  }

  function refreshRowHeaders() {
    rowHeaderViews.clear();
    const byTable = new Map();
    for (const [cell, hit] of displayHits) {
      if (cell.tagName !== "TD" || currentFieldValue(hit) === null) continue;
      const table = cell.closest("table");
      if (!table || (table.closest && table.closest(".el-table__fixed, .el-table__fixed-right"))) continue;
      if (table.tHead && tableHeaders(table).size) continue;
      const row = cell.parentElement;
      if (!row) continue;
      const header = Array.from(row.cells || []).find(function (item) {
        return item.tagName === "TH" && item !== cell && item.scope !== "col";
      });
      if (!header) continue;
      if (!byTable.has(table)) byTable.set(table, new Map());
      const headers = byTable.get(table);
      const prev = headers.get(header);
      if (!prev || hit.score > prev.hit.score) {
        headers.set(header, {
          path: hit.path,
          recordId: hit.recordId,
          cell: cell,
          hit: hit,
          byRow: new Map([[0, hit]])
        });
      }
    }
    for (const [table, headers] of byTable) {
      if (!headers.size) continue;
      rowHeaderViews.set(table, { root: table, headers: headers });
    }
  }

  function refreshColumns() {
    columnViews.clear();
    refreshRowHeaders();
    const candidates = new Map();
    for (const [cell, hit] of displayHits) {
      if (cell.tagName !== "TD" || cell.colSpan !== 1 || currentFieldValue(hit) === null) continue;
      const table = cell.closest("table");
      if (!table || table.closest(".el-table__fixed, .el-table__fixed-right")) continue;
      if (!candidates.has(table)) candidates.set(table, []);
      candidates.get(table).push([cell, hit]);
    }

    for (const [table, hits] of candidates) {
      const bodyWrapper = table.closest(".el-table__body-wrapper");
      const wrapper = bodyWrapper?.querySelector("table") === table ? bodyWrapper.closest(".el-table") : null;
      const headerTable = wrapper?.querySelector(".el-table__header-wrapper table") || table;
      const heads = tableHeaders(headerTable);
      if (!heads.size) continue;

      const rows = bodyRows(table);
      const slots = indexTableCells(rows);
      const groups = new Map();
      for (const [cell, hit] of hits) {
        const slot = slots.get(cell);
        if (!slot || !heads.has(slot.column)) continue;
        const path = columnPath(hit.path);
        const key = JSON.stringify([hit.recordId, path]);
        if (!groups.has(slot.column)) groups.set(slot.column, new Map());
        const alternatives = groups.get(slot.column);
        if (!alternatives.has(key)) alternatives.set(key, { path, recordId: hit.recordId, byRow: new Map(), cell });
        alternatives.get(key).byRow.set(slot.row, hit);
      }

      const columns = new Map();
      for (const [index, alternatives] of groups) {
        const options = Array.from(alternatives.values()).sort(function (a, b) { return b.byRow.size - a.byRow.size; });
        const total = options.reduce(function (sum, option) { return sum + option.byRow.size; }, 0);
        if (options[0].byRow.size > total / 2) columns.set(index, options[0]);
      }
      if (!columns.size) continue;

      const root = wrapper || table;
      const fixedPanels = wrapper?.querySelectorAll(":scope > .el-table__fixed, :scope > .el-table__fixed-right") || [];
      const view = { root, table, rows, slots, fixedPanels, heads: new Map(), body: new Map() };
      for (const [index, column] of columns) {
        view.heads.set(heads.get(index), column);
        view.body.set(index, column);
      }
      if (headerTable !== table) columnViews.set(headerTable, view);
      columnViews.set(table, view);

      if (!wrapper) continue;
      const headerNames = new Map();
      for (const [index, header] of heads) {
        const title = cellParts(header).text;
        if (title) headerNames.set(title, headerNames.has(title) ? null : columns.get(index));
      }
      for (const fixed of fixedPanels) {
        const fixedHeader = fixed.querySelector("table:has(thead)");
        const fixedBody = fixed.querySelector("table:has(tbody)");
        if (!fixedHeader || !fixedBody) continue;
        const fixedRows = bodyRows(fixedBody);
        const fixedView = {
          root, table: fixedBody, rows: fixedRows, slots: indexTableCells(fixedRows),
          fixedPanels: [], heads: new Map(), body: new Map()
        };
        for (const [index, header] of tableHeaders(fixedHeader)) {
          const column = headerNames.get(cellParts(header).text);
          if (!column) continue;
          fixedView.heads.set(header, column);
          fixedView.body.set(index, column);
        }
        if (fixedView.heads.size) {
          columnViews.set(fixedHeader, fixedView);
          columnViews.set(fixedBody, fixedView);
        }
      }
    }

    if (activeColumn) {
      const match = activeColumn.anchor.isConnected && columnAt(activeColumn.anchor);
      // Background rematching must not cancel a user's pending pointer leave.
      if (match && !columnLeaveTimer) showColumn(activeColumn.anchor, match);
      else if (!match) closeColumn();
    }
    reserveHeaderRoom();
    scheduleColumns();
  }

  function leafName(path) {
    const parts = String(path || "").split(".");
    for (let i = parts.length - 1; i >= 0; i--) {
      const bare = parts[i].replace(/\[\d*\]/g, "");
      if (bare) return bare;
    }
    return "";
  }

  function restoreHeaderPad(header) {
    const saved = headerPads.get(header);
    if (!saved) return;
    headerPads.delete(header);
    if (!header.isConnected) return;
    header.style.height = saved.height;
    header.style.minHeight = saved.minHeight;
    header.style.paddingBottom = saved.paddingBottom;
    header.style.boxSizing = saved.boxSizing;
  }

  function restoreHeaderPads(keep) {
    let changed = false;
    for (const header of [...headerPads.keys()]) {
      if (keep && keep.has(header)) continue;
      restoreHeaderPad(header);
      changed = true;
    }
    return changed;
  }

  function ensureHeaderPad(header) {
    if (!header || !header.isConnected || headerPads.has(header)) return false;
    const computed = getComputedStyle(header);
    const currentPad = parseFloat(computed.paddingBottom) || 0;
    const currentHeight = header.getBoundingClientRect().height;
    headerPads.set(header, {
      height: header.style.height,
      minHeight: header.style.minHeight,
      paddingBottom: header.style.paddingBottom,
      boxSizing: header.style.boxSizing
    });
    header.style.boxSizing = "border-box";
    header.style.height = "auto";
    header.style.paddingBottom = (currentPad + LABEL_PAD) + "px";
    header.style.minHeight = (currentHeight + LABEL_PAD) + "px";
    return true;
  }

  function labelFitsBeside(header, path) {
    const text = headerTextRect(header);
    const cell = header.getBoundingClientRect();
    const room = cell.right - 4 - (text.right + 6);
    const needed = Math.min(cell.width - 8, leafName(path).length * 6.8 + 10);
    return room >= Math.max(28, Math.min(needed, 72));
  }

  function reserveHeaderRoom() {
    const keep = new Set();
    let added = false;
    for (const view of new Set(columnViews.values())) {
      for (const header of view.heads.keys()) {
        added = ensureHeaderPad(header) || added;
        keep.add(header);
      }
    }
    for (const view of rowHeaderViews.values()) {
      for (const [header, column] of view.headers) {
        if (labelFitsBeside(header, column.path)) continue;
        added = ensureHeaderPad(header) || added;
        keep.add(header);
      }
    }
    const removed = restoreHeaderPads(keep);
    if (added || removed) {
      if (state.annotateOn) renderOverlays();
      scheduleColumns();
    }
    syncRegionObservers();
  }

  function intersectRects(a, b) {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    return new DOMRect(left, top, Math.max(0, Math.min(a.right, b.right) - left),
      Math.max(0, Math.min(a.bottom, b.bottom) - top));
  }

  function fieldClip(el, viewport) {
    let clip = viewport;
    for (let parent = el.parentElement; parent && parent !== document.body && parent !== document.documentElement;
      parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const clipX = style.overflowX !== "visible";
      const clipY = style.overflowY !== "visible";
      if (!clipX && !clipY) continue;
      const rect = parent.getBoundingClientRect();
      clip = intersectRects(clip, new DOMRect(clipX ? rect.left + parent.clientLeft : clip.left,
        clipY ? rect.top + parent.clientTop : clip.top, clipX ? parent.clientWidth : clip.width,
        clipY ? parent.clientHeight : clip.height));
    }
    return clip;
  }

  function putFieldRect(el, rect) {
    Object.assign(el.style, {
      left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px"
    });
  }

  function columnClip(view, el, viewport) {
    const clip = fieldClip(el, viewport);
    let left = clip.left;
    let right = clip.right;
    for (const fixed of view.fixedPanels) {
      const rect = fixed.getBoundingClientRect();
      if (!rectsIntersect(rect, clip)) continue;
      if (fixed.classList.contains("el-table__fixed-right")) right = Math.min(right, rect.left);
      else left = Math.max(left, rect.right);
    }
    return new DOMRect(left, clip.top, Math.max(0, right - left), clip.height);
  }

  function sourceHeaderVisible(path, cloneHeader) {
    for (const view of new Set(columnViews.values())) {
      if (!view.fixedPanels || !view.fixedPanels.length) continue;
      for (const [header, column] of view.heads) {
        if (header === cloneHeader || column.path !== path) continue;
        if (!headerCovered(header, view.fixedPanels)) return true;
      }
    }
    return false;
  }

  function headerCovered(header, fixedPanels) {
    const rect = header.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + Math.min(10, rect.height / 3);
    const target = fieldPageElementAt(x, y);
    if (!target || !header.contains(target)) return true;
    for (let i = 0; i < fixedPanels.length; i++) {
      const panel = fixedPanels[i].getBoundingClientRect();
      if (x >= panel.left && x <= panel.right && y >= panel.top && y <= panel.bottom) return true;
    }
    return false;
  }

  function appendFieldLabel(fragment, header, path, selected, place) {
    const text = headerTextRect(header);
    const cell = header.getBoundingClientRect();
    const table = place.table ? place.table.getBoundingClientRect() : null;
    const leaf = leafName(path);
    let left = text.left;
    let top = cell.bottom - LABEL_H - 2;
    let width = Math.max(12, cell.right - 2 - left);
    if (place.beside) {
      const room = cell.right - 4 - (text.right + 6);
      width = Math.max(12, Math.min(room, leaf.length * 6.8 + 10));
      left = text.right + 6;
      top = text.top + Math.max(0, (text.height - LABEL_H) / 2);
    } else {
      left = Math.max(cell.left + 2, Math.min(text.left, cell.right - 16));
      width = Math.max(12, cell.right - 2 - left);
      top = Math.max(text.bottom + 1, cell.bottom - LABEL_H - 2);
    }
    if (table) {
      if (left < table.left + 1) left = table.left + 1;
      if (left + width > table.right - 1) width = Math.max(12, table.right - 1 - left);
      if (top < table.top) top = table.top;
      if (top + LABEL_H > table.bottom - 1) top = Math.max(table.top, table.bottom - LABEL_H - 1);
    }
    if (left < cell.left + 1) left = cell.left + 1;
    if (left + width > cell.right - 1) width = Math.max(8, cell.right - 1 - left);
    const box = new DOMRect(left, top, width, LABEL_H);
    if (place.placed) {
      for (let i = 0; i < place.placed.length; i++) {
        const prev = place.placed[i];
        const overlapW = Math.min(box.right, prev.right) - Math.max(box.left, prev.left);
        const overlapH = Math.min(box.bottom, prev.bottom) - Math.max(box.top, prev.top);
        if (overlapW > 1 && overlapH > 1) return null;
      }
      place.placed.push(box);
    }
    const label = document.createElement("span");
    label.className = "field-column-label" + (selected ? " active" : "");
    label.dataset.path = path;
    label.textContent = leaf;
    label.title = path;
    label._header = header;
    label.style.left = left + "px";
    label.style.top = top + "px";
    label.style.width = width + "px";
    fragment.append(label);
  }

  function appendColumnHighlight(fragment, rect, part) {
    const highlight = document.createElement("div");
    highlight.className = "field-column-highlight " + part;
    putFieldRect(highlight, rect);
    fragment.append(highlight);
  }

  function drawColumns() {
    columnFrame = 0;
    const viewport = viewportRect();
    const layer = shadow().querySelector(".field-columns");
    const fragment = document.createDocumentFragment();
    const placed = [];
    const selectedColumn = activeColumn?.column;
    for (const view of new Set(columnViews.values())) {
      if (!view.root.isConnected || !rectsIntersect(view.root.getBoundingClientRect(), viewport)) continue;
      if (selectedColumn) {
        const index = Array.from(view.body).find(function (entry) { return entry[1] === selectedColumn; })?.[0];
        const firstRow = view.rows[0];
        const cell = index != null && firstRow && Array.from(firstRow.cells).find(function (td) {
          return view.slots.get(td)?.column === index;
        });
        const sample = cell || (index != null && view.table.contains(selectedColumn.cell) ? selectedColumn.cell : null);
        if (sample) {
          const range = sample.getBoundingClientRect();
          const top = firstRow.getBoundingClientRect().top;
          const bottom = view.rows[view.rows.length - 1].getBoundingClientRect().bottom;
          const bodyRect = intersectRects(new DOMRect(range.left, top, range.width, bottom - top), columnClip(view, sample, viewport));
          if (bodyRect.width && bodyRect.height) appendColumnHighlight(fragment, bodyRect, "body-column");
        }
      }

      const clips = new Map();
      for (const [header, column] of view.heads) {
        if (!header.isConnected) continue;
        const row = header.parentElement;
        if (!clips.has(row)) clips.set(row, columnClip(view, header, viewport));
        const rect = intersectRects(header.getBoundingClientRect(), clips.get(row));
        if (rect.width < 16 || rect.height < 13) continue;
        if (headerCovered(header, view.fixedPanels)) continue;
        if (!view.fixedPanels.length && sourceHeaderVisible(column.path, header)) continue;
        const selected = selectedColumn === column;
        if (selected) appendColumnHighlight(fragment, rect, "header");
        appendFieldLabel(fragment, header, column.path, selected, { beside: false, table: view.root, placed: placed });
      }
    }
    for (const view of rowHeaderViews.values()) {
      if (!view.root.isConnected || !rectsIntersect(view.root.getBoundingClientRect(), viewport)) continue;
      for (const [header, column] of view.headers) {
        if (!header.isConnected || headerCovered(header, [])) continue;
        const text = headerTextRect(header);
        if (text.width < 2 || text.height < 2) continue;
        appendFieldLabel(fragment, header, column.path, selectedColumn === column, {
          beside: labelFitsBeside(header, column.path),
          table: view.root,
          placed: placed
        });
      }
    }
    layer.replaceChildren(fragment);

    if (!activeColumn) return;
    const { status, root } = activeColumn;
    const rect = intersectRects(root.getBoundingClientRect(), fieldClip(root, viewport));
    if (!root.isConnected || !rect.width || !rect.height) {
      closeColumn();
      return;
    }
    status.style.maxWidth = Math.max(0, Math.min(rect.width - 8, viewport.width - 16)) + "px";
    status.style.left = Math.max(8, rect.left + 4) + "px";
    const height = status.offsetHeight;
    const bottom = rect.bottom + 4;
    const top = bottom + height <= viewport.bottom - 8 ? bottom : rect.bottom - height - 4;
    status.style.top = Math.max(8, top) + "px";
  }

  let labelGesture = 0;

  function scheduleColumns() {
    if (labelGesture) {
      scheduleColumns.pending = true;
      return;
    }
    if (columnSignals && !columnFrame) columnFrame = requestAnimationFrame(drawColumns);
  }

  function holdLabelRedraw() {
    labelGesture++;
    clearTimeout(holdLabelRedraw.timer);
    holdLabelRedraw.timer = setTimeout(function () {
      labelGesture = 0;
      if (scheduleColumns.pending) {
        scheduleColumns.pending = false;
        scheduleColumns();
      }
    }, 450);
  }

  function setColumnTracking(on) {
    if (on === !!columnSignals) return;
    if (!on) {
      columnSignals.abort();
      columnSignals = null;
      closeColumn();
      cancelAnimationFrame(columnFrame);
      columnFrame = 0;
      columnViews.clear();
      rowHeaderViews.clear();
      restoreHeaderPads(null);
      shadow().querySelector(".field-columns").replaceChildren();
      if (state.annotateOn) renderOverlays();
      syncRegionObservers();
      return;
    }
    columnSignals = new AbortController();
    const options = { capture: true, passive: true, signal: columnSignals.signal };
    window.addEventListener("scroll", scheduleColumns, options);
    window.addEventListener("resize", scheduleColumns, options);
  }

  function columnAt(cell) {
    const table = cell.closest("table");
    const rowView = table && rowHeaderViews.get(table);
    if (rowView) {
      const headerColumn = rowView.headers.get(cell);
      if (headerColumn) return { root: rowView.root, column: headerColumn, hit: null, value: null };
      for (const column of rowView.headers.values()) {
        const owns = column.cell === cell || column.hit.el === cell || (cell.contains && column.hit.el && cell.contains(column.hit.el));
        if (!owns) continue;
        const value = currentFieldValue(column.hit);
        const matched = value !== null;
        return { root: rowView.root, column: column, hit: matched ? column.hit : null, value: matched ? value : null };
      }
    }
    const view = columnViews.get(table);
    if (!view) return null;
    const header = view.heads.get(cell);
    if (header) return { root: view.root, column: header, hit: null, value: null };
    const slot = view.slots.get(cell);
    const column = slot && view.body.get(slot.column);
    if (!column) return null;
    const hit = column.byRow.get(slot.row);
    const value = hit ? currentFieldValue(hit) : null;
    const matched = value !== null && (fieldAnchor(hit) === cell || cellParts(cell).text === cellParts(fieldAnchor(hit)).text);
    return { root: view.root, column, hit: matched ? hit : null, value: matched ? value : null };
  }

  function keepColumnOpen() {
    clearTimeout(columnLeaveTimer);
    columnLeaveTimer = 0;
  }

  function closeColumn() {
    keepColumnOpen();
    if (!activeColumn) return;
    activeColumn.status.remove();
    activeColumn = null;
    scheduleColumns();
  }

  function scheduleColumnClose() {
    if (activeColumn && !columnLeaveTimer) columnLeaveTimer = setTimeout(closeColumn, 250);
  }

  function showColumn(anchor, match = columnAt(anchor)) {
    if (!match) {
      scheduleColumnClose();
      return;
    }
    keepColumnOpen();
    const path = match.hit?.path || match.column.path;
    if (activeColumn?.anchor === anchor && activeColumn.path === path &&
      activeColumn.column.recordId === match.column.recordId && activeColumn.value === match.value) {
      Object.assign(activeColumn, match);
      return;
    }

    closeColumn();
    closeFieldCard();
    hideTooltip();
    const record = state.records.find(function (item) { return item.id === match.column.recordId; });
    if (!record) return;
    const status = document.createElement("div");
    status.className = "field-column-status";
    const method = record.method || "GET";
    status.innerHTML = '<code class="field-path">' + esc(path) + '</code>' +
      '<span class="field-request"><span class="chip ' + esc(method.toLowerCase()) + '">' +
      esc(method) + '</span><span>' + esc(urlPath(record.url)) + '</span></span>' +
      (match.hit ? '<span class="field-value">= ' + esc(JSON.stringify(match.value)) + '</span>' +
        '<button type="button" class="field-copy" data-copy="path">复制字段路径</button>' +
        '<button type="button" class="field-copy" data-copy="name">复制字段名</button>' +
        '<span class="field-feedback" role="status"></span>' : "");
    status.addEventListener("pointerenter", keepColumnOpen);
    status.addEventListener("pointerleave", scheduleColumnClose);
    shieldFieldControls(status);
    if (match.hit) {
      status.querySelectorAll(".field-copy").forEach(function (button) {
        button.addEventListener("click", async function () {
          const nameOnly = button.getAttribute("data-copy") === "name";
          const text = nameOnly ? leafName(path) : path;
          const copied = await writeFieldPath(text);
          if (activeColumn?.status !== status) return;
          status.querySelector(".field-feedback").textContent = copied ? (nameOnly ? "已复制字段名" : "已复制字段路径") : "复制失败";
          if (copied) toast(nameOnly ? "已复制字段名" : "已复制字段路径");
          scheduleColumns();
        });
      });
    }
    activeColumn = { ...match, anchor, path, status };
    shadow().append(status);
    scheduleColumns();
  }

  function refreshFieldDisplay() {
    if (state.fieldMode === "off") return;
    const recordIds = new Set(state.records.map(function (record) { return record.id; }));
    displayHits.clear();
    for (const hit of state.fieldHits) {
      if (!hit.el.isConnected || !recordIds.has(hit.recordId)) continue;
      const anchor = fieldAnchor(hit);
      const best = displayHits.get(anchor);
      if (!best || hit.score > best.score) displayHits.set(anchor, hit);
    }

    if (state.fieldMode === "column") refreshColumns();

    if (activeFieldCard) {
      const hit = displayHits.get(activeFieldCard.anchor);
      if (!hit || hit.path !== activeFieldCard.hit.path || hit.recordId !== activeFieldCard.hit.recordId ||
        currentFieldValue(hit) !== activeFieldCard.value) closeFieldCard();
      else scheduleFieldCardPosition();
    }
  }

  function closeFieldCard() {
    const card = activeFieldCard;
    if (!card) return;
    activeFieldCard = null;
    clearTimeout(card.closeTimer);
    cancelAnimationFrame(card.positionFrame);
    card.signals.abort();
    card.observer.disconnect();
    card.el.remove();
    card.outline.remove();
  }

  function scheduleFieldCardClose() {
    const card = activeFieldCard;
    if (!card || card.closeTimer) return;
    card.closeTimer = setTimeout(closeFieldCard, 250);
  }

  function keepFieldCardOpen() {
    if (!activeFieldCard) return;
    clearTimeout(activeFieldCard.closeTimer);
    activeFieldCard.closeTimer = 0;
  }

  function scheduleFieldCardPosition() {
    const card = activeFieldCard;
    if (!card || card.positionFrame) return;
    card.positionFrame = requestAnimationFrame(function () {
      card.positionFrame = 0;
      positionFieldCard(card);
    });
  }

  function positionFieldCard(card) {
    const rect = card.anchor.getBoundingClientRect();
    const viewport = viewportRect();
    if (!card.anchor.isConnected || !rectsIntersect(rect, viewport)) {
      closeFieldCard();
      return;
    }

    const margin = 8;
    const gap = 9;
    const width = card.el.offsetWidth;
    const centerX = (Math.max(0, rect.left) + Math.min(viewport.right, rect.right)) / 2;
    const left = Math.max(margin, Math.min(centerX - width / 2, viewport.right - width - margin));
    const below = viewport.bottom - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const naturalHeight = card.body.scrollHeight + 2;
    const flip = below < naturalHeight && above > below;
    const available = flip ? above : below;
    card.body.style.maxHeight = Math.max(0, available >= 48 ? available : viewport.height - margin * 2) + "px";
    const height = card.el.offsetHeight;
    const top = flip ? rect.top - gap - height : rect.bottom + gap;
    card.el.classList.toggle("above", flip);
    card.el.style.left = left + "px";
    card.el.style.top = Math.max(margin, Math.min(top, viewport.bottom - height - margin)) + "px";
    card.el.style.setProperty("--arrow-x", Math.max(12, Math.min(width - 12, centerX - left)) + "px");
    Object.assign(card.outline.style, {
      left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px"
    });
  }

  function writeFieldPathSync(path) {
    let copied = false;
    function onCopy(event) {
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", path);
      event.preventDefault();
      event.stopImmediatePropagation();
      copied = true;
    }
    document.addEventListener("copy", onCopy, true);
    const area = document.createElement("textarea");
    area.value = path;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
    document.documentElement.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    try { copied = document.execCommand("copy") || copied; }
    catch (_) {}
    area.remove();
    document.removeEventListener("copy", onCopy, true);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(path).then(function () {}, function () {});
    }
    return copied;
  }

  let labelClick = null;
  let labelCopiedAt = { leaf: "", time: 0 };

  function labelElements() {
    const root = state.host && state.host.shadowRoot;
    return root ? root.querySelectorAll(".field-column-label") : [];
  }

  function labelAtPoint(x, y) {
    const labels = labelElements();
    for (let i = labels.length - 1; i >= 0; i--) {
      const rect = labels[i].getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return labels[i];
    }
    const root = state.host && state.host.shadowRoot;
    if (root && typeof root.elementFromPoint === "function") {
      const inner = root.elementFromPoint(x, y);
      const label = inner && inner.closest && inner.closest(".field-column-label");
      if (label) return label;
    }
    return null;
  }

  function labelFromEvent(e) {
    const fromPath = eventFieldLabel(e);
    if (fromPath) return fromPath;
    if (e.clientX == null || e.clientY == null) return null;
    return labelAtPoint(e.clientX, e.clientY);
  }

  function copyColumnLeaf(label) {
    const path = label && (label.dataset.path || label.title) || "";
    const leaf = leafName(path);
    if (!leaf) return;
    const now = Date.now();
    if (labelCopiedAt.leaf === leaf && now - labelCopiedAt.time < 400) return;
    labelCopiedAt = { leaf: leaf, time: now };
    const copied = writeFieldPathSync(leaf);
    toast(copied ? "已复制字段名" : "复制失败");
    const selection = window.getSelection && window.getSelection();
    if (selection && selection.removeAllRanges) selection.removeAllRanges();
  }

  function noteLabelClick(e, label) {
    const now = Date.now();
    const leaf = leafName(label.dataset.path || label.title || "");
    const prev = labelClick;
    const repeat = prev && prev.leaf === leaf && now - prev.time < 500 &&
      Math.abs(e.clientX - prev.x) < 12 && Math.abs(e.clientY - prev.y) < 12;
    if (repeat || e.detail >= 2) {
      e.preventDefault();
      copyColumnLeaf(label);
      labelClick = null;
      return;
    }
    labelClick = { leaf: leaf, time: now, x: e.clientX, y: e.clientY };
  }

  async function writeFieldPath(path) {
    try {
      await navigator.clipboard.writeText(path);
      return true;
    } catch (_) {
      let copied = false;
      function onCopy(event) {
        if (!event.clipboardData) return;
        event.clipboardData.setData("text/plain", path);
        event.preventDefault();
        event.stopImmediatePropagation();
        copied = true;
      }
      document.addEventListener("copy", onCopy, true);
      try { return document.execCommand("copy") && copied; }
      catch (_) { return false; }
      finally { document.removeEventListener("copy", onCopy, true); }
    }
  }

  function shieldFieldControls(el) {
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu"]) {
      el.addEventListener(type, function (event) {
        event.stopPropagation();
        if (type === "mousedown" || type === "contextmenu") event.preventDefault();
      });
    }
  }

  function openFieldCard(anchor, hit, value) {
    if (activeFieldCard?.anchor === anchor && activeFieldCard.hit.path === hit.path &&
      activeFieldCard.hit.recordId === hit.recordId && activeFieldCard.value === value) {
      keepFieldCardOpen();
      return;
    }
    closeFieldCard();
    const record = state.records.find(function (r) { return r.id === hit.recordId; });
    if (!record) return;

    hideTooltip();
    const el = document.createElement("div");
    el.className = "field-card";
    const method = record.method || "GET";
    el.innerHTML = '<div class="field-card-body"><div class="field-path">' + esc(hit.path) + '</div>' +
      '<div class="field-request"><span class="chip ' + esc(method.toLowerCase()) + '">' + esc(method) +
      '</span><span>' + esc(urlPath(record.url)) + '</span></div>' +
      '<div class="field-value">= ' + esc(JSON.stringify(value)) + '</div>' +
      '<div class="field-card-actions"><button type="button" class="field-copy" data-copy="path">复制字段路径</button>' +
      '<button type="button" class="field-copy" data-copy="name">复制字段名</button>' +
      '<span class="field-feedback" role="status"></span></div></div>';
    const outline = document.createElement("div");
    outline.className = "field-outline";
    outline.setAttribute("aria-hidden", "true");
    const signals = new AbortController();
    const observer = new IntersectionObserver(function (entries) {
      if (activeFieldCard === card && !entries[0].isIntersecting) closeFieldCard();
    });
    const card = { el, outline, anchor, hit, value, signals, observer, body: el.firstElementChild, closeTimer: 0, positionFrame: 0 };
    activeFieldCard = card;

    el.addEventListener("pointerenter", keepFieldCardOpen);
    el.addEventListener("pointerleave", scheduleFieldCardClose);
    shieldFieldControls(el);
    el.querySelectorAll(".field-copy").forEach(function (button) {
      button.addEventListener("click", async function () {
        const nameOnly = button.getAttribute("data-copy") === "name";
        const text = nameOnly ? leafName(hit.path) : hit.path;
        const copied = await writeFieldPath(text);
        if (activeFieldCard !== card) return;
        el.querySelector(".field-feedback").textContent = copied ? (nameOnly ? "已复制字段名" : "已复制字段路径") : "复制失败";
        if (copied) toast(nameOnly ? "已复制字段名" : "已复制字段路径");
        scheduleFieldCardPosition();
      });
    });
    const options = { capture: true, passive: true, signal: signals.signal };
    window.addEventListener("scroll", scheduleFieldCardPosition, options);
    window.addEventListener("resize", scheduleFieldCardPosition, options);
    shadow().append(outline, el);
    observer.observe(anchor);
    positionFieldCard(card);
  }

  function setFieldHoverTracking(on) {
    if (on === !!fieldHoverSignals) return;
    if (!on) {
      fieldHoverSignals.abort();
      fieldHoverSignals = null;
      return;
    }

    fieldHoverSignals = new AbortController();
    const options = { capture: true, passive: true, signal: fieldHoverSignals.signal };
    let lastX = null;
    let lastY = null;
    function trackFieldPointer(e) {
      if (e.type === "pointerover" && e.clientX === lastX && e.clientY === lastY) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (!displayHits.size || e.pointerType === "touch") return;
      if (pathHasClass(e, "field-card")) {
        keepFieldCardOpen();
        return;
      }
      if (pathHasClass(e, "field-column-status")) {
        keepColumnOpen();
        return;
      }
      const fieldLabel = eventFieldLabel(e);
      if (fieldLabel && fieldLabel._header) {
        scheduleFieldCardClose();
        showColumn(fieldLabel._header);
        return;
      }
      const box = state.annotateOn && boxFromEvent(e);
      if (box && pathHasClass(e, "badge")) {
        scheduleFieldCardClose();
        scheduleColumnClose();
        return;
      }
      let node = box ? fieldPageElementAt(e.clientX, e.clientY) : e.target;
      if (state.fieldMode === "column" && !isOurNode(node)) {
        const cell = node?.closest?.("td, th");
        if (cell) {
          scheduleFieldCardClose();
          showColumn(cell);
          return;
        }
      }
      scheduleColumnClose();
      while (node && !isOurNode(node)) {
        const hit = displayHits.get(node);
        if (hit) {
          const value = currentFieldValue(hit);
          if (value !== null && isVisible(node)) {
            openFieldCard(node, hit, value);
            return;
          }
        }
        node = node.parentElement;
      }
      scheduleFieldCardClose();
    }
    document.addEventListener("pointerover", trackFieldPointer, options);
    document.addEventListener("pointermove", trackFieldPointer, options);
    document.addEventListener("pointerout", function (e) {
      if (!e.relatedTarget) {
        scheduleFieldCardClose();
        scheduleColumnClose();
      }
    }, options);
    window.addEventListener("blur", function () {
      closeFieldCard();
      closeColumn();
    }, options);
  }

  function hideTooltip() {
    const t = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".tooltip");
    if (t) t.hidden = true;
  }

  function showTooltip(id, x, y) {
    const rec = state.records.find(function (r) { return r.id === id; });
    if (!rec) return;
    const m = state.mappings.get(id);
    const reason = m && m.reason === "data" ? "数据匹配" : m && m.reason === "timing" ? "时序关联" : "未匹配区域";
    const conf = m && m.confidence ? Math.round(m.confidence * 100) + "%" : "—";
    const paths = fieldPathsFor(id);
    const el = shadow().querySelector(".tooltip");
    el.innerHTML =
      '<div class="row"><span class="chip ' + esc((rec.method || "").toLowerCase()) + '">' + esc(rec.method) +
      '</span><span class="chip ' + statusClass(rec.status, rec.error) + '">' +
      esc(rec.error && !rec.status ? "ERR" : String(rec.status)) + "</span>" +
      "<span>" + esc(String(rec.duration || 0)) + " ms</span></div>" +
      '<div class="path">' + esc(urlPath(rec.url)) + "</div>" +
      '<div class="meta">' + reason + " · 置信度 " + conf + (rec.initiator ? " · " + rec.initiator : "") + "</div>" +
      (paths.length ? '<div class="meta">字段 ' + esc(paths.join("、")) + "</div>" : "");
    el.hidden = false;
    const left = Math.min(x + 12, window.innerWidth - 328);
    const top = Math.min(y + 12, window.innerHeight - 120);
    el.style.left = Math.max(8, left) + "px";
    el.style.top = Math.max(8, top) + "px";
  }

  function selectRequest(id, scroll) {
    state.selectedId = id;
    state.view = "list";
    if (isTop) {
      state.panelOpen = true;
      renderPanel(true);
    }
    if (state.annotateOn) renderOverlays();
    if (scroll) {
      const cons = liveContainers(id);
      if (cons.length && cons[0].el.scrollIntoView) {
        try { cons[0].el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
      }
    }
    updateDebug();
  }

  function locusUiEvent(e) {
    return ["panel", "res-modal-backdrop", "ctx", "tooltip", "hint", "field-card", "field-column-status", "resize"].some(function (name) {
      return pathHasClass(e, name);
    });
  }

  function bindOverlayEvents() {
    const sh = shadow();
    const ov = sh.querySelector(".overlays");
    if (ov._bound) return;
    ov._bound = true;
    document.addEventListener("pointermove", function (e) {
      if (!state.annotateOn) return;
      const hit = locusUiEvent(e) ? null : overlayHitAt(e.clientX, e.clientY);
      const boxes = ov.querySelectorAll(".box");
      for (let i = 0; i < boxes.length; i++) boxes[i].classList.toggle("hot", !!(hit && boxes[i] === hit.box));
      if (!hit || !hit.id || ((activeFieldCard || activeColumn) && !hit.badge)) {
        if (!hit) hideTooltip();
        return;
      }
      showTooltip(hit.id, e.clientX, e.clientY);
    }, true);
    function claimLabelEvent(e) {
      const label = labelFromEvent(e);
      if (!label) return null;
      holdLabelRedraw();
      e.stopImmediatePropagation();
      return label;
    }
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      document.addEventListener(type, function (e) {
        if (e.button !== 0) return;
        const label = claimLabelEvent(e);
        if (!label) return;
        if ((type === "mousedown" || type === "pointerdown") && e.detail >= 2) e.preventDefault();
      }, true);
    }
    document.addEventListener("click", function (e) {
      if (e.button !== 0) return;
      const label = claimLabelEvent(e);
      if (!label) return;
      noteLabelClick(e, label);
    }, true);
    document.addEventListener("mousedown", function (e) {
      if (e.button !== 0 || e.detail < 2 || locusUiEvent(e) || labelFromEvent(e)) return;
      if (!overlayHitAt(e.clientX, e.clientY)) return;
      const el = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
      if (!el || !el.style) return;
      const previous = el.style.userSelect;
      el.style.userSelect = "none";
      requestAnimationFrame(function () { el.style.userSelect = previous; });
    }, true);
    document.addEventListener("dblclick", function (e) {
      const fieldLabel = labelFromEvent(e);
      if (fieldLabel) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const selection = window.getSelection && window.getSelection();
        if (selection && selection.removeAllRanges) selection.removeAllRanges();
        copyColumnLeaf(fieldLabel);
        return;
      }
      if (e.button !== 0 || locusUiEvent(e)) return;
      const hit = overlayHitAt(e.clientX, e.clientY);
      if (!hit || !hit.id) return;
      e.preventDefault();
      e.stopPropagation();
      const selection = window.getSelection && window.getSelection();
      if (selection && selection.removeAllRanges) selection.removeAllRanges();
      selectRequest(hit.id, false);
    }, true);
  }

  let posRaf = 0;
  function scheduleOverlaySync() {
    hideCtx();
    if (posRaf) return;
    posRaf = requestAnimationFrame(function () {
      posRaf = 0;
      if (state.annotateOn) renderOverlays();
    });
  }

  function bindWindowSignals() {
    if (bindWindowSignals.done) return;
    bindWindowSignals.done = true;
    window.addEventListener("scroll", scheduleOverlaySync, true);
    window.addEventListener("resize", scheduleOverlaySync, true);
  }

  /* -------------------- panel -------------------- */

  function minDurationMs() {
    const n = Number(state.filters.minDuration);
    if (!isFinite(n) || n <= 0) return 0;
    return n;
  }

  function setMinDuration(ms) {
    const n = Number(ms);
    state.filters.minDuration = isFinite(n) && n > 0 ? n : 0;
    try {
      chrome.storage.local.set({ minDurationMs: state.filters.minDuration }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
    if (isTop && state.panelOpen) renderPanel(false);
    updateDebug();
  }

  function passesDuration(record) {
    const min = minDurationMs();
    if (!min) return true;
    if (!record || record.pending) return false;
    const duration = Number(record.duration);
    if (!isFinite(duration)) return false;
    return duration > min;
  }

  let searchTimer = null;
  let hiddenWriteSeq = 0;

  function queryText() {
    return (state.filters.q || "").trim().toLowerCase();
  }

  function cheapSearchBlob(rec) {
    return ((rec.method || "") + " " + (rec.url || "") + " " + (rec.requestBody || "") + " " + (rec.status || "")).toLowerCase();
  }

  function fieldLeaf(path) {
    const clean = String(path || "").replace(/\[\d+\]/g, "");
    const parts = clean.split(".").filter(Boolean);
    const leaf = parts.length ? parts[parts.length - 1] : "";
    if (!leaf || leaf === "text" || leaf === "value") return "";
    return leaf;
  }

  function responseSearchHit(rec, q) {
    if (!rec || !q) return null;
    if (rec._searchQ === q && Object.prototype.hasOwnProperty.call(rec, "_searchHit")) return rec._searchHit;
    let hit = null;
    const fields = ensureFields(rec);
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      const text = String(field.text == null ? "" : field.text);
      const path = String(field.path || "");
      if (text.toLowerCase().indexOf(q) !== -1 || path.toLowerCase().indexOf(q) !== -1) {
        hit = { path: path, text: text, leaf: fieldLeaf(path), raw: false };
        break;
      }
    }
    if (!hit) {
      const body = rec.responseBody == null ? "" : String(rec.responseBody);
      if (body.toLowerCase().indexOf(q) !== -1) hit = { path: "", text: "", leaf: "", raw: true };
    }
    rec._searchQ = q;
    rec._searchHit = hit;
    return hit;
  }

  function responseHintFor(rec) {
    const q = queryText();
    if (!q || !rec) return null;
    if (cheapSearchBlob(rec).indexOf(q) !== -1) return null;
    return responseSearchHit(rec, q);
  }

  function searchSnippet(text, q) {
    const raw = String(text || "");
    if (raw.length <= 28) return raw;
    const at = raw.toLowerCase().indexOf(q);
    if (at < 0) return raw.slice(0, 28) + "…";
    const start = Math.max(0, at - 8);
    const end = Math.min(raw.length, at + q.length + 10);
    return (start ? "…" : "") + raw.slice(start, end) + (end < raw.length ? "…" : "");
  }

  function markQuery(text, q) {
    const raw = String(text || "");
    const at = raw.toLowerCase().indexOf(q);
    if (at < 0) return esc(raw);
    return esc(raw.slice(0, at)) + '<mark class="hl">' + esc(raw.slice(at, at + q.length)) + "</mark>" + esc(raw.slice(at + q.length));
  }

  function searchSubHtml(rec) {
    const hit = responseHintFor(rec);
    if (!hit) return "";
    const q = queryText();
    if (hit.text && hit.text.toLowerCase().indexOf(q) !== -1 && hit.leaf) {
      return '<span class="sub">' + esc(hit.leaf) + " · " + markQuery(searchSnippet(hit.text, q), q) + "</span>";
    }
    if (hit.leaf) return '<span class="sub">' + esc(hit.leaf) + "</span>";
    if (hit.path) return '<span class="sub">' + esc(hit.path) + "</span>";
    return '<span class="sub">响应正文</span>';
  }

  function searchReasonHtml(rec) {
    const hit = responseHintFor(rec);
    if (!hit) return "";
    if (hit.path) return '<div class="reason">命中响应字段 ' + esc(hit.path) + "</div>";
    return '<div class="reason">命中响应正文</div>';
  }

  function endpointKey(rec) {
    if (!rec) return "";
    return (rec.method || "GET").toUpperCase() + " " + normalizeEndpoint(rec.url || "");
  }

  function splitEndpointKey(key) {
    const text = String(key || "");
    const space = text.indexOf(" ");
    const method = space === -1 ? text : text.slice(0, space);
    const endpoint = space === -1 ? "" : text.slice(space + 1);
    let path = endpoint;
    try { path = new URL(endpoint).pathname || endpoint; } catch (_) {}
    return { method: method || "GET", path: path || endpoint, endpoint: endpoint };
  }

  function isHiddenRecord(rec) {
    const key = endpointKey(rec);
    return !!key && state.hiddenEndpoints.indexOf(key) !== -1;
  }

  function normalizeHiddenList(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      if (typeof list[i] !== "string" || !list[i] || seen.has(list[i])) continue;
      seen.add(list[i]);
      out.push(list[i]);
    }
    return out;
  }

  function sameHidden(list) {
    if (list.length !== state.hiddenEndpoints.length) return false;
    for (let i = 0; i < list.length; i++) if (list[i] !== state.hiddenEndpoints[i]) return false;
    return true;
  }

  function persistHidden() {
    hiddenWriteSeq++;
    try {
      chrome.storage.local.set({ hiddenEndpoints: state.hiddenEndpoints.slice() }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  }

  function forgetHiddenRecords() {
    const hidden = new Set(state.hiddenEndpoints);
    const dropped = [];
    const kept = [];
    for (let i = 0; i < state.records.length; i++) {
      const rec = state.records[i];
      if (hidden.has(endpointKey(rec))) dropped.push(rec.id);
      else kept.push(rec);
    }
    if (!dropped.length) return false;
    state.records = kept;
    if (state.selectedId && dropped.indexOf(state.selectedId) !== -1) state.selectedId = null;
    try {
      chrome.runtime.sendMessage({ type: "drop-records", ids: dropped }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
    try {
      rematchRecords();
      renderOverlays();
      refreshFieldDisplay();
    } catch (_) {}
    return true;
  }

  function applyHiddenList(list) {
    const next = normalizeHiddenList(list);
    if (sameHidden(next)) return;
    state.hiddenEndpoints = next;
    if (!next.length) state.hiddenOpen = false;
    forgetHiddenRecords();
    if (isTop && state.panelOpen) renderPanel(false);
    updateDebug();
  }

  function hideEndpoint(rec) {
    const key = endpointKey(rec);
    if (!key || state.hiddenEndpoints.indexOf(key) !== -1) return;
    state.hiddenEndpoints.push(key);
    state.hiddenOpen = false;
    persistHidden();
    forgetHiddenRecords();
    if (isTop && state.panelOpen) renderPanel(false);
    const part = splitEndpointKey(key);
    toast("已隐藏 " + part.method + " " + part.path);
    updateDebug();
  }

  function restoreEndpoint(key) {
    const idx = state.hiddenEndpoints.indexOf(key);
    if (idx < 0) return;
    state.hiddenEndpoints.splice(idx, 1);
    if (!state.hiddenEndpoints.length) state.hiddenOpen = false;
    persistHidden();
    if (isTop && state.panelOpen) renderPanel(false);
    toast("已恢复，之后的请求会重新出现");
    updateDebug();
  }

  function hiddenPopHtml() {
    const rows = state.hiddenEndpoints.map(function (key) {
      const part = splitEndpointKey(key);
      return '<div class="hide-row">' +
        '<span class="chip ' + esc(part.method.toLowerCase()) + '">' + esc(part.method) + "</span>" +
        '<span class="ep" title="' + esc(part.endpoint) + '">' + esc(part.path) + "</span>" +
        '<button type="button" class="hide-restore" data-act="restore-endpoint" data-key="' + esc(key) + '">恢复</button>' +
        "</div>";
    }).join("");
    return "<h3>已隐藏的接口</h3>" + rows +
      '<p class="hide-note">隐藏后不再进入列表，也不占用每页 500 条。恢复后只显示之后的新请求。</p>';
  }

  function syncHiddenControl(panel) {
    const wrap = panel.querySelector("[data-role=hidden-wrap]");
    if (!wrap) return;
    const count = state.hiddenEndpoints.length;
    wrap.hidden = count === 0;
    if (!count) state.hiddenOpen = false;
    const chip = wrap.querySelector("[data-act=toggle-hidden]");
    if (chip) {
      chip.textContent = "已隐藏 " + count;
      chip.setAttribute("aria-expanded", state.hiddenOpen ? "true" : "false");
    }
    const pop = wrap.querySelector("[data-role=hidden-pop]");
    if (!pop) return;
    pop.hidden = !state.hiddenOpen || !count;
    if (!pop.hidden) pop.innerHTML = hiddenPopHtml();
  }

  function loadHiddenEndpoints() {
    try {
      const seq = hiddenWriteSeq;
      chrome.storage.local.get("hiddenEndpoints", function (data) {
        void chrome.runtime.lastError;
        if (seq !== hiddenWriteSeq) return;
        applyHiddenList(data && data.hiddenEndpoints);
      });
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== "local" || !changes.hiddenEndpoints) return;
        applyHiddenList(changes.hiddenEndpoints.newValue);
      });
    } catch (_) {}
  }

  function filteredRecords() {
    const q = queryText();
    const method = state.filters.method;
    const status = state.filters.status;
    return state.records.filter(function (r) {
      if (method && r.method !== method) return false;
      const sc = statusClass(r.status, r.error);
      if (status === "2xx" && sc !== "s2") return false;
      if (status === "3xx" && sc !== "s3") return false;
      if (status === "4xx" && sc !== "s4") return false;
      if (status === "5xx" && sc !== "s5") return false;
      if (status === "fail" && sc !== "fail" && sc !== "s4" && sc !== "s5") return false;
      if (!passesDuration(r)) return false;
      if (!q) return true;
      if (cheapSearchBlob(r).indexOf(q) !== -1) return true;
      return !!responseSearchHit(r, q);
    }).slice().reverse();
  }

  function groupStats(recs) {
    const map = new Map();
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      const endpoint = normalizeEndpoint(r.url);
      const key = (r.method || "GET") + " " + endpoint;
      if (!map.has(key)) {
        map.set(key, { key: key, method: r.method, endpoint: endpoint, count: 0, total: 0, max: 0, errors: 0 });
      }
      const g = map.get(key);
      g.count++;
      g.total += r.duration || 0;
      g.max = Math.max(g.max, r.duration || 0);
      if (r.error || r.status >= 400 || !r.status) g.errors++;
    }
    return [...map.values()].sort(function (a, b) { return b.count - a.count; });
  }

  function expandIconSvg() {
    return '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  }

  function expandButton(id, enabled) {
    if (!enabled) {
      return '<span class="tip-wrap" tabindex="0" data-tip="无响应结果">' +
        '<button type="button" class="btn btn-expand" data-act="expand-result" data-id="' + esc(id) + '" disabled aria-label="放大查看">' + expandIconSvg() + "</button>" +
        "</span>";
    }
    return '<button type="button" class="btn btn-expand" data-act="expand-result" data-id="' + esc(id) + '" data-tip="放大查看" aria-label="放大查看">' + expandIconSvg() + "</button>";
  }

  function renderResponsePreview(rec) {
    const viewApi = globalThis.LocusResponseView;
    const body = rec && rec.responseBody;
    if (!viewApi) {
      const text = formatResponseBody(rec);
      if (!text) return '<div class="empty">（空）</div>';
      return '<div class="pre">' + esc(text) + (rec.responseBodyTruncated ? '<div class="meta">…已截断（超过 200KB）</div>' : "") + "</div>";
    }
    const info = viewApi.analyze(body);
    if (info.isEmpty) return '<div class="empty">（空）</div>';
    const model = info.isJson ? viewApi.buildJsonLines(info.parsed) : viewApi.buildPlainLines(info.rawText);
    const enableFold = info.isJson && model.foldCount > 0;
    const rendered = viewApi.renderLinesHtml(model, {
      showLineNumbers: false,
      enableFold: enableFold,
      query: (state.filters.q || "").trim()
    });
    return '<div class="pre res-code" data-response-body="1">' +
      '<div class="code-lines wrap' + (enableFold ? " has-fold" : "") + '">' + rendered.html + "</div>" +
      (rec.responseBodyTruncated ? '<div class="meta">…已截断（超过 200KB）</div>' : "") +
      "</div>";
  }

  function applyFoldStateToContainer(container, foldedIds) {
    if (!container) return;
    const rows = container.querySelectorAll(".code-row");
    const hasFolded = foldedIds && foldedIds.size > 0;
    const foldedList = hasFolded ? Array.from(foldedIds) : null;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const fidAttr = row.dataset.foldId;
      if (fidAttr) {
        const fid = Number(fidAttr);
        const folded = !!(hasFolded && foldedIds.has(fid));
        row.classList.toggle("is-folded", folded);
        const btn = row.querySelector(".fold-btn");
        if (btn) {
          btn.textContent = folded ? "▸" : "▾";
          btn.setAttribute("aria-expanded", folded ? "false" : "true");
          btn.setAttribute("aria-label", folded ? "展开节点" : "折叠节点");
        }
      }
      const anc = row.dataset.ancestors;
      let hidden = false;
      if (anc && foldedList) {
        for (let j = 0; j < foldedList.length; j++) {
          if (anc.indexOf("," + foldedList[j] + ",") !== -1) {
            hidden = true;
            break;
          }
        }
      }
      row.classList.toggle("folded-child", hidden);
    }
  }

  function toggleInlineFold(container, foldId, forceExpand) {
    if (!container || !isFinite(foldId)) return;
    if (!container._locusFolded) container._locusFolded = new Set();
    if (forceExpand || container._locusFolded.has(foldId)) container._locusFolded.delete(foldId);
    else container._locusFolded.add(foldId);
    applyFoldStateToContainer(container, container._locusFolded);
  }

  function kvTable(entries) {
    if (!entries || !entries.length) return '<div class="empty" style="padding:4px 0">（无）</div>';
    return "<table class='kv'>" + entries.map(function (e) {
      return "<tr><td class='k'>" + esc(e[0]) + "</td><td class='v'>" + esc(e[1]) + "</td></tr>";
    }).join("") + "</table>";
  }

  function reasonText(id) {
    const m = state.mappings.get(id);
    if (!m || !liveContainers(id).length) return "尚未匹配到页面区域";
    if (m.reason === "data") {
      const sample = (m.values || []).slice(0, 3).join("、");
      return "数据匹配" + (sample ? "（如：" + sample + "）" : "") + " · 置信度高";
    }
    if (m.reason === "timing") return "时序关联（响应后约 1.5s 内的 DOM 变化）· 置信度较低";
    return m.reason || "";
  }

  function sectionChevronSvg() {
    return '<svg class="sec-chevron" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  }

  function collapsibleToggle(section, label, countText) {
    const collapsed = state.collapsedSections.has(section);
    return '<button type="button" class="sec-toggle" data-act="toggle-section" data-section="' + esc(section) +
      '" aria-expanded="' + (collapsed ? "false" : "true") +
      '" aria-controls="locus-sec-' + esc(section) + '">' +
      sectionChevronSvg() +
      "<span>" + esc(label) + "</span>" +
      (countText ? '<span class="sec-count">' + esc(countText) + "</span>" : "") +
      "</button>";
  }

  function fieldDetailSection(id) {
    const hits = state.fieldHits.filter(function (h) { return h.recordId === id; });
    if (!hits.length) return "";
    const rows = [];
    const seen = new Set();
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const key = h.path + "|" + h.text;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push([h.path, h.text]);
      if (rows.length >= 12) break;
    }
    const collapsed = state.collapsedSections.has("field-paths");
    return '<div class="sec" data-section-block="field-paths">' +
      '<div class="sec-h">' + collapsibleToggle("field-paths", "字段路径", rows.length + " 项") + "</div>" +
      '<div class="sec-content" id="locus-sec-field-paths"' + (collapsed ? " hidden" : "") + ">" +
        kvTable(rows) +
      "</div>" +
    "</div>";
  }

  function displayUrl(url) {
    const api = globalThis.LocusUrlRules;
    if (!api) return url || "";
    try {
      return api.apply(url || "", state.urlRules);
    } catch (_) {
      return url || "";
    }
  }

  function responseBytes(rec) {
    const headers = rec.responseHeaders || {};
    const keys = Object.keys(headers);
    for (let i = 0; i < keys.length; i++) {
      if (/^content-length$/i.test(keys[i])) {
        const n = Number(headers[keys[i]]);
        if (isFinite(n) && n >= 0) return n;
      }
    }
    if (rec.responseBody == null) return 0;
    return String(rec.responseBody).length;
  }

  function byteSize(n) {
    n = Number(n);
    if (!isFinite(n) || n < 0) n = 0;
    if (n < 1024) return Math.round(n) + " B";
    if (n < 1024 * 1024) return (Math.round((n / 1024) * 10) / 10) + " KB";
    return (Math.round((n / (1024 * 1024)) * 10) / 10) + " MB";
  }

  function copyButton(act, id, label, enabled, emptyTip) {
    if (!enabled) {
      return '<span class="tip-wrap" tabindex="0" data-tip="' + esc(emptyTip) + '">' +
        '<button type="button" class="btn" data-act="' + act + '" data-id="' + esc(id) + '" disabled aria-label="' + esc(label) + '">' + esc(label) + "</button>" +
        "</span>";
    }
    return '<button type="button" class="btn" data-act="' + act + '" data-id="' + esc(id) + '" aria-label="' + esc(label) + '">' + esc(label) + "</button>";
  }

  function renderDetails(rec) {
    if (!rec) return '<div class="empty"><strong>点击左侧请求查看详情</strong></div>';
    const headers = Object.entries(rec.requestHeaders || {});
    const resHeaders = Object.entries(rec.responseHeaders || {});
    const full = rec.url || "";
    const shown = displayUrl(full);
    const shortened = shown !== full;
    const sc = statusClass(rec.status, rec.error);
    const statusText = rec.error && !rec.status ? "ERR" : String(rec.status || "—");
    const paramsText = formatRequestParams(rec);
    const resultText = formatResponseBody(rec);
    const apiButton = '<button type="button" class="btn" data-act="copy-api" data-id="' + esc(rec.id) + '">复制接口地址</button>';
    const urlButton = '<button type="button" class="btn" data-act="copy-url" data-id="' + esc(rec.id) + '">复制地址</button>';
    return (
      '<div class="urlbar">' +
        '<div class="url-line">' +
          '<div class="full-url">' + esc(shown) + "</div>" +
          '<div class="url-actions">' + apiButton + "</div>" +
        "</div>" +
        '<div class="url-line">' +
          (shortened ? '<div class="full-url raw">' + esc(full) + "</div>" : "<span></span>") +
          '<div class="url-actions">' + urlButton + "</div>" +
        "</div>" +
      "</div>" +
      '<div class="detail-body">' +
        '<div class="sec"><div class="sec-h"><span>请求参数</span>' +
          copyButton("copy-params", rec.id, "复制请求参数", paramsText != null, "无请求参数") +
        "</div>" +
          (paramsText == null ? '<div class="empty" style="padding:8px 0">（无）</div>' : '<div class="pre">' + esc(paramsText) + "</div>") +
          '<div class="sec-block" data-section-block="request-headers">' +
            '<div class="sec-h subline">' +
              collapsibleToggle("request-headers", "请求头", headers.length ? headers.length + " 项" : "") +
            "</div>" +
            '<div class="sec-content" id="locus-sec-request-headers"' + (state.collapsedSections.has("request-headers") ? " hidden" : "") + ">" +
              kvTable(headers) +
            "</div>" +
          "</div>" +
        "</div>" +
        '<div class="sec"><div class="sec-h"><span>响应结果</span></div>' +
          '<div class="res-meta">' +
            '<span class="chip ' + esc((rec.method || "").toLowerCase()) + '">' + esc(rec.method) + "</span>" +
            '<span class="chip ' + sc + '">' + esc(statusText) + "</span>" +
            "<span>" + esc(String(rec.duration || 0)) + " ms</span>" +
            "<span>" + esc(byteSize(responseBytes(rec))) + "</span>" +
          "</div>" +
          '<div class="reason">' + esc(reasonText(rec.id)) + " · 来源 " + esc(rec.initiator || "") + "</div>" +
          searchReasonHtml(rec) +
          (rec.error ? '<div class="reason" style="color:#ff7a45">错误：' + esc(rec.error) + "</div>" : "") +
          fieldDetailSection(rec.id) +
          '<div class="sec-block" data-section-block="response-headers">' +
            '<div class="sec-h subline">' +
              collapsibleToggle("response-headers", "响应头", resHeaders.length ? resHeaders.length + " 项" : "") +
            "</div>" +
            '<div class="sec-content" id="locus-sec-response-headers"' + (state.collapsedSections.has("response-headers") ? " hidden" : "") + ">" +
              kvTable(resHeaders) +
            "</div>" +
          "</div>" +
          '<div class="sec-block" data-section-block="response-body">' +
            '<div class="sec-h subline">' +
              collapsibleToggle("response-body", "响应体", "") +
              '<div class="sec-actions">' +
                copyButton("copy-result", rec.id, "复制请求结果", !!resultText, "无响应结果") +
                expandButton(rec.id, !!resultText) +
              "</div>" +
            "</div>" +
            '<div class="sec-content" id="locus-sec-response-body"' + (state.collapsedSections.has("response-body") ? " hidden" : "") + ">" +
              renderResponsePreview(rec) +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>"
    );
  }

  function toCurl(rec) {
    let cmd = "curl '" + String(rec.url).replace(/'/g, "'\\''") + "'";
    if (rec.method && rec.method !== "GET") cmd += " -X " + rec.method;
    const headers = rec.requestHeaders || {};
    Object.keys(headers).forEach(function (k) {
      if (/^content-length$/i.test(k)) return;
      cmd += " -H '" + k.replace(/'/g, "'\\''") + ": " + String(headers[k]).replace(/'/g, "'\\''") + "'";
    });
    if (rec.requestBody) cmd += " --data-raw '" + String(rec.requestBody).replace(/'/g, "'\\''") + "'";
    return cmd;
  }

  function copyText(text, okMsg) {
    const done = okMsg || "已复制";
    const value = text == null ? "" : String(text);
    try {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.documentElement.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, value.length);
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) {
        toast(done);
        return;
      }
    } catch (_) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(
        function () { toast(done); },
        function () { toast("复制失败"); }
      );
    } else toast("复制失败");
  }

  function assignParam(obj, key, value) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      if (!Array.isArray(obj[key])) obj[key] = [obj[key]];
      obj[key].push(value);
    } else obj[key] = value;
  }

  function headerValue(headers, name) {
    if (!headers) return "";
    const want = String(name || "").toLowerCase();
    const keys = Object.keys(headers);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === want) return String(headers[keys[i]] || "");
    }
    return "";
  }

  function queryObject(url) {
    const obj = {};
    parseQuery(url).forEach(function (pair) { assignParam(obj, pair[0], pair[1]); });
    return obj;
  }

  function parseMaybeJson(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || (trimmed.charAt(0) !== "{" && trimmed.charAt(0) !== "[")) return null;
    try { return JSON.parse(trimmed); } catch (_) { return null; }
  }

  function parseUrlEncoded(text) {
    const obj = {};
    let count = 0;
    try {
      const sp = new URLSearchParams(String(text || ""));
      sp.forEach(function (value, key) {
        assignParam(obj, key, value);
        count++;
      });
    } catch (_) { return null; }
    return count ? obj : null;
  }

  function bodyIsPresent(rec) {
    return rec && rec.requestBody != null && String(rec.requestBody) !== "";
  }

  function usesRequestBody(rec) {
    const method = String((rec && rec.method) || "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return false;
    return bodyIsPresent(rec);
  }

  function formatRequestParams(rec) {
    if (!rec) return null;
    if (!usesRequestBody(rec)) {
      const query = queryObject(rec.url);
      if (!Object.keys(query).length) return null;
      return JSON.stringify(query, null, 2);
    }
    const raw = String(rec.requestBody);
    const kind = rec.requestBodyKind || "";
    const ct = headerValue(rec.requestHeaders, "content-type");
    if (kind === "form" || /multipart\/form-data/i.test(ct)) {
      const fields = parseMaybeJson(raw);
      if (!fields || typeof fields !== "object" || !Object.keys(fields).length) return null;
      return JSON.stringify(fields, null, 2);
    }
    if (kind === "json" || /json/i.test(ct)) {
      const parsed = parseMaybeJson(raw);
      if (parsed !== null) return JSON.stringify(parsed, null, 2);
    }
    if (kind === "urlencoded" || /x-www-form-urlencoded/i.test(ct)) {
      const fields = parseUrlEncoded(raw);
      if (!fields) return null;
      return JSON.stringify(fields, null, 2);
    }
    const asJson = parseMaybeJson(raw);
    if (asJson !== null) return JSON.stringify(asJson, null, 2);
    if (raw.indexOf("=") !== -1 && raw.indexOf("\n") === -1) {
      const fields = parseUrlEncoded(raw);
      if (fields) return JSON.stringify(fields, null, 2);
    }
    return raw;
  }

  function formatResponseBody(rec) {
    const body = rec.responseBody;
    if (body == null) return "";
    const raw = String(body);
    const trimmed = raw.trim();
    if (!trimmed) return "";
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch (_) {
      return raw;
    }
  }

  function exportAll() {
    const blob = new Blob([JSON.stringify(state.records, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "requests-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
    document.documentElement.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast("已导出 " + state.records.length + " 条请求");
  }

  function icon(paths) {
    return '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths + "</svg>";
  }

  function panelSkeleton() {
    const icons = {
      close: icon('<path d="M7 7l10 10M17 7L7 17"/>'),
      rules: icon('<path d="M4 8h16M4 16h16"/><circle cx="9" cy="8" r="2.1"/><circle cx="15" cy="16" r="2.1"/>'),
      curl: icon('<path d="M5 8l5 4-5 4M12 18h7"/>'),
      export: icon('<path d="M12 4v10M8 10l4 4 4-4M5 20h14"/>'),
      clear: icon('<path d="M5 8h14M9 8V6h6v2M8.5 8l.8 11h5.4l.8-11"/>')
    };
    function tipBtn(act, tip, svg, extra) {
      return '<button type="button" class="icon-btn' + (extra ? " " + extra : "") + '" data-act="' + act + '" data-tip="' + esc(tip) + '" aria-label="' + esc(tip) + '">' + svg + "</button>";
    }
    return (
      '<div class="panel-head">' +
        '<span class="grip" title="拖动面板"></span>' +
        '<div class="logo" aria-hidden="true"><svg viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="locus-logo-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e232e"/><stop offset="100%" stop-color="#101218"/></linearGradient><clipPath id="locus-logo-clip"><path d="M24 18 H38 Q44 18 44 24 V84 H104 Q110 84 110 90 V104 Q110 110 104 110 H25 Q18 110 18 103 V24 Q18 18 24 18 Z"/></clipPath></defs><rect width="128" height="128" rx="30" fill="url(#locus-logo-bg)"/><rect x="1.5" y="1.5" width="125" height="125" rx="28.5" fill="none" stroke="rgba(244,241,234,0.16)" stroke-width="3"/><g clip-path="url(#locus-logo-clip)"><rect x="18" y="83" width="92" height="27" fill="#18a89f"/><polygon points="18,18 44,18 44,84 18,110" fill="#f4f1ea"/></g><rect x="60" y="18" width="50" height="50" rx="10" fill="#e85d04"/></svg></div>' +
        '<div class="head-copy"><h1>Locus</h1><span class="counts" data-role="counts"></span></div>' +
        tipBtn("close", "关闭面板", icons.close) +
      "</div>" +
      '<div class="toolbar">' +
        '<input type="search" placeholder="搜索 URL、方法、请求或响应" data-role="search" />' +
        '<select data-role="method" title="按方法筛选"><option value="">方法</option><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select>' +
        '<select data-role="status" title="按状态筛选"><option value="">状态</option><option value="2xx">2xx</option><option value="3xx">3xx</option><option value="4xx">4xx</option><option value="5xx">5xx</option><option value="fail">失败</option></select>' +
      "</div>" +
      '<div class="durbar">' +
        '<input type="number" min="0" step="1" inputmode="numeric" data-role="duration" placeholder="最小耗时 ms" title="只显示耗时大于该值的请求，留空表示不限" />' +
        '<div class="presets">' +
          '<button type="button" data-dur="0">不限</button>' +
          '<button type="button" data-dur="200">&gt;200ms</button>' +
          '<button type="button" data-dur="500">&gt;500ms</button>' +
          '<button type="button" data-dur="1000">&gt;1s</button>' +
          '<button type="button" data-dur="2000">&gt;2s</button>' +
          '<button type="button" data-dur="3000">&gt;3s</button>' +
        "</div>" +
      "</div>" +
      '<div class="toolrow">' +
        '<div class="tabs"><button type="button" data-view="list" class="on">列表</button><button type="button" data-view="stats">统计</button></div>' +
        '<div class="hidden-wrap" data-role="hidden-wrap" hidden>' +
          '<button type="button" class="hidden-chip" data-act="toggle-hidden" aria-expanded="false" aria-label="已隐藏的接口">已隐藏 0</button>' +
          '<div class="hide-pop" data-role="hidden-pop" hidden></div>' +
        "</div>" +
        '<div class="actions">' +
          '<div class="field-mode" data-role="annotate-mode" data-value="off">' +
            '<button type="button" class="field-mode-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="locus-annotate-menu" aria-label="区域标注，当前关闭">' +
              '<span class="field-mode-k">区域标注</span><span class="field-mode-value">关闭</span>' +
              '<svg class="chevron" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>' +
            "</button>" +
            '<div class="field-mode-menu" id="locus-annotate-menu" role="listbox" aria-label="区域标注" hidden>' +
              '<button type="button" role="option" data-role="annotate-option" data-value="off" aria-selected="true">关闭</button>' +
              '<button type="button" role="option" data-role="annotate-option" data-value="on" aria-selected="false">开启</button>' +
            "</div>" +
          "</div>" +
          '<div class="field-mode" data-role="field-mode" data-value="off">' +
            '<button type="button" class="field-mode-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="locus-field-menu" aria-label="字段显示，当前关闭">' +
              '<span class="field-mode-k">字段显示</span><span class="field-mode-value">关闭</span>' +
              '<svg class="chevron" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>' +
            "</button>" +
            '<div class="field-mode-menu" id="locus-field-menu" role="listbox" aria-label="字段显示" hidden>' +
              '<button type="button" role="option" data-role="field-option" data-value="off" aria-selected="true">关闭</button>' +
              '<button type="button" role="option" data-role="field-option" data-value="card" aria-selected="false">卡片</button>' +
              '<button type="button" role="option" data-role="field-option" data-value="column" aria-selected="false">列头</button>' +
            "</div>" +
          "</div>" +
          tipBtn("rules", "扩展设置", icons.rules) +
          '<span class="sep"></span>' +
          tipBtn("curl", "复制为 cURL", icons.curl) +
          tipBtn("export", "导出 JSON", icons.export) +
          tipBtn("clear", "清空本页记录", icons.clear, "danger") +
        "</div>" +
      "</div>" +
      '<div class="body">' +
        '<div class="list-col"><div class="list" data-role="list"></div></div>' +
        '<div class="split" data-role="split" role="separator" aria-orientation="vertical" aria-label="调整列表宽度" title="拖动调整左右宽度"></div>' +
        '<div class="details" data-role="details"></div>' +
        '<div class="stats" data-role="stats" hidden></div>' +
      "</div>" +
      '<footer class="panel-foot">' +
        '<button type="button" class="reload" data-act="reload" title="重新加载插件" aria-label="重新加载插件">' +
          '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/>' +
            '<path d="M21 3v5h-5"/>' +
          "</svg>" +
          '<span class="tip" aria-hidden="true">重新加载插件</span>' +
        "</button>" +
        '<span data-role="version"></span>' +
      "</footer>" +
      ["top", "right", "bottom", "left", "top-left", "top-right", "bottom-left", "bottom-right"].map(function (edge) {
        return '<div class="resize" data-role="resize" data-edge="' + edge + '" aria-label="拖动调整大小"><span class="line" style="display:none"></span></div>';
      }).join("")
    );
  }

  function hideHint() {
    const hint = shadow().querySelector(".hint");
    if (hint) hint.hidden = true;
  }

  function placeHint(anchor) {
    const hint = shadow().querySelector(".hint");
    const text = anchor && anchor.getAttribute("data-tip");
    if (!hint || !text) return;
    hint.textContent = text;
    hint.hidden = false;
    hint.style.left = "-9999px";
    hint.style.top = "0px";
    const rect = anchor.getBoundingClientRect();
    const box = hint.getBoundingClientRect();
    const pad = 8;
    const gap = 8;
    let top = rect.bottom + gap;
    if (top + box.height > window.innerHeight - pad) top = rect.top - box.height - gap;
    let left = rect.left + (rect.width - box.width) / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - box.width - pad));
    top = Math.max(pad, Math.min(top, window.innerHeight - box.height - pad));
    hint.style.left = left + "px";
    hint.style.top = top + "px";
  }

  function bindActionHints(panel) {
    function buttonFrom(target) {
      const el = target && target.closest && target.closest("[data-tip]");
      return el && panel.contains(el) ? el : null;
    }
    panel.addEventListener("pointerover", function (e) {
      const btn = buttonFrom(e.target);
      if (btn) placeHint(btn);
    });
    panel.addEventListener("pointerout", function (e) {
      const btn = buttonFrom(e.target);
      if (!btn) return;
      if (e.relatedTarget && btn.contains(e.relatedTarget)) return;
      if (panel.getRootNode().activeElement === btn) return;
      hideHint();
    });
    panel.addEventListener("focusin", function (e) {
      const btn = buttonFrom(e.target);
      if (btn) placeHint(btn);
    });
    panel.addEventListener("focusout", function (e) {
      const btn = buttonFrom(e.target);
      if (!btn) return;
      if (e.relatedTarget && btn.contains(e.relatedTarget)) return;
      hideHint();
    });
  }

  function clampListRatio(ratio, bodyWidth) {
    const inner = Math.max(1, (bodyWidth || 0) - 6);
    const minList = 180;
    const minDetails = 220;
    if (!isFinite(ratio)) ratio = 0.4;
    if (inner <= minList + minDetails) return Math.round(Math.max(0.22, Math.min(0.7, ratio)) * 1000) / 1000;
    const minR = minList / inner;
    const maxR = (inner - minDetails) / inner;
    return Math.round(Math.max(minR, Math.min(maxR, ratio)) * 1000) / 1000;
  }

  function fittedSize(value, min, max) {
    return Math.max(0, Math.min(max, Math.max(min, value)));
  }

  function persistLayout() {
    try {
      const patch = { panelListRatio: state.listRatio };
      if (state.panelWidth) patch.panelWidth = state.panelWidth;
      if (state.panelHeight) patch.panelHeight = state.panelHeight;
      chrome.storage.local.set(patch, function () { void chrome.runtime.lastError; });
    } catch (_) {}
  }

  function publishLayout(panel) {
    const host = state.host;
    if (!host) return;
    host.setAttribute("data-locus-ratio", (Math.round(state.listRatio * 1000) / 1000).toFixed(3));
    if (!panel) return;
    host.setAttribute("data-locus-stacked", panel.classList.contains("stacked") ? "1" : "0");
    const w = Math.round(panel.getBoundingClientRect().width);
    if (w) host.setAttribute("data-locus-panel-w", String(w));
  }

  function syncSplitMode() {
    const panel = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".panel");
    if (!panel) return;
    const w = panel.getBoundingClientRect().width;
    if (w < 40) return;
    const stacked = w < 560;
    panel.classList.toggle("stacked", stacked);
    const body = panel.querySelector(".body");
    const displayRatio = stacked
      ? state.listRatio
      : clampListRatio(state.listRatio, body ? body.getBoundingClientRect().width : w);
    panel.style.setProperty("--list-ratio", String(displayRatio));
    publishLayout(panel);
  }

  function applyPanelChrome() {
    const panel = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".panel");
    if (!panel) return;
    if (state.panelWidth) panel.style.setProperty("--panel-width", state.panelWidth + "px");
    if (state.panelHeight) panel.style.setProperty("--panel-height", state.panelHeight + "px");
    panel.style.setProperty("--list-ratio", String(state.listRatio));
    syncSplitMode();
  }

  function bindPanelOnce() {
    if (state.uiBound) return;
    if (!isTop) return;
    const panel = shadow().querySelector(".panel");
    panel.innerHTML = panelSkeleton();
    const versionEl = panel.querySelector("[data-role=version]");
    if (versionEl) {
      let version = "";
      try { version = chrome.runtime.getManifest().version || ""; } catch (_) {}
      versionEl.textContent = version ? "版本 " + version : "";
    }
    bindActionHints(panel);
    state.uiBound = true;

    const head = panel.querySelector(".panel-head");
    let dragging = false, sx = 0, sy = 0, sl = 0, st = 0;
    head.addEventListener("pointerdown", function (e) {
      if (e.target.closest("button") || e.target.closest("[data-role=resize]")) return;
      const rect = panel.getBoundingClientRect();
      dragging = true;
      sx = e.clientX; sy = e.clientY; sl = rect.left; st = rect.top;
      head.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    head.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      panel.style.setProperty("--panel-left", sl + (e.clientX - sx) + "px");
      panel.style.setProperty("--panel-top", st + (e.clientY - sy) + "px");
    });
    head.addEventListener("pointerup", function () { dragging = false; });

    const resizeAxis = {
      top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
      "top-left": { x: -1, y: -1 }, "top-right": { x: 1, y: -1 },
      "bottom-left": { x: -1, y: 1 }, "bottom-right": { x: 1, y: 1 }
    };
    let resize = null;
    let hotEdge = "";
    let hotUntil = 0;
    // Style writes made inside the pointer event never reach the screen. This
    // timer is started with the panel, so its display updates do paint.
    setInterval(function () {
      const edge = Date.now() < hotUntil ? hotEdge : "";
      panel.querySelectorAll("[data-role=resize]").forEach(function (handle) {
        const line = handle.querySelector(".line");
        if (!line) return;
        const show = handle.dataset.edge === edge ? "block" : "none";
        if (line.style.display !== show) line.style.display = show;
      });
    }, 32);
    panel.querySelectorAll("[data-role=resize]").forEach(function (handle) {
      const axis = resizeAxis[handle.dataset.edge];
      handle.addEventListener("pointerenter", function () {
        hotEdge = handle.dataset.edge;
        hotUntil = Date.now() + 1000 * 60 * 60;
      });
      handle.addEventListener("pointerleave", function () {
        if (hotEdge === handle.dataset.edge) hotUntil = Date.now() + 200;
      });
      handle.addEventListener("pointerdown", function (e) {
        if (e.button !== 0 || resize || !axis) return;
        handle.setPointerCapture(e.pointerId);
        resize = { id: e.pointerId, x: e.clientX, y: e.clientY, rect: panel.getBoundingClientRect(), moved: false, axis: axis };
        e.preventDefault();
        e.stopPropagation();
      });
      function resizeToPointer(e) {
        if (resize?.id !== e.pointerId) return;
        const dx = e.clientX - resize.x;
        const dy = e.clientY - resize.y;
        if (!dx && !dy && !resize.moved) return;
        resize.moved = true;
        const rect = resize.rect;
        const move = resize.axis;
        let left = rect.left;
        let top = rect.top;
        let width = rect.width;
        let height = rect.height;
        if (move.x < 0) {
          width = fittedSize(rect.width - dx, 340, rect.right);
          left = rect.right - width;
        } else if (move.x > 0) {
          width = fittedSize(rect.width + dx, 340, window.innerWidth - rect.left);
        }
        if (move.y < 0) {
          height = fittedSize(rect.height - dy, 280, rect.bottom);
          top = rect.bottom - height;
        } else if (move.y > 0) {
          height = fittedSize(rect.height + dy, 280, window.innerHeight - rect.top);
        }
        panel.style.setProperty("--panel-left", left + "px");
        panel.style.setProperty("--panel-top", top + "px");
        panel.style.setProperty("--panel-width", width + "px");
        panel.style.setProperty("--panel-height", height + "px");
      }
      function endResize(e) {
        if (resize?.id !== e.pointerId) return;
        if (e.type === "pointerup") resizeToPointer(e);
        const start = resize.rect;
        resize = null;
        const rect = panel.getBoundingClientRect();
        if (!rect.width || !rect.height || (rect.width === start.width && rect.height === start.height)) return;
        state.panelWidth = Math.round(rect.width);
        state.panelHeight = Math.round(rect.height);
        persistLayout();
      }
      handle.addEventListener("pointermove", resizeToPointer);
      handle.addEventListener("pointerup", endResize);
      handle.addEventListener("pointercancel", endResize);
      handle.addEventListener("lostpointercapture", endResize);
    });

    const split = panel.querySelector("[data-role=split]");
    let splitting = false;
    split.addEventListener("pointerdown", function (e) {
      if (panel.classList.contains("stacked")) return;
      splitting = true;
      split.classList.add("dragging");
      split.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    });
    split.addEventListener("pointermove", function (e) {
      if (!splitting) return;
      const body = panel.querySelector(".body");
      const rect = body.getBoundingClientRect();
      const ratio = clampListRatio((e.clientX - rect.left) / Math.max(1, rect.width - 6), rect.width);
      state.listRatio = ratio;
      panel.style.setProperty("--list-ratio", String(ratio));
      publishLayout(panel);
    });
    function endSplit() {
      if (!splitting) return;
      splitting = false;
      split.classList.remove("dragging");
      persistLayout();
      publishLayout(panel);
    }
    split.addEventListener("pointerup", endSplit);
    split.addEventListener("pointercancel", endSplit);

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(function () { syncSplitMode(); });
      ro.observe(panel);
    }
    applyPanelChrome();

    panel.addEventListener("input", function (e) {
      const t = e.target;
      if (t.dataset.role === "search") {
        const value = t.value;
        clearTimeout(searchTimer);
        if (!String(value || "").trim()) {
          state.filters.q = "";
          renderPanel(false);
          return;
        }
        searchTimer = setTimeout(function () {
          state.filters.q = value;
          renderPanel(false);
        }, 200);
      } else if (t.dataset.role === "duration") {
        setMinDuration(t.value === "" ? 0 : t.value);
      }
    });
    panel.addEventListener("change", function (e) {
      const t = e.target;
      if (t.dataset.role === "method") state.filters.method = t.value;
      if (t.dataset.role === "status") state.filters.status = t.value;
      if (t.dataset.role === "duration") setMinDuration(t.value === "" ? 0 : t.value);
      else renderPanel(false);
    });
    const fieldRoot = panel.querySelector("[data-role=field-mode]");
    const annotateRoot = panel.querySelector("[data-role=annotate-mode]");
    function bindMenuKeys(root, optionRole, setOpen) {
      root.addEventListener("keydown", function (e) {
        const trigger = root.querySelector(".field-mode-trigger");
        const options = [...root.querySelectorAll("[data-role=" + optionRole + "]")];
        const open = trigger.getAttribute("aria-expanded") === "true";
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
          trigger.focus();
          return;
        }
        if (e.key === "Tab" && open) {
          setOpen(false);
          return;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        if (e.target !== trigger && options.indexOf(e.target) === -1) return;
        e.preventDefault();
        if (!open) setOpen(true);
        const selected = options.findIndex(function (opt) { return opt.getAttribute("aria-selected") === "true"; });
        const from = options.indexOf(e.target);
        const start = from >= 0 ? from : (selected >= 0 ? selected : 0);
        const dest = !open || from < 0
          ? options[e.key === "ArrowUp" ? (start - 1 + options.length) % options.length : start]
          : options[(start + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length];
        dest.focus();
      });
    }
    bindMenuKeys(fieldRoot, "field-option", setFieldMenuOpen);
    bindMenuKeys(annotateRoot, "annotate-option", setAnnotateMenuOpen);
    document.addEventListener("pointerdown", function (e) {
      const path = e.composedPath ? e.composedPath() : [];
      if (fieldRoot.querySelector(".field-mode-menu") && !fieldRoot.querySelector(".field-mode-menu").hidden && path.indexOf(fieldRoot) === -1) {
        setFieldMenuOpen(false);
      }
      if (annotateRoot.querySelector(".field-mode-menu") && !annotateRoot.querySelector(".field-mode-menu").hidden && path.indexOf(annotateRoot) === -1) {
        setAnnotateMenuOpen(false);
      }
      const hiddenWrap = panel.querySelector("[data-role=hidden-wrap]");
      if (hiddenWrap && state.hiddenOpen && path.indexOf(hiddenWrap) === -1) {
        state.hiddenOpen = false;
        const pop = hiddenWrap.querySelector("[data-role=hidden-pop]");
        const chip = hiddenWrap.querySelector("[data-act=toggle-hidden]");
        if (pop) pop.hidden = true;
        if (chip) chip.setAttribute("aria-expanded", "false");
      }
    }, true);
    panel.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !state.hiddenOpen) return;
      state.hiddenOpen = false;
      const pop = panel.querySelector("[data-role=hidden-pop]");
      const chip = panel.querySelector("[data-act=toggle-hidden]");
      if (pop) pop.hidden = true;
      if (chip) chip.setAttribute("aria-expanded", "false");
    });

    panel.addEventListener("click", function (e) {
      const annotateOpt = e.target.closest("[data-role=annotate-option]");
      if (annotateOpt && annotateRoot.contains(annotateOpt)) {
        chooseAnnotate(annotateOpt.dataset.value);
        return;
      }
      const annotateTrigger = e.target.closest(".field-mode-trigger");
      if (annotateTrigger && annotateRoot.contains(annotateTrigger)) {
        setAnnotateMenuOpen(annotateTrigger.getAttribute("aria-expanded") !== "true");
        return;
      }
      const fieldOpt = e.target.closest("[data-role=field-option]");
      if (fieldOpt && fieldRoot.contains(fieldOpt)) {
        chooseFieldMode(fieldOpt.dataset.value);
        return;
      }
      const fieldTrigger = e.target.closest(".field-mode-trigger");
      if (fieldTrigger && fieldRoot.contains(fieldTrigger)) {
        setFieldMenuOpen(fieldTrigger.getAttribute("aria-expanded") !== "true");
        return;
      }
      const foldBtn = e.target.closest(".fold-btn");
      if (foldBtn) {
        const container = foldBtn.closest(".code-lines");
        toggleInlineFold(container, Number(foldBtn.dataset.fold), false);
        return;
      }
      const foldSummary = e.target.closest("[data-fold-expand]");
      if (foldSummary) {
        const container = foldSummary.closest(".code-lines");
        toggleInlineFold(container, Number(foldSummary.getAttribute("data-fold-expand")), true);
        return;
      }
      const btn = e.target.closest("button");
      const row = e.target.closest(".row");
      const srow = e.target.closest(".srow");
      if (btn) {
        const act = btn.dataset.act;
        const view = btn.dataset.view;
        if (view) {
          state.view = view;
          renderPanel(false);
          return;
        }
        if (btn.dataset.dur != null) {
          setMinDuration(btn.dataset.dur);
          return;
        }
        if (act === "close") { setPanel(false); return; }
        if (act === "reload") {
          try { chrome.runtime.sendMessage({ type: "reload-extension" }, function () { void chrome.runtime.lastError; }); } catch (_) {}
          return;
        }
        if (act === "rules") {
          try { chrome.runtime.sendMessage({ type: "open-options" }, function () { void chrome.runtime.lastError; }); } catch (_) {}
          return;
        }
        if (act === "copy-url" || act === "copy-api") {
          const id = btn.getAttribute("data-id") || state.selectedId;
          const rec = state.records.find(function (r) { return r.id === id; }) || null;
          if (!rec) { toast("没有可复制的请求"); return; }
          const full = rec.url || "";
          const shown = displayUrl(full);
          if (act === "copy-api") copyText(shown, "已复制接口地址");
          else copyText(full, "已复制请求地址");
          return;
        }
        if (act === "copy-params" || act === "copy-result") {
          if (btn.disabled) return;
          const id = btn.getAttribute("data-id") || state.selectedId;
          const rec = state.records.find(function (r) { return r.id === id; }) || null;
          if (!rec) { toast("没有可复制的请求"); return; }
          const text = act === "copy-params" ? formatRequestParams(rec) : formatResponseBody(rec);
          if (text == null || text === "") {
            toast(act === "copy-params" ? "无请求参数" : "无响应结果");
            return;
          }
          flashCopiedButton(btn);
          copyText(text, act === "copy-params" ? "已复制请求参数" : "已复制请求结果");
          return;
        }
        if (act === "toggle-section") {
          const section = btn.dataset.section;
          if (!section) return;
          const collapsed = !state.collapsedSections.has(section);
          if (collapsed) state.collapsedSections.add(section);
          else state.collapsedSections.delete(section);
          btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
          const block = btn.closest("[data-section-block]");
          const content = block && block.querySelector(".sec-content");
          if (content) content.hidden = collapsed;
          return;
        }
        if (act === "expand-result") {
          if (btn.disabled) return;
          const id = btn.getAttribute("data-id") || state.selectedId;
          const rec = state.records.find(function (r) { return r.id === id; }) || null;
          if (!rec) { toast("无响应结果"); return; }
          openResponseModal(rec, btn);
          return;
        }
        if (act === "curl") {
          const rec = state.records.find(function (r) { return r.id === state.selectedId; }) || filteredRecords()[0];
          if (rec) copyText(toCurl(rec), "已复制 cURL"); else toast("没有可复制的请求");
          return;
        }
        if (act === "export") { exportAll(); return; }
        if (act === "clear") { clearAll(); return; }
        if (act === "hide-endpoint") {
          const id = btn.getAttribute("data-id");
          const rec = state.records.find(function (r) { return r.id === id; }) || null;
          if (rec) hideEndpoint(rec);
          return;
        }
        if (act === "restore-endpoint") {
          restoreEndpoint(btn.getAttribute("data-key") || "");
          return;
        }
        if (act === "toggle-hidden") {
          state.hiddenOpen = !state.hiddenOpen;
          renderPanel(false);
          return;
        }
      }
      if (row && row.dataset.id) {
        selectRequest(row.dataset.id, true);
        return;
      }
      if (srow && srow.dataset.endpoint) {
        state.filters.q = "";
        state.view = "list";
        const ep = srow.dataset.endpoint;
        const method = srow.dataset.method;
        const first = state.records.find(function (r) {
          return r.method === method && normalizeEndpoint(r.url) === ep;
        });
        if (first) selectRequest(first.id, true);
        else renderPanel(false);
      }
    });
  }

  /* -------------------- response modal -------------------- */

  const modalState = {
    open: false,
    bound: false,
    record: null,
    info: null,
    jsonModel: null,
    rawModel: null,
    viewMode: "formatted",
    wrap: true,
    query: "",
    matches: [],
    activeMatch: 0,
    foldedIds: new Set(),
    triggerEl: null,
    searchTimer: null
  };

  function flashCopiedButton(btn) {
    if (!btn) return;
    if (!btn._locusLabel) btn._locusLabel = btn.textContent;
    btn.textContent = "已复制";
    btn.classList.add("copied");
    clearTimeout(btn._locusFlash);
    btn._locusFlash = setTimeout(function () {
      btn.textContent = btn._locusLabel;
      btn.classList.remove("copied");
    }, 900);
  }

  function activeModalModel() {
    if (!modalState.info) return null;
    if (modalState.viewMode === "formatted" && modalState.info.isJson && modalState.jsonModel) {
      return modalState.jsonModel;
    }
    return modalState.rawModel;
  }

  function modalCanFold() {
    return !!(
      modalState.viewMode === "formatted" &&
      modalState.info &&
      modalState.info.isJson &&
      modalState.jsonModel &&
      modalState.jsonModel.foldCount > 0
    );
  }

  function syncModalFoldButton() {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop) return;
    const foldBtn = backdrop.querySelector("[data-act=modal-toggle-fold]");
    if (!foldBtn) return;
    if (!modalCanFold()) {
      foldBtn.hidden = true;
      return;
    }
    foldBtn.hidden = false;
    const viewApi = globalThis.LocusResponseView;
    const targets = viewApi ? viewApi.collapseAllTargets(modalState.jsonModel) : [];
    const allFolded = targets.length > 0 && targets.every(function (id) { return modalState.foldedIds.has(id); });
    foldBtn.textContent = allFolded ? "全部展开" : "全部折叠";
    foldBtn.dataset.state = allFolded ? "folded" : "expanded";
  }

  function syncModalSearchUi() {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop) return;
    const countEl = backdrop.querySelector("[data-role=modal-match-count]");
    const navEl = backdrop.querySelector("[data-role=modal-match-nav]");
    if (!countEl || !navEl) return;
    const hasQuery = modalState.query.length > 0;
    const total = modalState.matches.length;
    countEl.hidden = !hasQuery;
    navEl.hidden = !hasQuery;
    if (!hasQuery) return;
    countEl.textContent = total ? (modalState.activeMatch + 1) + " / " + total : "0 / 0";
    countEl.classList.toggle("empty", total === 0);
    navEl.querySelectorAll("button").forEach(function (b) { b.disabled = total === 0; });
  }

  function syncModalToolbarAndFooter() {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop || !modalState.record || !modalState.info) return;
    const model = activeModalModel();
    backdrop.querySelectorAll("[data-modal-view]").forEach(function (b) {
      b.classList.toggle("on", b.dataset.modalView === modalState.viewMode);
    });
    const wrapBtn = backdrop.querySelector("[data-act=modal-toggle-wrap]");
    if (wrapBtn) {
      wrapBtn.classList.toggle("on", modalState.wrap);
      wrapBtn.setAttribute("aria-pressed", modalState.wrap ? "true" : "false");
    }
    syncModalFoldButton();
    syncModalSearchUi();
    const footStats = backdrop.querySelector("[data-role=modal-foot-stats]");
    if (footStats && model) {
      const kindLabel = modalState.info.isJson
        ? (modalState.viewMode === "formatted" ? "JSON" : "原文")
        : "文本";
      footStats.textContent = kindLabel + " · " + model.lines.length + " 行 · " + byteSize(responseBytes(modalState.record));
    }
  }

  function revealMatchInModal(matchIndex) {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop || !modalState.matches.length) return;
    const match = modalState.matches[matchIndex];
    const model = activeModalModel();
    const codeEl = backdrop.querySelector("[data-role=modal-code]");
    if (!match || !model || !codeEl) return;
    const line = model.lines[match.lineIndex];
    if (modalCanFold() && line && line.ancestors && line.ancestors.length) {
      let changed = false;
      for (let i = 0; i < line.ancestors.length; i++) {
        if (modalState.foldedIds.delete(line.ancestors[i])) changed = true;
      }
      if (changed) {
        applyFoldStateToContainer(codeEl, modalState.foldedIds);
        syncModalFoldButton();
      }
    }
    const target = codeEl.querySelector('mark.hl[data-match-idx="' + matchIndex + '"]');
    if (target && target.scrollIntoView) {
      target.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }

  function renderModalCode(scrollToActive) {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    const viewApi = globalThis.LocusResponseView;
    if (!backdrop || !viewApi || !modalState.info) return;
    const codeEl = backdrop.querySelector("[data-role=modal-code]");
    const model = activeModalModel();
    if (!codeEl || !model) return;
    const enableFold = modalCanFold();
    const rendered = viewApi.renderLinesHtml(model, {
      showLineNumbers: true,
      enableFold: enableFold,
      foldedIds: enableFold ? modalState.foldedIds : null,
      query: modalState.query,
      activeMatchIndex: modalState.activeMatch
    });
    modalState.matches = rendered.matches;
    modalState.activeMatch = rendered.activeMatchIndex >= 0 ? rendered.activeMatchIndex : 0;
    codeEl.className = "code-lines " + (modalState.wrap ? "wrap" : "nowrap") + (enableFold ? " has-fold" : "");
    codeEl.innerHTML = rendered.html;
    syncModalToolbarAndFooter();
    if (scrollToActive && modalState.matches.length) {
      revealMatchInModal(modalState.activeMatch);
    }
  }

  function jumpModalMatch(delta) {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop || !modalState.matches.length) return;
    const codeEl = backdrop.querySelector("[data-role=modal-code]");
    if (!codeEl) return;
    const total = modalState.matches.length;
    modalState.activeMatch = ((modalState.activeMatch + delta) % total + total) % total;
    codeEl.querySelectorAll("mark.hl.active").forEach(function (el) { el.classList.remove("active"); });
    codeEl.querySelectorAll('mark.hl[data-match-group="' + modalState.activeMatch + '"]').forEach(function (el) {
      el.classList.add("active");
    });
    syncModalSearchUi();
    revealMatchInModal(modalState.activeMatch);
  }

  function responseModalSkeleton(rec, info) {
    const full = rec.url || "";
    const shown = displayUrl(full);
    const sc = statusClass(rec.status, rec.error);
    const statusText = rec.error && !rec.status ? "ERR" : String(rec.status || "—");
    const closeSvg = icon('<path d="M7 7l10 10M17 7L7 17"/>');
    const searchSvg = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const upSvg = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg>';
    const downSvg = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
    const wrapSvg = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M3 12h15a3 3 0 1 1 0 6h-4"/><path d="M16 16l-2 2 2 2M3 18h7"/></svg>';
    const jsonControls = info.isJson
      ? '<div class="tabs" role="tablist" aria-label="响应体显示模式">' +
          '<button type="button" role="tab" data-modal-view="formatted" class="on">格式化</button>' +
          '<button type="button" role="tab" data-modal-view="raw">原文</button>' +
        "</div>" +
        '<button type="button" class="modal-tool-btn" data-act="modal-toggle-fold" data-state="expanded">全部折叠</button>'
      : "";
    return (
      '<div class="res-modal" role="dialog" aria-modal="true" aria-label="响应体详情" tabindex="-1">' +
        '<div class="res-modal-head">' +
          '<div class="res-modal-meta">' +
            '<div class="res-modal-title-row">' +
              "<h2>响应体</h2>" +
              '<span class="chip ' + esc((rec.method || "").toLowerCase()) + '">' + esc(rec.method || "GET") + "</span>" +
              '<span class="chip ' + sc + '">' + esc(statusText) + "</span>" +
              '<span class="res-modal-stats">' + esc(String(rec.duration || 0)) + " ms · " + esc(byteSize(responseBytes(rec))) + "</span>" +
            "</div>" +
            '<div class="res-modal-url" title="' + esc(full) + '">' + esc(shown) + "</div>" +
          "</div>" +
          '<div class="res-modal-head-actions">' +
            '<button type="button" class="btn res-modal-copy" data-act="modal-copy-result">复制请求结果</button>' +
            '<button type="button" class="icon-btn" data-act="modal-close" data-tip="关闭 (Esc)" aria-label="关闭弹窗">' + closeSvg + "</button>" +
          "</div>" +
        "</div>" +
        '<div class="res-modal-bar">' +
          '<div class="res-search">' +
            searchSvg +
            '<input type="search" data-role="modal-search" placeholder="搜索字段名或内容…" aria-label="搜索响应体内容" />' +
            '<span class="res-search-count" data-role="modal-match-count" hidden></span>' +
            '<span class="res-search-nav" data-role="modal-match-nav" hidden>' +
              '<button type="button" data-act="modal-prev-match" data-tip="上一个 (Shift+Enter)" aria-label="上一个匹配">' + upSvg + "</button>" +
              '<button type="button" data-act="modal-next-match" data-tip="下一个 (Enter)" aria-label="下一个匹配">' + downSvg + "</button>" +
            "</span>" +
          "</div>" +
          '<div class="res-modal-tools">' +
            jsonControls +
            '<button type="button" class="wrap-btn on" data-act="modal-toggle-wrap" aria-pressed="true">' + wrapSvg + "<span>自动换行</span></button>" +
          "</div>" +
        "</div>" +
        '<div class="res-modal-body">' +
          '<div class="code-lines wrap" data-role="modal-code"></div>' +
        "</div>" +
        '<footer class="res-modal-foot">' +
          '<div class="res-modal-foot-left">' +
            '<span data-role="modal-foot-stats"></span>' +
            (rec.responseBodyTruncated ? '<span class="res-modal-warn">超过 200KB，已截断显示</span>' : "") +
          "</div>" +
          "<div>按 <kbd>Esc</kbd> 或点击遮罩关闭</div>" +
        "</footer>" +
      "</div>"
    );
  }

  function closeResponseModal(restoreFocus) {
    if (!modalState.open) return;
    clearTimeout(modalState.searchTimer);
    modalState.searchTimer = null;
    modalState.open = false;
    const trigger = modalState.triggerEl;
    modalState.record = null;
    modalState.info = null;
    modalState.jsonModel = null;
    modalState.rawModel = null;
    modalState.matches = [];
    modalState.foldedIds = new Set();
    modalState.triggerEl = null;
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (backdrop) {
      backdrop.hidden = true;
      backdrop.innerHTML = "";
    }
    hideHint();
    if (restoreFocus && trigger && trigger.isConnected && !trigger.disabled) {
      try { trigger.focus(); } catch (_) {}
    }
  }

  function bindResponseModalOnce() {
    if (modalState.bound || !isTop) return;
    const backdrop = shadow().querySelector(".res-modal-backdrop");
    if (!backdrop) return;
    modalState.bound = true;
    bindActionHints(backdrop);

    let backdropDown = false;
    backdrop.addEventListener("pointerdown", function (e) {
      backdropDown = e.target === backdrop;
    });
    backdrop.addEventListener("click", function (e) {
      if (backdropDown && e.target === backdrop) {
        backdropDown = false;
        closeResponseModal(true);
        return;
      }
      backdropDown = false;

      const foldBtn = e.target.closest(".fold-btn");
      if (foldBtn) {
        const fid = Number(foldBtn.dataset.fold);
        if (isFinite(fid)) {
          if (modalState.foldedIds.has(fid)) modalState.foldedIds.delete(fid);
          else modalState.foldedIds.add(fid);
          applyFoldStateToContainer(backdrop.querySelector("[data-role=modal-code]"), modalState.foldedIds);
          syncModalFoldButton();
        }
        return;
      }
      const foldSummary = e.target.closest("[data-fold-expand]");
      if (foldSummary) {
        const fid = Number(foldSummary.getAttribute("data-fold-expand"));
        if (isFinite(fid)) {
          modalState.foldedIds.delete(fid);
          applyFoldStateToContainer(backdrop.querySelector("[data-role=modal-code]"), modalState.foldedIds);
          syncModalFoldButton();
        }
        return;
      }
      const btn = e.target.closest("button");
      if (!btn) return;
      const view = btn.dataset.modalView;
      if (view && modalState.info && modalState.info.isJson && view !== modalState.viewMode) {
        modalState.viewMode = view;
        modalState.activeMatch = 0;
        renderModalCode(true);
        return;
      }
      const act = btn.dataset.act;
      if (act === "modal-close") {
        closeResponseModal(true);
        return;
      }
      if (act === "modal-copy-result") {
        const rec = modalState.record;
        const text = rec ? formatResponseBody(rec) : "";
        if (!text) { toast("无响应结果"); return; }
        flashCopiedButton(btn);
        copyText(text, "已复制请求结果");
        return;
      }
      if (act === "modal-toggle-wrap") {
        modalState.wrap = !modalState.wrap;
        const codeEl = backdrop.querySelector("[data-role=modal-code]");
        if (codeEl) {
          codeEl.classList.toggle("wrap", modalState.wrap);
          codeEl.classList.toggle("nowrap", !modalState.wrap);
        }
        syncModalToolbarAndFooter();
        return;
      }
      if (act === "modal-toggle-fold") {
        if (!modalCanFold()) return;
        const viewApi = globalThis.LocusResponseView;
        const targets = viewApi ? viewApi.collapseAllTargets(modalState.jsonModel) : [];
        const allFolded = targets.length > 0 && targets.every(function (id) { return modalState.foldedIds.has(id); });
        if (allFolded) {
          modalState.foldedIds.clear();
        } else {
          for (let i = 0; i < targets.length; i++) modalState.foldedIds.add(targets[i]);
        }
        applyFoldStateToContainer(backdrop.querySelector("[data-role=modal-code]"), modalState.foldedIds);
        syncModalFoldButton();
        return;
      }
      if (act === "modal-prev-match") {
        jumpModalMatch(-1);
        return;
      }
      if (act === "modal-next-match") {
        jumpModalMatch(1);
      }
    });

    backdrop.addEventListener("input", function (e) {
      if (e.target && e.target.dataset.role === "modal-search") {
        modalState.query = e.target.value;
        modalState.activeMatch = 0;
        clearTimeout(modalState.searchTimer);
        const model = activeModalModel();
        const delay = model && model.lines.length > 1000 ? 120 : 0;
        if (delay) {
          modalState.searchTimer = setTimeout(function () { renderModalCode(true); }, delay);
        } else {
          renderModalCode(true);
        }
      }
    });

    backdrop.addEventListener("keydown", function (e) {
      if (e.target && e.target.dataset.role === "modal-search" && e.key === "Enter") {
        e.preventDefault();
        jumpModalMatch(e.shiftKey ? -1 : 1);
      }
    });

    document.addEventListener("keydown", function (e) {
      if (!modalState.open) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeResponseModal(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "f" || e.key === "F")) {
        const search = backdrop.querySelector("[data-role=modal-search]");
        if (search) {
          e.preventDefault();
          e.stopPropagation();
          search.focus();
          search.select();
        }
      }
    }, true);
  }

  function openResponseModal(rec, triggerEl) {
    if (!isTop || !rec) return;
    const viewApi = globalThis.LocusResponseView;
    if (!viewApi) return;
    const info = viewApi.analyze(rec.responseBody);
    if (info.isEmpty) {
      toast("无响应结果");
      return;
    }
    ensureHost();
    bindResponseModalOnce();
    hideHint();
    state.ctxOpenedAt = 0;
    hideCtx(true);
    setFieldMenuOpen(false);
    setAnnotateMenuOpen(false);

    modalState.open = true;
    modalState.record = rec;
    modalState.info = info;
    modalState.jsonModel = info.isJson ? viewApi.buildJsonLines(info.parsed) : null;
    modalState.rawModel = viewApi.buildPlainLines(info.rawText);
    modalState.viewMode = info.isJson ? "formatted" : "raw";
    modalState.wrap = true;
    modalState.query = "";
    modalState.matches = [];
    modalState.activeMatch = 0;
    modalState.foldedIds = new Set();
    modalState.triggerEl = triggerEl || null;

    const backdrop = shadow().querySelector(".res-modal-backdrop");
    backdrop.innerHTML = responseModalSkeleton(rec, info);
    backdrop.hidden = false;
    renderModalCode(false);
    const dialog = backdrop.querySelector(".res-modal");
    if (dialog) {
      try { dialog.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function renderPanel(forceOpen) {
    if (!isTop) return;
    ensureHost();
    bindPanelOnce();
    bindOverlayEvents();
    const panel = shadow().querySelector(".panel");
    if (forceOpen) state.panelOpen = true;
    panel.hidden = !state.panelOpen;
    if (!state.panelOpen) return;

    const recs = filteredRecords();
    const counts = shadow().querySelector("[data-role=counts]");
    const mapped = state.records.filter(function (r) { return liveContainers(r.id).length > 0; }).length;
    const query = (state.filters.q || "").trim();
    if (query) counts.textContent = recs.length + " 条匹配 · 共 " + state.records.length + " 条";
    else if (minDurationMs() > 0) counts.textContent = "显示 " + recs.length + " / " + state.records.length;
    else counts.textContent = state.records.length + " 条请求 · " + mapped + " 个已标注区域";
    syncHiddenControl(panel);

    const listEl = shadow().querySelector("[data-role=list]");
    const statsEl = shadow().querySelector("[data-role=stats]");
    const detailsEl = shadow().querySelector("[data-role=details]");
    const showStats = state.view === "stats";
    panel.classList.toggle("stats-mode", showStats);
    listEl.hidden = showStats;
    statsEl.hidden = !showStats;
    detailsEl.hidden = showStats;
    shadow().querySelectorAll(".tabs button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.view === state.view);
    });
    syncAnnotateControl(panel);
    syncFieldModeControl(panel);

    const search = shadow().querySelector("[data-role=search]");
    const method = shadow().querySelector("[data-role=method]");
    const status = shadow().querySelector("[data-role=status]");
    if (search && search !== shadow().activeElement) search.value = state.filters.q;
    if (method) method.value = state.filters.method;
    if (status) status.value = state.filters.status;
    const durationInput = shadow().querySelector("[data-role=duration]");
    if (durationInput && durationInput !== shadow().activeElement) {
      durationInput.value = minDurationMs() > 0 ? String(minDurationMs()) : "";
    }
    shadow().querySelectorAll("[data-dur]").forEach(function (btn) {
      btn.classList.toggle("on", Number(btn.dataset.dur) === minDurationMs());
    });

    if (!showStats) {
      if (!recs.length) {
        listEl.innerHTML = !state.records.length
          ? '<div class="empty"><strong>还没有请求</strong><p>与页面交互后，fetch 和 XHR 会列在这里。</p></div>'
          : query
            ? '<div class="empty"><strong>没有匹配的请求</strong><p>换个关键词，或清空搜索。</p></div>'
            : '<div class="empty"><strong>没有超过该耗时的请求</strong><p>把最小耗时调低，或选「不限」。</p></div>';
      } else {
        listEl.innerHTML = recs.map(function (r) {
          const sc = statusClass(r.status, r.error);
          const on = r.id === state.selectedId ? " on" : "";
          return '<div class="row' + on + '" data-id="' + esc(r.id) + '" style="--c:' + colorFor(r.id) + '">' +
            '<span class="method chip ' + esc((r.method || "").toLowerCase()) + '">' + esc(r.method) + "</span>" +
            '<span class="url-cell">' +
              '<span class="url" title="' + esc(r.url) + '">' + esc(listPath(r)) + "</span>" +
              searchSubHtml(r) +
              '<span class="meta">' +
                '<span class="st ' + sc + '">' + esc(r.error && !r.status ? "ERR" : String(r.status)) + "</span>" +
                '<span class="dur" data-ms="' + esc(String(Number(r.duration) || 0)) + '">' + esc(LocusDuration.format(r.duration)) + "</span>" +
              "</span>" +
              '<button type="button" class="row-hide" data-act="hide-endpoint" data-id="' + esc(r.id) + '" aria-label="不再显示此接口">不再显示</button>' +
            "</span></div>";
        }).join("");
      }
      const selected = state.selectedId
        ? recs.find(function (r) { return r.id === state.selectedId; }) || null
        : null;
      detailsEl.innerHTML = renderDetails(selected);
    } else {
      const filtering = !!(state.filters.q || state.filters.method || state.filters.status || minDurationMs() > 0);
      const groups = groupStats(filtering ? recs : state.records.slice().reverse());
      if (!groups.length) {
        statsEl.innerHTML = '<div class="empty"><strong>还没有统计</strong><p>有请求之后，这里会按接口汇总次数和耗时。</p></div>';
      } else {
        statsEl.innerHTML =
          '<div class="srow shead"><span>方法</span><span>接口</span><span>次数</span><span>平均 / 最大</span><span>错误</span></div>' +
          groups.map(function (g) {
            const avg = g.count ? g.total / g.count : 0;
            let path = g.endpoint;
            try { path = new URL(g.endpoint).pathname || g.endpoint; } catch (_) {}
            return '<div class="srow" data-endpoint="' + esc(g.endpoint) + '" data-method="' + esc(g.method) + '">' +
              '<span class="chip ' + esc((g.method || "").toLowerCase()) + '">' + esc(g.method) + "</span>" +
              '<span class="ep" title="' + esc(g.endpoint) + '">' + esc(path) + "</span>" +
              "<span>" + g.count + "</span>" +
              '<span class="timing" data-avg="' + esc(String(avg)) + '" data-max="' + esc(String(g.max)) + '" data-total="' + esc(String(g.total)) + '">' +
                esc(LocusDuration.format(avg)) + " / " + esc(LocusDuration.format(g.max)) + "</span>" +
              "<span>" + g.errors + "</span></div>";
          }).join("");
      }
    }
    syncSplitMode();
  }

  function renderPanelSoft() {
    if (!isTop || !state.panelOpen) {
      updateDebug();
      return;
    }
    renderPanel(false);
  }

  function pageElementAt(x, y) {
    const root = state.host && state.host.shadowRoot;
    const nodes = root ? root.querySelectorAll(".box, .overlays") : [];
    const saved = [];
    for (let i = 0; i < nodes.length; i++) {
      saved.push(nodes[i].style.pointerEvents);
      nodes[i].style.pointerEvents = "none";
    }
    let el = null;
    try { el = document.elementFromPoint(x, y); } catch (_) { el = null; }
    for (let i = 0; i < nodes.length; i++) nodes[i].style.pointerEvents = saved[i];
    if (!el || isOurNode(el)) return null;
    return el;
  }

  function isOurEvent(e) {
    const host = state.host;
    if (!host) return false;
    if (e.target === host) return true;
    try {
      const path = e.composedPath ? e.composedPath() : [];
      return path.indexOf(host) !== -1;
    } catch (_) {
      return false;
    }
  }

  /* -------------------- region context menu -------------------- */

  function recordsByIds(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      const rec = state.records.find(function (r) { return r.id === ids[i]; });
      if (rec) out.push(rec);
    }
    return out;
  }

  function overlayHitAt(x, y) {
    if (!state.annotateOn || !state.host || !state.host.shadowRoot) return null;
    const root = state.host.shadowRoot;
    const badges = root.querySelectorAll(".badge");
    for (let i = 0; i < badges.length; i++) {
      const rect = badges[i].getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        const box = badges[i].closest(".box");
        return box ? { box: box, id: badges[i].getAttribute("data-id"), badge: true } : null;
      }
    }
    const boxes = root.querySelectorAll(".box");
    for (let i = 0; i < boxes.length; i++) {
      const rect = boxes[i].getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return { box: boxes[i], id: (boxes[i].getAttribute("data-ids") || "").split(",")[0], badge: false };
      }
    }
    return null;
  }

  function regionTargetFromEvent(e) {
    const box = boxFromEvent(e);
    if (box) {
      const badge = e.target && e.target.closest && e.target.closest(".badge");
      return {
        box: box,
        id: badge ? badge.getAttribute("data-id") : (box.getAttribute("data-ids") || "").split(",")[0],
        badge: !!badge
      };
    }
    if (e.clientX == null || e.clientY == null) return null;
    return overlayHitAt(e.clientX, e.clientY);
  }

  function boxFromEvent(e) {
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      if (n && n.classList && n.classList.contains("box")) return n;
    }
    if (e.target && e.target.closest) {
      const box = e.target.closest(".box");
      if (box) return box;
    }
    return null;
  }

  function eventFieldLabel(e) {
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (node && node.classList && node.classList.contains("field-column-label")) return node;
    }
    return null;
  }

  function pathHasClass(e, name) {
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      if (n && n.classList && n.classList.contains(name)) return true;
    }
    return false;
  }

  function eventHitsMenu(e) {
    const menu = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".ctx");
    if (!menu || menu.hidden) return false;
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      if (path[i] === menu) return true;
    }
    const rect = menu.getBoundingClientRect();
    return e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  }

  function requestMenuLabel(rec) {
    const idx = state.records.findIndex(function (r) { return r.id === rec.id; });
    const n = idx >= 0 ? "#" + (idx + 1) + " " : "";
    return n + (rec.method || "GET") + " " + pathnameOnly(rec.url);
  }

  function openBoxMenu(box, x, y, e) {
    if (!state.annotateOn || !box) return false;
    const ids = (box.getAttribute("data-ids") || "").split(",").filter(Boolean);
    const recs = recordsByIds(ids);
    if (!recs.length) return false;
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    showContextMenu(recs, x, y, fieldFromPoint(x, y));
    return true;
  }

  function fieldFromPoint(x, y) {
    try {
      const el = pageElementAt(x, y);
      return el ? findFieldHit(el) : null;
    } catch (_) {
      return null;
    }
  }

  function hideCtx(force) {
    if (!force && state.ctxOpenedAt && Date.now() - state.ctxOpenedAt < 600) return;
    const ctx = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".ctx");
    if (ctx) ctx.hidden = true;
  }

  function showContextMenu(recs, x, y, fieldHit) {
    if (!recs || !recs.length) return;
    ensureHost();
    hideTooltip();
    closeFieldCard();
    closeColumn();
    const ctx = shadow().querySelector(".ctx");
    ctx.innerHTML = recs.map(function (rec) {
      const head = '<div class="ctx-h" title="' + esc(rec.method || "") + " " + esc(rec.url || "") + '">' +
        esc(requestMenuLabel(rec)) + "</div>";
      const fullAddr = rec.url || "";
      const shownAddr = displayUrl(fullAddr);
      const actions = [["url", "复制请求地址"]];
      if (shownAddr !== fullAddr) actions.push(["full", "复制完整地址"]);
      actions.push(["params", "复制请求参数"], ["result", "复制请求结果"]);
      const buttons = actions.map(function (pair) {
        return '<button type="button" role="menuitem" data-act="' + pair[0] + '" data-id="' + esc(rec.id) + '">' + pair[1] + "</button>";
      }).join("");
      const fieldBtn = fieldHit && fieldHit.recordId === rec.id
        ? '<button type="button" role="menuitem" data-act="field" data-id="' + esc(rec.id) + '" data-path="' + esc(fieldHit.path) + '">复制字段路径</button>' +
          '<button type="button" role="menuitem" data-act="field-name" data-id="' + esc(rec.id) + '" data-path="' + esc(fieldHit.path) + '">复制字段名</button>'
        : "";
      return '<div class="ctx-group" data-id="' + esc(rec.id) + '">' + head + buttons + fieldBtn + "</div>";
    }).join("");
    ctx.hidden = false;
    state.ctxOpenedAt = Date.now();
    state.ctxOpenX = x;
    state.ctxOpenY = y;
    ctx.style.left = "0px";
    ctx.style.top = "0px";
    const rect = ctx.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - 8) left = window.innerWidth - rect.width - 8;
    if (top + rect.height > window.innerHeight - 8) top = window.innerHeight - rect.height - 8;
    ctx.style.left = Math.max(8, left) + "px";
    ctx.style.top = Math.max(8, top) + "px";
  }

  function copyActionMessage(act) {
    if (act === "url") return "已复制请求地址";
    if (act === "full") return "已复制完整地址";
    if (act === "params") return "已复制请求参数";
    if (act === "result") return "已复制请求结果";
    if (act === "field") return "已复制字段路径";
    if (act === "field-name") return "已复制字段名";
    return "已复制";
  }

  function performContextCopy(act, id, fieldPath) {
    if (act === "field" || act === "field-name") {
      const text = act === "field-name" ? leafName(fieldPath) : fieldPath;
      if (!text) { toast("没有可复制的字段"); return; }
      copyText(text, copyActionMessage(act));
      return;
    }
    const rec = state.records.find(function (r) { return r.id === id; });
    if (!rec) {
      toast("没有可复制的请求");
      return;
    }
    let text = "";
    if (act === "url") text = displayUrl(rec.url || "");
    else if (act === "full") text = rec.url || "";
    else if (act === "params") text = formatRequestParams(rec);
    else if (act === "result") text = formatResponseBody(rec);
    else return;
    if (text == null || text === "") {
      toast(act === "params" ? "无请求参数" : "无响应结果");
      return;
    }
    copyText(text, copyActionMessage(act));
  }

  function sameGestureAsOpen(e) {
    if (!state.ctxOpenedAt || Date.now() - state.ctxOpenedAt > 600) return false;
    if (state.ctxOpenX == null || state.ctxOpenY == null) return false;
    return Math.abs(e.clientX - state.ctxOpenX) < 6 && Math.abs(e.clientY - state.ctxOpenY) < 6;
  }

  function onContextMenu(e) {
    try {
      if (pathHasClass(e, "field-card") || pathHasClass(e, "field-column-status")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.__locusCtxHandled || pathHasClass(e, "ctx") || eventHitsMenu(e) || sameGestureAsOpen(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (pathHasClass(e, "panel") || pathHasClass(e, "res-modal-backdrop") || pathHasClass(e, "tooltip")) {
        state.ctxOpenedAt = 0;
        hideCtx(true);
        e.stopPropagation();
        return;
      }
      const hit = state.annotateOn ? regionTargetFromEvent(e) : null;
      if (hit && hit.box) {
        const ids = (hit.box.getAttribute("data-ids") || "").split(",").filter(Boolean);
        const recs = recordsByIds(ids);
        if (recs.length) {
          e.preventDefault();
          e.stopPropagation();
          e.__locusCtxHandled = true;
          showContextMenu(recs, e.clientX, e.clientY, fieldFromPoint(e.clientX, e.clientY));
          return;
        }
      }
      const fieldHit = fieldFromPoint(e.clientX, e.clientY);
      if (fieldHit) {
        const rec = state.records.find(function (r) { return r.id === fieldHit.recordId; });
        if (rec) {
          e.preventDefault();
          e.stopPropagation();
          e.__locusCtxHandled = true;
          showContextMenu([rec], e.clientX, e.clientY, fieldHit);
          return;
        }
      }
      state.ctxOpenedAt = 0;
      hideCtx(true);
    } catch (_) {}
  }

  function bindContextMenu() {
    if (bindContextMenu.done) return;
    bindContextMenu.done = true;
    const ctx = shadow().querySelector(".ctx");
    ctx.addEventListener("click", function (e) {
      const btn = e.target.closest && e.target.closest("button[data-act]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const act = btn.getAttribute("data-act");
      const id = btn.getAttribute("data-id");
      const fieldPath = btn.getAttribute("data-path");
      state.ctxOpenedAt = 0;
      hideCtx(true);
      performContextCopy(act, id, fieldPath);
    });
    ctx.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      e.stopPropagation();
    });
    document.addEventListener("pointerdown", function (e) {
      const menu = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".ctx");
      if (!menu || menu.hidden) return;
      if (eventHitsMenu(e)) return;
      state.ctxOpenedAt = 0;
      hideCtx(true);
    }, true);
    document.addEventListener("pointerup", function (e) {
      if (e.button !== 2 || e.__locusCtxHandled) return;
      if (["panel", "res-modal-backdrop", "tooltip", "ctx", "field-card", "field-column-status"].some(function (name) { return pathHasClass(e, name); })) return;
      const hit = state.annotateOn ? regionTargetFromEvent(e) : null;
      const fieldHit = fieldFromPoint(e.clientX, e.clientY);
      if (hit && hit.box && openBoxMenu(hit.box, e.clientX, e.clientY, e)) {
        e.__locusCtxHandled = true;
        return;
      }
      if (fieldHit) {
        const rec = state.records.find(function (r) { return r.id === fieldHit.recordId; });
        if (rec) {
          e.preventDefault();
          e.stopPropagation();
          e.__locusCtxHandled = true;
          showContextMenu([rec], e.clientX, e.clientY, fieldHit);
          return;
        }
      }
    }, true);
    document.addEventListener("contextmenu", onContextMenu, true);
  }

  /* -------------------- commands / state -------------------- */

  function setAnnotate(on) {
    state.annotateOn = !!on;
    state.ctxOpenedAt = 0;
    hideCtx(true);
    ensureHost();
    bindOverlayEvents();
    renderOverlays();
    if (isTop && state.panelOpen) renderPanel(false);
    syncUi();
    updateDebug();
  }

  function fieldModeLabel(mode) {
    if (mode === "card") return "卡片";
    if (mode === "column") return "列头";
    return "关闭";
  }

  function setNamedMenuOpen(role, open) {
    const root = shadow().querySelector("[data-role=" + role + "]");
    if (!root) return;
    const menu = root.querySelector(".field-mode-menu");
    const trigger = root.querySelector(".field-mode-trigger");
    if (!menu || !trigger) return;
    menu.hidden = !open;
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    root.classList.toggle("open", !!open);
  }

  function setFieldMenuOpen(open) {
    if (open) setNamedMenuOpen("annotate-mode", false);
    setNamedMenuOpen("field-mode", open);
  }

  function setAnnotateMenuOpen(open) {
    if (open) setNamedMenuOpen("field-mode", false);
    setNamedMenuOpen("annotate-mode", open);
  }

  function syncAnnotateControl(panel) {
    const root = panel && panel.querySelector("[data-role=annotate-mode]");
    if (!root) return;
    const label = state.annotateOn ? "开启" : "关闭";
    const value = state.annotateOn ? "on" : "off";
    root.dataset.value = value;
    const shown = root.querySelector(".field-mode-value");
    if (shown) shown.textContent = label;
    const trigger = root.querySelector(".field-mode-trigger");
    if (trigger) trigger.setAttribute("aria-label", "区域标注，当前" + label);
    root.querySelectorAll("[data-role=annotate-option]").forEach(function (opt) {
      opt.setAttribute("aria-selected", opt.dataset.value === value ? "true" : "false");
    });
  }

  function chooseAnnotate(value) {
    setAnnotateMenuOpen(false);
    const on = value === "on";
    if (on === state.annotateOn) return;
    const trigger = shadow().querySelector("[data-role=annotate-mode] .field-mode-trigger");
    if (trigger) trigger.focus();
    setAnnotate(on);
  }

  function syncFieldModeControl(panel) {
    const root = panel && panel.querySelector("[data-role=field-mode]");
    if (!root) return;
    const label = fieldModeLabel(state.fieldMode);
    root.dataset.value = state.fieldMode;
    const value = root.querySelector(".field-mode-value");
    if (value) value.textContent = label;
    const trigger = root.querySelector(".field-mode-trigger");
    if (trigger) trigger.setAttribute("aria-label", "字段显示，当前" + label);
    root.querySelectorAll("[data-role=field-option]").forEach(function (opt) {
      opt.setAttribute("aria-selected", opt.dataset.value === state.fieldMode ? "true" : "false");
    });
  }

  function chooseFieldMode(mode) {
    setFieldMenuOpen(false);
    if (!mode || mode === state.fieldMode) return;
    const trigger = shadow().querySelector("[data-role=field-mode] .field-mode-trigger");
    if (trigger) trigger.focus();
    LocusFieldMode.set(mode).catch(function () {
      toast("字段显示设置保存失败");
    });
  }

  function setFieldMode(mode) {
    if (mode === state.fieldMode) return;
    state.fieldMode = mode;
    closeFieldCard();
    setColumnTracking(mode === "column");
    setFieldHoverTracking(mode !== "off");
    displayHits.clear();

    state.fieldHits = [];
    if (state.records.length) {
      rematchRecords(true);
    }
    refreshFieldDisplay();
    if (state.panelOpen) renderPanel(false);
    updateDebug();
  }

  function setPanel(on) {
    if (!isTop) return;
    state.panelOpen = !!on;
    if (on) {
      ensureHost();
      renderPanel(true);
    } else if (state.host) {
      closeResponseModal(false);
      shadow().querySelector(".panel").hidden = true;
      hideHint();
    }
    syncUi();
    updateDebug();
  }

  function syncUi() {
    try {
      chrome.runtime.sendMessage({
        type: "ui-state",
        patch: { annotateOn: state.annotateOn, panelOpen: state.panelOpen }
      }, function () { void chrome.runtime.lastError; });
    } catch (_) {}
  }

  function clearAll() {
    state.records = [];
    state.mappings.clear();
    state.selectedId = null;
    state.fieldHits = [];
    fieldMatchCache.clear();
    matchedNodes.clear();
    state.ctxOpenedAt = 0;
    hideCtx(true);
    closeResponseModal(false);
    closeFieldCard();
    refreshFieldDisplay();
    clearTimeout(mutTimer);
    mutTimer = null;
    pendingMuts = [];
    if (state.annotateOn) renderOverlays();
    if (isTop) renderPanelSoft();
    try {
      chrome.runtime.sendMessage({ type: "popup-command", cmd: "clear-ack" }, function () { void chrome.runtime.lastError; });
    } catch (_) {}
    toast("已清空本页记录");
    updateDebug();
  }

  function getPublicState() {
    return {
      ok: true,
      annotateOn: state.annotateOn,
      panelOpen: state.panelOpen,
      fieldMode: state.fieldMode,
      count: state.records.length,
      mapped: state.records.filter(function (r) { return liveContainers(r.id).length > 0; }).length,
      records: state.records
    };
  }

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    try {
      if (!message || message.type !== "command") return;
      const cmd = message.cmd;
      if (cmd === "set-annotate") setAnnotate(!!message.payload);
      else if (cmd === "toggle-annotate") setAnnotate(!state.annotateOn);
      else if (cmd === "set-panel") setPanel(!!message.payload);
      else if (cmd === "toggle-panel") setPanel(!state.panelOpen);
      else if (cmd === "clear") clearAll();
      else if (cmd === "get-state") {
        sendResponse(getPublicState());
        return true;
      }
      sendResponse({ ok: true, annotateOn: state.annotateOn, panelOpen: state.panelOpen, fieldMode: state.fieldMode });
    } catch (err) {
      try { sendResponse({ ok: false, error: String(err) }); } catch (_) {}
    }
    return false;
  });

  function cssEscapeId(value) {
    return String(value).replace(/([^a-zA-Z0-9_-])/g, function (ch) { return "\\" + ch; });
  }

  function cssPath(el) {
    try {
      if (!el || el.nodeType !== 1) return "";
      if (el.id) return "#" + cssEscapeId(el.id);
      const parts = [];
      let n = el;
      while (n && n.nodeType === 1 && n !== document.body && n !== document.documentElement) {
        if (n.id) {
          parts.unshift("#" + cssEscapeId(n.id));
          break;
        }
        let sel = n.tagName.toLowerCase();
        const parent = n.parentElement;
        if (parent) {
          let count = 0;
          let index = 0;
          for (let i = 0; i < parent.children.length; i++) {
            if (parent.children[i].tagName === n.tagName) {
              count++;
              if (parent.children[i] === n) index = count;
            }
          }
          if (count > 1) sel += ":nth-of-type(" + index + ")";
        }
        parts.unshift(sel);
        n = n.parentElement;
      }
      return parts.join(" > ");
    } catch (_) {
      return "";
    }
  }

  function updateDebug() {
    try {
      if (!isTop) return;
      const host = ensureHost();
      const summary = state.records.map(function (r, i) {
        const cons = liveContainers(r.id);
        const m = state.mappings.get(r.id);
        return {
          i: i + 1,
          id: r.id,
          method: r.method,
          path: pathnameOnly(r.url),
          status: r.status,
          regionCount: cons.length,
          reasons: m ? Array.from(new Set(m.containers.map(function (c) { return c.reason; }))) : [],
          regions: cons.map(function (c) {
            return {
              selector: cssPath(c.el),
              confidence: c.confidence || 0,
              reason: c.reason || ""
            };
          }),
          fields: state.fieldHits.filter(function (h) { return h.recordId === r.id; }).slice(0, 160).map(function (h) {
            return { path: h.path, text: h.text, selector: cssPath(h.el) };
          })
        };
      });
      host.setAttribute("data-locus-count", String(state.records.length));
      host.setAttribute("data-locus-annotate", state.annotateOn ? "1" : "0");
      host.setAttribute("data-locus-panel", state.panelOpen ? "1" : "0");
      host.setAttribute("data-locus-field-mode", state.fieldMode);
      host.setAttribute("data-locus-min-ms", String(minDurationMs()));
      publishLayout(host.shadowRoot && host.shadowRoot.querySelector(".panel"));
      host.setAttribute("data-locus-mapped", String(summary.filter(function (s) { return s.regionCount > 0; }).length));
      host.setAttribute("data-locus-debug", JSON.stringify(summary));
    } catch (_) {}
  }

  function listPath(rec) {
    const full = rec.url || "";
    const shown = displayUrl(full);
    if (shown && shown !== full) return shown;
    return urlPath(full);
  }

  function loadMinDuration() {
    try {
      chrome.storage.local.get("minDurationMs", function (data) {
        void chrome.runtime.lastError;
        const n = Number(data && data.minDurationMs);
        state.filters.minDuration = isFinite(n) && n > 0 ? n : 0;
        if (isTop && state.panelOpen) renderPanel(false);
        updateDebug();
      });
    } catch (_) {}
  }

  function loadLayout() {
    try {
      chrome.storage.local.get(["panelListRatio", "panelWidth", "panelHeight"], function (data) {
        void chrome.runtime.lastError;
        const ratio = Number(data && data.panelListRatio);
        if (isFinite(ratio) && ratio >= 0.15 && ratio <= 0.85) state.listRatio = Math.round(ratio * 1000) / 1000;
        const width = Number(data && data.panelWidth);
        const height = Number(data && data.panelHeight);
        if (isFinite(width) && width > 0) state.panelWidth = Math.round(width);
        if (isFinite(height) && height > 0) state.panelHeight = Math.round(height);
        applyPanelChrome();
      });
    } catch (_) {}
  }

  function loadUrlRules() {
    try {
      chrome.storage.sync.get("urlRules", function (data) {
        void chrome.runtime.lastError;
        if (globalThis.LocusUrlRules) state.urlRules = globalThis.LocusUrlRules.normalize(data && data.urlRules);
        if (isTop && state.panelOpen) renderPanel(false);
      });
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== "sync" || !changes.urlRules || !globalThis.LocusUrlRules) return;
        state.urlRules = globalThis.LocusUrlRules.normalize(changes.urlRules.newValue);
        if (isTop && state.panelOpen) renderPanel(false);
      });
    } catch (_) {}
  }

  function bindLabelCopy() {
    if (bindLabelCopy.done) return;
    bindLabelCopy.done = true;
    function claim(e) {
      const label = labelFromEvent(e);
      if (!label) return null;
      holdLabelRedraw();
      e.stopImmediatePropagation();
      return label;
    }
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      document.addEventListener(type, function (e) {
        if (e.button !== 0) return;
        const label = claim(e);
        if (!label) return;
        if ((type === "mousedown" || type === "pointerdown") && e.detail >= 2) e.preventDefault();
      }, true);
    }
    document.addEventListener("click", function (e) {
      if (e.button !== 0) return;
      const label = claim(e);
      if (!label) return;
      noteLabelClick(e, label);
    }, true);
    document.addEventListener("dblclick", function (e) {
      const label = labelFromEvent(e);
      if (!label) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const selection = window.getSelection && window.getSelection();
      if (selection && selection.removeAllRanges) selection.removeAllRanges();
      copyColumnLeaf(label);
    }, true);
  }

  function boot() {
    bindLabelCopy();
    startObserver();
    if (document.documentElement) ensureHost();
    bindWindowSignals();
    bindContextMenu();
    setFieldHoverTracking(true);
    LocusFieldMode.observe(setFieldMode);
    loadUrlRules();
    loadMinDuration();
    loadHiddenEndpoints();
    loadLayout();
    updateDebug();
  }

  if (document.documentElement) boot();
  else document.addEventListener("DOMContentLoaded", boot, { once: true });
})();
