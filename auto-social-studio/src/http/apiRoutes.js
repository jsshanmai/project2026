import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import {
  loadSecrets,
  loadStore,
  makeId,
  nowIso,
  paths,
  publicStore,
  saveSecrets,
  saveStore
} from '../dataStore.js';
import { ensureDataConnections, testDataConnection, updateDataConnection } from '../dataConnections.js';
import { auditContent, combinedForbiddenWords, generateContentPackage } from '../contentEngine.js';
import {
  confirmPlatformLogin,
  createPublishTasks,
  deletePublishTask,
  refreshTasksAfterReview,
  resumeSuspendedPublishTask,
  runPublishTask
} from '../publisher.js';
import { servePlaceholder } from './placeholders.js';
import { readBody, sendJson, splitList } from './httpUtils.js';

export async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/api/bootstrap') {
    const store = await loadStore();
    ensureDataConnections(store);
    sendJson(res, 200, { ok: true, data: publicStore(store) });
    return;
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/placeholders/')) {
    await servePlaceholder(url.pathname, res);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/products') return createProduct(req, res);
  if (req.method === 'POST' && url.pathname === '/api/products/update') return updateProduct(req, res);
  if (req.method === 'POST' && url.pathname === '/api/assets/upload') return uploadAsset(req, res);
  if (req.method === 'POST' && url.pathname === '/api/assets/save-product-material') return saveProductMaterial(req, res);
  if (req.method === 'POST' && url.pathname === '/api/assets/update') return updateAsset(req, res);
  if (req.method === 'POST' && url.pathname === '/api/assets/open-folder') return openAssetFolder(req, res);
  if (req.method === 'POST' && url.pathname === '/api/generate') return generateContent(req, res);
  if (req.method === 'POST' && url.pathname === '/api/content/update') return updateContent(req, res);
  if (req.method === 'POST' && url.pathname === '/api/content-library/update') return updateContentLibrary(req, res);
  if (req.method === 'POST' && url.pathname === '/api/reviews/decision') return decideReview(req, res);
  if (req.method === 'POST' && url.pathname === '/api/publish-tasks') return createTasks(req, res);
  if (req.method === 'POST' && url.pathname === '/api/publish-tasks/run') return runTask(req, res);
  if (req.method === 'POST' && url.pathname === '/api/publish-tasks/resume') return resumeTask(req, res);
  if (req.method === 'POST' && url.pathname === '/api/publish-tasks/delete') return deleteTask(req, res);
  if (req.method === 'POST' && url.pathname === '/api/accounts/confirm-login') return confirmLogin(req, res);
  if (req.method === 'POST' && url.pathname === '/api/settings') return updateAiSettings(req, res);
  if (req.method === 'POST' && url.pathname === '/api/ai-models/add') return addAiModel(req, res);
  if (req.method === 'POST' && url.pathname === '/api/ai-models/select') return selectAiModel(req, res);
  if (req.method === 'POST' && url.pathname === '/api/ai-models/doc-upload') return uploadAiModelDoc(req, res);
  if (req.method === 'POST' && url.pathname === '/api/data-connections/update') return updateConnection(req, res);
  if (req.method === 'POST' && url.pathname === '/api/data-connections/test') return testConnection(req, res);
  if (req.method === 'POST' && url.pathname === '/api/analytics/manual-entry') return addManualAnalytics(req, res);

  sendJson(res, 404, { ok: false, error: '接口不存在' });
}

async function createProduct(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const product = {
    id: makeId('prod'),
    name: body.name || '未命名产品',
    category: body.category || '未分类',
    description: body.description || '',
    sellingPoints: splitList(body.sellingPoints),
    targetAudience: body.targetAudience || '',
    price: body.price || '',
    brandId: body.brandId || store.brands[0]?.id || '',
    status: '在售',
    coverScore: 80,
    createdAt: nowIso()
  };
  store.products.unshift(product);
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: product });
}

