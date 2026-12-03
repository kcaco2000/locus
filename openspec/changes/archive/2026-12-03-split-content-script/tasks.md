# Tasks

## 1. 基础设施与无状态抽取（语法与单测验证）

- [x] 1.1 抽出 `locus/src/content-styles.js`（承载内联 `CSS`）与 `locus/src/content-core.js`（承载常量、共享 `state` 构造、通用 DOM/URL 工具及详情面板与右键菜单共用的参数/响应/cURL 格式化函数），同步更新 `locus/manifest.json` 加载顺序；运行 `node --check locus/src/*.js` 与 `node scripts/test_url_rules.js` 验证无语法错误
- [x] 1.2 为 `content-core.js` 中的纯工具函数（如 URL 规范化、参数/响应格式化）确认可通过 Node 加载且结果与原实现一致（编写临时或常驻检查脚本并运行通过）

## 2. UI 模块拆分（端到端界面验证）

- [x] 2.1 抽出 `locus/src/response-modal.js` 与 `locus/src/field-display.js`，通过 `ctx` 注入到 `content.js` 并更新 `manifest.json`；运行 `node --check locus/src/*.js` 与 `python3 scripts/test_e2e.py` 验证弹窗放大查看、卡片与列头字段显示用例全部通过
- [x] 2.2 抽出 `locus/src/overlay.js`（Shadow DOM 宿主、区域标注浮层、右键菜单）与 `locus/src/panel.js`（请求列表、详情、过滤、隐藏接口、缩放拖动），确保详情面板与右键菜单共用 `content-core.js` 格式化逻辑；运行 `python3 scripts/test_e2e.py` 验证面板交互、右键菜单复制和浮层标注用例全部通过

## 3. 匹配与观察层拆分（区域评测与全量验证）

- [x] 3.1 抽出 `locus/src/table-align.js` 与 `locus/src/matcher.js`（保留 `isOurNode` 跳过逻辑与 `MAX_SCAN_NODES` 上限），`locus/src/content.js` 收敛为捕获通道、命令监听、配置加载、`updateDebug` 与 `boot()` 装配入口；运行 `node --check locus/src/*.js` 并核对 `manifest.json` 中所有路径均存在
- [x] 3.2 运行 `python3 scripts/eval_regions.py` 核对演示页与评测页精确率和召回率，确认与拆分前完全一致

## 4. 全量回归与发布

- [x] 4.1 运行 `node scripts/test_url_rules.js`、`python3 scripts/eval_regions.py` 与 `python3 scripts/test_e2e.py`，确认全部检查通过（`ALL CHECKS PASSED`）
- [x] 4.2 按补丁版本规则升级版本号（z 加 1），同步更新 `locus/manifest.json`、`README.md`、`scripts/test_e2e.py` 面板版本断言，并在 `更新记录.md` 表头下方添加一条简明维护说明，运行 `python3 scripts/test_e2e.py` 最终验证
