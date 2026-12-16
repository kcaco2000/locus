/**
 * Isolated-world content script.
 * Relays captured requests and boots the annotation overlay and request panel.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installContent(__locusCtx) {
  const MAX_RECORDS = __locusCtx.MAX_RECORDS;
  const HOST_TAG = __locusCtx.HOST_TAG;
  const isTop = __locusCtx.isTop;
  const LocusFieldMode = __locusCtx.LocusFieldMode;
  const state = __locusCtx.state;
  const fieldMatchCache = __locusCtx.fieldMatchCache;
  const rematchStats = __locusCtx.rematchStats;
  const pendingClassTargets = __locusCtx.pendingClassTargets;
  const displayHits = __locusCtx.displayHits;
function openCaptureChannel() {
    try {
      const name = "__locus_" + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
      window.addEventListener(name, function (event) {
        try {
          if (typeof event.detail !== "string") return;
          const record = JSON.parse(event.detail);
          acceptCapturePayload(record);
        } catch (err) { __locusCtx.reportDebug("capture-channel", err); }
      });
      window.dispatchEvent(new CustomEvent("__locus_hello__", { detail: name }));
    } catch (err) { __locusCtx.reportDebug("capture-channel", err); }
  }

function acceptCapturePayload(record) {
    if (record && record.__locusError === true) {
      __locusCtx.reportDebug("inject:" + (record.scope || "unknown"), record.message || "");
      return;
    }
    if (record && typeof record === "object") ingest(record);
  }

function ingest(record) {
    if (!record || !record.id) return;
    if (record.url && /^(chrome|chrome-extension|moz-extension|about|devtools|edge):/i.test(record.url)) return;
    if (__locusCtx.isHiddenRecord(record)) return;
    // New records usually arrive last, and finished ones update recent entries.
    let existing = -1;
    for (let i = state.records.length - 1; i >= 0; i--) {
      if (state.records[i].id === record.id) { existing = i; break; }
    }
    if (existing >= 0) state.records[existing] = record;
    else state.records.push(record);
    __locusCtx.recordsById.set(record.id, record);
    if (state.records.length > MAX_RECORDS) {
      const dropped = state.records.splice(0, state.records.length - MAX_RECORDS);
      dropped.forEach((r) => {
        state.mappings.delete(r.id);
        __locusCtx.recordsById.delete(r.id);
        if (state.selectedId === r.id) state.selectedId = null;
        if (state.inspectedField && state.inspectedField.recordId === r.id) state.inspectedField = null;
      });
    }
    __locusCtx.bumpRecordsVersion();
    try {
      chrome.runtime.sendMessage({ type: "capture", summary: { id: record.id } }, function () {
        void chrome.runtime.lastError;
      });
    } catch (_) {}
    __locusCtx.pendingRecordMatch = true;
    __locusCtx.scheduleMatch();
    if (isTop) __locusCtx.renderPanelSoft();
    updateDebug();
  }

function setAnnotate(on) {
    state.annotateOn = !!on;
    state.ctxOpenedAt = 0;
    __locusCtx.hideCtx(true);
    __locusCtx.ensureHost();
    __locusCtx.bindOverlayEvents();
    __locusCtx.renderOverlays();
    if (isTop && state.panelOpen) __locusCtx.renderPanel(false);
    syncUi();
    updateDebug();
  }

function fieldModeLabel(mode) {
    if (mode === "card") return "卡片";
    if (mode === "column") return "列头";
    return "关闭";
  }

function setNamedMenuOpen(role, open) {
    const root = __locusCtx.shadow().querySelector("[data-role=" + role + "]");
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
    const trigger = __locusCtx.shadow().querySelector("[data-role=annotate-mode] .field-mode-trigger");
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
    const trigger = __locusCtx.shadow().querySelector("[data-role=field-mode] .field-mode-trigger");
    if (trigger) trigger.focus();
    LocusFieldMode.set(mode).catch(function (err) {
      __locusCtx.reportDebug("storage", err);
      __locusCtx.toast("字段显示设置保存失败");
    });
  }

function setFieldMode(mode) {
    if (mode === state.fieldMode) return;
    state.fieldMode = mode;
    __locusCtx.closeFieldCard();
    __locusCtx.setColumnTracking(mode === "column");
    __locusCtx.setFieldHoverTracking(mode !== "off");
    displayHits.clear();

    state.fieldHits = [];
    if (state.records.length) {
      __locusCtx.rematchRecords(true);
    }
    __locusCtx.refreshFieldDisplay();
    if (state.panelOpen) __locusCtx.renderPanel(false);
    updateDebug();
  }

function setPanel(on) {
    if (!isTop) return;
    if (on && state.inspectOn && __locusCtx.setInspect) {
      __locusCtx.setInspect(false, { restorePanel: false });
    }
    state.panelOpen = !!on;
    const keepPinned = __locusCtx.modalState && __locusCtx.modalState.open && __locusCtx.modalState.pinned;
    if (on) {
      __locusCtx.ensureHost();
      __locusCtx.renderPanel(true);
    } else if (state.host) {
      if (!keepPinned) __locusCtx.closeResponseModal(false);
      __locusCtx.shadow().querySelector(".panel").hidden = true;
      __locusCtx.hideHint();
    }
    if (keepPinned && __locusCtx.syncModalPinUi) __locusCtx.syncModalPinUi();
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
    __locusCtx.recordsById.clear();
    __locusCtx.bumpRecordsVersion();
    __locusCtx.cachedOwnerMap = null;
    __locusCtx.cachedOwnerVersion = -1;
    state.mappings.clear();
    state.selectedId = null;
    state.inspectedField = null;
    if (state.inspectOn && __locusCtx.setInspect) __locusCtx.setInspect(false, { restorePanel: false });
    state.fieldHits = [];
    __locusCtx.rebuildFieldHitIndex();
    fieldMatchCache.clear();
    __locusCtx.matchedNodes.clear();
    __locusCtx.hasFullSnapshot = false;
    __locusCtx.lastSnapshotCapped = false;
    __locusCtx.tableVisibility = new WeakMap();
    pendingClassTargets.clear();
    __locusCtx.pendingRecordMatch = false;
    __locusCtx.pendingMutsOverflow = false;
    state.ctxOpenedAt = 0;
    __locusCtx.hideCtx(true);
    __locusCtx.closeResponseModal(false);
    __locusCtx.closeFieldCard();
    __locusCtx.refreshFieldDisplay();
    clearTimeout(__locusCtx.mutTimer);
    __locusCtx.mutTimer = null;
    __locusCtx.pendingMuts = [];
    if (state.annotateOn) __locusCtx.renderOverlays();
    if (isTop) __locusCtx.renderPanelSoft();
    try {
      chrome.runtime.sendMessage({ type: "clear-records" }, function () { void chrome.runtime.lastError; });
    } catch (_) {}
    __locusCtx.toast("已清空本页记录");
    updateDebug();
  }

function getPublicState() {
    return {
      ok: true,
      annotateOn: state.annotateOn,
      panelOpen: state.panelOpen,
      inspectOn: state.inspectOn,
      fieldMode: state.fieldMode,
      count: state.records.length,
      mapped: state.records.filter(function (r) { return __locusCtx.liveContainers(r.id).length > 0; }).length,
      records: state.records
    };
  }

function syncErrorCount() {
    try {
      if (!isTop) return;
      const host = state.host && state.host.isConnected ? state.host : document.querySelector(HOST_TAG);
      if (!host) return;
      if (globalThis.LocusDebug && LocusDebug.isEnabled()) {
        const errorCount = LocusDebug.recent().length;
        if (errorCount) host.setAttribute("data-locus-error-count", String(errorCount));
        else host.removeAttribute("data-locus-error-count");
      } else {
        host.removeAttribute("data-locus-error-count");
      }
    } catch (_) {}
  }

function updateDebug() {
    try {
      if (!isTop) return;
      const host = __locusCtx.ensureHost();
      const pathCache = new Map();
      const cachedCssPath = function (el) {
        if (!el) return "";
        if (pathCache.has(el)) return pathCache.get(el);
        const p = __locusCtx.cssPath(el);
        pathCache.set(el, p);
        return p;
      };
      const fieldsByRecord = new Map();
      for (let i = 0; i < state.fieldHits.length; i++) {
        const h = state.fieldHits[i];
        let list = fieldsByRecord.get(h.recordId);
        if (!list) { list = []; fieldsByRecord.set(h.recordId, list); }
        if (list.length < 160) {
          list.push({ path: h.path, text: h.text, selector: cachedCssPath(h.el) });
        }
      }
      let mappedCount = 0;
      const summary = state.records.map(function (r, i) {
        const cons = __locusCtx.liveContainers(r.id);
        if (cons.length > 0) mappedCount++;
        const m = state.mappings.get(r.id);
        return {
          i: i + 1,
          id: r.id,
          method: r.method,
          path: __locusCtx.pathnameOnly(r.url),
          status: r.status,
          regionCount: cons.length,
          reasons: m ? Array.from(new Set(m.containers.map(function (c) { return c.reason; }))) : [],
          regions: cons.map(function (c) {
            return {
              selector: cachedCssPath(c.el),
              confidence: c.confidence || 0,
              reason: c.reason || ""
            };
          }),
          fields: fieldsByRecord.get(r.id) || []
        };
      });
      host.setAttribute("data-locus-count", String(state.records.length));
      host.setAttribute("data-locus-annotate", state.annotateOn ? "1" : "0");
      host.setAttribute("data-locus-panel", state.panelOpen ? "1" : "0");
      host.setAttribute("data-locus-inspect", state.inspectOn ? "1" : "0");
      host.setAttribute("data-locus-field-mode", state.fieldMode);
      host.setAttribute("data-locus-min-ms", String(__locusCtx.minDurationMs()));
      __locusCtx.publishLayout(host.shadowRoot && host.shadowRoot.querySelector(".panel"));
      host.setAttribute("data-locus-mapped", String(mappedCount));
      host.setAttribute("data-locus-rematch-count", String(rematchStats.count));
      host.setAttribute("data-locus-rematch-ms", String(Math.round(rematchStats.totalMs * 10) / 10));
      host.setAttribute("data-locus-scan-nodes", String(rematchStats.scannedNodes));
      host.setAttribute("data-locus-debug", JSON.stringify(summary));
      syncErrorCount();
    } catch (err) { __locusCtx.reportDebug("update-debug", err); }
  }

function listPath(rec) {
    const full = rec.url || "";
    const shown = __locusCtx.displayUrl(full);
    if (shown && shown !== full) return shown;
    return __locusCtx.urlPath(full);
  }

function loadMinDuration() {
    try {
      chrome.storage.local.get("minDurationMs", function (data) {
        void chrome.runtime.lastError;
        const n = Number(data && data.minDurationMs);
        state.filters.minDuration = isFinite(n) && n > 0 ? n : 0;
        if (isTop && state.panelOpen) __locusCtx.renderPanel(false);
        updateDebug();
      });
    } catch (err) { __locusCtx.reportDebug("storage", err); }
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
        __locusCtx.applyPanelChrome();
      });
    } catch (err) { __locusCtx.reportDebug("storage", err); }
  }

function loadUrlRules() {
    try {
      chrome.storage.sync.get("urlRules", function (data) {
        void chrome.runtime.lastError;
        if (globalThis.LocusUrlRules) state.urlRules = globalThis.LocusUrlRules.normalize(data && data.urlRules);
        if (isTop && state.panelOpen) __locusCtx.renderPanel(false);
      });
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area !== "sync" || !changes.urlRules || !globalThis.LocusUrlRules) return;
        state.urlRules = globalThis.LocusUrlRules.normalize(changes.urlRules.newValue);
        if (isTop && state.panelOpen) __locusCtx.renderPanel(false);
      });
    } catch (err) { __locusCtx.reportDebug("storage", err); }
  }

function boot() {
    __locusCtx.bindLabelCopy();
    __locusCtx.startObserver();
    if (document.documentElement) __locusCtx.ensureHost();
    __locusCtx.bindWindowSignals();
    __locusCtx.bindContextMenu();
    LocusFieldMode.observe(setFieldMode);
    loadUrlRules();
    loadMinDuration();
    __locusCtx.loadHiddenEndpoints();
    __locusCtx.loadCollapsedSections();
    loadLayout();
    updateDebug();
  }
  __locusCtx.openCaptureChannel = openCaptureChannel;
  __locusCtx.acceptCapturePayload = acceptCapturePayload;
  __locusCtx.ingest = ingest;
  __locusCtx.setAnnotate = setAnnotate;
  __locusCtx.fieldModeLabel = fieldModeLabel;
  __locusCtx.setNamedMenuOpen = setNamedMenuOpen;
  __locusCtx.setFieldMenuOpen = setFieldMenuOpen;
  __locusCtx.setAnnotateMenuOpen = setAnnotateMenuOpen;
  __locusCtx.syncAnnotateControl = syncAnnotateControl;
  __locusCtx.chooseAnnotate = chooseAnnotate;
  __locusCtx.syncFieldModeControl = syncFieldModeControl;
  __locusCtx.chooseFieldMode = chooseFieldMode;
  __locusCtx.setFieldMode = setFieldMode;
  __locusCtx.setPanel = setPanel;
  __locusCtx.syncUi = syncUi;
  __locusCtx.clearAll = clearAll;
  __locusCtx.getPublicState = getPublicState;
  __locusCtx.syncErrorCount = syncErrorCount;
  __locusCtx.updateDebug = updateDebug;
  __locusCtx.listPath = listPath;
  __locusCtx.loadMinDuration = loadMinDuration;
  __locusCtx.loadLayout = loadLayout;
  __locusCtx.loadUrlRules = loadUrlRules;
  __locusCtx.boot = boot;

  chrome.runtime.onMessage.addListener(function (message, _sender, sendResponse) {
    try {
      if (!message || message.type !== "command") return;
      const cmd = message.cmd;
      if (cmd === "set-annotate") setAnnotate(!!message.payload);
      else if (cmd === "toggle-annotate") setAnnotate(!state.annotateOn);
      else if (cmd === "set-panel") setPanel(!!message.payload);
      else if (cmd === "toggle-panel") setPanel(!state.panelOpen);
      else if (cmd === "set-inspect") {
        if (__locusCtx.setInspect) __locusCtx.setInspect(!!message.payload, { restorePanel: false });
      } else if (cmd === "toggle-inspect") {
        if (__locusCtx.setInspect) __locusCtx.setInspect(!state.inspectOn, { restorePanel: true });
      } else if (cmd === "clear") clearAll();
      else if (cmd === "get-summary") {
        if (!isTop) {
          sendResponse({ ok: false });
          return true;
        }
        sendResponse({
          ok: true,
          count: state.records.length,
          ids: state.records.map(function (r) { return r.id; }),
          annotateOn: state.annotateOn,
          panelOpen: state.panelOpen
        });
        return true;
      } else if (cmd === "debug-probe") {
        try { throw new Error("locus-debug-probe"); }
        catch (err) { __locusCtx.reportDebug("probe", err); }
        const api = globalThis.LocusDebug;
        sendResponse({
          ok: true,
          enabled: !!(api && api.isEnabled()),
          recent: api ? api.recent() : []
        });
        return true;
      } else if (cmd === "debug-inject-error") {
        const before = state.records.length;
        acceptCapturePayload(message.payload || {});
        const api = globalThis.LocusDebug;
        sendResponse({
          ok: true,
          before: before,
          count: state.records.length,
          recent: api ? api.recent() : []
        });
        return true;
      } else if (cmd === "get-state") {
        sendResponse(getPublicState());
        return true;
      } else if (cmd === "verify-full-rematch") {
        function snap() {
          const nodeKeys = Array.from(__locusCtx.matchedNodes.values()).map(function (n) {
            return (n.composite ? "C|" : "T|") + __locusCtx.cssPath(n.el) + "|" + n.trimmed;
          }).sort();
          const regions = [];
          state.mappings.forEach(function (m, id) {
            (m.containers || []).forEach(function (c) {
              if (c.el && c.el.isConnected) regions.push(id + "|" + __locusCtx.cssPath(c.el) + "|" + (c.reason || ""));
            });
          });
          regions.sort();
          const fields = state.fieldHits.map(function (h) {
            return h.recordId + "|" + h.path + "|" + __locusCtx.cssPath(h.el) + "|" + (h.text || "");
          }).sort();
          return { nodeKeys: nodeKeys, regions: regions, fields: fields };
        }
        const before = snap();
        const statsBefore = Object.assign({}, rematchStats);
        __locusCtx.rematchRecords(false, null);
        const after = snap();
        const nodesEqual = JSON.stringify(before.nodeKeys) === JSON.stringify(after.nodeKeys);
        const regionsEqual = JSON.stringify(before.regions) === JSON.stringify(after.regions);
        const fieldsEqual = JSON.stringify(before.fields) === JSON.stringify(after.fields);
        sendResponse({
          ok: true,
          equal: nodesEqual && regionsEqual && fieldsEqual,
          nodesEqual: nodesEqual,
          regionsEqual: regionsEqual,
          fieldsEqual: fieldsEqual,
          stats: statsBefore,
          beforeCount: { nodes: before.nodeKeys.length, regions: before.regions.length, fields: before.fields.length },
          afterCount: { nodes: after.nodeKeys.length, regions: after.regions.length, fields: after.fields.length },
          diff: (nodesEqual && regionsEqual && fieldsEqual) ? null : {
            onlyBeforeNodes: before.nodeKeys.filter(function (x) { return after.nodeKeys.indexOf(x) === -1; }).slice(0, 10),
            onlyAfterNodes: after.nodeKeys.filter(function (x) { return before.nodeKeys.indexOf(x) === -1; }).slice(0, 10),
            onlyBeforeRegions: before.regions.filter(function (x) { return after.regions.indexOf(x) === -1; }).slice(0, 10),
            onlyAfterRegions: after.regions.filter(function (x) { return before.regions.indexOf(x) === -1; }).slice(0, 10),
            onlyBeforeFields: before.fields.filter(function (x) { return after.fields.indexOf(x) === -1; }).slice(0, 10),
            onlyAfterFields: after.fields.filter(function (x) { return before.fields.indexOf(x) === -1; }).slice(0, 10)
          }
        });
        return true;
      } else if (cmd === "trigger-incremental-fallback") {
        __locusCtx.forceNextIncrementalThrow = true;
        sendResponse({ ok: true, fallbackCount: rematchStats.fallbackCount });
        return true;
      }
      sendResponse({ ok: true, annotateOn: state.annotateOn, panelOpen: state.panelOpen, inspectOn: state.inspectOn, fieldMode: state.fieldMode });
    } catch (err) {
      __locusCtx.reportDebug("command", err);
      try { sendResponse({ ok: false, error: String(err) }); } catch (_) {}
    }
    return false;
  });

  try { if (globalThis.LocusDebug) LocusDebug.observeStorage(syncErrorCount); } catch (_) {}
  if (isTop) {
    try {
      chrome.runtime.sendMessage({ type: "tab-reset" }, function () { void chrome.runtime.lastError; });
    } catch (_) {}
  }
  openCaptureChannel();
  if (document.documentElement) boot();
  else document.addEventListener("DOMContentLoaded", boot, { once: true });
}
  app.installContent = installContent;
  var ctx = app.createContext();
  app.installCore(ctx);
  app.installTableAlign(ctx);
  app.installMatcher(ctx);
  app.installOverlay(ctx);
  app.installFieldDisplay(ctx);
  app.installInspect(ctx);
  app.installResponseModal(ctx);
  app.installPanel(ctx);
  app.installContent(ctx);
})(typeof globalThis !== "undefined" ? globalThis : this);
