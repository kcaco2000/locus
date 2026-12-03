/**
 * Bounded diagnostic log. Off unless chrome.storage.local.debugLog === true.
 * Records only a timestamp, scope, and truncated message.
 */
(function (root) {
  "use strict";

  var MAX_ENTRIES = 50;
  var MAX_MESSAGE = 300;
  var enabled = false;
  var observing = false;
  var buffer = [];

  function messageOf(err) {
    var text = "";
    try {
      if (err == null) text = "";
      else if (typeof err === "string") text = err;
      else if (err && typeof err.message === "string") text = err.message;
      else text = String(err);
    } catch (_) {
      text = "error";
    }
    if (text.length > MAX_MESSAGE) text = text.slice(0, MAX_MESSAGE);
    return text;
  }

  function isEnabled() {
    return enabled;
  }

  function setEnabled(value) {
    enabled = value === true;
  }

  function error(scope, err) {
    try {
      var entry = {
        ts: Date.now(),
        scope: String(scope || "unknown"),
        message: messageOf(err)
      };
      buffer.push(entry);
      if (buffer.length > MAX_ENTRIES) buffer.splice(0, buffer.length - MAX_ENTRIES);
      if (enabled && typeof console !== "undefined" && typeof console.debug === "function") {
        console.debug("[Locus:" + entry.scope + "]", entry.message);
      }
    } catch (_) {}
  }

  function recent() {
    return buffer.map(function (entry) {
      return { ts: entry.ts, scope: entry.scope, message: entry.message };
    });
  }

  function clear() {
    buffer = [];
  }

  var listeners = [];

  function notify() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](enabled); } catch (_) {}
    }
  }

  function applyStored(value) {
    var next = value === true;
    var changed = next !== enabled;
    setEnabled(next);
    if (changed) notify();
  }

  function observeStorage(onChange) {
    try {
      if (typeof onChange === "function" && listeners.indexOf(onChange) === -1) {
        listeners.push(onChange);
      }
      if (observing) return;
      var chromeRef = typeof chrome !== "undefined" ? chrome : null;
      if (!chromeRef || !chromeRef.storage || !chromeRef.storage.local || !chromeRef.storage.onChanged) return;
      observing = true;
      chromeRef.storage.local.get("debugLog", function (data) {
        try {
          if (chromeRef.runtime) void chromeRef.runtime.lastError;
          applyStored(data && data.debugLog);
        } catch (_) {}
      });
      chromeRef.storage.onChanged.addListener(function (changes, area) {
        try {
          if (area !== "local" || !changes.debugLog) return;
          applyStored(changes.debugLog.newValue);
        } catch (_) {}
      });
    } catch (_) {}
  }

  var api = {
    MAX_ENTRIES: MAX_ENTRIES,
    MAX_MESSAGE: MAX_MESSAGE,
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    observeStorage: observeStorage,
    error: error,
    recent: recent,
    clear: clear
  };
  root.LocusDebug = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
