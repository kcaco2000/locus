/**
 * Locus service worker: per-tab counts, badge, and toolbar-icon relay.
 * Full request and response bodies stay in the content script.
 */
importScripts("src/debug-log.js", "src/tab-state.js");

const PERSIST_DELAY = 150;
const store = LocusTabState.createStore();
const lastBadgeText = new Map();
const styledBadgeTabs = new Set();
let hydratedPromise = null;
let writeTimer = null;
let writeChain = Promise.resolve();

try { LocusDebug.observeStorage(); } catch (_) {}

function reportDebug(scope, err) {
  try { LocusDebug.error(scope, err); } catch (_) {}
}

function ensureHydrated() {
  if (!hydratedPromise) {
    hydratedPromise = chrome.storage.session.get(LocusTabState.STORAGE_KEY).then((data) => {
      store.hydrate(data && data[LocusTabState.STORAGE_KEY]);
      refreshBadges();
    }).catch((err) => {
      hydratedPromise = null;
      reportDebug("session-read", err);
    });
  }
  return hydratedPromise;
}

function persistNow() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  const snap = store.snapshot();
  const key = LocusTabState.STORAGE_KEY;
  writeChain = writeChain.then(() => chrome.storage.session.set({ [key]: snap })).catch((err) => {
    reportDebug("session-write", err);
  });
  return writeChain;
}

function schedulePersist() {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    persistNow();
  }, PERSIST_DELAY);
}

function updateBadge(tabId, force) {
  const id = Number(tabId);
  if (!Number.isInteger(id) || id < 0) return;
  const n = store.count(id);
  const text = n === 0 ? "" : n > 99 ? "99+" : String(n);
  if (!force && lastBadgeText.get(id) === text) return;
  lastBadgeText.set(id, text);
  try {
    Promise.resolve(chrome.action.setBadgeText({ tabId: id, text })).catch(() => {});
    if (text && !styledBadgeTabs.has(id)) {
      styledBadgeTabs.add(id);
      Promise.resolve(chrome.action.setBadgeBackgroundColor({ tabId: id, color: "#e85d04" })).catch(() => {});
      if (chrome.action.setBadgeTextColor) {
        Promise.resolve(chrome.action.setBadgeTextColor({ tabId: id, color: "#ffffff" })).catch(() => {});
      }
    }
  } catch (_) {}
}

function clearBadgeCache(tabId) {
  const id = Number(tabId);
  if (!Number.isInteger(id) || id < 0) return;
  lastBadgeText.delete(id);
  styledBadgeTabs.delete(id);
}

function refreshBadges() {
  store.tabIds().forEach((id) => updateBadge(id, true));
}

function sendToTab(tabId, message, frameId) {
  const opts = frameId == null ? {} : { frameId };
  return chrome.tabs.sendMessage(tabId, message, opts).catch(() => null);
}

function isUninjectable(url) {
  return !url || /^(chrome|chrome-extension|edge|about|devtools|chrome-search):/i.test(url);
}

function sendCommandToTab(tab, cmd) {
  if (!tab || tab.id == null || isUninjectable(tab.url || "")) return;
  sendToTab(tab.id, { type: "command", cmd }, 0);
}

function dispatchTabCommand(tab, cmd) {
  if (tab && tab.id != null && tab.url) {
    sendCommandToTab(tab, cmd);
    return;
  }
  const lookup = tab && tab.id != null
    ? chrome.tabs.get(tab.id).catch(() => null)
    : chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs[0] || null);
  Promise.resolve(lookup).then((resolved) => sendCommandToTab(resolved, cmd)).catch(() => {});
}

function handleActionClick(tab) {
  dispatchTabCommand(tab, "toggle-panel");
}
self.handleActionClick = handleActionClick;

function onTabActivated(tabId) {
  return ensureHydrated().then(() => {
    if (store.has(tabId)) {
      updateBadge(tabId, true);
      return null;
    }
    return sendToTab(tabId, { type: "command", cmd: "get-summary" }, 0).then((res) => {
      if (res && Array.isArray(res.ids)) {
        store.applySummary(tabId, res);
        persistNow();
      }
      updateBadge(tabId, true);
    });
  }).catch((err) => {
    reportDebug("activate", err);
  });
}

