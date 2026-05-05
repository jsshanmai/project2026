import { promises as fs } from 'node:fs';
import path from 'node:path';
import { paths } from '../src/dataStore.js';

const baseUrl = process.env.SMOKE_BASE_URL || 'http://127.0.0.1:4173';
const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lZl2NwAAAABJRU5ErkJggg==';
const cleanupDirs = [];

async function main() {
  const backup = await backupStore();
  try {
    const bootstrap = await request('/api/bootstrap');
    assert(bootstrap.data.settings.modelSelections.text === 'ai_gpt55_text', 'default text model should be GPT 5.5');
    assert(bootstrap.data.settings.modelSelections.image === 'ai_gpt_image2', 'default image model should be GPT Image 2');
    assert(bootstrap.data.settings.modelSelections.video === 'ai_veo31_video', 'default video model should be Veo 3.1');
    assert(bootstrap.data.platformProfiles.length >= 8, 'should expose platform profiles');
    const initialGeneratedCount = bootstrap.data.generatedContent.length;

    const material = await request('/api/assets/save-product-material', {
      name: 'Smoke Test Serum',
      category: 'Skincare',
      description: 'Product used by smoke tests.',
      sellingPoints: 'gentle, fresh',
      targetAudience: 'test users',
      price: '99',
      tags: 'smoke,local',
      note: 'single-step material upload',
      fileName: 'smoke.png',
      dataUrl: tinyPng
    });
    const testProductId = material.data.product.id;
    const testAssetId = material.data.asset.id;
    assert(testProductId, 'single-step upload should create a product');
    assert(material.data.asset.fileUrl.startsWith('/local-assets/'), 'asset should use local asset URL');
    assert(material.data.asset.folderPath.includes('data'), 'asset should record a local folder');
    cleanupDirs.push(path.join(paths.rootDir, material.data.asset.folderPath));

    const assetPatch = await request('/api/assets/update', {
      id: testAssetId,
      displayName: 'Smoke Test Hero',
      tags: 'hero,edited',
      note: 'edited material note'
    });
    assert(assetPatch.data.displayName === 'Smoke Test Hero', 'asset display name should be editable');
    assert(assetPatch.data.note === 'edited material note', 'asset note should be editable');
    assert(assetPatch.data.tags.includes('hero'), 'asset tags should be editable');

    const openFolder = await request('/api/assets/open-folder', { id: testAssetId, dryRun: true });
    assert(openFolder.data.folderPath.includes('data'), 'open-folder dryRun should return guarded local path');

    await request('/api/content-library/update', {
      promptSettings: {
        customerPrompt: 'Smoke prompt: keep product experience grounded.'
      },
      platformProfiles: [
        {
          platform: 'xiaohongshu',
          customerPrompt: 'Smoke platform prompt.'
        }
      ]
    });

    const noKeyModelResponse = await request('/api/ai-models/add', {
      provider: 'NoKeyProvider',
      type: 'text',
      displayName: 'No Key Failure Model',
      modelName: 'missing-key-model',
      apiBaseUrl: 'https://example.invalid',
      endpointPath: '/v1/chat/completions'
    });
    const noKeyModel = noKeyModelResponse.data.ai.find((item) => item.displayName === 'No Key Failure Model');
    assert(noKeyModel, 'should add a no-key test model');

    const failedGenerate = await requestExpectFailure('/api/generate', {
      productId: testProductId,
      platforms: ['xiaohongshu', 'bilibili'],
      contentTypes: ['图文笔记'],
      style: '真实测评',
      textModelId: noKeyModel.id,
      generateImage: true,
      generateVideo: false
    });
    assert(failedGenerate.error.includes('未保存任何模板兜底结果'), 'model failure should refuse template fallback');
    assert(failedGenerate.workflow?.failedStep === 'text', 'model failure should report text workflow step');
    assert(failedGenerate.workflow?.platformName === '全部平台', 'text failure should report affected platform scope');
    assert(failedGenerate.workflow?.steps?.some((step) => step.id === 'text' && step.status === 'failed'), 'workflow should mark text step failed');

    const imageStageFailure = await requestExpectFailure('/api/generate', {
      productId: testProductId,
      platforms: ['xiaohongshu'],
      contentTypes: ['图文笔记'],
      style: '真实测评',
      textModelId: noKeyModel.id,
      generateImage: false,
      generateVideo: false
    });
    assert(imageStageFailure.workflow?.failedStep === 'image', 'disabled image generation should report image workflow step');
    assert(imageStageFailure.workflow?.steps?.some((step) => step.id === 'image' && step.status === 'failed'), 'workflow should mark image step failed');

    const afterFailedGenerate = await request('/api/bootstrap');
    assert(afterFailedGenerate.data.generatedContent.length === initialGeneratedCount, 'failed generate should not save content');

    await request('/api/analytics/manual-entry', {
      platform: 'bilibili',
      exposure: 1234,
      interactions: 56,
      note: 'smoke manual analytics'
    });

    const aiAdded = await request('/api/ai-models/add', {
      provider: 'Smoke Docs Model',
      type: 'text',
      displayName: 'Smoke Docs Text Model',
      modelName: 'test-model',
      officialDocUrl: 'https://example.com/docs'
    });
    const model = aiAdded.data.ai.find((item) => item.provider === 'Smoke Docs Model');
    assert(model, 'should support adding AI models');
    cleanupDirs.push(path.join(paths.modelDocsDir, model.id));

    await request('/api/ai-models/doc-upload', {
      id: model.id,
      fileName: 'official-doc.txt',
      dataUrl: `data:text/plain;base64,${Buffer.from('model docs').toString('base64')}`
    });

    const testConnection = await request('/api/data-connections/test', { id: 'local_json' });
    assert(testConnection.data.ok, 'local JSON data connection should be readable and writable');

    console.log('smoke ok');
  } finally {
    await restoreStore(backup);
    await cleanupSmokeFiles();
  }
}

async function request(route, body) {
  const response = await fetch(`${baseUrl}${route}`, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  } : undefined);
  const payload = await response.json();
  if (!payload.ok) throw new Error(`${route} failed: ${payload.error || response.status}`);
  return payload;
}

async function requestExpectFailure(route, body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  if (payload.ok) throw new Error(`${route} unexpectedly succeeded`);
  return payload;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function backupStore() {
  try {
    return await fs.readFile(paths.storePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function restoreStore(backup) {
  if (backup === null) {
    await fs.unlink(paths.storePath).catch(() => {});
    return;
  }
  await fs.writeFile(paths.storePath, backup, 'utf8');
}

async function cleanupSmokeFiles() {
  for (const dir of cleanupDirs) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
