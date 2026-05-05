import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeId, nowIso, paths } from './dataStore.js';
import { callOpenAIImage, callTextJson, submitVideoGeneration } from './aiProviders.js';

export const platformMeta = {
  xiaohongshu: {
    name: '小红书',
    titleLabel: '种草标题',
    bodyLabel: '图文正文',
    tone: '真实体验、生活方式、精致但不夸张',
    tags: ['种草笔记', '真实测评', '生活方式']
  },
  douyin: {
    name: '抖音',
    titleLabel: '短视频标题',
    bodyLabel: '视频描述',
    tone: '强开头、短节奏、问题到解决方案',
    tags: ['短视频脚本', '强钩子', '转化']
  },
  kuaishou: {
    name: '快手',
    titleLabel: '生活化标题',
    bodyLabel: '发布描述',
    tone: '接地气、真实、强调实用和信任',
    tags: ['实用好物', '性价比', '真实介绍']
  },
  shipinhao: {
    name: '视频号',
    titleLabel: '品牌标题',
    bodyLabel: '正式文案',
    tone: '稳重、可信、面向私域转化',
    tags: ['品牌介绍', '产品讲解', '私域转化']
  },
  bilibili: {
    name: 'Bilibili',
    titleLabel: '测评标题',
    bodyLabel: '视频简介',
    tone: '信息密度高、过程完整、少硬广',
    tags: ['测评', '教程', '开箱']
  },
  tiktok: {
    name: 'TikTok',
    titleLabel: '海外短视频标题',
    bodyLabel: '短视频说明',
    tone: '画面动作强、开头快、字幕简洁',
    tags: ['short video', 'demo', 'lifestyle']
  },
  baijiahao: {
    name: '百家号',
    titleLabel: '资讯标题',
    bodyLabel: '资讯正文',
    tone: '理性、完整、可检索、低夸张',
    tags: ['消费建议', '产品科普', '资讯']
  },
  toutiao: {
    name: '今日头条',
    titleLabel: '实用标题',
    bodyLabel: '图文正文',
    tone: '先给结论、分点展开、信息效率高',
    tags: ['实用清单', '消费建议', '趋势']
  }
};

const workflowSteps = [
  { id: 'validate', label: '校验产品素材' },
  { id: 'text', label: '生成平台文案' },
  { id: 'image', label: '生成平台图片' },
  { id: 'save', label: '保存结果' }
];

