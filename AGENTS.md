# AGENTS.md

Locus 是一个 Chrome Manifest V3 扩展，用于捕获当前页面的 `fetch` 和 `XMLHttpRequest`，并把响应字段与页面区域关联起来。扩展使用原生 JavaScript、HTML 和 CSS，源码可直接加载。用户功能和操作方式见 [README.md](README.md)。

## 代码入口

- `locus/manifest.json` 声明扩展权限、页面入口和内容脚本的加载顺序。`locus/` 是加载扩展时选择的目录。
- `locus/src/inject.js` 在 MAIN world 的 `document_start` 挂钩 `fetch` 和 XHR，通过 `window.postMessage` 发送捕获记录。修改挂钩时，保留页面原有的响应、响应流和异常行为。
- `locus/src/content.js` 在 ISOLATED world 接收记录、匹配 DOM，并通过 Shadow DOM 渲染标注、请求面板和右键菜单。修改页面扫描时，继续跳过扩展自身的节点，并保留扫描上限。
- `locus/background.js` 是 service worker，维护每个标签页的内存记录和角标，把弹窗指令转发给内容脚本。改动消息格式时，同步检查发送端和接收端。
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
| 全量隔离端到端回归测试（Chrome + Playwright） | `python3 scripts/test_e2e.py` |

- 浏览器测试、页面验证和区域评测统一通过 `ego-browser` skill 使用 `ego-lite`。先在 `ego-lite` 的 `chrome://extensions` 打开开发者模式，选择「加载已解压的扩展程序」并加载 `locus/`。修改代码后在扩展页重新加载扩展并刷新测试页。演示页在 `http://127.0.0.1:8765/`，区域评测页在 `http://127.0.0.1:8765/eval.html`。
- `scripts/eval_regions.py` 会自行启动演示服务（默认端口 `8765`），并通过 `ego-browser nodejs` 在 `ego-lite` 中运行评测，要求 `ego-lite` 已加载并启用 `locus/`。
- `scripts/test_e2e.py` 为独立的全量隔离回归脚本，需要本机已安装 Google Chrome、Python `playwright` 和 Node.js；脚本会自行启动演示服务（默认端口 `8765`）并使用临时 Chrome 配置目录，避免改动日常浏览器中的扩展配置，应与 `eval_regions.py` 分开运行。
- 修改区域匹配时，检查演示页和评测页的精确率与召回率。两页的预期区域在 `window.__locusExpect` 中，由 `test/score.js` 评分。
- 修改地址截断时，用 URL 规则单测覆盖规则行为，再验证设置页预览和实际复制结果。详情面板与右键菜单共用参数和响应格式化逻辑，修改时检查两个入口。cURL 使用完整 URL。
- 端到端测试会访问 JSONPlaceholder，并把截图和 JSON 报告写到本地 `screenshots/`。这个目录只留在本机，不进入 git。不要 `git add`、提交或推送 `screenshots/` 里的任何文件。需要给人看的截图复制到 Cursor artifacts（`/opt/cursor/artifacts`），并在 PR 描述里用 artifact 链接，不要把截图文件放进仓库。
