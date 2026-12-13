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

const formCurl = ctx.toCurl({
  url: "http://x.test/upload",
  method: "POST",
  requestBodyKind: "form",
  requestHeaders: { "Content-Type": "multipart/form-data; boundary=abc", Authorization: "Bearer tok" },
  requestBody: '{"name":"alice","tag":["a","b"]}'
});
assert(
  "multipart curl uses -F and drops boundary content-type",
  formCurl.indexOf("-F 'name=alice'") !== -1 &&
  formCurl.indexOf("-F 'tag=a'") !== -1 &&
  formCurl.indexOf("-F 'tag=b'") !== -1 &&
  formCurl.indexOf("multipart/form-data") === -1,
  formCurl
);

assert("cssEscapeId handles leading digit", ctx.cssEscapeId("123abc") === "\\31 23abc", ctx.cssEscapeId("123abc"));
assert("leafName strips array indices", ctx.leafName("data.records[0].totalScore") === "totalScore", ctx.leafName("data.records[0].totalScore"));

const sampleRec = { id: "r1", responseBody: '{"ok":true}', responseHeaders: { "Content-Type": "application/json" } };
ctx.state.records.push(sampleRec);
ctx.rebuildRecordIndex();
assert("recordById finds indexed record", ctx.recordById("r1") === sampleRec);
const p1 = ctx.parsedRecordJson(sampleRec);
const p2 = ctx.parsedRecordJson(sampleRec);
assert("parsedRecordJson caches parsed object", p1 && p1.ok === true && p1 === p2);
sampleRec.responseBody = '{"ok":false}';
const p3 = ctx.parsedRecordJson(sampleRec);
assert("parsedRecordJson invalidates on body change", p3 && p3.ok === false && p3 !== p1);

if (process.exitCode) process.exit(process.exitCode);
console.log("content core checks passed");
