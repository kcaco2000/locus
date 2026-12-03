# Design

## Context

详见 [proposal.md](proposal.md)。当前 `locus/manifest.json` 已经采用多文件顺序加载原生脚本的模式：
`["src/url-rules.js", "src/field-mode.js", "src/duration.js", "src/response-view.js", "src/content.js"]`。
这些脚本按数组顺序在同一个 ISOLATED world 的 `globalThis` 下执行，并通过 `globalThis.Locus*` 命名空间共享接口（纯函数模块同时兼容 `module.exports` 供 Node 单测直接引用）。

当前 `content.js`（5829 行）内部天然存在清晰分段：
- L1–131：常量、共享 `state` 与通用工具函数
- L132–176：捕获通道与 `ingest`
- L177–732：值提取、数字形态、DOM 扫描与几何辅助
- L733–1382：区域映射、表格/键值表对齐与冲突消解
- L1383–1457：MutationObserver 调度
- L1458–2213：内联 `CSS`（约 600 行）、Shadow DOM 宿主与区域标注浮层
- L2214–3323：字段显示（列头、行头、悬浮卡片、复制）
- L3324–4600：请求面板（过滤、隐藏接口、列表/详情、参数与响应格式化、缩放拖动）
- L4601–5168：响应放大弹窗与面板渲染
- L5169–5466：区域右键菜单
- L5467–5829：命令监听、配置加载、`updateDebug` 与 `boot()`

## Goals / Non-Goals

**Goals:**
- 将单文件拆分为职责单一、每个文件尽量控制在 400–1200 行以内的原生 JS 模块。
- 保持单向依赖关系清晰，避免循环依赖与隐式全局污染。
- 支持分步迁移，每拆出一组模块即可立即跑语法检查与端到端回归，随时可验证、可回退。
- 区域匹配的精确率与召回率预期为 **0 变化**（逻辑原样搬迁，不做算法改动）。

**Non-Goals:**
- 不使用 `type="module"` 或打包工具（MV3 content scripts 直接声明静态 JS 列表最稳定，且满足零构建约束）。
- 不在本次拆分中改动任何匹配评分、CSS 视觉效果或消息格式。

## Decisions

1. **采用单一内部注册表 `globalThis.__LocusApp` + 显式上下文传递**
   - 方案：新增轻量引导层（如 `src/content-core.js`），初始化统一命名空间与共享运行时上下文 `ctx`（持有常量、`state`、跨模块回调槽位以及通用纯工具 `esc`、`urlPath`、`isOurNode`、`isVisible`、`cssPath` 等）。各功能模块以工厂函数注册到命名空间（如 `createMatcher(ctx)`、`createOverlay(ctx)`、`createFieldDisplay(ctx)`、`createPanel(ctx)`），最后由 `content.js` 按顺序装配并调用 `boot()`。
   - 备选方案：把几十个内部函数直接挂在 `globalThis` 上互相调用。那样会导致隐式全局依赖难以追踪；使用显式 `ctx` 与工厂注入可以把模块间调用边界收敛到清晰的方法表上。

2. **模块划分与加载顺序**
   - `src/content-styles.js`：仅导出 Shadow DOM 内联 `CSS` 文本（约 600 行），零逻辑依赖。
   - `src/content-core.js`：常量（含 `MAX_SCAN_NODES`、`MAX_RECORDS`、`SKIP_TAGS`）、共享 `state` 构造、通用 DOM/URL/转义工具与共享的请求参数/响应/cURL 格式化函数（同时服务详情面板和右键菜单）。
   - `src/table-align.js`：表格与键值表对齐逻辑（`alignRecord`、`reconcileTables`、`alignKeyValueTables` 及单元格匹配辅助）。
   - `src/matcher.js`：值提取、数字形态、`collectTexts`、容器提升、区域匹配、冲突消解与 MutationObserver。
   - `src/overlay.js`：Shadow DOM 宿主创建、`toast`、区域标注浮层渲染、可见性监听与右键菜单。
   - `src/field-display.js`：列头标注、行头、悬浮字段卡片、剪贴板写入辅助。
   - `src/response-modal.js`：响应放大弹窗查看器。
   - `src/panel.js`：请求列表/详情面板、搜索过滤、隐藏接口管理、拖动与四边缩放。
   - `src/content.js`：捕获通道握手、`ingest`、模块装配、`chrome.runtime.onMessage` 命令入口、存储加载、`updateDebug` 与 `boot()`。
   - 备选方案：拆得更细（20+ 个小文件）。文件过多会增加 `manifest.json` 维护成本和跨文件跳转负担；按上述 8 个模块 + 入口文件划分，粒度与现有 `url-rules.js` / `response-view.js` 保持一致。

3. **渐进式按层搬迁，逐批回归**
   - 方案：先搬零逻辑依赖的 `content-styles.js` 和纯工具 `content-core.js`，再搬独立的 `response-modal.js`、`field-display.js`、`overlay.js`、`panel.js`，最后搬核心匹配层 `table-align.js` 与 `matcher.js`。每一步都确保扩展可加载且不改变外部行为。
   - 实施顺序建议：优先完成 `incremental-rematch` 后再执行本重构，避免两个变更同时大改匹配代码产生冲突。

## Risks / Trade-offs

- [跨模块互相调用（例如 `overlay` 双击打开 `panel`、`panel` 点击隐藏触发 `matcher.rematchRecords`）在初始化顺序上容易出现未定义引用] → 在 `content.js` 装配阶段先构造完整 `ctx` 和模块实例，再通过 `ctx` 暴露稳定回调，事件绑定和 `boot()` 在所有模块装配完成后才执行。
- [遗漏 `isOurNode` 或 `MAX_SCAN_NODES` 引用导致扫描失控] → 常量和 `isOurNode` 统一放在 `content-core.js` 中集中维护，拆分后用 `eval_regions.py` 与 `test_e2e.py` 全量校验。
- [详情面板与右键菜单的格式化逻辑意外分叉] → 格式化函数统一抽进 `content-core.js`（或独立 `formatters.js`），两个模块共用同一函数引用。
- [多文件加载顺序写错导致扩展启动报错] → `manifest.json` 按「纯常量/样式 → 工具 → 匹配 → UI → 入口」严格排序，并用脚本校验 `manifest.json` 列出的每个文件均存在且通过 `node --check`。
