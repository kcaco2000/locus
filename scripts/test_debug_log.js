#!/usr/bin/env node
"use strict";

const debug = require("../locus/src/debug-log.js");

function assert(name, cond, detail) {
  if (!cond) {
    console.error("FAIL", name, detail || "");
    process.exitCode = 1;
  } else {
    console.log("PASS", name);
  }
}

debug.clear();
debug.setEnabled(false);
assert("debug log starts disabled", debug.isEnabled() === false);

const seen = [];
const original = console.debug;
console.debug = function () {
  seen.push(Array.prototype.slice.call(arguments));
};

debug.error("boot", new Error("hidden"));
assert("disabled log does not print", seen.length === 0, String(seen.length));
assert("disabled log still records", debug.recent().length === 1 && debug.recent()[0].scope === "boot");

debug.setEnabled(true);
debug.error("probe", new Error("hello"));
assert("enabled log prints the Locus prefix", seen.length === 1 && seen[0][0] === "[Locus:probe]" && seen[0][1] === "hello", JSON.stringify(seen));

debug.error("long", new Error("x".repeat(500)));
assert("message is truncated", debug.recent()[debug.recent().length - 1].message.length === debug.MAX_MESSAGE);

debug.clear();
for (var i = 0; i < 60; i++) debug.error("loop", "m" + i);
const recent = debug.recent();
assert("ring buffer keeps 50", recent.length === debug.MAX_ENTRIES, String(recent.length));
assert("ring buffer keeps the newest", recent[0].message === "m10" && recent[recent.length - 1].message === "m59", recent[0].message + ".." + recent[recent.length - 1].message);

debug.error("body", { message: "hook failed", requestBody: "SECRET-BODY", responseBody: "SECRET-RESPONSE" });
const dumped = JSON.stringify(debug.recent());
assert("records omit request and response bodies", dumped.indexOf("SECRET-BODY") === -1 && dumped.indexOf("SECRET-RESPONSE") === -1 && dumped.indexOf("requestBody") === -1, dumped);

console.debug = original;
debug.setEnabled(false);
debug.clear();

if (process.exitCode) process.exit(process.exitCode);
console.log("debug log checks passed");
