# debug-logging Specification

## Purpose

约束扩展在非预期内部异常发生时的受控诊断日志能力，确保默认完全静默、不泄露捕获的请求或响应正文，并在开启调试开关时可定位故障。

## Requirements

### Requirement: 调试日志默认静默且受开关控制
调试日志 SHALL 默认关闭；仅当本地存储键 `debugLog` 显式设为 `true` 时，扩展才输出诊断调试日志。

#### Scenario: 默认状态下不向控制台输出调试日志
- **WHEN** `debugLog` 未设置或为 `false`，在演示页正常加载并交互
- **THEN** 扩展不产生未捕获页面错误，也不输出 `[Locus]` 调试日志

#### Scenario: 开启调试开关后可记录内部异常
- **WHEN** 通过 `chrome.storage.local` 将 `debugLog` 设为 `true` 并触发受监控的内部异常路径
- **THEN** 诊断记录包含异常作用域和错误消息，并输出带 `[Locus]` 前缀的调试日志

### Requirement: 错误记录有界且不包含请求或响应正文
内部错误记录 SHALL 限制最大保留条数，且 MUST NOT 包含捕获请求的 `requestBody`、`responseBody` 或敏感头信息。

#### Scenario: 连续异常不会无限占用内存
- **WHEN** 同一页面短时间内连续触发超过缓冲区上限的内部异常
- **THEN** 缓冲区长度不超过约定上限（仅保留最近记录），页面与扩展仍保持可响应

#### Scenario: 挂钩侧异常不混入请求列表
- **WHEN** `inject.js` 通过私有通道上报内部错误事件
- **THEN** 该错误仅进入调试日志通道，不会出现在请求面板列表或工具栏角标计数中

### Requirement: 兼容现有匹配错误属性并保持页面语义不变
接入调试日志 SHALL 保持 `data-locus-match-error` 调试属性行为，且 SHALL NOT 改变页面 `fetch`/`XMLHttpRequest` 的响应、响应流和原有异常语义。

#### Scenario: 区域评测错误检测仍兼容
- **WHEN** 运行区域评测脚本读取 `locus-root` 的 `data-locus-match-error`
- **THEN** 正常页面该属性为空，异常时仍可按既有约定读取

#### Scenario: MAIN world 挂钩异常不影响页面请求
- **WHEN** 页面发起正常或失败的 `fetch`/`XMLHttpRequest` 请求
- **THEN** 页面收到的响应、响应流或网络异常与未安装扩展时一致
