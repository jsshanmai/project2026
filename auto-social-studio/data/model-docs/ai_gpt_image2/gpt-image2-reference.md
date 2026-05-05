# GPT Image 2 本地参考

来源：`C:\Users\Administrator\Desktop\生图软件\GPT Image2-batch-generator user v3.0`

## 调用格式

- 模型名称：`gpt-image-2`
- 接口：`/v1/images/generations`
- 默认地址：`http://stable.gptbest.vip:9088`
- 返回格式：`response_format: "url"`
- 默认尺寸：`1024x1024`

## 请求体

```json
{
  "model": "gpt-image-2",
  "prompt": "图片生成提示词",
  "size": "1024x1024",
  "response_format": "url"
}
```

有参考图时追加：

```json
{
  "image": ["data:image/png;base64,..."]
}
```

注意：不要写成 `image2`，模型列表里没有这个精确名称时会返回 503。
