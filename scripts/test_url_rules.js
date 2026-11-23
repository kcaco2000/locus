#!/usr/bin/env node
"use strict";

const rules = require("../locus/src/url-rules.js");
const EXAMPLE = "https://skcados-test.iktapp.com/adosadminfront/apis/dashboard/config/overview";
const WITH_QUERY = EXAMPLE + "?tab=live&n=2";

function assert(name, cond, detail) {
  if (!cond) {
    console.error("FAIL", name, detail || "");
    process.exitCode = 1;
  } else {
    console.log("PASS", name);
  }
}

const none = rules.explain(EXAMPLE, { keepQuery: true, rules: [] });
assert("no rules keeps full url", none.result === EXAMPLE && none.matched === false, none.result);

const marker = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "m", enabled: true, type: "marker", pattern: "/apis", host: "" }]
});
assert("marker /apis", marker.result === "/dashboard/config/overview", marker.result);

const prefix = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{
    id: "p",
    enabled: true,
    type: "prefix",
    pattern: "https://skcados-test.iktapp.com/adosadminfront/apis",
    host: ""
  }]
});
assert("full prefix", prefix.result === "/dashboard/config/overview", prefix.result);

const pathPrefix = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "pp", enabled: true, type: "prefix", pattern: "/adosadminfront/apis", host: "" }]
});
assert("path prefix", pathPrefix.result === "/dashboard/config/overview", pathPrefix.result);

const regex = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{
    id: "r",
    enabled: true,
    type: "regex",
    pattern: "https://[^/]+/adosadminfront/apis(/dashboard/config/overview)",
    host: ""
  }]
});
assert("regex capture", regex.result === "/dashboard/config/overview", regex.result);

const named = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{
    id: "n",
    enabled: true,
    type: "regex",
    pattern: "https://[^/]+/adosadminfront/apis(?<path>/dashboard/config/[^?#]*)",
    host: ""
  }]
});
assert("named group", named.result === "/dashboard/config/overview", named.result);

const bad = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "b", enabled: true, type: "regex", pattern: "(", host: "" }]
});
assert("invalid regex falls through", bad.result === EXAMPLE && bad.problems.length === 1, JSON.stringify(bad));
assert("regex error text", rules.regexError("(").indexOf("正则无效") === 0, rules.regexError("("));

const noGroup = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "g", enabled: true, type: "regex", pattern: "https://skcados-test", host: "" }]
});
assert("regex without group does not win", noGroup.result === EXAMPLE && noGroup.problems.length === 1, JSON.stringify(noGroup));

const missed = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "x", enabled: true, type: "marker", pattern: "/does-not-exist", host: "" }]
});
assert("no match fallback", missed.result === EXAMPLE && missed.matched === false, missed.result);

const disabled = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [
    { id: "off", enabled: false, type: "marker", pattern: "/apis", host: "" },
    { id: "on", enabled: true, type: "regex", pattern: "/apis(?<path>/dashboard/config/overview)", host: "" }
  ]
});
assert("skips disabled then uses next", disabled.result === "/dashboard/config/overview" && disabled.ruleId === "on", JSON.stringify(disabled));

const firstWins = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [
    { id: "first", enabled: true, type: "regex", pattern: "/apis(?<path>/dashboard)", host: "" },
    { id: "second", enabled: true, type: "marker", pattern: "/apis", host: "" }
  ]
});
assert("first enabled rule wins", firstWins.result === "/dashboard" && firstWins.ruleId === "first", JSON.stringify(firstWins));

const hostMiss = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "h", enabled: true, type: "marker", pattern: "/apis", host: "127.0.0.1" }]
});
assert("host scope skips other domains", hostMiss.matched === false, JSON.stringify(hostMiss));

const hostHit = rules.explain(EXAMPLE, {
  keepQuery: true,
  rules: [{ id: "h2", enabled: true, type: "marker", pattern: "/apis", host: "skcados-test.iktapp.com" }]
});
assert("host scope matches", hostHit.result === "/dashboard/config/overview", hostHit.result);

const queryKept = rules.explain(WITH_QUERY, {
  keepQuery: true,
  rules: [{ id: "q", enabled: true, type: "marker", pattern: "/apis", host: "" }]
});
assert("keep query by default", queryKept.result === "/dashboard/config/overview?tab=live&n=2", queryKept.result);

const queryDropped = rules.explain(WITH_QUERY, {
  keepQuery: false,
  rules: [{ id: "q2", enabled: true, type: "marker", pattern: "/apis", host: "" }]
});
assert("drop query when disabled", queryDropped.result === "/dashboard/config/overview", queryDropped.result);

const regexQuery = rules.explain(WITH_QUERY, {
  keepQuery: true,
  rules: [{ id: "rq", enabled: true, type: "regex", pattern: "/apis(/dashboard/config/overview)", host: "" }]
});
assert("regex capture plus original query", regexQuery.result === "/dashboard/config/overview?tab=live&n=2", regexQuery.result);

if (process.exitCode) process.exit(process.exitCode);
console.log("ALL URL RULE CHECKS PASSED");
