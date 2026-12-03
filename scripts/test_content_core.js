#!/usr/bin/env node
"use strict";

require("../locus/src/field-mode.js");
global.window = global;
global.location = { href: "http://127.0.0.1:8765/" };
require("../locus/src/content-styles.js");
const core = require("../locus/src/content-core.js");

function assert(name, cond, detail) {
  if (!cond) {
    console.error("FAIL", name, detail || "");
    process.exitCode = 1;
  } else {
    console.log("PASS", name);
  }
}

const ctx = core.createContext();
core.installCore(ctx);
assert("scan cap stays 8000", ctx.MAX_SCAN_NODES === 8000, String(ctx.MAX_SCAN_NODES));
assert("escape", ctx.esc("<a&'\">") === "&lt;a&amp;&#39;&quot;&gt;", ctx.esc("<a&'\">"));
assert(
  "normalize numeric path",
  ctx.normalizeEndpoint("http://127.0.0.1:8765/users/42") === "http://127.0.0.1:8765/users/:id",
  ctx.normalizeEndpoint("http://127.0.0.1:8765/users/42")
);
assert(
  "query params",
  ctx.formatRequestParams({ method: "GET", url: "http://127.0.0.1:8765/api?a=1&b=2" }) === '{\n  "a": "1",\n  "b": "2"\n}'
);
assert(
  "json response",
  ctx.formatResponseBody({ responseBody: '{"z":1}' }) === '{\n  "z": 1\n}'
);
const curl = ctx.toCurl({
  url: "http://x.test/a",
  method: "POST",
  requestHeaders: { Accept: "application/json" },
  requestBody: "hi"
});
assert("curl keeps the full url", curl.indexOf("curl 'http://x.test/a'") === 0 && curl.indexOf("-X POST") !== -1 && curl.indexOf("hi") !== -1, curl);
const posted = ctx.formatRequestParams({
  method: "POST",
  url: "http://127.0.0.1:8765/api",
  requestBody: '{"n":1}',
  requestBodyKind: "json",
  requestHeaders: { "Content-Type": "application/json" }
});
assert("json request params", posted === '{\n  "n": 1\n}', posted);

if (process.exitCode) process.exit(process.exitCode);
console.log("content core checks passed");
