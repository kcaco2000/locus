# Design

## Context

详见 [proposal.md](proposal.md)。代码盘点显示，全扩展约有 104 处 `catch`，分布在 `inject.js`、`content.js`、`background.js`、`options.js` 与 `response-view.js`。其中相当一部分属于正常的控制流试探（例如判断文本是否为 JSON、校验相对/非法 URL、读取非文本 XHR 的 `responseText`、向受限标签页发消息失败），不能一概打日志；真正需要可观测性的是外层保护与核心流程中的非预期异常。

同时存在两点强约束：
1. `inject.js` 运行在 MAIN world，不能访问 `chrome.storage`，也不能向 `window` 暴露调试对象或直接调用页面可能被劫持的 `console`。
2. `scripts/eval_regions.py` 当前读取 `locus-root` 的 `data-locus-match-error` 属性作为匹配失败信号，必须保持兼容。

## Goals / Non-Goals

**Goals:**
- 提供一个极简、零依赖、可在 ISOLATED world / Service Worker / Options 页共用的 `LocusDebug` 工具。
- 明确「预期容错保持静默」与「非预期异常接入诊断」的边界清单。
- 让 `inject.js` 在保持原有语义与绝对安全的前提下，能将非预期挂钩异常安全传回内容脚本。

**Non-Goals:**
- 不给面板或设置页增加开关按钮和日志界面（保持开发者通过 `chrome.storage.local.set({ debugLog: true })` 开启，避免增加普通用户认知负担）。
- 不修改已有 `JSON.parse`、`new URL` 等预期容错 `catch` 的行为。

## Decisions

1. **独立的原生日志模块 `locus/src/debug-log.js`**
   - 方案：以与 `duration.js` / `url-rules.js` 相同的 IIFE + UMD 风格编写 `locus/src/debug-log.js`，导出 `globalThis.LocusDebug`（同时兼容 `module.exports` 供 Node 单测）：
     - `isEnabled()` / `setEnabled(bool)` / `observeStorage()`（监听 `chrome.storage.local` 的 `debugLog` 键，默认 `false`）
     - `error(scope, err)`：记录 `{ ts, scope, message }` 到固定长度（如 `MAX_ENTRIES = 50`）环形数组；消息字符串截断上限（如 300 字符）；仅在 `enabled === true` 时调用 `console.debug("[Locus:" + scope + "]", message)`，自身包裹 `try/catch` 永不向外抛错。
     - `recent()` / `clear()`：返回副本或清空缓冲。
   - 加载位置：在 `manifest.json` 的 ISOLATED content scripts 中排在最前；`background.js` 顶部通过 `importScripts("src/debug-log.js")` 加载；`options.html` 在 `options.js` 前引入。
   - 备选方案：把日志函数内联在 `content.js` 并分别在 `background.js` 复制一份。复用独立小模块（约 50 行）可避免多处漂移，并方便用 Node 直接单测环形缓冲和截断逻辑。

2. **`inject.js` 如何上报异常并保持页面原有语义**
   - 方案：在 `inject.js` 内部定义私有 `reportError(scope, err)`，全部包在 `try/catch` 内，不访问页面 `console`，不读写 `window` 额外属性。若私有通道 `channel` 已握手建立，则通过同一私有随机事件发送 `{ __locusError: true, scope, message: errMsg(err).slice(0, 200) }`（明确不携带 `url` 外的请求体、响应体或头信息）；若尚未握手或发送失败则直接静默放弃。`content.js` 在私有事件监听中先检查 `payload.__locusError === true`，命中时只调用 `LocusDebug.error("inject:" + payload.scope, payload.message)` 并 `return`，绝不调用 `ingest(payload)`。
   - 保持页面原有语义的措施：
     - `origFetch.apply(this, args)`、`xhrOpen.apply`、`xhrSend.apply`、`xhrSetHeader.apply` 的调用、返回值、Promise 链与错误重抛路径完全不变。
     - `response.clone()` 逻辑与流消费时机完全不变。
     - `reportError` 位于外层 `catch` 内部且自身由 `try/catch` 隔离，即使 `CustomEvent` 或 `JSON.stringify` 被页面破坏也不会向页面抛出异常。
   - 备选方案：在 `inject.js` 中直接用 `console.debug`。但 MAIN world 下无法读取 `chrome.storage.local.debugLog`，且部分页面会覆写 `console` 或在自动化测试中拦截 `console`，因此改走私有通道交由 ISOLATED world 判定更安全。

3. **异常分类清单与 `data-locus-match-error` 兼容**
   - 接入 `LocusDebug.error` 的位置（非预期内部异常）：
     - `content.js`：`openCaptureChannel`、`flushMutations`、`startObserver`、`matchRecord`（保留原有 `data-locus-match-error` 写入）、面板/浮层/弹窗/字段卡片的渲染与存储读写外层 `catch`、`chrome.runtime.onMessage` 的 `catch`。
     - `background.js`：`chrome.runtime.onMessage` 的 `catch`、会话存储读写异常。
     - `inject.js`：`parseFetchArgs`、`finishRecord`、`onHello`、`xhr.open/setRequestHeader/send` 外层保护。
     - `options.js`：`refreshShortcut` 的 `catch`。
   - 保持静默的位置（预期容错）：`JSON.parse` 格式探测、`new URL` 合法性试探、响应体 `clone()` 失败、非文本 XHR 读 `responseText`、`chrome.tabs.sendMessage` 对受限页失败。
   - 调试属性：仅当 `LocusDebug.isEnabled()` 为 `true` 且存在错误时，在 `updateDebug` 中附带 `data-locus-error-count`；默认关闭时不额外写入 DOM 属性。

## Risks / Trade-offs

- [高频循环内发生异常导致反复触发 `CustomEvent` 或刷屏] → `inject.js` 对同类 `scope` 设简单计数上限（如单页最多上报 20 次），`debug-log.js` 维护 50 条环形缓冲，防止异常风暴拖慢页面。
- [`inject.js` 的错误事件被误当成普通捕获记录进入列表] → 在 `content.js` 通道入口优先判断 `record.__locusError === true` 并提前返回，同时 `ingest` 本身要求 `record.id` 为非空字符串，形成双层隔离；端到端测试专门断言列表计数不受影响。
- [页面伪造错误事件] → 复用已有随机事件名私有通道，普通页面无法得知事件名，不会降低 `capture-channel` 安全性。
