## Why

`locus/manifest.json` 目前在 `permissions` 中声明了 `tabs` 权限，这会在安装和商店审核时触发「读取您的浏览记录」权限提示。但扩展实际只在 `background.js` 中用 `tab.url` 判断当前标签页是否可注入，以及在 `options.js` 中打开快捷键设置页，这些能力在已有 `<all_urls>` 主机权限的前提下并不必须申请宽泛的 `tabs` 权限。

## What Changes

- 从 `locus/manifest.json` 的 `permissions` 中移除 `tabs`（验证仅保留 `storage` 是否满足所有交互路径，必要时仅补充无安装警告的 `activeTab`）。
- 核查并加固 `locus/background.js` 的 `handleActionClick` 与 `togglePanel`：在无法读取受限页面 URL（`tab.url` 为 `undefined`）以及快捷键未附带 URL 的情况下，仍能正确打开可注入页面的面板并忽略受限页面。
- 核查 `locus/options/options.js` 的 `chrome.tabs.create({ url: "chrome://extensions/shortcuts" })` 与端到端测试中所有 `chrome.tabs` 调用，确保移除 `tabs` 权限后全部正常工作。
- 升版类型：属于权限收敛与最小权限优化，不新增用户功能，升级补丁版本（z 加 1）。

## Capabilities

### New Capabilities

- `extension-permissions`: 扩展最小权限声明及在无 `tabs` 权限下工具栏操作、快捷键与设置页跳转的行为契约。

### Modified Capabilities

无。

## Impact

- 代码：`locus/manifest.json`、`locus/background.js`（`handleActionClick` / `togglePanel`）。
- 页面行为、性能与权限：减少敏感权限 `tabs`（降低安装提示和商店审核阻力）；不改变任何页面行为，无性能开销。
- 测试：`scripts/test_e2e.py` 验证工具栏点击开关面板、缺省 `url` 时快捷键触发、忽略受限页面、打开 `chrome://extensions/shortcuts` 及权限清单断言。
- 范围外：缩减 `host_permissions` 中的 `<all_urls>`（捕获任意页面接口仍需在 `document_start` 注入）、后台状态持久化与 `content.js` 拆分。
