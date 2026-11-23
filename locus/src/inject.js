/**
 * MAIN-world hook. Wraps window.fetch and XMLHttpRequest without changing
 * page-visible semantics: responses are cloned, errors are rethrown, and
 * every path is guarded with try/catch.
 */
(function () {
  "use strict";

  if (window.__LOCUS_HOOKED__) return;
  window.__LOCUS_HOOKED__ = true;

  const CHANNEL = "__LOCUS_CAPTURE_V1__";
  const MAX_BODY = 200 * 1024;
  const origFetch = window.fetch;
  const xhrOpen = XMLHttpRequest.prototype.open;
  const xhrSend = XMLHttpRequest.prototype.send;
  const xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xhrMeta = new WeakMap();

  function uid() {
    try {
      if (crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (_) {}
    return "locus-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function truncate(text) {
    if (text == null) return { body: null, truncated: false };
    const str = typeof text === "string" ? text : String(text);
    if (str.length > MAX_BODY) {
      return { body: str.slice(0, MAX_BODY), truncated: true };
    }
    return { body: str, truncated: false };
  }

  function headersToObject(headers) {
    const out = {};
    if (!headers) return out;
    try {
      if (typeof headers.forEach === "function") {
        headers.forEach(function (v, k) {
          out[k] = v;
        });
        return out;
      }
      if (Array.isArray(headers)) {
        for (let i = 0; i < headers.length; i++) {
          const pair = headers[i];
          if (pair && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
        }
        return out;
      }
      if (typeof headers === "object") {
        for (const k in headers) {
          if (Object.prototype.hasOwnProperty.call(headers, k)) out[k] = String(headers[k]);
        }
      }
    } catch (_) {}
    return out;
  }

  function serializeBody(body) {
    if (body == null) return null;
    try {
      if (typeof body === "string") return body;
      if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
        return body.toString();
      }
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        const parts = [];
        body.forEach(function (v, k) {
          if (typeof Blob !== "undefined" && v instanceof Blob) {
            parts.push(k + "=(blob " + (v.type || "application/octet-stream") + " " + v.size + "B)");
          } else {
            parts.push(k + "=" + String(v));
          }
        });
        return parts.join("&");
      }
      if (typeof Blob !== "undefined" && body instanceof Blob) {
        return "[blob " + (body.type || "application/octet-stream") + " " + body.size + "B]";
      }
      if (body instanceof ArrayBuffer || (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(body))) {
        const len = body.byteLength != null ? body.byteLength : (body.buffer && body.buffer.byteLength);
        return "[arraybuffer " + len + "B]";
      }
      return String(body);
    } catch (_) {
      return "[unserializable body]";
    }
  }

  function parseFetchArgs(args) {
    const meta = { method: "GET", url: "", requestHeaders: {}, requestBody: null };
    try {
      const input = args[0];
      const init = args[1] || {};
      if (typeof Request !== "undefined" && input instanceof Request) {
        meta.url = input.url;
        meta.method = (init.method || input.method || "GET").toUpperCase();
        meta.requestHeaders = headersToObject(input.headers);
        if (init.headers) {
          const extra = headersToObject(init.headers);
          for (const k in extra) meta.requestHeaders[k] = extra[k];
        }
        if (init.body != null) {
          meta.requestBody = serializeBody(init.body);
        } else if (input.method && input.method.toUpperCase() !== "GET" && input.method.toUpperCase() !== "HEAD") {
          try {
            const cloned = input.clone();
            meta._bodyPromise = cloned.text().then(
              function (t) { return t; },
              function () { return null; }
            );
          } catch (_) {}
        }
      } else {
        meta.url = typeof input === "string" ? input : (input == null ? "" : String(input));
        try {
          meta.url = new URL(meta.url, location.href).href;
        } catch (_) {}
        meta.method = (init.method || "GET").toUpperCase();
        meta.requestHeaders = headersToObject(init.headers);
        if (init.body != null) meta.requestBody = serializeBody(init.body);
      }
    } catch (_) {}
    return meta;
  }

  function publish(record) {
    try {
      window.postMessage({ type: CHANNEL, payload: record }, "*");
    } catch (_) {}
  }

  function finishRecord(base, extra) {
    try {
      const rec = {};
      for (const k in base) {
        if (k.charAt(0) !== "_") rec[k] = base[k];
      }
      for (const k in extra) rec[k] = extra[k];
      const req = truncate(rec.requestBody);
      rec.requestBody = req.body;
      rec.requestBodyTruncated = req.truncated;
      const res = truncate(rec.responseBody);
      rec.responseBody = res.body;
      rec.responseBodyTruncated = res.truncated;
      let duration = Number(rec.duration);
      if (!isFinite(duration)) {
        duration = rec.startedAt ? Math.max(0, Date.now() - rec.startedAt) : 0;
      }
      rec.duration = Math.round(Math.max(0, duration) * 10) / 10;
      rec.pending = false;
      publish(rec);
    } catch (_) {}
  }

  if (typeof origFetch === "function") {
    window.fetch = function () {
      const args = arguments;
      const startedAt = Date.now();
      const t0 = performance.now();
      const id = uid();
      const meta = parseFetchArgs(args);
      meta.id = id;
      meta.initiator = "fetch";
      meta.startedAt = startedAt;

      let promise;
      try {
        promise = origFetch.apply(this, args);
      } catch (err) {
        finishRecord(meta, {
          status: 0,
          statusText: "",
          responseHeaders: {},
          responseBody: null,
          duration: Math.round((performance.now() - t0) * 10) / 10,
          completedAt: Date.now(),
          error: String(err && err.message ? err.message : err)
        });
        throw err;
      }

      return promise.then(
        function (response) {
          let clone = null;
          try {
            clone = response.clone();
          } catch (_) {}
          const duration = Math.round((performance.now() - t0) * 10) / 10;
          const completedAt = Date.now();
          const status = response.status;
          const statusText = response.statusText || "";
          let responseHeaders = {};
          try {
            responseHeaders = headersToObject(response.headers);
          } catch (_) {}

          const bodyPromise = clone
            ? clone.text().then(
                function (t) { return t; },
                function () { return null; }
              )
            : Promise.resolve(null);

          const pending = meta._bodyPromise
            ? Promise.all([bodyPromise, meta._bodyPromise])
            : bodyPromise.then(function (b) { return [b, meta.requestBody]; });

          pending.then(function (pair) {
            const responseBody = pair[0];
            const requestBody = pair[1] != null ? pair[1] : meta.requestBody;
            finishRecord(meta, {
              requestBody: requestBody,
              status: status,
              statusText: statusText,
              responseHeaders: responseHeaders,
              responseBody: responseBody,
              duration: duration,
              completedAt: completedAt,
              error: null
            });
          }).catch(function () {
            finishRecord(meta, {
              status: status,
              statusText: statusText,
              responseHeaders: responseHeaders,
              responseBody: null,
              duration: duration,
              completedAt: completedAt,
              error: null
            });
          });

          return response;
        },
        function (err) {
          const duration = Math.round((performance.now() - t0) * 10) / 10;
          const attachBody = meta._bodyPromise
            ? meta._bodyPromise.catch(function () { return meta.requestBody; })
            : Promise.resolve(meta.requestBody);
          attachBody.then(function (requestBody) {
            finishRecord(meta, {
              requestBody: requestBody,
              status: 0,
              statusText: "",
              responseHeaders: {},
              responseBody: null,
              duration: duration,
              completedAt: Date.now(),
              error: String(err && err.message ? err.message : err)
            });
          });
          throw err;
        }
      );
    };
    try {
      Object.defineProperty(window.fetch, "name", { value: "fetch" });
    } catch (_) {}
  }

  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      const resolved = (function () {
        try { return new URL(String(url), location.href).href; } catch (_) { return String(url == null ? "" : url); }
      })();
      xhrMeta.set(this, {
        id: uid(),
        method: String(method || "GET").toUpperCase(),
        url: resolved,
        requestHeaders: {},
        requestBody: null,
        initiator: "xhr"
      });
    } catch (_) {}
    return xhrOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      const meta = xhrMeta.get(this);
      if (meta) meta.requestHeaders[String(name)] = String(value);
    } catch (_) {}
    return xhrSetHeader.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const xhr = this;
    try {
      const meta = xhrMeta.get(xhr);
      if (meta) {
        meta.requestBody = serializeBody(body);
        meta.startedAt = Date.now();
        meta.t0 = performance.now();
        const onDone = function () {
          try {
            const duration = Math.round((performance.now() - meta.t0) * 10) / 10;
            let responseBody = null;
            let error = null;
            try {
              const rt = xhr.responseType;
              if (!rt || rt === "" || rt === "text" || rt === "json" || rt === "document") {
                if (rt === "json" && xhr.response != null && typeof xhr.response !== "string") {
                  try { responseBody = JSON.stringify(xhr.response); } catch (_) { responseBody = xhr.responseText || null; }
                } else if (rt === "document") {
                  responseBody = xhr.responseText || null;
                } else {
                  responseBody = xhr.responseText || null;
                }
              } else {
                responseBody = "[" + rt + " response]";
              }
            } catch (_) {}
            let status = 0;
            let statusText = "";
            try { status = xhr.status; statusText = xhr.statusText || ""; } catch (_) {}
            let responseHeaders = {};
            try {
              const raw = xhr.getAllResponseHeaders();
              if (raw) {
                raw.trim().split(/[\r\n]+/).forEach(function (line) {
                  const idx = line.indexOf(":");
                  if (idx > 0) responseHeaders[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
                });
              }
            } catch (_) {}
            if (xhr.status === 0 && xhr.readyState === 4) {
              error = "Network error or request aborted";
            }
            finishRecord(meta, {
              status: status,
              statusText: statusText,
              responseHeaders: responseHeaders,
              responseBody: responseBody,
              duration: duration,
              completedAt: Date.now(),
              error: error
            });
          } catch (_) {}
        };
        xhr.addEventListener("loadend", onDone);
      }
    } catch (_) {}
    return xhrSend.apply(this, arguments);
  };
})();
