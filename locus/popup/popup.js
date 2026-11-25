(function () {
  const version = document.getElementById("version");
  try {
    version.textContent = "版本 " + chrome.runtime.getManifest().version;
  } catch (_) {}

  const annotate = document.getElementById("annotate");
  const panel = document.getElementById("panel");
  const fieldMode = document.getElementById("field-mode");
  const fieldModeError = document.getElementById("field-mode-error");
  const clearBtn = document.getElementById("clear");
  const stats = document.getElementById("stats");
  const hint = document.getElementById("page-hint");

  function send(tabId, cmd, payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        { type: "popup-command", tabId, cmd, payload },
        (res) => resolve(res || null)
      );
    });
  }

  function query(tabId) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "query-content", tabId }, (res) => resolve(res || null));
    });
  }

  async function init() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id == null) {
      hint.textContent = "找不到当前标签页。";
      disable(true);
      return;
    }
    const url = tab.url || "";
    if (/^(chrome|chrome-extension|edge|about|devtools|chrome-search):/i.test(url)) {
      hint.textContent = "系统页面无法注入扩展，请打开一个普通网页。";
      disable(true);
      return;
    }
    const state = await query(tab.id);
    if (!state) {
      hint.textContent = "当前页尚未注入内容脚本，请刷新后再试。";
      disable(true);
      return;
    }
    annotate.checked = !!state.annotateOn;
    panel.checked = !!state.panelOpen;
    const n = state.count || 0;
    const m = state.mapped || 0;
    stats.textContent = n + " 条请求 · " + m + " 个已标注区域";

    annotate.addEventListener("change", () => send(tab.id, "set-annotate", annotate.checked));
    panel.addEventListener("change", () => send(tab.id, "set-panel", panel.checked));
    clearBtn.addEventListener("click", async () => {
      await send(tab.id, "clear");
      stats.textContent = "0 条请求 · 0 个已标注区域";
    });
  }

  document.getElementById("url-rules").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  document.getElementById("reload").addEventListener("click", () => {
    chrome.runtime.reload();
  });

  function disable(on) {
    annotate.disabled = panel.disabled = clearBtn.disabled = on;
  }

  let savedMode = LocusFieldMode.DEFAULT;
  LocusFieldMode.observe(function (mode) {
    savedMode = fieldMode.value = mode;
    fieldMode.disabled = false;
  });
  fieldMode.addEventListener("change", function () {
    fieldModeError.textContent = "";
    LocusFieldMode.set(fieldMode.value).catch(function () {
      fieldMode.value = savedMode;
      fieldModeError.textContent = "字段显示设置保存失败";
    });
  });

  init();
})();
