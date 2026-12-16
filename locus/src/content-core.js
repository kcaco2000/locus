/**
 * Shared constants, state, and formatters for the Locus content script.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function createContext() {
const MAX_RECORDS = 500;
const TIMING_WINDOW_MS = 1500;
const MAX_SCAN_NODES = 8000;
const HOST_TAG = "locus-root";
const isTop = window === window.top;
const LocusFieldMode = globalThis.LocusFieldMode;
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
const state = {
    records: [],
    mappings: new Map(),
    annotateOn: false,
    panelOpen: false,
    inspectOn: false,
    inspectRestorePanel: false,
    inspectedField: null,
    fieldMode: LocusFieldMode.DEFAULT,
    fieldHits: [],
    urlRules: { keepQuery: true, rules: [] },
    selectedId: null,
    view: "list",
    sort: "new",
    listRatio: 0.4,
    panelWidth: 0,
    panelHeight: 0,
    filters: { q: "", method: "", status: "", minDuration: 0 },
    hiddenEndpoints: [],
    hiddenOpen: false,
    collapsedSections: new Set(["request-headers", "field-paths", "response-headers"]),
    collapsePref: {
      "request-params": false,
      "request-headers": true,
      "field-paths": true,
      "response-headers": true,
      "response-body": false
    },
    host: null,
    uiBound: false
  };
const fieldMatchCache = new Map();
const recordsById = new Map();
const recordCache = new WeakMap();
let fieldHitsByEl = new WeakMap();
let fieldHitsByLabel = new WeakMap();
let matchedNodes = new Map();
let hasFullSnapshot = false;
let lastSnapshotCapped = false;
let tableVisibility = new WeakMap();
let recordsVersion = 0;
let cachedOwnerVersion = -1;
let cachedOwnerMap = null;
let forceNextIncrementalThrow = false;
const rematchStats = { count: 0, totalMs: 0, scannedNodes: 0, incrementalCount: 0, fullCount: 0, fallbackCount: 0 };
const MAX_INCREMENTAL_ROOTS = 24;
const VIS_STYLE_PROPS = new Set([
    "display", "visibility", "opacity", "content-visibility",
    "width", "height", "max-width", "max-height", "min-width", "min-height"
  ]);
const CLASS_CHECK_LIMIT = 200;
let mutTimer = null;
let pendingMuts = [];
let pendingMutsOverflow = false;
const pendingClassTargets = new Set();
let pendingRecordMatch = false;
let regionResizeObserver = null;
let regionResizeObserved = new Set();
const displayHits = new Map();
const columnViews = new Map();
const rowHeaderViews = new Map();
const detailViews = new Map();
const headerPads = new Map();
const LABEL_H = 16;
const LABEL_PAD = 20;
let fieldHoverSignals = null;
let columnSignals = null;
let columnFrame = 0;
let columnLeaveTimer = 0;
let activeColumn = null;
let activeFieldCard = null;
let labelGesture = 0;
let labelClick = null;
let labelCopiedAt = { leaf: "", time: 0 };
let posRaf = 0;
let searchTimer = null;
let hiddenWriteSeq = 0;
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
    searchTimer: null,
    pinned: false,
    pinLeft: null,
    pinTop: null,
    pinWidth: null,
    pinHeight: null
  };
  const __ctx = {};
  __ctx.MAX_RECORDS = MAX_RECORDS;
  __ctx.TIMING_WINDOW_MS = TIMING_WINDOW_MS;
  __ctx.MAX_SCAN_NODES = MAX_SCAN_NODES;
  __ctx.HOST_TAG = HOST_TAG;
  __ctx.isTop = isTop;
  __ctx.LocusFieldMode = LocusFieldMode;
  __ctx.PALETTE = PALETTE;
  __ctx.STOP_WORDS = STOP_WORDS;
  __ctx.BLOCK_TAGS = BLOCK_TAGS;
  __ctx.SKIP_TAGS = SKIP_TAGS;
  __ctx.state = state;
  __ctx.fieldMatchCache = fieldMatchCache;
  __ctx.recordsById = recordsById;
  __ctx.recordCache = recordCache;
  __ctx.fieldHitsByEl = fieldHitsByEl;
  __ctx.fieldHitsByLabel = fieldHitsByLabel;
  __ctx.matchedNodes = matchedNodes;
  __ctx.hasFullSnapshot = hasFullSnapshot;
  __ctx.lastSnapshotCapped = lastSnapshotCapped;
  __ctx.tableVisibility = tableVisibility;
  __ctx.recordsVersion = recordsVersion;
  __ctx.cachedOwnerVersion = cachedOwnerVersion;
  __ctx.cachedOwnerMap = cachedOwnerMap;
  __ctx.forceNextIncrementalThrow = forceNextIncrementalThrow;
  __ctx.rematchStats = rematchStats;
  __ctx.MAX_INCREMENTAL_ROOTS = MAX_INCREMENTAL_ROOTS;
  __ctx.VIS_STYLE_PROPS = VIS_STYLE_PROPS;
  __ctx.CLASS_CHECK_LIMIT = CLASS_CHECK_LIMIT;
  __ctx.mutTimer = mutTimer;
  __ctx.pendingMuts = pendingMuts;
  __ctx.pendingMutsOverflow = pendingMutsOverflow;
  __ctx.pendingClassTargets = pendingClassTargets;
  __ctx.pendingRecordMatch = pendingRecordMatch;
  __ctx.regionResizeObserver = regionResizeObserver;
  __ctx.regionResizeObserved = regionResizeObserved;
  __ctx.displayHits = displayHits;
  __ctx.columnViews = columnViews;
  __ctx.rowHeaderViews = rowHeaderViews;
  __ctx.detailViews = detailViews;
  __ctx.headerPads = headerPads;
  __ctx.LABEL_H = LABEL_H;
  __ctx.LABEL_PAD = LABEL_PAD;
  __ctx.fieldHoverSignals = fieldHoverSignals;
  __ctx.columnSignals = columnSignals;
  __ctx.columnFrame = columnFrame;
  __ctx.columnLeaveTimer = columnLeaveTimer;
  __ctx.activeColumn = activeColumn;
  __ctx.activeFieldCard = activeFieldCard;
  __ctx.labelGesture = labelGesture;
  __ctx.labelClick = labelClick;
  __ctx.labelCopiedAt = labelCopiedAt;
  __ctx.posRaf = posRaf;
  __ctx.searchTimer = searchTimer;
  __ctx.hiddenWriteSeq = hiddenWriteSeq;
  __ctx.modalState = modalState;
  __ctx.CSS = (globalThis.__LocusApp && globalThis.__LocusApp.CSS) || "";
  return __ctx;
}
function installCore(__locusCtx) {
  const HOST_TAG = __locusCtx.HOST_TAG;
  const PALETTE = __locusCtx.PALETTE;
  const state = __locusCtx.state;
  const recordsById = __locusCtx.recordsById;
  const recordCache = __locusCtx.recordCache;

function reportDebug(scope, err) {
    try {
      if (globalThis.LocusDebug) LocusDebug.error(scope, err);
      if (__locusCtx.syncErrorCount) __locusCtx.syncErrorCount();
    } catch (_) {}
  }

function bumpRecordsVersion() {
    __locusCtx.recordsVersion++;
  }

function rebuildRecordIndex() {
    recordsById.clear();
    for (let i = 0; i < state.records.length; i++) {
      const rec = state.records[i];
      if (rec && rec.id) recordsById.set(rec.id, rec);
    }
  }

function recordById(id) {
    if (!id) return null;
    const hit = recordsById.get(id);
    if (hit) return hit;
    for (let i = state.records.length - 1; i >= 0; i--) {
      if (state.records[i] && state.records[i].id === id) {
        recordsById.set(id, state.records[i]);
        return state.records[i];
      }
    }
    return null;
  }

function getRecordCache(rec) {
    if (!rec || typeof rec !== "object") return null;
    let entry = recordCache.get(rec);
    if (!entry || entry.body !== rec.responseBody) {
      entry = {
        body: rec.responseBody,
        jsonParsed: false,
        jsonValue: null,
        fields: null,
        recordArrays: null,
        objectScopes: null,
        searchQ: null,
        searchHit: undefined
      };
      recordCache.set(rec, entry);
    }
    return entry;
  }

function parsedRecordJson(rec) {
    const cache = getRecordCache(rec);
    if (!cache) return null;
    if (!cache.jsonParsed) {
      cache.jsonParsed = true;
      const body = rec.responseBody;
      if (typeof body === "string" && body) {
        const ct = headerValue(rec.responseHeaders, "content-type").toLowerCase();
        if (ct.indexOf("json") !== -1 || /^\s*[{[]/.test(body)) {
          try { cache.jsonValue = JSON.parse(body); } catch (_) { cache.jsonValue = null; }
        }
      }
    }
    return cache.jsonValue;
  }

function rebuildFieldHitIndex() {
    const byEl = new WeakMap();
    const byLabel = new WeakMap();
    for (let i = 0; i < state.fieldHits.length; i++) {
      const h = state.fieldHits[i];
      if (!h) continue;
      if (h.el) {
        let list = byEl.get(h.el);
        if (!list) { list = []; byEl.set(h.el, list); }
        list.push(h);
      }
      if (h.labelEl) {
        let list = byLabel.get(h.labelEl);
        if (!list) { list = []; byLabel.set(h.labelEl, list); }
        list.push(h);
      }
    }
    __locusCtx.fieldHitsByEl = byEl;
    __locusCtx.fieldHitsByLabel = byLabel;
  }

function formatDuration(ms) {
    if (globalThis.LocusDuration && typeof globalThis.LocusDuration.format === "function") {
      return globalThis.LocusDuration.format(ms);
    }
    return String(ms || 0) + " ms";
  }

function leafName(path) {
    const parts = String(path || "").split(".");
    for (let i = parts.length - 1; i >= 0; i--) {
      const bare = parts[i].replace(/\[\d*\]/g, "");
      if (bare) return bare;
    }
    return "";
  }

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

function visibleDisplay(el) {
    try {
      if (!el || !el.isConnected) return "";
      if (isOurNode(el)) return "";
      const style = window.getComputedStyle(el);
      if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return "";
      const r = el.getBoundingClientRect();
      return (r.width > 0 || r.height > 0 || el.offsetWidth > 0 || el.offsetHeight > 0) ? (style.display || "block") : "";
    } catch (_) {
      return "";
    }
  }

function isVisible(el) {
    return !!visibleDisplay(el);
  }

function toCurl(rec) {
    const quote = function (s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; };
    let cmd = "curl " + quote(rec.url);
    if (rec.method && rec.method !== "GET") cmd += " -X " + rec.method;
    const headers = rec.requestHeaders || {};
    const ct = headerValue(headers, "content-type");
    const isForm = rec.requestBodyKind === "form" || /multipart\/form-data/i.test(ct);
    const formFields = isForm && rec.requestBody ? parseMaybeJson(rec.requestBody) : null;
    const emitMultipart = !!(formFields && typeof formFields === "object" && !Array.isArray(formFields));
    Object.keys(headers).forEach(function (k) {
      if (/^content-length$/i.test(k)) return;
      if (emitMultipart && /^content-type$/i.test(k)) return;
      cmd += " -H " + quote(k + ": " + String(headers[k]));
    });
    if (emitMultipart) {
      Object.keys(formFields).forEach(function (k) {
        const val = formFields[k];
        const list = Array.isArray(val) ? val : [val];
        for (let i = 0; i < list.length; i++) {
          cmd += " -F " + quote(k + "=" + String(list[i]));
        }
      });
    } else if (rec.requestBody) {
      cmd += " --data-raw " + quote(rec.requestBody);
    }
    return cmd;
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

function cssEscapeId(value) {
    const str = String(value);
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(str);
    return str.replace(/([^a-zA-Z0-9_-])/g, function (ch) { return "\\" + ch; })
      .replace(/^(\d)/, function (_m, d) { return "\\3" + d + " "; });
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
  __locusCtx.reportDebug = reportDebug;
  __locusCtx.bumpRecordsVersion = bumpRecordsVersion;
  __locusCtx.rebuildRecordIndex = rebuildRecordIndex;
  __locusCtx.recordById = recordById;
  __locusCtx.getRecordCache = getRecordCache;
  __locusCtx.parsedRecordJson = parsedRecordJson;
  __locusCtx.rebuildFieldHitIndex = rebuildFieldHitIndex;
  __locusCtx.formatDuration = formatDuration;
  __locusCtx.leafName = leafName;
  __locusCtx.colorFor = colorFor;
  __locusCtx.esc = esc;
  __locusCtx.urlPath = urlPath;
  __locusCtx.pathnameOnly = pathnameOnly;
  __locusCtx.normalizeEndpoint = normalizeEndpoint;
  __locusCtx.parseQuery = parseQuery;
  __locusCtx.statusClass = statusClass;
  __locusCtx.isOurNode = isOurNode;
  __locusCtx.visibleDisplay = visibleDisplay;
  __locusCtx.isVisible = isVisible;
  __locusCtx.toCurl = toCurl;
  __locusCtx.assignParam = assignParam;
  __locusCtx.headerValue = headerValue;
  __locusCtx.queryObject = queryObject;
  __locusCtx.parseMaybeJson = parseMaybeJson;
  __locusCtx.parseUrlEncoded = parseUrlEncoded;
  __locusCtx.bodyIsPresent = bodyIsPresent;
  __locusCtx.usesRequestBody = usesRequestBody;
  __locusCtx.formatRequestParams = formatRequestParams;
  __locusCtx.formatResponseBody = formatResponseBody;
  __locusCtx.cssEscapeId = cssEscapeId;
  __locusCtx.cssPath = cssPath;
}
  app.createContext = createContext;
  app.installCore = installCore;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createContext: createContext, installCore: installCore };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