async function uploadAsset(req, res) {
  const body = await readBody(req, { limitBytes: 18 * 1024 * 1024 });
  if (!body.productId) return sendJson(res, 400, { ok: false, error: '请选择产品' });
  if (!body.dataUrl || !String(body.dataUrl).startsWith('data:')) return sendJson(res, 400, { ok: false, error: '图片数据不正确' });

  const store = await loadStore();
  const product = store.products.find((item) => item.id === body.productId);
  if (!product) return sendJson(res, 404, { ok: false, error: '产品不存在' });

  const parsed = parseDataUrl(body.dataUrl);
  if (!parsed.mimeType.startsWith('image/')) return sendJson(res, 400, { ok: false, error: '当前只支持图片上传' });

  const assetId = makeId('asset');
  const ext = extensionFromMime(parsed.mimeType, body.fileName);
  const safeName = sanitizeFileName(body.fileName || `original${ext}`);
  const productDirName = sanitizePathPart(product.id);
  const assetDir = path.join(paths.localAssetsDir, productDirName, assetId);
  await fs.mkdir(assetDir, { recursive: true });
  const fileName = safeName.includes('.') ? safeName : `${safeName}${ext}`;
  const filePath = path.join(assetDir, fileName);
  await fs.writeFile(filePath, parsed.buffer);

  const relative = `${productDirName}/${assetId}/${fileName}`.replaceAll('\\', '/');
  const asset = {
    id: assetId,
    productId: product.id,
    type: 'image',
    fileUrl: `/local-assets/${relative}`,
    tags: splitList(body.tags).length ? splitList(body.tags) : ['本地上传', product.category],
    status: '本地素材',
    score: 88,
    folderPath: path.relative(paths.rootDir, assetDir),
    originalFileName: body.fileName || fileName,
    mimeType: parsed.mimeType,
    sizeBytes: parsed.buffer.length,
    createdAt: nowIso()
  };
  store.assets.unshift(asset);
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: asset });
}

async function updateProduct(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const product = store.products.find((item) => item.id === body.id);
  if (!product) return sendJson(res, 404, { ok: false, error: '产品不存在' });

  patchProduct(product, body);
  product.updatedAt = nowIso();
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: product });
}

async function saveProductMaterial(req, res) {
  const body = await readBody(req, { limitBytes: 18 * 1024 * 1024 });
  if (!body.dataUrl || !String(body.dataUrl).startsWith('data:')) {
    return sendJson(res, 400, { ok: false, error: '请选择一张产品图片' });
  }
  if (!String(body.name || '').trim() && !body.productId) {
    return sendJson(res, 400, { ok: false, error: '请填写产品名称' });
  }

  const store = await loadStore();
  let product = body.productId ? store.products.find((item) => item.id === body.productId) : null;
  if (body.productId && !product) return sendJson(res, 404, { ok: false, error: '产品不存在' });

  if (product) {
    patchProduct(product, body);
    product.updatedAt = nowIso();
  } else {
    product = buildProduct(body, store);
    store.products.unshift(product);
  }

  const asset = await createAssetFile({ body, product });
  store.assets.unshift(asset);
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: { product, asset } });
}

async function updateAsset(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const asset = store.assets.find((item) => item.id === body.id);
  if (!asset) return sendJson(res, 404, { ok: false, error: '素材不存在' });

  if (body.productId !== undefined) {
    const product = store.products.find((item) => item.id === body.productId);
    if (!product) return sendJson(res, 404, { ok: false, error: '关联产品不存在' });
    asset.productId = product.id;
  }
  if (body.tags !== undefined) asset.tags = splitList(body.tags);
  if (body.displayName !== undefined) asset.displayName = String(body.displayName || '').trim();
  if (body.note !== undefined) asset.note = String(body.note || '').trim();
  asset.updatedAt = nowIso();

  await saveStore(store);
  sendJson(res, 200, { ok: true, data: asset });
}

