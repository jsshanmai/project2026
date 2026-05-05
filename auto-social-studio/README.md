# Auto Social Studio

企业智能内容生成与多平台发布工作台。当前版本按项目计划推进到第 5 阶段“产品化和企业可用”，覆盖素材库、发布前提示词库、AI 生成、人工审核、发布中心、登录挂起、数据看板、后台数据连接和 AI 模型设置。

## 启动

```powershell
npm.cmd run dev
```

打开 `http://127.0.0.1:4173`。

项目不强制依赖安装包即可运行。安装 `playwright` 后，小红书半自动发布助手可以启动独立浏览器会话；登录仍由人工完成，登录后的填充、提交、截图和日志由任务流处理。

## 主要功能

- 产品素材库：支持新增产品、图片上传、本地文件夹保存和素材标签。
- 本地素材目录：上传图片保存到 `data/assets/<产品ID>/<素材ID>/`，前端通过 `/local-assets/` 读取。
- 内容提示词库：品牌语气、禁用词、基础提示词、标题提示词、正文提示词、图片提示词均可编辑。
- 平台画像：支持小红书、抖音、快手、视频号、Bilibili、TikTok、百家号、今日头条，并提供用户画像和客户手动提示词输入。
- AI 生成中心：文案优先 DeepSeek，图片使用系统设置中的 ChatGPT Image 2 / GPT Image 模型；无 Key 时使用本地模板和 SVG 封面兜底。
- 生成到发布中心：生成内容会自动创建同平台发布任务，状态为 `待审核`；审核通过后进入 `待发布` 或 `等待登录`。
- 发布中心：支持执行、登录挂起恢复、打开登录页、删除任务；删除后不再显示在发布中心。
- 数据看板：展示平台表现，并支持客户手动录入部分平台数据。
- 系统设置：二级菜单包含 AI 设置、数据连接、平台账号、团队权限；AI 设置支持新增模型和上传官方文档。
- AI 官方文档目录：上传文档保存到 `data/model-docs/<模型ID>/`。
- 后台数据连接：本地 JSON、PostgreSQL、S3 / MinIO 配置和健康检查。

## AI 配置

文案模型优先 DeepSeek：

```powershell
$env:DEEPSEEK_API_KEY="你的 DeepSeek Key"
$env:DEEPSEEK_BASE_URL="https://api.deepseek.com"
$env:DEEPSEEK_MODEL="deepseek-chat"
```

图片模型默认走 OpenAI GPT Image 系列。界面里保留“ChatGPT Image 2”入口，实际模型名可在系统设置中改成账号可用的模型，例如 `gpt-image-1.5` 或 `gpt-image-2`。

```powershell
$env:OPENAI_API_KEY="你的 OpenAI Key"
$env:OPENAI_IMAGE_MODEL="gpt-image-1.5"
```

## 后台数据连接

当前可用连接模式：

```text
本地 JSON 文件：开发/单机默认模式，读写 data/store.json。
PostgreSQL 主库：企业部署模式，当前先做连接配置和网络健康检查，正式启用需要安装 pg 并执行建表迁移。
S3 / MinIO 素材存储：当前先做 endpoint/bucket 健康检查，后续可替换本地素材目录。
```

## 目录

```text
server.js                 本地 HTTP 服务入口
src/http/                 API 路由、静态资源、本地素材和 HTTP 工具
src/dataStore.js          JSON 数据仓库、种子数据和迁移
src/dataConnections.js    后台数据连接配置与健康检查
src/contentEngine.js      多平台内容生成与审核规则
src/aiProviders.js        DeepSeek 与 OpenAI 图片接口封装
src/publisher.js          发布任务调度、挂起、恢复、删除
automation/               平台自动化适配器
public/                   中文前端工作台
data/assets/              用户上传的本地素材
data/model-docs/          AI 模型官方文档
docs/MODULES.md           模块维护地图
```

## 验证

```powershell
node --check server.js
node --check src/http/apiRoutes.js
node --check src/dataStore.js
node --check src/contentEngine.js
node --check src/publisher.js
node --check public/app.js
npm.cmd run smoke
```

## 当前模型接入

- 文本默认：`GPT 5.5 文本模型`，模型名 `gpt-5.5`，接口 `/v1/chat/completions`。
- 文本备选：`DeepSeek`，默认 `deepseek-chat`，接口 `/chat/completions`。
- 图片默认：`GPT Image 2`，模型名必须是 `gpt-image-2`，接口 `/v1/images/generations`，默认 `1024x1024`，`response_format=url`。
- 视频默认：`Veo 3.1`，模型名 `veo3.1`，提交接口 `/v2/videos/generations`，轮询接口 `/v2/videos/generations/:task_id`。
- 除 DeepSeek 外，GPT 5.5、GPT Image 2、Veo 3.1 共享 `openai_compatible` 本地密钥组；密钥保存在 `data/secrets.local.json`，不进入前端代码。
- 生成中心可以分别切换文本、图片、视频模型；系统设置里的 AI 设置可以把某个模型设为当前默认。
