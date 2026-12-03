# Tasks

## 1. 调试日志核心模块（单元测试验证）

- [x] 1.1 新增 `locus/src/debug-log.js`（实现默认关闭、`debugLog` 存储监听、50 条环形缓冲、错误消息截断与自身 `try/catch` 隔离，兼容 `globalThis.LocusDebug` 与 `module.exports`），并编写 Node 单元测试脚本验证开关默认关闭、开启后输出、超限环形淘汰与消息截断全部通过

## 2. 接入非预期异常路径（语法与静态检查）

- [x] 2.1 在 `locus/manifest.json`、`locus/background.js`（`importScripts`）和 `locus/options/options.html` 中加载 `debug-log.js`，按 design.md 分类清单将 `content.js`、`background.js`、`options.js` 的非预期异常 `catch` 接入 `LocusDebug.error`，保持预期容错 `catch` 静默以及 `data-locus-match-error` 兼容；运行 `node --check locus/src/*.js locus/background.js locus/options/options.js` 验证通过
- [x] 2.2 在 `locus/src/inject.js` 接入带频次上限与 `try/catch` 隔离的私有错误上报，在 `locus/src/content.js` 私有通道入口拦截 `__locusError` 并转交 `LocusDebug.error`（不进入 `ingest`）；检查 `inject.js` 所有 `fetch`/XHR 返回与异常重抛路径保持不变，运行 `node --check locus/src/inject.js locus/src/content.js` 验证通过

## 3. 端到端与区域评测验证

- [x] 3.1 在 `scripts/test_e2e.py` 新增端到端用例：验证默认状态下无 `[Locus` 调试输出且无页面错误；开启 `chrome.storage.local.set({ debugLog: true })` 后内部错误可被记录且不包含 `requestBody`/`responseBody`，且不增加请求列表条数；运行 `python3 scripts/test_e2e.py` 与 `python3 scripts/eval_regions.py` 确认全部通过

## 4. 回归与发布

- [x] 4.1 运行 `node scripts/test_url_rules.js`、`python3 scripts/eval_regions.py` 与 `python3 scripts/test_e2e.py`，确认全部检查通过（`ALL CHECKS PASSED`）
- [x] 4.2 按补丁版本规则升级版本号（z 加 1），同步更新 `locus/manifest.json`、`README.md`、`scripts/test_e2e.py` 面板版本断言，并在 `更新记录.md` 表头下方添加一条简明维护说明，运行 `python3 scripts/test_e2e.py` 最终验证
