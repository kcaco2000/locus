# AGENTS.md

Locus 是一个 Chrome Manifest V3 扩展，用于捕获当前页面的 `fetch` 和 `XMLHttpRequest`，并把响应字段与页面区域关联起来。扩展使用原生 JavaScript、HTML 和 CSS，源码可直接加载。用户功能和操作方式见 [README.md](README.md)。

## 代码入口

- `locus/manifest.json` 声明扩展权限、页面入口和内容脚本的加载顺序。`locus/` 是加载扩展时选择的目录。
- `locus/src/inject.js` 在 MAIN world 的 `document_start` 挂钩 `fetch` 和 XHR，通过内容脚本握手下发的随机事件名私有 `CustomEvent` 发送捕获记录。修改挂钩时，保留页面原有的响应、响应流和异常行为。
- ISOLATED world 内容脚本按 `manifest.json` 顺序拆分为 `debug-log.js`、`url-rules.js`、`field-mode.js`、`duration.js`、`response-view.js`、`content-styles.js`、`content-core.js`、`table-align.js`、`matcher.js`、`overlay.js`、`field-display.js`、`inspect.js`、`response-modal.js`、`panel.js` 与装配入口 `content.js`，通过 Shadow DOM 渲染标注、检查器、请求面板和右键菜单。修改页面扫描时，继续跳过扩展自身的节点，并保留扫描上限。
- `locus/background.js` 是 service worker，配合 `locus/src/tab-state.js` 仅维护每页的轻量记录 ID 列表与界面状态并持久化到 `chrome.storage.session`（不存请求/响应正文），同时维护角标并响应工具栏点击。改动消息格式时，同步检查发送端和接收端。
- `locus/options/` 是地址截断设置页。设置预览和内容脚本共用 `locus/src/url-rules.js`，规则通过 `chrome.storage.sync` 保存。点击工具栏图标会打开或关闭当前页的请求面板；区域标注、字段显示、重新加载和版本都在面板里。

## 版本更新规则

Locus 使用 `x.y.z` 版本号。

- `x` 是大版本号，当前为 `1`。提升大版本号时，`y` 和 `z` 归零。
- `y` 是小版本号。新增功能或扩展现有功能时，`y` 加 1，`z` 归零。
- `z` 是补丁版本号。修复 bug 或进行其他不涉及功能新增或扩展的更新时，`z` 加 1。

升版时同步更新 `locus/manifest.json` 的 `version`、`README.md` 的当前版本和 `scripts/test_e2e.py` 的面板版本断言。面板显示的版本号直接读取 `manifest.json`。

每次升版在 [更新记录.md](更新记录.md) 的表头下方添加该版本，简要记录用户可见的主要变更。

## 开发与验证

以下命令均从仓库根目录运行。

| 场景 | 命令 |
| --- | --- |
| 本地演示 | `python3 test/server.py` |
| URL 规则单测 | `node scripts/test_url_rules.js` |
| 区域匹配精确率和召回率评测（ego-lite） | `python3 scripts/eval_regions.py` |
| 区域准确度与增量匹配回归（ego-lite） | `python3 scripts/test_region_accuracy.py` |
| 全量隔离端到端回归测试（Chrome 无头 + Playwright） | `python3 scripts/test_e2e.py` |

- 浏览器测试、页面验证、区域评测和区域准确度回归统一通过 `ego-browser` skill 使用 `ego-lite`。先在 `ego-lite` 的 `chrome://extensions` 打开开发者模式，选择「加载已解压的扩展程序」并加载 `locus/`。演示页在 `http://127.0.0.1:8765/`，区域评测页在 `http://127.0.0.1:8765/eval.html`。
- `scripts/eval_regions.py` 与独立运行的 `scripts/test_region_accuracy.py` 会自行启动演示服务（默认端口 `8765`，带 `Cache-Control: no-store`），并在 `ego-lite` 中自动重新加载 `locus/` 后运行，不改动日常浏览器中的扩展存储配置。
- `scripts/test_e2e.py` 为独立的全量隔离回归脚本，需要本机已安装 Google Chrome、Python `playwright` 和 Node.js；脚本会自行启动演示服务（默认端口 `8765`）并使用临时 Chrome 配置目录以 `--headless=new` 无头模式运行（如需可见窗口调试可设置 `RA_HEADED=1`），避免改动日常浏览器中的扩展配置，应与 `ego-lite` 脚本分开运行。
- 修改区域匹配时，检查演示页和评测页的精确率与召回率。两页的预期区域在 `window.__locusExpect` 中，由 `test/score.js` 评分。
- 修改地址截断时，用 URL 规则单测覆盖规则行为，再验证设置页预览和实际复制结果。详情面板与右键菜单共用参数和响应格式化逻辑，修改时检查两个入口。cURL 使用完整 URL。
- 端到端测试会访问 JSONPlaceholder，并把截图和 JSON 报告写到本地 `screenshots/`。这个目录只留在本机，不进入 git。不要 `git add`、提交或推送 `screenshots/` 里的任何文件。需要给人看的截图复制到 Cursor artifacts（`/opt/cursor/artifacts`），并在 PR 描述里用 artifact 链接，不要把截图文件放进仓库。
