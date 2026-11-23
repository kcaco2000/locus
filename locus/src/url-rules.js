/**
 * Pure URL truncation. Loaded before the content script and on the options page.
 * First enabled rule whose host matches and whose pattern matches wins.
 * keepQuery defaults to true: a result that has no query of its own gets the
 * original URL's query string appended.
 */
(function (root) {
  "use strict";

  var TYPES = { prefix: true, marker: true, regex: true };

  function uid() {
    return "rule-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function normalizeRule(raw) {
    if (!raw || typeof raw !== "object") return null;
    var type = TYPES[raw.type] ? raw.type : "marker";
    return {
      id: String(raw.id || uid()),
      enabled: raw.enabled !== false,
      type: type,
      pattern: raw.pattern == null ? "" : String(raw.pattern),
      host: raw.host == null ? "" : String(raw.host).trim()
    };
  }

  function normalize(raw) {
    var src = raw && typeof raw === "object" ? raw : {};
    var list = Array.isArray(src.rules) ? src.rules : [];
    var rules = [];
    for (var i = 0; i < list.length; i++) {
      var rule = normalizeRule(list[i]);
      if (rule) rules.push(rule);
    }
    return { keepQuery: src.keepQuery !== false, rules: rules };
  }

  function regexError(pattern) {
    if (!pattern) return "";
    try {
      // eslint-disable-next-line no-new
      new RegExp(pattern);
      return "";
    } catch (err) {
      return "正则无效：" + (err && err.message ? err.message : String(err));
    }
  }

  function hostnameOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (err) {
      return "";
    }
  }

  function scopeHost(scope) {
    var text = String(scope || "").trim().toLowerCase();
    if (!text) return "";
    text = text.replace(/^\*\./, "");
    text = text.replace(/^https?:\/\//, "");
    text = text.split("/")[0];
    text = text.split(":")[0];
    return text;
  }

  function hostOk(url, scope) {
    var want = scopeHost(scope);
    if (!want) return true;
    var host = hostnameOf(url);
    if (!host) return false;
    return host === want || host.slice(-(want.length + 1)) === "." + want;
  }

  function originalSearch(url) {
    try {
      return new URL(url).search || "";
    } catch (err) {
      var i = String(url).indexOf("?");
      if (i < 0) return "";
      var hash = String(url).indexOf("#", i);
      return hash >= 0 ? String(url).slice(i, hash) : String(url).slice(i);
    }
  }

  function finalize(originalUrl, result, keepQuery) {
    var text = result == null ? "" : String(result);
    var hash = text.indexOf("#");
    if (hash >= 0) text = text.slice(0, hash);
    var q = text.indexOf("?");
    var pathPart = q >= 0 ? text.slice(0, q) : text;
    var queryInResult = q >= 0 ? text.slice(q) : "";
    var search = "";
    if (keepQuery) search = queryInResult || originalSearch(originalUrl);
    var base = pathPart || "/";
    return base + search;
  }

  function prefixRest(url, pattern) {
    if (!pattern) return null;
    if (url.indexOf(pattern) === 0) return url.slice(pattern.length);
    if (pattern.charAt(0) !== "/") return null;
    var path = "";
    try {
      path = new URL(url).pathname;
    } catch (err) {
      return null;
    }
    if (path.indexOf(pattern) !== 0) return null;
    if (path.length !== pattern.length && pattern.charAt(pattern.length - 1) !== "/" && path.charAt(pattern.length) !== "/") {
      return null;
    }
    var rest = path.slice(pattern.length);
    if (!rest) return "/";
    return rest.charAt(0) === "/" ? rest : "/" + rest;
  }

  function markerRest(url, pattern) {
    if (!pattern) return null;
    var idx = url.indexOf(pattern);
    if (idx < 0) return null;
    return url.slice(idx + pattern.length);
  }

  function regexRest(url, pattern) {
    var err = regexError(pattern);
    if (err) return { error: err };
    if (!pattern) return { error: "" };
    var match = new RegExp(pattern).exec(url);
    if (!match) return { missed: true };
    if (match.groups) {
      var names = Object.keys(match.groups);
      for (var i = 0; i < names.length; i++) {
        if (match.groups[names[i]] != null) return { value: String(match.groups[names[i]]) };
      }
    }
    if (match.length > 1 && match[1] != null) return { value: String(match[1]) };
    return { error: "正则已匹配，但没有捕获组。请用括号标出要复制的部分。" };
  }

  function applyOne(url, rule) {
    if (!rule || rule.enabled === false) return { missed: true };
    if (!hostOk(url, rule.host)) return { missed: true };
    if (rule.type === "prefix") {
      var pref = prefixRest(url, rule.pattern);
      return pref == null ? { missed: true } : { value: pref };
    }
    if (rule.type === "regex") return regexRest(url, rule.pattern);
    var marked = markerRest(url, rule.pattern);
    return marked == null ? { missed: true } : { value: marked };
  }

  function explain(url, settings) {
    var cfg = normalize(settings);
    var problems = [];
    var text = url == null ? "" : String(url);
    if (!text) return { result: "", matched: false, ruleId: "", problems: problems, keepQuery: cfg.keepQuery };
    for (var i = 0; i < cfg.rules.length; i++) {
      var rule = cfg.rules[i];
      if (!rule.enabled) continue;
      var step = applyOne(text, rule);
      if (step.error) {
        problems.push(step.error);
        continue;
      }
      if (step.missed) continue;
      return {
        result: finalize(text, step.value, cfg.keepQuery),
        matched: true,
        ruleId: rule.id,
        problems: problems,
        keepQuery: cfg.keepQuery
      };
    }
    return { result: text, matched: false, ruleId: "", problems: problems, keepQuery: cfg.keepQuery };
  }

  function apply(url, settings) {
    return explain(url, settings).result;
  }

  var api = {
    normalize: normalize,
    normalizeRule: normalizeRule,
    regexError: regexError,
    explain: explain,
    apply: apply,
    uid: uid
  };

  root.LocusUrlRules = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
