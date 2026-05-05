import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeId, paths } from './dataStore.js';

function stripTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function joinEndpoint(baseUrl, endpointPath) {
  const base = stripTrailingSlash(baseUrl);
  const endpoint = String(endpointPath || '').startsWith('/') ? endpointPath : `/${endpointPath || ''}`;
  return `${base}${endpoint}`;
}

function getEnvKey(provider) {
  if (provider === 'DeepSeek') return process.env.DEEPSEEK_API_KEY || '';
  if (provider === 'OpenAI' || provider === 'OpenAI-Compatible') {
    return process.env.OPENAI_COMPAT_API_KEY || process.env.OPENAI_API_KEY || '';
  }
  return '';
}

export function resolveApiKey(config, secrets = {}) {
  return (
    secrets[config.id]?.apiKey ||
    secrets[config.sharedApiGroup]?.apiKey ||
    getEnvKey(config.provider)
  );
}

export async function callTextJson({ config, secrets, systemPrompt, userPrompt }) {
  if (config.provider === 'DeepSeek') {
    return callDeepSeekJson({ config, secrets, systemPrompt, userPrompt });
  }

  const apiKey = resolveApiKey(config, secrets);
  if (!apiKey) return { ok: false, reason: 'missing_api_key' };

  const body = {
    model: config.modelName || 'gpt-5.5',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: Number(config.temperature ?? 0.7),
    max_tokens: Number(config.maxTokens ?? 1800),
    response_format: { type: 'json_object' }
  };

  return requestChatJson({
    url: joinEndpoint(config.apiBaseUrl || 'http://stable.gptbest.vip:9088', config.endpointPath || '/v1/chat/completions'),
    apiKey,
    body,
    source: 'openai-compatible-text'
  });
}

export async function callDeepSeekJson({ config, secrets, systemPrompt, userPrompt }) {
  const apiKey = resolveApiKey(config, secrets);
  if (!apiKey) return { ok: false, reason: 'missing_api_key' };

  const body = {
    model: config.modelName || 'deepseek-chat',
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ],
    temperature: Number(config.temperature ?? 0.7),
    max_tokens: Number(config.maxTokens ?? 1800),
    response_format: { type: 'json_object' }
  };

  if (config.thinkingEnabled) {
    body.thinking = { type: 'enabled', reasoning_effort: 'high' };
  } else {
    body.thinking = { type: 'disabled' };
  }

  return requestChatJson({
    url: joinEndpoint(config.apiBaseUrl || 'https://api.deepseek.com', config.endpointPath || '/chat/completions'),
    apiKey,
    body,
    source: 'deepseek'
  });
}

async function requestChatJson({ url, apiKey, body, source, maxRetries = 2 }) {
  const timeoutMs = 90000;
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }

    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
      });
    } catch (error) {
      lastError = { ok: false, reason: error.name === 'TimeoutError' ? 'provider_timeout' : 'provider_error', message: error.message };
      continue;
    }

    const text = await response.text();
    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) {
        lastError = { ok: false, reason: 'provider_error', status: response.status, message: text.slice(0, 600) };
        continue;
      }
      return { ok: false, reason: 'provider_error', status: response.status, message: text.slice(0, 600) };
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return { ok: false, reason: 'invalid_provider_json', message: text.slice(0, 600) };
    }

    const content = payload.choices?.[0]?.message?.content || '';
    const parsed = parseModelJson(content);
    if (parsed) {
      return { ok: true, source, data: parsed, usage: payload.usage || null };
    }
    return { ok: false, reason: 'invalid_model_json', message: content.slice(0, 600) };
  }

  return lastError || { ok: false, reason: 'provider_error', message: '重试耗尽' };
}

function parseModelJson(content) {
  try {
    return JSON.parse(content);
  } catch {}
  const match = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (match) {
    try {
      return JSON.parse(match[1].trim());
    } catch {}
  }
  const braceMatch = content.match(/\{[\s\S]*\}/);
  if (braceMatch) {
    try {
      return JSON.parse(braceMatch[0]);
    } catch {}
  }
  return null;
}

