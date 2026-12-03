## Context

`inject.js` 在 MAIN world 运行，`content.js` 在 ISOLATED world 运行，两者都在 `document_start` 注入。二者唯一的共享介质是 DOM 与 window 事件，页面脚本同样可以访问。因此任何通过 DOM 传递的共享凭证，都有被更早运行的页面脚本截获的可能。能够做到的是：显著提高伪造和监听的门槛，并拒绝在凭证握手之后才运行的页面脚本。

## Goals / Non-Goals

**Goals:**
- 内容脚本拒绝没有有效凭证的消息。
- 捕获数据不通过固定类型的公开 `postMessage("*")` 暴露。

**Non-Goals:**
- 防御在 `document_start` 之前就已运行、并劫持原生 API 的恶意页面脚本。
- 加密或持久化记录。

## Decisions

1. **凭证生成与交付**：由内容脚本生成随机凭证，通过一次性自定义事件交给 MAIN 脚本；MAIN 脚本取得后，内容脚本停止接受握手。需先验证两个脚本在 `document_start` 的执行顺序是否稳定。
2. **传输方式**：使用以凭证命名的 `CustomEvent`（事件名随机），不使用固定的 `message` 类型，页面不知道事件名就无法监听。
3. **控制指令**：`__LOCUS_CMD_V1__` 同样走随机事件名；内容脚本内部（来自 `chrome.runtime` 的指令）不经过页面通道，需核对 `window.postMessage` 的控制路径是否仍被使用。
4. **降级**：握手失败时，不回退到公开 `postMessage`，直接停止捕获并在调试信息中提示。

## Risks / Trade-offs

- 脚本执行顺序不稳定导致握手失败、漏捕获 → 先做可行性验证，端到端测试覆盖 iframe 和 SPA 场景。
- 事件名泄露给页面后，伪造和监听重新可行 → 握手后移除交付痕迹，事件名不写入 DOM。
- 每个 frame 需要独立凭证（`all_frames: true`）→ 凭证按 frame 生成，不跨 frame 共享。

## Open Questions

- `__LOCUS_CMD_V1__` 在 `postMessage` 路径上是否仍有调用方？若没有，可直接删除而不是加凭证。
- 是否接受“握手失败即停止捕获”的降级策略？
