(function () {
  "use strict";

  try { if (globalThis.LocusDebug) LocusDebug.observeStorage(); } catch (_) {}

  var rulesApi = globalThis.LocusUrlRules;
  var state = rulesApi.normalize(null);
  var saveTimer = 0;
  var lastSavedJson = "";

  var rulesEl = document.getElementById("rules");
  var emptyEl = document.getElementById("empty");
  var keepEl = document.getElementById("keep-query");
  var previewIn = document.getElementById("preview-input");
  var previewOut = document.getElementById("preview-output");
  var previewNote = document.getElementById("preview-note");
  var saveEl = document.getElementById("save-state");
  var shortcutEl = document.getElementById("panel-shortcut");
  var inspectShortcutEl = document.getElementById("inspect-shortcut");

  var EXAMPLE = "https://api.example.com/app/apis/dashboard/config/overview";

  async function refreshShortcut() {
    try {
      var commands = await chrome.commands.getAll();
      var panelCommand = commands.find(function (command) { return command.name === "_execute_action"; });
      var inspectCommand = commands.find(function (command) { return command.name === "toggle-inspect"; });
      shortcutEl.textContent = panelCommand?.shortcut || "未设置";
      if (inspectShortcutEl) inspectShortcutEl.textContent = inspectCommand?.shortcut || "未设置";
    } catch (err) {
      try { if (globalThis.LocusDebug) LocusDebug.error("options", err); } catch (_) {}
      shortcutEl.textContent = "无法读取";
      if (inspectShortcutEl) inspectShortcutEl.textContent = "无法读取";
    }
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    var snapshot = rulesApi.normalize(state);
    lastSavedJson = JSON.stringify(snapshot);
    chrome.storage.sync.set({ urlRules: snapshot }, function () {
      var err = chrome.runtime.lastError;
      saveEl.textContent = err ? "保存失败：" + err.message : "已保存";
    });
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 120);
  }

  function render() {
    keepEl.checked = state.keepQuery !== false;
    emptyEl.hidden = state.rules.length > 0;
    rulesEl.innerHTML = "";
    state.rules.forEach(function (rule, index) {
      rulesEl.appendChild(renderRule(rule, index));
    });
    renderPreview();
  }

  function renderRule(rule, index) {
    var box = document.createElement("div");
    box.className = "rule";
    box.dataset.id = rule.id;

    var enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.className = "rule-enabled";
    enabled.checked = rule.enabled !== false;
    enabled.title = "启用这条规则";
    enabled.setAttribute("aria-label", "启用规则");

    var typeLabel = document.createElement("label");
    typeLabel.textContent = "类型";
    var type = document.createElement("select");
    type.className = "rule-type";
    [["marker", "标记"], ["prefix", "前缀"], ["regex", "正则"]].forEach(function (pair) {
      var opt = document.createElement("option");
      opt.value = pair[0];
      opt.textContent = pair[1];
      if (rule.type === pair[0]) opt.selected = true;
      type.appendChild(opt);
    });
    var typeWrap = document.createElement("div");
    typeWrap.appendChild(typeLabel);
    typeWrap.appendChild(type);

    var patternLabel = document.createElement("label");
    patternLabel.textContent = rule.type === "regex" ? "正则（需要捕获组）" : rule.type === "prefix" ? "要去掉的前缀" : "标记（保留其后内容）";
    var pattern = document.createElement("input");
    pattern.type = "text";
    pattern.className = "rule-pattern";
    pattern.spellcheck = false;
    pattern.value = rule.pattern || "";
    pattern.placeholder = rule.type === "prefix"
      ? "https://example.com/app/apis"
      : rule.type === "regex"
        ? "https://[^/]+/apis(/[^?#]*)"
        : "/apis";
    var patternWrap = document.createElement("div");
    patternWrap.appendChild(patternLabel);
    patternWrap.appendChild(pattern);

    var hostLabel = document.createElement("label");
    hostLabel.textContent = "仅这些域名（逗号分隔，可空）";
    var host = document.createElement("input");
    host.type = "text";
    host.className = "rule-host";
    host.spellcheck = false;
    host.value = rule.host || "";
    host.placeholder = "api.example.com, test.example.com";
    var hostWrap = document.createElement("div");
    hostWrap.appendChild(hostLabel);
    hostWrap.appendChild(host);

    var ops = document.createElement("div");
    ops.className = "ops";
    var up = document.createElement("button");
    up.type = "button";
    up.className = "rule-up";
    up.textContent = "↑";
    up.title = "上移";
    up.disabled = index === 0;
    var down = document.createElement("button");
    down.type = "button";
    down.className = "rule-down";
    down.textContent = "↓";
    down.title = "下移";
    down.disabled = index === state.rules.length - 1;
    var del = document.createElement("button");
    del.type = "button";
    del.className = "del rule-del";
    del.textContent = "✕";
    del.title = "删除";
    ops.appendChild(up);
    ops.appendChild(down);
    ops.appendChild(del);

    var error = document.createElement("p");
    error.className = "rule-error";
    if (rule.type === "regex") error.textContent = rulesApi.regexError(rule.pattern);

    box.appendChild(enabled);
    box.appendChild(typeWrap);
    box.appendChild(patternWrap);
    box.appendChild(hostWrap);
    box.appendChild(ops);
    box.appendChild(error);

    enabled.addEventListener("change", function () {
      rule.enabled = enabled.checked;
      persist();
      renderPreview();
    });
    type.addEventListener("change", function () {
      rule.type = type.value;
      persist();
      render();
    });
    pattern.addEventListener("input", function () {
      rule.pattern = pattern.value;
      if (rule.type === "regex") error.textContent = rulesApi.regexError(rule.pattern);
      persist();
      renderPreview();
    });
    host.addEventListener("input", function () {
      rule.host = host.value;
      persist();
      renderPreview();
    });
    up.addEventListener("click", function () { move(index, -1); });
    down.addEventListener("click", function () { move(index, 1); });
    del.addEventListener("click", function () {
      state.rules.splice(index, 1);
      persist();
      render();
    });
    return box;
  }

  function move(index, delta) {
    var next = index + delta;
    if (next < 0 || next >= state.rules.length) return;
    var item = state.rules[index];
    state.rules.splice(index, 1);
    state.rules.splice(next, 0, item);
    persist();
    render();
  }

  function renderPreview() {
    var url = previewIn.value.trim();
    if (!url) {
      previewOut.textContent = "—";
      previewNote.textContent = "";
      return;
    }
    var explained = rulesApi.explain(url, state);
    previewOut.textContent = explained.result;
    var notes = explained.problems.slice();
    if (!explained.matched) notes.push("没有规则命中，将复制完整地址。");
    else notes.push(explained.keepQuery ? "已按规则截断，并保留查询参数。" : "已按规则截断，未保留查询参数。");
    previewNote.textContent = notes.join(" ");
  }

  document.getElementById("add-rule").addEventListener("click", function () {
    state.rules.push(rulesApi.normalizeRule({
      id: rulesApi.uid(),
      enabled: true,
      type: "marker",
      pattern: "/apis",
      host: ""
    }));
    if (!previewIn.value) previewIn.value = EXAMPLE;
    persist();
    render();
    var inputs = rulesEl.querySelectorAll(".rule-pattern");
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  keepEl.addEventListener("change", function () {
    state.keepQuery = keepEl.checked;
    persist();
    renderPreview();
  });
  previewIn.addEventListener("input", renderPreview);

  document.getElementById("edit-shortcut").addEventListener("click", function () {
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });
  window.addEventListener("pagehide", function () {
    if (saveTimer) saveNow();
  });
  window.addEventListener("focus", refreshShortcut);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) refreshShortcut();
  });
  refreshShortcut();

  chrome.storage.sync.get("urlRules", function (data) {
    var err = chrome.runtime.lastError;
    if (err) {
      try { if (globalThis.LocusDebug) LocusDebug.error("options-read", err); } catch (_) {}
      saveEl.textContent = "读取设置失败：" + err.message;
      render();
      return;
    }
    state = rulesApi.normalize(data && data.urlRules);
    lastSavedJson = JSON.stringify(state);
    render();
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== "sync" || !changes.urlRules) return;
      var incoming = rulesApi.normalize(changes.urlRules.newValue);
      var incomingJson = JSON.stringify(incoming);
      if (incomingJson === lastSavedJson) return;
      lastSavedJson = incomingJson;
      state = incoming;
      render();
    });
  }
})();
