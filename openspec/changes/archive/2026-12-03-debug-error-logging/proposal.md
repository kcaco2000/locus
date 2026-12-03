## Why

扩展源码（`inject.js`、`content.js`、`background.js`、`options.js`）目前存在上百处 `catch (_) {}`，除 `matchRecord` 单独写入 `data-locus-match-error` 外，其余非预期异常均被静默吞掉。一旦在真实站点出现渲染、通信、挂钩解析或状态同步异常，缺少可定位现场的诊断信息。

## What Changes

- 新增轻量原生调试日志模块 `locus/src/debug-log.js`，默认关闭，通过 `chrome.storage.local` 的 `debugLog` 开关按需开启，避免平时污染控制台或影响页面性能。
- 区分「预期容错分支」（如 `JSON.parse` 探测、`new URL()` 校验、受限页 `sendMessage` 拒绝、不可克隆响应流）与「非预期内部异常」（如 `flushMutations`、界面渲染、后台消息处理、`inject.js` 外层保护），仅在非预期异常路径接入调试记录。
- 调试记录采用有界环形缓冲（仅保存时间戳、作用域与精简错误信息，不记录请求体/响应体），开启开关时输出带 `[Locus]` 前缀的 `console.debug` 并在顶层宿主节点维持有界错误摘要；保持 `data-locus-match-error` 与 `scripts/eval_regions.py` 兼容。
- `inject.js` 内部异常不直接调用页面 `console`，也不新增全局属性，而是通过已有私有捕获通道上报精简错误事件给内容脚本统一处理，不进入请求列表。
- 升版类型：属于排障能力完善，不新增面向普通用户的界面功能，升级补丁版本（z 加 1）。

## Capabilities

### New Capabilities

- `debug-logging`: 默认静默、受开关控制的扩展内部异常诊断日志与有界错误记录行为。

### Modified Capabilities

无。

## Impact

- 代码：`locus/src/debug-log.js`（新增）、`locus/manifest.json`、`locus/background.js`、`locus/src/content.js`、`locus/src/inject.js`、`locus/options/options.js`、`locus/options/options.html`。
- 页面行为、性能与权限：默认关闭状态下不增加控制台输出，不改变页面 `fetch`/`XHR` 语义与异常抛出行为；不新增扩展权限（复用 `storage`）。
- 测试：Node 单测验证环形缓冲上限与开关行为；`scripts/test_e2e.py` 验证默认静默、开启开关后捕获内部错误且不混入请求列表、以及 `data-locus-match-error` 兼容。
- 范围外：在请求面板或设置页增加用户可见的日志查看 UI、远程错误上报、修改预期容错分支的业务逻辑。
