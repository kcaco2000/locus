## 1. 可行性验证

- [x] 1.1 搜索 `__LOCUS_CMD_V1__` 的所有发送方，确认是否可以删除或需要保留
- [x] 1.2 验证 MAIN 与 ISOLATED 脚本在 `document_start` 的执行顺序，包括主页面、iframe 和 SPA 路由切换
- [x] 1.3 验证页面脚本能否在握手之前截获事件名；记录结论到 design.md

## 2. 实现

- [x] 2.1 内容脚本生成随机凭证并完成一次性握手
- [x] 2.2 `inject.js` 的 `publish` 改用随机事件名传输，保持原有 try/catch 保护
- [x] 2.3 `content.js` 校验消息凭证，丢弃无效消息
- [x] 2.4 同步检查 `background.js` 与 `content.js` 的消息格式，确认发送端和接收端一致

## 3. 测试

- [x] 3.1 端到端：页面伪造捕获消息和控制消息后，记录和界面不变
- [x] 3.2 端到端：页面监听 `message` 事件收不到捕获记录
- [x] 3.3 端到端：`fetch`、XHR、失败请求、iframe 内请求仍被正常捕获
- [x] 3.4 运行 `node scripts/test_url_rules.js` 和 `python3 scripts/test_e2e.py`

## 4. 发布

- [x] 4.1 升补丁版本：同步 `manifest.json`、`README.md`、`scripts/test_e2e.py`，并更新 `更新记录.md`