async function openAssetFolder(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const asset = store.assets.find((item) => item.id === body.id);
  if (!asset) return sendJson(res, 404, { ok: false, error: '素材不存在' });

  const { folderPath, filePath } = resolveAssetLocalPaths(asset);
  if (body.dryRun) {
    sendJson(res, 200, { ok: true, data: { folderPath, filePath, opened: false, dryRun: true } });
    return;
  }

  try {
    await openLocalFolder(filePath || folderPath);
    sendJson(res, 200, { ok: true, data: { folderPath, filePath, opened: true } });
  } catch (error) {
    sendJson(res, 200, { ok: true, data: { folderPath, filePath, opened: false, message: error.message } });
  }
}

async function generateContent(req, res) {
  try {
    const body = await readBody(req);
    const store = await loadStore();
    const secrets = await loadSecrets();
    const items = await generateContentPackage({ store, secrets, input: body });
    store.generatedContent.unshift(...items);
    for (const item of items) {
      store.reviews.unshift({
        id: makeId('review'),
        contentId: item.id,
        title: item.title,
        platform: item.platformName,
        submitter: currentUserName(store),
        reviewer: '待分配',
        status: item.audit.passed ? '待审核' : '需修改',
        priority: item.riskLevel === '高' ? '高' : '中',
        submittedAt: nowIso(),
        note: item.audit.warnings.join('；') || '系统初审通过，等待人工确认。'
      });
      createPublishTasks({
        store,
        contentIds: [item.id],
        platforms: [item.platform],
        scheduleAt: null,
        source: 'AI生成中心自动流入'
      });
    }
    await saveStore(store);
    sendJson(res, 200, { ok: true, data: items });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: error.message || '生成工作流失败',
      workflow: error.workflow || null
    });
  }
}

async function updateContent(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const content = store.generatedContent.find((item) => item.id === body.id);
  if (!content) return sendJson(res, 404, { ok: false, error: '内容不存在' });

  content.title = body.title ?? content.title;
  content.body = body.body ?? content.body;
  content.hashtags = Array.isArray(body.hashtags) ? body.hashtags : splitList(body.hashtags || content.hashtags);

  const product = store.products.find((item) => item.id === content.productId);
  const brand = store.brands.find((item) => item.id === product?.brandId);
  content.audit = auditContent({
    title: content.title,
    body: content.body,
    hashtags: content.hashtags,
    forbiddenWords: combinedForbiddenWords(store, brand)
  });
  content.riskLevel = content.audit.riskLevel;
  content.status = content.audit.passed ? '待审核' : '需修改';

  await saveStore(store);
  sendJson(res, 200, { ok: true, data: content });
}

async function updateContentLibrary(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const lib = store.contentLibrary;

  if (body.brandVoice !== undefined) lib.brandVoice = body.brandVoice;
  if (body.forbiddenWords !== undefined) lib.forbiddenWords = splitList(body.forbiddenWords);
  if (body.reusableAngles !== undefined) lib.reusableAngles = splitList(body.reusableAngles);
  if (body.promptSettings) {
    lib.promptSettings = { ...(lib.promptSettings || {}), ...body.promptSettings };
  }
  if (Array.isArray(body.platformProfiles)) {
    for (const patch of body.platformProfiles) {
      const profile = store.platformProfiles.find((item) => item.platform === patch.platform);
      if (!profile) continue;
      for (const key of ['audienceProfile', 'customerPrompt', 'contentStyle', 'titleRules', 'tagRules', 'forbiddenRules', 'promotionAdvice']) {
        if (patch[key] !== undefined) profile[key] = patch[key];
      }
    }
  }

  await saveStore(store);
  sendJson(res, 200, { ok: true, data: publicStore(store).contentLibrary });
}

