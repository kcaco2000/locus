# capture-channel Specification

## Purpose

保证 MAIN world 的请求挂钩与内容脚本之间传输的捕获数据和控制指令可信且不对页面暴露：页面脚本既不能伪造记录或指令，也不能读取捕获内容。

## Requirements

### Requirement: 拒绝页面伪造的捕获记录
扩展 SHALL 只接受由自身挂钩产生的捕获记录；页面脚本发送的同格式消息 MUST 被忽略。

#### Scenario: 页面伪造捕获消息
- **WHEN** 页面脚本向 `window` 发送与捕获通道同类型的消息
- **THEN** 请求面板的记录列表和角标计数不变化

#### Scenario: 正常请求仍被捕获
- **WHEN** 页面通过 `fetch` 或 `XMLHttpRequest` 发起请求
- **THEN** 该请求出现在请求面板中，与变更前一致

### Requirement: 拒绝页面伪造的控制指令
开关面板、开关标注和清空记录等控制指令 SHALL 只能由扩展自身发出。

#### Scenario: 页面伪造控制消息
- **WHEN** 页面脚本发送控制指令消息，例如清空记录
- **THEN** 记录和界面状态不变

### Requirement: 捕获数据不能被普通页面监听读取
捕获的请求头、请求体和响应体 MUST NOT 通过页面脚本可直接监听的 `message` 事件传输。

#### Scenario: 页面监听 message 事件
- **WHEN** 页面脚本注册 `message` 监听器后发起请求
- **THEN** 监听器收不到包含响应体的捕获记录

### Requirement: 保持页面原有行为
通道变更 SHALL NOT 改变页面 `fetch` 和 `XMLHttpRequest` 的响应、响应流和异常行为。

#### Scenario: 请求失败
- **WHEN** 页面请求因网络错误失败
- **THEN** 页面收到与未安装扩展时相同的异常，且记录中包含错误信息
