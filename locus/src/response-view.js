(function (root) {
  "use strict";

  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function analyze(rawBody) {
    if (rawBody == null) {
      return { isEmpty: true, isJson: false, rawText: "", formattedText: "", parsed: undefined };
    }
    var rawText = String(rawBody);
    var trimmed = rawText.trim();
    if (!trimmed) {
      return { isEmpty: true, isJson: false, rawText: "", formattedText: "", parsed: undefined };
    }
    try {
      var parsed = JSON.parse(trimmed);
      return {
        isEmpty: false,
        isJson: true,
        rawText: rawText,
        formattedText: JSON.stringify(parsed, null, 2),
        parsed: parsed
      };
    } catch (_) {
      return {
        isEmpty: false,
        isJson: false,
        rawText: rawText,
        formattedText: rawText,
        parsed: undefined
      };
    }
  }

  function buildJsonLines(parsed) {
    var lines = [];
    var nextFoldId = 1;
    var allFoldIds = [];
    var nestedFoldIds = [];

    function walk(value, depth, key, hasComma, ancestors, jsonPath) {
      var indent = "  ".repeat(depth);
      var keyJson = key !== null ? JSON.stringify(key) : "";
      var keyPrefix = key !== null ? keyJson + ": " : "";
      var comma = hasComma ? "," : "";

      if (Array.isArray(value)) {
        if (!value.length) {
          lines.push({
            lineNo: lines.length + 1,
            depth: depth,
            indent: indent,
            key: key,
            keyJson: keyJson,
            kind: "empty-array",
            comma: comma,
            foldId: null,
            closeLine: 0,
            closeComma: "",
            itemCount: 0,
            ancestors: ancestors.slice(),
            jsonPath: jsonPath,
            plain: indent + keyPrefix + "[]" + comma
          });
          return;
        }
        var arrFoldId = nextFoldId++;
        allFoldIds.push(arrFoldId);
        if (depth >= 1) nestedFoldIds.push(arrFoldId);
        var openArr = {
          lineNo: lines.length + 1,
          depth: depth,
          indent: indent,
          key: key,
          keyJson: keyJson,
          kind: "open",
          blockType: "array",
          comma: "",
          foldId: arrFoldId,
          closeLine: 0,
          closeComma: comma,
          itemCount: value.length,
          ancestors: ancestors.slice(),
          jsonPath: jsonPath,
          plain: indent + keyPrefix + "["
        };
        lines.push(openArr);
        var childAncestors = ancestors.concat([arrFoldId]);
        for (var i = 0; i < value.length; i++) {
          walk(value[i], depth + 1, null, i < value.length - 1, childAncestors, (jsonPath ? jsonPath : "") + "[" + i + "]");
        }
        lines.push({
          lineNo: lines.length + 1,
          depth: depth,
          indent: indent,
          key: null,
          keyJson: "",
          kind: "close",
          blockType: "array",
          comma: comma,
          foldId: null,
          closeLine: 0,
          closeComma: "",
          itemCount: 0,
          ancestors: childAncestors.slice(),
          jsonPath: "",
          plain: indent + "]" + comma
        });
        openArr.closeLine = lines.length;
        return;
      }

      if (value !== null && typeof value === "object") {
        var keys = Object.keys(value);
        if (!keys.length) {
          lines.push({
            lineNo: lines.length + 1,
            depth: depth,
            indent: indent,
            key: key,
            keyJson: keyJson,
            kind: "empty-object",
            comma: comma,
            foldId: null,
            closeLine: 0,
            closeComma: "",
            itemCount: 0,
            ancestors: ancestors.slice(),
            jsonPath: jsonPath,
            plain: indent + keyPrefix + "{}" + comma
          });
          return;
        }
        var objFoldId = nextFoldId++;
        allFoldIds.push(objFoldId);
        if (depth >= 1) nestedFoldIds.push(objFoldId);
        var openObj = {
          lineNo: lines.length + 1,
          depth: depth,
          indent: indent,
          key: key,
          keyJson: keyJson,
          kind: "open",
          blockType: "object",
          comma: "",
          foldId: objFoldId,
          closeLine: 0,
          closeComma: comma,
          itemCount: keys.length,
          ancestors: ancestors.slice(),
          jsonPath: jsonPath,
          plain: indent + keyPrefix + "{"
        };
        lines.push(openObj);
        var objChildAncestors = ancestors.concat([objFoldId]);
        for (var j = 0; j < keys.length; j++) {
          var childKey = keys[j];
          walk(value[childKey], depth + 1, childKey, j < keys.length - 1, objChildAncestors, jsonPath ? jsonPath + "." + childKey : childKey);
        }
        lines.push({
          lineNo: lines.length + 1,
          depth: depth,
          indent: indent,
          key: null,
          keyJson: "",
          kind: "close",
          blockType: "object",
          comma: comma,
          foldId: null,
          closeLine: 0,
          closeComma: "",
          itemCount: 0,
          ancestors: objChildAncestors.slice(),
          jsonPath: "",
          plain: indent + "}" + comma
        });
        openObj.closeLine = lines.length;
        return;
      }

      var primText = JSON.stringify(value);
      var leafPath = jsonPath || (typeof value === "number" ? "value" : "text");
      lines.push({
        lineNo: lines.length + 1,
        depth: depth,
        indent: indent,
        key: key,
        keyJson: keyJson,
        kind: "primitive",
        value: value,
        primText: primText,
        comma: comma,
        foldId: null,
        closeLine: 0,
        closeComma: "",
        itemCount: 0,
        ancestors: ancestors.slice(),
        jsonPath: leafPath,
        plain: indent + keyPrefix + primText + comma
      });
    }

    walk(parsed, 0, null, false, [], "");
    return {
      isJson: true,
      lines: lines,
      foldCount: allFoldIds.length,
      allFoldIds: allFoldIds,
      nestedFoldIds: nestedFoldIds
    };
  }

  function buildPlainLines(text) {
    var normalized = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
    var parts = normalized.split("\n");
    var lines = new Array(parts.length);
    for (var i = 0; i < parts.length; i++) {
      lines[i] = {
        lineNo: i + 1,
        depth: 0,
        indent: "",
        key: null,
        kind: "plain",
        comma: "",
        foldId: null,
        closeLine: 0,
        closeComma: "",
        itemCount: 0,
        ancestors: [],
        plain: parts[i]
      };
    }
    return {
      isJson: false,
      lines: lines,
      foldCount: 0,
      allFoldIds: [],
      nestedFoldIds: []
    };
  }

  function findMatches(lines, query) {
    var q = String(query == null ? "" : query);
    if (!q) return [];
    var needle = q.toLowerCase();
    var len = needle.length;
    var matches = [];
    for (var i = 0; i < lines.length; i++) {
      var text = lines[i].plain;
      if (!text) continue;
      var lower = text.toLowerCase();
      var from = 0;
      while (from <= lower.length - len) {
        var pos = lower.indexOf(needle, from);
        if (pos === -1) break;
        matches.push({
          index: matches.length,
          lineIndex: i,
          lineNo: lines[i].lineNo,
          start: pos,
          end: pos + len
        });
        from = pos + len;
      }
    }
    return matches;
  }

  function renderMarkedSlice(text, sliceStart, lineMatches, activeMatchIndex, emittedStart) {
    if (!text) return "";
    if (!lineMatches || !lineMatches.length) return esc(text);
    var sliceEnd = sliceStart + text.length;
    var out = "";
    var cursor = sliceStart;
    for (var i = 0; i < lineMatches.length; i++) {
      var m = lineMatches[i];
      if (m.end <= cursor) continue;
      if (m.start >= sliceEnd) break;
      var overlapStart = Math.max(cursor, m.start);
      var overlapEnd = Math.min(sliceEnd, m.end);
      if (overlapStart > cursor) {
        out += esc(text.slice(cursor - sliceStart, overlapStart - sliceStart));
      }
      var isFirstFrag = !emittedStart[m.index];
      emittedStart[m.index] = true;
      var cls = m.index === activeMatchIndex ? "hl active" : "hl";
      var attr = ' data-match-group="' + m.index + '"' + (isFirstFrag ? ' data-match-idx="' + m.index + '"' : "");
      out += '<mark class="' + cls + '"' + attr + ">" +
        esc(text.slice(overlapStart - sliceStart, overlapEnd - sliceStart)) +
        "</mark>";
      cursor = overlapEnd;
    }
    if (cursor < sliceEnd) {
      out += esc(text.slice(cursor - sliceStart));
    }
    return out;
  }

  function renderJsonLineTokens(line, lineMatches, activeMatchIndex, enableFold) {
    var emitted = {};
    var pos = 0;
    var html = "";

    function emit(text, cls) {
      if (!text) return;
      var inner = renderMarkedSlice(text, pos, lineMatches, activeMatchIndex, emitted);
      pos += text.length;
      if (cls) html += '<span class="' + cls + '">' + inner + "</span>";
      else html += inner;
    }

    emit(line.indent, "");
    if (line.key !== null) {
      emit(line.keyJson || JSON.stringify(line.key), "j-key");
      emit(": ", "j-punct");
    }

    if (line.kind === "open") {
      var openChar = line.blockType === "array" ? "[" : "{";
      var closeChar = line.blockType === "array" ? "]" : "}";
      emit(openChar, "j-punct");
      if (enableFold) {
        html += '<span class="fold-summary" data-fold-expand="' + line.foldId + '"> … ' +
          line.itemCount + " 项 " + closeChar + line.closeComma + "</span>";
      }
    } else if (line.kind === "close") {
      emit((line.blockType === "array" ? "]" : "}") + line.comma, "j-punct");
    } else if (line.kind === "empty-array") {
      emit("[]" + line.comma, "j-punct");
    } else if (line.kind === "empty-object") {
      emit("{}" + line.comma, "j-punct");
    } else if (line.kind === "primitive") {
      var rawVal = line.primText != null ? line.primText : JSON.stringify(line.value);
      var valCls = "j-str";
      if (line.value === null) valCls = "j-null";
      else if (typeof line.value === "boolean") valCls = "j-bool";
      else if (typeof line.value === "number") valCls = "j-num";
      emit(rawVal, valCls);
      emit(line.comma, "j-punct");
    } else {
      emit(line.plain, "");
    }

    return html;
  }

  function findLineByPath(lines, targetPath) {
    if (!targetPath || !lines || !lines.length) return -1;
    var want = String(targetPath);
    var wildcard = want.indexOf("[]") !== -1;
    for (var i = 0; i < lines.length; i++) {
      var lp = lines[i].jsonPath;
      if (!lp) continue;
      if (lp === want) return i;
      if (wildcard && lp.replace(/\[\d+\]/g, "[]") === want) return i;
    }
    return -1;
  }

  function renderLinesHtml(model, options) {
    var opts = options || {};
    var showLineNumbers = !!opts.showLineNumbers;
    var enableFold = !!opts.enableFold && model.foldCount > 0;
    var foldedIds = opts.foldedIds || null;
    var query = opts.query || "";
    var highlightPath = opts.highlightPath || "";
    var inspectedLineIndex = (highlightPath && model.isJson) ? findLineByPath(model.lines, highlightPath) : -1;
    var matches = query ? findMatches(model.lines, query) : [];
    var activeIdx = matches.length
      ? Math.max(0, Math.min(Number(opts.activeMatchIndex) || 0, matches.length - 1))
      : -1;

    var byLine = Object.create(null);
    for (var m = 0; m < matches.length; m++) {
      var li = matches[m].lineIndex;
      if (!byLine[li]) byLine[li] = [];
      byLine[li].push(matches[m]);
    }

    var rows = new Array(model.lines.length);
    for (var i = 0; i < model.lines.length; i++) {
      var line = model.lines[i];
      var lineMatches = byLine[i] || null;
      var isInspected = i === inspectedLineIndex;
      var isHidden = false;
      if (foldedIds && foldedIds.size && line.ancestors.length) {
        for (var a = 0; a < line.ancestors.length; a++) {
          if (foldedIds.has(line.ancestors[a])) {
            isHidden = true;
            break;
          }
        }
      }
      var isFolded = !!(line.foldId !== null && foldedIds && foldedIds.has(line.foldId));
      var cls = "code-row";
      if (lineMatches) cls += " hit-row";
      if (isInspected) cls += " inspected-row";
      if (isFolded) cls += " is-folded";
      if (isHidden) cls += " folded-child";

      var attrs = ' data-line="' + line.lineNo + '"';
      if (line.jsonPath) attrs += ' data-json-path="' + esc(line.jsonPath) + '"';
      if (isInspected) attrs += ' data-inspected-row="1"';
      if (line.foldId !== null) attrs += ' data-fold-id="' + line.foldId + '"';
      if (line.ancestors.length) attrs += ' data-ancestors=",' + line.ancestors.join(",") + ',"';

      var lnHtml = showLineNumbers
        ? '<span class="code-ln" aria-hidden="true">' + line.lineNo + "</span>"
        : "";

      var foldHtml = "";
      if (enableFold) {
        if (line.foldId !== null) {
          foldHtml = '<span class="code-fold" aria-hidden="false">' +
            '<button type="button" class="fold-btn" data-fold="' + line.foldId +
            '" aria-expanded="' + (isFolded ? "false" : "true") +
            '" aria-label="' + (isFolded ? "展开节点" : "折叠节点") + '">' +
            (isFolded ? "▸" : "▾") + "</button></span>";
        } else {
          foldHtml = '<span class="code-fold" aria-hidden="true"></span>';
        }
      }

      var textHtml = model.isJson
        ? renderJsonLineTokens(line, lineMatches, activeIdx, enableFold)
        : renderMarkedSlice(line.plain, 0, lineMatches, activeIdx, {});

      rows[i] = '<div class="' + cls + '"' + attrs + ">" +
        lnHtml + foldHtml +
        '<span class="code-txt">' + (textHtml || " ") + "</span></div>";
    }

    return {
      html: rows.join(""),
      matches: matches,
      matchCount: matches.length,
      activeMatchIndex: activeIdx,
      inspectedLineIndex: inspectedLineIndex,
      lineCount: model.lines.length
    };
  }

  function collapseAllTargets(model) {
    if (!model || !model.foldCount) return [];
    return model.nestedFoldIds.length ? model.nestedFoldIds.slice() : model.allFoldIds.slice();
  }

  var api = {
    analyze: analyze,
    buildJsonLines: buildJsonLines,
    buildPlainLines: buildPlainLines,
    findMatches: findMatches,
    findLineByPath: findLineByPath,
    renderLinesHtml: renderLinesHtml,
    collapseAllTargets: collapseAllTargets
  };

  root.LocusResponseView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
