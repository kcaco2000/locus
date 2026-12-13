#!/usr/bin/env node
"use strict";

const stateApi = require("../locus/src/tab-state.js");

function assert(name, cond, detail) {
  if (!cond) {
    console.error("FAIL", name, detail || "");
    process.exitCode = 1;
  } else {
    console.log("PASS", name);
  }
}

let clock = 0;
const store = stateApi.createStore({
  now: function () { return ++clock; },
  maxIds: 3,
  maxTabs: 2,
  maxBytes: 80
});

assert("capture id from summary", stateApi.captureId({ summary: { id: "a" } }) === "a");
assert("capture id from legacy record", stateApi.captureId({ record: { id: "b", requestBody: "secret" } }) === "b");
assert("capture id ignores body-only payload", stateApi.captureId({ record: { requestBody: "secret" } }) === "");

store.capture(1, "a");
store.capture(1, "a");
assert("duplicate id does not increase count", store.count(1) === 1, String(store.count(1)));

store.capture(1, "b");
store.capture(1, "c");
store.capture(1, "d");
assert("per-tab cap drops the oldest id", store.snapshot().tabs["1"].ids.join(",") === "b,c,d", store.snapshot().tabs["1"].ids.join(","));

store.drop(1, ["c"]);
assert("drop removes only the named id", store.snapshot().tabs["1"].ids.join(",") === "b,d");

const wide = stateApi.createStore({
  now: function () { return ++clock; },
  maxIds: 10,
  maxTabs: 2,
  maxBytes: 10 * 1024
});
wide.capture(7, "keep");
wide.capture(8, "next");
wide.capture(9, "newest");
const kept = wide.snapshot().tabs;
assert("tab budget evicts the least recently active tab", !kept["7"] && kept["8"] && kept["9"], Object.keys(kept).join(","));

const heavy = stateApi.createStore({
  now: function () { return ++clock; },
  maxIds: 10,
  maxTabs: 10,
  maxBytes: 80
});
heavy.capture(1, "a");
heavy.capture(2, "b");
assert("byte budget evicts an older tab", heavy.tabIds().join(",") === "2", heavy.tabIds().join(","));
assert("stored snapshot has no bodies", JSON.stringify(heavy.snapshot()).indexOf("requestBody") === -1 && JSON.stringify(heavy.snapshot()).indexOf("responseBody") === -1);

const saved = store.snapshot();
store.clearMemory();
assert("cleared memory is empty", store.tabIds().length === 0);
store.hydrate(saved);
assert("hydrate restores ids", store.count(1) === 2, String(store.count(1)));

const legacy = stateApi.createStore({ maxIds: 5, maxTabs: 5, maxBytes: 1024 });
legacy.hydrate({
  tabs: {
    "4": {
      ids: ["ok", "ok", "", 12, "tail"],
      ui: { annotateOn: true, panelOpen: false },
      requestBody: "nope",
      responseBody: "nope",
      updatedAt: 3
    }
  }
});
const restored = legacy.snapshot().tabs["4"];
assert("hydrate dedupes ids and drops non-strings", restored.ids.join(",") === "ok,tail", restored.ids.join(","));
assert("hydrate keeps ui flags only", restored.ui.annotateOn === true && restored.ui.panelOpen === false);
assert("hydrate result has no bodies", JSON.stringify(legacy.snapshot()).indexOf("requestBody") === -1);

const resetStore = stateApi.createStore({ now: function () { return ++clock; }, maxIds: 10, maxTabs: 2, maxBytes: 10 * 1024 });
assert("resetTab ignores absent tab", resetStore.resetTab(99) === false && !resetStore.has(99));
resetStore.capture(10, "x");
resetStore.setUi(10, { annotateOn: true, panelOpen: true });
assert("resetTab clears ids and ui", resetStore.resetTab(10) === true && resetStore.count(10) === 0 && resetStore.snapshot().tabs["10"].ui.panelOpen === false && resetStore.snapshot().tabs["10"].ui.annotateOn === false);
resetStore.setUi(11, { panelOpen: true });
resetStore.setUi(12, { panelOpen: true });
assert("setUi enforces maxTabs budget", resetStore.tabIds().length === 2 && !resetStore.has(10), resetStore.tabIds().join(","));

const protoStore = stateApi.createStore({ maxIds: 10, maxTabs: 5, maxBytes: 10 * 1024 });
protoStore.applySummary(1, { ids: ["toString", "constructor", "normal"] });
assert("applySummary handles Object.prototype keys", protoStore.count(1) === 3, String(protoStore.count(1)));
protoStore.drop(1, ["toString"]);
assert("drop handles Object.prototype keys", protoStore.snapshot().tabs["1"].ids.join(",") === "constructor,normal", protoStore.snapshot().tabs["1"].ids.join(","));
protoStore.clearRecords(1);
assert("bytes matches empty tab overhead after clearRecords", protoStore.bytes() === 2 + 1 + 48, String(protoStore.bytes()));
protoStore.remove(1);
assert("bytes returns to baseline after remove", protoStore.bytes() === 2, String(protoStore.bytes()));

if (process.exitCode) process.exit(process.exitCode);
console.log("tab state checks passed");
