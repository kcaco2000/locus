# Tasks

## 1. 权限精简与后台路径核查（静态检查）

- [x] 1.1 从 `locus/manifest.json` 的 `permissions` 中移除 `"tabs"`，检查 JSON 格式合法且不包含多余权限（用 `node -e 'const m=require("./locus/manifest.json"); if (m.permissions.includes("tabs")) process.exit(1)'` 验证）
- [x] 1.2 核查 `locus/background.js` 的 `handleActionClick` 与 `togglePanel`，确认在无 `tabs` 权限下对 `tab.url` 缺失、受限页面及普通页面均可正确分支，运行 `node --check locus/background.js` 验证无语法错误

## 2. 端到端行为验证（Chrome + Playwright）

- [x] 2.1 在 `scripts/test_e2e.py` 新增权限与场景断言：校验已加载清单不含 `"tabs"` 权限，并补充向 `handleActionClick` 仅传入 `{ id }`（不含 `url`）以及不传参数时的面板切换测试；运行 `python3 scripts/test_e2e.py` 验证工具栏点击、无 `url` 快捷键路径、受限页面忽略和打开 `chrome://extensions/shortcuts` 全部通过
- [x] 2.2 若 2.1 中任一场景因缺少临时活动标签授权失败，按 design.md 方案补充无警告的 `"activeTab"` 权限并重新运行 `python3 scripts/test_e2e.py` 验证通过

## 3. 回归与发布

- [x] 3.1 运行 `node scripts/test_url_rules.js` 与完整 `python3 scripts/test_e2e.py`，确认全部用例通过（`ALL CHECKS PASSED`）
- [x] 3.2 按补丁版本规则升级版本号（z 加 1），同步更新 `locus/manifest.json`、`README.md`、`scripts/test_e2e.py` 面板版本断言，并在 `更新记录.md` 表头下方添加一条面向用户的变更说明，运行 `python3 scripts/test_e2e.py` 最终验证
