/* Ground-truth scoring for region predictions exported on locus-root. */
(function () {
  function foreign(el, path, expect) {
    for (let i = 0; i < expect.length; i++) {
      const g = expect[i];
      if (g.path === path) continue;
      const other = document.querySelector(g.selector);
      if (other && el.contains(other) && !other.contains(el)) return true;
    }
    return false;
  }

  function matches(pred, gt, expect) {
    if (!pred || pred.path !== gt.path || !pred.el) return false;
    if (gt.requestId && pred.requestId !== gt.requestId) return false;
    const gel = document.querySelector(gt.selector);
    if (!gel) return false;
    if (gt.relation === "exact" && pred.el !== gel) return false;
    if (!(pred.el === gel || gel.contains(pred.el) || pred.el.contains(gel))) return false;
    if (pred.el.contains(gel) && foreign(pred.el, pred.path, expect)) return false;
    return true;
  }

  window.__locusScore = function () {
    const expect = window.__locusExpect || [];
    const host = document.querySelector("locus-root");
    let debug = [];
    try { debug = JSON.parse((host && host.getAttribute("data-locus-debug")) || "[]"); } catch (_) { debug = []; }
    const preds = [];
    debug.forEach(function (d) {
      (d.regions || []).forEach(function (r) {
        let el = null;
        try { el = r.selector ? document.querySelector(r.selector) : null; } catch (_) { el = null; }
        preds.push({
          requestId: d.id,
          path: d.path,
          selector: r.selector,
          confidence: r.confidence,
          reason: r.reason,
          el: el
        });
      });
    });
    // One prediction can claim one expected region. Duplicate annotations are FPs.
    const claimed = new Set();
    const tp = [], fp = [];
    preds.forEach(function (p) {
      const index = expect.findIndex(function (g, i) { return !claimed.has(i) && matches(p, g, expect); });
      if (index < 0) fp.push(p);
      else { claimed.add(index); tp.push(p); }
    });
    const hit = expect.filter(function (_, i) { return claimed.has(i); });
    const missed = expect.filter(function (_, i) { return !claimed.has(i); });
    const precision = preds.length ? tp.length / preds.length : (expect.length ? 0 : 1);
    const recall = expect.length ? hit.length / expect.length : 1;
    return {
      precision: Math.round(precision * 1000) / 1000,
      recall: Math.round(recall * 1000) / 1000,
      tp: tp.length,
      fp: fp.length,
      fn: missed.length,
      predictions: preds.length,
      expected: expect.length,
      missed: missed.map(function (g) { return g.path + " " + g.selector; }),
      falsePositives: fp.map(function (p) { return (p.path || "") + " @ " + (p.selector || "?"); })
    };
  };

  function fieldMatches(pred, gt) {
    if (!pred || pred.request !== gt.request || pred.field !== gt.field || !pred.el) return false;
    var gel = null;
    try { gel = document.querySelector(gt.selector); } catch (_) { gel = null; }
    if (!gel) return false;
    return pred.el === gel || gel.contains(pred.el) || pred.el.contains(gel);
  }

  window.__locusFieldScore = function () {
    var expect = window.__locusFieldExpect || [];
    var host = document.querySelector("locus-root");
    var debug = [];
    try { debug = JSON.parse((host && host.getAttribute("data-locus-debug")) || "[]"); } catch (_) { debug = []; }
    var preds = [];
    debug.forEach(function (d) {
      (d.fields || []).forEach(function (f) {
        var el = null;
        try { el = f.selector ? document.querySelector(f.selector) : null; } catch (_) { el = null; }
        preds.push({ request: d.path, field: f.path, selector: f.selector, el: el, text: f.text });
      });
    });
    var table = document.querySelector("#record-table .el-table");
    var inTable = preds.filter(function (p) {
      return table && p.el && (table === p.el || table.contains(p.el));
    });
    var tp = inTable.filter(function (p) { return expect.some(function (g) { return fieldMatches(p, g); }); });
    var fp = inTable.filter(function (p) { return !expect.some(function (g) { return fieldMatches(p, g); }); });
    var hit = expect.filter(function (g) { return preds.some(function (p) { return fieldMatches(p, g); }); });
    var precision = inTable.length ? tp.length / inTable.length : (expect.length ? 0 : 1);
    var recall = expect.length ? hit.length / expect.length : 1;
    return {
      precision: Math.round(precision * 1000) / 1000,
      recall: Math.round(recall * 1000) / 1000,
      tp: tp.length,
      fp: fp.length,
      fn: expect.length - hit.length,
      predictions: inTable.length,
      expected: expect.length,
      missed: expect.filter(function (g) { return !preds.some(function (p) { return fieldMatches(p, g); }); }).slice(0, 12).map(function (g) { return g.field; }),
      falsePositives: fp.slice(0, 12).map(function (p) { return p.field + " @ " + (p.selector || "?"); })
    };
  };
})();