export async function generateContentPackage({ store, secrets, input }) {
  const product = store.products.find((item) => item.id === input.productId) || store.products[0];
  if (!product) throw workflowError({ step: 'validate', message: '没有可用产品，工作流停在素材校验。', reason: 'missing_product' });

  const platforms = (input.platforms?.length ? input.platforms : ['xiaohongshu']).filter(Boolean);
  const brand = store.brands.find((item) => item.id === product.brandId) || store.brands[0];
  const textConfig = selectModel(store, 'text', input.textModelId);
  const imageConfig = selectModel(store, 'image', input.imageModelId);
  const videoConfig = selectModel(store, 'video', input.videoModelId);
  const profiles = store.platformProfiles.filter((profile) => platforms.includes(profile.platform));
  const productAsset = primaryProductAsset(store, product.id);
  if (!productAsset) throw workflowError({ step: 'validate', message: '该产品还没有本地图片素材，请先在产品素材库上传照片。工作流未进入文案生成。', reason: 'missing_product_asset' });
  if (!textConfig) throw workflowError({ step: 'text', message: '文案模型未启用，无法生成真实平台文案。未保存任何模板兜底结果。', reason: 'text_provider_disabled', modelType: 'text' });
  if (!imageConfig || input.generateImage === false) throw workflowError({ step: 'image', message: '图片模型未启用，无法生成真实平台效果图。未保存任何模板兜底结果。', reason: 'image_provider_disabled', modelType: 'image' });

  const llmResult = await maybeGenerateWithTextModel({ product, brand, profiles, store, input, textConfig, secrets });
  if (!llmResult.ok) {
    throw providerWorkflowError({
      step: 'text',
      label: '文案模型',
      result: llmResult,
      platformName: '全部平台',
      modelConfig: textConfig,
      modelType: 'text'
    });
  }

  const contentItems = [];
  const generatedBy = textConfig.displayName || textConfig.provider || textConfig.modelName;
  const rawItems = normalizeModelItems(llmResult.data, { platforms, textConfig });
  const imageCount = Math.min(4, Math.max(1, Number(input.imageCount || 2)));

  for (const rawItem of rawItems) {
    const profile = store.platformProfiles.find((entry) => entry.platform === rawItem.platform) || {};
    const item = groundContentItem(rawItem, { product, profile, store });
    const id = makeId('content');
    const audit = auditContent({
      title: item.title,
      body: item.body,
      hashtags: item.hashtags,
      forbiddenWords: combinedForbiddenWords(store, brand)
    });

    const imageUrls = [];
    let imageSource = imageConfig.displayName || imageConfig.modelName || '图片模型';
    let videoJob = null;
    let videoWarning = '';

    const refImages = await resolveReferenceImages(productAsset);
    for (let index = 0; index < imageCount; index += 1) {
      const imageResult = await callOpenAIImage({
        config: imageConfig,
        secrets,
        prompt: buildImagePrompt({ product, platform: item.platformName, title: item.title, style: input.style, store, profile, hasReferenceImage: refImages.length > 0, variantIndex: index }),
        contentId: `${id}_${index + 1}`,
        referenceImages: refImages
      });

      if (imageResult.ok) {
        imageUrls.push(imageResult.imageUrl);
        continue;
      }
      throw providerWorkflowError({
        step: 'image',
        label: `${item.platformName || item.platform} 图片模型`,
        result: imageResult,
        platform: item.platform,
        platformName: item.platformName,
        modelConfig: imageConfig,
        modelType: 'image',
        variantIndex: index + 1,
        variantLabel: imageVariantLabel(index)
      });
    }

    contentItems.push({
      id,
      productId: product.id,
      platform: item.platform,
      platformName: item.platformName,
      title: audit.safeTitle,
      body: audit.safeBody,
      hashtags: item.hashtags,
      imageUrls,
      videoScript: item.videoScript || '',
      videoJob,
      videoWarning,
      status: audit.passed ? '待审核' : '需修改',
      riskLevel: audit.riskLevel,
      audit,
      generatedBy,
      imageSource,
      basisSources: ['material_library', 'user_profile', 'prompt_library'],
      source: 'AI生成中心',
      promptContext: item.promptContext || '',
      createdAt: nowIso()
    });

    const content = contentItems.at(-1);
    if (input.generateVideo && videoConfig) {
      const videoResult = await submitVideoGeneration({
        config: videoConfig,
        secrets,
        prompt: buildVideoPrompt({ product, item: content, style: input.style }),
        imageUrls: imageUrls.filter((url) => /^https?:\/\//.test(url))
      });
      if (videoResult.ok) {
        content.videoJob = {
          taskId: videoResult.taskId,
          status: videoResult.status,
          provider: videoConfig.displayName || videoConfig.provider,
          model: videoConfig.modelName,
          createdAt: nowIso()
        };
      } else {
        content.videoWarning = explainProviderFallback(videoResult.reason);
      }
    } else if (input.generateVideo) {
      content.videoWarning = '视频模型未启用，未提交视频生成任务。';
    }
  }

  return contentItems;
}

function selectModel(store, type, requestedId) {
  const models = store.settings.ai.filter((item) => item.type === type && item.enabled);
  return (
    models.find((item) => item.id === requestedId) ||
    models.find((item) => item.id === store.settings.modelSelections?.[type]) ||
    models[0]
  );
}

function primaryProductAsset(store, productId) {
  return store.assets.find((asset) => asset.productId === productId && asset.status === '本地素材') ||
    store.assets.find((asset) => asset.productId === productId);
}

async function buildLocalGraphicCard({ contentId, product, item, productAsset, store }) {
  await fs.mkdir(paths.generatedDir, { recursive: true });
  const fileName = `${contentId}.svg`;
  const filePath = path.join(paths.generatedDir, fileName);
  const profile = store.platformProfiles.find((entry) => entry.platform === item.platform) || {};
  const promptSettings = store.contentLibrary?.promptSettings || {};
  const assetHref = productAsset?.fileUrl || `/api/placeholders/product/${product.id}.svg`;
  const titleLines = wrapSvgText(item.title, 15).slice(0, 3);
  const pointLines = wrapSvgText(product.sellingPoints?.join(' / ') || product.description || product.category, 18).slice(0, 2);
  const audience = profile.audienceProfile || product.targetAudience || '目标用户';
  const style = profile.contentStyle || promptSettings.basePrompt || '真实、清晰、适合发布前审核';

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350" data-basis="material-library user-profile prompt-style">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f8fbff"/>
      <stop offset="1" stop-color="#eaf1ff"/>
    </linearGradient>
    <clipPath id="photoClip"><rect x="76" y="92" width="928" height="690" rx="34"/></clipPath>
  </defs>
  <rect width="1080" height="1350" fill="url(#bg)"/>
  <rect x="48" y="48" width="984" height="1254" rx="42" fill="#ffffff" stroke="#dbe5f5" stroke-width="2"/>
  <image href="${escapeSvg(assetHref)}" x="76" y="92" width="928" height="690" preserveAspectRatio="xMidYMid slice" clip-path="url(#photoClip)"/>
  <rect x="76" y="650" width="928" height="132" fill="rgba(15,23,42,0.62)"/>
  <text x="112" y="724" fill="#ffffff" font-size="34" font-family="Microsoft YaHei, PingFang SC, Arial" font-weight="800">${escapeSvg(product.name)}</text>
  <text x="112" y="770" fill="#dbeafe" font-size="24" font-family="Microsoft YaHei, PingFang SC, Arial">${escapeSvg(item.platformName)} · ${escapeSvg(product.category || '产品')}</text>
  <text x="86" y="872" fill="#0f172a" font-size="46" font-family="Microsoft YaHei, PingFang SC, Arial" font-weight="900">
    ${titleLines.map((line, index) => `<tspan x="86" dy="${index === 0 ? 0 : 58}">${escapeSvg(line)}</tspan>`).join('')}
  </text>
  <rect x="86" y="1056" width="908" height="132" rx="22" fill="#f8fafc" stroke="#dbe5f5"/>
  <text x="122" y="1110" fill="#1e3a8a" font-size="25" font-family="Microsoft YaHei, PingFang SC, Arial" font-weight="800">素材与画像依据</text>
  <text x="122" y="1156" fill="#334155" font-size="24" font-family="Microsoft YaHei, PingFang SC, Arial">
    ${pointLines.map((line, index) => `<tspan x="122" dy="${index === 0 ? 0 : 34}">${escapeSvg(line)}</tspan>`).join('')}
  </text>
  <text x="86" y="1238" fill="#64748b" font-size="22" font-family="Microsoft YaHei, PingFang SC, Arial">
    <tspan x="86">用户画像：${escapeSvg(trimText(audience, 34))}</tspan>
    <tspan x="86" dy="34">风格提示：${escapeSvg(trimText(style, 34))}</tspan>
  </text>
</svg>`;
  await fs.writeFile(filePath, svg, 'utf8');
  return `/generated-assets/${fileName}`;
}

async function maybeGenerateWithTextModel({ product, brand, profiles, store, input, textConfig, secrets }) {
  const systemPrompt = [
    '你是企业内容运营平台的内容策略与文案生成模块。',
    '输出必须是合法 JSON，不要输出 Markdown。',
    '必须用中文生成，面向普通企业运营人员。',
    '必须把产品信息、品牌语气、内容提示词库中的发布前提示词、平台层面的用户画像和客户手动提示词一起纳入创作。',
    '每个平台都必须结合该平台的 audienceProfile、contentStyle、titleRules、promotionAdvice、forbiddenRules 和 customerPrompt。',
    '避免绝对化承诺、医疗功效暗示和无法验证的夸张表达。',
    '每个平台文案风格要明显不同。'
  ].join('\n');

  const userPrompt = JSON.stringify(
    {
      output_schema: {
        items: [
          {
            platform: Object.keys(platformMeta).join(' | '),
            platformName: '平台中文名',
            title: '标题',
            body: '正文或描述',
            hashtags: ['话题标签，不含 #'],
            videoScript: '视频平台需要口播或分镜，图文平台可为空',
            promptContext: '简述使用了哪些平台画像和客户提示词'
          }
        ]
      },
      product,
      brand,
      prompt_settings: store.contentLibrary?.promptSettings,
      platform_profiles: profiles,
      generation_requirements: {
        must_use_publish_prompt: store.contentLibrary?.promptSettings?.customerPrompt || '',
        must_use_platform_persona_fields: ['audienceProfile', 'customerPrompt', 'contentStyle', 'titleRules', 'promotionAdvice', 'forbiddenRules'],
        must_return_all_platforms: input.platforms || [],
        failure_policy: '如果无法满足任一平台，不要编造模板内容，应返回模型错误。'
      },
      user_options: {
        style: input.style || '专业种草',
        contentTypes: input.contentTypes || ['图文笔记'],
        campaign: input.campaign || '',
        extraRequirement: input.extraRequirement || ''
      }
    },
    null,
    2
  );

  return callTextJson({ config: textConfig, secrets, systemPrompt, userPrompt });
}

function normalizeModelItems(data, { platforms, textConfig }) {
  const items = Array.isArray(data?.items) ? data.items : [];
  const normalized = [];

  for (const platform of platforms) {
    const found = items.find((item) => item.platform === platform);
    if (!found) {
      const platformName = platformMeta[platform]?.name || platform;
      throw workflowError({
        step: 'text',
        platform,
        platformName,
        modelConfig: textConfig,
        modelType: 'text',
        reason: 'missing_platform_text',
        message: `文案模型没有返回 ${platformName} 的平台内容。未保存任何模板兜底结果。`
      });
    }
    const normalizedItem = {
      platform,
      platformName: found.platformName || platformMeta[platform]?.name || platform,
      title: String(found.title || '').trim(),
      body: String(found.body || '').trim(),
      hashtags: normalizeTags(found.hashtags),
      videoScript: String(found.videoScript || '').trim(),
      promptContext: String(found.promptContext || '').trim()
    };
    if (!normalizedItem.title || !normalizedItem.body) {
      throw workflowError({
        step: 'text',
        platform,
        platformName: normalizedItem.platformName,
        modelConfig: textConfig,
        modelType: 'text',
        reason: 'invalid_platform_text',
        message: `${normalizedItem.platformName} 的文案缺少标题或正文。未保存任何模板兜底结果。`
      });
    }
    normalized.push(normalizedItem);
  }

  return normalized;
}

function groundContentItem(item, { product, profile, store }) {
  const promptSettings = store.contentLibrary?.promptSettings || {};
  const title = String(item.title || '').includes(product.name)
    ? String(item.title || '')
    : `${product.name}｜${String(item.title || `${product.category}真实体验`).replace(product.category, '').trim() || '真实体验'}`;
  const basis = [
    product.sellingPoints?.length ? `核心卖点：${product.sellingPoints.slice(0, 3).join('、')}` : '',
    product.targetAudience ? `目标人群：${product.targetAudience}` : '',
    profile.audienceProfile ? `平台用户画像：${profile.audienceProfile}` : '',
    profile.contentStyle ? `平台风格：${profile.contentStyle}` : '',
    promptSettings.customerPrompt ? `客户提示：${promptSettings.customerPrompt}` : '',
    profile.customerPrompt ? `平台补充：${profile.customerPrompt}` : ''
  ].filter(Boolean).join('；');
  const body = String(item.body || '').includes(product.name)
    ? String(item.body || '')
    : `${product.name}：${String(item.body || '').trim()}`;
  return {
    ...item,
    title,
    body,
    promptContext: [item.promptContext, basis].filter(Boolean).join('；')
  };
}

function fallbackItems({ product, brand, platforms, input = {}, profiles = [], store = {} }) {
  return platforms.map((platform) => {
    const meta = platformMeta[platform] || platformMeta.xiaohongshu;
    const profile = profiles.find((item) => item.platform === platform) || {};
    const promptSettings = store.contentLibrary?.promptSettings || {};
    const points = product.sellingPoints?.slice(0, 3).join('、') || '真实好用';
    const audience = product.targetAudience || '目标用户';
    const price = product.price ? `参考价格 ${product.price}` : '';
    const style = input.style || '专业种草';
    const profileContext = [
      profile.audienceProfile && `用户画像：${profile.audienceProfile}`,
      profile.contentStyle && `内容风格：${profile.contentStyle}`,
      profile.titleRules && `标题规则：${profile.titleRules}`,
      profile.promotionAdvice && `发布建议：${profile.promotionAdvice}`,
      profile.customerPrompt && `客户提示：${profile.customerPrompt}`
    ].filter(Boolean).join('；');
    const customerPrompt = [promptSettings.customerPrompt, profileContext, input.extraRequirement].filter(Boolean).join('；');

    if (platform === 'douyin' || platform === 'tiktok') {
      const englishHint = platform === 'tiktok' ? '\n英文标题建议：Quick demo: why this product fits daily routines.' : '';
      return {
        platform,
        platformName: meta.name,
        title: `${product.name}适合谁？3 个场景说清楚`,
        body: `如果你正在找一款${product.category}，先看这 3 点：${points}。适合${audience}，${price}。发布时重点放在开头钩子、画面动作和真实演示，避免夸张承诺。${englishHint}`,
        hashtags: normalizeTags([product.category, '好物测评', '产品推荐', style, ...meta.tags]),
        videoScript: `开场：很多人买${product.category}只看价格，但真正影响体验的是场景。\n展示：拿出${product.name}，依次讲${points}。\n收束：适合${audience}，购买前按自己的使用频率选择。`,
        promptContext: customerPrompt
      };
    }

    if (platform === 'bilibili') {
      return {
        platform,
        platformName: meta.name,
        title: `${product.name}真实体验：适合谁、不适合谁、怎么选`,
        body: `这期按“使用场景 - 关键卖点 - 购买建议”拆解${product.name}。核心看点是${points}，更适合${audience}。${price}。建议视频里保留实拍、参数或细节对比，减少硬广感。`,
        hashtags: normalizeTags([product.category, '测评', '开箱', '消费建议']),
        videoScript: `1. 说明为什么测这款产品。\n2. 展示外观和使用细节。\n3. 讲适合人群：${audience}。\n4. 总结优点、限制和购买建议。`,
        promptContext: customerPrompt
      };
    }

    if (platform === 'baijiahao' || platform === 'toutiao') {
      return {
        platform,
        platformName: meta.name,
        title: `选${product.category}前先看这几点：以${product.name}为例`,
        body: `结论先说：${product.name}的主要优势是${points}，更适合${audience}。${price}。\n\n选择这类产品时，建议重点看使用场景、长期体验和售后信息。发布前还需要确认库存、活动价格和平台合规表述，避免把体验描述写成绝对承诺。`,
        hashtags: normalizeTags([product.category, '消费建议', '产品科普', style]),
        videoScript: '',
        promptContext: customerPrompt
      };
    }

    if (platform === 'kuaishou') {
      return {
        platform,
        platformName: meta.name,
        title: `${product.name}，日常用着顺手才是真的`,
        body: `这款${product.name}不是靠夸张包装，主要看中${points}。日常用起来省心，适合${audience}。${price}，发布前建议再核对库存和活动价。`,
        hashtags: normalizeTags([product.category, '实用好物', '真实分享']),
        videoScript: `真人出镜介绍产品，先说为什么买，再展示细节，最后提醒按需求选择。`,
        promptContext: customerPrompt
      };
    }

    if (platform === 'shipinhao') {
      return {
        platform,
        platformName: meta.name,
        title: `${brand?.name || '品牌'} ${product.name}产品介绍`,
        body: `${product.name}面向${audience}，核心特点是${points}。我们建议结合真实使用场景了解产品，发布前可咨询客服确认规格、库存和活动信息。`,
        hashtags: normalizeTags([brand?.name || '品牌', product.category, '产品介绍']),
        videoScript: `第一段介绍品牌和产品定位；第二段讲使用场景；第三段给出咨询或私域承接话术。`,
        promptContext: customerPrompt
      };
    }

    return {
      platform,
      platformName: meta.name,
      title: `换个场景看${product.name}，比硬推更容易种草`,
      body: `最近在整理${product.category}清单，这款${product.name}比较适合${audience}。\n\n我会先看三个点：${points}。${price ? `目前${price}，` : ''}如果你也在找同类产品，可以先从使用场景和真实体验判断。\n\n发布前提示：${customerPrompt || promptSettings.compliancePrompt || '保留真实体验，避免夸大。'}`,
      hashtags: normalizeTags([product.category, '真实测评', '种草笔记', '通勤好物']),
      videoScript: '',
      promptContext: customerPrompt
    };
  });
}

export function auditContent({ title, body, hashtags, forbiddenWords }) {
  const warnings = [];
  const replacements = [];
  let safeTitle = title || '';
  let safeBody = body || '';

  for (const word of forbiddenWords) {
    if (!word) continue;
    const hitTitle = safeTitle.includes(word);
    const hitBody = safeBody.includes(word);
    if (hitTitle || hitBody) {
      warnings.push(`命中禁用词：${word}`);
      const replacement = saferWord(word);
      replacements.push({ word, replacement });
      safeTitle = safeTitle.split(word).join(replacement);
      safeBody = safeBody.split(word).join(replacement);
    }
  }

  const tagCount = Array.isArray(hashtags) ? hashtags.length : 0;
  if (tagCount > 10) warnings.push('话题标签超过 10 个，建议精简。');
  if ((safeBody || '').length > 1200) warnings.push('正文超过 1200 字，建议缩短。');

  return {
    passed: warnings.length === 0,
    warnings,
    replacements,
    safeTitle,
    safeBody,
    riskLevel: warnings.length >= 3 ? '高' : warnings.length ? '中' : '低'
  };
}

export function combinedForbiddenWords(store, brand) {
  return Array.from(
    new Set([
      ...(store.contentLibrary?.forbiddenWords || []),
      ...(brand?.forbiddenWords || [])
    ])
  );
}

function saferWord(word) {
  const map = {
    最好: '更适合',
    第一: '靠前',
    永久: '长期',
    治疗: '护理',
    根治: '改善',
    全网最低: '活动价',
    绝对有效: '有帮助'
  };
  return map[word] || '更稳妥';
}

function normalizeTags(tags) {
  return Array.from(new Set((tags || []).map((tag) => String(tag).replace(/^#/, '').trim()).filter(Boolean))).slice(0, 10);
}

function buildImagePrompt({ product, platform, title, style, store, profile = {}, hasReferenceImage, variantIndex = 0 }) {
  const promptSettings = store.contentLibrary?.promptSettings || {};
  const productName = String(product?.name || '').trim() || '产品';
  const category = String(product?.category || '').trim() || '商品';
  const variantLabel = imageVariantLabel(variantIndex);
  const safePlatform = String(platform || '').trim() || '社交媒体';
  const safeTitle = String(title || '').trim() || `${productName}${variantLabel}展示`;
  const safeStyle = String(style || '').trim() || '专业、真实、清爽';

  const lines = [
    `为${safePlatform}生成一张中文电商${variantLabel}。`,
    `产品：${productName}。类别：${category}。`,
    product?.description ? `产品描述：${product.description}。` : '',
    product?.sellingPoints?.length ? `核心卖点：${product.sellingPoints.join('、')}。` : '',
    product?.targetAudience ? `产品目标人群：${product.targetAudience}。` : '',
    `标题文字必须清晰：${safeTitle}。`,
    `风格：${safeStyle}。`,
    promptSettings.basePrompt ? `内容提示词库基础提示词：${promptSettings.basePrompt}` : '',
    promptSettings.imagePrompt ? `内容提示词库图片提示词：${promptSettings.imagePrompt}` : '',
    promptSettings.compliancePrompt ? `内容提示词库合规提示词：${promptSettings.compliancePrompt}` : '',
    promptSettings.customerPrompt ? `发布前提示词：${promptSettings.customerPrompt}` : '',
    profile.audienceProfile ? `平台用户画像：${profile.audienceProfile}` : '',
    profile.customerPrompt ? `平台客户提示词：${profile.customerPrompt}` : '',
    profile.contentStyle ? `平台内容风格：${profile.contentStyle}` : '',
    profile.titleRules ? `平台标题规则：${profile.titleRules}` : '',
    profile.promotionAdvice ? `平台发布建议：${profile.promotionAdvice}` : '',
    profile.forbiddenRules ? `平台禁区：${profile.forbiddenRules}` : ''
  ].filter(Boolean);
  if (hasReferenceImage) {
    lines.push(
      '已附上产品素材原图，请以该图中的产品为参考生成模特展示图：让模特穿着或使用该产品，保持产品外观、颜色、花纹与原图一致，不改变产品本身细节。',
      '模特风格自然真实，场景与产品调性匹配，画面适合社交媒体种草发布。'
    );
  } else {
    lines.push(promptSettings.imagePrompt || '保持产品主体真实，只优化背景、光影和排版。');
  }
  lines.push('要求：画面干净，高级但不夸张；适合发布前审核。');
  return lines.join('\n');
}

function imageVariantLabel(index) {
  return ['主图封面', '场景种草图', '细节展示图', '对比说明图'][index] || '种草图';
}

async function resolveReferenceImages(productAsset) {
  if (!productAsset?.fileUrl?.startsWith('/local-assets/')) return [];
  try {
    const relative = productAsset.fileUrl.replace(/^\/local-assets\/?/, '');
    const absPath = path.join(paths.localAssetsDir, relative);
    const buffer = await fs.readFile(absPath);
    const mime = productAsset.mimeType || 'image/png';
    return [`data:${mime};base64,${buffer.toString('base64')}`];
  } catch {
    return [];
  }
}

function buildVideoPrompt({ product, item, style }) {
  return [
    `为 ${item.platformName || item.platform} 生成一条适合发布前审核的视频。`,
    `产品：${product.name}；品类：${product.category}。`,
    `标题：${item.title}`,
    `正文要点：${String(item.body || '').slice(0, 500)}`,
    `风格：${style || '真实、清晰、有转化但不夸张'}。`,
    item.videoScript ? `参考脚本：${item.videoScript}` : '',
    '要求：画面适合企业账号发布，主体清楚，避免夸大功效、医疗暗示和不实承诺。'
  ].filter(Boolean).join('\n');
}

function explainProviderFallback(reason) {
  const map = {
    missing_api_key: '未配置 API Key，已使用本地模板兜底。',
    provider_error: '模型接口返回错误，已使用本地模板兜底。',
    invalid_provider_json: '模型响应不是合法 JSON，已使用本地模板兜底。',
    invalid_model_json: '模型输出格式不符合内容包结构，已使用本地模板兜底。',
    text_provider_disabled: '文案模型未启用，已使用本地模板兜底。',
    provider_timeout: '模型接口超时，已使用本地模板兜底。',
    missing_image_result: '图片接口未返回图片，已使用本地封面兜底。'
  };
  return map[reason] || '模型调用不可用，已使用本地兜底。';
}

function providerFailureMessage(label, result = {}) {
  const map = {
    missing_api_key: '未配置 API Key',
    provider_error: `模型接口返回错误${result.status ? `（HTTP ${result.status}）` : ''}`,
    invalid_provider_json: '模型响应不是合法 JSON',
    invalid_model_json: '模型输出不是合法内容包 JSON',
    text_provider_disabled: '文案模型未启用',
    provider_timeout: '模型接口超时',
    missing_image_result: '图片接口没有返回图片'
  };
  const reason = map[result.reason] || result.reason || '模型调用失败';
  const detail = result.message ? `：${String(result.message).slice(0, 300)}` : '';
  return `${label}生成失败，未保存任何模板兜底结果。原因：${reason}${detail}`;
}

function providerWorkflowError({ step, label, result = {}, platform, platformName, modelConfig, modelType, variantIndex, variantLabel }) {
  return workflowError({
    step,
    platform,
    platformName,
    modelConfig,
    modelType,
    reason: result.reason || 'provider_error',
    detail: result.message || '',
    variantIndex,
    variantLabel,
    message: providerFailureMessage(label, result)
  });
}

function workflowError({ step, message, platform = 'all', platformName = '全部平台', modelConfig = {}, modelType = '', reason = 'workflow_error', detail = '', variantIndex = null, variantLabel = '' }) {
  const failedStep = step || 'validate';
  const workflow = {
    status: 'failed',
    failedStep,
    failedStepLabel: workflowStepLabel(failedStep),
    platform,
    platformName,
    modelType,
    modelName: modelConfig.displayName || modelConfig.modelName || modelConfig.provider || '',
    provider: modelConfig.provider || '',
    reason,
    detail: String(detail || '').slice(0, 500),
    message,
    variantIndex,
    variantLabel,
    steps: workflowSteps.map((item) => ({
      ...item,
      status: workflowStepOrder(item.id) < workflowStepOrder(failedStep)
        ? 'done'
        : item.id === failedStep ? 'failed' : 'pending'
    }))
  };
  const error = new Error(message);
  error.workflow = workflow;
  return error;
}

function workflowStepLabel(step) {
  return workflowSteps.find((item) => item.id === step)?.label || step || '未知步骤';
}

function workflowStepOrder(step) {
  const index = workflowSteps.findIndex((item) => item.id === step);
  return index === -1 ? workflowSteps.length : index;
}

function escapeSvg(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function trimText(value, maxLength) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function wrapSvgText(value, maxChars) {
  const text = String(value || '').trim();
  if (!text) return [''];
  const lines = [];
  let line = '';
  for (const char of text) {
    const next = `${line}${char}`;
    if (next.length > maxChars) {
      lines.push(line);
      line = char;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}