async function decideReview(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const review = store.reviews.find((item) => item.id === body.reviewId);
  if (!review) return sendJson(res, 404, { ok: false, error: '审核记录不存在' });

  const content = store.generatedContent.find((item) => item.id === review.contentId);
  review.status = body.decision === 'approve' ? '已通过' : '已驳回';
  review.reviewer = currentUserName(store);
  review.note = body.note || review.note;
  review.decidedAt = nowIso();
  if (content) {
    content.status = review.status;
    refreshTasksAfterReview({ store, contentId: content.id });
  }
  store.logs.unshift({
    id: makeId('log'),
    taskId: review.contentId,
    level: body.decision === 'approve' ? 'success' : 'warning',
    message: `${review.platform}内容${review.status}：${review.title}`,
    createdAt: nowIso()
  });

  await saveStore(store);
  sendJson(res, 200, { ok: true, data: review });
}

async function createTasks(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const tasks = createPublishTasks({
    store,
    contentIds: body.contentIds || [],
    platforms: body.platforms || [],
    scheduleAt: body.scheduleAt || null,
    source: body.source || '发布中心手动创建'
  });
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: tasks });
}

async function runTask(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const task = await runPublishTask({ store, taskId: body.taskId });
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: task });
}

async function resumeTask(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const task = await resumeSuspendedPublishTask({ store, taskId: body.taskId });
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: task });
}

async function deleteTask(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const task = deletePublishTask({ store, taskId: body.taskId });
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: task });
}

async function confirmLogin(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const account = await confirmPlatformLogin({ store, accountId: body.accountId });
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: account });
}

async function updateAiSettings(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const secrets = await loadSecrets();
  const config = store.settings.ai.find((item) => item.id === body.id);
  if (!config) return sendJson(res, 404, { ok: false, error: '配置不存在' });

  for (const key of ['apiBaseUrl', 'endpointPath', 'submitPath', 'statusPath', 'modelName', 'fallbackModelName', 'quality', 'size', 'responseFormat', 'outputFormat', 'displayName', 'officialDocUrl', 'paramsNotes', 'sharedApiGroup', 'aspectRatio', 'resolution']) {
    if (body[key] !== undefined) config[key] = body[key];
  }
  for (const key of ['temperature', 'maxTokens', 'duration']) {
    if (body[key] !== undefined && body[key] !== '') config[key] = Number(body[key]);
  }
  for (const key of ['thinkingEnabled', 'enabled', 'transparentBackground', 'watermark']) {
    if (body[key] !== undefined) config[key] = Boolean(body[key]);
  }
  if (body.apiKey) {
    secrets[config.id] = { apiKey: body.apiKey, updatedAt: nowIso(), sharedApiGroup: config.sharedApiGroup || '' };
    if (config.sharedApiGroup) {
      secrets[config.sharedApiGroup] = { apiKey: body.apiKey, updatedAt: nowIso() };
    }
    config.apiKeySaved = true;
  }

  await saveSecrets(secrets);
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: publicStore(store).settings });
}

async function addAiModel(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const id = makeId('ai');
  const config = {
    id,
    provider: body.provider || '自定义模型',
    type: body.type || 'text',
    displayName: body.displayName || body.provider || '自定义模型',
    apiBaseUrl: body.apiBaseUrl || '',
    endpointPath: body.endpointPath || '',
    submitPath: body.submitPath || '',
    statusPath: body.statusPath || '',
    sharedApiGroup: body.sharedApiGroup || '',
    modelName: body.modelName || '',
    fallbackModelName: body.fallbackModelName || '',
    temperature: Number(body.temperature || 0.7),
    maxTokens: Number(body.maxTokens || 1800),
    quality: body.quality || 'medium',
    size: body.size || '1024x1536',
    responseFormat: body.responseFormat || 'url',
    outputFormat: body.outputFormat || 'png',
    duration: Number(body.duration || 5),
    aspectRatio: body.aspectRatio || '16:9',
    resolution: body.resolution || '780P',
    watermark: Boolean(body.watermark),
    thinkingEnabled: false,
    transparentBackground: false,
    enabled: Boolean(body.enabled ?? true),
    apiKeySaved: false,
    officialDocUrl: body.officialDocUrl || '',
    officialDoc: null,
    paramsNotes: body.paramsNotes || ''
  };
  store.settings.ai.unshift(config);
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: publicStore(store).settings });
}

