import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const storePath = path.join(dataDir, 'store.json');
const secretsPath = path.join(dataDir, 'secrets.local.json');
const generatedDir = path.join(dataDir, 'generated-assets');
const localAssetsDir = path.join(dataDir, 'assets');
const modelDocsDir = path.join(dataDir, 'model-docs');

export const paths = {
  rootDir,
  dataDir,
  storePath,
  secretsPath,
  generatedDir,
  localAssetsDir,
  modelDocsDir
};

export async function ensureDataDirs() {
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(generatedDir, { recursive: true });
  await fs.mkdir(localAssetsDir, { recursive: true });
  await fs.mkdir(modelDocsDir, { recursive: true });
}

export async function readJson(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function writeJson(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function loadStore() {
  await ensureDataDirs();
  const fallback = createSeedStore();
  const store = await readJson(storePath, fallback);
  if (store === fallback) await writeJson(storePath, store);
  migrateStore(store);
  return store;
}

export async function saveStore(store) {
  store.meta.updatedAt = new Date().toISOString();
  await writeJson(storePath, store);
}

export async function loadSecrets() {
  await ensureDataDirs();
  return readJson(secretsPath, {});
}

export async function saveSecrets(secrets) {
  await writeJson(secretsPath, secrets);
}

export function makeId(prefix) {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${stamp}_${rand}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function publicStore(store) {
  return {
    ...store,
    settings: {
      ...store.settings,
      ai: store.settings.ai.map((item) => ({
        ...item,
        isActive: store.settings.modelSelections?.[item.type] === item.id,
        apiKeySaved: Boolean(item.apiKeySaved),
        apiKeyPreview: item.apiKeySaved ? '已保存到本地密钥文件' : '未配置',
        officialDocPreview: item.officialDoc?.fileName || item.officialDocUrl || '未上传'
      })),
      dataConnections: publicDataConnections(store.settings.dataConnections)
    }
  };
}

function publicDataConnections(dataConnections) {
  if (!dataConnections) return dataConnections;
  return {
    ...dataConnections,
    connections: dataConnections.connections.map((connection) => {
      const config = { ...(connection.config || {}) };
      if (connection.type === 'postgres' && config.connectionString) {
        config.connectionString = '';
        config.connectionStringSaved = true;
      }
      return { ...connection, config };
    })
  };
}

function migrateStore(store) {
  const seed = createSeedStore();
  store.meta = { ...seed.meta, ...(store.meta || {}), stage: seed.meta.stage, appName: seed.meta.appName };
  store.contentLibrary ||= seed.contentLibrary;
  store.platformProfiles ||= seed.platformProfiles;
  store.metrics ||= seed.metrics;
  store.metrics.manualEntries ||= [];
  store.metrics.platformStats ||= seed.metrics.platformStats;
  store.settings ||= seed.settings;
  store.settings.ai ||= seed.settings.ai;
  store.settings.modelSelections = {
    ...seed.settings.modelSelections,
    ...(store.settings.modelSelections || {})
  };
  store.settings.dataConnections ||= seed.settings.dataConnections;

  for (const profile of seed.platformProfiles) {
    if (!store.platformProfiles.some((item) => item.platform === profile.platform)) {
      store.platformProfiles.push(profile);
    }
  }
  for (const account of seed.accounts) {
    if (!store.accounts.some((item) => item.platform === account.platform)) {
      store.accounts.push(account);
    }
  }
  for (const config of seed.settings.ai) {
    const existing = store.settings.ai.find((item) => item.id === config.id);
    if (!existing) {
      store.settings.ai.push(config);
    } else {
      Object.assign(existing, { ...config, ...existing });
    }
  }
  replaceSeedRecords(store.products, seed.products);
  replaceSeedRecords(store.assets, seed.assets);
  replaceSeedRecords(store.brands, seed.brands);
  replaceSeedRecords(store.users, seed.users);
  replaceSeedRecords(store.teams, seed.teams);
  replaceSeedRecords(store.accounts, seed.accounts);
  replaceSeedRecords(store.generatedContent, seed.generatedContent);
  replaceSeedRecords(store.reviews, seed.reviews);
  replaceSeedRecords(store.publishTasks, seed.publishTasks);
  if (looksMojibake(store.contentLibrary)) store.contentLibrary = seed.contentLibrary;
  store.contentLibrary.promptSettings = { ...seed.contentLibrary.promptSettings, ...(store.contentLibrary.promptSettings || {}) };

  // 清理乱码产品和孤立数据
  removeCorruptedRecords(store);
}

function replaceSeedRecords(target = [], source = []) {
  for (const seedItem of source) {
    const index = target.findIndex((item) => item.id === seedItem.id);
    if (index >= 0 && looksMojibake(target[index])) target[index] = { ...target[index], ...seedItem };
  }
}

function looksMojibake(value) {
  return /�|锟|绗\?|鍝|鏂|鐢|骞冲|绱|闄|妯|浠|寰/.test(JSON.stringify(value));
}

function removeCorruptedRecords(store) {
  // 清理乱码产品（名称包含连续问号或乱码特征）
  const corruptedProductIds = new Set();
  store.products = (store.products || []).filter((product) => {
    const name = product.name || '';
    const isCorrupted = /\?{3,}/.test(name) || looksMojibake(name);
    if (isCorrupted) corruptedProductIds.add(product.id);
    return !isCorrupted;
  });

  // 清理关联的素材、内容、审核、发布任务
  if (corruptedProductIds.size > 0) {
    store.assets = (store.assets || []).filter((item) => !corruptedProductIds.has(item.productId));
    store.generatedContent = (store.generatedContent || []).filter((item) => !corruptedProductIds.has(item.productId));
    const corruptedContentIds = new Set(
      (store.generatedContent || []).filter((c) => corruptedProductIds.has(c.productId)).map((c) => c.id)
    );
    store.reviews = (store.reviews || []).filter((item) => !corruptedContentIds.has(item.contentId));
    store.publishTasks = (store.publishTasks || []).filter((item) => !corruptedContentIds.has(item.contentId));
  }

  // 清理重复产品（同名只保留最新的）
  const seen = new Map();
  for (const product of store.products) {
    const key = `${product.name}|${product.brandId}`;
    const existing = seen.get(key);
    if (!existing || new Date(product.createdAt) > new Date(existing.createdAt)) {
      if (existing) {
        // 删除旧产品的关联数据
        store.assets = (store.assets || []).filter((a) => a.productId !== existing.id);
        store.generatedContent = (store.generatedContent || []).filter((c) => c.productId !== existing.id);
      }
      seen.set(key, product);
    } else {
      // 删除当前（更旧的）产品的关联数据
      store.assets = (store.assets || []).filter((a) => a.productId !== product.id);
      store.generatedContent = (store.generatedContent || []).filter((c) => c.productId !== product.id);
    }
  }
  store.products = [...seen.values()];
}

export function createSeedStore() {
  const createdAt = '2026-05-01T01:00:00.000Z';
  const platforms = platformSeed();
  return {
    meta: {
      appName: 'Auto Social Studio',
      stage: '第 5 阶段：产品化和企业可用',
      createdAt,
      updatedAt: createdAt
    },
    session: {
      activeUserId: 'user_ops_1',
      activeTeamId: 'team_brand'
    },
    teams: [
      {
        id: 'team_brand',
        name: '品牌运营部',
        plan: '企业版',
        monthlyAiCredits: 30000,
        usedAiCredits: 12450,
        publishQuota: 1000,
        usedPublishQuota: 320,
        storageQuotaGb: 1024,
        usedStorageGb: 238
      }
    ],
    users: [
      {
        id: 'user_ops_1',
        name: '张晓安',
        role: '运营专员',
        permissions: ['create_content', 'submit_review', 'create_publish_task']
      },
      {
        id: 'user_review_1',
        name: '李思雨',
        role: '审核主管',
        permissions: ['review_content', 'approve_publish']
      },
      {
        id: 'user_admin_1',
        name: '王子墨',
        role: '管理员',
        permissions: ['manage_settings', 'manage_team', 'view_dashboard']
      }
    ],
    products: [],
    assets: [],
    brands: [
      {
        id: 'brand_lumi',
        name: 'LumiCare',
        voice: '专业、温和、真实体验，不夸大承诺，强调使用场景和成分安全感。',
        forbiddenWords: ['最好', '第一', '永久', '治疗', '根治', '零风险'],
        defaultTags: ['护肤', '敏感肌', '通勤好物', '真实测评'],
        reviewRules: ['避免医疗功效暗示', '必须保留人工审核', '产品外观不得被 AI 改变']
      },
      {
        id: 'brand_daily',
        name: 'DailyMate',
        voice: '清晰、实用、接地气，强调性价比和真实使用感。',
        forbiddenWords: ['全网最低', '绝对', '永久', '保证'],
        defaultTags: ['通勤', '实用好物', '性价比'],
        reviewRules: ['价格话术需要人工确认', '不得使用绝对化承诺']
      }
    ],
    contentLibrary: {
      forbiddenWords: ['最好', '第一', '永久', '治疗', '根治', '全网最低', '绝对有效'],
      brandVoice: '真实、清楚、少夸张。先说使用场景，再说卖点，最后给出行动建议。',
      reusableAngles: ['换季护理', '通勤效率', '送礼场景', '避坑测评', '办公室常备'],
      promptSettings: {
        basePrompt: '请基于产品信息、品牌语气、平台用户画像、客户补充提示词，生成适合发布前审核的图文内容。',
        titlePrompt: '标题要明确平台风格，避免夸大和绝对化表达。',
        bodyPrompt: '正文先给场景，再给产品卖点，最后给真实建议或行动引导。',
        imagePrompt: '图片应保持产品主体真实，优化背景、构图、光影和中文排版，不改动产品外观。',
        compliancePrompt: '严格避免医疗功效、绝对化承诺、虚假低价和无法验证的结果暗示。',
        customerPrompt: '客户可在这里输入本次活动特别想强调的关键词、优惠、禁区或语气偏好。'
      },
      historicalHits: [
        {
          title: '夏日防晒必备：清透不油腻的秘密',
          platform: '小红书',
          saves: 430,
          reason: '场景明确，标题有结果感'
        },
        {
          title: '这款精华让我换季护肤稳了很多',
          platform: '抖音',
          saves: 318,
          reason: '开头直接，口播节奏强'
        }
      ]
    },
    platformProfiles: platforms,
    generatedContent: [],
    reviews: [],
    accounts: platforms.map((profile, index) => ({
      id: `account_${profile.platform}_main`,
      platform: profile.platform,
      platformName: profile.name,
      accountName: `${index < 2 ? 'LumiCare' : 'DailyMate'} 官方运营号`,
      loginStatus: profile.platform === 'xiaohongshu' ? '需要登录' : '已登录',
      publishMode: profile.platform === 'xiaohongshu' ? '半自动发布' : '自动发布',
      defaultSchedule: index % 2 === 0 ? '当天 12:00' : '次日 10:00',
      manualReviewRequired: true,
      retryLimit: profile.platform === 'xiaohongshu' ? 2 : 1,
      lastLoginAt: profile.platform === 'xiaohongshu' ? null : createdAt
    })),
    publishTasks: [],
    logs: [],
    metrics: {
      today: {
        pendingReview: 0,
        pendingPublish: 0,
        publishingTasks: 0,
        contentPassRate: 0,
        exposure: 0,
        interactions: 0,
        clicks: 0,
        conversionRate: 0
      },
      platformStats: platforms.map((profile) => ({
        platform: profile.platform,
        platformName: profile.name,
        exposure: 0,
        interactions: 0,
        clicks: 0,
        conversionRate: 0
      })),
      manualEntries: [],
      chart: []
    },
    settings: {
      modelSelections: {
        text: 'ai_gpt55_text',
        image: 'ai_gpt_image2',
        video: 'ai_veo31_video'
      },
      ai: [
        {
          id: 'ai_gpt55_text',
          provider: 'OpenAI-Compatible',
          sharedApiGroup: 'openai_compatible',
          type: 'text',
          displayName: 'GPT 5.5 文本模型',
          apiBaseUrl: process.env.OPENAI_COMPAT_BASE_URL || 'http://stable.gptbest.vip:9088',
          endpointPath: '/v1/chat/completions',
          modelName: process.env.OPENAI_TEXT_MODEL || 'gpt-5.5',
          fallbackModelName: 'gpt-5.5-mini',
          temperature: 0.72,
          maxTokens: 1800,
          thinkingEnabled: false,
          enabled: true,
          apiKeySaved: true,
          officialDocUrl: '',
          officialDoc: {
            fileName: 'gpt-chat-doc.md',
            localPath: 'data/model-docs/ai_gpt55_text/gpt-chat-doc.md',
            uploadedAt: createdAt,
            note: '来自一站式 AI 文档，用于聊天模型请求参数参考。'
          },
          paramsNotes: '默认文本模型。接口为 /v1/chat/completions，使用 messages、temperature、max_tokens 和 JSON 输出。'
        },
        {
          id: 'ai_deepseek_text',
          provider: 'DeepSeek',
          type: 'text',
          displayName: 'DeepSeek 文案模型',
          apiBaseUrl: process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
          endpointPath: '/chat/completions',
          modelName: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
          fallbackModelName: 'deepseek-reasoner',
          temperature: 0.72,
          maxTokens: 1800,
          thinkingEnabled: false,
          enabled: true,
          apiKeySaved: Boolean(process.env.DEEPSEEK_API_KEY),
          officialDocUrl: 'https://api-docs.deepseek.com/',
          officialDoc: null,
          paramsNotes: '优先用于中文图文文案和平台差异化标题。'
        },
        {
          id: 'ai_gpt_image2',
          provider: 'OpenAI-Compatible',
          sharedApiGroup: 'openai_compatible',
          type: 'image',
          displayName: 'GPT Image 2',
          apiBaseUrl: process.env.OPENAI_COMPAT_BASE_URL || 'http://stable.gptbest.vip:9088',
          endpointPath: '/v1/images/generations',
          modelName: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2',
          fallbackModelName: '',
          size: '1024x1024',
          responseFormat: 'url',
          outputFormat: 'png',
          transparentBackground: false,
          enabled: true,
          apiKeySaved: true,
          officialDocUrl: '',
          officialDoc: {
            fileName: 'gpt-image2-reference.md',
            localPath: 'data/model-docs/ai_gpt_image2/gpt-image2-reference.md',
            uploadedAt: createdAt,
            note: '参照本机 GPT Image2 生图软件项目整理。'
          },
          paramsNotes: '用于图文封面、种草图和内容卡片。'
        },
        {
          id: 'ai_veo31_video',
          provider: 'OpenAI-Compatible',
          sharedApiGroup: 'openai_compatible',
          type: 'video',
          displayName: 'Veo 3.1 视频模型',
          apiBaseUrl: process.env.OPENAI_COMPAT_BASE_URL || 'http://stable.gptbest.vip:9088',
          submitPath: '/v2/videos/generations',
          statusPath: '/v2/videos/generations/:task_id',
          modelName: process.env.OPENAI_VIDEO_MODEL || 'veo3.1',
          duration: 5,
          aspectRatio: '16:9',
          resolution: '780P',
          watermark: false,
          enabled: true,
          apiKeySaved: true,
          officialDocUrl: '',
          officialDoc: {
            fileName: 'unified-generation-doc.md',
            localPath: 'data/model-docs/ai_veo31_video/unified-generation-doc.md',
            uploadedAt: createdAt,
            note: '来自一站式 AI 文档，用于视频生成提交与轮询参数参考。'
          },
          paramsNotes: '提交接口 /v2/videos/generations，返回 task_id；轮询 /v2/videos/generations/:task_id。默认模型 veo3.1。'
        }
      ],
      publishing: {
        requireHumanReview: true,
        minDelaySeconds: 8,
        maxRetry: 2,
        xiaohongshuLoginManual: true
      },
      dataConnections: {
        active: 'local_json',
        connections: [
          {
            id: 'local_json',
            name: '本地 JSON 文件',
            type: 'local_json',
            enabled: true,
            status: 'connected',
            description: '默认开发模式，数据写入 data/store.json，密钥写入 data/secrets.local.json。',
            config: {
              storePath: 'data/store.json',
              secretsPath: 'data/secrets.local.json',
              generatedAssetsPath: 'data/generated-assets',
              localAssetsPath: 'data/assets',
              modelDocsPath: 'data/model-docs'
            }
          },
          {
            id: 'postgres_primary',
            name: 'PostgreSQL 主库',
            type: 'postgres',
            enabled: false,
            status: 'not_configured',
            description: '企业部署模式，保存产品、内容、审核、任务和日志。',
            config: {
              connectionString: process.env.DATABASE_URL || '',
              ssl: true,
              poolMin: 1,
              poolMax: 8
            }
          },
          {
            id: 'object_storage',
            name: 'S3 / MinIO 素材存储',
            type: 'object_storage',
            enabled: false,
            status: 'not_configured',
            description: '企业素材、生成封面、失败截图和发布凭证的对象存储。',
            config: {
              endpoint: process.env.S3_ENDPOINT || '',
              bucket: process.env.S3_BUCKET || '',
              region: process.env.S3_REGION || 'auto',
              accessKeySaved: Boolean(process.env.S3_ACCESS_KEY_ID)
            }
          }
        ]
      }
    }
  };
}

function platformSeed() {
  return [
    {
      id: 'profile_xhs',
      platform: 'xiaohongshu',
      name: '小红书',
      icon: '小',
      avatarStyle: 'rose',
      audienceProfile: '女性用户、生活方式用户、消费决策前主动搜索的人群，重视真实体验和避坑建议。',
      customerPrompt: '强调真实使用体验、图片质感和使用前后场景，不要像硬广。',
      contentStyle: '种草笔记、清单、测评、场景化标题。',
      titleRules: '疑问句、强共鸣、生活场景，控制夸张词。',
      tagRules: '品类词 + 人群词 + 场景词。',
      forbiddenRules: '避免医疗功效、绝对化承诺和虚假价格。',
      promotionAdvice: '保留真实试用感，图片要清爽，正文分段短。'
    },
    {
      id: 'profile_douyin',
      platform: 'douyin',
      name: '抖音',
      icon: '抖',
      avatarStyle: 'blue',
      audienceProfile: '刷短视频的泛兴趣用户，停留时间短，容易被强开头和明确结果吸引。',
      customerPrompt: '前三秒要有钩子，适合做口播和短视频脚本。',
      contentStyle: '短视频标题、口播脚本、分镜脚本。',
      titleRules: '开头 3 秒有钩子，标题直接给结果。',
      tagRules: '热点词 + 品类词 + 转化词。',
      forbiddenRules: '避免诱导性夸张和无法验证的效果承诺。',
      promotionAdvice: '强调问题、解决方案、对比和动作指令。'
    },
    {
      id: 'profile_kuaishou',
      platform: 'kuaishou',
      name: '快手',
      icon: '快',
      avatarStyle: 'orange',
      audienceProfile: '偏真实、接地气、重视信任和长期使用价值的用户。',
      customerPrompt: '语气朴素一点，多讲耐用、实用和价格理由。',
      contentStyle: '真人介绍、工厂/门店背书、实用表达。',
      titleRules: '简单直接，少包装，多使用价值。',
      tagRules: '价格、耐用、实用、信任感。',
      forbiddenRules: '避免虚假低价和过度承诺。',
      promotionAdvice: '语气朴素，突出实用和长期使用。'
    },
    {
      id: 'profile_shipinhao',
      platform: 'shipinhao',
      name: '视频号',
      icon: '视',
      avatarStyle: 'green',
      audienceProfile: '私域和熟人传播用户，更重视可信度、品牌解释和服务承接。',
      customerPrompt: '更稳重，适合企业号或私域转化，不要太网感。',
      contentStyle: '品牌介绍、产品讲解、案例和活动通知。',
      titleRules: '稳重、清楚、低夸张。',
      tagRules: '品牌、行业、服务、案例。',
      forbiddenRules: '避免标题党和不实背书。',
      promotionAdvice: '增强可信度，加入咨询或私域承接话术。'
    },
    {
      id: 'profile_bilibili',
      platform: 'bilibili',
      name: 'Bilibili',
      icon: 'B',
      avatarStyle: 'cyan',
      audienceProfile: '年轻内容消费者，愿意看更完整的测评、教程和拆解，反感生硬广告。',
      customerPrompt: '要像认真测评或教程，保留结构和信息密度。',
      contentStyle: '测评长标题、教程脚本、对比拆解。',
      titleRules: '说明内容价值，避免过短和纯转化标题。',
      tagRules: '测评、教程、开箱、生活方式。',
      forbiddenRules: '避免硬广口吻和无依据对比。',
      promotionAdvice: '多给过程、参数、真实体验和购买判断标准。'
    },
    {
      id: 'profile_tiktok',
      platform: 'tiktok',
      name: 'TikTok',
      icon: 'T',
      avatarStyle: 'black',
      audienceProfile: '海外短视频用户，关注视觉冲击、简短表达、趋势音乐和直接演示。',
      customerPrompt: '内容要适合海外短视频，中文后台先生成中文说明和英文标题建议。',
      contentStyle: '短视频 hook、英文标题建议、演示型脚本。',
      titleRules: '更短、更直接，保留英文标题建议。',
      tagRules: '品类英文词、趋势词、场景词。',
      forbiddenRules: '避免跨境违规功效和敏感承诺。',
      promotionAdvice: '强调画面动作、前 2 秒变化和简短字幕。'
    },
    {
      id: 'profile_baijiahao',
      platform: 'baijiahao',
      name: '百家号',
      icon: '百',
      avatarStyle: 'navy',
      audienceProfile: '搜索和资讯阅读用户，偏理性，需要标题清楚、结构完整和信息可信。',
      customerPrompt: '更像资讯文章或消费建议，结构要完整。',
      contentStyle: '资讯稿、消费建议、产品科普。',
      titleRules: '清楚表达主题和价值，少用夸张情绪词。',
      tagRules: '行业、品类、消费建议。',
      forbiddenRules: '避免虚假新闻式表述和不实数据。',
      promotionAdvice: '补充背景、使用建议和注意事项。'
    },
    {
      id: 'profile_toutiao',
      platform: 'toutiao',
      name: '今日头条',
      icon: '头',
      avatarStyle: 'red',
      audienceProfile: '泛资讯用户，重视信息效率、标题清晰和可读性。',
      customerPrompt: '标题要清楚但不标题党，正文更像实用文章。',
      contentStyle: '实用清单、趋势解读、消费建议。',
      titleRules: '直接点题，适度悬念，避免过度标题党。',
      tagRules: '热点、品类、场景、人群。',
      forbiddenRules: '避免夸大、误导和无法验证的数据。',
      promotionAdvice: '首段先给结论，再分点展开。'
    }
  ];
}
