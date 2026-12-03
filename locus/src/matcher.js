/**
 * Region matching, text scan, and mutation scheduling.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installMatcher(__locusCtx) {
  const TIMING_WINDOW_MS = __locusCtx.TIMING_WINDOW_MS;
  const MAX_SCAN_NODES = __locusCtx.MAX_SCAN_NODES;
  const HOST_TAG = __locusCtx.HOST_TAG;
  const isTop = __locusCtx.isTop;
  const STOP_WORDS = __locusCtx.STOP_WORDS;
  const BLOCK_TAGS = __locusCtx.BLOCK_TAGS;
  const SKIP_TAGS = __locusCtx.SKIP_TAGS;
  const state = __locusCtx.state;
  const fieldMatchCache = __locusCtx.fieldMatchCache;
  const rematchStats = __locusCtx.rematchStats;
  const MAX_INCREMENTAL_ROOTS = __locusCtx.MAX_INCREMENTAL_ROOTS;
  const VIS_STYLE_PROPS = __locusCtx.VIS_STYLE_PROPS;
  const CLASS_CHECK_LIMIT = __locusCtx.CLASS_CHECK_LIMIT;
  const pendingClassTargets = __locusCtx.pendingClassTargets;
  const headerPads = __locusCtx.headerPads;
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
      try {
        const d = new Date(n);
        add(d.toISOString().slice(0, 10));
        const y = d.getFullYear();
        const mo = String(d.getMonth() + 1).padStart(2, "0");
        const da = String(d.getDate()).padStart(2, "0");
        add(y + "-" + mo + "-" + da);
      } catch (_) {}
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

function getOwnerMap() {
    if (__locusCtx.cachedOwnerMap && __locusCtx.cachedOwnerVersion === __locusCtx.recordsVersion) return __locusCtx.cachedOwnerMap;
    __locusCtx.cachedOwnerMap = buildOwnerMap();
    __locusCtx.cachedOwnerVersion = __locusCtx.recordsVersion;
    return __locusCtx.cachedOwnerMap;
  }

function compositeNumber(el) {
    if (!el || __locusCtx.isOurNode(el) || el.childNodes.length > 6 || !el.children.length) return null;
    // Only join small inline fragments. Never concatenate separate cards/cells.
    const parts = [];
    let visited = 0;
    function read(node) {
      if (++visited > 12) return false;
      if (node.nodeType === 3) { parts.push(node.nodeValue); return true; }
      if (node.nodeType !== 1 || !/^(SPAN|B|STRONG|EM|I|SMALL|SUP|SUB)$/.test(node.tagName) || !__locusCtx.isVisible(node)) return false;
      if (!/^(inline|inline-block|inline-flex)$/.test(getComputedStyle(node).display)) return false;
      return Array.from(node.childNodes).every(read);
    }
    if (!Array.from(el.childNodes).every(read)) return null;
    const text = parts.join("").replace(/\s+/g, " ").trim();
    return parts.length >= 2 && parseLooseNumber(text) ? text : null;
  }

function collectTextsInRoot(root, budget, composites, out) {
    if (!root || budget <= 0) return { scanned: 0, capped: false };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        const p = node.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName) || __locusCtx.isOurNode(p)) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let scanned = 0;
    let node;
    while ((node = walker.nextNode()) && scanned < budget) {
      scanned++;
      const el = node.parentElement;
      const display = __locusCtx.visibleDisplay(el);
      if (!display) continue;
      const trimmed = node.nodeValue.replace(/\s+/g, " ").trim();
      if (!trimmed) continue;
      out.push({ el: el, node: node, trimmed: trimmed, display: display, loose: parseLooseNumber(trimmed) });
      let parent = el;
      for (let depth = 0; depth < 2 && parent && out.length < budget; depth++, parent = parent.parentElement) {
        if (composites.has(parent)) continue;
        composites.add(parent);
        const text = compositeNumber(parent);
        if (text && text !== trimmed) out.push({ el: parent, composite: true, trimmed: text, loose: parseLooseNumber(text) });
      }
      if (out.length >= budget) break;
    }
    return { scanned: scanned, capped: scanned >= budget || out.length >= budget };
  }

function collectTexts() {
    const out = [];
    const root = document.body || document.documentElement;
    if (!root) return out;
    const res = collectTextsInRoot(root, MAX_SCAN_NODES, new Set(), out);
    __locusCtx.lastSnapshotCapped = res.capped;
    rematchStats.scannedNodes += res.scanned;
    return out;
  }

function collectTextsIncremental(dirtyRoots) {
    if (__locusCtx.forceNextIncrementalThrow) {
      __locusCtx.forceNextIncrementalThrow = false;
      throw new Error("injected-incremental-failure");
    }
    if (!__locusCtx.hasFullSnapshot || __locusCtx.lastSnapshotCapped || !dirtyRoots || !dirtyRoots.size) return null;
    const raw = [];
    for (const r of dirtyRoots) {
      if (!r || r.nodeType !== 1 || !r.isConnected) return null;
      if (r === document.documentElement || r === document.body) return null;
      if (__locusCtx.isOurNode(r) || SKIP_TAGS.has(r.tagName)) continue;
      if (r.closest && r.closest("script,style,noscript,template,head,locus-root")) continue;
      raw.push(r);
    }
    if (!raw.length) return Array.from(__locusCtx.matchedNodes.values());
    const roots = raw.filter(function (a, i) {
      for (let j = 0; j < raw.length; j++) {
        if (i === j) continue;
        if (raw[j] === a && j < i) return false;
        if (raw[j] !== a && raw[j].contains(a)) return false;
      }
      return true;
    });
    if (!roots.length || roots.length > MAX_INCREMENTAL_ROOTS) return null;

    const ancestorComposites = new Set();
    for (let i = 0; i < roots.length; i++) {
      const p = roots[i].parentElement;
      if (p && p !== document.body && p !== document.documentElement && !__locusCtx.isOurNode(p) && !SKIP_TAGS.has(p.tagName)) {
        ancestorComposites.add(p);
      }
    }

    const nextMap = new Map();
    __locusCtx.matchedNodes.forEach(function (entry, key) {
      if (!entry || !entry.el || !entry.el.isConnected) return;
      if (entry.node && (!entry.node.isConnected || entry.node.parentElement !== entry.el)) return;
      if (entry.composite && ancestorComposites.has(entry.el)) return;
      for (let i = 0; i < roots.length; i++) {
        if (roots[i] === entry.el || roots[i].contains(entry.el)) return;
      }
      nextMap.set(key, entry);
    });

    if (nextMap.size >= MAX_SCAN_NODES) return null;
    const composites = new Set();
    const fresh = [];
    let totalScanned = 0;
    for (let i = 0; i < roots.length; i++) {
      const remaining = MAX_SCAN_NODES - nextMap.size - fresh.length;
      const res = collectTextsInRoot(roots[i], remaining, composites, fresh);
      totalScanned += res.scanned;
      if (res.capped || nextMap.size + totalScanned >= MAX_SCAN_NODES || nextMap.size + fresh.length >= MAX_SCAN_NODES) {
        return null;
      }
    }

    for (let i = 0; i < fresh.length; i++) {
      const node = fresh[i];
      const key = node.node || node.el;
      const old = __locusCtx.matchedNodes.get(key);
      if (old && old.el === node.el && old.trimmed === node.trimmed) {
        old.display = node.display;
        nextMap.set(key, old);
      } else {
        nextMap.set(key, node);
      }
    }

    ancestorComposites.forEach(function (a) {
      if (composites.has(a) || nextMap.has(a) || !__locusCtx.isVisible(a)) return;
      const text = compositeNumber(a);
      if (!text) return;
      let hasEligibleTrigger = false;
      const w = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const p = n.parentElement;
        if (!p || (p !== a && p.parentElement !== a) || !__locusCtx.isVisible(p)) continue;
        const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
        if (!t) continue;
        if (t !== text) { hasEligibleTrigger = true; break; }
      }
      if (!hasEligibleTrigger) return;
      const old = __locusCtx.matchedNodes.get(a);
      if (old && old.el === a && old.trimmed === text) {
        nextMap.set(a, old);
      } else {
        nextMap.set(a, { el: a, composite: true, trimmed: text, loose: parseLooseNumber(text) });
      }
    });

    rematchStats.scannedNodes += totalScanned;
    return Array.from(nextMap.values());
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
      const bucket = key && !isTooLarge(key) && !__locusCtx.isOurNode(key) ? key : null;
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
      if (!el || !el.isConnected || __locusCtx.isOurNode(el) || isTooLarge(el)) continue;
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
    if (!el || !el.isConnected || __locusCtx.isOurNode(el) || isTooLarge(el)) return;
    if (SKIP_TAGS.has(el.tagName) || el.tagName === "HTML" || el.tagName === "BODY") return;
    const m = getMapping(record.id);
    if (m.containers.some(function (c) { return c.reason === "data"; })) return;
    if (elementAlreadyDataMatched(el, record.id)) return;
    const fields = record._fields || [];
    const owners = getOwnerMap();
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
    if (isTooLarge(target) || __locusCtx.isOurNode(target) || SKIP_TAGS.has(target.tagName)) return;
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
      if (!container || isTooLarge(container) || __locusCtx.isOurNode(container)) continue;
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
      if (!el || isTooLarge(el) || __locusCtx.isOurNode(el)) return;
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
      __locusCtx.reportDebug("match", err);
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

function rematchRecords(fieldsOnly = false, dirtyRoots = null) {
    const t0 = performance.now();
    const previous = state.mappings;
    state.mappings = new Map();
    state.fieldHits = [];
    let nodes = null;
    let usedIncremental = false;
    if (dirtyRoots && dirtyRoots.size) {
      let threw = false;
      try {
        nodes = collectTextsIncremental(dirtyRoots);
      } catch (_) {
        threw = true;
        nodes = null;
      }
      if (nodes) {
        usedIncremental = true;
      } else {
        rematchStats.fallbackCount++;
        void threw;
      }
    }
    if (!usedIncremental) {
      nodes = collectTexts().map(function (node) {
        const old = __locusCtx.matchedNodes.get(node.node || node.el);
        if (old && old.el === node.el && old.trimmed === node.trimmed) {
          old.display = node.display;
          return old;
        }
        return node;
      });
      __locusCtx.hasFullSnapshot = true;
    }
    const previousNodes = new Set(__locusCtx.matchedNodes.values());
    __locusCtx.matchedNodes = new Map(nodes.map(function (node) { return [node.node || node.el, node]; }));
    const scan = { owners: getOwnerMap(), nodes: nodes, hits: new Map(),
      liveNodes: new Set(nodes), changedNodes: nodes.filter(function (node) { return !previousNodes.has(node); }) };
    for (const record of state.records) matchRecord(record, scan);
    // Also discard skipped values (e.g. newly shared text), so re-enabling them
    // cannot reuse scores from a snapshot they did not observe.
    for (const key of fieldMatchCache.keys()) {
      if (!scan.hits.has(key)) fieldMatchCache.delete(key);
    }
    __locusCtx.reconcileTables();
    reconcileRequestRegions();
    if (fieldsOnly) state.mappings = previous;
    rematchStats.count++;
    if (usedIncremental) rematchStats.incrementalCount++;
    else rematchStats.fullCount++;
    rematchStats.totalMs += performance.now() - t0;
  }

function scheduleMatch() {
    if (!__locusCtx.mutTimer) __locusCtx.mutTimer = setTimeout(flushMutations, 120);
  }

function visibilityStyleSig(cssText) {
    if (!cssText) return "";
    const parts = String(cssText).split(";");
    const map = Object.create(null);
    for (let i = 0; i < parts.length; i++) {
      const idx = parts[i].indexOf(":");
      if (idx <= 0) continue;
      const prop = parts[i].slice(0, idx).trim().toLowerCase();
      if (!VIS_STYLE_PROPS.has(prop)) continue;
      let val = parts[i].slice(idx + 1).trim().toLowerCase().replace(/\s+/g, " ");
      if (prop === "opacity") {
        const num = parseFloat(val);
        if (isFinite(num)) val = num === 0 ? "0" : "1";
      }
      map[prop] = val;
    }
    const keys = Object.keys(map).sort();
    if (!keys.length) return "";
    return keys.map(function (k) { return k + ":" + map[k]; }).join(";");
  }

function hasAttrVisibilityChange(el) {
    try {
      if (!__locusCtx.hasFullSnapshot || __locusCtx.lastSnapshotCapped) return true;
      if (!el || !el.isConnected) return true;
      if (el === document.documentElement || el === document.body) return true;
      if ((el.matches && el.matches("table, .el-table")) || (el.querySelector && el.querySelector("table, .el-table"))) {
        const tbls = el.matches("table, .el-table") ? [el] : el.querySelectorAll("table, .el-table");
        for (let i = 0; i < tbls.length; i++) {
          const vis = __locusCtx.isVisible(tbls[i]);
          if (!__locusCtx.tableVisibility.has(tbls[i]) || __locusCtx.tableVisibility.get(tbls[i]) !== vis) return true;
        }
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          const p = node.parentElement;
          if (!p || SKIP_TAGS.has(p.tagName) || __locusCtx.isOurNode(p)) return NodeFilter.FILTER_REJECT;
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let checked = 0;
      let node;
      while ((node = walker.nextNode())) {
        if (++checked > CLASS_CHECK_LIMIT) return true;
        const p = node.parentElement;
        const disp = __locusCtx.visibleDisplay(p);
        const prev = __locusCtx.matchedNodes.get(node);
        if (!!disp !== !!prev) return true;
        if (disp && prev && prev.display && prev.display !== disp) return true;
      }
      return false;
    } catch (_) {
      return true;
    }
  }

function collectDirtyRoots(batch, changedClassTargets) {
    const roots = new Set();
    for (let i = 0; i < batch.length; i++) {
      const m = batch[i];
      const t = m.target;
      if (m.type === "childList") {
        const el = t && t.nodeType === 1 ? t : (t && t.parentElement);
        if (el) roots.add(el);
      } else if (m.type === "characterData") {
        if (t && t.parentElement) roots.add(t.parentElement);
      } else if (m.type === "attributes") {
        if (t && t.nodeType === 1) roots.add(t);
      }
    }
    for (let i = 0; i < changedClassTargets.length; i++) {
      roots.add(changedClassTargets[i]);
    }
    return roots;
  }

function flushMutations() {
    const batch = __locusCtx.pendingMuts;
    __locusCtx.pendingMuts = [];
    const overflow = __locusCtx.pendingMutsOverflow;
    __locusCtx.pendingMutsOverflow = false;
    const classTargets = Array.from(pendingClassTargets);
    pendingClassTargets.clear();
    const needRecordMatch = __locusCtx.pendingRecordMatch;
    __locusCtx.pendingRecordMatch = false;
    __locusCtx.mutTimer = null;
    try {
      const now = Date.now();
      const changedClassTargets = [];
      if (state.records.length && classTargets.length) {
        for (let i = 0; i < classTargets.length; i++) {
          if (hasAttrVisibilityChange(classTargets[i])) changedClassTargets.push(classTargets[i]);
        }
      }
      if (!needRecordMatch && !batch.length && !changedClassTargets.length) return;
      // A DOM change can invalidate old regions or reveal a cached response long
      // after capture. Share one bounded snapshot across all retained requests.
      if (state.records.length) {
        const dirtyRoots = (needRecordMatch || overflow) ? null : collectDirtyRoots(batch, changedClassTargets);
        rematchRecords(false, dirtyRoots);
      }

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
                if (!__locusCtx.isOurNode(n)) roots.add(n);
              } else if (n.nodeType === 3 && n.parentElement && !__locusCtx.isOurNode(n.parentElement)) {
                roots.add(n.parentElement);
              }
            }
          } else if (m.type === "characterData" && m.target && m.target.parentElement && !__locusCtx.isOurNode(m.target.parentElement)) {
            roots.add(m.target.parentElement);
          }
        }
        roots.forEach(function (el) {
          addTimingMapping(newest, el);
        });
      }

      if (state.annotateOn) __locusCtx.renderOverlays();
      __locusCtx.refreshFieldDisplay();
      if (isTop) __locusCtx.renderPanelSoft();
      __locusCtx.updateDebug();
    } catch (err) { __locusCtx.reportDebug("mutations", err); }
  }

function allOurNodes(list) {
    for (let i = 0; i < list.length; i++) if (!__locusCtx.isOurNode(list[i])) return false;
    return true;
  }

function isTableRelated(el) {
    return !!(el && el.closest && el.closest("td, th, table, .el-table"));
  }

function startObserver() {
    const root = document.documentElement;
    if (!root || startObserver.started) return;
    startObserver.started = true;
    try {
      const obs = new MutationObserver(function (mutations) {
        let dirty = false;
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          const target = m.target;
          if (target && __locusCtx.isOurNode(target)) continue;
          if (m.type === "childList") {
            if (allOurNodes(m.addedNodes) && allOurNodes(m.removedNodes)) continue;
            __locusCtx.pendingMuts.push(m);
            dirty = true;
            continue;
          }
          if (m.type === "characterData") {
            if (m.oldValue === target.nodeValue) continue;
            __locusCtx.pendingMuts.push(m);
            dirty = true;
            continue;
          }
          if (m.type === "attributes") {
            const attr = m.attributeName;
            if (attr === "style") {
              if (headerPads.has(target)) continue;
              const curStyle = target && target.getAttribute ? target.getAttribute("style") : "";
              if (visibilityStyleSig(m.oldValue) === visibilityStyleSig(curStyle)) continue;
              __locusCtx.pendingMuts.push(m);
              dirty = true;
            } else if (attr === "class") {
              const curClass = target && target.getAttribute ? target.getAttribute("class") : "";
              if (m.oldValue === curClass) continue;
              if (target && target.nodeType === 1 && target.firstChild === null && !(target.matches && target.matches("table, .el-table"))) continue;
              if (target && target.nodeType === 1) {
                pendingClassTargets.add(target);
                dirty = true;
              }
            } else if (attr === "title") {
              const curTitle = target && target.getAttribute ? target.getAttribute("title") : "";
              if (m.oldValue === curTitle || !isTableRelated(target)) continue;
              __locusCtx.pendingMuts.push(m);
              dirty = true;
            } else if (attr === "hidden") {
              __locusCtx.pendingMuts.push(m);
              dirty = true;
            } else if (attr === "aria-valuenow") {
              const curVal = target && target.getAttribute ? target.getAttribute("aria-valuenow") : "";
              if (m.oldValue === curVal) continue;
              __locusCtx.pendingMuts.push(m);
              dirty = true;
            }
          }
        }
        if (__locusCtx.pendingMuts.length > 400) {
          __locusCtx.pendingMuts = __locusCtx.pendingMuts.slice(-200);
          __locusCtx.pendingMutsOverflow = true;
        }
        if (dirty || __locusCtx.pendingMuts.length || pendingClassTargets.size) scheduleMatch();
      });
      obs.observe(root, { childList: true, subtree: true, characterData: true, characterDataOldValue: true,
        attributes: true, attributeOldValue: true, attributeFilter: ["hidden", "style", "class", "title", "aria-valuenow"] });
    } catch (err) { __locusCtx.reportDebug("observer", err); }
  }
  __locusCtx.hasCjk = hasCjk;
  __locusCtx.trimFixed = trimFixed;
  __locusCtx.numberForms = numberForms;
  __locusCtx.parseLooseNumber = parseLooseNumber;
  __locusCtx.numbersClose = numbersClose;
  __locusCtx.fieldWeight = fieldWeight;
  __locusCtx.extractFields = extractFields;
  __locusCtx.ensureFields = ensureFields;
  __locusCtx.numericString = numericString;
  __locusCtx.requestFamily = requestFamily;
  __locusCtx.buildOwnerMap = buildOwnerMap;
  __locusCtx.getOwnerMap = getOwnerMap;
  __locusCtx.compositeNumber = compositeNumber;
  __locusCtx.collectTextsInRoot = collectTextsInRoot;
  __locusCtx.collectTexts = collectTexts;
  __locusCtx.collectTextsIncremental = collectTextsIncremental;
  __locusCtx.scoreFieldNode = scoreFieldNode;
  __locusCtx.mergeEntryGroup = mergeEntryGroup;
  __locusCtx.clusterBy = clusterBy;
  __locusCtx.promoteContainers = promoteContainers;
  __locusCtx.setFieldHits = setFieldHits;
  __locusCtx.contentTypeOf = contentTypeOf;
  __locusCtx.hasBoundary = hasBoundary;
  __locusCtx.textHasValue = textHasValue;
  __locusCtx.isTooLarge = isTooLarge;
  __locusCtx.walkUpToBlock = walkUpToBlock;
  __locusCtx.lca = lca;
  __locusCtx.nearestCommonContainers = nearestCommonContainers;
  __locusCtx.getMapping = getMapping;
  __locusCtx.overlaps = overlaps;
  __locusCtx.elementAlreadyDataMatched = elementAlreadyDataMatched;
  __locusCtx.purgeOverlappingTiming = purgeOverlappingTiming;
  __locusCtx.setDataMapping = setDataMapping;
  __locusCtx.addTimingMapping = addTimingMapping;
  __locusCtx.matchRecord = matchRecord;
  __locusCtx.reconcileRequestRegions = reconcileRequestRegions;
  __locusCtx.rematchRecords = rematchRecords;
  __locusCtx.scheduleMatch = scheduleMatch;
  __locusCtx.visibilityStyleSig = visibilityStyleSig;
  __locusCtx.hasAttrVisibilityChange = hasAttrVisibilityChange;
  __locusCtx.collectDirtyRoots = collectDirtyRoots;
  __locusCtx.flushMutations = flushMutations;
  __locusCtx.allOurNodes = allOurNodes;
  __locusCtx.isTableRelated = isTableRelated;
  __locusCtx.startObserver = startObserver;
}
  app.installMatcher = installMatcher;
})(typeof globalThis !== "undefined" ? globalThis : this);
