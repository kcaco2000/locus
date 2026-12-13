/**
 * Shadow host, region overlays, and the context menu.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installOverlay(__locusCtx) {
  const HOST_TAG = __locusCtx.HOST_TAG;
  const isTop = __locusCtx.isTop;
  const state = __locusCtx.state;
  const headerPads = __locusCtx.headerPads;
  const CSS = __locusCtx.CSS;
  let lastTooltipId = null;
  let hoverRaf = 0;
  let lastHoverPoint = null;

function ensureHost() {
    if (state.host && state.host.isConnected) return state.host;
    let host = document.querySelector(HOST_TAG);
    if (!host) host = document.createElement(HOST_TAG);
    let created = false;
    if (!host.shadowRoot) {
      created = true;
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML =
        "<style>" + CSS + "</style>" +
        '<div class="overlays"></div>' +
        '<div class="field-columns" aria-hidden="true"></div>' +
        '<div class="inspect-backdrop" hidden></div>' +
        '<div class="inspect-layer" aria-hidden="true" hidden>' +
          '<div class="inspect-region" hidden></div>' +
          '<div class="inspect-box" hidden></div>' +
        "</div>" +
        '<div class="inspect-tip" hidden></div>' +
        '<div class="inspect-banner" hidden role="status" aria-live="polite">' +
          '<span class="inspect-dot" aria-hidden="true"></span>' +
          '<span class="inspect-banner-text">检查元素：悬停预览接口与字段，点击定位</span>' +
          '<button type="button" class="inspect-exit" data-act="exit-inspect">退出 (Esc)</button>' +
        "</div>" +
        '<div class="tooltip" hidden></div>' +
        '<div class="panel" hidden></div>' +
        '<div class="res-modal-backdrop" hidden></div>' +
        '<div class="hint" role="tooltip" hidden></div>' +
        '<div class="ctx" hidden role="menu"></div>' +
        '<div class="toast" hidden></div>';
    }
    const parent = document.documentElement;
    if (parent && host.parentNode !== parent) parent.appendChild(host);
    state.host = host;
    if (created) {
      state.uiBound = false;
      if (__locusCtx.modalState) __locusCtx.modalState.bound = false;
      if (__locusCtx.resetInspectBannerBound) __locusCtx.resetInspectBannerBound();
      if (__locusCtx.resetPanelDetailsCache) __locusCtx.resetPanelDetailsCache();
      bindCtxElement(host.shadowRoot.querySelector(".ctx"));
    }
    return host;
  }

function shadow() {
    const h = ensureHost();
    return h.shadowRoot;
  }

function toast(msg) {
    if (!isTop) return;
    const el = shadow().querySelector(".toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.hidden = true; }, 1600);
  }

function liveContainers(id) {
    const m = state.mappings.get(id);
    if (!m) return [];
    return m.containers.filter(function (c) {
      return c.el && c.el.isConnected && (c.confidence == null || c.confidence >= 0.5);
    });
  }

function allRegions() {
    const list = [];
    for (let i = 0; i < state.records.length; i++) {
      const rec = state.records[i];
      const cons = liveContainers(rec.id);
      for (let j = 0; j < cons.length; j++) {
        list.push({ rec: rec, recIndex: i + 1, mapping: cons[j] });
      }
    }
    return list;
  }

function groupRegionsByElement() {
    const map = new Map();
    const regions = allRegions();
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i];
      if (!map.has(r.mapping.el)) map.set(r.mapping.el, []);
      map.get(r.mapping.el).push(r);
    }
    return map;
  }

function renderOverlays() {
    try {
    const host = ensureHost();
    const ov = host.shadowRoot.querySelector(".overlays");
    if (!state.annotateOn) {
      ov.innerHTML = "";
      return;
    }
    const grouped = groupRegionsByElement();
    const html = [];
    grouped.forEach(function (items, el) {
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 && rect.height < 2) return;
      const primary = items[0];
      const color = __locusCtx.colorFor(primary.rec.id);
      const selected = items.some(function (it) { return it.rec.id === state.selectedId; });
      const topConf = items.reduce(function (m, it) { return Math.max(m, (it.mapping && it.mapping.confidence) || 0); }, 0);
      const badges = items.map(function (it) {
        return '<span class="badge" data-id="' + __locusCtx.esc(it.rec.id) + '" style="--c:' + __locusCtx.colorFor(it.rec.id) + '">' + it.recIndex + "</span>";
      }).join("");
      const ids = items.map(function (it) { return it.rec.id; }).join(",");
      html.push(
        '<div class="box' + (selected ? " selected" : "") + (topConf && topConf < 0.75 ? " low" : "") + '" data-ids="' + __locusCtx.esc(ids) + '" style="--c:' + color +
        ";top:" + rect.top + "px;left:" + rect.left + "px;width:" + rect.width + "px;height:" + rect.height + 'px">' +
        '<div class="badges">' + badges + "</div></div>"
      );
    });
    ov.innerHTML = html.join("");
    syncRegionObservers();
    } catch (err) { __locusCtx.reportDebug("overlay", err); }
  }

function syncRegionObservers() {
    if (typeof ResizeObserver !== "function") return;
    if (!__locusCtx.regionResizeObserver) {
      __locusCtx.regionResizeObserver = new ResizeObserver(function () {
        scheduleOverlaySync();
        __locusCtx.scheduleColumns();
      });
    }
    const next = new Set();
    if (state.annotateOn) {
      groupRegionsByElement().forEach(function (_items, el) {
        if (el && el.isConnected) next.add(el);
      });
    }
    for (const header of headerPads.keys()) {
      const root = header.closest(".el-table, table");
      if (root && root.isConnected) next.add(root);
    }
    for (const el of __locusCtx.regionResizeObserved) {
      if (!next.has(el)) __locusCtx.regionResizeObserver.unobserve(el);
    }
    for (const el of next) {
      if (!__locusCtx.regionResizeObserved.has(el)) __locusCtx.regionResizeObserver.observe(el);
    }
    __locusCtx.regionResizeObserved = next;
  }

function hideTooltip() {
    lastTooltipId = null;
    const t = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".tooltip");
    if (t) t.hidden = true;
  }

function showTooltip(id, x, y) {
    const rec = __locusCtx.recordById(id);
    if (!rec) return;
    const el = shadow().querySelector(".tooltip");
    if (lastTooltipId !== id || el.hidden) {
      lastTooltipId = id;
      const m = state.mappings.get(id);
      const reason = m && m.reason === "data" ? "数据匹配" : m && m.reason === "timing" ? "时序关联" : "未匹配区域";
      const conf = m && m.confidence ? Math.round(m.confidence * 100) + "%" : "—";
      const paths = __locusCtx.fieldPathsFor(id);
      el.innerHTML =
        '<div class="row"><span class="chip ' + __locusCtx.esc((rec.method || "").toLowerCase()) + '">' + __locusCtx.esc(rec.method) +
        '</span><span class="chip ' + __locusCtx.statusClass(rec.status, rec.error) + '">' +
        __locusCtx.esc(rec.error && !rec.status ? "ERR" : String(rec.status)) + "</span>" +
        "<span>" + __locusCtx.esc(__locusCtx.formatDuration(rec.duration)) + "</span></div>" +
        '<div class="path">' + __locusCtx.esc(__locusCtx.urlPath(rec.url)) + "</div>" +
        '<div class="meta">' + reason + " · 置信度 " + conf + (rec.initiator ? " · " + rec.initiator : "") + "</div>" +
        (paths.length ? '<div class="meta">字段 ' + __locusCtx.esc(paths.join("、")) + "</div>" : "");
      el.hidden = false;
    }
    const left = Math.min(x + 12, window.innerWidth - 328);
    const top = Math.min(y + 12, window.innerHeight - 120);
    el.style.left = Math.max(8, left) + "px";
    el.style.top = Math.max(8, top) + "px";
  }

function selectRequest(id, scroll, opts) {
    const keepInspected = !!(opts && opts.keepInspected);
    if (!keepInspected && state.inspectedField && state.inspectedField.recordId !== id) {
      state.inspectedField = null;
    } else if (!keepInspected && !(opts && opts.preserveSameField)) {
      state.inspectedField = null;
    }
    state.selectedId = id;
    state.view = "list";
    if (isTop) {
      state.panelOpen = true;
      __locusCtx.renderPanel(true);
    }
    if (state.annotateOn) renderOverlays();
    if (scroll) {
      const cons = liveContainers(id);
      if (cons.length && cons[0].el.scrollIntoView) {
        try { cons[0].el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
      }
    }
    __locusCtx.updateDebug();
  }

function locusUiEvent(e) {
    return ["panel", "res-modal-backdrop", "ctx", "tooltip", "hint", "field-card", "field-column-status", "resize", "inspect-banner", "inspect-tip"].some(function (name) {
      return pathHasClass(e, name);
    });
  }

function bindOverlayEvents() {
    if (bindOverlayEvents.docBound) return;
    bindOverlayEvents.docBound = true;
    function processHover() {
      hoverRaf = 0;
      if (!state.annotateOn || state.inspectOn || !lastHoverPoint) return;
      const pt = lastHoverPoint;
      const ov = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".overlays");
      if (!ov) return;
      const hit = pt.ui ? null : overlayHitAt(pt.x, pt.y);
      const boxes = ov.querySelectorAll(".box");
      for (let i = 0; i < boxes.length; i++) boxes[i].classList.toggle("hot", !!(hit && boxes[i] === hit.box));
      if (!hit || !hit.id || ((__locusCtx.activeFieldCard || __locusCtx.activeColumn) && !hit.badge)) {
        if (!hit) hideTooltip();
        return;
      }
      showTooltip(hit.id, pt.x, pt.y);
    }
    document.addEventListener("pointermove", function (e) {
      if (!state.annotateOn || state.inspectOn) return;
      lastHoverPoint = { x: e.clientX, y: e.clientY, ui: locusUiEvent(e) };
      if (!hoverRaf) hoverRaf = requestAnimationFrame(processHover);
    }, { capture: true, passive: true });
    document.addEventListener("mousedown", function (e) {
      if (!state.annotateOn || e.button !== 0 || e.detail < 2 || locusUiEvent(e) || __locusCtx.labelFromEvent(e)) return;
      if (!overlayHitAt(e.clientX, e.clientY)) return;
      const el = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
      if (!el || !el.style) return;
      const previous = el.style.userSelect;
      el.style.userSelect = "none";
      requestAnimationFrame(function () { el.style.userSelect = previous; });
    }, true);
    document.addEventListener("dblclick", function (e) {
      if (!state.annotateOn || e.button !== 0 || locusUiEvent(e)) return;
      const hit = overlayHitAt(e.clientX, e.clientY);
      if (!hit || !hit.id) return;
      e.preventDefault();
      e.stopPropagation();
      const selection = window.getSelection && window.getSelection();
      if (selection && selection.removeAllRanges) selection.removeAllRanges();
      selectRequest(hit.id, false);
    }, true);
  }

function scheduleOverlaySync() {
    hideCtx();
    if (__locusCtx.posRaf) return;
    __locusCtx.posRaf = requestAnimationFrame(function () {
      __locusCtx.posRaf = 0;
      if (state.annotateOn) renderOverlays();
    });
  }

function bindWindowSignals() {
    if (bindWindowSignals.done) return;
    bindWindowSignals.done = true;
    window.addEventListener("scroll", scheduleOverlaySync, true);
    window.addEventListener("resize", scheduleOverlaySync, true);
  }

function pageElementAt(x, y) {
    const root = state.host && state.host.shadowRoot;
    const nodes = root ? root.querySelectorAll(".box, .overlays") : [];
    const saved = [];
    for (let i = 0; i < nodes.length; i++) {
      saved.push(nodes[i].style.pointerEvents);
      nodes[i].style.pointerEvents = "none";
    }
    let el = null;
    try { el = document.elementFromPoint(x, y); } catch (_) { el = null; }
    for (let i = 0; i < nodes.length; i++) nodes[i].style.pointerEvents = saved[i];
    if (!el || __locusCtx.isOurNode(el)) return null;
    return el;
  }

function isOurEvent(e) {
    const host = state.host;
    if (!host) return false;
    if (e.target === host) return true;
    try {
      const path = e.composedPath ? e.composedPath() : [];
      return path.indexOf(host) !== -1;
    } catch (_) {
      return false;
    }
  }

function recordsByIds(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      const rec = __locusCtx.recordById(ids[i]);
      if (rec) out.push(rec);
    }
    return out;
  }

function overlayHitAt(x, y) {
    if (!state.annotateOn || !state.host || !state.host.shadowRoot) return null;
    const root = state.host.shadowRoot;
    const badges = root.querySelectorAll(".badge");
    for (let i = 0; i < badges.length; i++) {
      const rect = badges[i].getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        const box = badges[i].closest(".box");
        return box ? { box: box, id: badges[i].getAttribute("data-id"), badge: true } : null;
      }
    }
    const boxes = root.querySelectorAll(".box");
    for (let i = 0; i < boxes.length; i++) {
      const rect = boxes[i].getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return { box: boxes[i], id: (boxes[i].getAttribute("data-ids") || "").split(",")[0], badge: false };
      }
    }
    return null;
  }

function regionTargetFromEvent(e) {
    const box = boxFromEvent(e);
    if (box) {
      const badge = e.target && e.target.closest && e.target.closest(".badge");
      return {
        box: box,
        id: badge ? badge.getAttribute("data-id") : (box.getAttribute("data-ids") || "").split(",")[0],
        badge: !!badge
      };
    }
    if (e.clientX == null || e.clientY == null) return null;
    return overlayHitAt(e.clientX, e.clientY);
  }

function boxFromEvent(e) {
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      if (n && n.classList && n.classList.contains("box")) return n;
    }
    if (e.target && e.target.closest) {
      const box = e.target.closest(".box");
      if (box) return box;
    }
    return null;
  }

function eventFieldLabel(e) {
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (node && node.classList && node.classList.contains("field-column-label")) return node;
    }
    return null;
  }

function pathHasClass(e, name) {
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      if (n && n.classList && n.classList.contains(name)) return true;
    }
    return false;
  }

function eventHitsMenu(e) {
    const menu = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".ctx");
    if (!menu || menu.hidden) return false;
    const path = e.composedPath ? e.composedPath() : [];
    for (let i = 0; i < path.length; i++) {
      if (path[i] === menu) return true;
    }
    const rect = menu.getBoundingClientRect();
    return e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  }

function requestMenuLabel(rec) {
    const idx = state.records.findIndex(function (r) { return r.id === rec.id; });
    const n = idx >= 0 ? "#" + (idx + 1) + " " : "";
    return n + (rec.method || "GET") + " " + __locusCtx.pathnameOnly(rec.url);
  }

function openBoxMenu(box, x, y, e) {
    if (!state.annotateOn || !box) return false;
    const ids = (box.getAttribute("data-ids") || "").split(",").filter(Boolean);
    const recs = recordsByIds(ids);
    if (!recs.length) return false;
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    showContextMenu(recs, x, y, fieldFromPoint(x, y));
    return true;
  }

function fieldFromPoint(x, y) {
    if (!state.fieldHits.length) return null;
    try {
      const el = pageElementAt(x, y);
      return el ? __locusCtx.findFieldHit(el) : null;
    } catch (_) {
      return null;
    }
  }

function hideCtx(force) {
    if (!force && state.ctxOpenedAt && Date.now() - state.ctxOpenedAt < 600) return;
    const ctx = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".ctx");
    if (ctx) ctx.hidden = true;
  }

function showContextMenu(recs, x, y, fieldHit) {
    if (!recs || !recs.length) return;
    ensureHost();
    hideTooltip();
    __locusCtx.closeFieldCard();
    __locusCtx.closeColumn();
    const ctx = shadow().querySelector(".ctx");
    ctx.innerHTML = recs.map(function (rec) {
      const head = '<div class="ctx-h" title="' + __locusCtx.esc(rec.method || "") + " " + __locusCtx.esc(rec.url || "") + '">' +
        __locusCtx.esc(requestMenuLabel(rec)) + "</div>";
      const fullAddr = rec.url || "";
      const shownAddr = __locusCtx.displayUrl(fullAddr);
      const actions = [["url", "复制请求地址"]];
      if (shownAddr !== fullAddr) actions.push(["full", "复制完整地址"]);
      actions.push(["params", "复制请求参数"], ["result", "复制请求结果"]);
      const buttons = actions.map(function (pair) {
        return '<button type="button" role="menuitem" data-act="' + pair[0] + '" data-id="' + __locusCtx.esc(rec.id) + '">' + pair[1] + "</button>";
      }).join("");
      const fieldBtn = fieldHit && fieldHit.recordId === rec.id
        ? '<button type="button" role="menuitem" data-act="field" data-id="' + __locusCtx.esc(rec.id) + '" data-path="' + __locusCtx.esc(fieldHit.path) + '">复制字段路径</button>' +
          '<button type="button" role="menuitem" data-act="field-name" data-id="' + __locusCtx.esc(rec.id) + '" data-path="' + __locusCtx.esc(fieldHit.path) + '">复制字段名</button>'
        : "";
      return '<div class="ctx-group" data-id="' + __locusCtx.esc(rec.id) + '">' + head + buttons + fieldBtn + "</div>";
    }).join("");
    ctx.hidden = false;
    state.ctxOpenedAt = Date.now();
    state.ctxOpenX = x;
    state.ctxOpenY = y;
    ctx.style.left = "0px";
    ctx.style.top = "0px";
    const rect = ctx.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - 8) left = window.innerWidth - rect.width - 8;
    if (top + rect.height > window.innerHeight - 8) top = window.innerHeight - rect.height - 8;
    ctx.style.left = Math.max(8, left) + "px";
    ctx.style.top = Math.max(8, top) + "px";
  }

function copyActionMessage(act) {
    if (act === "url") return "已复制请求地址";
    if (act === "full") return "已复制完整地址";
    if (act === "params") return "已复制请求参数";
    if (act === "result") return "已复制请求结果";
    if (act === "field") return "已复制字段路径";
    if (act === "field-name") return "已复制字段名";
    return "已复制";
  }

function performContextCopy(act, id, fieldPath) {
    if (act === "field" || act === "field-name") {
      const text = act === "field-name" ? __locusCtx.leafName(fieldPath) : fieldPath;
      if (!text) { toast("没有可复制的字段"); return; }
      __locusCtx.copyText(text, copyActionMessage(act));
      return;
    }
    const rec = __locusCtx.recordById(id);
    if (!rec) {
      toast("没有可复制的请求");
      return;
    }
    let text = "";
    if (act === "url") text = __locusCtx.displayUrl(rec.url || "");
    else if (act === "full") text = rec.url || "";
    else if (act === "params") text = __locusCtx.formatRequestParams(rec);
    else if (act === "result") text = __locusCtx.formatResponseBody(rec);
    else return;
    if (text == null || text === "") {
      toast(act === "params" ? "无请求参数" : "无响应结果");
      return;
    }
    __locusCtx.copyText(text, copyActionMessage(act));
  }

function sameGestureAsOpen(e) {
    if (!state.ctxOpenedAt || Date.now() - state.ctxOpenedAt > 600) return false;
    if (state.ctxOpenX == null || state.ctxOpenY == null) return false;
    return Math.abs(e.clientX - state.ctxOpenX) < 6 && Math.abs(e.clientY - state.ctxOpenY) < 6;
  }

function onContextMenu(e) {
    try {
      if (state.inspectOn) return;
      if (pathHasClass(e, "field-card") || pathHasClass(e, "field-column-status")) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.__locusCtxHandled || pathHasClass(e, "ctx") || eventHitsMenu(e) || sameGestureAsOpen(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (pathHasClass(e, "panel") || pathHasClass(e, "res-modal-backdrop") || pathHasClass(e, "tooltip")) {
        state.ctxOpenedAt = 0;
        hideCtx(true);
        e.stopPropagation();
        return;
      }
      const hit = state.annotateOn ? regionTargetFromEvent(e) : null;
      if (hit && hit.box) {
        const ids = (hit.box.getAttribute("data-ids") || "").split(",").filter(Boolean);
        const recs = recordsByIds(ids);
        if (recs.length) {
          e.preventDefault();
          e.stopPropagation();
          e.__locusCtxHandled = true;
          showContextMenu(recs, e.clientX, e.clientY, fieldFromPoint(e.clientX, e.clientY));
          return;
        }
      }
      const fieldHit = fieldFromPoint(e.clientX, e.clientY);
      if (fieldHit) {
        const rec = __locusCtx.recordById(fieldHit.recordId);
        if (rec) {
          e.preventDefault();
          e.stopPropagation();
          e.__locusCtxHandled = true;
          showContextMenu([rec], e.clientX, e.clientY, fieldHit);
          return;
        }
      }
      state.ctxOpenedAt = 0;
      hideCtx(true);
    } catch (err) { __locusCtx.reportDebug("context-menu", err); }
  }

function bindCtxElement(ctx) {
    if (!ctx || ctx._bound) return;
    ctx._bound = true;
    ctx.addEventListener("click", function (e) {
      const btn = e.target.closest && e.target.closest("button[data-act]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const act = btn.getAttribute("data-act");
      const id = btn.getAttribute("data-id");
      const fieldPath = btn.getAttribute("data-path");
      state.ctxOpenedAt = 0;
      hideCtx(true);
      performContextCopy(act, id, fieldPath);
    });
    ctx.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      e.stopPropagation();
    });
  }

function bindContextMenu() {
    bindCtxElement(shadow().querySelector(".ctx"));
    if (bindContextMenu.docBound) return;
    bindContextMenu.docBound = true;
    document.addEventListener("pointerdown", function (e) {
      const menu = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".ctx");
      if (!menu || menu.hidden) return;
      if (eventHitsMenu(e)) return;
      state.ctxOpenedAt = 0;
      hideCtx(true);
    }, true);
    document.addEventListener("pointerup", function (e) {
      if (state.inspectOn) return;
      if (e.button !== 2 || e.__locusCtxHandled) return;
      if (["panel", "res-modal-backdrop", "tooltip", "ctx", "field-card", "field-column-status"].some(function (name) { return pathHasClass(e, name); })) return;
      const hit = state.annotateOn ? regionTargetFromEvent(e) : null;
      const fieldHit = fieldFromPoint(e.clientX, e.clientY);
      if (hit && hit.box && openBoxMenu(hit.box, e.clientX, e.clientY, e)) {
        e.__locusCtxHandled = true;
        return;
      }
      if (fieldHit) {
        const rec = __locusCtx.recordById(fieldHit.recordId);
        if (rec) {
          e.preventDefault();
          e.stopPropagation();
          e.__locusCtxHandled = true;
          showContextMenu([rec], e.clientX, e.clientY, fieldHit);
          return;
        }
      }
    }, true);
    document.addEventListener("contextmenu", onContextMenu, true);
  }
  __locusCtx.ensureHost = ensureHost;
  __locusCtx.shadow = shadow;
  __locusCtx.toast = toast;
  __locusCtx.liveContainers = liveContainers;
  __locusCtx.allRegions = allRegions;
  __locusCtx.groupRegionsByElement = groupRegionsByElement;
  __locusCtx.renderOverlays = renderOverlays;
  __locusCtx.syncRegionObservers = syncRegionObservers;
  __locusCtx.hideTooltip = hideTooltip;
  __locusCtx.showTooltip = showTooltip;
  __locusCtx.selectRequest = selectRequest;
  __locusCtx.locusUiEvent = locusUiEvent;
  __locusCtx.bindOverlayEvents = bindOverlayEvents;
  __locusCtx.scheduleOverlaySync = scheduleOverlaySync;
  __locusCtx.bindWindowSignals = bindWindowSignals;
  __locusCtx.pageElementAt = pageElementAt;
  __locusCtx.isOurEvent = isOurEvent;
  __locusCtx.recordsByIds = recordsByIds;
  __locusCtx.overlayHitAt = overlayHitAt;
  __locusCtx.regionTargetFromEvent = regionTargetFromEvent;
  __locusCtx.boxFromEvent = boxFromEvent;
  __locusCtx.eventFieldLabel = eventFieldLabel;
  __locusCtx.pathHasClass = pathHasClass;
  __locusCtx.eventHitsMenu = eventHitsMenu;
  __locusCtx.requestMenuLabel = requestMenuLabel;
  __locusCtx.openBoxMenu = openBoxMenu;
  __locusCtx.fieldFromPoint = fieldFromPoint;
  __locusCtx.hideCtx = hideCtx;
  __locusCtx.showContextMenu = showContextMenu;
  __locusCtx.copyActionMessage = copyActionMessage;
  __locusCtx.performContextCopy = performContextCopy;
  __locusCtx.sameGestureAsOpen = sameGestureAsOpen;
  __locusCtx.onContextMenu = onContextMenu;
  __locusCtx.bindContextMenu = bindContextMenu;
}
  app.installOverlay = installOverlay;
})(typeof globalThis !== "undefined" ? globalThis : this);
