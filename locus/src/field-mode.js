(function () {
  "use strict";

  const KEY = "fieldMode";
  const DEFAULT = "card";
  const MODES = new Set(["off", DEFAULT, "column"]);

  function observe(listener) {
    let receivedChange = false;
    function publish(value) {
      const mode = value === "badge" ? "column" : value;
      listener(MODES.has(mode) ? mode : DEFAULT);
    }
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local" || !changes[KEY]) return;
      receivedChange = true;
      publish(changes[KEY].newValue);
    });
    chrome.storage.local.get(KEY, function (data) {
      if (chrome.runtime.lastError || receivedChange) return;
      publish(data[KEY]);
    });
  }

  function set(mode) {
    if (!MODES.has(mode)) return Promise.reject(new Error("Invalid field display mode"));
    return chrome.storage.local.set({ [KEY]: mode });
  }

  globalThis.LocusFieldMode = { DEFAULT, observe, set };
})();
