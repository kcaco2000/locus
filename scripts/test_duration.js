#!/usr/bin/env node
"use strict";

const duration = require("../locus/src/duration.js");

function assert(name, cond, detail) {
  if (!cond) {
    console.error("FAIL", name, detail || "");
    process.exitCode = 1;
  } else {
    console.log("PASS", name);
  }
}

function eq(ms, expected) {
  const got = duration.format(ms);
  assert("format " + ms + " -> " + expected, got === expected, got);
}

eq(850, "850ms");
eq(850.4, "850.4ms");
eq(850.04, "850ms");
eq(0, "0ms");
eq(-4, "0ms");
eq(NaN, "0ms");
eq(999.9, "999.9ms");
eq(999.96, "1s");
eq(1000, "1s");
eq(1004, "1s");
eq(1010, "1.01s");
eq(1050, "1.05s");
eq(1100, "1.1s");
eq(1250, "1.25s");
eq(1994, "1.99s");
eq(1999, "2s");
eq(3000, "3s");
eq(3000.4, "3s");
eq(3010, "3.01s");

assert("sorting value stays numeric", Number(1250) > Number(850) && duration.format(1250) !== "1250ms", "");
