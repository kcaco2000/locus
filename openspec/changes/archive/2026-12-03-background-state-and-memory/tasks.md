# Tasks

## 1. 后台状态存储与精简协议（单元测试/语法验证）

- [x] 1.1 梳理并收口 `locus/background.js` 与 `locus/src/content.js` 的消息类型：将 `capture` 精简为仅传 `{ id }` 摘要（后台兼容旧字段），新增 `clear-records`、`tab-reset` 与顶层 `get-summary`，移除无调用方的旧弹窗消息分支；运行 `node --check locus/background.js locus/src/content.js` 验证无语法错误
- [x] 1.2 在 `locus/background.js` 实现基于 `chrome.storage.session` 的水合加载、防抖串行写回、单页 500 条上限与全局标签页/字节预算淘汰；抽离纯状态管理辅助逻辑或编写 Node 单测脚本验证裁剪、去重和超限淘汰行为全部通过

## 2. 生命周期与角标同步（端到端验证）

- [x] 2.1 在 `locus/src/content.js` 的 `clearAll()` 发送 `clear-records`、顶层 `boot()` 发送 `tab-reset`，并在 `chrome.runtime.onMessage` 中支持轻量 `get-summary`；在 `locus/background.js` 的 `onActivated` 中对缺失状态执行回补；在 `scripts/test_e2e.py` 新增端到端用例验证：面板清空后角标归零、隐藏接口后角标扣减、刷新页面后计数重置不累加
- [x] 2.2 在 `scripts/test_e2e.py` 新增端到端用例验证：后台会话存储不包含 `requestBody`/`responseBody`，且模拟清空后台内存态后重新激活标签页能从 `chrome.storage.session` 恢复角标与 UI 状态；运行 `python3 scripts/test_e2e.py` 确认全部通过

## 3. 回归与发布

- [x] 3.1 运行 `node scripts/test_url_rules.js` 与完整 `python3 scripts/test_e2e.py`，确认现有与新增断言全部通过（`ALL CHECKS PASSED`）
- [x] 3.2 按补丁版本规则升级版本号（z 加 1），同步更新 `locus/manifest.json`、`README.md`、`scripts/test_e2e.py` 面板版本断言，并在 `更新记录.md` 表头下方添加一条面向用户的变更说明，运行 `python3 scripts/test_e2e.py` 最终验证
