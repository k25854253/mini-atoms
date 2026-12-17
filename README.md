# Mini Atoms

用一句话生成可运行的 **React + Vite 多文件项目**。在浏览器中直接试用、按文件查看代码，继续用对话修改，也可以下载整个工程在本地运行。

**[打开在线 Demo](https://mini-atoms.k25854253.workers.dev/)** · 免注册 · 支持手机和电脑

## 快速体验

1. 选「SLO 计算器」，点击「生成应用」。示例只填入需求，Workers AI 会实时生成项目。
2. 切到「代码」，查看 `src/App.jsx` 如何引用 `src/Panel.jsx`，再查看独立的样式和工程配置。手机上可用文件选择框切换。
3. 回到「预览」，添加 12 和 18 分钟两笔中断。刷新页面，核对记录仍在。30 天、99.9% 可用性的中断预算为 43.2 分钟，剩余 13.2 分钟。
4. 追加「增加 99.95% 和 99.99% 的预算对比，保留已有记录」。在 V2 核对两项目标的总预算，分别为 21.6 和 4.32 分钟。
5. 从「版本历史」恢复 V1。恢复后生成 V3，V2 仍可找回。各版本共用当前记录，恢复代码无法撤销已删除的数据。

在手机上，切到「对话修改」发送新需求。也可以自由描述一个记账本、计时器或任务看板。当前支持本地交互的单页应用，不提供外部接口、登录或服务端数据库。

## 下载并运行生成的工程

点击「下载 ZIP」，解压后检查源代码。使用 Node.js 24，在包含 `package.json` 的目录中执行以下命令。

```bash
npm install
npm run dev
```

如需验证生产构建，在该目录执行 `npm run build`，再用 `npm run preview` 预览构建结果。

| 文件 | 来源与作用 |
| --- | --- |
| `src/App.jsx` | 模型生成。管理状态、事件和主界面，引用 Panel |
| `src/Panel.jsx` | 模型生成。通过 props 接收数据，渲染明细、结果或控件 |
| `src/styles.css` | 模型生成。定义布局、颜色与响应式样式 |
| `src/main.jsx` | 平台提供。挂载 React 应用、加载样式、为独立运行提供本机存储 |
| `index.html` | 平台提供。包含挂载节点和模块入口 |
| `package.json` | 平台提供。固定依赖版本和 Vite 开发、构建、预览命令 |

每个新版项目都保存完整的六个文件。旧版单文件项目仍能查看、恢复和下载 HTML，首次成功修改后生成多文件版本。

## 从生成到运行

1. **生成**　工作台将需求发送到 `POST /api/generate`。修改时附带当前源文件，Worker 通过 AI 绑定调用 Qwen2.5 Coder 32B。
2. **验证**　Worker 解析三个独立的源文件，检查组件引用、交互控件、存储调用和常见违规依赖。结构检查未通过时，附带检查意见重试一次。每次输出上限 3,000 个 token，整次请求最多等待 75 秒。
3. **组装与预览**　平台补齐固定入口和依赖清单。浏览器使用 Sucrase 转换 JSX 和模块语法，加载本地打包的 React 运行时，在受限 iframe 中试运行。在线预览与 ZIP 共用同一份源码，预览无需在线安装依赖。
4. **保存版本**　等待应用加载完成后再观察 400 毫秒。编译失败、启动报错、页面为空或 6 秒内未就绪时，保留上一个可用版本。启动检查无法证明业务逻辑正确，仍需实际操作验证。

## 数据与隐私

- 项目、版本和记录都保存在当前浏览器的 `localStorage` 中。复制项目网址无法分享本机记录，清除站点数据会删除项目。
- 修改时模型接收需求和三个应用源文件。旧项目升级时会传入旧版 HTML。工作台不会把应用内的记录附加到请求或 ZIP。需求中写入的内容可能出现在代码里，请勿输入密码、密钥或客户资料。
- 预览通过专用 `MessageChannel` 读写当前项目的状态。工作台检测到其他页面已改写记录、空间不足或存储损坏时会提示。版本之间的字段兼容性取决于生成结果。
- 独立运行的项目使用自己的本机存储。下载的代码脱离工作台沙箱，运行或分享前请先审查。沙箱与内容安全策略只能降低风险。

## 开发 Mini Atoms 工作台

以下命令用于本仓库。需要 Node.js 24、npm，以及可使用 Workers AI 的个人 Cloudflare 账号。

```bash
npm ci
npm test
npm run check
npx wrangler login
npm run dev
```

测试使用模拟模型响应。Wrangler 在开发和部署前自动运行 `npm run build`，将编译器、React 运行时与 ZIP 工具打包到 `public/dist/`。`npm run check` 只做部署预检。本地开发使用远程 AI 绑定，真实生成会消耗账号额度。

```bash
# 检查服务配置，不调用模型
npm run smoke -- --health http://localhost:8787

# 真实调用一次生成接口，验证项目文件结构
npm run smoke -- http://localhost:8787
```

<details>
<summary>部署与运行限制</summary>

- **首次部署**　macOS 上可运行 `bash deploy.sh`。脚本在临时目录中安装依赖并运行测试，确认个人 Workers Free 方案后输入 `FREE` 新建一个带随机后缀的 Worker。可跳过最后的 GitHub 发布步骤。每次完整执行都会新建站点。
- **更新已有站点**　使用 Git 集成时，生产分支提交会触发测试和部署。手动更新时，先核对个人账号和 `wrangler.jsonc` 的服务名，再运行 `npm ci`、`npm test` 和 `npm run deploy`。
- **用量**　公开生成接口消耗站点所有者的额度。每个 Cloudflare 边缘位置分别按每个 IP 每分钟 5 次、合计每分钟 15 次近似限流。超限返回 `429`。该限制无法充当全局预算上限。
- **暂停生成**　将 `GENERATION_ENABLED` 改为字符串 `"false"` 后重新部署。生成和就绪检查会返回 `503`，已保存在浏览器里的项目仍可预览和恢复。

</details>

[生成服务](src/worker.js) · [工程结构](src/project.js) · [编译与导出](src/compiler.js) · [工作台](public/studio.js) · [沙箱](public/preview.js) · [测试](test/) · [Workers AI 用量](https://developers.cloudflare.com/workers-ai/platform/pricing/) · [限流说明](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
