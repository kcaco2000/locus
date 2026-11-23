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
    const gel = document.querySelector(gt.selector);
    if (!gel) return false;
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
          path: d.path,
          selector: r.selector,
          confidence: r.confidence,
          reason: r.reason,
          el: el
        });
      });
    });
    const tp = preds.filter(function (p) { return expect.some(function (g) { return matches(p, g, expect); }); });
    const fp = preds.filter(function (p) { return !expect.some(function (g) { return matches(p, g, expect); }); });
    const hit = expect.filter(function (g) { return preds.some(function (p) { return matches(p, g, expect); }); });
    const missed = expect.filter(function (g) { return !preds.some(function (p) { return matches(p, g, expect); }); });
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
})();
