/**
 * Locus service worker: per-tab record store, badge, and toolbar-icon relay.
 */
const MAX_RECORDS = 500;
const tabRecords = new Map();
const tabUi = new Map();

function getUi(tabId) {
  if (!tabUi.has(tabId)) {
    tabUi.set(tabId, { annotateOn: false, panelOpen: false });
  }
  return tabUi.get(tabId);
}

function listFor(tabId) {
  if (!tabRecords.has(tabId)) tabRecords.set(tabId, []);
  return tabRecords.get(tabId);
}

function compact(record) {
  const copy = Object.assign({}, record);
  return copy;
}

function pushRecord(tabId, record) {
  const list = listFor(tabId);
  list.push(compact(record));
  if (list.length > MAX_RECORDS) {
    list.splice(0, list.length - MAX_RECORDS);
  }
  updateBadge(tabId);
}

function updateBadge(tabId) {
  const list = tabRecords.get(tabId);
  const n = list ? list.length : 0;
  const text = n === 0 ? "" : n > 99 ? "99+" : String(n);
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#e85d04" }).catch(() => {});
  chrome.action.setBadgeTextColor?.({ tabId, color: "#ffffff" });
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

chrome.action.onClicked.addListener(handleActionClick);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  try {
    const type = message && message.type;
    const tabId = sender.tab && sender.tab.id;

    if (type === "open-options") {
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;
    }

    if (type === "reload-extension") {
      chrome.runtime.reload();
      sendResponse({ ok: true });
      return false;
    }

    if (type === "capture" && tabId != null) {
      pushRecord(tabId, message.record);
      sendResponse({ ok: true });
      return false;
    }

    if (type === "drop-records" && tabId != null) {
      const ids = new Set(Array.isArray(message.ids) ? message.ids : []);
      if (ids.size) {
        const list = listFor(tabId).filter((record) => !ids.has(record.id));
        tabRecords.set(tabId, list);
        updateBadge(tabId);
      }
      sendResponse({ ok: true });
      return false;
    }

    if (type === "ui-state" && tabId != null) {
      const ui = getUi(tabId);
      if (message.patch) Object.assign(ui, message.patch);
      sendResponse(ui);
      return false;
    }

    if (type === "get-tab-state") {
      const id = message.tabId;
      if (id == null) {
        sendResponse({ records: [], ui: { annotateOn: false, panelOpen: false } });
        return false;
      }
      sendResponse({
        records: listFor(id),
        ui: getUi(id)
      });
      return false;
    }

    if (type === "popup-command") {
      const id = message.tabId;
      if (id == null) {
        sendResponse({ ok: false });
        return false;
      }
      if (message.cmd === "clear") {
        tabRecords.set(id, []);
        updateBadge(id);
      }
      sendToTab(id, { type: "command", cmd: message.cmd, payload: message.payload }, 0)
        .then((res) => sendResponse(res || { ok: true }));
      return true;
    }

    if (type === "query-content") {
      const id = message.tabId;
      if (id == null) {
        sendResponse(null);
        return false;
      }
      sendToTab(id, { type: "command", cmd: "get-state" }, 0).then((res) => {
        sendResponse(res);
      });
      return true;
    }
  } catch (err) {
    try { sendResponse({ ok: false, error: String(err) }); } catch (_) {}
  }
  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabRecords.delete(tabId);
  tabUi.delete(tabId);
});

chrome.tabs.onActivated.addListener((info) => {
  updateBadge(info.tabId);
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: "#e85d04" });
});
