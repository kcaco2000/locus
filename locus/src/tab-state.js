/**
 * Per-tab background state: id lists and UI flags only.
 * No request bodies, response bodies, or headers are stored.
 */
(function (root) {
  "use strict";

  var STORAGE_KEY = "locusTabStateV1";
  var DEFAULT_MAX_IDS = 500;
  var DEFAULT_MAX_TABS = 200;
  var DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

  function createStore(options) {
    var opts = options || {};
    var maxIds = opts.maxIds || DEFAULT_MAX_IDS;
    var maxTabs = opts.maxTabs || DEFAULT_MAX_TABS;
    var maxBytes = opts.maxBytes || DEFAULT_MAX_BYTES;
    var now = typeof opts.now === "function" ? opts.now : function () { return Date.now(); };
    var tabs = new Map();
    var totalBytes = 2;

    function touch(entry) {
      entry.updatedAt = now();
    }

    function entryOverhead(key) {
      return key.length + 48;
    }

    function ensure(tabId) {
      var key = String(tabId);
      var entry = tabs.get(key);
      if (!entry) {
        var baseBytes = entryOverhead(key);
        entry = {
          ids: [],
          idSet: new Set(),
          byteLen: baseBytes,
          ui: { annotateOn: false, panelOpen: false },
          updatedAt: now()
        };
        tabs.set(key, entry);
        totalBytes += baseBytes;
      }
      return entry;
    }

    function setEntryIds(key, entry, ids) {
      var nextSet = new Set();
      var nextBytes = entryOverhead(key);
      for (var i = 0; i < ids.length; i++) {
        nextSet.add(ids[i]);
        nextBytes += ids[i].length + 4;
      }
      totalBytes += nextBytes - entry.byteLen;
      entry.ids = ids;
      entry.idSet = nextSet;
      entry.byteLen = nextBytes;
    }

    function trimIds(entry) {
      if (entry.ids.length > maxIds) {
        var dropped = entry.ids.splice(0, entry.ids.length - maxIds);
        for (var i = 0; i < dropped.length; i++) {
          entry.idSet.delete(dropped[i]);
          var delta = dropped[i].length + 4;
          entry.byteLen -= delta;
          totalBytes -= delta;
        }
      }
    }

    function bytes() {
      return totalBytes;
    }

    function evict() {
      while (tabs.size > maxTabs || (tabs.size > 0 && totalBytes > maxBytes)) {
        var oldestKey = null;
        var oldestAt = Infinity;
        tabs.forEach(function (entry, key) {
          if (entry.updatedAt < oldestAt) {
            oldestAt = entry.updatedAt;
            oldestKey = key;
          }
        });
        if (oldestKey == null) break;
        var removed = tabs.get(oldestKey);
        if (removed) totalBytes -= removed.byteLen;
        tabs.delete(oldestKey);
      }
    }

    function capture(tabId, id) {
      if (tabId == null || typeof id !== "string" || !id) return false;
      var entry = ensure(tabId);
      touch(entry);
      if (entry.idSet.has(id)) {
        evict();
        return false;
      }
      entry.ids.push(id);
      entry.idSet.add(id);
      var delta = id.length + 4;
      entry.byteLen += delta;
      totalBytes += delta;
      trimIds(entry);
      evict();
      return true;
    }

    function drop(tabId, ids) {
      var key = String(tabId);
      var entry = tabs.get(key);
      if (!entry || !ids || !ids.length) return false;
      var skip = Object.create(null);
      for (var i = 0; i < ids.length; i++) skip[ids[i]] = true;
      var next = [];
      var removed = false;
      for (var j = 0; j < entry.ids.length; j++) {
        if (skip[entry.ids[j]]) removed = true;
        else next.push(entry.ids[j]);
      }
      if (!removed) return false;
      setEntryIds(key, entry, next);
      touch(entry);
      return true;
    }

    function clearRecords(tabId) {
      var key = String(tabId);
      var entry = ensure(tabId);
      setEntryIds(key, entry, []);
      touch(entry);
      evict();
    }

    function resetTab(tabId) {
      var key = String(tabId);
      var entry = tabs.get(key);
      if (!entry) return false;
      setEntryIds(key, entry, []);
      entry.ui = { annotateOn: false, panelOpen: false };
      touch(entry);
      evict();
      return true;
    }

    function remove(tabId) {
      var key = String(tabId);
      var entry = tabs.get(key);
      if (entry) {
        totalBytes -= entry.byteLen;
        tabs.delete(key);
      }
    }

    function setUi(tabId, patch) {
      var entry = ensure(tabId);
      if (patch && typeof patch === "object") {
        if (typeof patch.annotateOn === "boolean") entry.ui.annotateOn = patch.annotateOn;
        if (typeof patch.panelOpen === "boolean") entry.ui.panelOpen = patch.panelOpen;
      }
      touch(entry);
      evict();
      return { annotateOn: entry.ui.annotateOn, panelOpen: entry.ui.panelOpen };
    }

    function count(tabId) {
      var entry = tabs.get(String(tabId));
      return entry ? entry.ids.length : 0;
    }

    function has(tabId) {
      return tabs.has(String(tabId));
    }

    function applySummary(tabId, summary) {
      if (!summary || typeof summary !== "object") return;
      var key = String(tabId);
      var entry = ensure(tabId);
      if (Array.isArray(summary.ids)) {
        var seen = Object.create(null);
        var ids = [];
        for (var i = 0; i < summary.ids.length; i++) {
          var id = summary.ids[i];
          if (typeof id !== "string" || !id || seen[id]) continue;
          seen[id] = true;
          ids.push(id);
        }
        if (ids.length > maxIds) ids = ids.slice(ids.length - maxIds);
        setEntryIds(key, entry, ids);
      }
      if (typeof summary.annotateOn === "boolean") entry.ui.annotateOn = summary.annotateOn;
      if (typeof summary.panelOpen === "boolean") entry.ui.panelOpen = summary.panelOpen;
      touch(entry);
      evict();
    }

    function snapshot() {
      var obj = { tabs: {} };
      tabs.forEach(function (entry, key) {
        obj.tabs[key] = {
          ids: entry.ids.slice(),
          ui: { annotateOn: !!entry.ui.annotateOn, panelOpen: !!entry.ui.panelOpen },
          updatedAt: entry.updatedAt
        };
      });
      return obj;
    }

    function hydrate(data) {
      tabs.clear();
      totalBytes = 2;
      var source = data && data.tabs;
      if (!source || typeof source !== "object") return;
      Object.keys(source).forEach(function (key) {
        var raw = source[key];
        if (!raw || typeof raw !== "object") return;
        var seen = Object.create(null);
        var ids = [];
        var list = Array.isArray(raw.ids) ? raw.ids : [];
        for (var i = 0; i < list.length; i++) {
          var id = list[i];
          if (typeof id !== "string" || !id || seen[id]) continue;
          seen[id] = true;
          ids.push(id);
        }
        if (ids.length > maxIds) ids = ids.slice(ids.length - maxIds);
        var k = String(key);
        var idSet = new Set(ids);
        var byteLen = entryOverhead(k);
        for (var j = 0; j < ids.length; j++) byteLen += ids[j].length + 4;
        tabs.set(k, {
          ids: ids,
          idSet: idSet,
          byteLen: byteLen,
          ui: {
            annotateOn: !!(raw.ui && raw.ui.annotateOn),
            panelOpen: !!(raw.ui && raw.ui.panelOpen)
          },
          updatedAt: Number(raw.updatedAt) || 0
        });
        totalBytes += byteLen;
      });
      evict();
    }

    function clearMemory() {
      tabs.clear();
      totalBytes = 2;
    }

    function tabIds() {
      return Array.from(tabs.keys());
    }

    return {
      capture: capture,
      drop: drop,
      clearRecords: clearRecords,
      resetTab: resetTab,
      remove: remove,
      setUi: setUi,
      count: count,
      has: has,
      applySummary: applySummary,
      snapshot: snapshot,
      hydrate: hydrate,
      clearMemory: clearMemory,
      tabIds: tabIds,
      bytes: bytes
    };
  }

  function captureId(message) {
    if (!message || typeof message !== "object") return "";
    var summary = message.summary;
    if (summary && typeof summary.id === "string" && summary.id) return summary.id;
    var record = message.record;
    if (record && typeof record.id === "string" && record.id) return record.id;
    return "";
  }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    DEFAULT_MAX_IDS: DEFAULT_MAX_IDS,
    DEFAULT_MAX_TABS: DEFAULT_MAX_TABS,
    DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES,
    createStore: createStore,
    captureId: captureId
  };
  root.LocusTabState = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