function handleMessage(message, sender) {
  const type = message && message.type;
  const tabId = sender.tab && sender.tab.id;

  if (type === "capture" && tabId != null) {
    const id = LocusTabState.captureId(message);
    if (id) store.capture(tabId, id);
    updateBadge(tabId);
    schedulePersist();
    return { ok: true };
  }

  if (type === "drop-records" && tabId != null) {
    const ids = Array.isArray(message.ids) ? message.ids : [];
    if (ids.length && store.drop(tabId, ids)) {
      updateBadge(tabId);
      schedulePersist();
    }
    return { ok: true };
  }

  if (type === "clear-records" && tabId != null) {
    store.clearRecords(tabId);
    updateBadge(tabId);
    persistNow();
    return { ok: true };
  }

  if (type === "tab-reset" && tabId != null) {
    clearBadgeCache(tabId);
    const changed = store.resetTab(tabId);
    updateBadge(tabId, true);
    if (changed) persistNow();
    return { ok: true };
  }

  if (type === "ui-state" && tabId != null) {
    const ui = store.setUi(tabId, message.patch);
    schedulePersist();
    return ui;
  }

  return { ok: false };
}

function handleCommand(command, tab) {
  if (command !== "toggle-inspect") return;
  dispatchTabCommand(tab, "toggle-inspect");
}
self.handleCommand = handleCommand;

chrome.action.onClicked.addListener(handleActionClick);
if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(handleCommand);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  try {
    const type = message && message.type;
    if (type === "open-options") {
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;
    }
    if (type === "reload-extension") {
      sendResponse({ ok: true });
      chrome.runtime.reload();
      return false;
    }
  } catch (err) {
    reportDebug("message", err);
    try { sendResponse({ ok: false, error: String(err) }); } catch (_) {}
    return false;
  }

  let settled = false;
  const reply = (payload) => {
    if (settled) return;
    settled = true;
    try { sendResponse(payload); } catch (_) {}
  };
  ensureHydrated().then(() => {
    try {
      reply(handleMessage(message, sender));
    } catch (err) {
      reportDebug("message", err);
      reply({ ok: false, error: String(err) });
    }
  }).catch((err) => {
    reportDebug("message", err);
    reply({ ok: false, error: String(err) });
  });
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearBadgeCache(tabId);
  ensureHydrated().then(() => {
    if (!store.has(tabId)) return;
    store.remove(tabId);
    persistNow();
  }).catch((err) => reportDebug("tab-removed", err));
});

chrome.tabs.onActivated.addListener((info) => {
  onTabActivated(info.tabId);
});

chrome.runtime.onInstalled.addListener(() => {
  Promise.resolve(chrome.action.setBadgeBackgroundColor({ color: "#e85d04" })).catch(() => {});
  if (chrome.action.setBadgeTextColor) {
    Promise.resolve(chrome.action.setBadgeTextColor({ color: "#ffffff" })).catch(() => {});
  }
});

self.__locusTest = {
  flush() {
    return ensureHydrated().then(() => persistNow());
  },
  snapshot() {
    return store.snapshot();
  },
  sessionText() {
    return ensureHydrated().then(() => persistNow()).then(() => {
      return chrome.storage.session.get(null).then((data) => JSON.stringify(data));
    });
  },
  simulateRestart() {
    return ensureHydrated().then(() => persistNow()).then(() => {
      store.clearMemory();
      return chrome.storage.session.get(LocusTabState.STORAGE_KEY);
    }).then((data) => {
      store.hydrate(data && data[LocusTabState.STORAGE_KEY]);
      refreshBadges();
      return store.snapshot();
    });
  },
  forget(tabId) {
    return ensureHydrated().then(() => {
      store.remove(tabId);
      clearBadgeCache(tabId);
      updateBadge(tabId, true);
      return persistNow();
    });
  },
  activate(tabId) {
    return onTabActivated(tabId);
  }
};
