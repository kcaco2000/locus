# Design

## Context

详见 [proposal.md](proposal.md)。代码核查显示，全仓库使用 `chrome.tabs` 的位置仅三处：
1. `locus/background.js`：`chrome.tabs.sendMessage`、`chrome.tabs.get`、`chrome.tabs.query({ active: true, currentWindow: true })`、`chrome.tabs.onRemoved`、`chrome.tabs.onActivated`。
2. `locus/options/options.js`：`chrome.tabs.create({ url: "chrome://extensions/shortcuts" })`。
3. `scripts/test_e2e.py`：在 Service Worker 内执行 `chrome.tabs.query({})` 查找 `127.0.0.1:8765` 及测试页标签页，再调用 `chrome.tabs.sendMessage` 或 `handleActionClick`。

在 Chrome MV3 中，上述 API 的调用本身均不要求 `tabs` 权限；`tabs` 权限仅用于读取未获主机权限授权标签页的 `url`/`title`/`favIconUrl`。因为扩展已有 `host_permissions: ["<all_urls>"]`，所有可注入的 HTTP/HTTPS 标签页的 `tab.url` 均可直接读取；而 `chrome://` 等受限页面的 `tab.url` 会返回 `undefined`，恰好被 `isUninjectable(tab.url || "")` 判定为不可注入。

## Goals / Non-Goals

**Goals:**
- 从 `manifest.json` 移除 `tabs` 权限。
- 保持工具栏点击、快捷键 `_execute_action`（含 1.18.2 修复的无 `url` 回查路径）、受限页面拦截与设置页跳转完全兼容。

**Non-Goals:**
- 不改动 `host_permissions` 中的 `<all_urls>`。
- 不改动 `inject.js` 与区域匹配逻辑。

## Decisions

1. **优先仅保留 `["storage"]`，以 `activeTab` 作为实测兜底**
   - 方案：从 `permissions` 删除 `"tabs"`，先在真实 Chrome 端到端测试中验证 `["storage"]` 在工具栏点击、缺失 `url` 回查（`chrome.tabs.get` / `chrome.tabs.query`）及真实快捷键触发下均能拿到普通页面的 `tab.url`。
   - 备选方案：直接将 `"tabs"` 替换为 `"activeTab"`。`activeTab` 无安装权限警告，但仅在用户交互触发 action 时生效；如果实测发现某些场景下缺少 `activeTab` 会导致 `_execute_action` 无法获取 `tab.url`，再补充 `"activeTab"`，仍不恢复 `"tabs"`。

2. **`togglePanel` 对缺失 `url` 的处理保持保守**
   - 方案：保留 `if (!tab || tab.id == null || isUninjectable(tab.url || "")) return;`。当用户位于 `chrome://` 等受限页面且无 `tabs` 权限时，`tab.url` 为 `undefined`，函数直接返回而不向受限标签页发送无意义消息；对普通页面因匹配 `<all_urls>`，`tab.url` 有效，正常发送 `toggle-panel`。
   - 备选方案：跳过 `isUninjectable` 检查，直接 `sendToTab` 并依赖 `.catch(() => null)` 吞错。但那样会破坏现有测试 `icon_click_ignores_restricted_page`（该测试用有效页面 `tab.id` 覆写 `url: "chrome://extensions"` 来验证前置拦截），因此保留显式前置检查。

3. **端到端测试中 `chrome.tabs.query({})` 的兼容性**
   - 方案：核查 `scripts/test_e2e.py` 的 `send_cmd` 与 `action_click`，确认在移除 `tabs` 权限后，对 `http://127.0.0.1:8765/...` 和外部 HTTPS 测试页仍能读取 `item.url`；同时补充一条不含 `url` 传入 `handleActionClick({ id: tab.id })` 的端到端断言，直接覆盖 1.18.2 场景。

## Risks / Trade-offs

- [用户手动在 Chrome 扩展设置中把站点访问权从「所有网站」改成「点击时」] → 此时普通页面未注入内容脚本，本身也无法捕获请求；若补加 `activeTab`，最多只能读取当前页 URL，仍需用户授权站点访问。在文档中无需扩大权限范围。
- [未授权 `file://` 访问时本地文件页无法读到 `tab.url`] → 与现有行为一致（未开启文件访问权限时内容脚本本就不会注入）。
- [Chromium 版本差异导致 `tabs.query` 返回属性不同] → 通过真实 Chrome + Playwright 端到端回归脚本直接实测确认。
