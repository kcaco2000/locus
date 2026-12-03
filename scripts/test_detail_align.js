#!/usr/bin/env node
"use strict";

const assert = require("assert");
const align = require("../locus/src/table-align.js");

// Unit numbers
assert.deepStrictEqual(align.parseUnitNumber("10分"), { value: 10, unit: "分" });
assert.deepStrictEqual(align.parseUnitNumber("4.5星"), { value: 4.5, unit: "星" });
assert.deepStrictEqual(align.parseUnitNumber("1,200元"), { value: 1200, unit: "元" });
assert.deepStrictEqual(align.parseUnitNumber("6岁"), { value: 6, unit: "岁" });
assert.strictEqual(align.parseUnitNumber("192万"), null, "万 stays handled by parseLooseNumber rounding");
assert.strictEqual(align.parseUnitNumber("12.7%"), null, "% stays handled by parseLooseNumber rounding");

// Mask matching
assert.strictEqual(align.maskMatch("183****6799", "18367196799"), true);
assert.strictEqual(align.maskMatch("330106********0028", "330106201903180028"), true);
assert.strictEqual(align.maskMatch("3***********8", "330106201903180028"), true);
assert.strictEqual(align.maskMatch("张*", "张三"), true);
assert.strictEqual(align.maskMatch("张*丰", "张三丰"), true);
assert.strictEqual(align.maskMatch("x***@example.com", "xiaozhou.lin@example.com"), true);
assert.strictEqual(align.maskMatch("183****9999", "18367196799"), false);
assert.strictEqual(align.maskMatch("张*", "张三丰"), false);

// Date matching
assert.strictEqual(align.matchDate("2024-10-12 19:03:17", "2024-10-12"), true);
assert.strictEqual(align.matchDate("2024-10-12T19:03:17.000Z", "2024-10-12"), true);
assert.strictEqual(align.matchDate("2024-10-12 19:03:17", "2024/10/12"), true);
assert.strictEqual(align.matchDate("2024-10-12 19:03:17", "2024年10月12日"), true);
assert.strictEqual(align.matchDate("2024-10-12 19:03:17", "2024-10-12 19:03"), true);
assert.strictEqual(align.matchDate("2024-10-12 19:03:17", "2024-10-13"), false);

// Envelope/meta key filtering
assert.strictEqual(align.isMetaKey("code", true), true);
assert.strictEqual(align.isMetaKey("status", true), true);
assert.strictEqual(align.isMetaKey("data.total", true), true);
assert.strictEqual(align.isMetaKey("data.size", true), true);
assert.strictEqual(align.isMetaKey("data.score", true), false);
assert.strictEqual(align.isMetaKey("data.evaluate.siteScore", true), false);

// Semantic label-to-key disambiguation (e.g. siteScore: 5 vs gainScore: 5)
const siteForSite = align.labelKeyAffinity("* 活动场地：", "data.evaluate.siteScore", "rating", "5");
const gainForSite = align.labelKeyAffinity("* 活动场地：", "data.evaluate.gainScore", "rating", "5");
assert.ok(siteForSite > gainForSite, `expected siteScore (${siteForSite}) > gainScore (${gainForSite}) for 活动场地`);

const gainForGain = align.labelKeyAffinity("活动收获：", "data.evaluate.gainScore", "rating", "5");
const siteForGain = align.labelKeyAffinity("活动收获：", "data.evaluate.siteScore", "rating", "5");
assert.ok(gainForGain > siteForGain, `expected gainScore (${gainForGain}) > siteScore (${siteForGain}) for 活动收获`);

const scoreForFen = align.labelKeyAffinity("", "data.evaluate.totalScore", "unit", "10分");
const ageForFen = align.labelKeyAffinity("", "data.evaluate.age", "unit", "10分");
assert.ok(scoreForFen > ageForFen, `expected totalScore (${scoreForFen}) > age (${ageForFen}) for 10分`);

// Object scope extraction (including nested objects and single-element arrays)
const payload = {
  code: 0,
  msg: "success",
  data: {
    childName: "儿童1",
    gender: "女",
    idType: "护照",
    idNo: "16363366",
    evaluateList: [
      {
        childName: "儿童1",
        totalScore: 10,
        evaluateTime: "2024-10-12 20:15:00",
        comment: "愿意继续参加相关活动",
        contentScore: 4.5,
        siteScore: 5,
        gainScore: 5
      }
    ]
  }
};
const scopes = align.extractObjectScopes(payload);
const basePaths = scopes.map((s) => s.basePath);
assert.ok(basePaths.includes("data"), "includes data scope");
assert.ok(basePaths.includes("data.evaluateList[0]"), "includes single-element array object scope");
const evalScope = scopes.find((s) => s.basePath === "data.evaluateList[0]");
assert.strictEqual(evalScope.leaves.length, 7);
const rootScope = scopes.find((s) => s.basePath === "");
const codeLeaf = rootScope.leaves.find((l) => l.path === "code");
assert.strictEqual(codeLeaf.meta, true);

console.log("test_detail_align.js: ALL PASSED");
