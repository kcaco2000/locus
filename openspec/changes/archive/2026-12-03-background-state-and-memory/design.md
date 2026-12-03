# Design

## Context

详见 [proposal.md](proposal.md) 的背景说明。当前架构下，点击工具栏图标直接切换页内请求面板，扩展已无 popup 页面，`background.js` 实际承担三项职责：维护每页角标数字、保存每页 UI 状态（`annotateOn` / `panelOpen`）、转发工具栏点击及命令。但 `content.js` 仍把完整的 `record`（含最大 200KB 请求体与 200KB 响应体）发往后台，`background.js` 仅存在内存 `Map` 中，这同时引发了内存膨胀和 MV3 Service Worker 回收丢状态两个问题；并且 `chrome.storage.session` 存在约 10MB 总配额，必须先精简数据结构才能安全持久化。

## Goals / Non-Goals

**Goals:**
- `capture` IPC 与后台存储去掉所有 body 和 header 字段，单条后台条目控制在百字节以内。
- 通过 `chrome.storage.session` 持久化每页记录 ID/摘要及 UI 状态，在 Service Worker 重启后自动水合（hydrate）。
- 修复面板清空（`clearAll`）和页面刷新（顶层重新加载）时后台角标不同步的问题。
- 在不改变区域匹配和面板展示行为的前提下，保证高并发捕获时写盘有合并防抖，不阻塞事件循环。

**Non-Goals:**
- 不在后台保存可离线查看的完整响应体。
- 不跨浏览器重启保留请求历史（仍使用 `storage.session`，不用 `storage.local`）。
- 不修改 `inject.js` 捕获逻辑，也不修改区域匹配算法。

## Decisions

1. **后台数据结构精简为记录 ID 列表 + UI 状态**
   - 方案：每页只存 `{ ids: string[], ui: { annotateOn, panelOpen }, updatedAt: number }`（最多 500 个 ID），或极简摘要 `{ id }`。`content.js` 发送 `capture` 时改为 `{ type: "capture", summary: { id: record.id } }`（同时在后台兼容读取 `message.record?.id` 防止扩展热更新期间的短暂旧脚本消息）。
   - 备选方案：在后台保留 `{ id, method, url, status, duration }` 摘要。但经核对代码，当前扩展已无 popup，没有任何界面从后台读取请求列表，只存 `id` 既能支持去重与 `drop-records`，又能将单页 500 条占用压到约 20KB，远低于 `storage.session` 10MB 限额。
   - 体积护栏：增加总条目/字节估算上限（例如全浏览器最多保留 200 个标签页或约 2MB 序列化上限），超限时按 `updatedAt` 淘汰最久未活跃的标签页状态。

2. **Service Worker 水合与防抖持久化**
   - 方案：后台维护一个 `hydratedPromise`，任意消息监听或标签页事件处理前先等待首次从 `chrome.storage.session` 读取完成（存储键如 `locusTabStateV1`），避免冷启动竞态把旧数据覆盖掉。写入采用按标签页或整体 150ms 防抖合并写回，减少高频请求时的 `storage.session.set` 频率；在 `onRemoved`、`clear-records`、`tab-reset` 后触发落盘。
   - 备选方案：每次 `pushRecord` 同步 `await chrome.storage.session.set`。高频并发请求下会造成频繁写盘和异步乱序覆盖，因此选择内存作为热缓存 + 防抖写回，并按串行写入队列避免乱序。
   - 兜底同步：`onActivated` 时若水合后仍查不到该标签页记录，则调用 `sendToTab(tabId, { type: "command", cmd: "get-summary" }, 0)`（只返回 `{ count, ids, annotateOn, panelOpen }`，不传完整 `records`）回补角标。

3. **清空、刷新与多 Frame 边界**
   - 方案：
     - `content.js` 的 `clearAll()` 改为发送 `{ type: "clear-records" }`（`background.js` 使用 `sender.tab.id` 清空该标签页并立即更新角标），替换当前无效的 `{ type: "popup-command", cmd: "clear-ack" }`。
     - 顶层 `content.js`（`isTop === true`）在 `boot()` 初始化时发送 `{ type: "tab-reset" }`，同时 `background.js` 也在 `chrome.tabs.onRemoved` 清理已关闭标签页。仅顶层 frame 发送 `tab-reset`，避免页面内 iframe 加载误清主页面计数。
     - 对于 `all_frames: true`，子 frame 捕获请求时仍可通过 `capture` 计入（或与顶层一致按 `id` 去重）；同 `id` 更新时去重不重复计数。
     - 收口遗留的 `get-tab-state`、`popup-command`、`query-content`：先确认无外部测试或页面调用后，移除死分支（或仅保留最小兼容说明），确保前后台协议一一对应。

## Risks / Trade-offs

- [防抖写盘窗口内 Service Worker 被强杀导致丢失最后 150ms 的少量计数] → 在 `onActivated` 和后续请求时通过顶层 `get-summary` 回补计数，保持最终一致。
- [页面内动态创建 iframe 触发 `boot()`] → 仅 `isTop` 发送 `tab-reset`，子 frame 不重置标签页状态。
- [旧版 `content.js` 与新版 `background.js` 在扩展更新瞬间短暂并存] → `background.js` 对 `capture` 同时兼容 `message.summary?.id` 与 `message.record?.id`，并包裹 `try/catch`。
- [异步水合导致 `chrome.runtime.onMessage` 需要返回 `true`] → 所有依赖水合状态的消息分支显式处理异步响应或立即回复 `{ ok: true }` 后在内部 `hydrated.then(...)` 更新状态和角标，确保不触发 Chrome 消息通道提前关闭报错。
