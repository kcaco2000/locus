/**
 * MAIN-world hook. Wraps window.fetch and XMLHttpRequest without changing
 * page-visible semantics: responses are cloned, errors are rethrown, and
 * every path is guarded with try/catch.
 */
(function () {
  "use strict";

  if (window.__LOCUS_HOOKED__) return;
  window.__LOCUS_HOOKED__ = true;

  const HELLO = "__locus_hello__";
  const MAX_PENDING = 50;
  // Private event name handed over once by the content script. The page does not
  // know it, so it can neither listen to captures nor forge them.
  let channel = null;
  const pending = [];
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

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function errMsg(err) {
    try {
      if (err && err.message) return String(err.message);
      return String(err);
    } catch (_) {
      return "error";
    }
  }

  const errorReports = Object.create(null);
  const MAX_ERROR_REPORTS = 20;
  function reportError(scope, err) {
    try {
      const key = String(scope || "inject");
      errorReports[key] = (errorReports[key] || 0) + 1;
      if (errorReports[key] > MAX_ERROR_REPORTS) return;
      if (!channel) return;
      const message = errMsg(err).slice(0, 200);
      window.dispatchEvent(new CustomEvent(channel, {
        detail: JSON.stringify({ __locusError: true, scope: key, message: message })
      }));
    } catch (_) {}
  }

  // Streams and binary payloads are never useful as text; skip them so the
  // cloned response is not buffered in full just to be truncated.
  function skipBodyRead(contentType) {
    const t = String(contentType || "").toLowerCase();
    if (!t) return false;
    return t.indexOf("text/event-stream") !== -1 ||
      /^(image|video|audio|font)\//.test(t) ||
      /application\/(octet-stream|zip|gzip|pdf|x-protobuf|wasm)/.test(t);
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

  function headerFrom(headers, name) {
    if (!headers) return "";
    const want = String(name || "").toLowerCase();
    try {
      if (typeof headers.get === "function") {
        const direct = headers.get(name);
        if (direct) return String(direct);
      }
    } catch (_) {}
    const obj = headersToObject(headers);
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === want) return String(obj[keys[i]] || "");
    }
    return "";
  }

  function assignField(obj, key, value) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      if (!Array.isArray(obj[key])) obj[key] = [obj[key]];
      obj[key].push(value);
    } else obj[key] = value;
  }

  function inferKind(text, contentType) {
    const ct = String(contentType || "").toLowerCase();
    if (ct.indexOf("json") !== -1) return "json";
    if (ct.indexOf("application/x-www-form-urlencoded") !== -1) return "urlencoded";
    if (ct.indexOf("multipart/form-data") !== -1) return "form";
    const trimmed = String(text || "").trim();
    if (trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") {
      try { JSON.parse(trimmed); return "json"; } catch (_) {}
    }
    return "text";
  }

  function fileNote(value) {
    if (typeof File !== "undefined" && value instanceof File) return "(file " + (value.name || "unnamed") + ")";
    if (typeof Blob !== "undefined" && value instanceof Blob) return "(file)";
    return "";
  }

  function textualBlob(blob, contentType) {
    const t = String(blob.type || contentType || "").toLowerCase();
    if (!t) return blob.size <= MAX_BODY;
    return t.indexOf("text/") === 0 || t.indexOf("json") !== -1 || t.indexOf("xml") !== -1 ||
      t.indexOf("javascript") !== -1 || t.indexOf("x-www-form-urlencoded") !== -1;
  }

  function captureBody(body, contentType) {
    if (body == null || body === "") return Promise.resolve(null);
    try {
      if (typeof body === "string") return Promise.resolve({ text: body, kind: inferKind(body, contentType) });
      if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
        return Promise.resolve({ text: body.toString(), kind: "urlencoded" });
      }
      if (typeof FormData !== "undefined" && body instanceof FormData) {
        const fields = {};
        body.forEach(function (value, key) {
          assignField(fields, key, fileNote(value) || String(value));
        });
        return Promise.resolve({ text: JSON.stringify(fields), kind: "form" });
      }
      if (typeof Blob !== "undefined" && body instanceof Blob) {
        const note = fileNote(body) || ("[blob " + (body.type || "application/octet-stream") + " " + body.size + "B]");
        if (textualBlob(body, contentType) && typeof body.text === "function") {
          return body.text().then(
            function (text) { return { text: text, kind: inferKind(text, body.type || contentType) }; },
            function () { return { text: note, kind: "binary" }; }
          );
        }
        return Promise.resolve({ text: note, kind: "binary" });
      }
      if (body instanceof ArrayBuffer || (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(body))) {
        const len = body.byteLength != null ? body.byteLength : 0;
        return Promise.resolve({ text: "[arraybuffer " + len + "B]", kind: "binary" });
      }
      return Promise.resolve({ text: String(body), kind: "text" });
    } catch (_) {
      return Promise.resolve({ text: "[unserializable body]", kind: "binary" });
    }
  }

  function queueBody(meta, body, contentType) {
    if (body == null) return;
    meta._bodyPromise = captureBody(body, contentType);
  }

  function mergeHeader(target, name, value, append) {
    const key = String(name);
    const val = String(value);
    const lower = key.toLowerCase();
    const existingKeys = Object.keys(target);
    for (let i = 0; i < existingKeys.length; i++) {
      if (existingKeys[i].toLowerCase() === lower) {
        const oldKey = existingKeys[i];
        if (append) {
          target[oldKey] = target[oldKey] ? target[oldKey] + ", " + val : val;
        } else {
          if (oldKey !== key) delete target[oldKey];
          target[key] = val;
        }
        return;
      }
    }
    target[key] = val;
  }

  function readResponseLimited(clone) {
    try {
      if (clone && clone.body && typeof clone.body.getReader === "function" && typeof TextDecoder !== "undefined") {
        const reader = clone.body.getReader();
        const decoder = new TextDecoder();
        const limit = MAX_BODY + 1;
        let out = "";
        const pump = function () {
          return reader.read().then(function (chunk) {
            if (!chunk || chunk.done) {
              out += decoder.decode();
              return out;
            }
            if (chunk.value && chunk.value.byteLength) {
              out += decoder.decode(chunk.value, { stream: true });
            }
            if (out.length >= limit) {
              out = out.slice(0, limit);
              try { reader.cancel().catch(function () {}); } catch (_) {}
              return out;
            }
            return pump();
          });
        };
        return pump().catch(function () { return out || null; });
      }
    } catch (_) {}
    return clone.text().then(
      function (t) { return t; },
      function () { return null; }
    );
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
          for (const k in extra) {
            if (Object.prototype.hasOwnProperty.call(extra, k)) mergeHeader(meta.requestHeaders, k, extra[k], false);
          }
        }
        const ct = headerFrom(meta.requestHeaders, "content-type");
        if (init.body != null) {
          queueBody(meta, init.body, ct);
        } else if (meta.method !== "GET" && meta.method !== "HEAD") {
          try {
            const cloned = input.clone();
            meta._bodyPromise = readResponseLimited(cloned).then(
              function (t) { return t ? { text: t, kind: inferKind(t, ct) } : null; },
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
        if (init.body != null) queueBody(meta, init.body, headerFrom(meta.requestHeaders, "content-type"));
      }
    } catch (err) {
      reportError("parseFetchArgs", err);
    }
    return meta;
  }

  function send(json) {
    try {
      window.dispatchEvent(new CustomEvent(channel, { detail: json }));
    } catch (_) {}
  }

  function publish(record) {
    try {
      const json = JSON.stringify(record);
      if (channel) send(json);
      else if (pending.length < MAX_PENDING) pending.push(json);
    } catch (_) {}
  }

  function onHello(event) {
    try {
      const name = event && event.detail;
      if (channel || typeof name !== "string" || !name) return;
      channel = name;
      window.removeEventListener(HELLO, onHello, true);
      while (pending.length) send(pending.shift());
    } catch (err) {
      reportError("onHello", err);
    }
  }
  window.addEventListener(HELLO, onHello, true);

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
      rec.duration = round1(Math.max(0, duration));
      rec.pending = false;
      publish(rec);
    } catch (err) {
      reportError("finishRecord", err);
    }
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
          duration: round1(performance.now() - t0),
          completedAt: Date.now(),
          error: errMsg(err)
        });
        throw err;
      }

      return promise.then(
        function (response) {
          let clone = null;
          let skipRead = false;
          try {
            skipRead = skipBodyRead(response.headers && response.headers.get("content-type"));
            if (!skipRead) clone = response.clone();
          } catch (_) {}
          const duration = round1(performance.now() - t0);
          const completedAt = Date.now();
          const status = response.status;
          const statusText = response.statusText || "";
          let responseHeaders = {};
          try {
            responseHeaders = headersToObject(response.headers);
          } catch (_) {}

          const bodyPromise = clone
            ? readResponseLimited(clone)
            : Promise.resolve(null);

          const pending = meta._bodyPromise
            ? Promise.all([bodyPromise, meta._bodyPromise])
            : bodyPromise.then(function (b) { return [b, null]; });

          pending.then(function (pair) {
            const responseBody = pair[0];
            const captured = pair[1];
            finishRecord(meta, {
              requestBody: captured && captured.text != null ? captured.text : null,
              requestBodyKind: captured && captured.kind ? captured.kind : "",
              status: status,
              statusText: statusText,
              responseHeaders: responseHeaders,
              responseBody: skipRead ? "[binary or stream response]" : responseBody,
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
          const duration = round1(performance.now() - t0);
          const attachBody = meta._bodyPromise
            ? meta._bodyPromise.catch(function () { return null; })
            : Promise.resolve(null);
          attachBody.then(function (captured) {
            finishRecord(meta, {
              requestBody: captured && captured.text != null ? captured.text : null,
              requestBodyKind: captured && captured.kind ? captured.kind : "",
              status: 0,
              statusText: "",
              responseHeaders: {},
              responseBody: null,
              duration: duration,
              completedAt: Date.now(),
              error: errMsg(err)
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
      const prev = xhrMeta.get(this);
      if (prev && prev._onDone) {
        try { this.removeEventListener("loadend", prev._onDone); } catch (_) {}
      }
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
    } catch (err) {
      reportError("xhr.open", err);
    }
    return xhrOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      const meta = xhrMeta.get(this);
      if (meta) mergeHeader(meta.requestHeaders, name, value, true);
    } catch (err) {
      reportError("xhr.setRequestHeader", err);
    }
    return xhrSetHeader.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const xhr = this;
    try {
      const meta = xhrMeta.get(xhr);
      if (meta) {
        if (meta._onDone) {
          try { xhr.removeEventListener("loadend", meta._onDone); } catch (_) {}
          meta._onDone = null;
        }
        meta._bodyPromise = captureBody(body, headerFrom(meta.requestHeaders, "content-type"));
        meta.startedAt = Date.now();
        meta._t0 = performance.now();
        const onDone = function () {
          meta._onDone = null;
          const duration = round1(performance.now() - meta._t0);
          const completedAt = Date.now();
          let responseBody = null;
          let error = null;
          try {
            const rt = xhr.responseType;
            if (!rt || rt === "" || rt === "text" || rt === "json" || rt === "document") {
              if (rt === "json" && xhr.response != null && typeof xhr.response !== "string") {
                try { responseBody = JSON.stringify(xhr.response); } catch (_) { responseBody = xhr.responseText || null; }
              } else if (rt === "document") {
                if (xhr.responseXML && typeof XMLSerializer !== "undefined") {
                  try { responseBody = new XMLSerializer().serializeToString(xhr.responseXML); } catch (_) { responseBody = null; }
                }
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
          if (status === 0 && xhr.readyState === 4) {
            error = "Network error or request aborted";
          }
          const ready = meta._bodyPromise || Promise.resolve(null);
          ready.then(function (captured) {
            try {
              finishRecord(meta, {
                requestBody: captured && captured.text != null ? captured.text : null,
                requestBodyKind: captured && captured.kind ? captured.kind : "",
                status: status,
                statusText: statusText,
                responseHeaders: responseHeaders,
                responseBody: responseBody,
                duration: duration,
                completedAt: completedAt,
                error: error
              });
            } catch (err) {
              reportError("xhr.done", err);
            }
          }, function () {});
        };
        meta._onDone = onDone;
        xhr.addEventListener("loadend", onDone, { once: true });
      }
    } catch (err) {
      reportError("xhr.send", err);
    }
    return xhrSend.apply(this, arguments);
  };
})();
