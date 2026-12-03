## Why

当前 `content.js` 每捕获一条请求就会把包含完整请求体和响应体（单条最高可达 400KB）的对象通过 `chrome.runtime.sendMessage` 发送给 `background.js`，后台再按标签页保留最多 500 条完整副本，造成明显的跨进程序列化开销与双倍内存占用。同时，`tabRecords` 和 `tabUi` 仅保存在 Service Worker 内存中，MV3 下后台空闲回收后状态会丢失，切换标签页时角标会被清零；面板内清空记录（发送未带 `tabId` 的 `clear-ack`）和同标签页刷新页面也未能同步重置后台计数。

## What Changes

- 将 `content.js` 上报给 `background.js` 的 `capture` 负载精简为轻量摘要（仅含 `id` 等角标与去重所需元数据，不再传输请求体、响应体和完整请求/响应头），完整请求详情只留在页面 `content.js` 内存中。
- 在 `background.js` 中为标签页状态增加条数（单页 500 条）与总存储体积上限，并将每页的轻量记录索引及 `tabUi` 持久化到 `chrome.storage.session`，在 Service Worker 被回收重启后自动恢复。
- 当会话存储中没有该标签页数据时，允许在激活或查询时从顶层 `content.js`（`frameId: 0`）补齐当前计数和 UI 状态。
- 修复前后台状态同步缺口：面板内 `clearAll()` 改用基于 `sender.tab.id` 的 `clear-records` 消息清空后台记录与角标；顶层页面重新导航或 `boot()` 时重置该标签页旧记录。
- 清理或收口无调用方的旧弹窗消息分支（`get-tab-state`、`popup-command`、`query-content`），保持前后台消息契约单一清晰。
- 升版类型：属于内存控制、状态持久化与同步缺陷修复，不新增用户可见功能，升级补丁版本（z 加 1）。

## Capabilities

### New Capabilities

- `background-state`: 后台 Service Worker 对每标签页请求计数、角标、界面状态的持久化存储、体积边界及前后台同步行为。

### Modified Capabilities

无。

## Impact

- 代码：`locus/background.js`（状态存取、会话持久化、消息处理与标签页生命周期监听）、`locus/src/content.js`（`ingest`、`forgetHiddenRecords`、`clearAll`、`syncUi`、`boot` 及 `get-state` 响应）。
- 页面行为、性能与权限：不改变页面自身行为；大幅减少 `runtime.sendMessage` 传输体积与扩展后台内存占用；`chrome.storage.session` 复用已有 `storage` 权限，不新增任何扩展权限。
- 测试：`scripts/test_e2e.py` 新增角标在清空、刷新、隐藏接口和 Service Worker 重启/状态恢复后的端到端断言，以及后台不保留响应体和体积上限的校验。
- 范围外：`content.js` 端 500 条记录上限策略调整、跨浏览器关闭后的持久化、`tabs` 权限精简和 `content.js` 模块拆分。
