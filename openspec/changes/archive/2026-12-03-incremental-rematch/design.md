## Context

当前流程：MutationObserver 收集变更 → `scheduleMatch` 防抖 120ms → `flushMutations` → `rematchRecords`。`rematchRecords` 每次调用 `collectTexts()`（全页 TreeWalker，含 `getComputedStyle` 判断可见性和组合数字探测）、`buildOwnerMap()`、`matchRecord`（字段匹配已用 `fieldMatchCache` 复用）、`reconcileTables()` 和 `reconcileRequestRegions()`。已观察到：字段匹配本身基本是增量的，开销主要在文本收集和归属表。

## Goals / Non-Goals

**Goals:**
- 减少无关变更和重复计算带来的 CPU 开销。
- 结果与现状一致，区域评测精确率和召回率不下降。

**Non-Goals:**
- 不改变评分规则、表格对齐算法和 UI。
- 不拆分 `content.js`。

## Decisions

1. **变更过滤**：在 `startObserver` 回调中，对 `attributes` 变化只保留可能影响可见性的情况（`hidden`、`style` 中 `display`/`visibility`/`opacity` 变化、`class` 变化需要实测）。无法判断时按相关处理，避免漏匹配。
2. **归属表缓存**：用记录集合的版本号（新增、更新、清空、丢弃时递增）作为缓存键，版本不变时复用 `buildOwnerMap` 的结果。
3. **子树增量收集**：先实现“全量收集 + 复用上一轮节点对象”（现状已部分做到），再评估“只重收集变更子树”。若增量收集在虚拟列表、Shadow DOM 页面上结果不一致，则只保留前两项。
4. **回退策略**：增量路径出现异常或节点已脱离文档时，回退到全量重匹配。

## Risks / Trade-offs

- 变更过滤可能漏掉间接影响可见性的 CSS 变化 → 保守判定，并用评测页中的隐藏和显示用例验证。
- 增量收集与全量结果不一致 → 增加对比测试，在测试中同时跑两种路径并比较命中集合。
- 缓存失效遗漏 → 版本号集中在记录写入入口递增。

## Open Questions

- 是否需要在页面隐藏（`document.hidden`）时暂停重匹配，恢复时补一次？
