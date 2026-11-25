(function (root) {
  "use strict";

  function strip(n) {
    return n.toFixed(2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }

  // Display only. Callers keep the original milliseconds for sorting and filtering.
  function format(ms) {
    var n = Number(ms);
    if (!isFinite(n) || n < 0) n = 0;
    if (n < 1000) {
      var rounded = Math.round(n * 10) / 10;
      if (rounded >= 1000) return "1s";
      return strip(rounded) + "ms";
    }
    return strip(Math.round(n / 10) / 100) + "s";
  }

  var api = { format: format };
  root.LocusDuration = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
