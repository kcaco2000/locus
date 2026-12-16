/**
 * Response viewer modal.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installResponseModal(__locusCtx) {
  const isTop = __locusCtx.isTop;
  const state = __locusCtx.state;
  const modalState = __locusCtx.modalState;
function flashCopiedButton(btn) {
    if (!btn) return;
    if (!btn._locusLabel) btn._locusLabel = btn.textContent;
    btn.textContent = "已复制";
    btn.classList.add("copied");
    clearTimeout(btn._locusFlash);
    btn._locusFlash = setTimeout(function () {
      btn.textContent = btn._locusLabel;
      btn.classList.remove("copied");
    }, 900);
  }

function activeModalModel() {
    if (!modalState.info) return null;
    if (modalState.viewMode === "formatted" && modalState.info.isJson && modalState.jsonModel) {
      return modalState.jsonModel;
    }
    if (!modalState.rawModel && globalThis.LocusResponseView) {
      modalState.rawModel = globalThis.LocusResponseView.buildPlainLines(modalState.info.rawText);
    }
    return modalState.rawModel;
  }

function modalCanFold() {
    return !!(
      modalState.viewMode === "formatted" &&
      modalState.info &&
      modalState.info.isJson &&
      modalState.jsonModel &&
      modalState.jsonModel.foldCount > 0
    );
  }

function syncModalFoldButton() {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop) return;
    const foldBtn = backdrop.querySelector("[data-act=modal-toggle-fold]");
    if (!foldBtn) return;
    if (!modalCanFold()) {
      foldBtn.hidden = true;
      return;
    }
    foldBtn.hidden = false;
    const viewApi = globalThis.LocusResponseView;
    const targets = viewApi ? viewApi.collapseAllTargets(modalState.jsonModel) : [];
    const allFolded = targets.length > 0 && targets.every(function (id) { return modalState.foldedIds.has(id); });
    foldBtn.textContent = allFolded ? "全部展开" : "全部折叠";
    foldBtn.dataset.state = allFolded ? "folded" : "expanded";
  }

function syncModalSearchUi() {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop) return;
    const countEl = backdrop.querySelector("[data-role=modal-match-count]");
    const navEl = backdrop.querySelector("[data-role=modal-match-nav]");
    if (!countEl || !navEl) return;
    const hasQuery = modalState.query.length > 0;
    const total = modalState.matches.length;
    countEl.hidden = !hasQuery;
    navEl.hidden = !hasQuery;
    if (!hasQuery) return;
    countEl.textContent = total ? (modalState.activeMatch + 1) + " / " + total : "0 / 0";
    countEl.classList.toggle("empty", total === 0);
    navEl.querySelectorAll("button").forEach(function (b) { b.disabled = total === 0; });
  }

function syncModalToolbarAndFooter() {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop || !modalState.record || !modalState.info) return;
    const model = activeModalModel();
    backdrop.querySelectorAll("[data-modal-view]").forEach(function (b) {
      b.classList.toggle("on", b.dataset.modalView === modalState.viewMode);
    });
    const wrapBtn = backdrop.querySelector("[data-act=modal-toggle-wrap]");
    if (wrapBtn) {
      wrapBtn.classList.toggle("on", modalState.wrap);
      wrapBtn.setAttribute("aria-pressed", modalState.wrap ? "true" : "false");
    }
    syncModalFoldButton();
    syncModalSearchUi();
    const footStats = backdrop.querySelector("[data-role=modal-foot-stats]");
    if (footStats && model) {
      const kindLabel = modalState.info.isJson
        ? (modalState.viewMode === "formatted" ? "JSON" : "原文")
        : "文本";
      footStats.textContent = kindLabel + " · " + model.lines.length + " 行 · " + __locusCtx.byteSize(__locusCtx.responseBytes(modalState.record));
    }
  }

function revealMatchInModal(matchIndex) {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop || !modalState.matches.length) return;
    const match = modalState.matches[matchIndex];
    const model = activeModalModel();
    const codeEl = backdrop.querySelector("[data-role=modal-code]");
    if (!match || !model || !codeEl) return;
    const line = model.lines[match.lineIndex];
    if (modalCanFold() && line && line.ancestors && line.ancestors.length) {
      let changed = false;
      for (let i = 0; i < line.ancestors.length; i++) {
        if (modalState.foldedIds.delete(line.ancestors[i])) changed = true;
      }
      if (changed) {
        __locusCtx.applyFoldStateToContainer(codeEl, modalState.foldedIds);
        syncModalFoldButton();
      }
    }
    const target = codeEl.querySelector('mark.hl[data-match-idx="' + matchIndex + '"]');
    if (target && target.scrollIntoView) {
      target.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }

function renderModalCode(scrollToActive) {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    const viewApi = globalThis.LocusResponseView;
    if (!backdrop || !viewApi || !modalState.info) return;
    const codeEl = backdrop.querySelector("[data-role=modal-code]");
    const model = activeModalModel();
    if (!codeEl || !model) return;
    const enableFold = modalCanFold();
    const highlightPath = (
      state.inspectedField &&
      modalState.record &&
      state.inspectedField.recordId === modalState.record.id
    ) ? state.inspectedField.path : "";
    const rendered = viewApi.renderLinesHtml(model, {
      showLineNumbers: true,
      enableFold: enableFold,
      foldedIds: enableFold ? modalState.foldedIds : null,
      query: modalState.query,
      activeMatchIndex: modalState.activeMatch,
      highlightPath: highlightPath
    });
    modalState.matches = rendered.matches;
    modalState.activeMatch = rendered.activeMatchIndex >= 0 ? rendered.activeMatchIndex : 0;
    codeEl.className = "code-lines " + (modalState.wrap ? "wrap" : "nowrap") + (enableFold ? " has-fold" : "");
    codeEl.innerHTML = rendered.html;
    syncModalToolbarAndFooter();
    if (scrollToActive && modalState.matches.length) {
      revealMatchInModal(modalState.activeMatch);
    } else if (!modalState.query && rendered.inspectedLineIndex >= 0) {
      const inspectedRow = codeEl.querySelector('.code-row[data-inspected-row="1"]');
      if (inspectedRow && inspectedRow.scrollIntoView) {
        inspectedRow.scrollIntoView({ block: "center", inline: "nearest" });
      }
    }
  }

function modalRoot() {
    return state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
  }

function modalIsPlaced() {
    return modalState.pinLeft != null && modalState.pinTop != null && modalState.pinWidth != null && modalState.pinHeight != null;
  }

function clampPin(left, top, w, h) {
    const maxL = Math.max(0, window.innerWidth - w);
    const maxT = Math.max(0, window.innerHeight - h);
    return {
      left: Math.min(maxL, Math.max(0, left)),
      top: Math.min(maxT, Math.max(0, top))
    };
  }

function applyPinGeometry() {
    const backdrop = modalRoot();
    if (!backdrop) return;
    const dialog = backdrop.querySelector(".res-modal");
    const placed = modalIsPlaced();
    backdrop.classList.toggle("pinned", !!modalState.pinned);
    backdrop.classList.toggle("placed", placed);
    if (!dialog) return;
    dialog.setAttribute("aria-modal", modalState.pinned ? "false" : "true");
    if (!placed) {
      dialog.classList.remove("dragging");
      dialog.style.left = "";
      dialog.style.top = "";
      dialog.style.width = "";
      dialog.style.height = "";
      return;
    }
    const pos = clampPin(modalState.pinLeft, modalState.pinTop, modalState.pinWidth, modalState.pinHeight);
    modalState.pinLeft = pos.left;
    modalState.pinTop = pos.top;
    dialog.style.width = modalState.pinWidth + "px";
    dialog.style.height = modalState.pinHeight + "px";
    dialog.style.left = pos.left + "px";
    dialog.style.top = pos.top + "px";
  }

function ensureModalPlaced() {
    const backdrop = modalRoot();
    const dialog = backdrop && backdrop.querySelector(".res-modal");
    if (!dialog) return null;
    if (!modalIsPlaced()) {
      const rect = dialog.getBoundingClientRect();
      modalState.pinLeft = rect.left;
      modalState.pinTop = rect.top;
      modalState.pinWidth = rect.width;
      modalState.pinHeight = rect.height;
    }
    applyPinGeometry();
    return dialog;
  }

function syncModalPinUi() {
    const backdrop = modalRoot();
    if (!backdrop || !modalState.open) return;
    const pinBtn = backdrop.querySelector("[data-act=modal-pin]");
    if (pinBtn) {
      const on = !!modalState.pinned;
      const label = on ? "已固定" : "固定";
      const tip = on ? "取消固定" : "固定到屏幕";
      pinBtn.classList.toggle("on", on);
      pinBtn.setAttribute("aria-pressed", on ? "true" : "false");
      pinBtn.setAttribute("data-tip", tip);
      pinBtn.setAttribute("aria-label", tip);
      const span = pinBtn.querySelector("[data-role=pin-label]");
      if (span) span.textContent = label;
    }
    const panelBtn = backdrop.querySelector("[data-act=modal-toggle-panel]");
    if (panelBtn) {
      panelBtn.hidden = !modalState.pinned;
      const label = state.panelOpen ? "隐藏请求面板" : "显示请求面板";
      panelBtn.textContent = label;
      panelBtn.setAttribute("aria-label", label);
    }
    const hint = backdrop.querySelector("[data-role=modal-foot-hint]");
    if (hint) {
      hint.innerHTML = modalState.pinned
        ? "已固定在最上层 · 拖动标题栏移动 · 按 <kbd>Esc</kbd> 关闭"
        : "拖动标题栏移动 · 按 <kbd>Esc</kbd> 或点击遮罩关闭";
    }
  }

function setModalPinned(next) {
    modalState.pinned = !!next;
    if (modalState.pinned) ensureModalPlaced();
    else applyPinGeometry();
    syncModalPinUi();
  }

function jumpModalMatch(delta) {
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (!backdrop || !modalState.matches.length) return;
    const codeEl = backdrop.querySelector("[data-role=modal-code]");
    if (!codeEl) return;
    const total = modalState.matches.length;
    modalState.activeMatch = ((modalState.activeMatch + delta) % total + total) % total;
    codeEl.querySelectorAll("mark.hl.active").forEach(function (el) { el.classList.remove("active"); });
    codeEl.querySelectorAll('mark.hl[data-match-group="' + modalState.activeMatch + '"]').forEach(function (el) {
      el.classList.add("active");
    });
    syncModalSearchUi();
    revealMatchInModal(modalState.activeMatch);
  }

function responseModalSkeleton(rec, info) {
    const full = rec.url || "";
    const shown = __locusCtx.displayUrl(full);
    const sc = __locusCtx.statusClass(rec.status, rec.error);
    const statusText = rec.error && !rec.status ? "ERR" : String(rec.status || "—");
    const closeSvg = __locusCtx.icon('<path d="M7 7l10 10M17 7L7 17"/>');
    const pinSvg = __locusCtx.icon('<path d="M8.5 3.5h7L14 9l3 2.5H7L10 9 8.5 3.5z"/><path d="M12 11.5V20.5"/>');
    const searchSvg = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
    const upSvg = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 15l-6-6-6 6"/></svg>';
    const downSvg = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
    const wrapSvg = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M3 12h15a3 3 0 1 1 0 6h-4"/><path d="M16 16l-2 2 2 2M3 18h7"/></svg>';
    const jsonControls = info.isJson
      ? '<div class="tabs" role="tablist" aria-label="响应体显示模式">' +
          '<button type="button" role="tab" data-modal-view="formatted" class="on">格式化</button>' +
          '<button type="button" role="tab" data-modal-view="raw">原文</button>' +
        "</div>" +
        '<button type="button" class="modal-tool-btn" data-act="modal-toggle-fold" data-state="expanded">全部折叠</button>'
      : "";
    return (
      '<div class="res-modal" role="dialog" aria-modal="true" aria-label="响应体详情" tabindex="-1">' +
        '<div class="res-modal-head">' +
          '<span class="res-modal-grip" aria-hidden="true"></span>' +
          '<div class="res-modal-meta">' +
            '<div class="res-modal-title-row">' +
              "<h2>响应体</h2>" +
              '<span class="chip ' + __locusCtx.esc((rec.method || "").toLowerCase()) + '">' + __locusCtx.esc(rec.method || "GET") + "</span>" +
              '<span class="chip ' + sc + '">' + __locusCtx.esc(statusText) + "</span>" +
              '<span class="res-modal-stats">' + __locusCtx.esc(__locusCtx.formatDuration(rec.duration)) + " · " + __locusCtx.esc(__locusCtx.byteSize(__locusCtx.responseBytes(rec))) + "</span>" +
            "</div>" +
            '<div class="res-modal-url" title="' + __locusCtx.esc(full) + '">' + __locusCtx.esc(shown) + "</div>" +
          "</div>" +
          '<div class="res-modal-head-actions">' +
            '<button type="button" class="btn res-modal-copy" data-act="modal-copy-result">复制请求结果</button>' +
            '<button type="button" class="modal-tool-btn res-modal-pin" data-act="modal-pin" data-tip="固定到屏幕" aria-label="固定到屏幕" aria-pressed="false">' + pinSvg + '<span data-role="pin-label">固定</span></button>' +
            '<button type="button" class="icon-btn" data-act="modal-close" data-tip="关闭 (Esc)" aria-label="关闭弹窗">' + closeSvg + "</button>" +
          "</div>" +
        "</div>" +
        '<div class="res-modal-bar">' +
          '<div class="res-search">' +
            searchSvg +
            '<input type="search" data-role="modal-search" placeholder="搜索字段名或内容…" aria-label="搜索响应体内容" />' +
            '<span class="res-search-count" data-role="modal-match-count" hidden></span>' +
            '<span class="res-search-nav" data-role="modal-match-nav" hidden>' +
              '<button type="button" data-act="modal-prev-match" data-tip="上一个 (Shift+Enter)" aria-label="上一个匹配">' + upSvg + "</button>" +
              '<button type="button" data-act="modal-next-match" data-tip="下一个 (Enter)" aria-label="下一个匹配">' + downSvg + "</button>" +
            "</span>" +
          "</div>" +
          '<div class="res-modal-tools">' +
            jsonControls +
            '<button type="button" class="wrap-btn on" data-act="modal-toggle-wrap" aria-pressed="true">' + wrapSvg + "<span>自动换行</span></button>" +
          "</div>" +
        "</div>" +
        '<div class="res-modal-body">' +
          '<div class="code-lines wrap" data-role="modal-code"></div>' +
        "</div>" +
        '<footer class="res-modal-foot">' +
          '<div class="res-modal-foot-left">' +
            '<span data-role="modal-foot-stats"></span>' +
            (rec.responseBodyTruncated ? '<span class="res-modal-warn">超过 200KB，已截断显示</span>' : "") +
          "</div>" +
          '<div class="res-modal-foot-right">' +
            '<button type="button" class="modal-tool-btn" data-act="modal-toggle-panel" hidden>隐藏请求面板</button>' +
            '<div data-role="modal-foot-hint">拖动标题栏移动 · 按 <kbd>Esc</kbd> 或点击遮罩关闭</div>' +
          "</div>" +
        "</footer>" +
        ["top", "right", "bottom", "left", "top-left", "top-right", "bottom-left", "bottom-right"].map(function (edge) {
          return '<div class="resize" data-role="resize" data-edge="' + edge + '" aria-label="拖动调整大小"><span class="line"></span></div>';
        }).join("") +
      "</div>"
    );
  }

function closeResponseModal(restoreFocus) {
    if (!modalState.open) return;
    clearTimeout(modalState.searchTimer);
    modalState.searchTimer = null;
    modalState.open = false;
    modalState.pinned = false;
    modalState.pinLeft = null;
    modalState.pinTop = null;
    modalState.pinWidth = null;
    modalState.pinHeight = null;
    const trigger = modalState.triggerEl;
    modalState.record = null;
    modalState.info = null;
    modalState.jsonModel = null;
    modalState.rawModel = null;
    modalState.matches = [];
    modalState.foldedIds = new Set();
    modalState.triggerEl = null;
    const backdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
    if (backdrop) {
      backdrop.classList.remove("pinned");
      backdrop.hidden = true;
      backdrop.innerHTML = "";
    }
    __locusCtx.hideHint();
    if (restoreFocus && trigger && trigger.isConnected && !trigger.disabled) {
      try { trigger.focus(); } catch (_) {}
    }
  }

function bindResponseModalOnce() {
    if (modalState.bound || !isTop) return;
    const backdrop = __locusCtx.shadow().querySelector(".res-modal-backdrop");
    if (!backdrop) return;
    modalState.bound = true;
    __locusCtx.bindActionHints(backdrop);

    let backdropDown = false;
    let drag = null;
    let resizeDrag = null;
    const resizeAxis = {
      top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
      "top-left": { x: -1, y: -1 }, "top-right": { x: 1, y: -1 },
      "bottom-left": { x: -1, y: 1 }, "bottom-right": { x: 1, y: 1 }
    };
    const MODAL_MIN_W = 480;
    const MODAL_MIN_H = 320;
    function modalFit(value, min, max) {
      return Math.max(0, Math.min(max, Math.max(min, value)));
    }
    function applyModalResize(dx, dy) {
      const rect = resizeDrag.rect;
      const move = resizeDrag.axis;
      let left = rect.left;
      let top = rect.top;
      let width = rect.width;
      let height = rect.height;
      if (move.x < 0) {
        width = modalFit(rect.width - dx, MODAL_MIN_W, rect.right);
        left = rect.right - width;
      } else if (move.x > 0) {
        width = modalFit(rect.width + dx, MODAL_MIN_W, window.innerWidth - rect.left);
      }
      if (move.y < 0) {
        height = modalFit(rect.height - dy, MODAL_MIN_H, rect.bottom);
        top = rect.bottom - height;
      } else if (move.y > 0) {
        height = modalFit(rect.height + dy, MODAL_MIN_H, window.innerHeight - rect.top);
      }
      modalState.pinLeft = left;
      modalState.pinTop = top;
      modalState.pinWidth = width;
      modalState.pinHeight = height;
      applyPinGeometry();
    }
    function endModalResize(e) {
      if (!resizeDrag || (e && resizeDrag.id !== e.pointerId)) return;
      const handle = resizeDrag.handle;
      resizeDrag = null;
      if (handle) handle.classList.remove("dragging");
    }
    backdrop.addEventListener("pointerdown", function (e) {
      backdropDown = e.target === backdrop;
      if (!modalState.open || e.button !== 0) return;
      const origin = e.target && e.target.closest ? e.target : (e.target && e.target.parentElement);
      if (!origin || !origin.closest) return;
      const handle = origin.closest("[data-role=resize]");
      if (handle && backdrop.contains(handle) && resizeAxis[handle.dataset.edge]) {
        ensureModalPlaced();
        const dialog = backdrop.querySelector(".res-modal");
        if (!dialog) return;
        try { handle.setPointerCapture(e.pointerId); } catch (_) {}
        handle.classList.add("dragging");
        resizeDrag = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          rect: dialog.getBoundingClientRect(),
          axis: resizeAxis[handle.dataset.edge],
          handle: handle
        };
        backdropDown = false;
        e.preventDefault();
        return;
      }
      const head = origin.closest(".res-modal-head");
      if (!head || !backdrop.contains(head)) return;
      if (origin.closest("button, a, input, textarea")) return;
      const dialog = ensureModalPlaced();
      if (!dialog) return;
      const rect = dialog.getBoundingClientRect();
      drag = {
        id: e.pointerId,
        sx: e.clientX,
        sy: e.clientY,
        left: rect.left,
        top: rect.top,
        w: rect.width,
        h: rect.height
      };
      dialog.classList.add("dragging");
      try { head.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    backdrop.addEventListener("pointermove", function (e) {
      if (resizeDrag && resizeDrag.id === e.pointerId) {
        applyModalResize(e.clientX - resizeDrag.x, e.clientY - resizeDrag.y);
        return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      const pos = clampPin(drag.left + (e.clientX - drag.sx), drag.top + (e.clientY - drag.sy), drag.w, drag.h);
      modalState.pinLeft = pos.left;
      modalState.pinTop = pos.top;
      const dialog = backdrop.querySelector(".res-modal");
      if (!dialog) return;
      dialog.style.left = pos.left + "px";
      dialog.style.top = pos.top + "px";
    });
    function endModalDrag(e) {
      if (!drag || (e && drag.id !== e.pointerId)) return;
      drag = null;
      const dialog = backdrop.querySelector(".res-modal");
      if (dialog) dialog.classList.remove("dragging");
    }
    backdrop.addEventListener("pointerup", function (e) {
      endModalDrag(e);
      endModalResize(e);
    });
    backdrop.addEventListener("pointercancel", function (e) {
      endModalDrag(e);
      endModalResize(e);
    });
    backdrop.addEventListener("click", function (e) {
      if (backdropDown && e.target === backdrop) {
        backdropDown = false;
        if (!modalState.pinned) closeResponseModal(true);
        return;
      }
      backdropDown = false;

      const foldBtn = e.target.closest(".fold-btn");
      if (foldBtn) {
        const fid = Number(foldBtn.dataset.fold);
        if (isFinite(fid)) {
          if (modalState.foldedIds.has(fid)) modalState.foldedIds.delete(fid);
          else modalState.foldedIds.add(fid);
          __locusCtx.applyFoldStateToContainer(backdrop.querySelector("[data-role=modal-code]"), modalState.foldedIds);
          syncModalFoldButton();
        }
        return;
      }
      const foldSummary = e.target.closest("[data-fold-expand]");
      if (foldSummary) {
        const fid = Number(foldSummary.getAttribute("data-fold-expand"));
        if (isFinite(fid)) {
          modalState.foldedIds.delete(fid);
          __locusCtx.applyFoldStateToContainer(backdrop.querySelector("[data-role=modal-code]"), modalState.foldedIds);
          syncModalFoldButton();
        }
        return;
      }
      const btn = e.target.closest("button");
      if (!btn) return;
      const view = btn.dataset.modalView;
      if (view && modalState.info && modalState.info.isJson && view !== modalState.viewMode) {
        modalState.viewMode = view;
        modalState.activeMatch = 0;
        renderModalCode(true);
        return;
      }
      const act = btn.dataset.act;
      if (act === "modal-close") {
        closeResponseModal(true);
        return;
      }
      if (act === "modal-pin") {
        setModalPinned(!modalState.pinned);
        return;
      }
      if (act === "modal-toggle-panel") {
        if (!modalState.pinned || !__locusCtx.setPanel) return;
        __locusCtx.setPanel(!state.panelOpen);
        return;
      }
      if (act === "modal-copy-result") {
        const rec = modalState.record;
        const text = (modalState.info && modalState.info.formattedText) || (rec ? __locusCtx.formatResponseBody(rec) : "");
        if (!text) { __locusCtx.toast("无响应结果"); return; }
        flashCopiedButton(btn);
        __locusCtx.copyText(text, "已复制请求结果");
        return;
      }
      if (act === "modal-toggle-wrap") {
        modalState.wrap = !modalState.wrap;
        const codeEl = backdrop.querySelector("[data-role=modal-code]");
        if (codeEl) {
          codeEl.classList.toggle("wrap", modalState.wrap);
          codeEl.classList.toggle("nowrap", !modalState.wrap);
        }
        syncModalToolbarAndFooter();
        return;
      }
      if (act === "modal-toggle-fold") {
        if (!modalCanFold()) return;
        const viewApi = globalThis.LocusResponseView;
        const targets = viewApi ? viewApi.collapseAllTargets(modalState.jsonModel) : [];
        const allFolded = targets.length > 0 && targets.every(function (id) { return modalState.foldedIds.has(id); });
        if (allFolded) {
          modalState.foldedIds.clear();
        } else {
          for (let i = 0; i < targets.length; i++) modalState.foldedIds.add(targets[i]);
        }
        __locusCtx.applyFoldStateToContainer(backdrop.querySelector("[data-role=modal-code]"), modalState.foldedIds);
        syncModalFoldButton();
        return;
      }
      if (act === "modal-prev-match") {
        jumpModalMatch(-1);
        return;
      }
      if (act === "modal-next-match") {
        jumpModalMatch(1);
      }
    });

    backdrop.addEventListener("input", function (e) {
      if (e.target && e.target.dataset.role === "modal-search") {
        modalState.query = e.target.value;
        modalState.activeMatch = 0;
        clearTimeout(modalState.searchTimer);
        const model = activeModalModel();
        const delay = model && model.lines.length > 1000 ? 120 : 0;
        if (delay) {
          modalState.searchTimer = setTimeout(function () { renderModalCode(true); }, delay);
        } else {
          renderModalCode(true);
        }
      }
    });

    backdrop.addEventListener("keydown", function (e) {
      if (e.target && e.target.dataset.role === "modal-search" && e.key === "Enter") {
        e.preventDefault();
        jumpModalMatch(e.shiftKey ? -1 : 1);
      }
    });

    if (!bindResponseModalOnce.docBound) {
      bindResponseModalOnce.docBound = true;
      window.addEventListener("resize", function () {
        if (!modalState.open || !modalIsPlaced()) return;
        applyPinGeometry();
      });
      document.addEventListener("keydown", function (e) {
        if (!modalState.open) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closeResponseModal(true);
          return;
        }
        if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "f" || e.key === "F")) {
          const curBackdrop = state.host && state.host.shadowRoot && state.host.shadowRoot.querySelector(".res-modal-backdrop");
          const search = curBackdrop && curBackdrop.querySelector("[data-role=modal-search]");
          if (search) {
            e.preventDefault();
            e.stopPropagation();
            search.focus();
            search.select();
          }
        }
      }, true);
    }
  }

function openResponseModal(rec, triggerEl) {
    try {
    if (!isTop || !rec) return;
    const viewApi = globalThis.LocusResponseView;
    if (!viewApi) return;
    const info = viewApi.analyze(rec.responseBody);
    if (info.isEmpty) {
      __locusCtx.toast("无响应结果");
      return;
    }
    __locusCtx.ensureHost();
    bindResponseModalOnce();
    __locusCtx.hideHint();
    state.ctxOpenedAt = 0;
    __locusCtx.hideCtx(true);
    __locusCtx.setFieldMenuOpen(false);
    __locusCtx.setAnnotateMenuOpen(false);

    modalState.open = true;
    modalState.record = rec;
    modalState.info = info;
    modalState.jsonModel = info.isJson ? viewApi.buildJsonLines(info.parsed) : null;
    modalState.rawModel = info.isJson ? null : viewApi.buildPlainLines(info.rawText);
    modalState.viewMode = info.isJson ? "formatted" : "raw";
    modalState.wrap = true;
    modalState.query = "";
    modalState.matches = [];
    modalState.activeMatch = 0;
    modalState.foldedIds = new Set();
    modalState.triggerEl = triggerEl || null;
    modalState.pinned = false;
    modalState.pinLeft = null;
    modalState.pinTop = null;
    modalState.pinWidth = null;
    modalState.pinHeight = null;

    const backdrop = __locusCtx.shadow().querySelector(".res-modal-backdrop");
    backdrop.classList.remove("pinned");
    backdrop.innerHTML = responseModalSkeleton(rec, info);
    backdrop.hidden = false;
    applyPinGeometry();
    syncModalPinUi();
    renderModalCode(false);
    const dialog = backdrop.querySelector(".res-modal");
    if (dialog) {
      try { dialog.focus({ preventScroll: true }); } catch (_) {}
    }
    } catch (err) { __locusCtx.reportDebug("modal", err); }
  }
  __locusCtx.flashCopiedButton = flashCopiedButton;
  __locusCtx.activeModalModel = activeModalModel;
  __locusCtx.modalCanFold = modalCanFold;
  __locusCtx.syncModalFoldButton = syncModalFoldButton;
  __locusCtx.syncModalSearchUi = syncModalSearchUi;
  __locusCtx.syncModalToolbarAndFooter = syncModalToolbarAndFooter;
  __locusCtx.revealMatchInModal = revealMatchInModal;
  __locusCtx.renderModalCode = renderModalCode;
  __locusCtx.jumpModalMatch = jumpModalMatch;
  __locusCtx.responseModalSkeleton = responseModalSkeleton;
  __locusCtx.closeResponseModal = closeResponseModal;
  __locusCtx.syncModalPinUi = syncModalPinUi;
  __locusCtx.applyPinGeometry = applyPinGeometry;
  __locusCtx.setModalPinned = setModalPinned;
  __locusCtx.bindResponseModalOnce = bindResponseModalOnce;
  __locusCtx.openResponseModal = openResponseModal;
}
  app.installResponseModal = installResponseModal;
})(typeof globalThis !== "undefined" ? globalThis : this);
