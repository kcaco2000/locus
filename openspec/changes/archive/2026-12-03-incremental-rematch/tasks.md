## 1. 基线测量

- [x] 1.1 在演示页构造持续样式动画和高频文本更新场景，记录重匹配耗时和次数作为基线
- [x] 1.2 运行 `python3 scripts/eval_regions.py`，记录精确率和召回率基线

## 2. 变更过滤

- [x] 2.1 在 `startObserver` 中过滤与匹配无关的属性变化
- [x] 2.2 增加评测页用例：隐藏、显示、`class` 切换可见性后区域正确更新

## 3. 缓存与增量

- [x] 3.1 为 `buildOwnerMap` 增加按记录版本失效的缓存
- [x] 3.2 评估子树增量收集；增加全量与增量命中集合对比测试
- [x] 3.3 增量路径异常时回退到全量重匹配

## 4. 验证与发布

- [x] 4.1 运行 `node scripts/test_url_rules.js`、`python3 scripts/eval_regions.py`、`python3 scripts/test_e2e.py`
- [x] 4.2 对比基线，确认精确率和召回率不下降，耗时下降
- [x] 4.3 升补丁版本：同步 `manifest.json`、`README.md`、`scripts/test_e2e.py`，并更新 `更新记录.md`