export async function callOpenAIImage({ config, secrets, prompt, contentId, referenceImages = [] }) {
  const apiKey = resolveApiKey(config, secrets);
  if (!apiKey) return { ok: false, reason: 'missing_api_key' };

  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) return { ok: false, reason: 'provider_error', message: '图片提示词为空，无法调用图片生成接口。' };

  const model = config.modelName || 'gpt-image-2';
  const body = {
    model,
    prompt: cleanPrompt,
    size: config.size || '1024x1024',
    response_format: config.responseFormat || 'url'
  };

  const validImages = Array.isArray(referenceImages)
    ? referenceImages.filter((img) => typeof img === 'string' && img.startsWith('data:') && img.length > 100)
    : [];
  if (validImages.length) {
    body.image = validImages;
  }

  if (model !== 'gpt-image-2') {
    body.n = 1;
    if (config.quality) body.quality = config.quality;
    if (config.outputFormat) body.output_format = config.outputFormat;
    if (config.transparentBackground) body.background = 'transparent';
  }

  let response;
  try {
    response = await fetch(joinEndpoint(config.apiBaseUrl || 'http://stable.gptbest.vip:9088', config.endpointPath || '/v1/images/generations'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
  } catch (error) {
    return { ok: false, reason: error.name === 'TimeoutError' ? 'provider_timeout' : 'provider_error', message: error.message };
  }

  const text = await response.text();
  if (!response.ok) {
    return { ok: false, reason: 'provider_error', status: response.status, message: text.slice(0, 600) };
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid_provider_json', message: text.slice(0, 600) };
  }

  const first = payload.data?.[0];
  if (first?.b64_json) {
    await fs.mkdir(paths.generatedDir, { recursive: true });
    const fileName = `${contentId || makeId('image')}.${config.outputFormat || 'png'}`;
    const filePath = path.join(paths.generatedDir, fileName);
    await fs.writeFile(filePath, Buffer.from(first.b64_json, 'base64'));
    return { ok: true, source: 'gpt-image-2', imageUrl: `/generated-assets/${fileName}`, revisedPrompt: first.revised_prompt || '' };
  }

  if (first?.url) {
    return { ok: true, source: 'gpt-image-2', imageUrl: first.url, revisedPrompt: first.revised_prompt || '' };
  }

  return { ok: false, reason: 'missing_image_result', message: text.slice(0, 600) };
}

export async function submitVideoGeneration({ config, secrets, prompt, imageUrls = [] }) {
  const apiKey = resolveApiKey(config, secrets);
  if (!apiKey) return { ok: false, reason: 'missing_api_key' };

  const body = {
    model: config.modelName || 'veo3.1',
    prompt,
    duration: Number(config.duration || 5),
    aspect_ratio: config.aspectRatio || '16:9',
    resolution: config.resolution || '780P',
    watermark: Boolean(config.watermark)
  };

  if (Array.isArray(imageUrls) && imageUrls.length) body.images = imageUrls;

  let response;
  try {
    response = await fetch(joinEndpoint(config.apiBaseUrl || 'http://stable.gptbest.vip:9088', config.submitPath || '/v2/videos/generations'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    return { ok: false, reason: error.name === 'TimeoutError' ? 'provider_timeout' : 'provider_error', message: error.message };
  }

  const text = await response.text();
  if (!response.ok) {
    return { ok: false, reason: 'provider_error', status: response.status, message: text.slice(0, 600) };
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid_provider_json', message: text.slice(0, 600) };
  }

  const taskId = payload.task_id || payload.data?.task_id || payload.id;
  if (!taskId) return { ok: false, reason: 'missing_video_task_id', message: text.slice(0, 600) };
  return { ok: true, source: 'veo3.1', taskId, status: payload.status || 'SUBMITTED', providerTask: payload };
}

export async function pollVideoGeneration({ config, secrets, taskId }) {
  const apiKey = resolveApiKey(config, secrets);
  if (!apiKey) return { ok: false, reason: 'missing_api_key' };
  const statusPath = String(config.statusPath || '/v2/videos/generations/:task_id').replace(':task_id', encodeURIComponent(taskId));

  const response = await fetch(joinEndpoint(config.apiBaseUrl || 'http://stable.gptbest.vip:9088', statusPath), {
    headers: { Authorization: `Bearer ${apiKey}` }
  });
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, reason: 'provider_error', status: response.status, message: text.slice(0, 600) };
  }
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'invalid_provider_json', message: text.slice(0, 600) };
  }
}
