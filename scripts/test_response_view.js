#!/usr/bin/env node
"use strict";

const rv = require("../locus/src/response-view.js");

function assert(name, cond, detail) {
  if (!cond) {
    console.error("FAIL", name, detail || "");
    process.exitCode = 1;
  } else {
    console.log("PASS", name);
  }
}

// 1. analyze()
assert("analyze null is empty", rv.analyze(null).isEmpty === true);
assert("analyze whitespace is empty", rv.analyze("   \n\t ").isEmpty === true);

const sampleObj = {
  code: 0,
  message: "ok",
  nested: {
    active: true,
    emptyObj: {},
    emptyArr: [],
    note: '<script>"quote"&amp;</script>',
    last: null
  },
  users: [
    { id: 1001, name: "林晓舟", city: "杭州" },
    { id: 1002, name: "村上春树", city: "京都" }
  ]
};
const compactJson = JSON.stringify(sampleObj);
const analyzedJson = rv.analyze(compactJson);
assert("analyze valid json", analyzedJson.isJson === true && !analyzedJson.isEmpty);
assert("analyze formats json", analyzedJson.formattedText === JSON.stringify(sampleObj, null, 2));

const analyzedPlain = rv.analyze("line1\r\nline2\n<html>ok</html>");
assert("analyze plain text", analyzedPlain.isJson === false && !analyzedPlain.isEmpty);

// 2. buildJsonLines() exact fidelity & folding metadata
const model = rv.buildJsonLines(sampleObj);
const reconstructed = model.lines.map((l) => l.plain).join("\n");
assert("json lines match JSON.stringify byte-for-byte", reconstructed === JSON.stringify(sampleObj, null, 2), reconstructed);
assert("json foldCount counts non-empty containers", model.foldCount === 5, String(model.foldCount));
assert("nestedFoldIds excludes root", model.nestedFoldIds.length === 4 && !model.nestedFoldIds.includes(1), JSON.stringify(model.nestedFoldIds));

const flatModel = rv.buildJsonLines({ a: 1, b: "x" });
assert("collapseAllTargets falls back to root on flat object", JSON.stringify(rv.collapseAllTargets(flatModel)) === "[1]");
assert("collapseAllTargets prefers nested blocks", JSON.stringify(rv.collapseAllTargets(model)) === JSON.stringify(model.nestedFoldIds));

const openNested = model.lines.find((l) => l.key === "nested");
assert("open line excludes own foldId from ancestors", openNested && !openNested.ancestors.includes(openNested.foldId));
const closeNested = model.lines[openNested.closeLine - 1];
assert("close line includes own foldId in ancestors", closeNested && closeNested.ancestors.includes(openNested.foldId));

// 3. findMatches()
const cityMatches = rv.findMatches(model.lines, "CITY");
assert("case-insensitive search finds all matches", cityMatches.length === 2, String(cityMatches.length));
assert("empty search returns zero matches", rv.findMatches(model.lines, "").length === 0);

// 4. renderLinesHtml() syntax highlighting, folding, cross-token search, escaping
const rendered = rv.renderLinesHtml(model, {
  showLineNumbers: true,
  enableFold: true,
  foldedIds: new Set([openNested.foldId]),
  query: 'city": "杭',
  activeMatchIndex: 0
});
assert("render includes line numbers", rendered.html.includes('class="code-ln"'));
assert("render includes syntax classes",
  rendered.html.includes('class="j-key"') &&
  rendered.html.includes('class="j-str"') &&
  rendered.html.includes('class="j-num"') &&
  rendered.html.includes('class="j-bool"') &&
  rendered.html.includes('class="j-null"')
);
assert("render marks folded opening row", rendered.html.includes('class="code-row is-folded" data-line="' + openNested.lineNo + '"'));
assert("render hides child and close rows of folded node",
  rendered.html.includes('class="code-row folded-child" data-line="' + openNested.closeLine + '"')
);
assert("render escapes raw HTML tags safely", !rendered.html.includes("<script>") && rendered.html.includes("&lt;script&gt;"));
assert("cross-token search finds match and marks active", rendered.matchCount === 1 && rendered.html.includes('class="hl active" data-match-group="0" data-match-idx="0"'));

// 5. buildPlainLines()
const plainModel = rv.buildPlainLines("alpha\r\nbeta\ngamma");
assert("plain lines normalize CRLF", plainModel.lines.length === 3 && plainModel.lines[0].plain === "alpha" && plainModel.lines[2].plain === "gamma");
const plainRendered = rv.renderLinesHtml(plainModel, { showLineNumbers: true, enableFold: false, query: "a" });
assert("plain search finds multi-match lines", plainRendered.matchCount === 5, String(plainRendered.matchCount));
