## Why

`locus/src/content.js` 目前已增长到 5800 余行，单一闭包内混杂了捕获中继、值提取、区域匹配、表格对齐、MutationObserver、约 600 行内联 CSS、区域标注浮层、字段列头与卡片、请求面板、响应放大弹窗和右键菜单。单文件过大导致定位代码慢、改动相互耦合、难以针对纯逻辑补充单元测试，也放大了后续优化（如增量重匹配与调试日志）的回归风险。

## What Changes

- 按职责将 `locus/src/content.js` 拆分为多个原生 JavaScript 文件，沿用扩展现有的 `manifest.json` 顺序加载方式，不引入打包器、构建步骤或第三方依赖。
- 将内联样式表、通用上下文与格式化工具、区域匹配与表格对齐、浮层与右键菜单、字段显示、请求面板与响应弹窗分别独立为模块；`content.js` 收敛为入口编排（捕获通道、命令分发、配置加载与 `boot()`）。
- 详情面板与右键菜单继续共用同一份参数、请求头与响应格式化逻辑，不出现双份实现。
- 严格保持所有用户可见行为、Shadow DOM 结构、调试属性（`data-locus-*`）、扫描上限与跳过扩展自身节点的逻辑不变；建议排在 `incremental-rematch` 之后实施以减少代码冲突。
- 升版类型：纯内部结构重构，不新增或改变用户功能，升级补丁版本（z 加 1）。

## Capabilities

### New Capabilities

无（纯内部结构重构，不引入新的外部行为契约；已在 `.openspec.yaml` 声明 `skip_specs: true`）。

### Modified Capabilities

无（不改变现有能力的外部行为）。

## Impact

- 代码：`locus/manifest.json`（更新 ISOLATED world `content_scripts.js` 加载顺序）、`locus/src/content.js` 及新增的拆分模块文件（位于 `locus/src/`）。
- 页面行为、性能与权限：零权限变更；不改变页面行为与区域匹配结果；模块仍在同一 ISOLATED world 顺序执行，无额外运行时网络或解析开销。
- 测试：`node scripts/test_url_rules.js`、`python3 scripts/eval_regions.py`、`python3 scripts/test_e2e.py` 全量回归必须与拆分前保持一致（精确率、召回率与全部 E2E 断言不退化）。
- 范围外：借重构顺带修改匹配算法、样式改版、后台 Service Worker 重构或引入 ES Module 打包构建。
