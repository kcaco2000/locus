/**
 * Table and key-value alignment.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
function installTableAlign(__locusCtx) {
  const state = __locusCtx.state;
function lowInfoValue(value) {
    if (value == null) return true;
    if (typeof value === "number") return !isFinite(value) || Math.abs(value) < 10;
    const s = String(value).trim();
    if (!s || s.length <= 1) return true;
    if (/^\d{1,2}$/.test(s)) return true;
    return ["男", "女", "未知", "其他", "是", "否", "有", "无", "居民身份证", "身份证", "户口本", "护照"].indexOf(s) !== -1;
  }

function formsOf(value, path) {
    if (typeof value === "number" && isFinite(value)) return __locusCtx.numberForms(value);
    if (value == null || typeof value === "object") return [];
    const s = String(value).trim();
    const numeric = __locusCtx.numericString(s, path);
    if (numeric !== null) return __locusCtx.numberForms(numeric);
    return s ? [s] : [];
  }

function maskMatch(shown, raw) {
    const s = String(shown || "").replace(/\s/g, "");
    const v = String(raw || "").replace(/\s/g, "");
    if (!s || !v || s === v) return s === v && !!s;
    if (!/^\S\*+\S$/.test(s) || v.length < 6) return false;
    return s.charAt(0) === v.charAt(0) && s.charAt(s.length - 1) === v.charAt(v.length - 1);
  }

function cellParts(td) {
    let text = "";
    try { text = (td.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
    let title = "";
    try {
      title = td.getAttribute("title") || "";
      if (!title) {
        const node = td.querySelector("[title]");
        if (node) title = node.getAttribute("title") || "";
      }
    } catch (_) {}
    return { el: td, text: text, title: String(title || "").trim() };
  }

function matchHow(value, cell, path) {
    const forms = formsOf(value, path);
    const blobs = [];
    if (cell.text) blobs.push(cell.text);
    if (cell.title && cell.title !== cell.text) blobs.push(cell.title);
    for (let i = 0; i < blobs.length; i++) {
      const blob = blobs[i];
      for (let j = 0; j < forms.length; j++) {
        if (blob === forms[j]) return "exact";
      }
      const numeric = typeof value === "number" ? value : __locusCtx.numericString(String(value), path);
      if (numeric !== null && __locusCtx.numbersClose(numeric, __locusCtx.parseLooseNumber(blob))) return "format";
      if (maskMatch(blob, value)) return "mask";
      const raw = String(value);
      const clipped = blob.replace(/[…\.]+$/g, "");
      if (clipped && clipped.length >= 4 && raw.indexOf(clipped) === 0 && clipped !== raw) return "prefix";
    }
    return "";
  }

function findRecordArrays(node, path, out, depth) {
    if (node == null || depth > 5) return;
    if (Array.isArray(node)) {
      const objs = [];
      for (let i = 0; i < node.length && objs.length < 40; i++) {
        const item = node[i];
        if (item && typeof item === "object" && !Array.isArray(item)) objs.push(item);
      }
      if (objs.length >= 2 && Object.keys(objs[0]).length >= 2) out.push({ path: path || "records", items: objs });
      return;
    }
    if (typeof node !== "object") return;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      findRecordArrays(node[keys[i]], path ? path + "." + keys[i] : keys[i], out, depth + 1);
    }
  }

function mainTableRows(table) {
    const scope = table.querySelector(".el-table__body-wrapper") || table;
    const rows = scope.querySelectorAll("tbody tr");
    const out = [];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].querySelector("td") && __locusCtx.isVisible(rows[i])) out.push(rows[i]);
    }
    return out;
  }

function tablesOnPage() {
    const found = [];
    const els = document.querySelectorAll(".el-table, table");
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const vis = __locusCtx.isVisible(el);
      __locusCtx.tableVisibility.set(el, vis);
      if (!vis) continue;
      if (el.closest && el.closest(".el-table__fixed, .el-table__fixed-right")) continue;
      if (el.tagName === "TABLE" && el.closest && el.closest(".el-table")) continue;
      if (!mainTableRows(el).length) continue;
      found.push(el);
    }
    return found;
  }

function scoreTableRow(row, item, arrayPath, index) {
    const cells = row.querySelectorAll("td");
    const infos = [];
    for (let i = 0; i < cells.length; i++) infos.push(cellParts(cells[i]));
    const keys = Object.keys(item);
    let strong = 0;
    const used = new Set();
    const hits = [];
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      const value = item[key];
      if (value == null || typeof value === "object") continue;
      let chosen = -1;
      for (let c = 0; c < infos.length; c++) {
        if (used.has(c)) continue;
        const named = infos[c].el.getAttribute && infos[c].el.getAttribute("data-k");
        if (named === key && matchHow(value, infos[c], key)) { chosen = c; break; }
      }
      if (chosen < 0) {
        for (let c = 0; c < infos.length; c++) {
          if (used.has(c)) continue;
          if (!matchHow(value, infos[c], key)) continue;
          chosen = c;
          break;
        }
      }
      if (chosen < 0) continue;
      used.add(chosen);
      if (!lowInfoValue(value)) strong++;
      hits.push({
        el: infos[chosen].el,
        path: arrayPath + "[" + index + "]." + key,
        text: infos[chosen].text || infos[chosen].title,
        matchedText: infos[chosen].text,
        matchedTitle: infos[chosen].title,
        raw: String(value),
        numeric: typeof value === "number",
        score: lowInfoValue(value) ? 0.45 : 0.92
      });
    }
    return { strong: strong, hits: hits };
  }

function alignRecord(record, precomputedTables) {
    const tables = precomputedTables || tablesOnPage();
    if (!tables.length) return null;
    let data = null;
    try { data = JSON.parse(record.responseBody || ""); } catch (_) { data = null; }
    if (!data) return null;
    const arrays = [];
    findRecordArrays(data, "", arrays, 0);
    if (!arrays.length) return null;
    let best = null;
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      for (let t = 0; t < tables.length; t++) {
        const table = tables[t];
        if (__locusCtx.isTooLarge(table) || __locusCtx.isOurNode(table)) continue;
        const rows = mainTableRows(table);
        const ranked = [];
        for (let r = 0; r < rows.length; r++) {
          let top = null;
          for (let i = 0; i < arr.items.length; i++) {
            const scored = scoreTableRow(rows[r], arr.items[i], arr.path, i);
            if (scored.strong >= 2 && (!top || scored.strong > top.strong)) {
              top = { row: r, index: i, strong: scored.strong, hits: scored.hits };
            }
          }
          if (top) ranked.push(top);
        }
        ranked.sort(function (x, y) { return y.strong - x.strong; });
        const usedRow = new Set();
        const usedItem = new Set();
        const chosen = [];
        for (let i = 0; i < ranked.length; i++) {
          if (usedRow.has(ranked[i].row) || usedItem.has(ranked[i].index)) continue;
          usedRow.add(ranked[i].row);
          usedItem.add(ranked[i].index);
          chosen.push(ranked[i]);
        }
        if (chosen.length < 2) continue;
        if (!best || chosen.length > best.rows) {
          const hits = [];
          for (let i = 0; i < chosen.length; i++) {
            for (let j = 0; j < chosen[i].hits.length; j++) hits.push(chosen[i].hits[j]);
          }
          best = { table: table, rows: chosen.length, hits: hits, completedAt: record.completedAt || 0, record: record };
        }
      }
    }
    return best;
  }

function dropInsideTable(recordId, tableEl, fieldsOnly) {
    const m = fieldsOnly ? null : state.mappings.get(recordId);
    if (m) {
      m.containers = (m.containers || []).filter(function (c) {
        return !(c.el && __locusCtx.overlaps(c.el, tableEl));
      });
      if (!m.containers.some(function (c) { return c.reason === "data"; })) {
        const timing = m.containers.some(function (c) { return c.reason === "timing"; });
        m.reason = timing ? "timing" : "";
        m.confidence = timing ? 0.4 : 0;
      }
    }
    state.fieldHits = state.fieldHits.filter(function (h) {
      if (h.recordId !== recordId) return true;
      return !(h.el && (tableEl === h.el || (tableEl.contains && tableEl.contains(h.el))));
    });
  }

function applyTableClaim(claim, fieldsOnly) {
    const record = claim.record;
    const tableEl = claim.table;
    if (!fieldsOnly) {
      const m = __locusCtx.getMapping(record.id);
      const kept = (m.containers || []).filter(function (c) {
        return c.el && c.reason === "data" && !__locusCtx.overlaps(c.el, tableEl);
      }).map(function (c) { return { el: c.el, confidence: c.confidence || 0.8 }; });
      kept.push({ el: tableEl, confidence: 0.94 });
      __locusCtx.setDataMapping(record, kept, claim.hits.map(function (h) { return h.raw; }));
    }
    state.fieldHits = state.fieldHits.filter(function (h) {
      if (h.recordId !== record.id) return true;
      return !(h.el && (tableEl === h.el || tableEl.contains(h.el)));
    });
    for (let i = 0; i < claim.hits.length; i++) {
      const h = claim.hits[i];
      state.fieldHits.push({ ...h, recordId: record.id });
    }
  }

function reconcileTables(fieldsOnly = false) {
    state.fieldHits = state.fieldHits.filter(function (h) { return h.el && h.el.isConnected; });
    const tables = tablesOnPage();
    const claims = [];
    if (tables.length) {
      for (let i = 0; i < state.records.length; i++) {
        const claim = alignRecord(state.records[i], tables);
        if (claim) claims.push(claim);
      }
    }
    const used = new Set();
    for (let i = 0; i < claims.length; i++) {
      if (used.has(i)) continue;
      const group = [claims[i]];
      used.add(i);
      for (let j = i + 1; j < claims.length; j++) {
        if (used.has(j)) continue;
        if (__locusCtx.overlaps(claims[i].table, claims[j].table)) {
          group.push(claims[j]);
          used.add(j);
        }
      }
      group.sort(function (a, b) {
        if (b.rows !== a.rows) return b.rows - a.rows;
        return (b.completedAt || 0) - (a.completedAt || 0);
      });
      const winner = group[0];
      applyTableClaim(winner, fieldsOnly);
      for (let r = 0; r < state.records.length; r++) {
        if (state.records[r].id === winner.record.id) continue;
        dropInsideTable(state.records[r].id, winner.table, fieldsOnly);
      }
    }
    alignKeyValueTables(fieldsOnly);
  }

function flattenObjectLeaves(node, path, out, depth) {
    if (node == null || depth > 6) return;
    if (typeof node !== "object") {
      if (path) out.push({ path: path, value: node });
      return;
    }
    if (Array.isArray(node)) return;
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      flattenObjectLeaves(node[key], path ? path + "." + key : key, out, depth + 1);
    }
  }

function keyValueRows(table) {
    const all = table.rows ? Array.from(table.rows) : [];
    const rows = [];
    for (let i = 0; i < all.length && rows.length < 40; i++) {
      const cells = Array.from(all[i].cells || []);
      const header = cells.find(function (cell) { return cell.tagName === "TH" && cell.scope !== "col"; });
      const value = cells.find(function (cell) { return cell.tagName === "TD"; });
      if (header && value) rows.push({ header: header, value: value });
    }
    if (rows.length < 2 || rows.length < all.length * 0.6) return [];
    return rows;
  }

function scoreKeyValue(rows, record) {
    let data = null;
    try { data = JSON.parse(record.responseBody || ""); } catch (_) { data = null; }
    if (!data || typeof data !== "object") return null;
    const leaves = [];
    flattenObjectLeaves(data, "", leaves, 0);
    if (!leaves.length) return null;
    const used = new Set();
    const hits = [];
    let strong = 0;
    for (let r = 0; r < rows.length; r++) {
      const parts = cellParts(rows[r].value);
      const named = rows[r].value.getAttribute && rows[r].value.getAttribute("data-k");
      let chosen = -1;
      if (named) {
        for (let i = 0; i < leaves.length; i++) {
          if (used.has(i)) continue;
          if (leaves[i].path.split(".").pop() === named && matchHow(leaves[i].value, parts, leaves[i].path)) {
            chosen = i;
            break;
          }
        }
      }
      if (chosen < 0) {
        for (let i = 0; i < leaves.length; i++) {
          if (used.has(i)) continue;
          if (!matchHow(leaves[i].value, parts, leaves[i].path)) continue;
          chosen = i;
          break;
        }
      }
      if (chosen < 0) continue;
      used.add(chosen);
      const leaf = leaves[chosen];
      if (!lowInfoValue(leaf.value)) strong++;
      hits.push({
        el: rows[r].value,
        path: leaf.path,
        text: parts.text || parts.title,
        matchedText: parts.text,
        matchedTitle: parts.title,
        raw: String(leaf.value),
        numeric: typeof leaf.value === "number",
        score: lowInfoValue(leaf.value) ? 0.45 : 0.92
      });
    }
    if (strong < 2) return null;
    return { strong: strong, hits: hits };
  }

function alignKeyValueTables(fieldsOnly) {
    const tables = document.querySelectorAll("table");
    for (let t = 0; t < tables.length; t++) {
      const table = tables[t];
      if (!__locusCtx.isVisible(table) || __locusCtx.isOurNode(table) || __locusCtx.isTooLarge(table)) continue;
      if (table.closest && table.closest(".el-table__fixed, .el-table__fixed-right, .el-table")) continue;
      const rows = keyValueRows(table);
      if (!rows.length) continue;
      let best = null;
      for (let i = 0; i < state.records.length; i++) {
        const record = state.records[i];
        const scored = scoreKeyValue(rows, record);
        if (!scored) continue;
        if (!best || scored.strong > best.strong ||
          (scored.strong === best.strong && (record.completedAt || 0) > (best.record.completedAt || 0))) {
          best = { table: table, hits: scored.hits, strong: scored.strong, record: record };
        }
      }
      if (best) applyTableClaim(best, fieldsOnly);
    }
  }
  __locusCtx.lowInfoValue = lowInfoValue;
  __locusCtx.formsOf = formsOf;
  __locusCtx.maskMatch = maskMatch;
  __locusCtx.cellParts = cellParts;
  __locusCtx.matchHow = matchHow;
  __locusCtx.findRecordArrays = findRecordArrays;
  __locusCtx.mainTableRows = mainTableRows;
  __locusCtx.tablesOnPage = tablesOnPage;
  __locusCtx.scoreTableRow = scoreTableRow;
  __locusCtx.alignRecord = alignRecord;
  __locusCtx.dropInsideTable = dropInsideTable;
  __locusCtx.applyTableClaim = applyTableClaim;
  __locusCtx.reconcileTables = reconcileTables;
  __locusCtx.flattenObjectLeaves = flattenObjectLeaves;
  __locusCtx.keyValueRows = keyValueRows;
  __locusCtx.scoreKeyValue = scoreKeyValue;
  __locusCtx.alignKeyValueTables = alignKeyValueTables;
}
  app.installTableAlign = installTableAlign;
})(typeof globalThis !== "undefined" ? globalThis : this);
