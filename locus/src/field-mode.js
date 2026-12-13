(function () {
  "use strict";

  const KEY = "fieldMode";
  const DEFAULT = "off";
  const MODES = new Set(["off", "card", "column"]);

  function observe(listener) {
    let receivedChange = false;
    let active = true;
    function publish(value) {
      if (!active) return;
      const mode = value === "badge" ? "column" : value;
      listener(MODES.has(mode) ? mode : DEFAULT);
    }
    function onChanged(changes, area) {
      if (area !== "local" || !changes[KEY]) return;
      receivedChange = true;
      publish(changes[KEY].newValue);
    }
    chrome.storage.onChanged.addListener(onChanged);
    chrome.storage.local.get(KEY, function (data) {
      if (chrome.runtime.lastError || receivedChange) return;
      publish(data[KEY]);
    });
    return function unobserve() {
      if (!active) return;
      active = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }

  function set(mode) {
    if (!MODES.has(mode)) return Promise.reject(new Error("Invalid field display mode"));
    return chrome.storage.local.set({ [KEY]: mode });
  }

  globalThis.LocusFieldMode = { DEFAULT, observe, set };
})();