async function selectAiModel(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const config = store.settings.ai.find((item) => item.id === body.id && item.type === body.type);
  if (!config) return sendJson(res, 404, { ok: false, error: 'AI model not found' });
  store.settings.modelSelections ||= {};
  store.settings.modelSelections[body.type] = config.id;
  config.enabled = true;
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: publicStore(store).settings });
}

async function uploadAiModelDoc(req, res) {
  const body = await readBody(req, { limitBytes: 18 * 1024 * 1024 });
  const store = await loadStore();
  const config = store.settings.ai.find((item) => item.id === body.id);
  if (!config) return sendJson(res, 404, { ok: false, error: 'AI 模型不存在' });
  if (!body.dataUrl) return sendJson(res, 400, { ok: false, error: '请上传官方文档' });

  const parsed = parseDataUrl(body.dataUrl);
  const modelDir = path.join(paths.modelDocsDir, sanitizePathPart(config.id));
  await fs.mkdir(modelDir, { recursive: true });
  const fileName = sanitizeFileName(body.fileName || 'official-doc.txt');
  const filePath = path.join(modelDir, fileName);
  await fs.writeFile(filePath, parsed.buffer);
  config.officialDoc = {
    fileName,
    mimeType: parsed.mimeType,
    sizeBytes: parsed.buffer.length,
    localPath: path.relative(paths.rootDir, filePath),
    uploadedAt: nowIso(),
    note: '官方文档已保存到本地，后续调用模型时可作为参数说明来源。'
  };
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: publicStore(store).settings });
}

async function addManualAnalytics(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const platform = body.platform || 'xiaohongshu';
  const profile = store.platformProfiles.find((item) => item.platform === platform);
  const entry = {
    id: makeId('metric'),
    platform,
    platformName: profile?.name || platform,
    exposure: toOptionalNumber(body.exposure),
    interactions: toOptionalNumber(body.interactions),
    clicks: toOptionalNumber(body.clicks),
    conversionRate: toOptionalNumber(body.conversionRate),
    date: body.date || new Date().toISOString().slice(0, 10),
    note: body.note || '',
    createdAt: nowIso()
  };
  store.metrics.manualEntries.unshift(entry);
  upsertPlatformStats(store, entry);
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: entry });
}

async function updateConnection(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const connection = updateDataConnection({ store, body });
  await saveStore(store);
  sendJson(res, 200, { ok: true, data: connection });
}

async function testConnection(req, res) {
  const body = await readBody(req);
  const store = await loadStore();
  const dataConnections = ensureDataConnections(store);
  const connection = dataConnections.connections.find((item) => item.id === body.id);
  const result = await testDataConnection(connection);
  if (connection) {
    connection.status = result.status;
    connection.lastCheckedAt = nowIso();
    connection.lastCheckMessage = result.message;
    await saveStore(store);
  }
  sendJson(res, 200, { ok: true, data: result });
}

function buildProduct(body, store) {
  return {
    id: makeId('prod'),
    name: String(body.name || '').trim() || '未命名产品',
    category: String(body.category || '').trim() || '未分类',
    description: body.description || '',
    sellingPoints: splitList(body.sellingPoints),
    targetAudience: body.targetAudience || '',
    price: body.price || '',
    brandId: body.brandId || store.brands[0]?.id || '',
    status: '在售',
    coverScore: 80,
    createdAt: nowIso()
  };
}

function patchProduct(product, body) {
  for (const key of ['name', 'category', 'description', 'targetAudience', 'price', 'brandId', 'status']) {
    if (body[key] !== undefined) product[key] = body[key];
  }
  if (body.sellingPoints !== undefined) product.sellingPoints = splitList(body.sellingPoints);
  if (!String(product.name || '').trim()) product.name = '未命名产品';
  if (!String(product.category || '').trim()) product.category = '未分类';
}

