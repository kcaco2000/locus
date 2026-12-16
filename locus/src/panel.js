/**
 * Request list, detail panel, and hidden endpoints.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installPanel(__locusCtx) {
  const isTop = __locusCtx.isTop;
  const state = __locusCtx.state;
  let lastDetailsSig = "";
  let durationSaveTimer = 0;

function resetPanelDetailsCache() {
    lastDetailsSig = "";
  }

  const COLLAPSE_DEFAULTS = {
    "request-params": false,
    "request-headers": true,
    "field-paths": true,
    "response-headers": true,
    "response-body": false
  };
  const COLLAPSE_KEYS = ["request-params", "request-headers", "field-paths", "response-headers", "response-body"];
  let collapseEpoch = 0;

function applyCollapsePref(saved) {
    const pref = {};
    const next = new Set();
    for (let i = 0; i < COLLAPSE_KEYS.length; i++) {
      const key = COLLAPSE_KEYS[i];
      const value = saved && typeof saved[key] === "boolean" ? saved[key] : COLLAPSE_DEFAULTS[key];
      pref[key] = value;
      if (value) next.add(key);
    }
    state.collapsePref = pref;
    state.collapsedSections = next;
  }

function saveCollapsePref() {
    if (!state.collapsePref) applyCollapsePref(null);
    collapseEpoch++;
    try {
      chrome.storage.local.set({ collapsedSections: state.collapsePref }, function () {
        void chrome.runtime.lastError;
      });
    } catch (err) { __locusCtx.reportDebug("storage", err); }
  }

function collapsePrefMatches(saved) {
    const current = state.collapsePref || {};
    for (let i = 0; i < COLLAPSE_KEYS.length; i++) {
      const key = COLLAPSE_KEYS[i];
      const value = saved && typeof saved[key] === "boolean" ? saved[key] : COLLAPSE_DEFAULTS[key];
      if (!!current[key] !== value) return false;
    }
    return true;
  }

function loadCollapsedSections() {
    try {
      const epoch = collapseEpoch;
      chrome.storage.local.get("collapsedSections", function (data) {
        void chrome.runtime.lastError;
        if (epoch !== collapseEpoch) return;
        const saved = data && data.collapsedSections;
        if (collapsePrefMatches(saved)) return;
        applyCollapsePref(saved);
        if (isTop && state.panelOpen) {
          resetPanelDetailsCache();
          __locusCtx.renderPanel(false);
        }
      });
      if (!loadCollapsedSections.bound) {
        loadCollapsedSections.bound = true;
        chrome.storage.onChanged.addListener(function (changes, area) {
          if (area !== "local" || !changes.collapsedSections) return;
          const saved = changes.collapsedSections.newValue;
          if (collapsePrefMatches(saved)) return;
          applyCollapsePref(saved);
          if (isTop && state.panelOpen) {
            resetPanelDetailsCache();
            __locusCtx.renderPanel(false);
          }
        });
      }
    } catch (err) { __locusCtx.reportDebug("storage", err); }
  }

function minDurationMs() {
    const n = Number(state.filters.minDuration);
    if (!isFinite(n) || n <= 0) return 0;
    return n;
  }

function persistMinDuration(ms) {
    try {
      chrome.storage.local.set({ minDurationMs: ms }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  }

function setMinDuration(ms, opts) {
    const n = Number(ms);
    const next = isFinite(n) && n > 0 ? n : 0;
    if (opts && opts.skipIfSame && next === minDurationMs()) return;
    state.filters.minDuration = next;
    clearTimeout(durationSaveTimer);
    if (opts && opts.debounceStorage) {
      durationSaveTimer = setTimeout(function () {
        durationSaveTimer = 0;
        persistMinDuration(state.filters.minDuration);
      }, 150);
    } else {
      persistMinDuration(next);
    }
    if (isTop && state.panelOpen) renderPanel(false);
    __locusCtx.updateDebug();
  }

function sortMode() {
    if (state.sort === "slow" || state.sort === "fast") return state.sort;
    return "new";
  }

function durationMs(record) {
    const n = Number(record && record.duration);
    if (!isFinite(n) || n < 0) return 0;
    return n;
  }

function passesDuration(record) {
    const min = minDurationMs();
    if (!min) return true;
    if (!record || record.pending) return false;
    const duration = Number(record.duration);
    if (!isFinite(duration)) return false;
    return duration > min;
  }

function queryText() {
    return (state.filters.q || "").trim().toLowerCase();
  }

function cheapSearchBlob(rec) {
    return ((rec.method || "") + " " + (rec.url || "") + " " + (rec.requestBody || "") + " " + (rec.status || "")).toLowerCase();
  }

function fieldLeaf(path) {
    const leaf = __locusCtx.leafName(path);
    if (!leaf || leaf === "text" || leaf === "value") return "";
    return leaf;
  }

function responseSearchHit(rec, q) {
    if (!rec || !q) return null;
    const cache = __locusCtx.getRecordCache(rec);
    if (cache && cache.searchQ === q && cache.searchHit !== undefined) return cache.searchHit;
    let hit = null;
    const fields = __locusCtx.ensureFields(rec);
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
    if (cache) {
      cache.searchQ = q;
      cache.searchHit = hit;
    }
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
    if (at < 0) return __locusCtx.esc(raw);
    return __locusCtx.esc(raw.slice(0, at)) + '<mark class="hl">' + __locusCtx.esc(raw.slice(at, at + q.length)) + "</mark>" + __locusCtx.esc(raw.slice(at + q.length));
  }

function searchSubHtml(rec) {
    const hit = responseHintFor(rec);
    if (!hit) return "";
    const q = queryText();
    if (hit.text && hit.text.toLowerCase().indexOf(q) !== -1 && hit.leaf) {
      return '<span class="sub">' + __locusCtx.esc(hit.leaf) + " · " + markQuery(searchSnippet(hit.text, q), q) + "</span>";
    }
    if (hit.leaf) return '<span class="sub">' + __locusCtx.esc(hit.leaf) + "</span>";
    if (hit.path) return '<span class="sub">' + __locusCtx.esc(hit.path) + "</span>";
    return '<span class="sub">响应正文</span>';
  }

function searchReasonHtml(rec) {
    const hit = responseHintFor(rec);
    if (!hit) return "";
    if (hit.path) return '<div class="reason">命中响应字段 ' + __locusCtx.esc(hit.path) + "</div>";
    return '<div class="reason">命中响应正文</div>';
  }

function endpointKey(rec) {
    if (!rec) return "";
    return (rec.method || "GET").toUpperCase() + " " + __locusCtx.normalizeEndpoint(rec.url || "");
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
    __locusCtx.hiddenWriteSeq++;
    try {
      chrome.storage.local.set({ hiddenEndpoints: state.hiddenEndpoints.slice() }, function () {
        void chrome.runtime.lastError;
      });
    } catch (err) { __locusCtx.reportDebug("storage", err); }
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
    __locusCtx.rebuildRecordIndex();
    __locusCtx.bumpRecordsVersion();
    if (state.selectedId && dropped.indexOf(state.selectedId) !== -1) state.selectedId = null;
    if (state.inspectedField && dropped.indexOf(state.inspectedField.recordId) !== -1) state.inspectedField = null;
    resetPanelDetailsCache();
    try {
      chrome.runtime.sendMessage({ type: "drop-records", ids: dropped }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
    try {
      __locusCtx.rematchRecords();
      __locusCtx.renderOverlays();
      __locusCtx.refreshFieldDisplay();
    } catch (err) { __locusCtx.reportDebug("fields", err); }
    return true;
  }

function applyHiddenList(list) {
    const next = normalizeHiddenList(list);
    if (sameHidden(next)) return;
    state.hiddenEndpoints = next;
    if (!next.length) state.hiddenOpen = false;
    forgetHiddenRecords();
    if (isTop && state.panelOpen) renderPanel(false);
    __locusCtx.updateDebug();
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
    __locusCtx.toast("已隐藏 " + part.method + " " + part.path);
    __locusCtx.updateDebug();
  }

function restoreEndpoint(key) {
    const idx = state.hiddenEndpoints.indexOf(key);
    if (idx < 0) return;
    state.hiddenEndpoints.splice(idx, 1);
    if (!state.hiddenEndpoints.length) state.hiddenOpen = false;
    persistHidden();
    if (isTop && state.panelOpen) renderPanel(false);
    __locusCtx.toast("已恢复，之后的请求会重新出现");
    __locusCtx.updateDebug();
  }

function hiddenPopHtml() {
    const rows = state.hiddenEndpoints.map(function (key) {
      const part = splitEndpointKey(key);
      return '<div class="hide-row">' +
        '<span class="chip ' + __locusCtx.esc(part.method.toLowerCase()) + '">' + __locusCtx.esc(part.method) + "</span>" +
        '<span class="ep" title="' + __locusCtx.esc(part.endpoint) + '">' + __locusCtx.esc(part.path) + "</span>" +
        '<button type="button" class="hide-restore" data-act="restore-endpoint" data-key="' + __locusCtx.esc(key) + '">恢复</button>' +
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
      const seq = __locusCtx.hiddenWriteSeq;
      chrome.storage.local.get("hiddenEndpoints", function (data) {
        void chrome.runtime.lastError;
        if (seq !== __locusCtx.hiddenWriteSeq) return;
        applyHiddenList(data && data.hiddenEndpoints);
      });
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== "local" || !changes.hiddenEndpoints) return;
        applyHiddenList(changes.hiddenEndpoints.newValue);
      });
    } catch (err) { __locusCtx.reportDebug("storage", err); }
  }

function filteredRecords() {
    const q = queryText();
    const method = state.filters.method;
    const status = state.filters.status;
    const rows = state.records.filter(function (r) {
      if (method && r.method !== method) return false;
      const sc = __locusCtx.statusClass(r.status, r.error);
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
    const mode = sortMode();
    if (mode === "new") return rows;
    rows.sort(function (a, b) {
      const av = durationMs(a);
      const bv = durationMs(b);
      if (av === bv) return 0;
      return mode === "slow" ? bv - av : av - bv;
    });
    return rows;
  }

function groupStats(recs) {
    const map = new Map();
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      const endpoint = __locusCtx.normalizeEndpoint(r.url);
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

function sortedGroups(groups) {
    const mode = sortMode();
    if (mode === "new") return groups;
    return groups.slice().sort(function (a, b) {
      const av = Number(a.max) || 0;
      const bv = Number(b.max) || 0;
      if (av !== bv) return mode === "slow" ? bv - av : av - bv;
      if (a.count !== b.count) return b.count - a.count;
      return 0;
    });
  }

function expandIconSvg() {
    return '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  }

function expandButton(id, enabled) {
    if (!enabled) {
      return '<span class="tip-wrap" tabindex="0" data-tip="无响应结果">' +
        '<button type="button" class="btn btn-expand" data-act="expand-result" data-id="' + __locusCtx.esc(id) + '" disabled aria-label="放大查看">' + expandIconSvg() + "</button>" +
        "</span>";
    }
    return '<button type="button" class="btn btn-expand" data-act="expand-result" data-id="' + __locusCtx.esc(id) + '" data-tip="放大查看" aria-label="放大查看">' + expandIconSvg() + "</button>";
  }

function inspectedPathFor(rec) {
    if (!rec || !state.inspectedField || state.inspectedField.recordId !== rec.id) return "";
    return state.inspectedField.path || "";
  }

function renderResponsePreview(rec, preInfo) {
    const viewApi = globalThis.LocusResponseView;
    const body = rec && rec.responseBody;
    if (!viewApi) {
      const text = __locusCtx.formatResponseBody(rec);
      if (!text) return '<div class="empty">（空）</div>';
      return '<div class="pre">' + __locusCtx.esc(text) + (rec.responseBodyTruncated ? '<div class="meta">…已截断（超过 200KB）</div>' : "") + "</div>";
    }
    const info = preInfo || viewApi.analyze(body);
    if (info.isEmpty) return '<div class="empty">（空）</div>';
    const model = info.isJson ? viewApi.buildJsonLines(info.parsed) : viewApi.buildPlainLines(info.rawText);
    const enableFold = info.isJson && model.foldCount > 0;
    const rendered = viewApi.renderLinesHtml(model, {
      showLineNumbers: false,
      enableFold: enableFold,
      query: (state.filters.q || "").trim(),
      highlightPath: inspectedPathFor(rec)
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
      return "<tr><td class='k'>" + __locusCtx.esc(e[0]) + "</td><td class='v'>" + __locusCtx.esc(e[1]) + "</td></tr>";
    }).join("") + "</table>";
  }

function reasonText(id) {
    const m = state.mappings.get(id);
    if (!m || !__locusCtx.liveContainers(id).length) return "尚未匹配到页面区域";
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
    return '<button type="button" class="sec-toggle" data-act="toggle-section" data-section="' + __locusCtx.esc(section) +
      '" aria-expanded="' + (collapsed ? "false" : "true") +
      '" aria-controls="locus-sec-' + __locusCtx.esc(section) + '">' +
      sectionChevronSvg() +
      "<span>" + __locusCtx.esc(label) + "</span>" +
      (countText ? '<span class="sec-count">' + __locusCtx.esc(countText) + "</span>" : "") +
      "</button>";
  }

function fieldDetailSection(id) {
    const hits = state.fieldHits.filter(function (h) { return h.recordId === id; });
    const inspected = state.inspectedField && state.inspectedField.recordId === id ? state.inspectedField : null;
    if (!hits.length && !inspected) return "";
    const rows = [];
    const seen = new Set();
    if (inspected && inspected.path) {
      const key = inspected.path + "|" + (inspected.text || "");
      seen.add(key);
      rows.push({ path: inspected.path, text: inspected.text || "", inspected: true });
    }
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const key = h.path + "|" + h.text;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ path: h.path, text: h.text, inspected: !!(inspected && h.path === inspected.path) });
      if (rows.length >= 12) break;
    }
    const collapsed = state.collapsedSections.has("field-paths");
    const tableHtml = "<table class='kv'>" + rows.map(function (row) {
      return "<tr" + (row.inspected ? " class='inspected-field' data-inspected-field='1'" : "") + ">" +
        "<td class='k'>" + __locusCtx.esc(row.path) + "</td>" +
        "<td class='v'>" + __locusCtx.esc(row.text) + "</td></tr>";
    }).join("") + "</table>";
    return '<div class="sec" data-section-block="field-paths">' +
      '<div class="sec-h">' + collapsibleToggle("field-paths", "字段路径", rows.length + " 项") + "</div>" +
      '<div class="sec-content" id="locus-sec-field-paths"' + (collapsed ? " hidden" : "") + ">" +
        tableHtml +
      "</div>" +
    "</div>";
  }

function inspectedBannerHtml(rec) {
    const path = inspectedPathFor(rec);
    if (!path) return "";
    const text = state.inspectedField && state.inspectedField.text ? state.inspectedField.text : "";
    return '<div class="inspected-bar" data-role="inspected-bar">' +
      '<div class="inspected-bar-main">' +
        '<span class="inspected-tag">已定位字段</span>' +
        '<code class="inspected-path" title="' + __locusCtx.esc(path) + '">' + __locusCtx.esc(path) + "</code>" +
        (text ? '<span class="inspected-val" title="' + __locusCtx.esc(text) + '">= ' + __locusCtx.esc(text) + "</span>" : "") +
      "</div>" +
      '<div class="inspected-bar-actions">' +
        '<button type="button" class="btn" data-act="copy-inspected-path" data-path="' + __locusCtx.esc(path) + '">复制路径</button>' +
        '<button type="button" class="btn" data-act="copy-inspected-name" data-path="' + __locusCtx.esc(path) + '">复制字段名</button>' +
        '<button type="button" class="btn" data-act="jump-inspected-json">定位响应</button>' +
        '<button type="button" class="icon-btn inspected-clear" data-act="clear-inspected" data-tip="清除定位标记" aria-label="清除定位标记">' +
          icon('<path d="M7 7l10 10M17 7L7 17"/>') +
        "</button>" +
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
    const cl = __locusCtx.headerValue(rec && rec.responseHeaders, "content-length");
    if (cl !== "") {
      const n = Number(cl);
      if (isFinite(n) && n >= 0) return n;
    }
    if (!rec || rec.responseBody == null) return 0;
    const str = String(rec.responseBody);
    try {
      if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(str).length;
    } catch (_) {}
    return str.length;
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
      return '<span class="tip-wrap" tabindex="0" data-tip="' + __locusCtx.esc(emptyTip) + '">' +
        '<button type="button" class="btn" data-act="' + act + '" data-id="' + __locusCtx.esc(id) + '" disabled aria-label="' + __locusCtx.esc(label) + '">' + __locusCtx.esc(label) + "</button>" +
        "</span>";
    }
    return '<button type="button" class="btn" data-act="' + act + '" data-id="' + __locusCtx.esc(id) + '" aria-label="' + __locusCtx.esc(label) + '">' + __locusCtx.esc(label) + "</button>";
  }

function renderDetails(rec) {
    if (!rec) return '<div class="empty"><strong>点击左侧请求查看详情</strong></div>';
    const headers = Object.entries(rec.requestHeaders || {});
    const resHeaders = Object.entries(rec.responseHeaders || {});
    const full = rec.url || "";
    const shown = displayUrl(full);
    const shortened = shown !== full;
    const sc = __locusCtx.statusClass(rec.status, rec.error);
    const statusText = rec.error && !rec.status ? "ERR" : String(rec.status || "—");
    const paramsText = __locusCtx.formatRequestParams(rec);
    const viewApi = globalThis.LocusResponseView;
    const resInfo = viewApi ? viewApi.analyze(rec.responseBody) : null;
    const hasResult = resInfo ? !resInfo.isEmpty : !!__locusCtx.formatResponseBody(rec);
    const apiButton = '<button type="button" class="btn" data-act="copy-api" data-id="' + __locusCtx.esc(rec.id) + '">复制接口地址</button>';
    const urlButton = '<button type="button" class="btn" data-act="copy-url" data-id="' + __locusCtx.esc(rec.id) + '">复制地址</button>';
    return (
      '<div class="urlbar">' +
        '<div class="url-line">' +
          '<div class="full-url">' + __locusCtx.esc(shown) + "</div>" +
          '<div class="url-actions">' + apiButton + "</div>" +
        "</div>" +
        '<div class="url-line">' +
          (shortened ? '<div class="full-url raw">' + __locusCtx.esc(full) + "</div>" : "<span></span>") +
          '<div class="url-actions">' + urlButton + "</div>" +
        "</div>" +
        inspectedBannerHtml(rec) +
      "</div>" +
      '<div class="detail-body">' +
        '<div class="sec" data-section-block="request-params">' +
          '<div class="sec-h">' +
            collapsibleToggle("request-params", "请求参数", "") +
            copyButton("copy-params", rec.id, "复制请求参数", paramsText != null, "无请求参数") +
          "</div>" +
          '<div class="sec-content" id="locus-sec-request-params"' + (state.collapsedSections.has("request-params") ? " hidden" : "") + ">" +
            (paramsText == null ? '<div class="empty" style="padding:8px 0">（无）</div>' : '<div class="pre">' + __locusCtx.esc(paramsText) + "</div>") +
          "</div>" +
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
            '<span class="chip ' + __locusCtx.esc((rec.method || "").toLowerCase()) + '">' + __locusCtx.esc(rec.method) + "</span>" +
            '<span class="chip ' + sc + '">' + __locusCtx.esc(statusText) + "</span>" +
            "<span>" + __locusCtx.esc(__locusCtx.formatDuration(rec.duration)) + "</span>" +
            "<span>" + __locusCtx.esc(byteSize(responseBytes(rec))) + "</span>" +
          "</div>" +
          '<div class="reason">' + __locusCtx.esc(reasonText(rec.id)) + " · 来源 " + __locusCtx.esc(rec.initiator || "") + "</div>" +
          searchReasonHtml(rec) +
          (rec.error ? '<div class="reason" style="color:#ff7a45">错误：' + __locusCtx.esc(rec.error) + "</div>" : "") +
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
                copyButton("copy-result", rec.id, "复制请求结果", hasResult, "无响应结果") +
                expandButton(rec.id, hasResult) +
              "</div>" +
            "</div>" +
            '<div class="sec-content" id="locus-sec-response-body"' + (state.collapsedSections.has("response-body") ? " hidden" : "") + ">" +
              renderResponsePreview(rec, resInfo) +
            "</div>" +
          "</div>" +
        "</div>" +
      "</div>"
    );
  }

function detailsSignature(rec) {
    if (!rec) return "none";
    const inspected = state.inspectedField && state.inspectedField.recordId === rec.id
      ? (state.inspectedField.path + "=" + (state.inspectedField.text || ""))
      : "";
    let fieldCount = 0;
    let fieldPreview = "";
    for (let i = 0; i < state.fieldHits.length; i++) {
      const h = state.fieldHits[i];
      if (h.recordId !== rec.id) continue;
      fieldCount++;
      if (fieldCount <= 12) fieldPreview += "|" + h.path + ":" + h.text;
    }
    const bodyLen = rec.responseBody == null ? -1 : String(rec.responseBody).length;
    return [
      rec.id,
      rec.status,
      rec.duration,
      rec.error || "",
      bodyLen,
      displayUrl(rec.url || ""),
      (state.filters.q || "").trim(),
      inspected,
      reasonText(rec.id),
      fieldCount + fieldPreview
    ].join("\x1f");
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
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, value.length);
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) {
        __locusCtx.toast(done);
        return;
      }
    } catch (_) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(
        function () { __locusCtx.toast(done); },
        function () { __locusCtx.toast("复制失败"); }
      );
    } else __locusCtx.toast("复制失败");
  }

function exportAll() {
    const clean = JSON.stringify(state.records, function (key, value) {
      if (key && key.charAt(0) === "_") return undefined;
      return value;
    }, 2);
    const blob = new Blob([clean], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "requests-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
    document.documentElement.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    __locusCtx.toast("已导出 " + state.records.length + " 条请求");
  }

function icon(paths) {
    return '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths + "</svg>";
  }

function panelSkeleton() {
    const icons = {
      close: icon('<path d="M7 7l10 10M17 7L7 17"/>'),
      inspect: icon('<path d="M12 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H11"/><path d="M12 12l8 3-3.4 1.3L15.2 20 12 12z"/>'),
      rules: icon('<path d="M4 8h16M4 16h16"/><circle cx="9" cy="8" r="2.1"/><circle cx="15" cy="16" r="2.1"/>'),
      curl: icon('<path d="M5 8l5 4-5 4M12 18h7"/>'),
      export: icon('<path d="M12 4v10M8 10l4 4 4-4M5 20h14"/>'),
      clear: icon('<path d="M5 8h14M9 8V6h6v2M8.5 8l.8 11h5.4l.8-11"/>')
    };
    function tipBtn(act, tip, svg, extra) {
      return '<button type="button" class="icon-btn' + (extra ? " " + extra : "") + '" data-act="' + act + '" data-tip="' + __locusCtx.esc(tip) + '" aria-label="' + __locusCtx.esc(tip) + '">' + svg + "</button>";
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
        '<div class="sorts" role="group" aria-label="排序">' +
          '<button type="button" data-sort="new" class="on" aria-pressed="true" title="按捕获时间，新的在前">最新</button>' +
          '<button type="button" data-sort="slow" aria-pressed="false" title="按耗时从慢到快">最慢</button>' +
          '<button type="button" data-sort="fast" aria-pressed="false" title="按耗时从快到慢">最快</button>' +
        "</div>" +
        '<div class="hidden-wrap" data-role="hidden-wrap" hidden>' +
          '<button type="button" class="hidden-chip" data-act="toggle-hidden" aria-expanded="false" aria-label="已隐藏的接口">已隐藏 0</button>' +
          '<div class="hide-pop" data-role="hidden-pop" hidden></div>' +
        "</div>" +
        '<div class="actions">' +
          tipBtn("inspect", "检查元素", icons.inspect) +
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
        return '<div class="resize" data-role="resize" data-edge="' + edge + '" aria-label="拖动调整大小"><span class="line"></span></div>';
      }).join("")
    );
  }

function hideHint() {
    const hint = __locusCtx.shadow().querySelector(".hint");
    if (hint) hint.hidden = true;
  }

function placeHint(anchor) {
    const hint = __locusCtx.shadow().querySelector(".hint");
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
    } catch (err) { __locusCtx.reportDebug("storage", err); }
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
    const panel = __locusCtx.shadow().querySelector(".panel");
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
    panel.querySelectorAll("[data-role=resize]").forEach(function (handle) {
      const axis = resizeAxis[handle.dataset.edge];
      handle.addEventListener("pointerdown", function (e) {
        if (e.button !== 0 || resize || !axis) return;
        handle.setPointerCapture(e.pointerId);
        handle.classList.add("dragging");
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
        handle.classList.remove("dragging");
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
        clearTimeout(__locusCtx.searchTimer);
        if (!String(value || "").trim()) {
          state.filters.q = "";
          renderPanel(false);
          return;
        }
        __locusCtx.searchTimer = setTimeout(function () {
          state.filters.q = value;
          renderPanel(false);
        }, 200);
      } else if (t.dataset.role === "duration") {
        setMinDuration(t.value === "" ? 0 : t.value, { debounceStorage: true, skipIfSame: true });
      }
    });
    panel.addEventListener("change", function (e) {
      const t = e.target;
      if (t.dataset.role === "method") state.filters.method = t.value;
      if (t.dataset.role === "status") state.filters.status = t.value;
      if (t.dataset.role === "duration") setMinDuration(t.value === "" ? 0 : t.value, { skipIfSame: true });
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
    bindMenuKeys(fieldRoot, "field-option", __locusCtx.setFieldMenuOpen);
    bindMenuKeys(annotateRoot, "annotate-option", __locusCtx.setAnnotateMenuOpen);
    if (!bindPanelOnce.docBound) {
      bindPanelOnce.docBound = true;
      document.addEventListener("pointerdown", function (e) {
        const curPanel = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".panel");
        if (!curPanel || curPanel.hidden) return;
        const path = e.composedPath ? e.composedPath() : [];
        const curFieldRoot = curPanel.querySelector("[data-role=field-mode]");
        if (curFieldRoot && curFieldRoot.querySelector(".field-mode-menu") && !curFieldRoot.querySelector(".field-mode-menu").hidden && path.indexOf(curFieldRoot) === -1) {
          __locusCtx.setFieldMenuOpen(false);
        }
        const curAnnotateRoot = curPanel.querySelector("[data-role=annotate-mode]");
        if (curAnnotateRoot && curAnnotateRoot.querySelector(".field-mode-menu") && !curAnnotateRoot.querySelector(".field-mode-menu").hidden && path.indexOf(curAnnotateRoot) === -1) {
          __locusCtx.setAnnotateMenuOpen(false);
        }
        const hiddenWrap = curPanel.querySelector("[data-role=hidden-wrap]");
        if (hiddenWrap && state.hiddenOpen && path.indexOf(hiddenWrap) === -1) {
          state.hiddenOpen = false;
          const pop = hiddenWrap.querySelector("[data-role=hidden-pop]");
          const chip = hiddenWrap.querySelector("[data-act=toggle-hidden]");
          if (pop) pop.hidden = true;
          if (chip) chip.setAttribute("aria-expanded", "false");
        }
      }, true);
    }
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
        __locusCtx.chooseAnnotate(annotateOpt.dataset.value);
        return;
      }
      const annotateTrigger = e.target.closest(".field-mode-trigger");
      if (annotateTrigger && annotateRoot.contains(annotateTrigger)) {
        __locusCtx.setAnnotateMenuOpen(annotateTrigger.getAttribute("aria-expanded") !== "true");
        return;
      }
      const fieldOpt = e.target.closest("[data-role=field-option]");
      if (fieldOpt && fieldRoot.contains(fieldOpt)) {
        __locusCtx.chooseFieldMode(fieldOpt.dataset.value);
        return;
      }
      const fieldTrigger = e.target.closest(".field-mode-trigger");
      if (fieldTrigger && fieldRoot.contains(fieldTrigger)) {
        __locusCtx.setFieldMenuOpen(fieldTrigger.getAttribute("aria-expanded") !== "true");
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
        if (btn.dataset.sort) {
          const next = btn.dataset.sort;
          if ((next === "new" || next === "slow" || next === "fast") && state.sort !== next) {
            state.sort = next;
            renderPanel(false);
          }
          return;
        }
        if (btn.dataset.dur != null) {
          setMinDuration(btn.dataset.dur);
          return;
        }
        if (act === "close") { __locusCtx.setPanel(false); return; }
        if (act === "inspect") {
          if (__locusCtx.setInspect) __locusCtx.setInspect(!state.inspectOn, { restorePanel: true });
          return;
        }
        if (act === "copy-inspected-path" || act === "copy-inspected-name") {
          const path = btn.getAttribute("data-path") || "";
          const text = act === "copy-inspected-name" ? __locusCtx.leafName(path) : path;
          if (!text) { __locusCtx.toast("没有可复制的字段"); return; }
          __locusCtx.flashCopiedButton(btn);
          copyText(text, act === "copy-inspected-name" ? "已复制字段名" : "已复制字段路径");
          return;
        }
        if (act === "jump-inspected-json") {
          if (state.collapsedSections.delete("response-body")) {
            resetPanelDetailsCache();
            renderPanel(false);
          }
          focusInspectedInPanel(true);
          return;
        }
        if (act === "clear-inspected") {
          state.inspectedField = null;
          renderPanel(false);
          return;
        }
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
          const rec = __locusCtx.recordById(id);
          if (!rec) { __locusCtx.toast("没有可复制的请求"); return; }
          const full = rec.url || "";
          const shown = displayUrl(full);
          if (act === "copy-api") copyText(shown, "已复制接口地址");
          else copyText(full, "已复制请求地址");
          return;
        }
        if (act === "copy-params" || act === "copy-result") {
          if (btn.disabled) return;
          const id = btn.getAttribute("data-id") || state.selectedId;
          const rec = __locusCtx.recordById(id);
          if (!rec) { __locusCtx.toast("没有可复制的请求"); return; }
          const text = act === "copy-params" ? __locusCtx.formatRequestParams(rec) : __locusCtx.formatResponseBody(rec);
          if (text == null || text === "") {
            __locusCtx.toast(act === "copy-params" ? "无请求参数" : "无响应结果");
            return;
          }
          __locusCtx.flashCopiedButton(btn);
          copyText(text, act === "copy-params" ? "已复制请求参数" : "已复制请求结果");
          return;
        }
        if (act === "toggle-section") {
          const section = btn.dataset.section;
          if (!section || !Object.prototype.hasOwnProperty.call(COLLAPSE_DEFAULTS, section)) return;
          if (!state.collapsePref) applyCollapsePref(null);
          const collapsed = !state.collapsedSections.has(section);
          state.collapsePref[section] = collapsed;
          if (collapsed) state.collapsedSections.add(section);
          else state.collapsedSections.delete(section);
          btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
          const block = btn.closest("[data-section-block]");
          const content = block && block.querySelector(":scope > .sec-content");
          if (content) content.hidden = collapsed;
          saveCollapsePref();
          return;
        }
        if (act === "expand-result") {
          if (btn.disabled) return;
          const id = btn.getAttribute("data-id") || state.selectedId;
          const rec = __locusCtx.recordById(id);
          if (!rec) { __locusCtx.toast("无响应结果"); return; }
          __locusCtx.openResponseModal(rec, btn);
          return;
        }
        if (act === "curl") {
          const rec = __locusCtx.recordById(state.selectedId) || filteredRecords()[0];
          if (rec) copyText(__locusCtx.toCurl(rec), "已复制 cURL"); else __locusCtx.toast("没有可复制的请求");
          return;
        }
        if (act === "export") { exportAll(); return; }
        if (act === "clear") { __locusCtx.clearAll(); return; }
        if (act === "hide-endpoint") {
          const id = btn.getAttribute("data-id");
          const rec = __locusCtx.recordById(id);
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
        __locusCtx.selectRequest(row.dataset.id, true);
        return;
      }
      if (srow && srow.dataset.endpoint) {
        state.view = "list";
        const ep = srow.dataset.endpoint;
        const method = srow.dataset.method;
        let target = null;
        for (let i = state.records.length - 1; i >= 0; i--) {
          const r = state.records[i];
          if (r.method === method && __locusCtx.normalizeEndpoint(r.url) === ep) {
            target = r;
            break;
          }
        }
        if (target) {
          if (__locusCtx.ensureRecordVisibleInFilters) __locusCtx.ensureRecordVisibleInFilters(target);
          else state.filters.q = "";
          __locusCtx.selectRequest(target.id, true);
        } else {
          state.filters.q = "";
          renderPanel(false);
        }
      }
    });
  }

function renderPanel(forceOpen) {
    try {
    if (!isTop) return;
    __locusCtx.ensureHost();
    bindPanelOnce();
    __locusCtx.bindOverlayEvents();
    const panel = __locusCtx.shadow().querySelector(".panel");
    if (forceOpen) state.panelOpen = true;
    panel.hidden = !state.panelOpen;
    if (!state.panelOpen) return;

    const recs = filteredRecords();
    const counts = __locusCtx.shadow().querySelector("[data-role=counts]");
    const mapped = state.records.filter(function (r) { return __locusCtx.liveContainers(r.id).length > 0; }).length;
    const query = (state.filters.q || "").trim();
    if (query) counts.textContent = recs.length + " 条匹配 · 共 " + state.records.length + " 条";
    else if (minDurationMs() > 0) counts.textContent = "显示 " + recs.length + " / " + state.records.length;
    else counts.textContent = state.records.length + " 条请求 · " + mapped + " 个已标注区域";
    syncHiddenControl(panel);

    const listEl = __locusCtx.shadow().querySelector("[data-role=list]");
    const statsEl = __locusCtx.shadow().querySelector("[data-role=stats]");
    const detailsEl = __locusCtx.shadow().querySelector("[data-role=details]");
    const showStats = state.view === "stats";
    panel.classList.toggle("stats-mode", showStats);
    listEl.hidden = showStats;
    statsEl.hidden = !showStats;
    detailsEl.hidden = showStats;
    __locusCtx.shadow().querySelectorAll(".tabs button").forEach(function (b) {
      b.classList.toggle("on", b.dataset.view === state.view);
    });
    const mode = sortMode();
    __locusCtx.shadow().querySelectorAll("[data-sort]").forEach(function (btn) {
      const on = btn.dataset.sort === mode;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    __locusCtx.syncAnnotateControl(panel);
    __locusCtx.syncFieldModeControl(panel);
    if (__locusCtx.syncInspectControl) __locusCtx.syncInspectControl(panel);

    const search = __locusCtx.shadow().querySelector("[data-role=search]");
    const method = __locusCtx.shadow().querySelector("[data-role=method]");
    const status = __locusCtx.shadow().querySelector("[data-role=status]");
    if (search && search !== __locusCtx.shadow().activeElement) search.value = state.filters.q;
    if (method) method.value = state.filters.method;
    if (status) status.value = state.filters.status;
    const durationInput = __locusCtx.shadow().querySelector("[data-role=duration]");
    if (durationInput && durationInput !== __locusCtx.shadow().activeElement) {
      durationInput.value = minDurationMs() > 0 ? String(minDurationMs()) : "";
    }
    __locusCtx.shadow().querySelectorAll("[data-dur]").forEach(function (btn) {
      btn.classList.toggle("on", Number(btn.dataset.dur) === minDurationMs());
    });

    if (!showStats) {
      if (!recs.length) {
        const hasMethodOrStatus = !!(state.filters.method || state.filters.status);
        listEl.innerHTML = !state.records.length
          ? '<div class="empty"><strong>还没有请求</strong><p>与页面交互后，fetch 和 XHR 会列在这里。</p></div>'
          : query
            ? '<div class="empty"><strong>没有匹配的请求</strong><p>换个关键词，或清空搜索。</p></div>'
            : (minDurationMs() > 0 && !hasMethodOrStatus)
              ? '<div class="empty"><strong>没有超过该耗时的请求</strong><p>把最小耗时调低，或选「不限」。</p></div>'
              : '<div class="empty"><strong>没有符合筛选条件的请求</strong><p>放宽方法、状态或耗时条件后再试。</p></div>';
      } else {
        listEl.innerHTML = recs.map(function (r) {
          const sc = __locusCtx.statusClass(r.status, r.error);
          const on = r.id === state.selectedId ? " on" : "";
          const durMs = durationMs(r);
          const hot = mode !== "new" && durMs >= 1000 ? " hot" : "";
          return '<div class="row' + on + '" data-id="' + __locusCtx.esc(r.id) + '" style="--c:' + __locusCtx.colorFor(r.id) + '">' +
            '<span class="method chip ' + __locusCtx.esc((r.method || "").toLowerCase()) + '">' + __locusCtx.esc(r.method) + "</span>" +
            '<span class="url-cell">' +
              '<span class="url" title="' + __locusCtx.esc(r.url) + '">' + __locusCtx.esc(__locusCtx.listPath(r)) + "</span>" +
              searchSubHtml(r) +
              '<span class="meta">' +
                '<span class="st ' + sc + '">' + __locusCtx.esc(r.error && !r.status ? "ERR" : String(r.status)) + "</span>" +
                '<span class="dur' + hot + '" data-ms="' + __locusCtx.esc(String(durMs)) + '">' + __locusCtx.esc(__locusCtx.formatDuration(r.duration)) + "</span>" +
              "</span>" +
              '<button type="button" class="row-hide" data-act="hide-endpoint" data-id="' + __locusCtx.esc(r.id) + '" aria-label="不再显示此接口">不再显示</button>' +
            "</span></div>";
        }).join("");
      }
      const selected = state.selectedId
        ? recs.find(function (r) { return r.id === state.selectedId; }) || null
        : null;
      const nextSig = detailsSignature(selected);
      if (forceOpen || nextSig !== lastDetailsSig || !detailsEl.firstChild) {
        lastDetailsSig = nextSig;
        detailsEl.innerHTML = renderDetails(selected);
      }
    } else {
      const filtering = !!(state.filters.q || state.filters.method || state.filters.status || minDurationMs() > 0);
      const groups = sortedGroups(groupStats(filtering ? recs : state.records.slice().reverse()));
      if (!groups.length) {
        statsEl.innerHTML = '<div class="empty"><strong>还没有统计</strong><p>有请求之后，这里会按接口汇总次数和耗时。</p></div>';
      } else {
        statsEl.innerHTML =
          '<div class="srow shead"><span>方法</span><span>接口</span><span>次数</span><span>平均 / 最大</span><span>错误</span></div>' +
          groups.map(function (g) {
            const avg = g.count ? g.total / g.count : 0;
            const timingHot = mode !== "new" && g.max >= 1000 ? " hot" : "";
            let path = g.endpoint;
            try { path = new URL(g.endpoint).pathname || g.endpoint; } catch (_) {}
            return '<div class="srow" data-endpoint="' + __locusCtx.esc(g.endpoint) + '" data-method="' + __locusCtx.esc(g.method) + '">' +
              '<span class="chip ' + __locusCtx.esc((g.method || "").toLowerCase()) + '">' + __locusCtx.esc(g.method) + "</span>" +
              '<span class="ep" title="' + __locusCtx.esc(g.endpoint) + '">' + __locusCtx.esc(path) + "</span>" +
              "<span>" + g.count + "</span>" +
              '<span class="timing' + timingHot + '" data-avg="' + __locusCtx.esc(String(avg)) + '" data-max="' + __locusCtx.esc(String(g.max)) + '" data-total="' + __locusCtx.esc(String(g.total)) + '">' +
                __locusCtx.esc(LocusDuration.format(avg)) + " / " + __locusCtx.esc(LocusDuration.format(g.max)) + "</span>" +
              "<span>" + g.errors + "</span></div>";
          }).join("");
      }
    }
    syncSplitMode();
    } catch (err) { __locusCtx.reportDebug("panel", err); }
  }

function focusInspectedInPanel(scrollJsonIntoDetails) {
    if (!isTop || !state.panelOpen) return;
    requestAnimationFrame(function () {
      const sh = state.host && state.host.shadowRoot;
      if (!sh) return;
      const selectedRow = sh.querySelector(".list .row.on");
      if (selectedRow && selectedRow.scrollIntoView) {
        try { selectedRow.scrollIntoView({ block: "nearest" }); } catch (_) {}
      }
      const details = sh.querySelector("[data-role=details]");
      if (!details) return;
      const jsonRow = details.querySelector('.code-row[data-inspected-row="1"]');
      if (jsonRow) {
        const container = jsonRow.closest(".code-lines");
        if (container && container._locusFolded && container._locusFolded.size && jsonRow.dataset.ancestors) {
          const ids = jsonRow.dataset.ancestors.split(",").filter(Boolean).map(Number);
          let changed = false;
          for (let i = 0; i < ids.length; i++) {
            if (container._locusFolded.delete(ids[i])) changed = true;
          }
          if (changed) applyFoldStateToContainer(container, container._locusFolded);
        }
        try { jsonRow.scrollIntoView({ block: "center", inline: "nearest" }); } catch (_) {}
        if (scrollJsonIntoDetails) {
          jsonRow.classList.remove("inspected-pulse");
          void jsonRow.offsetWidth;
          jsonRow.classList.add("inspected-pulse");
        }
      } else if (!scrollJsonIntoDetails) {
        const bar = details.querySelector("[data-role=inspected-bar]");
        if (bar && bar.scrollIntoView) {
          try { bar.scrollIntoView({ block: "nearest" }); } catch (_) {}
        }
      }
    });
  }

function renderPanelSoft() {
    if (!isTop || !state.panelOpen) {
      __locusCtx.updateDebug();
      return;
    }
    renderPanel(false);
  }
  __locusCtx.resetPanelDetailsCache = resetPanelDetailsCache;
  __locusCtx.loadCollapsedSections = loadCollapsedSections;
  __locusCtx.applyCollapsePref = applyCollapsePref;
  __locusCtx.minDurationMs = minDurationMs;
  __locusCtx.setMinDuration = setMinDuration;
  __locusCtx.passesDuration = passesDuration;
  __locusCtx.queryText = queryText;
  __locusCtx.cheapSearchBlob = cheapSearchBlob;
  __locusCtx.fieldLeaf = fieldLeaf;
  __locusCtx.responseSearchHit = responseSearchHit;
  __locusCtx.responseHintFor = responseHintFor;
  __locusCtx.searchSnippet = searchSnippet;
  __locusCtx.markQuery = markQuery;
  __locusCtx.searchSubHtml = searchSubHtml;
  __locusCtx.searchReasonHtml = searchReasonHtml;
  __locusCtx.endpointKey = endpointKey;
  __locusCtx.splitEndpointKey = splitEndpointKey;
  __locusCtx.isHiddenRecord = isHiddenRecord;
  __locusCtx.normalizeHiddenList = normalizeHiddenList;
  __locusCtx.sameHidden = sameHidden;
  __locusCtx.persistHidden = persistHidden;
  __locusCtx.forgetHiddenRecords = forgetHiddenRecords;
  __locusCtx.applyHiddenList = applyHiddenList;
  __locusCtx.hideEndpoint = hideEndpoint;
  __locusCtx.restoreEndpoint = restoreEndpoint;
  __locusCtx.hiddenPopHtml = hiddenPopHtml;
  __locusCtx.syncHiddenControl = syncHiddenControl;
  __locusCtx.loadHiddenEndpoints = loadHiddenEndpoints;
  __locusCtx.filteredRecords = filteredRecords;
  __locusCtx.groupStats = groupStats;
  __locusCtx.expandIconSvg = expandIconSvg;
  __locusCtx.expandButton = expandButton;
  __locusCtx.renderResponsePreview = renderResponsePreview;
  __locusCtx.applyFoldStateToContainer = applyFoldStateToContainer;
  __locusCtx.toggleInlineFold = toggleInlineFold;
  __locusCtx.kvTable = kvTable;
  __locusCtx.reasonText = reasonText;
  __locusCtx.sectionChevronSvg = sectionChevronSvg;
  __locusCtx.collapsibleToggle = collapsibleToggle;
  __locusCtx.fieldDetailSection = fieldDetailSection;
  __locusCtx.displayUrl = displayUrl;
  __locusCtx.responseBytes = responseBytes;
  __locusCtx.byteSize = byteSize;
  __locusCtx.copyButton = copyButton;
  __locusCtx.renderDetails = renderDetails;
  __locusCtx.copyText = copyText;
  __locusCtx.exportAll = exportAll;
  __locusCtx.icon = icon;
  __locusCtx.panelSkeleton = panelSkeleton;
  __locusCtx.hideHint = hideHint;
  __locusCtx.placeHint = placeHint;
  __locusCtx.bindActionHints = bindActionHints;
  __locusCtx.clampListRatio = clampListRatio;
  __locusCtx.fittedSize = fittedSize;
  __locusCtx.persistLayout = persistLayout;
  __locusCtx.publishLayout = publishLayout;
  __locusCtx.syncSplitMode = syncSplitMode;
  __locusCtx.applyPanelChrome = applyPanelChrome;
  __locusCtx.bindPanelOnce = bindPanelOnce;
  __locusCtx.focusInspectedInPanel = focusInspectedInPanel;
  __locusCtx.renderPanel = renderPanel;
  __locusCtx.renderPanelSoft = renderPanelSoft;
}
  app.installPanel = installPanel;
})(typeof globalThis !== "undefined" ? globalThis : this);
