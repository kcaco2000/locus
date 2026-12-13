/**
 * Page element inspector: hover to preview matched request/field, click to locate in panel.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});

  function installInspect(__locusCtx) {
    const isTop = __locusCtx.isTop;
    const state = __locusCtx.state;
    const columnViews = __locusCtx.columnViews;
    const rowHeaderViews = __locusCtx.rowHeaderViews;

    let signals = null;
    let rafId = 0;
    let lastPoint = null;
    let currentTarget = null;
    let lastInspectedEl = null;
    let bannerBound = false;

    function domDepth(el) {
      let d = 0;
      let n = el;
      while (n && n.nodeType === 1 && d < 64) {
        d++;
        n = n.parentElement;
      }
      return d;
    }

    function elementSummary(el) {
      if (!el || el.nodeType !== 1) return "";
      let s = (el.tagName || "").toLowerCase();
      if (el.id) s += "#" + el.id;
      const cls = typeof el.className === "string"
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2)
        : [];
      if (cls.length) s += "." + cls.join(".");
      return s.length > 48 ? s.slice(0, 47) + "…" : s;
    }

    function truncateText(text, max) {
      const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
      if (s.length <= max) return s;
      return s.slice(0, max - 1) + "…";
    }

    function inspectElementAt(x, y) {
      const sh = state.host && state.host.shadowRoot;
      const backdrop = sh && sh.querySelector(".inspect-backdrop");
      const prev = backdrop ? backdrop.style.pointerEvents : "";
      if (backdrop) backdrop.style.pointerEvents = "none";
      let el = null;
      try {
        const list = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [];
        for (let i = 0; i < list.length; i++) {
          if (list[i] && !__locusCtx.isOurNode(list[i])) {
            el = list[i];
            break;
          }
        }
        if (!el) {
          const single = document.elementFromPoint(x, y);
          if (single && !__locusCtx.isOurNode(single)) el = single;
        }
      } catch (_) {
        el = null;
      } finally {
        if (backdrop) backdrop.style.pointerEvents = prev;
      }
      return el;
    }

    function pickBestHit(hits) {
      if (!hits || !hits.length) return null;
      let best = hits[0];
      for (let i = 1; i < hits.length; i++) {
        const cur = hits[i];
        if (!!cur.numeric !== !!best.numeric) {
          if (cur.numeric) best = cur;
          continue;
        }
        if ((cur.score || 0) > (best.score || 0)) best = cur;
      }
      return best;
    }

    function findFieldHitForElement(el) {
      if (!el || el.nodeType !== 1) return null;
      const byEl = __locusCtx.fieldHitsByEl;
      const byLabel = __locusCtx.fieldHitsByLabel;
      let n = el;
      for (let depth = 0; n && n.nodeType === 1 && n !== document.body && n !== document.documentElement && depth < 6; depth++) {
        const exact = [];
        const byLbl = [];
        const elHits = byEl ? byEl.get(n) : null;
        if (elHits) {
          for (let i = 0; i < elHits.length; i++) {
            const h = elHits[i];
            if (h && h.el && h.el.isConnected && __locusCtx.currentFieldValue(h) !== null) exact.push(h);
          }
        }
        if (exact.length) return { hit: pickBestHit(exact), matchedVia: "element" };
        const labelHits = byLabel ? byLabel.get(n) : null;
        if (labelHits) {
          for (let i = 0; i < labelHits.length; i++) {
            const h = labelHits[i];
            if (h && h.el && h.el.isConnected && __locusCtx.currentFieldValue(h) !== null) byLbl.push(h);
          }
        }
        if (byLbl.length) return { hit: pickBestHit(byLbl), matchedVia: "label" };
        n = n.parentElement;
      }

      const th = el.closest && el.closest("th");
      if (th && !__locusCtx.isOurNode(th)) {
        for (const view of columnViews.values()) {
          if (!view || !view.heads) continue;
          for (const [headerEl, col] of view.heads) {
            if (headerEl === th || headerEl.contains(el)) {
              if (col) {
                const sample = col.byRow && col.byRow.values ? col.byRow.values().next().value : null;
                return {
                  hit: {
                    recordId: col.recordId,
                    path: col.path,
                    text: sample ? sample.text : "",
                    el: headerEl,
                    isColumn: true
                  },
                  matchedVia: "column"
                };
              }
            }
          }
        }
        for (const view of rowHeaderViews.values()) {
          const entry = view.headers && view.headers.get(th);
          if (entry && entry.hit) {
            return { hit: entry.hit, matchedVia: "row-header" };
          }
        }
      }

      // If user hovers a small wrapper (e.g. KPI card) that contains exactly one unique field hit, resolve to it.
      const elRect = el.getBoundingClientRect();
      const elArea = Math.max(1, elRect.width * elRect.height);
      const contained = [];
      for (let i = 0; i < state.fieldHits.length; i++) {
        const h = state.fieldHits[i];
        if (!h || !h.el || !h.el.isConnected) continue;
        if (!el.contains(h.el)) continue;
        if (__locusCtx.currentFieldValue(h) === null) continue;
        contained.push(h);
      }
      if (contained.length) {
        const uniqueKeys = new Set(contained.map(function (h) { return h.recordId + "|" + h.path; }));
        if (uniqueKeys.size === 1) {
          const best = pickBestHit(contained);
          const anchor = __locusCtx.fieldAnchor(best);
          const aRect = anchor.getBoundingClientRect();
          const aArea = Math.max(1, aRect.width * aRect.height);
          const textLen = (el.textContent || "").trim().length;
          if (elArea <= aArea * 12 && textLen <= 120) {
            return { hit: best, matchedVia: "container" };
          }
        }
      }

      return null;
    }

    function findRegionsContaining(el, preferredRecordId) {
      const regions = __locusCtx.allRegions();
      const hits = [];
      for (let i = 0; i < regions.length; i++) {
        const r = regions[i];
        const container = r.mapping && r.mapping.el;
        if (!container || !container.isConnected) continue;
        if (container === el || container.contains(el)) {
          const rect = container.getBoundingClientRect();
          if (rect.width < 2 && rect.height < 2) continue;
          hits.push({
            rec: r.rec,
            recIndex: r.recIndex,
            mapping: r.mapping,
            el: container,
            depth: domDepth(container),
            area: rect.width * rect.height
          });
        }
      }
      if (!hits.length) return { regionEl: null, items: [] };

      let candidates = hits;
      if (preferredRecordId) {
        const sameRec = hits.filter(function (h) { return h.rec.id === preferredRecordId; });
        if (sameRec.length) candidates = sameRec;
      }
      candidates.sort(function (a, b) {
        if (b.depth !== a.depth) return b.depth - a.depth;
        if (a.area !== b.area) return a.area - b.area;
        return ((b.mapping && b.mapping.confidence) || 0) - ((a.mapping && a.mapping.confidence) || 0);
      });
      const chosenEl = candidates[0].el;
      const items = hits.filter(function (h) { return h.el === chosenEl; }).sort(function (a, b) {
        const cb = (b.mapping && b.mapping.confidence) || 0;
        const ca = (a.mapping && a.mapping.confidence) || 0;
        if (cb !== ca) return cb - ca;
        return b.recIndex - a.recIndex;
      });
      return { regionEl: chosenEl, items: items };
    }

    function resolveInspectTarget(el) {
      if (!el || el.nodeType !== 1 || __locusCtx.isOurNode(el)) return null;
      const fieldFound = findFieldHitForElement(el);
      if (fieldFound && fieldFound.hit) {
        const hit = fieldFound.hit;
        const rec = __locusCtx.recordById(hit.recordId);
        if (rec) {
          const anchorEl = hit.isColumn
            ? hit.el
            : (hit.el && hit.el.isConnected ? __locusCtx.fieldAnchor(hit) : el);
          const reg = findRegionsContaining(anchorEl, rec.id);
          const records = [rec];
          for (let i = 0; i < reg.items.length; i++) {
            if (records.indexOf(reg.items[i].rec) === -1) records.push(reg.items[i].rec);
          }
          return {
            kind: "field",
            el: el,
            anchorEl: anchorEl,
            regionEl: reg.regionEl && reg.regionEl !== anchorEl ? reg.regionEl : null,
            fieldHit: hit,
            matchedVia: fieldFound.matchedVia,
            primaryRec: rec,
            records: records,
            mapping: state.mappings.get(rec.id) || null
          };
        }
      }

      const reg = findRegionsContaining(el, null);
      if (reg.regionEl && reg.items.length) {
        const primary = reg.items[0];
        const records = [];
        for (let i = 0; i < reg.items.length; i++) {
          if (records.indexOf(reg.items[i].rec) === -1) records.push(reg.items[i].rec);
        }
        return {
          kind: "region",
          el: el,
          anchorEl: el,
          regionEl: reg.regionEl,
          fieldHit: null,
          matchedVia: "region",
          primaryRec: primary.rec,
          records: records,
          mapping: primary.mapping
        };
      }

      return {
        kind: "none",
        el: el,
        anchorEl: el,
        regionEl: null,
        fieldHit: null,
        matchedVia: "none",
        primaryRec: null,
        records: [],
        mapping: null
      };
    }

    function setBoxRect(box, rect) {
      if (!box || !rect || (rect.width < 1 && rect.height < 1)) {
        if (box) box.hidden = true;
        return;
      }
      box.style.left = rect.left + "px";
      box.style.top = rect.top + "px";
      box.style.width = rect.width + "px";
      box.style.height = rect.height + "px";
      box.hidden = false;
    }

    function positionInspectTip(tip, clientX, clientY, anchorRect) {
      tip.style.left = "-9999px";
      tip.style.top = "0px";
      tip.hidden = false;
      const tipRect = tip.getBoundingClientRect();
      const pad = 10;
      const gap = 14;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let left = clientX + gap;
      let top = clientY + gap;

      if (left + tipRect.width > vw - pad) {
        left = clientX - tipRect.width - gap;
      }
      if (top + tipRect.height > vh - pad) {
        top = clientY - tipRect.height - gap;
      }
      if (anchorRect && top < 54 && anchorRect.bottom + gap + tipRect.height <= vh - pad) {
        top = Math.max(top, anchorRect.bottom + 8);
      }
      left = Math.max(pad, Math.min(left, vw - tipRect.width - pad));
      top = Math.max(pad, Math.min(top, vh - tipRect.height - pad));
      tip.style.left = Math.round(left) + "px";
      tip.style.top = Math.round(top) + "px";
    }

    function renderInspectTipHtml(target) {
      if (!target) return "";
      if (target.kind === "none" || !target.primaryRec) {
        const emptyMsg = state.records.length ? "未关联到已捕获请求" : "尚未捕获到页面请求";
        return (
          '<div class="itip-head">' +
            '<span class="itip-tag">' + __locusCtx.esc(elementSummary(target.el)) + "</span>" +
            '<span class="itip-badge muted">未匹配</span>' +
          "</div>" +
          '<div class="itip-meta">' + emptyMsg + "</div>"
        );
      }

      const rec = target.primaryRec;
      const method = rec.method || "GET";
      const sc = __locusCtx.statusClass(rec.status, rec.error);
      const statusText = rec.error && !rec.status ? "ERR" : String(rec.status || "—");
      const durText = __locusCtx.formatDuration(rec.duration);
      const shownUrl = __locusCtx.displayUrl(rec.url || "");
      const extraCount = target.records.length > 1 ? " · +" + (target.records.length - 1) + " 个请求" : "";

      if (target.kind === "field" && target.fieldHit) {
        const hit = target.fieldHit;
        const valText = hit.text != null && hit.text !== "" ? truncateText(hit.text, 56) : "";
        const badgeText = hit.isColumn ? "列头字段" : "字段命中";
        return (
          '<div class="itip-head">' +
            '<span class="chip ' + __locusCtx.esc(method.toLowerCase()) + '">' + __locusCtx.esc(method) + "</span>" +
            '<span class="chip ' + sc + '">' + __locusCtx.esc(statusText) + "</span>" +
            '<span class="itip-dur">' + __locusCtx.esc(durText) + "</span>" +
            '<span class="itip-badge field">' + badgeText + "</span>" +
          "</div>" +
          '<div class="itip-field">' +
            '<span class="itip-path">' + __locusCtx.esc(hit.path) + "</span>" +
            (valText ? '<span class="itip-val">= ' + __locusCtx.esc(JSON.stringify(valText)) + "</span>" : "") +
          "</div>" +
          '<div class="itip-url">' + __locusCtx.esc(truncateText(shownUrl, 80)) + "</div>" +
          '<div class="itip-foot">点击定位到接口与字段' + __locusCtx.esc(extraCount) + "</div>"
        );
      }

      const m = target.mapping;
      const reason = m && m.reason === "data" ? "数据匹配" : m && m.reason === "timing" ? "时序关联" : "区域匹配";
      const conf = m && m.confidence ? " · 置信度 " + Math.round(m.confidence * 100) + "%" : "";
      const samplePaths = __locusCtx.fieldPathsFor(rec.id).slice(0, 3);
      return (
        '<div class="itip-head">' +
          '<span class="chip ' + __locusCtx.esc(method.toLowerCase()) + '">' + __locusCtx.esc(method) + "</span>" +
          '<span class="chip ' + sc + '">' + __locusCtx.esc(statusText) + "</span>" +
          '<span class="itip-dur">' + __locusCtx.esc(durText) + "</span>" +
          '<span class="itip-badge region">区域命中</span>' +
        "</div>" +
        '<div class="itip-url">' + __locusCtx.esc(truncateText(shownUrl, 80)) + "</div>" +
        '<div class="itip-meta">' + reason + conf + __locusCtx.esc(extraCount) + "</div>" +
        (samplePaths.length ? '<div class="itip-meta">字段 ' + __locusCtx.esc(samplePaths.join("、")) + "</div>" : "") +
        '<div class="itip-foot">点击查看接口详情</div>'
      );
    }

    function clearInspectVisuals() {
      currentTarget = null;
      lastInspectedEl = null;
      const sh = state.host && state.host.shadowRoot;
      if (!sh) return;
      const regBox = sh.querySelector(".inspect-region");
      const box = sh.querySelector(".inspect-box");
      const tip = sh.querySelector(".inspect-tip");
      if (regBox) regBox.hidden = true;
      if (box) box.hidden = true;
      if (tip) tip.hidden = true;
    }

    function renderInspectAt(clientX, clientY) {
      if (!state.inspectOn || !isTop) return;
      const sh = __locusCtx.shadow();
      const regBox = sh.querySelector(".inspect-region");
      const box = sh.querySelector(".inspect-box");
      const tip = sh.querySelector(".inspect-tip");
      if (!box || !tip) return;

      const el = inspectElementAt(clientX, clientY);
      if (!el) {
        clearInspectVisuals();
        return;
      }
      const sameEl = el === lastInspectedEl && currentTarget && currentTarget.el === el;
      const target = sameEl ? currentTarget : resolveInspectTarget(el);
      currentTarget = target;
      lastInspectedEl = el;
      if (!target) {
        clearInspectVisuals();
        return;
      }

      const color = target.primaryRec ? __locusCtx.colorFor(target.primaryRec.id) : "";
      if (target.regionEl && target.regionEl.isConnected) {
        if (regBox) {
          if (color) regBox.style.setProperty("--ic", color);
          else regBox.style.removeProperty("--ic");
          regBox.className = "inspect-region" + (target.kind === "region" ? " active" : "");
          setBoxRect(regBox, target.regionEl.getBoundingClientRect());
        }
      } else if (regBox) {
        regBox.hidden = true;
      }

      const mainEl = (target.kind === "region" && target.regionEl && target.anchorEl === target.regionEl)
        ? target.regionEl
        : target.anchorEl;
      const mainRect = mainEl && mainEl.isConnected ? mainEl.getBoundingClientRect() : null;
      if (color) box.style.setProperty("--ic", color);
      else box.style.removeProperty("--ic");
      box.className = "inspect-box kind-" + target.kind;
      setBoxRect(box, mainRect);

      if (!sameEl || tip.hidden) {
        tip.innerHTML = renderInspectTipHtml(target);
      }
      positionInspectTip(tip, clientX, clientY, mainRect);
    }

    function scheduleInspectRender() {
      if (rafId || !lastPoint) return;
      rafId = requestAnimationFrame(function () {
        rafId = 0;
        if (!state.inspectOn || !lastPoint) return;
        renderInspectAt(lastPoint.x, lastPoint.y);
      });
    }

    function ensureRecordVisibleInFilters(rec) {
      if (!rec) return false;
      const visible = __locusCtx.filteredRecords();
      if (visible.some(function (r) { return r.id === rec.id; })) return false;

      let changed = false;
      if (state.filters.method && state.filters.method !== rec.method) {
        state.filters.method = "";
        changed = true;
      }
      if (state.filters.status) {
        const sc = __locusCtx.statusClass(rec.status, rec.error);
        const s = state.filters.status;
        const ok = (s === "2xx" && sc === "s2") ||
          (s === "3xx" && sc === "s3") ||
          (s === "4xx" && sc === "s4") ||
          (s === "5xx" && sc === "s5") ||
          (s === "fail" && (sc === "fail" || sc === "s4" || sc === "s5"));
        if (!ok) {
          state.filters.status = "";
          changed = true;
        }
      }
      if (__locusCtx.minDurationMs() > 0 && !__locusCtx.passesDuration(rec)) {
        __locusCtx.setMinDuration(0);
        changed = true;
      }
      if (state.filters.q) {
        const after = __locusCtx.filteredRecords();
        if (!after.some(function (r) { return r.id === rec.id; })) {
          state.filters.q = "";
          changed = true;
        }
      }
      return changed;
    }

    function pickInspectAt(clientX, clientY) {
      const el = inspectElementAt(clientX, clientY);
      const target = el ? resolveInspectTarget(el) : currentTarget;
      if (!target || !target.primaryRec) {
        __locusCtx.toast(state.records.length ? "该元素未关联到已捕获请求" : "尚未捕获到页面请求");
        return;
      }

      const rec = target.primaryRec;
      const hit = target.fieldHit;
      setInspect(false, { restorePanel: false });

      const clearedFilter = ensureRecordVisibleInFilters(rec);
      if (hit && hit.path) {
        state.inspectedField = {
          recordId: rec.id,
          path: hit.path,
          text: hit.text == null ? "" : String(hit.text)
        };
        state.collapsedSections.delete("field-paths");
        state.collapsedSections.delete("response-body");
      } else {
        state.inspectedField = null;
      }

      __locusCtx.selectRequest(rec.id, false, { keepInspected: true });
      if (__locusCtx.focusInspectedInPanel) {
        __locusCtx.focusInspectedInPanel();
      }
      if (clearedFilter) {
        __locusCtx.toast("已重置筛选并定位到目标请求");
      } else if (hit && hit.path) {
        __locusCtx.toast("已定位字段 " + hit.path);
      } else {
        __locusCtx.toast("已定位到对应请求");
      }
    }

    function isInspectBannerEvent(e) {
      return __locusCtx.pathHasClass(e, "inspect-banner");
    }

    function bindBannerOnce() {
      if (bannerBound || !isTop) return;
      const sh = __locusCtx.shadow();
      const banner = sh.querySelector(".inspect-banner");
      if (!banner) return;
      bannerBound = true;
      banner.addEventListener("click", function (e) {
        const btn = e.target && e.target.closest && e.target.closest("[data-act=exit-inspect]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        setInspect(false, { restorePanel: true });
      });
    }

    function attachInspectListeners() {
      if (signals) return;
      signals = new AbortController();
      const sig = signals.signal;

      document.addEventListener("pointermove", function (e) {
        if (!state.inspectOn) return;
        if (isInspectBannerEvent(e)) {
          clearInspectVisuals();
          return;
        }
        lastPoint = { x: e.clientX, y: e.clientY };
        scheduleInspectRender();
      }, { capture: true, passive: true, signal: sig });

      const blockTypes = ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick", "auxclick"];
      for (let i = 0; i < blockTypes.length; i++) {
        document.addEventListener(blockTypes[i], function (e) {
          if (!state.inspectOn || isInspectBannerEvent(e)) return;
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }, { capture: true, signal: sig });
      }

      document.addEventListener("click", function (e) {
        if (!state.inspectOn || isInspectBannerEvent(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (e.button !== 0) return;
        pickInspectAt(e.clientX, e.clientY);
      }, { capture: true, signal: sig });

      document.addEventListener("contextmenu", function (e) {
        if (!state.inspectOn) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setInspect(false, { restorePanel: true });
      }, { capture: true, signal: sig });

      document.addEventListener("keydown", function (e) {
        if (!state.inspectOn) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          setInspect(false, { restorePanel: true });
        }
      }, { capture: true, signal: sig });

      window.addEventListener("scroll", function () {
        if (!state.inspectOn || !lastPoint) return;
        scheduleInspectRender();
      }, { capture: true, passive: true, signal: sig });

      window.addEventListener("resize", function () {
        if (!state.inspectOn || !lastPoint) return;
        scheduleInspectRender();
      }, { capture: true, passive: true, signal: sig });

      window.addEventListener("blur", function () {
        if (state.inspectOn) clearInspectVisuals();
      }, { signal: sig });
    }

    function detachInspectListeners() {
      if (signals) {
        signals.abort();
        signals = null;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastPoint = null;
    }

    function syncInspectControl(panel) {
      if (!panel) return;
      const btn = panel.querySelector("[data-act=inspect]");
      if (!btn) return;
      btn.classList.toggle("on", !!state.inspectOn);
      btn.setAttribute("aria-pressed", state.inspectOn ? "true" : "false");
      const tip = state.inspectOn ? "退出检查 (Esc)" : "检查元素";
      btn.setAttribute("data-tip", tip);
      btn.setAttribute("aria-label", tip);
    }

    function setInspect(on, opts) {
      const next = !!on;
      const restorePanel = !!(opts && opts.restorePanel);
      if (next === state.inspectOn) return;
      state.inspectOn = next;

      if (!isTop) {
        __locusCtx.updateDebug();
        return;
      }

      __locusCtx.ensureHost();
      bindBannerOnce();
      const sh = __locusCtx.shadow();
      const backdrop = sh.querySelector(".inspect-backdrop");
      const layer = sh.querySelector(".inspect-layer");
      const banner = sh.querySelector(".inspect-banner");

      if (next) {
        state.ctxOpenedAt = 0;
        __locusCtx.hideCtx(true);
        __locusCtx.hideTooltip();
        __locusCtx.hideHint();
        __locusCtx.closeFieldCard();
        __locusCtx.closeColumn();
        __locusCtx.closeResponseModal(false);
        __locusCtx.setFieldMenuOpen(false);
        __locusCtx.setAnnotateMenuOpen(false);

        state.inspectRestorePanel = !!state.panelOpen;
        if (state.panelOpen) {
          state.panelOpen = false;
          const panel = sh.querySelector(".panel");
          if (panel) panel.hidden = true;
        }

        if (backdrop) backdrop.hidden = false;
        if (layer) layer.hidden = false;
        if (banner) banner.hidden = false;
        clearInspectVisuals();
        attachInspectListeners();
      } else {
        detachInspectListeners();
        clearInspectVisuals();
        if (backdrop) backdrop.hidden = true;
        if (layer) layer.hidden = true;
        if (banner) banner.hidden = true;

        const shouldRestore = restorePanel && state.inspectRestorePanel;
        state.inspectRestorePanel = false;
        if (shouldRestore) {
          __locusCtx.setPanel(true);
        } else if (state.panelOpen) {
          __locusCtx.renderPanel(false);
        }
      }

      const panel = sh.querySelector(".panel");
      syncInspectControl(panel);
      __locusCtx.syncUi();
      __locusCtx.updateDebug();
    }

    function resetInspectBannerBound() {
      bannerBound = false;
    }

    __locusCtx.resolveInspectTarget = resolveInspectTarget;
    __locusCtx.ensureRecordVisibleInFilters = ensureRecordVisibleInFilters;
    __locusCtx.resetInspectBannerBound = resetInspectBannerBound;
    __locusCtx.syncInspectControl = syncInspectControl;
    __locusCtx.setInspect = setInspect;
  }

  app.installInspect = installInspect;
})(typeof globalThis !== "undefined" ? globalThis : this);