async function createAssetFile({ body, product }) {
  const parsed = parseDataUrl(body.dataUrl);
  if (!parsed.mimeType.startsWith('image/')) throw new Error('当前只支持图片上传');

  const assetId = makeId('asset');
  const ext = extensionFromMime(parsed.mimeType, body.fileName);
  const safeName = sanitizeFileName(body.fileName || `original${ext}`);
  const productDirName = sanitizePathPart(product.id);
  const assetDir = path.join(paths.localAssetsDir, productDirName, assetId);
  await fs.mkdir(assetDir, { recursive: true });
  const fileName = safeName.includes('.') ? safeName : `${safeName}${ext}`;
  const filePath = path.join(assetDir, fileName);
  await fs.writeFile(filePath, parsed.buffer);

  const relative = `${productDirName}/${assetId}/${fileName}`.replaceAll('\\', '/');
  return {
    id: assetId,
    productId: product.id,
    type: 'image',
    fileUrl: `/local-assets/${relative}`,
    displayName: String(body.displayName || '').trim() || body.fileName || fileName,
    tags: splitList(body.tags).length ? splitList(body.tags) : ['本地上传', product.category],
    note: String(body.note || '').trim(),
    status: '本地素材',
    score: 88,
    folderPath: path.relative(paths.rootDir, assetDir),
    originalFileName: body.fileName || fileName,
    mimeType: parsed.mimeType,
    sizeBytes: parsed.buffer.length,
    createdAt: nowIso()
  };
}

function resolveAssetLocalPaths(asset) {
  const folderPath = path.resolve(paths.rootDir, asset.folderPath || '');
  const allowedRoot = path.resolve(paths.localAssetsDir);
  if (!folderPath.startsWith(allowedRoot)) throw new Error('素材路径不在本地素材目录内');
  const fileName = sanitizeFileName(asset.originalFileName || '');
  const filePath = fileName ? path.join(folderPath, fileName) : '';
  return { folderPath, filePath };
}

function openLocalFolder(targetPath) {
  return new Promise((resolve, reject) => {
    const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' && path.extname(targetPath) ? ['/select,', targetPath] : [targetPath];
    execFile(command, args, { windowsHide: false }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function parseDataUrl(dataUrl) {
  const match = String(dataUrl).match(/^data:([^;,]+)(;base64)?,(.*)$/);
  if (!match) throw new Error('上传数据格式不正确');
  const [, mimeType, base64Flag, payload] = match;
  return {
    mimeType,
    buffer: base64Flag ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload))
  };
}

function extensionFromMime(mimeType, fileName = '') {
  const fromName = path.extname(fileName);
  if (fromName) return fromName;
  const map = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    'text/markdown': '.md'
  };
  return map[mimeType] || '.bin';
}

function sanitizeFileName(value) {
  return String(value || 'file').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120);
}

function sanitizePathPart(value) {
  return String(value || 'item').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

function toOptionalNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  return Number(value);
}

function upsertPlatformStats(store, entry) {
  const stats = store.metrics.platformStats.find((item) => item.platform === entry.platform);
  if (!stats) {
    store.metrics.platformStats.unshift({
      platform: entry.platform,
      platformName: entry.platformName,
      exposure: entry.exposure || 0,
      interactions: entry.interactions || 0,
      clicks: entry.clicks || 0,
      conversionRate: entry.conversionRate || 0
    });
    return;
  }
  for (const key of ['exposure', 'interactions', 'clicks', 'conversionRate']) {
    if (entry[key] !== null && Number.isFinite(entry[key])) stats[key] = entry[key];
  }
}

function currentUserName(store) {
  return store.users.find((item) => item.id === store.session.activeUserId)?.name || '当前用户';
}
