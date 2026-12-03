## Why

页面发生 DOM 变化时，`flushMutations` 在 120ms 防抖后会调用 `rematchRecords`，每次都重新遍历整个页面文本（`collectTexts`）、重建全部记录的归属表（`buildOwnerMap`）并重新对齐所有表格。字段匹配结果虽然已有 `fieldMatchCache`，但前面的全量扫描仍在每次变更时执行。动画、轮询、虚拟列表等频繁变更的页面会因此持续占用 CPU。

## What Changes

- 重匹配先判断本批变更是否可能影响匹配结果（文本、可见性、结构变化），与匹配无关的变更（例如纯样式动画）不再触发全量重匹配。
- `buildOwnerMap` 的结果按记录集合缓存，只在记录新增、更新或清空时重建。
- 文本收集在可行时只重新读取变更子树，其余节点沿用上一次快照。
- 重匹配结果必须与全量重匹配一致，不改变区域标注的精确率和召回率。
- 升版类型：不新增用户功能，升级补丁版本（z 加 1）。

## Capabilities

### New Capabilities

- `region-matching`: 页面变化后区域标注的刷新行为、性能边界和结果一致性。

### Modified Capabilities

无（`openspec/specs/` 目前没有已有能力）。

## Impact

- 代码：`locus/src/content.js` 的 `flushMutations`、`startObserver`、`rematchRecords`、`collectTexts`、`buildOwnerMap`。
- 测试：`scripts/test_e2e.py`、`scripts/eval_regions.py`、演示页和评测页的 `window.__locusExpect`。
- 范围外：拆分 `content.js`、表格对齐算法本身、字段评分规则。
