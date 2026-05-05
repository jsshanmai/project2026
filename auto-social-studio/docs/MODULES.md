# 模块维护地图

这份文档用于后期定位问题。先按现象找模块，再看对应文件。

## 运行入口

| 问题现象 | 先看文件 | 说明 |
|---|---|---|
| 服务打不开、端口不对 | `server.js` | 创建本地 HTTP 服务，并分发 API、生成图、本地素材和静态页面请求。 |
| 接口返回 500 / 404 | `src/http/apiRoutes.js` | 所有 `/api/*` 路由入口，包括上传、生成、发布、看板、设置。 |
| 页面、生成图片、本地素材打不开 | `src/http/staticFiles.js` | 输出 `public/`、`/generated-assets/`、`/local-assets/` 文件。 |
| 占位产品图或封面图异常 | `src/http/placeholders.js` | 本地 SVG 占位图。 |
| 请求体解析、JSON 输出异常 | `src/http/httpUtils.js` | HTTP 通用工具，包含上传大小限制和列表拆分。 |

## 业务模块

| 问题现象 | 先看文件 | 说明 |
|---|---|---|
| 产品、素材、平台、种子数据异常 | `src/dataStore.js` | 本地 JSON 仓库、种子数据、旧数据迁移、公开数据脱敏。 |
| 图片上传后找不到文件夹 | `src/http/apiRoutes.js` + `data/assets/` | `/api/assets/upload` 会写入 `data/assets/<产品ID>/<素材ID>/`。 |
| 内容提示词、平台画像不生效 | `src/contentEngine.js` + `src/dataStore.js` | 生成时会读取 `contentLibrary.promptSettings` 和 `platformProfiles.customerPrompt`。 |
| DeepSeek 文案、OpenAI 图片调用失败 | `src/aiProviders.js` | 外部模型调用和图片落盘。 |
| 发布任务状态、挂起、恢复、删除异常 | `src/publisher.js` | 任务从生成中心流入发布中心，审核后转待发布或等待登录，删除后标记为 `已删除`。 |
| 小红书网页登录、填充、发布异常 | `automation/xiaohongshuPublisher.js` | 小红书 Playwright 自动化适配器；登录仍由人工完成。 |
| 手动录入平台数据不显示 | `src/http/apiRoutes.js` + `public/app.js` | `/api/analytics/manual-entry` 写入 `metrics.manualEntries` 并更新平台表现。 |
| AI 模型或官方文档上传异常 | `src/http/apiRoutes.js` + `data/model-docs/` | 新增模型走 `/api/ai-models/add`，文档保存到 `data/model-docs/<模型ID>/`。 |
| PostgreSQL / S3 / 本地 JSON 连接异常 | `src/dataConnections.js` | 后台数据连接配置和健康检查。 |

## 前端模块

| 问题现象 | 先看文件 | 说明 |
|---|---|---|
| 页面模块不显示、按钮无响应 | `public/app.js` | 前端状态、渲染和 API 调用。 |
| 中文显示、布局溢出、头像动画、平台卡片样式异常 | `public/styles.css` | 全部界面样式。 |
| 导航结构或页面容器异常 | `public/index.html` | 静态 HTML 容器和页面骨架。 |

## 关键链路

1. 素材库上传图片：`public/app.js` 读取文件为 data URL -> `/api/assets/upload` -> `data/assets/<产品ID>/<素材ID>/` -> `store.assets` 新增记录 -> 前端素材卡片显示。
2. 内容提示词生效：内容库保存 `promptSettings` 和平台画像 -> `/api/content-library/update` -> `generateContentPackage` 组装 DeepSeek 提示词和本地兜底模板。
3. 生成到发布中心：`/api/generate` 生成内容 -> 新增审核记录 -> `createPublishTasks` 自动创建同平台发布任务，初始状态为 `待审核`。
4. 审核到发布：审核通过 -> `refreshTasksAfterReview` 将相关任务转为 `待发布`；如果账号未登录则转为 `等待登录` 并挂起。
5. 删除发布任务：发布中心点击删除 -> `/api/publish-tasks/delete` -> 任务标记 `已删除` -> 前端过滤，不再显示。
6. AI 官方文档：系统设置上传文档 -> `/api/ai-models/doc-upload` -> `data/model-docs/<模型ID>/` -> 配置中记录文件名、路径和上传时间。

## 验证模块

| 问题现象 | 先看文件 | 说明 |
|---|---|---|
| 冒烟测试失败 | `scripts/smoke-test.js` | 验证素材上传、提示词保存、生成到发布中心、删除任务、手动数据、AI 模型文档和本地连接。测试会备份并恢复 `data/store.json`。 |
| 演示数据需要重置 | `src/dataStore.js` | 可运行 `node -e "import('./src/dataStore.js').then(async m=>{await m.writeJson(m.paths.storePath,m.createSeedStore())})"`。 |

## 维护原则

1. 内容质量问题先看 `src/contentEngine.js` 和内容提示词库，不要先改界面。
2. 发布状态问题先看 `src/publisher.js`，具体平台页面问题再看 `automation/`。
3. 数据连接问题统一放在 `src/dataConnections.js`，不要散落到业务代码里。
4. 新增平台至少同步 `src/dataStore.js` 的平台画像、`src/contentEngine.js` 的平台策略、`src/publisher.js` 的登录地址。
5. 新增 API 只在 `src/http/apiRoutes.js` 增加路由，保持 `server.js` 轻量。
