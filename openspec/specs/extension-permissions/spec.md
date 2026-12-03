# extension-permissions Specification

## Purpose

约束扩展的最小权限声明，以及在不声明 `tabs` 权限的前提下，工具栏图标点击、快捷键触发、受限页面忽略和设置页跳转的外部可验证行为。

## Requirements

### Requirement: 清单不声明 tabs 权限
扩展清单（`manifest.json`）SHALL NOT 在 `permissions` 中声明 `tabs` 权限。

#### Scenario: 检查扩展权限清单
- **WHEN** 读取已加载扩展的 `manifest.json`
- **THEN** `permissions` 数组不包含 `"tabs"`

### Requirement: 无 tabs 权限时工具栏图标与快捷键正常开关面板
在普通 HTTP/HTTPS 页面中，点击工具栏图标或触发 `_execute_action` 快捷键（即使事件参数未附带 `tab.url`）SHALL 正常打开或关闭请求面板。

#### Scenario: 点击工具栏图标开关面板
- **WHEN** 在本地演示页触发工具栏点击操作
- **THEN** 请求面板打开；再次触发后请求面板关闭

#### Scenario: 快捷键回调未携带页面地址
- **WHEN** `handleActionClick` 收到不含 `url` 字段的标签页对象或空参数
- **THEN** 后台查询当前活动标签页并成功切换请求面板状态

### Requirement: 受限页面与快捷键设置页跳转不受影响
无 `tabs` 权限时，在浏览器受限页面触发扩展操作 SHALL 被静默忽略，设置页跳转到快捷键管理页 SHALL 正常工作。

#### Scenario: 受限页面忽略开关指令
- **WHEN** 在 `chrome://extensions` 等受限页面触发工具栏点击
- **THEN** 不抛出未捕获异常，也不误触发其他页面状态变化

#### Scenario: 设置页打开 Chrome 快捷键配置
- **WHEN** 用户在扩展设置页点击修改快捷键按钮
- **THEN** 浏览器打开新标签页并导航至 `chrome://extensions/shortcuts`
