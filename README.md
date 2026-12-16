# Mini Atoms

用自然语言生成一个可以直接操作的小工具。先在预览区试用，再用一句话修改。新版本启动失败时，工作台保留当前版本。

## 两分钟体验

1. 选择「SLO 计算器」，点击「生成应用」。示例只填入提示词，代码由模型实时生成。
2. 按 30 天、99.9% 可用性计算，中断预算应为 43.2 分钟。添加 12 和 18 分钟两笔记录，确认剩余 13.2 分钟。刷新后再次核对。
3. 发送「增加 99.95% 和 99.99% 的预算对比」。两个目标的总预算应分别为 21.6 和 4.32 分钟。
4. 打开「版本历史」，恢复 V1。工作台会将 V1 的代码存为 V3。检查原来的两笔记录，并确认 V2 仍可恢复。

也可以自由输入需求。适合计算器、记录表、计时器和看板等单页应用。暂不支持登录、外部接口、跨设备同步和服务端数据库。模型输出可能有误，请自行核对计算结果。无需注册，请勿输入敏感信息。

## 为什么选择这条流程

用户想反复修改工具，又担心修改后打不开或丢掉记录。Mini Atoms 把可运行的版本和正在验证的代码分开。模型生成、浏览器验证、用户操作各有明确的失败处理。

- 浏览器将需求与当前 HTML 发送至同源的 `POST /api/generate`。Worker 使用 Workers AI 绑定调用 Qwen2.5 Coder 32B。前端无需模型密钥。
- Worker 检查页面结构、交互控件、存储接口和常见外部依赖。结构不合格时，最多附带检查意见重新生成一次。调用总等待上限 75 秒，每次最多输出 3000 个 token。
- 浏览器先在单独的 sandbox iframe 中运行新代码。启动超时、空页面或加载初期的脚本异常都会阻止切换。启动检查仅观察加载后 400 毫秒，不代表所有功能正确。运行期问题可手动恢复旧版。
- 沙箱使用受限 CSP，通过独立 MessageChannel 调用 `window.loadState(defaults)` 和 `window.saveState(data)`。项目、代码版本和每个项目共用的当前数据保存在当前站点的 localStorage。模型修改时接收代码和修改要求，不附带用户录入的记录。不同版本需要兼容同一数据结构。回滚只恢复代码，不能恢复被删除的数据。
- 浏览器存储空间有限，清除站点数据会丢失项目。下载的 HTML 包含独立运行环境，不含工作台中的记录。预览的隔离和静态检查不能保证任意代码安全，请勿输入密码或隐私数据。

## 快速发布

准备个人 Cloudflare 账号并确认 Workers 为 Free 方案。使用 Node.js 24 和 npm。发布 GitHub 源码时另需 git 与 GitHub CLI。macOS 在项目目录运行

```bash
bash deploy.sh
```

脚本只使用指定的源码文件，在临时目录安装依赖、运行测试和预检。按提示登录 Cloudflare 并确认个人免费方案，输入 `FREE` 后发布一个带随机后缀的新 Worker。首次使用时按提示设置可用的 workers.dev 子域名。脚本会打印公开网址，并检查 `/api/health`。若出现升级或付费提示，请停止。

选择 `y` 后登录个人 GitHub，核对账号和文件清单，输入 `GITHUB` 创建公开库 `mini-atoms`。同名库已存在时停止，不会覆盖。仅重试发布源码用 `bash deploy.sh --github-only`。重复执行完整脚本会新建站点。要更新原站请在本地将 `wrangler.jsonc` 中的 `name` 改为首次发布的实际 Worker 名称，再对同一账号运行 `npm run deploy`。

## 本地开发和验证

```bash
npm ci
npm test
npm run check
npx wrangler login
npm run dev
```

单元测试使用模拟响应，部署预检不会发布应用。开发时使用远程 Workers AI，真实生成会消耗账号额度。`node scripts/smoke.mjs --health <站点网址>` 只检查服务配置，`node scripts/smoke.mjs <站点网址>` 会实际生成一个计数器并检查返回结构。最后请在浏览器完成上面的操作。

## 运维边界

- 生成接口按 IP 每分钟 5 次、每个 Cloudflare 边缘位置合计每分钟 15 次做近似限流，超限返回 429。限流无法保证全球总用量，公开试用时请关注账号的免费额度。
- 可将 `GENERATION_ENABLED` 设为字符串 `"false"` 并重新部署到原 Worker，暂停模型调用。已经保存在该浏览器里的项目仍可预览和回滚。
- 入口文件为 `public/studio.js`、`public/preview.js` 和 `src/worker.js`。相关文档有 [Workers AI 免费额度](https://developers.cloudflare.com/workers-ai/platform/pricing/)、[模型接口](https://developers.cloudflare.com/workers-ai/models/qwen2.5-coder-32b-instruct/) 和 [限流绑定](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)。
