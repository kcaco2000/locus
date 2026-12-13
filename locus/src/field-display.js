/**
 * Column labels, row headers, and field cards.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installFieldDisplay(__locusCtx) {
  const MAX_SCAN_NODES = __locusCtx.MAX_SCAN_NODES;
  const state = __locusCtx.state;
  const displayHits = __locusCtx.displayHits;
  const columnViews = __locusCtx.columnViews;
  const rowHeaderViews = __locusCtx.rowHeaderViews;
  const detailViews = __locusCtx.detailViews;
  const headerPads = __locusCtx.headerPads;
  const LABEL_H = __locusCtx.LABEL_H;
  const LABEL_PAD = __locusCtx.LABEL_PAD;
function fieldPathsFor(id) {
    const nums = [];
    const rest = [];
    for (let i = 0; i < state.fieldHits.length; i++) {
      const h = state.fieldHits[i];
      if (h.recordId !== id) continue;
      if (h.numeric && nums.indexOf(h.path) === -1) nums.push(h.path);
      else if (!h.numeric && rest.indexOf(h.path) === -1) rest.push(h.path);
    }
    return nums.concat(rest).slice(0, 8);
  }

function findFieldHit(el) {
    let n = el;
    let textHit = null;
    const byEl = __locusCtx.fieldHitsByEl;
    for (let depth = 0; n && n.nodeType === 1 && depth < 5; depth++) {
      const list = byEl ? byEl.get(n) : null;
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const h = list[i];
          if (h.numeric) return h;
          if (!textHit) textHit = h;
        }
      }
      n = n.parentElement;
    }
    return textHit;
  }

function viewportRect() {
    const root = document.compatMode === "BackCompat" ? document.body : document.documentElement;
    if (!root) return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    return new DOMRect(0, 0, root.clientWidth, root.clientHeight);
  }

function rectsIntersect(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

function currentFieldValue(hit) {
    if (!hit.el || !hit.el.isConnected) return null;
    if (hit.matchedRating != null) {
      const rating = __locusCtx.readRatingValue(hit.el);
      return rating && Math.abs(rating.value - hit.matchedRating) <= 1e-6 ? hit.text : null;
    }
    if (hit.control) {
      const ctrl = __locusCtx.readControlValue(hit.el);
      return ctrl && ctrl.text === hit.matchedText ? hit.text : null;
    }
    if (hit.inline) {
      const cell = __locusCtx.cellParts(hit.el);
      return cell.text === hit.matchedText ? hit.text : null;
    }
    if (hit.composite) return __locusCtx.compositeNumber(hit.el) === hit.matchedText ? hit.text : null;
    if (hit.node) {
      const text = hit.node.nodeValue.replace(/\s+/g, " ").trim();
      return hit.node.parentElement === hit.el && text === hit.matchedText ? hit.text : null;
    }
    const cell = __locusCtx.cellParts(hit.el);
    return cell.text === hit.matchedText && cell.title === hit.matchedTitle ? (cell.text || cell.title) : null;
  }

function fieldAnchor(hit) {
    const cell = hit.el.closest("td, [role=cell], [role=gridcell]");
    if (cell && (!hit.labelEl || !cell.contains(hit.labelEl))) return cell;
    return hit.el;
  }

function fieldPageElementAt(x, y) {
    return document.elementsFromPoint(x, y).find(function (el) { return !__locusCtx.isOurNode(el); });
  }

function indexTableCells(rows) {
    const cells = new Map();
    let blockedUntil = [];
    let section = null;
    let scanned = 0;
    for (let row = 0; row < rows.length && scanned < MAX_SCAN_NODES; row++) {
      if (rows[row].parentElement !== section) {
        section = rows[row].parentElement;
        blockedUntil = [];
      }
      let column = 0;
      for (const cell of rows[row].cells) {
        if (scanned++ >= MAX_SCAN_NODES) break;
        while (blockedUntil[column] > row) column++;
        if (cell.colSpan === 1) cells.set(cell, { column, row });
        const endRow = cell.rowSpan ? row + cell.rowSpan : Infinity;
        for (let i = column; i < column + cell.colSpan; i++) blockedUntil[i] = endRow;
        column += cell.colSpan;
      }
    }
    return cells;
  }

function tableHeaders(table) {
    const rows = table?.tHead?.rows;
    const first = table?.rows[0];
    const headerRows = rows || (first?.cells.length && Array.from(first.cells).every(function (cell) {
      return cell.tagName === "TH" && cell.scope !== "row";
    }) ? [first] : []);
    const headers = new Map();
    for (const [cell, slot] of indexTableCells(headerRows)) {
      if (cell.scope !== "row" && cell.tagName === "TH") headers.set(slot.column, cell);
    }
    return headers;
  }

function bodyRows(table) {
    return Array.from(table.rows).slice(0, MAX_SCAN_NODES).filter(function (row) {
      return Array.from(row.cells).some(function (cell) { return cell.tagName === "TD"; });
    });
  }

function columnPath(path) {
    return path.replace(/\[\d+\]/g, "[]");
  }

function headerTextRect(header, cache) {
    if (cache && cache.has(header)) return cache.get(header);
    let result = null;
    try {
      const walker = document.createTreeWalker(header, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      });
      const nodes = [];
      let t;
      while ((t = walker.nextNode()) && nodes.length < 8) nodes.push(t);
      if (!nodes.length) {
        result = header.getBoundingClientRect();
      } else if (nodes.length === 1) {
        const text = nodes[0];
        const range = document.createRange();
        range.selectNodeContents(text);
        const box = range.getBoundingClientRect();
        if (!(box.width || box.height)) {
          result = header.getBoundingClientRect();
        } else {
          const parent = text.parentElement || header;
          const style = getComputedStyle(parent);
          const fontSize = parseFloat(style.fontSize) || 14;
          let width = box.width;
          try {
            const canvas = headerTextRect.canvas || (headerTextRect.canvas = document.createElement("canvas"));
            const ctx = canvas.getContext("2d");
            ctx.font = style.font;
            width = ctx.measureText(text.nodeValue.replace(/\s+/g, " ").trim()).width;
          } catch (_) {}
          const glyphHeight = Math.min(box.height, fontSize * 1.35);
          const mid = (box.top + box.bottom) / 2;
          result = new DOMRect(box.left, mid - glyphHeight / 2, Math.min(box.width, width), glyphHeight);
        }
      } else {
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (let i = 0; i < nodes.length; i++) {
          const range = document.createRange();
          range.selectNodeContents(nodes[i]);
          const b = range.getBoundingClientRect();
          if (!(b.width || b.height)) continue;
          if (b.left < left) left = b.left;
          if (b.top < top) top = b.top;
          if (b.right > right) right = b.right;
          if (b.bottom > bottom) bottom = b.bottom;
        }
        result = (left < right && top < bottom)
          ? new DOMRect(left, top, right - left, bottom - top)
          : header.getBoundingClientRect();
      }
    } catch (_) {
      result = header.getBoundingClientRect();
    }
    if (cache) cache.set(header, result);
    return result;
  }

function refreshRowHeaders() {
    rowHeaderViews.clear();
    const byTable = new Map();
    for (const [cell, hit] of displayHits) {
      if (currentFieldValue(hit) === null) continue;
      const table = cell.closest("table");
      if (!table || (table.closest && table.closest(".el-table__fixed, .el-table__fixed-right, .el-table"))) continue;
      if (table.tHead && tableHeaders(table).size) continue;
      let header = null;
      if (hit.labelEl && hit.labelEl.isConnected && table.contains(hit.labelEl) && hit.labelEl !== cell) {
        header = hit.labelEl;
      } else if (cell.tagName === "TD") {
        const row = cell.parentElement;
        if (!row) continue;
        const cells = Array.from(row.cells || []);
        const idx = cells.indexOf(cell);
        for (let c = idx - 1; c >= 0; c--) {
          if (cells[c].tagName === "TH" && cells[c].scope !== "col") { header = cells[c]; break; }
          if (cells[c].tagName === "TD") break;
        }
        if (!header) {
          header = cells.find(function (item) {
            return item.tagName === "TH" && item !== cell && item.scope !== "col";
          }) || null;
        }
      }
      if (!header) continue;
      if (!byTable.has(table)) byTable.set(table, new Map());
      const headers = byTable.get(table);
      const prev = headers.get(header);
      if (!prev || hit.score > prev.hit.score) {
        headers.set(header, {
          path: hit.path,
          recordId: hit.recordId,
          cell: cell,
          hit: hit,
          byRow: new Map([[0, hit]])
        });
      }
    }
    for (const [table, headers] of byTable) {
      if (!headers.size) continue;
      rowHeaderViews.set(table, { root: table, headers: headers });
    }
  }

function refreshDetailViews() {
    detailViews.clear();
    const tableRoots = new Set();
    for (const view of new Set(columnViews.values())) tableRoots.add(view.root);
    for (const view of rowHeaderViews.values()) tableRoots.add(view.root);

    const byRoot = new Map();
    for (const [anchor, hit] of displayHits) {
      if (currentFieldValue(hit) === null) continue;
      if (!hit.sectionEl || !hit.sectionEl.isConnected) continue;
      let inTable = false;
      for (const root of tableRoots) {
        if (root === anchor || (root.contains && root.contains(anchor))) { inTable = true; break; }
      }
      if (inTable) continue;
      const labelAnchor = (hit.labelEl && hit.labelEl.isConnected) ? hit.labelEl : anchor;
      if (!byRoot.has(hit.sectionEl)) byRoot.set(hit.sectionEl, new Map());
      const entries = byRoot.get(hit.sectionEl);
      const prev = entries.get(labelAnchor);
      if (!prev || hit.score > prev.hit.score) {
        entries.set(labelAnchor, {
          path: hit.path,
          recordId: hit.recordId,
          cell: anchor,
          labelEl: (hit.labelEl && hit.labelEl.isConnected) ? hit.labelEl : null,
          inline: !!hit.inline,
          hit: hit,
          byRow: new Map([[0, hit]])
        });
      }
    }
    for (const [root, entries] of byRoot) {
      if (!entries.size) continue;
      detailViews.set(root, { root: root, entries: entries });
    }
  }

function refreshColumns() {
    columnViews.clear();
    refreshRowHeaders();
    const candidates = new Map();
    for (const [cell, hit] of displayHits) {
      if (cell.tagName !== "TD" || cell.colSpan !== 1 || currentFieldValue(hit) === null) continue;
      const table = cell.closest("table");
      if (!table || table.closest(".el-table__fixed, .el-table__fixed-right")) continue;
      if (!candidates.has(table)) candidates.set(table, []);
      candidates.get(table).push([cell, hit]);
    }

    for (const [table, hits] of candidates) {
      const bodyWrapper = table.closest(".el-table__body-wrapper");
      const wrapper = bodyWrapper?.querySelector("table") === table ? bodyWrapper.closest(".el-table") : null;
      const headerTable = wrapper?.querySelector(".el-table__header-wrapper table") || table;
      const heads = tableHeaders(headerTable);
      if (!heads.size) continue;

      const rows = bodyRows(table);
      const slots = indexTableCells(rows);
      const groups = new Map();
      for (const [cell, hit] of hits) {
        const slot = slots.get(cell);
        if (!slot || !heads.has(slot.column)) continue;
        const path = columnPath(hit.path);
        const key = JSON.stringify([hit.recordId, path]);
        if (!groups.has(slot.column)) groups.set(slot.column, new Map());
        const alternatives = groups.get(slot.column);
        if (!alternatives.has(key)) alternatives.set(key, { path, recordId: hit.recordId, byRow: new Map(), cell });
        alternatives.get(key).byRow.set(slot.row, hit);
      }

      const columns = new Map();
      for (const [index, alternatives] of groups) {
        const options = Array.from(alternatives.values()).sort(function (a, b) { return b.byRow.size - a.byRow.size; });
        const total = options.reduce(function (sum, option) { return sum + option.byRow.size; }, 0);
        if (options[0].byRow.size > total / 2) columns.set(index, options[0]);
      }
      if (!columns.size) continue;

      const root = wrapper || table;
      const fixedPanels = wrapper?.querySelectorAll(":scope > .el-table__fixed, :scope > .el-table__fixed-right") || [];
      const view = { root, table, rows, slots, fixedPanels, heads: new Map(), body: new Map() };
      for (const [index, column] of columns) {
        view.heads.set(heads.get(index), column);
        view.body.set(index, column);
      }
      if (headerTable !== table) columnViews.set(headerTable, view);
      columnViews.set(table, view);

      if (!wrapper) continue;
      const headerNames = new Map();
      for (const [index, header] of heads) {
        const title = __locusCtx.cellParts(header).text;
        if (title) headerNames.set(title, headerNames.has(title) ? null : columns.get(index));
      }
      for (const fixed of fixedPanels) {
        const fixedHeader = fixed.querySelector("table:has(thead)");
        const fixedBody = fixed.querySelector("table:has(tbody)");
        if (!fixedHeader || !fixedBody) continue;
        const fixedRows = bodyRows(fixedBody);
        const fixedView = {
          root, table: fixedBody, rows: fixedRows, slots: indexTableCells(fixedRows),
          fixedPanels: [], heads: new Map(), body: new Map()
        };
        for (const [index, header] of tableHeaders(fixedHeader)) {
          const column = headerNames.get(__locusCtx.cellParts(header).text);
          if (!column) continue;
          fixedView.heads.set(header, column);
          fixedView.body.set(index, column);
        }
        if (fixedView.heads.size) {
          columnViews.set(fixedHeader, fixedView);
          columnViews.set(fixedBody, fixedView);
        }
      }
    }

    refreshDetailViews();

    if (__locusCtx.activeColumn) {
      const match = __locusCtx.activeColumn.anchor.isConnected && columnAt(__locusCtx.activeColumn.anchor);
      // Background rematching must not cancel a user's pending pointer leave.
      if (match && !__locusCtx.columnLeaveTimer) showColumn(__locusCtx.activeColumn.anchor, match);
      else if (!match) closeColumn();
    }
    reserveHeaderRoom();
    scheduleColumns();
  }

function leafName(path) {
    return __locusCtx.leafName(path);
  }

function restoreHeaderPad(header) {
    const saved = headerPads.get(header);
    if (!saved) return;
    headerPads.delete(header);
    if (!header.isConnected) return;
    header.style.height = saved.height;
    header.style.minHeight = saved.minHeight;
    header.style.paddingBottom = saved.paddingBottom;
    header.style.boxSizing = saved.boxSizing;
  }

function restoreHeaderPads(keep) {
    let changed = false;
    for (const header of [...headerPads.keys()]) {
      if (keep && keep.has(header)) continue;
      restoreHeaderPad(header);
      changed = true;
    }
    return changed;
  }

function ensureHeaderPad(header) {
    if (!header || !header.isConnected || headerPads.has(header)) return false;
    const computed = getComputedStyle(header);
    const currentPad = parseFloat(computed.paddingBottom) || 0;
    const currentHeight = header.getBoundingClientRect().height;
    headerPads.set(header, {
      height: header.style.height,
      minHeight: header.style.minHeight,
      paddingBottom: header.style.paddingBottom,
      boxSizing: header.style.boxSizing
    });
    header.style.boxSizing = "border-box";
    header.style.height = "auto";
    header.style.paddingBottom = (currentPad + LABEL_PAD) + "px";
    header.style.minHeight = (currentHeight + LABEL_PAD) + "px";
    return true;
  }

function labelFitsBeside(header, path, textCache) {
    const text = headerTextRect(header, textCache);
    const cell = header.getBoundingClientRect();
    const room = cell.right - 4 - (text.right + 6);
    const needed = Math.min(cell.width - 8, leafName(path).length * 6.8 + 10);
    return room >= Math.max(28, Math.min(needed, 72));
  }

function reserveHeaderRoom() {
    const keep = new Set();
    let added = false;
    for (const view of new Set(columnViews.values())) {
      for (const header of view.heads.keys()) {
        added = ensureHeaderPad(header) || added;
        keep.add(header);
      }
    }
    for (const view of rowHeaderViews.values()) {
      for (const [header, column] of view.headers) {
        if (header.tagName !== "TH" && header.tagName !== "TD") continue;
        if (labelFitsBeside(header, column.path)) continue;
        added = ensureHeaderPad(header) || added;
        keep.add(header);
      }
    }
    const removed = restoreHeaderPads(keep);
    if (added || removed) {
      if (state.annotateOn) __locusCtx.renderOverlays();
      scheduleColumns();
    }
    __locusCtx.syncRegionObservers();
  }

function intersectRects(a, b) {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    return new DOMRect(left, top, Math.max(0, Math.min(a.right, b.right) - left),
      Math.max(0, Math.min(a.bottom, b.bottom) - top));
  }

function fieldClip(el, viewport) {
    let clip = viewport;
    for (let parent = el.parentElement; parent && parent !== document.body && parent !== document.documentElement;
      parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      const clipX = style.overflowX !== "visible";
      const clipY = style.overflowY !== "visible";
      if (!clipX && !clipY) continue;
      const rect = parent.getBoundingClientRect();
      clip = intersectRects(clip, new DOMRect(clipX ? rect.left + parent.clientLeft : clip.left,
        clipY ? rect.top + parent.clientTop : clip.top, clipX ? parent.clientWidth : clip.width,
        clipY ? parent.clientHeight : clip.height));
    }
    return clip;
  }

function putFieldRect(el, rect) {
    Object.assign(el.style, {
      left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px"
    });
  }

function columnClip(view, el, viewport) {
    const clip = fieldClip(el, viewport);
    let left = clip.left;
    let right = clip.right;
    for (const fixed of view.fixedPanels) {
      const rect = fixed.getBoundingClientRect();
      if (!rectsIntersect(rect, clip)) continue;
      if (fixed.classList.contains("el-table__fixed-right")) right = Math.min(right, rect.left);
      else left = Math.max(left, rect.right);
    }
    return new DOMRect(left, clip.top, Math.max(0, right - left), clip.height);
  }

function sourceHeaderVisible(path, cloneHeader) {
    for (const view of new Set(columnViews.values())) {
      if (!view.fixedPanels || !view.fixedPanels.length) continue;
      for (const [header, column] of view.heads) {
        if (header === cloneHeader || column.path !== path) continue;
        if (!headerCovered(header, view.fixedPanels)) return true;
      }
    }
    return false;
  }

function headerCovered(header, fixedPanels) {
    const rect = header.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + Math.min(10, rect.height / 3);
    const target = fieldPageElementAt(x, y);
    if (!target || !header.contains(target)) return true;
    for (let i = 0; i < fixedPanels.length; i++) {
      const panel = fixedPanels[i].getBoundingClientRect();
      if (x >= panel.left && x <= panel.right && y >= panel.top && y <= panel.bottom) return true;
    }
    return false;
  }

function appendFieldLabel(fragment, header, path, selected, place) {
    const text = headerTextRect(header, place.textCache);
    const cell = header.getBoundingClientRect();
    const table = place.table ? place.table.getBoundingClientRect() : null;
    const leaf = leafName(path);
    let left = text.left;
    let top = cell.bottom - LABEL_H - 2;
    let width = Math.max(12, cell.right - 2 - left);
    if (place.beside) {
      const room = cell.right - 4 - (text.right + 6);
      width = Math.max(12, Math.min(room, leaf.length * 6.8 + 10));
      left = text.right + 6;
      top = text.top + Math.max(0, (text.height - LABEL_H) / 2);
    } else {
      left = Math.max(cell.left + 2, Math.min(text.left, cell.right - 16));
      width = Math.max(12, cell.right - 2 - left);
      top = Math.max(text.bottom + 1, cell.bottom - LABEL_H - 2);
    }
    if (table) {
      if (left < table.left + 1) left = table.left + 1;
      if (left + width > table.right - 1) width = Math.max(12, table.right - 1 - left);
      if (top < table.top) top = table.top;
      if (top + LABEL_H > table.bottom - 1) top = Math.max(table.top, table.bottom - LABEL_H - 1);
    }
    if (left < cell.left + 1) left = cell.left + 1;
    if (left + width > cell.right - 1) width = Math.max(8, cell.right - 1 - left);
    const box = new DOMRect(left, top, width, LABEL_H);
    if (place.placed) {
      for (let i = 0; i < place.placed.length; i++) {
        const prev = place.placed[i];
        const overlapW = Math.min(box.right, prev.right) - Math.max(box.left, prev.left);
        const overlapH = Math.min(box.bottom, prev.bottom) - Math.max(box.top, prev.top);
        if (overlapW > 1 && overlapH > 1) return null;
      }
      place.placed.push(box);
    }
    const label = document.createElement("span");
    label.className = "field-column-label" + (selected ? " active" : "");
    label.dataset.path = path;
    label.textContent = leaf;
    label.title = path;
    label._header = header;
    label.style.left = left + "px";
    label.style.top = top + "px";
    label.style.width = width + "px";
    fragment.append(label);
  }

function rectsOverlapTight(a, b) {
    const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return overlapW > 1 && overlapH > 1;
  }

function detailContentRect(el, hit, textCache) {
    if (!el || !el.isConnected) return new DOMRect(0, 0, 0, 0);
    if (hit && (hit.matchedRating != null || hit.control)) return el.getBoundingClientRect();
    return headerTextRect(el, textCache);
  }

function collectDetailObstacles(view, textCache) {
    const list = [];
    for (const entry of view.entries.values()) {
      if (entry.labelEl && !entry.inline && entry.labelEl.isConnected) {
        const lr = headerTextRect(entry.labelEl, textCache);
        if (lr.width > 1 && lr.height > 1) list.push(lr);
      }
      if (entry.cell && entry.cell.isConnected) {
        const vr = detailContentRect(entry.cell, entry.hit, textCache);
        if (vr.width > 1 && vr.height > 1) list.push(vr);
      }
    }
    if (view.root && view.root.isConnected) {
      try {
        const walker = document.createTreeWalker(view.root, NodeFilter.SHOW_TEXT, {
          acceptNode: function (node) {
            const p = node.parentElement;
            if (!p || __locusCtx.SKIP_TAGS.has(p.tagName) || __locusCtx.isOurNode(p)) return NodeFilter.FILTER_REJECT;
            if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });
        let count = 0;
        let tn;
        while ((tn = walker.nextNode()) && count < 120) {
          count++;
          const p = tn.parentElement;
          if (!p || !__locusCtx.isVisible(p)) continue;
          const range = document.createRange();
          range.selectNodeContents(tn);
          const r = range.getBoundingClientRect();
          if (r.width > 1 && r.height > 1) list.push(r);
        }
      } catch (_) {}
      if (view.root.querySelectorAll) {
        const extras = view.root.querySelectorAll("img, input, textarea, select, h1, h2, h3, h4, h5, h6");
        for (let i = 0; i < extras.length && i < 30; i++) {
          if (!__locusCtx.isVisible(extras[i])) continue;
          const r = extras[i].getBoundingClientRect();
          if (r.width > 1 && r.height > 1) list.push(r);
        }
      }
    }
    return list;
  }

function appendDetailFieldLabel(fragment, labelAnchor, entry, selected, ctx) {
    const leaf = leafName(entry.path);
    if (!leaf) return null;
    const wantW = Math.max(24, Math.min(136, Math.ceil(leaf.length * 6.8 + 10)));
    const minW = Math.min(wantW, 32);
    const clip = ctx.clip;
    const rootRect = intersectRects(ctx.rootRect, clip);
    if (rootRect.width < 24 || rootRect.height < LABEL_H) return null;

    const valRect = entry.cell.getBoundingClientRect();
    const valText = detailContentRect(entry.cell, entry.hit, ctx.textCache);
    const hasLabel = !!(entry.labelEl && !entry.inline && entry.labelEl.isConnected);
    const lblRect = hasLabel ? entry.labelEl.getBoundingClientRect() : null;
    const lblText = hasLabel ? headerTextRect(entry.labelEl, ctx.textCache) : null;

    function fitBox(left, top, maxRight) {
      const lo = Math.max(clip.left + 1, rootRect.left + 1);
      const hi = Math.min(clip.right - 1, rootRect.right - 1, maxRight);
      if (left < lo) left = lo;
      const avail = hi - left;
      if (avail < minW) return null;
      if (top < clip.top + 1 || top + LABEL_H > clip.bottom - 1) return null;
      if (top < rootRect.top - 2 || top + LABEL_H > rootRect.bottom + 4) return null;
      return new DOMRect(left, top, Math.min(wantW, avail), LABEL_H);
    }

    function maxClearRight(left, top, limit) {
      let right = limit;
      const band = new DOMRect(left, top, Math.max(0, limit - left), LABEL_H);
      for (let i = 0; i < ctx.obstacles.length; i++) {
        const obs = ctx.obstacles[i];
        if (!rectsOverlapTight(band, obs)) continue;
        if (obs.left >= left - 1) right = Math.min(right, obs.left - 3);
      }
      for (let i = 0; i < ctx.placed.length; i++) {
        const prev = ctx.placed[i];
        if (!rectsOverlapTight(band, prev)) continue;
        if (prev.left >= left - 1) right = Math.min(right, prev.left - 3);
      }
      return right;
    }

    function clearOfAll(box) {
      if (!box || box.width < minW) return false;
      for (let i = 0; i < ctx.obstacles.length; i++) {
        if (rectsOverlapTight(box, ctx.obstacles[i])) return false;
      }
      for (let i = 0; i < ctx.placed.length; i++) {
        if (rectsOverlapTight(box, ctx.placed[i])) return false;
      }
      return true;
    }

    const candidates = [];
    function pushCandidate(left, top, limit) {
      const clearRight = maxClearRight(left, top, limit);
      const box = fitBox(left, top, clearRight);
      if (box) candidates.push(box);
    }

    if (hasLabel) {
      const stacked = valRect.top >= lblRect.bottom - 4;
      if (entry.hit && entry.hit.matchedRating != null) {
        // Rating rows: keep field labels cleanly aligned to the right of the stars first
        pushCandidate(valText.right + 6, valText.top + (valText.height - LABEL_H) / 2, rootRect.right - 2);
        pushCandidate(lblText.left, lblText.bottom + 2, rootRect.right - 2);
        pushCandidate(lblText.left, lblText.top - LABEL_H - 2, rootRect.right - 2);
      } else if (stacked) {
        // Vertical KV card (e.g. .stat): label above value -> place pill beside label text first
        pushCandidate(lblText.right + 6, lblText.top + (lblText.height - LABEL_H) / 2, lblRect.right - 2);
        pushCandidate(valText.right + 6, valText.top + (valText.height - LABEL_H) / 2, rootRect.right - 2);
        pushCandidate(lblText.left, lblText.bottom + 2, lblRect.right - 2);
      } else {
        // Horizontal KV row (e.g. form / descriptions): try below label, then beside value, then beside/above label
        const belowTop = lblText.bottom + 2;
        let textAlign = "";
        try { textAlign = getComputedStyle(entry.labelEl).textAlign || ""; } catch (_) {}
        const rightAligned = textAlign === "right" || textAlign === "end" ||
          (lblRect.width > lblText.width + 12 && (lblRect.right - lblText.right) <= 28);
        if (rightAligned) {
          const rightLeft = Math.max(lblRect.left + 1, lblText.right - wantW);
          pushCandidate(rightLeft, belowTop, Math.min(rootRect.right - 2, valText.left - 4));
        }
        pushCandidate(lblText.left, belowTop, rootRect.right - 2);
        pushCandidate(valText.right + 6, valText.top + (valText.height - LABEL_H) / 2, rootRect.right - 2);
        pushCandidate(lblText.right + 6, lblText.top + (lblText.height - LABEL_H) / 2, valText.left - 4);
        pushCandidate(lblText.left, lblText.top - LABEL_H - 2, rootRect.right - 2);
      }
    } else {
      // Unlabeled card value or inline "Label：Value": beside value, then below, then above
      pushCandidate(valText.right + 6, valText.top + (valText.height - LABEL_H) / 2, rootRect.right - 2);
      pushCandidate(valText.left, valText.bottom + 2, rootRect.right - 2);
      pushCandidate(valText.left, valText.top - LABEL_H - 2, rootRect.right - 2);
    }

    let chosen = null;
    for (let i = 0; i < candidates.length; i++) {
      if (!clearOfAll(candidates[i])) continue;
      if (!chosen || (candidates[i].width >= wantW && chosen.width < wantW)) {
        chosen = candidates[i];
        if (chosen.width >= wantW) break;
      }
    }
    if (!chosen) return null;

    ctx.placed.push(chosen);
    const label = document.createElement("span");
    label.className = "field-column-label" + (selected ? " active" : "");
    label.dataset.path = entry.path;
    label.textContent = leaf;
    label.title = entry.path;
    label._header = labelAnchor;
    label.style.left = chosen.left + "px";
    label.style.top = chosen.top + "px";
    label.style.width = chosen.width + "px";
    fragment.append(label);
    return label;
  }

function appendColumnHighlight(fragment, rect, part) {
    const highlight = document.createElement("div");
    highlight.className = "field-column-highlight " + part;
    putFieldRect(highlight, rect);
    fragment.append(highlight);
  }

function drawColumns() {
    __locusCtx.columnFrame = 0;
    const viewport = viewportRect();
    const layer = __locusCtx.shadow().querySelector(".field-columns");
    const fragment = document.createDocumentFragment();
    const placed = [];
    const textCache = new Map();
    const selectedColumn = __locusCtx.activeColumn?.column;
    for (const view of new Set(columnViews.values())) {
      if (!view.root.isConnected || !rectsIntersect(view.root.getBoundingClientRect(), viewport)) continue;
      if (selectedColumn) {
        const index = Array.from(view.body).find(function (entry) { return entry[1] === selectedColumn; })?.[0];
        const firstRow = view.rows[0];
        const cell = index != null && firstRow && Array.from(firstRow.cells).find(function (td) {
          return view.slots.get(td)?.column === index;
        });
        const sample = cell || (index != null && view.table.contains(selectedColumn.cell) ? selectedColumn.cell : null);
        if (sample) {
          const range = sample.getBoundingClientRect();
          const top = firstRow.getBoundingClientRect().top;
          const bottom = view.rows[view.rows.length - 1].getBoundingClientRect().bottom;
          const bodyRect = intersectRects(new DOMRect(range.left, top, range.width, bottom - top), columnClip(view, sample, viewport));
          if (bodyRect.width && bodyRect.height) appendColumnHighlight(fragment, bodyRect, "body-column");
        }
      }

      const clips = new Map();
      for (const [header, column] of view.heads) {
        if (!header.isConnected) continue;
        const row = header.parentElement;
        if (!clips.has(row)) clips.set(row, columnClip(view, header, viewport));
        const rect = intersectRects(header.getBoundingClientRect(), clips.get(row));
        if (rect.width < 16 || rect.height < 13) continue;
        if (headerCovered(header, view.fixedPanels)) continue;
        if (!view.fixedPanels.length && sourceHeaderVisible(column.path, header)) continue;
        const selected = selectedColumn === column;
        if (selected) appendColumnHighlight(fragment, rect, "header");
        appendFieldLabel(fragment, header, column.path, selected, { beside: false, table: view.root, placed: placed, textCache: textCache });
      }
    }
    for (const view of rowHeaderViews.values()) {
      if (!view.root.isConnected || !rectsIntersect(view.root.getBoundingClientRect(), viewport)) continue;
      for (const [header, column] of view.headers) {
        if (!header.isConnected || headerCovered(header, [])) continue;
        const text = headerTextRect(header, textCache);
        if (text.width < 2 || text.height < 2) continue;
        appendFieldLabel(fragment, header, column.path, selectedColumn === column, {
          beside: labelFitsBeside(header, column.path, textCache),
          table: view.root,
          placed: placed,
          textCache: textCache
        });
      }
    }
    for (const view of detailViews.values()) {
      if (!view.root.isConnected) continue;
      const rootRect = view.root.getBoundingClientRect();
      if (!rectsIntersect(rootRect, viewport)) continue;
      const clip = fieldClip(view.root, viewport);
      const obstacles = collectDetailObstacles(view, textCache);
      for (const [anchorEl, entry] of view.entries) {
        if (!anchorEl.isConnected || !entry.cell.isConnected) continue;
        const selected = selectedColumn === entry;
        if (selected) {
          const valRect = intersectRects(entry.cell.getBoundingClientRect(), fieldClip(entry.cell, viewport));
          if (valRect.width > 1 && valRect.height > 1) appendColumnHighlight(fragment, valRect, "detail-value");
        }
        appendDetailFieldLabel(fragment, anchorEl, entry, selected, {
          rootRect: rootRect,
          clip: clip,
          obstacles: obstacles,
          placed: placed,
          textCache: textCache
        });
      }
    }
    layer.replaceChildren(fragment);

    if (!__locusCtx.activeColumn) return;
    const { status, root } = __locusCtx.activeColumn;
    const rect = intersectRects(root.getBoundingClientRect(), fieldClip(root, viewport));
    if (!root.isConnected || !rect.width || !rect.height) {
      closeColumn();
      return;
    }
    status.style.maxWidth = Math.max(0, Math.min(rect.width - 8, viewport.width - 16)) + "px";
    status.style.left = Math.max(8, rect.left + 4) + "px";
    const height = status.offsetHeight;
    const bottom = rect.bottom + 4;
    const top = bottom + height <= viewport.bottom - 8 ? bottom : rect.bottom - height - 4;
    status.style.top = Math.max(8, top) + "px";
  }

function scheduleColumns() {
    if (__locusCtx.labelGesture) {
      scheduleColumns.pending = true;
      return;
    }
    if (__locusCtx.columnSignals && !__locusCtx.columnFrame) __locusCtx.columnFrame = requestAnimationFrame(drawColumns);
  }

function holdLabelRedraw() {
    __locusCtx.labelGesture++;
    clearTimeout(holdLabelRedraw.timer);
    holdLabelRedraw.timer = setTimeout(function () {
      __locusCtx.labelGesture = 0;
      if (scheduleColumns.pending) {
        scheduleColumns.pending = false;
        scheduleColumns();
      }
    }, 450);
  }

function setColumnTracking(on) {
    if (on === !!__locusCtx.columnSignals) return;
    if (!on) {
      __locusCtx.columnSignals.abort();
      __locusCtx.columnSignals = null;
      closeColumn();
      cancelAnimationFrame(__locusCtx.columnFrame);
      __locusCtx.columnFrame = 0;
      columnViews.clear();
      rowHeaderViews.clear();
      detailViews.clear();
      restoreHeaderPads(null);
      __locusCtx.shadow().querySelector(".field-columns").replaceChildren();
      if (state.annotateOn) __locusCtx.renderOverlays();
      __locusCtx.syncRegionObservers();
      return;
    }
    __locusCtx.columnSignals = new AbortController();
    const options = { capture: true, passive: true, signal: __locusCtx.columnSignals.signal };
    window.addEventListener("scroll", scheduleColumns, options);
    window.addEventListener("resize", scheduleColumns, options);
  }

function columnAt(cell) {
    const table = cell.closest("table");
    const rowView = table && rowHeaderViews.get(table);
    if (rowView) {
      const headerColumn = rowView.headers.get(cell);
      if (headerColumn) return { root: rowView.root, column: headerColumn, hit: null, value: null };
      for (const column of rowView.headers.values()) {
        const owns = column.cell === cell || column.hit.el === cell || (cell.contains && column.hit.el && cell.contains(column.hit.el));
        if (!owns) continue;
        const value = currentFieldValue(column.hit);
        const matched = value !== null;
        return { root: rowView.root, column: column, hit: matched ? column.hit : null, value: matched ? value : null };
      }
    }
    const view = table && columnViews.get(table);
    if (view) {
      const header = view.heads.get(cell);
      if (header) return { root: view.root, column: header, hit: null, value: null };
      const slot = view.slots.get(cell);
      const column = slot && view.body.get(slot.column);
      if (!column) return null;
      const hit = column.byRow.get(slot.row);
      const value = hit ? currentFieldValue(hit) : null;
      const matched = value !== null && (fieldAnchor(hit) === cell || __locusCtx.cellParts(cell).text === __locusCtx.cellParts(fieldAnchor(hit)).text);
      return { root: view.root, column, hit: matched ? hit : null, value: matched ? value : null };
    }
    for (const detailView of detailViews.values()) {
      const entry = detailView.entries.get(cell);
      if (!entry) continue;
      const value = currentFieldValue(entry.hit);
      const matched = value !== null;
      return { root: detailView.root, column: entry, hit: matched ? entry.hit : null, value: matched ? value : null };
    }
    return null;
  }

function keepColumnOpen() {
    clearTimeout(__locusCtx.columnLeaveTimer);
    __locusCtx.columnLeaveTimer = 0;
  }

function closeColumn() {
    keepColumnOpen();
    if (!__locusCtx.activeColumn) return;
    __locusCtx.activeColumn.status.remove();
    __locusCtx.activeColumn = null;
    scheduleColumns();
  }

function scheduleColumnClose() {
    if (__locusCtx.activeColumn && !__locusCtx.columnLeaveTimer) __locusCtx.columnLeaveTimer = setTimeout(closeColumn, 250);
  }

function showColumn(anchor, match = columnAt(anchor)) {
    if (!match) {
      scheduleColumnClose();
      return;
    }
    keepColumnOpen();
    const path = match.hit?.path || match.column.path;
    if (__locusCtx.activeColumn?.anchor === anchor && __locusCtx.activeColumn.path === path &&
      __locusCtx.activeColumn.column.recordId === match.column.recordId && __locusCtx.activeColumn.value === match.value) {
      Object.assign(__locusCtx.activeColumn, match);
      return;
    }

    closeColumn();
    closeFieldCard();
    __locusCtx.hideTooltip();
    const record = __locusCtx.recordById(match.column.recordId);
    if (!record) return;
    const status = document.createElement("div");
    status.className = "field-column-status";
    const method = record.method || "GET";
    status.innerHTML = '<code class="field-path">' + __locusCtx.esc(path) + '</code>' +
      '<span class="field-request"><span class="chip ' + __locusCtx.esc(method.toLowerCase()) + '">' +
      __locusCtx.esc(method) + '</span><span>' + __locusCtx.esc(__locusCtx.urlPath(record.url)) + '</span></span>' +
      (match.hit ? '<span class="field-value">= ' + __locusCtx.esc(JSON.stringify(match.value)) + '</span>' +
        '<button type="button" class="field-copy" data-copy="path">复制字段路径</button>' +
        '<button type="button" class="field-copy" data-copy="name">复制字段名</button>' +
        '<span class="field-feedback" role="status"></span>' : "");
    status.addEventListener("pointerenter", keepColumnOpen);
    status.addEventListener("pointerleave", scheduleColumnClose);
    shieldFieldControls(status);
    if (match.hit) {
      status.querySelectorAll(".field-copy").forEach(function (button) {
        button.addEventListener("click", async function () {
          const nameOnly = button.getAttribute("data-copy") === "name";
          const text = nameOnly ? leafName(path) : path;
          const copied = await writeFieldPath(text);
          if (__locusCtx.activeColumn?.status !== status) return;
          status.querySelector(".field-feedback").textContent = copied ? (nameOnly ? "已复制字段名" : "已复制字段路径") : "复制失败";
          if (copied) __locusCtx.toast(nameOnly ? "已复制字段名" : "已复制字段路径");
          scheduleColumns();
        });
      });
    }
    __locusCtx.activeColumn = { ...match, anchor, path, status };
    __locusCtx.shadow().append(status);
    scheduleColumns();
  }

function refreshFieldDisplay() {
    try {
    if (state.fieldMode === "off") return;
    const recordIds = new Set(state.records.map(function (record) { return record.id; }));
    displayHits.clear();
    for (const hit of state.fieldHits) {
      if (!hit.el.isConnected || !recordIds.has(hit.recordId)) continue;
      const anchor = fieldAnchor(hit);
      const best = displayHits.get(anchor);
      if (!best || hit.score > best.score) displayHits.set(anchor, hit);
    }

    if (state.fieldMode === "column") refreshColumns();

    if (__locusCtx.activeFieldCard) {
      const hit = displayHits.get(__locusCtx.activeFieldCard.anchor);
      if (!hit || hit.path !== __locusCtx.activeFieldCard.hit.path || hit.recordId !== __locusCtx.activeFieldCard.hit.recordId ||
        currentFieldValue(hit) !== __locusCtx.activeFieldCard.value) closeFieldCard();
      else scheduleFieldCardPosition();
    }
    } catch (err) { __locusCtx.reportDebug("fields", err); }
  }

function closeFieldCard() {
    const card = __locusCtx.activeFieldCard;
    if (!card) return;
    __locusCtx.activeFieldCard = null;
    clearTimeout(card.closeTimer);
    cancelAnimationFrame(card.positionFrame);
    card.signals.abort();
    card.observer.disconnect();
    card.el.remove();
    card.outline.remove();
  }

function scheduleFieldCardClose() {
    const card = __locusCtx.activeFieldCard;
    if (!card || card.closeTimer) return;
    card.closeTimer = setTimeout(closeFieldCard, 250);
  }

function keepFieldCardOpen() {
    if (!__locusCtx.activeFieldCard) return;
    clearTimeout(__locusCtx.activeFieldCard.closeTimer);
    __locusCtx.activeFieldCard.closeTimer = 0;
  }

function scheduleFieldCardPosition() {
    const card = __locusCtx.activeFieldCard;
    if (!card || card.positionFrame) return;
    card.positionFrame = requestAnimationFrame(function () {
      card.positionFrame = 0;
      positionFieldCard(card);
    });
  }

function positionFieldCard(card) {
    const rect = card.anchor.getBoundingClientRect();
    const viewport = viewportRect();
    if (!card.anchor.isConnected || !rectsIntersect(rect, viewport)) {
      closeFieldCard();
      return;
    }

    const margin = 8;
    const gap = 9;
    const width = card.el.offsetWidth;
    const centerX = (Math.max(0, rect.left) + Math.min(viewport.right, rect.right)) / 2;
    const left = Math.max(margin, Math.min(centerX - width / 2, viewport.right - width - margin));
    const below = viewport.bottom - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const naturalHeight = card.body.scrollHeight + 2;
    const flip = below < naturalHeight && above > below;
    const available = flip ? above : below;
    card.body.style.maxHeight = Math.max(0, available >= 48 ? available : viewport.height - margin * 2) + "px";
    const height = card.el.offsetHeight;
    const top = flip ? rect.top - gap - height : rect.bottom + gap;
    card.el.classList.toggle("above", flip);
    card.el.style.left = left + "px";
    card.el.style.top = Math.max(margin, Math.min(top, viewport.bottom - height - margin)) + "px";
    card.el.style.setProperty("--arrow-x", Math.max(12, Math.min(width - 12, centerX - left)) + "px");
    Object.assign(card.outline.style, {
      left: rect.left + "px", top: rect.top + "px", width: rect.width + "px", height: rect.height + "px"
    });
  }

function writeFieldPathSync(path) {
    let copied = false;
    function onCopy(event) {
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", path);
      event.preventDefault();
      event.stopImmediatePropagation();
      copied = true;
    }
    document.addEventListener("copy", onCopy, true);
    const area = document.createElement("textarea");
    area.value = path;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
    document.documentElement.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    try { copied = document.execCommand("copy") || copied; }
    catch (_) {}
    area.remove();
    document.removeEventListener("copy", onCopy, true);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(path).then(function () {}, function () {});
    }
    return copied;
  }

function labelElements() {
    const root = state.host && state.host.shadowRoot;
    return root ? root.querySelectorAll(".field-column-label") : [];
  }

function labelAtPoint(x, y) {
    if (state.fieldMode !== "column") return null;
    const labels = labelElements();
    if (!labels.length) return null;
    for (let i = labels.length - 1; i >= 0; i--) {
      const rect = labels[i].getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return labels[i];
    }
    const root = state.host && state.host.shadowRoot;
    if (root && typeof root.elementFromPoint === "function") {
      const inner = root.elementFromPoint(x, y);
      const label = inner && inner.closest && inner.closest(".field-column-label");
      if (label) return label;
    }
    return null;
  }

function labelFromEvent(e) {
    if (state.fieldMode !== "column") return null;
    const fromPath = __locusCtx.eventFieldLabel(e);
    if (fromPath) return fromPath;
    if (e.clientX == null || e.clientY == null) return null;
    return labelAtPoint(e.clientX, e.clientY);
  }

function copyColumnLeaf(label) {
    const path = label && (label.dataset.path || label.title) || "";
    const leaf = leafName(path);
    if (!leaf) return;
    const now = Date.now();
    if (__locusCtx.labelCopiedAt.leaf === leaf && now - __locusCtx.labelCopiedAt.time < 400) return;
    __locusCtx.labelCopiedAt = { leaf: leaf, time: now };
    const copied = writeFieldPathSync(leaf);
    __locusCtx.toast(copied ? "已复制字段名" : "复制失败");
    const selection = window.getSelection && window.getSelection();
    if (selection && selection.removeAllRanges) selection.removeAllRanges();
  }

function noteLabelClick(e, label) {
    const now = Date.now();
    const leaf = leafName(label.dataset.path || label.title || "");
    const prev = __locusCtx.labelClick;
    const repeat = prev && prev.leaf === leaf && now - prev.time < 500 &&
      Math.abs(e.clientX - prev.x) < 12 && Math.abs(e.clientY - prev.y) < 12;
    if (repeat || e.detail >= 2) {
      e.preventDefault();
      copyColumnLeaf(label);
      __locusCtx.labelClick = null;
      return;
    }
    __locusCtx.labelClick = { leaf: leaf, time: now, x: e.clientX, y: e.clientY };
  }

async function writeFieldPath(path) {
    try {
      await navigator.clipboard.writeText(path);
      return true;
    } catch (_) {
      let copied = false;
      function onCopy(event) {
        if (!event.clipboardData) return;
        event.clipboardData.setData("text/plain", path);
        event.preventDefault();
        event.stopImmediatePropagation();
        copied = true;
      }
      document.addEventListener("copy", onCopy, true);
      try { return document.execCommand("copy") && copied; }
      catch (_) { return false; }
      finally { document.removeEventListener("copy", onCopy, true); }
    }
  }

function shieldFieldControls(el) {
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu"]) {
      el.addEventListener(type, function (event) {
        event.stopPropagation();
        if (type === "mousedown" || type === "contextmenu") event.preventDefault();
      });
    }
  }

function openFieldCard(anchor, hit, value) {
    if (__locusCtx.activeFieldCard?.anchor === anchor && __locusCtx.activeFieldCard.hit.path === hit.path &&
      __locusCtx.activeFieldCard.hit.recordId === hit.recordId && __locusCtx.activeFieldCard.value === value) {
      keepFieldCardOpen();
      return;
    }
    closeFieldCard();
    const record = __locusCtx.recordById(hit.recordId);
    if (!record) return;

    __locusCtx.hideTooltip();
    const el = document.createElement("div");
    el.className = "field-card";
    const method = record.method || "GET";
    el.innerHTML = '<div class="field-card-body"><div class="field-path">' + __locusCtx.esc(hit.path) + '</div>' +
      '<div class="field-request"><span class="chip ' + __locusCtx.esc(method.toLowerCase()) + '">' + __locusCtx.esc(method) +
      '</span><span>' + __locusCtx.esc(__locusCtx.urlPath(record.url)) + '</span></div>' +
      '<div class="field-value">= ' + __locusCtx.esc(JSON.stringify(value)) + '</div>' +
      '<div class="field-card-actions"><button type="button" class="field-copy" data-copy="path">复制字段路径</button>' +
      '<button type="button" class="field-copy" data-copy="name">复制字段名</button>' +
      '<span class="field-feedback" role="status"></span></div></div>';
    const outline = document.createElement("div");
    outline.className = "field-outline";
    outline.setAttribute("aria-hidden", "true");
    const signals = new AbortController();
    const observer = new IntersectionObserver(function (entries) {
      if (__locusCtx.activeFieldCard === card && !entries[0].isIntersecting) closeFieldCard();
    });
    const card = { el, outline, anchor, hit, value, signals, observer, body: el.firstElementChild, closeTimer: 0, positionFrame: 0 };
    __locusCtx.activeFieldCard = card;

    el.addEventListener("pointerenter", keepFieldCardOpen);
    el.addEventListener("pointerleave", scheduleFieldCardClose);
    shieldFieldControls(el);
    el.querySelectorAll(".field-copy").forEach(function (button) {
      button.addEventListener("click", async function () {
        const nameOnly = button.getAttribute("data-copy") === "name";
        const text = nameOnly ? leafName(hit.path) : hit.path;
        const copied = await writeFieldPath(text);
        if (__locusCtx.activeFieldCard !== card) return;
        el.querySelector(".field-feedback").textContent = copied ? (nameOnly ? "已复制字段名" : "已复制字段路径") : "复制失败";
        if (copied) __locusCtx.toast(nameOnly ? "已复制字段名" : "已复制字段路径");
        scheduleFieldCardPosition();
      });
    });
    const options = { capture: true, passive: true, signal: signals.signal };
    window.addEventListener("scroll", scheduleFieldCardPosition, options);
    window.addEventListener("resize", scheduleFieldCardPosition, options);
    __locusCtx.shadow().append(outline, el);
    observer.observe(anchor);
    positionFieldCard(card);
  }

function setFieldHoverTracking(on) {
    if (on === !!__locusCtx.fieldHoverSignals) return;
    if (!on) {
      __locusCtx.fieldHoverSignals.abort();
      __locusCtx.fieldHoverSignals = null;
      return;
    }

    __locusCtx.fieldHoverSignals = new AbortController();
    const options = { capture: true, passive: true, signal: __locusCtx.fieldHoverSignals.signal };
    let lastX = null;
    let lastY = null;
    function trackFieldPointer(e) {
      if (state.inspectOn) return;
      if (e.type === "pointerover" && e.clientX === lastX && e.clientY === lastY) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (!displayHits.size || e.pointerType === "touch") return;
      if (__locusCtx.pathHasClass(e, "field-card")) {
        keepFieldCardOpen();
        return;
      }
      if (__locusCtx.pathHasClass(e, "field-column-status")) {
        keepColumnOpen();
        return;
      }
      const fieldLabel = __locusCtx.eventFieldLabel(e);
      if (fieldLabel && fieldLabel._header) {
        scheduleFieldCardClose();
        showColumn(fieldLabel._header);
        return;
      }
      const box = state.annotateOn && __locusCtx.boxFromEvent(e);
      if (box && __locusCtx.pathHasClass(e, "badge")) {
        scheduleFieldCardClose();
        scheduleColumnClose();
        return;
      }
      let node = box ? fieldPageElementAt(e.clientX, e.clientY) : e.target;
      if (state.fieldMode === "column" && !__locusCtx.isOurNode(node)) {
        const cell = node?.closest?.("td, th");
        if (cell) {
          scheduleFieldCardClose();
          showColumn(cell);
          return;
        }
      }
      scheduleColumnClose();
      while (node && !__locusCtx.isOurNode(node)) {
        const hit = displayHits.get(node);
        if (hit) {
          const value = currentFieldValue(hit);
          if (value !== null && __locusCtx.isVisible(node)) {
            openFieldCard(node, hit, value);
            return;
          }
        }
        node = node.parentElement;
      }
      scheduleFieldCardClose();
    }
    let moveRaf = 0;
    let pendingMoveEvent = null;
    function cancelMoveRaf() {
      if (moveRaf) {
        cancelAnimationFrame(moveRaf);
        moveRaf = 0;
      }
      pendingMoveEvent = null;
    }
    __locusCtx.fieldHoverSignals.signal.addEventListener("abort", cancelMoveRaf, { once: true });
    function onPointerOver(e) {
      cancelMoveRaf();
      trackFieldPointer(e);
    }
    function onPointerMove(e) {
      if (state.inspectOn || !displayHits.size || e.pointerType === "touch") return;
      const path = e.composedPath ? e.composedPath() : [];
      pendingMoveEvent = {
        type: e.type,
        clientX: e.clientX,
        clientY: e.clientY,
        pointerType: e.pointerType,
        target: e.target,
        composedPath: function () { return path; }
      };
      if (!moveRaf) {
        moveRaf = requestAnimationFrame(function () {
          moveRaf = 0;
          const ev = pendingMoveEvent;
          pendingMoveEvent = null;
          if (ev && __locusCtx.fieldHoverSignals) trackFieldPointer(ev);
        });
      }
    }
    document.addEventListener("pointerover", onPointerOver, options);
    document.addEventListener("pointermove", onPointerMove, options);
    document.addEventListener("pointerout", function (e) {
      if (!e.relatedTarget) {
        scheduleFieldCardClose();
        scheduleColumnClose();
      }
    }, options);
    window.addEventListener("blur", function () {
      closeFieldCard();
      closeColumn();
    }, options);
  }

function bindLabelCopy() {
    if (bindLabelCopy.done) return;
    bindLabelCopy.done = true;
    function claim(e) {
      const label = labelFromEvent(e);
      if (!label) return null;
      holdLabelRedraw();
      e.stopImmediatePropagation();
      return label;
    }
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      document.addEventListener(type, function (e) {
        if (e.button !== 0) return;
        const label = claim(e);
        if (!label) return;
        if ((type === "mousedown" || type === "pointerdown") && e.detail >= 2) e.preventDefault();
      }, true);
    }
    document.addEventListener("click", function (e) {
      if (e.button !== 0) return;
      const label = claim(e);
      if (!label) return;
      noteLabelClick(e, label);
    }, true);
    document.addEventListener("dblclick", function (e) {
      const label = labelFromEvent(e);
      if (!label) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const selection = window.getSelection && window.getSelection();
      if (selection && selection.removeAllRanges) selection.removeAllRanges();
      copyColumnLeaf(label);
    }, true);
  }
  __locusCtx.fieldPathsFor = fieldPathsFor;
  __locusCtx.findFieldHit = findFieldHit;
  __locusCtx.viewportRect = viewportRect;
  __locusCtx.rectsIntersect = rectsIntersect;
  __locusCtx.currentFieldValue = currentFieldValue;
  __locusCtx.fieldAnchor = fieldAnchor;
  __locusCtx.fieldPageElementAt = fieldPageElementAt;
  __locusCtx.indexTableCells = indexTableCells;
  __locusCtx.tableHeaders = tableHeaders;
  __locusCtx.bodyRows = bodyRows;
  __locusCtx.columnPath = columnPath;
  __locusCtx.headerTextRect = headerTextRect;
  __locusCtx.refreshRowHeaders = refreshRowHeaders;
  __locusCtx.refreshColumns = refreshColumns;
  __locusCtx.restoreHeaderPad = restoreHeaderPad;
  __locusCtx.restoreHeaderPads = restoreHeaderPads;
  __locusCtx.ensureHeaderPad = ensureHeaderPad;
  __locusCtx.labelFitsBeside = labelFitsBeside;
  __locusCtx.reserveHeaderRoom = reserveHeaderRoom;
  __locusCtx.intersectRects = intersectRects;
  __locusCtx.fieldClip = fieldClip;
  __locusCtx.putFieldRect = putFieldRect;
  __locusCtx.columnClip = columnClip;
  __locusCtx.sourceHeaderVisible = sourceHeaderVisible;
  __locusCtx.headerCovered = headerCovered;
  __locusCtx.appendFieldLabel = appendFieldLabel;
  __locusCtx.appendColumnHighlight = appendColumnHighlight;
  __locusCtx.drawColumns = drawColumns;
  __locusCtx.scheduleColumns = scheduleColumns;
  __locusCtx.holdLabelRedraw = holdLabelRedraw;
  __locusCtx.setColumnTracking = setColumnTracking;
  __locusCtx.columnAt = columnAt;
  __locusCtx.keepColumnOpen = keepColumnOpen;
  __locusCtx.closeColumn = closeColumn;
  __locusCtx.scheduleColumnClose = scheduleColumnClose;
  __locusCtx.showColumn = showColumn;
  __locusCtx.refreshFieldDisplay = refreshFieldDisplay;
  __locusCtx.closeFieldCard = closeFieldCard;
  __locusCtx.scheduleFieldCardClose = scheduleFieldCardClose;
  __locusCtx.keepFieldCardOpen = keepFieldCardOpen;
  __locusCtx.scheduleFieldCardPosition = scheduleFieldCardPosition;
  __locusCtx.positionFieldCard = positionFieldCard;
  __locusCtx.writeFieldPathSync = writeFieldPathSync;
  __locusCtx.labelElements = labelElements;
  __locusCtx.labelAtPoint = labelAtPoint;
  __locusCtx.labelFromEvent = labelFromEvent;
  __locusCtx.copyColumnLeaf = copyColumnLeaf;
  __locusCtx.noteLabelClick = noteLabelClick;
  __locusCtx.writeFieldPath = writeFieldPath;
  __locusCtx.shieldFieldControls = shieldFieldControls;
  __locusCtx.openFieldCard = openFieldCard;
  __locusCtx.setFieldHoverTracking = setFieldHoverTracking;
  __locusCtx.bindLabelCopy = bindLabelCopy;
}
  app.installFieldDisplay = installFieldDisplay;
})(typeof globalThis !== "undefined" ? globalThis : this);
