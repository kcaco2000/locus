/**
 * Pure URL truncation. Loaded before the content script and on the options page.
 * First enabled rule whose host matches and whose pattern matches wins.
 * keepQuery defaults to true: a result that has no query of its own gets the
 * original URL's query string appended.
 */
(function (root) {
  "use strict";

  var TYPES = { prefix: true, marker: true, regex: true };
  var REGEX_CACHE_LIMIT = 128;
  var regexCache = new Map();

  function uid() {
    return "rule-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function compileRegex(pattern) {
    if (!pattern) return { re: null, error: "" };
    var cached = regexCache.get(pattern);
    if (cached) return cached;
    var entry;
    try {
      entry = { re: new RegExp(pattern), error: "" };
    } catch (err) {
      entry = { re: null, error: "正则无效：" + (err && err.message ? err.message : String(err)) };
    }
    if (regexCache.size >= REGEX_CACHE_LIMIT) {
      var firstKey = regexCache.keys().next().value;
      regexCache.delete(firstKey);
    }
    regexCache.set(pattern, entry);
    return entry;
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
    return compileRegex(pattern).error;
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

  function scopeHosts(scope) {
    var raw = String(scope || "").trim();
    if (!raw) return [];
    var parts = raw.split(/[,，;\s]+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var h = scopeHost(parts[i]);
      if (h) out.push(h);
    }
    return out;
  }

  function hostOk(url, scope) {
    var wants = scopeHosts(scope);
    if (!wants.length) return true;
    var host = hostnameOf(url);
    if (!host) return false;
    for (var i = 0; i < wants.length; i++) {
      var want = wants[i];
      if (host === want || host.slice(-(want.length + 1)) === "." + want) return true;
    }
    return false;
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
    if (!pattern) return { error: "" };
    var compiled = compileRegex(pattern);
    if (compiled.error) return { error: compiled.error };
    var match = compiled.re.exec(url);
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
    if (!rule || typeof rule !== "object" || rule.enabled === false) return { missed: true };
    var host = rule.host == null ? "" : String(rule.host).trim();
    if (!hostOk(url, host)) return { missed: true };
    var type = TYPES[rule.type] ? rule.type : "marker";
    var pattern = rule.pattern == null ? "" : String(rule.pattern);
    if (type === "prefix") {
      var pref = prefixRest(url, pattern);
      return pref == null ? { missed: true } : { value: pref };
    }
    if (type === "regex") return regexRest(url, pattern);
    var marked = markerRest(url, pattern);
    return marked == null ? { missed: true } : { value: marked };
  }

  function explain(url, settings) {
    var src = settings && typeof settings === "object" ? settings : {};
    var keepQuery = src.keepQuery !== false;
    var rules = Array.isArray(src.rules) ? src.rules : [];
    var problems = [];
    var text = url == null ? "" : String(url);
    if (!text) return { result: "", matched: false, ruleId: "", problems: problems, keepQuery: keepQuery };
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (!rule || typeof rule !== "object" || rule.enabled === false) continue;
      var step = applyOne(text, rule);
      if (step.error) {
        problems.push(step.error);
        continue;
      }
      if (step.missed) continue;
      return {
        result: finalize(text, step.value, keepQuery),
        matched: true,
        ruleId: String(rule.id || ""),
        problems: problems,
        keepQuery: keepQuery
      };
    }
    return { result: text, matched: false, ruleId: "", problems: problems, keepQuery: keepQuery };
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
