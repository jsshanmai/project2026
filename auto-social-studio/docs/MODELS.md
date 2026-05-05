# 模型接入维护说明

| 问题现象 | 先看文件 | 说明 |
|---|---|---|
| 文本模型切换、GPT 5.5 或 DeepSeek 调用异常 | `src/contentEngine.js` + `src/aiProviders.js` + `src/dataStore.js` | 默认文本模型由 `settings.modelSelections.text` 控制，GPT 5.5 走 `/v1/chat/completions`，DeepSeek 走 `/chat/completions`。 |
| 图片生成返回 503 或提示模型不存在 | `src/aiProviders.js` + `data/model-docs/ai_gpt_image2/` | 图片模型必须使用 `gpt-image-2`，不是 `image2`；接口为 `/v1/images/generations`，默认 `response_format=url`。 |
| 视频任务没有创建或没有 task_id | `src/aiProviders.js` + `src/contentEngine.js` | Veo 3.1 通过 `/v2/videos/generations` 提交任务，成功后内容记录里会保存 `videoJob.taskId`。 |
| 生成页模型下拉或设置页默认模型不对 | `public/index.html` + `public/app.js` + `/api/ai-models/select` | 前端按 text/image/video 三类分别读取可用模型，设置页“设为当前默认”会更新 `settings.modelSelections`。 |
| 模型密钥或官方文档不生效 | `data/secrets.local.json` + `data/model-docs/` | 除 DeepSeek 外共享 `openai_compatible` 密钥组；官方文档存到 `data/model-docs/<模型ID>/`。 |

## 当前默认模型

- 文本：`ai_gpt55_text`，模型名 `gpt-5.5`。
- 文本备选：`ai_deepseek_text`，模型名 `deepseek-chat`。
- 图片：`ai_gpt_image2`，模型名 `gpt-image-2`。
- 视频：`ai_veo31_video`，模型名 `veo3.1`。
