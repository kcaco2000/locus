## Why

`inject.js` 通过 `window.postMessage(..., "*")` 把完整的请求和响应发送给内容脚本，而 `content.js` 只校验 `event.source === window`。页面脚本因此可以监听并读取所有捕获数据，也可以伪造 `__LOCUS_CAPTURE_V1__` 消息，向扩展注入虚假记录。同一通道还承载 `__LOCUS_CMD_V1__` 控制消息，页面同样可以伪造。

## What Changes

- 捕获消息和控制消息增加一次页面加载内有效的随机凭证，内容脚本拒绝缺少或错误凭证的消息。
- 将传输从公开的 `postMessage("*")` 改为不直接暴露给普通页面监听的方式，具体方案由设计阶段的可行性验证决定。
- 无法确认凭证的消息被静默丢弃，不影响页面和扩展的其他功能。
- 升版类型：不新增用户功能，升级补丁版本（z 加 1）。

## Capabilities

### New Capabilities

- `capture-channel`: MAIN world 与内容脚本之间捕获数据和控制指令的传输可信度与保密性。

### Modified Capabilities

无（`openspec/specs/` 目前没有已有能力）。

## Impact

- 代码：`locus/src/inject.js` 的 `publish`，`locus/src/content.js` 的 `message` 监听和控制指令接收，`locus/background.js` 中发出 `command` 的路径需确认是否经过该通道。
- 测试：`scripts/test_e2e.py` 增加页面伪造消息被拒绝的用例。
- 范围外：加密存储记录、`tabs` 权限精简、Service Worker 持久化。
