/**
 * Locus service worker: per-tab counts, badge, and toolbar-icon relay.
 * Full request and response bodies stay in the content script.
 */
importScripts("src/debug-log.js", "src/tab-state.js");

const PERSIST_DELAY = 150;
const store = LocusTabState.createStore();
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

function updateBadge(tabId) {
  const id = Number(tabId);
  if (!Number.isInteger(id) || id < 0) return;
  const n = store.count(id);
  const text = n === 0 ? "" : n > 99 ? "99+" : String(n);
  try {
    chrome.action.setBadgeText({ tabId: id, text }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId: id, color: "#e85d04" }).catch(() => {});
    chrome.action.setBadgeTextColor?.({ tabId: id, color: "#ffffff" });
  } catch (_) {}
}

function refreshBadges() {
  store.tabIds().forEach((id) => updateBadge(id));
}

function sendToTab(tabId, message, frameId) {
  const opts = frameId == null ? {} : { frameId };
  return chrome.tabs.sendMessage(tabId, message, opts).catch(() => null);
}

function isUninjectable(url) {
  return !url || /^(chrome|chrome-extension|edge|about|devtools|chrome-search):/i.test(url);
}

function togglePanel(tab) {
  if (!tab || tab.id == null || isUninjectable(tab.url || "")) return;
  sendToTab(tab.id, { type: "command", cmd: "toggle-panel" }, 0);
}

function handleActionClick(tab) {
  if (tab && tab.id != null && tab.url) {
    togglePanel(tab);
    return;
  }
  const lookup = tab && tab.id != null
    ? chrome.tabs.get(tab.id).catch(() => null)
    : chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs[0] || null);
  Promise.resolve(lookup).then(togglePanel).catch(() => {});
}
self.handleActionClick = handleActionClick;

function onTabActivated(tabId) {
  return ensureHydrated().then(() => {
    if (store.has(tabId)) {
      updateBadge(tabId);
      return null;
    }
    return sendToTab(tabId, { type: "command", cmd: "get-summary" }, 0).then((res) => {
      if (res && Array.isArray(res.ids)) {
        store.applySummary(tabId, res);
        persistNow();
      }
      updateBadge(tabId);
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
    const changed = store.resetTab(tabId);
    updateBadge(tabId);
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

chrome.action.onClicked.addListener(handleActionClick);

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
  chrome.action.setBadgeBackgroundColor({ color: "#e85d04" }).catch(() => {});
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
      updateBadge(tabId);
      return persistNow();
    });
  },
  activate(tabId) {
    return onTabActivated(tabId);
  }
};
