const state = {
  store: null,
  selectedProductId: null,
  assetProductId: null,
  selectedPreviewPlatform: 'xiaohongshu',
  selectedContentId: null,
  editingContentId: null,
  settingsTab: 'ai'
};

let platformNames = {};
let platformColors = {};

boot();

async function boot() {
  bindNavigation();
  await refresh();
  document.getElementById('workDate').valueAsDate = new Date();
}

async function refresh() {
  const response = await api('/api/bootstrap');
  state.store = response.data;
  platformNames = Object.fromEntries(state.store.platformProfiles.map((item) => [item.platform, item.name]));
  platformColors = buildPlatformColors(state.store.platformProfiles);
  state.selectedProductId ||= state.store.products[0]?.id;
  state.assetProductId ||= state.selectedProductId || state.store.products[0]?.id;
  if (!productById(state.assetProductId)) state.assetProductId = state.store.products[0]?.id || null;
  const latest = state.store.generatedContent[0];
  state.selectedContentId ||= latest?.id;
  state.selectedPreviewPlatform = latest?.platform || state.selectedPreviewPlatform;
  renderAll();
}

function renderAll() {
  renderHeader();
  renderUsage();
  renderDashboard();
  renderAssets();
  renderContentLibrary();
  renderGenerate();
  renderReview();
  renderPublish();
  renderAnalytics();
  renderSettings();
}

function bindNavigation() {
  document.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  document.body.addEventListener('click', (event) => {
    const jump = event.target.closest('[data-jump]');
    if (jump) setView(jump.dataset.jump);
  });
}

function setView(view) {
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('is-active', item.dataset.view === view));
  document.querySelectorAll('.view').forEach((item) => item.classList.toggle('is-active', item.id === `view-${view}`));
}

function renderHeader() {
  const team = activeTeam();
  const user = activeUser();
  const teamSelect = document.getElementById('teamSelect');
  teamSelect.innerHTML = state.store.teams.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join('');
  teamSelect.value = team?.id || '';
  document.getElementById('userChip').innerHTML = `
    <div class="avatar">${escapeHtml(user?.name?.slice(0, 1) || '用')}</div>
    <div><strong>${escapeHtml(user?.name || '当前用户')}</strong><span>${escapeHtml(user?.role || '运营')}</span></div>
  `;
  document.getElementById('reviewBadge').textContent = state.store.reviews.filter((item) => item.status === '待审核' || item.status === '需修改').length;
}

function renderUsage() {
  const team = activeTeam();
  document.getElementById('usageCard').innerHTML = `
    <h3>套餐与用量</h3>
    ${quota('AI 生成点数', team.usedAiCredits, team.monthlyAiCredits)}
    ${quota('本月发布数', team.usedPublishQuota, team.publishQuota)}
    ${quota('存储空间', team.usedStorageGb, team.storageQuotaGb, ' GB')}
    <button class="secondary-btn" style="width:100%;margin-top:8px" data-jump="analytics">查看详情</button>
  `;
}

function renderDashboard() {
  renderProductFilters();
  renderDashboardProducts();
  renderQuickGenerate();
  renderPreview();
  renderReviewMini();
  renderTaskMini();
  renderMiniAnalytics();
}

function renderProductFilters() {
  const categories = unique(state.store.products.map((item) => item.category));
  const select = document.getElementById('productFilter');
  select.innerHTML = `<option value="">全部分类</option>${categories.map((item) => `<option>${escapeHtml(item)}</option>`).join('')}`;
  select.onchange = renderDashboardProducts;
  document.getElementById('productSearch').oninput = renderDashboardProducts;
}

function renderDashboardProducts() {
  const filter = document.getElementById('productFilter').value;
  const keyword = document.getElementById('productSearch').value.trim();
  const products = state.store.products.filter((item) => {
    if (filter && item.category !== filter) return false;
    if (keyword && !item.name.includes(keyword)) return false;
    return true;
  });
  document.getElementById('dashboardProducts').innerHTML = products.map((product) => productRow(product)).join('');
  document.querySelectorAll('[data-product-row]').forEach((row) => {
    row.addEventListener('click', () => {
      state.selectedProductId = row.dataset.productRow;
      renderDashboardProducts();
      renderQuickGenerate();
    });
  });
}

function productRow(product) {
  const asset = primaryAsset(product.id);
  const selected = product.id === state.selectedProductId ? ' is-selected' : '';
  return `
    <button class="product-row${selected}" data-product-row="${product.id}">
      <img src="${asset?.fileUrl || `/api/placeholders/product/${product.id}.svg`}" alt="${escapeHtml(product.name)}" />
      <span><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.category)} · 素材 ${state.store.assets.filter((item) => item.productId === product.id).length} 个</span></span>
      <em class="status-pill ${product.status === '在售' ? 'green' : 'orange'}">${escapeHtml(product.status)}</em>
    </button>
  `;
}

function renderQuickGenerate() {
  const product = selectedProduct();
  document.getElementById('quickGenerate').innerHTML = `
    <div class="quick-box">
      <div class="selected-product">
        已选产品：<strong>${escapeHtml(product?.name || '未选择')}</strong>
        <button class="link-btn" data-jump="assets">更换产品</button>
      </div>
      <div>
        <div class="field-title">发布平台</div>
        <div class="platform-picks">
          ${Object.entries(platformNames).map(([key, name]) => `<label class="pick is-active"><input type="checkbox" value="${key}" checked />${name}</label>`).join('')}
        </div>
      </div>
      <div class="flow-note">生成内容会自动进入发布中心，状态为“待审核”；审核通过后会转为“待发布”或“等待登录”。</div>
      <button class="primary-btn" id="quickGenerateBtn">开始 AI 生成</button>
      <small>文案优先 DeepSeek；图片使用系统设置中的 ChatGPT Image 2 / GPT Image 模型。</small>
    </div>
  `;
  document.getElementById('quickGenerateBtn').onclick = () => {
    setView('generate');
    document.getElementById('generateForm').productId.value = product?.id || '';
  };
}

function renderPreview() {
  const tabs = document.getElementById('previewTabs');
  const items = state.store.generatedContent;
  const platforms = unique(items.map((item) => item.platform));
  if (!platforms.includes(state.selectedPreviewPlatform)) state.selectedPreviewPlatform = platforms[0] || 'xiaohongshu';

  tabs.innerHTML = platforms.map((platform) => `
    <button class="platform-tab ${platform === state.selectedPreviewPlatform ? 'is-active' : ''}" data-preview-platform="${platform}">
      ${platformNames[platform] || platform}
    </button>
  `).join('');
  tabs.querySelectorAll('[data-preview-platform]').forEach((button) => {
    button.onclick = () => {
      state.selectedPreviewPlatform = button.dataset.previewPlatform;
      renderPreview();
    };
  });

  const content = items.find((item) => item.platform === state.selectedPreviewPlatform) || items[0];
  state.selectedContentId = content?.id || state.selectedContentId;
  document.getElementById('previewWrap').innerHTML = content ? previewMarkup(content, true) : emptyBox('暂无内容，先去 AI 生成中心创建内容包。');
}

function previewMarkup(content, editable = false) {
  return `
    <div class="phone">
      <div class="phone-shot"><img src="${content.imageUrls?.[0] || `/api/placeholders/cover/${content.id}.svg`}" alt="封面预览" /></div>
      <h3>${escapeHtml(content.title)}</h3>
      <p>${escapeHtml(content.body).slice(0, 92)}${content.body.length > 92 ? '...' : ''}</p>
      <div class="phone-tags">${content.hashtags.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join('')}</div>
    </div>
    <div class="editor-box">
      <div class="status-pill ${riskClass(content.riskLevel)}">风险：${escapeHtml(content.riskLevel)}</div>
      <label>标题</label>
      <input ${editable ? '' : 'readonly'} value="${escapeAttr(content.title)}" data-edit-title="${content.id}" />
      <label>正文</label>
      <textarea ${editable ? '' : 'readonly'} rows="7" data-edit-body="${content.id}">${escapeHtml(content.body)}</textarea>
      <label>话题</label>
      <input ${editable ? '' : 'readonly'} value="${escapeAttr(content.hashtags.join('，'))}" data-edit-tags="${content.id}" />
      ${content.videoScript ? `<label>视频脚本</label><textarea readonly rows="5">${escapeHtml(content.videoScript)}</textarea>` : ''}
      ${content.promptContext ? `<div class="info-box">提示词上下文：${escapeHtml(content.promptContext)}</div>` : ''}
      ${content.modelWarning ? `<div class="warning-box">${escapeHtml(content.modelWarning)}</div>` : ''}
      ${content.imageWarning ? `<div class="warning-box">${escapeHtml(content.imageWarning)}</div>` : ''}
      ${content.videoJob ? `<div class="info-box">视频任务：${escapeHtml(content.videoJob.model || '')} / ${escapeHtml(content.videoJob.status || '')} / ${escapeHtml(content.videoJob.taskId || '')}</div>` : ''}
      ${content.videoWarning ? `<div class="warning-box">${escapeHtml(content.videoWarning)}</div>` : ''}
      <div class="editor-actions">
        <button class="secondary-btn" data-save-content="${content.id}">保存草稿</button>
        <button class="primary-btn" data-submit-review="${content.id}">查看审核队列</button>
      </div>
    </div>
  `;
}

function renderReviewMini() {
  const rows = state.store.reviews.slice(0, 4);
  document.getElementById('reviewMiniTable').innerHTML = table(
    ['内容标题', '平台', '提交人', '优先级'],
    rows.map((item) => [
      escapeHtml(item.title),
      `<span class="status-pill ${platformColors[reversePlatform(item.platform)] || 'blue'}">${escapeHtml(item.platform)}</span>`,
      escapeHtml(item.submitter),
      `<span class="status-pill ${item.priority === '高' ? 'red' : 'orange'}">${escapeHtml(item.priority)}</span>`
    ])
  );
}

function renderTaskMini() {
  const rows = visibleTasks().slice(0, 4);
  document.getElementById('taskMiniTable').innerHTML = table(
    ['任务名称', '来源', '状态', '进度'],
    rows.map((item) => [
      escapeHtml(item.title),
      `<span>${escapeHtml(item.source || '发布中心')}</span>`,
      statusPill(item.status),
      `<div class="progress"><span style="width:${item.progress || 0}%"></span></div>`
    ])
  );
}

function renderMiniAnalytics() {
  const metrics = state.store.metrics.today;
  document.getElementById('miniAnalytics').innerHTML = `
    <div class="metric-grid">
      ${metric('曝光量', formatNumber(metrics.exposure), '+14.6%')}
      ${metric('互动量', formatNumber(metrics.interactions), '+8.3%')}
      ${metric('点击量', formatNumber(metrics.clicks), '+12.1%')}
      ${metric('转化率', `${metrics.conversionRate}%`, '+0.35%')}
    </div>
    ${lineChart(state.store.metrics.chart)}
  `;
}

function renderAssets() {
  const activeProduct = productById(state.assetProductId) || state.store.products[0];
  if (activeProduct) state.assetProductId = activeProduct.id;
  document.getElementById('activeAssetProduct').textContent = activeProduct ? `当前：${activeProduct.name}` : '新产品';
  document.getElementById('assetCount').textContent = `${state.store.assets.length} 个素材`;
  renderAssetLibrary();
  const productForm = document.getElementById('productForm');
  const assetFileInput = productForm.assetFile;
  const assetFileName = document.getElementById('assetFileName');
  assetFileInput.onchange = () => {
    assetFileName.textContent = assetFileInput.files[0]?.name || '未选择文件';
  };

  productForm.onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const file = formData.get('assetFile');
    if (!file?.size) return toast('请选择一张产品图片');
    if (!String(formData.get('name') || '').trim()) return toast('请填写产品名称');
    const submitButton = form.querySelector('button[type="submit"]');
    setButtonBusy(submitButton, true, '正在入库...');
    try {
      const dataUrl = await fileToDataUrl(file);
      const response = await api('/api/assets/save-product-material', {
        productId: formData.get('productId'),
        name: formData.get('name'),
        category: formData.get('category'),
        price: formData.get('price'),
        targetAudience: formData.get('targetAudience'),
        description: formData.get('description'),
        sellingPoints: formData.get('sellingPoints'),
        fileName: file.name,
        mimeType: file.type,
        tags: formData.get('tags'),
        note: formData.get('note'),
        dataUrl
      });
      state.selectedProductId = response.data.product.id;
      state.assetProductId = response.data.product.id;
      toast('产品信息和照片已保存到本地素材文件夹');
      form.reset();
      document.getElementById('materialProductId').value = '';
      assetFileName.textContent = '未选择文件';
      await refresh();
      setView('assets');
    } catch (error) {
      toast(error.message || '上传失败，请重试');
    } finally {
      setButtonBusy(submitButton, false);
    }
  };
}

function renderAssetLibrary() {
  const selectedId = state.assetProductId || state.store.products[0]?.id;
  document.getElementById('assetProductList').innerHTML = state.store.products.map((product) => {
    const assets = state.store.assets.filter((asset) => asset.productId === product.id);
    const cover = assets.find((asset) => asset.status === '本地素材') || assets[0];
    return `
      <button class="asset-product-row ${product.id === selectedId ? 'is-selected' : ''}" data-asset-product="${product.id}">
        <img src="${cover?.fileUrl || `/api/placeholders/product/${product.id}.svg`}" alt="${escapeHtml(product.name)}" />
        <span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.category)} · ${assets.length} 个素材</small></span>
      </button>
    `;
  }).join('');
  document.querySelectorAll('[data-asset-product]').forEach((button) => {
    button.onclick = () => {
      state.assetProductId = button.dataset.assetProduct;
      fillProductForm(productById(state.assetProductId));
      renderAssetLibrary();
    };
  });

  const assets = state.store.assets.filter((asset) => asset.productId === selectedId);
  document.getElementById('assetGrid').innerHTML = assets.length
    ? assets.map(assetCard).join('')
    : emptyBox('该产品还没有图片素材，左侧选择图片后上传即可入库。');
}

function fillProductForm(product) {
  const form = document.getElementById('productForm');
  if (!form || !product) return;
  form.productId.value = product.id;
  form.name.value = product.name || '';
  form.category.value = product.category || '';
  form.price.value = product.price || '';
  form.targetAudience.value = product.targetAudience || '';
  form.description.value = product.description || '';
  form.sellingPoints.value = (product.sellingPoints || []).join('，');
  document.getElementById('activeAssetProduct').textContent = `当前：${product.name}`;
}

function assetCard(asset) {
  const product = productById(asset.productId);
  return `
    <article class="asset-card">
      <img src="${asset.fileUrl}" alt="${escapeHtml(product?.name || '素材')}" />
      <strong>${escapeHtml(asset.displayName || product?.name || '未知素材')}</strong>
      <span class="status-pill ${asset.status === '待发布' ? 'blue' : 'green'}">${escapeHtml(asset.status)}</span>
      <div class="tag-list">${asset.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>
      <small>文件夹：${escapeHtml(asset.folderPath || '系统占位图')}</small>
      <small>文件：${escapeHtml(asset.originalFileName || 'placeholder.svg')}</small>
      ${asset.note ? `<small>备注：${escapeHtml(asset.note)}</small>` : ''}
      <div class="editor-actions">
        <button class="secondary-btn" data-edit-asset="${asset.id}">编辑</button>
        <button class="secondary-btn" data-open-asset-folder="${asset.id}">打开文件夹</button>
      </div>
    </article>
  `;
}

function renderContentLibrary() {
  const lib = state.store.contentLibrary;
  document.getElementById('contentLibrary').innerHTML = `
    <section class="panel span-2">
      <div class="panel-title"><h2>发布前提示词</h2><span>默认可编辑</span></div>
      <form class="prompt-grid" id="promptLibraryForm">
        <label>品牌语气<textarea name="brandVoice" rows="3">${escapeHtml(lib.brandVoice)}</textarea></label>
        <label>禁用词（逗号分隔）<textarea name="forbiddenWords" rows="3">${escapeHtml(lib.forbiddenWords.join('，'))}</textarea></label>
        <label>基础提示词<textarea name="basePrompt" rows="3">${escapeHtml(lib.promptSettings.basePrompt)}</textarea></label>
        <label>标题提示词<textarea name="titlePrompt" rows="3">${escapeHtml(lib.promptSettings.titlePrompt)}</textarea></label>
        <label>正文提示词<textarea name="bodyPrompt" rows="3">${escapeHtml(lib.promptSettings.bodyPrompt)}</textarea></label>
        <label>图片提示词<textarea name="imagePrompt" rows="3">${escapeHtml(lib.promptSettings.imagePrompt)}</textarea></label>
        <label class="span-2">客户补充提示词<textarea name="customerPrompt" rows="3">${escapeHtml(lib.promptSettings.customerPrompt)}</textarea></label>
        <button class="primary-btn span-2" type="submit">保存提示词设置</button>
      </form>
    </section>
    <section class="panel span-2">
      <div class="panel-title"><h2>平台画像</h2><span>用户画像和客户提示词会进入生成上下文</span></div>
      <form id="platformProfileForm" class="persona-grid">
        ${state.store.platformProfiles.map(profileCard).join('')}
        <button class="primary-btn span-2" type="submit">保存平台画像</button>
      </form>
    </section>
    <section class="panel"><div class="panel-title"><h2>历史爆款</h2></div>${lib.historicalHits.map((item) => `<p><strong>${escapeHtml(item.title)}</strong><br><span>${escapeHtml(item.platform)} · ${escapeHtml(item.reason)} · 收藏 ${item.saves}</span></p>`).join('')}</section>
    <section class="panel"><div class="panel-title"><h2>可复用角度</h2></div><div class="tag-list">${lib.reusableAngles.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div></section>
  `;

  document.getElementById('promptLibraryForm').onsubmit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await api('/api/content-library/update', {
      brandVoice: form.get('brandVoice'),
      forbiddenWords: form.get('forbiddenWords'),
      promptSettings: {
        basePrompt: form.get('basePrompt'),
        titlePrompt: form.get('titlePrompt'),
        bodyPrompt: form.get('bodyPrompt'),
        imagePrompt: form.get('imagePrompt'),
        customerPrompt: form.get('customerPrompt')
      }
    });
    toast('提示词设置已保存');
    await refresh();
    setView('content');
  };

  document.getElementById('platformProfileForm').onsubmit = async (event) => {
    event.preventDefault();
    const profiles = state.store.platformProfiles.map((profile) => ({
      platform: profile.platform,
      audienceProfile: fieldValue(`profile-${profile.platform}-audienceProfile`),
      customerPrompt: fieldValue(`profile-${profile.platform}-customerPrompt`),
      contentStyle: fieldValue(`profile-${profile.platform}-contentStyle`),
      titleRules: fieldValue(`profile-${profile.platform}-titleRules`),
      promotionAdvice: fieldValue(`profile-${profile.platform}-promotionAdvice`)
    }));
    await api('/api/content-library/update', { platformProfiles: profiles });
    toast('平台画像已保存');
    await refresh();
    setView('content');
  };
}

function profileCard(profile) {
  return `
    <article class="persona-card">
      <div class="persona-head">
        <div class="persona-avatar ${profile.avatarStyle || 'blue'}"><span>${escapeHtml(profile.icon || profile.name.slice(0, 1))}</span></div>
        <div>
          <strong>${escapeHtml(profile.name)}</strong>
          <span>${escapeHtml(profile.contentStyle)}</span>
        </div>
      </div>
      <label>用户画像<textarea id="profile-${profile.platform}-audienceProfile" rows="3">${escapeHtml(profile.audienceProfile)}</textarea></label>
      <label>客户手动提示词<textarea id="profile-${profile.platform}-customerPrompt" rows="3">${escapeHtml(profile.customerPrompt || '')}</textarea></label>
      <label>内容风格<input id="profile-${profile.platform}-contentStyle" value="${escapeAttr(profile.contentStyle)}" /></label>
      <label>标题规则<input id="profile-${profile.platform}-titleRules" value="${escapeAttr(profile.titleRules)}" /></label>
      <label>发布建议<textarea id="profile-${profile.platform}-promotionAdvice" rows="2">${escapeHtml(profile.promotionAdvice)}</textarea></label>
    </article>
  `;
}

function renderModelSelect(elementId, type) {
  const select = document.getElementById(elementId);
  if (!select) return;
  const models = modelsByType(type);
  select.innerHTML = models.map((model) => `<option value="${model.id}">${escapeHtml(model.displayName || model.modelName || model.provider)}</option>`).join('');
  select.value = activeModelId(type) || models[0]?.id || '';
}

function renderGenerate() {
  const productSelect = document.getElementById('generateProduct');
  productSelect.innerHTML = state.store.products.map((product) => `<option value="${product.id}">${escapeHtml(product.name)}</option>`).join('');
  productSelect.value = state.selectedProductId || state.store.products[0]?.id || '';
  productSelect.onchange = () => {
    state.selectedProductId = productSelect.value;
    document.getElementById('generateProductAssets').textContent = productAssetSummary(productSelect.value);
  };
  document.getElementById('generateProductAssets').textContent = productAssetSummary(productSelect.value);
  renderModelSelect('textModelSelect', 'text');
  renderModelSelect('imageModelSelect', 'image');
  renderModelSelect('videoModelSelect', 'video');

  document.getElementById('generatePlatforms').innerHTML = Object.entries(platformNames)
    .map(([key, name]) => `<label><input type="checkbox" name="platforms" value="${key}" ${['xiaohongshu', 'douyin'].includes(key) ? 'checked' : ''} />${name}</label>`)
    .join('');

  document.getElementById('generateForm').onsubmit = async (event) => {
    event.preventDefault();
    const formNode = event.currentTarget;
    const form = new FormData(event.currentTarget);
    const body = {
      productId: form.get('productId'),
      platforms: form.getAll('platforms'),
      contentTypes: form.getAll('contentTypes'),
      style: form.get('style'),
      campaign: form.get('campaign'),
      extraRequirement: form.get('extraRequirement'),
      textModelId: form.get('textModelId'),
      imageModelId: form.get('imageModelId'),
      videoModelId: form.get('videoModelId'),
      generateImage: Boolean(form.get('generateImage')),
      generateVideo: Boolean(form.get('generateVideo'))
    };
    if (!body.productId) return toast('请先在素材库保存一个产品');
    if (!body.platforms.length) return toast('请至少选择一个发布平台');
    if (!primaryAsset(body.productId)) return toast('该产品还没有图片素材，请先上传照片');
    const submitButton = formNode.querySelector('button[type="submit"]');
    setButtonBusy(submitButton, true, '正在生成...');
    updateGenerationProgress(1, '校验产品素材');
    document.getElementById('generatedResults').innerHTML = generationProgressMarkup(1, '校验产品素材');
    const progressTimer = startEstimatedProgress(body.platforms.length);
    try {
      const response = await api('/api/generate', body);
      stopEstimatedProgress(progressTimer);
      updateGenerationProgress(4, '保存生成结果');
      state.selectedContentId = response.data[0]?.id || state.selectedContentId;
      state.selectedPreviewPlatform = response.data[0]?.platform || state.selectedPreviewPlatform;
      document.getElementById('generateStatus').textContent = '已完成';
      toast(`已生成 ${response.data.length} 个平台内容包，并已进入发布中心待审核`);
      await refresh();
      setView('generate');
    } catch (error) {
      stopEstimatedProgress(progressTimer);
      const workflow = error.payload?.workflow || null;
      document.getElementById('generateStatus').textContent = workflow?.failedStepLabel ? `中断：${workflow.failedStepLabel}` : '工作流中断';
      document.getElementById('generatedResults').innerHTML = generationFailureMarkup(workflow, error.message || '工作流中断，请检查产品、模型或网络配置。');
    } finally {
      setButtonBusy(submitButton, false);
    }
  };

  document.getElementById('generatedResults').innerHTML =
    state.store.generatedContent.slice(0, 8).map((content) => resultCard(content)).join('') || emptyBox('还没有生成内容。');

  const editingContent = state.editingContentId ? state.store.generatedContent.find((c) => c.id === state.editingContentId) : null;
  const editPanel = document.getElementById('generateEditPanel');
  if (editPanel) editPanel.innerHTML = editingContent ? editPanelMarkup(editingContent) : '';
}

function generationProgressMarkup(step, label) {
  const pct = Math.min(96, Math.max(8, Math.round((step / 4) * 100)));
  const steps = ['校验素材', '生成文案', '生成平台图片', '保存结果'];
  return `
    <div class="generation-progress">
      <div class="progress-head"><strong>${escapeHtml(label)}</strong><span>${pct}%</span></div>
      <div class="progress"><span style="width:${pct}%"></span></div>
      <div class="progress-steps">
        ${steps.map((item, index) => `<span class="${index + 1 <= step ? 'is-done' : ''}">${escapeHtml(item)}</span>`).join('')}
      </div>
    </div>
  `;
}

function generationFailureMarkup(workflow, message) {
  const steps = workflow?.steps?.length ? workflow.steps : [
    { id: 'validate', label: '校验素材', status: 'done' },
    { id: 'text', label: '生成平台文案', status: 'failed' },
    { id: 'image', label: '生成平台图片', status: 'pending' },
    { id: 'save', label: '保存结果', status: 'pending' }
  ];
  const detailRows = [
    ['卡住步骤', workflow?.failedStepLabel || '生成工作流'],
    ['影响平台', workflow?.platformName || '全部平台'],
    ['模型', [workflow?.provider, workflow?.modelName].filter(Boolean).join(' / ') || '-'],
    ['失败原因', workflowReasonLabel(workflow?.reason, message)],
    ['图片批次', workflow?.variantLabel ? `${workflow.variantLabel}${workflow.variantIndex ? `（第 ${workflow.variantIndex} 张）` : ''}` : '不涉及']
  ];
  return `
    <div class="warning-box workflow-failure">
      <strong>工作流中断，未保存模板兜底结果。</strong>
      <div class="failure-steps">
        ${steps.map((item) => `
          <span class="failure-step is-${escapeAttr(item.status || 'pending')}">
            <b>${escapeHtml(workflowStatusMark(item.status))}</b>${escapeHtml(item.label)}
          </span>
        `).join('')}
      </div>
      <div class="failure-detail-grid">
        ${detailRows.map(([label, value]) => `<span>${escapeHtml(label)}</span><strong>${escapeHtml(value || '-')}</strong>`).join('')}
      </div>
      <p>${escapeHtml(workflow?.message || message)}</p>
    </div>
  `;
}

function workflowStatusMark(status) {
  if (status === 'done') return '✓';
  if (status === 'failed') return '!';
  return '…';
}

function workflowReasonLabel(reason, fallback) {
  const map = {
    missing_api_key: '未配置 API Key',
    provider_error: '模型接口返回错误',
    invalid_provider_json: '模型响应不是合法 JSON',
    invalid_model_json: '模型输出格式不符合要求',
    provider_timeout: '模型接口超时',
    missing_image_result: '图片接口没有返回图片',
    missing_platform_text: '文案缺少指定平台结果',
    invalid_platform_text: '文案缺少标题或正文',
    missing_product: '没有可用产品',
    missing_product_asset: '产品缺少本地图片素材',
    text_provider_disabled: '文案模型未启用',
    image_provider_disabled: '图片模型未启用'
  };
  return map[reason] || fallback || '工作流异常';
}

function startEstimatedProgress(platformCount) {
  const phases = [
    { step: 1, label: '校验产品素材' },
    { step: 2, label: '生成平台文案' },
    { step: 3, label: `生成 ${platformCount} 个平台的效果图` }
  ];
  let index = 0;
  updateGenerationProgress(phases[index].step, phases[index].label);
  return window.setInterval(() => {
    index = Math.min(phases.length - 1, index + 1);
    updateGenerationProgress(phases[index].step, phases[index].label);
  }, 1800);
}

function stopEstimatedProgress(timer) {
  if (timer) window.clearInterval(timer);
}

function updateGenerationProgress(step, label) {
  document.getElementById('generateStatus').textContent = label;
  const target = document.getElementById('generatedResults');
  if (target) target.innerHTML = generationProgressMarkup(step, label);
}

function resultCard(content) {
  const linkedTask = visibleTasks().find((task) => task.contentId === content.id && task.platform === content.platform);
  const asset = contentProductAsset(content);
  return `
    <article class="result-card" data-edit-result="${content.id}">
      <div class="result-card-images">
        ${asset ? `<div class="result-ref-img"><span>素材参考</span><img src="${escapeAttr(asset.fileUrl)}" alt="素材参考" /></div>` : ''}
        <div class="result-gen-img"><span>生成结果</span>${generatedImageGrid(content)}</div>
      </div>
      <div>
        <span class="status-pill ${platformColors[content.platform] || 'blue'}">${escapeHtml(content.platformName)}</span>
        <span class="status-pill ${riskClass(content.riskLevel)}">风险 ${escapeHtml(content.riskLevel)}</span>
        ${isLegacyTemplateRecord(content) ? '<span class="status-pill orange">旧模板记录，不进入发布</span>' : ''}
        ${linkedTask ? `<span class="status-pill blue">发布中心：${escapeHtml(linkedTask.status)}</span>` : ''}
        <h3>${escapeHtml(content.title)}</h3>
        <p>${escapeHtml(content.body)}</p>
        <div class="tag-list">${content.hashtags.map((tag) => `<span class="tag">#${escapeHtml(tag)}</span>`).join('')}</div>
        <small>文本模型：${escapeHtml(content.generatedBy || '-')}；图片：${escapeHtml(content.imageSource || '-')}</small>
        ${content.videoJob ? `<div class="info-box">视频任务 ${escapeHtml(content.videoJob.status || '')}：${escapeHtml(content.videoJob.taskId || '')}</div>` : ''}
        ${content.videoWarning ? `<div class="warning-box">${escapeHtml(content.videoWarning)}</div>` : ''}
        ${content.audit?.warnings?.length ? `<div class="warning-box">${content.audit.warnings.map(escapeHtml).join('；')}</div>` : ''}
        <div class="editor-actions">
          <button class="secondary-btn" data-open-edit="${content.id}">编辑内容</button>
          ${linkedTask?.status === '待审核' ? `<button class="secondary-btn" data-approve-content="${content.id}">通过审核</button>` : ''}
          ${linkedTask?.status === '待审核' ? '<button class="primary-btn" data-jump="publish">去发布中心</button>' : linkedTask ? `<button class="primary-btn" data-run-task="${linkedTask.id}">执行发布</button>` : '<button class="secondary-btn" data-jump="publish">查看发布中心</button>'}
        </div>
      </div>
    </article>
  `;
}

function generatedImageGrid(content) {
  const urls = content.imageUrls?.length ? content.imageUrls : [`/api/placeholders/cover/${content.id}.svg`];
  return `<div class="generated-image-grid">${urls.map((url, index) => `<img src="${escapeAttr(url)}" alt="生成图 ${index + 1}" />`).join('')}</div>`;
}

function editPanelMarkup(content) {
  const asset = contentProductAsset(content);
  return `
    <div class="edit-panel">
      <div class="edit-panel-header">
        <h3>编辑内容</h3>
        <button class="secondary-btn" data-close-edit>关闭</button>
      </div>
      <div class="edit-panel-body">
        <div class="edit-panel-images">
          <div class="edit-img-col">
            <span>素材参考</span>
            ${asset ? `<img src="${escapeAttr(asset.fileUrl)}" alt="素材参考" />` : '<div class="empty-img">无素材</div>'}
          </div>
          <div class="edit-img-col">
            <span>生成结果</span>
            ${generatedImageGrid(content)}
          </div>
        </div>
        <div class="edit-panel-form">
          <label>标题<input value="${escapeAttr(content.title)}" data-edit-title="${content.id}" /></label>
          <label>正文<textarea rows="6" data-edit-body="${content.id}">${escapeHtml(content.body)}</textarea></label>
          <label>话题<input value="${escapeAttr(content.hashtags.join('，'))}" data-edit-tags="${content.id}" /></label>
          ${content.videoScript ? `<label>视频脚本<textarea readonly rows="4">${escapeHtml(content.videoScript)}</textarea></label>` : ''}
          ${content.promptContext ? `<div class="info-box">提示词上下文：${escapeHtml(content.promptContext)}</div>` : ''}
          ${content.modelWarning ? `<div class="warning-box">${escapeHtml(content.modelWarning)}</div>` : ''}
          ${content.imageWarning ? `<div class="warning-box">${escapeHtml(content.imageWarning)}</div>` : ''}
          <div class="editor-actions">
            <button class="secondary-btn" data-save-content="${content.id}">保存修改</button>
            <button class="primary-btn" data-close-edit>完成编辑</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderReview() {
  const rows = state.store.reviews;
  document.getElementById('reviewTable').innerHTML = table(
    ['内容标题', '平台', '提交人', '状态', '优先级', '操作'],
    rows.map((item) => [
      escapeHtml(item.title),
      escapeHtml(item.platform),
      escapeHtml(item.submitter),
      statusPill(item.status),
      `<span class="status-pill ${item.priority === '高' ? 'red' : 'orange'}">${escapeHtml(item.priority)}</span>`,
      `<button class="secondary-btn" data-review-decision="reject" data-review-id="${item.id}">驳回</button> <button class="primary-btn" data-review-decision="approve" data-review-id="${item.id}">通过</button>`
    ])
  );
  document.querySelectorAll('[data-review-decision]').forEach((button) => {
    button.onclick = async () => {
      await api('/api/reviews/decision', {
        reviewId: button.dataset.reviewId,
        decision: button.dataset.reviewDecision,
        note: button.dataset.reviewDecision === 'approve' ? '人工审核通过。' : '需要修改后重新提交。'
      });
      toast(button.dataset.reviewDecision === 'approve' ? '内容已通过，相关发布任务已更新' : '内容已驳回');
      await refresh();
      setView('review');
    };
  });
}

function renderPublish() {
  const pendingReviews = state.store.reviews.filter((review) => review.status === '待审核');
  const approved = state.store.generatedContent.filter((item) => item.status === '已通过');
  document.getElementById('approveReadyTasks').textContent = pendingReviews.length ? `通过待审核内容（${pendingReviews.length}）` : '暂无待审核内容';
  document.getElementById('approveReadyTasks').disabled = pendingReviews.length === 0;
  document.getElementById('createPublishTask').disabled = approved.length === 0;
  document.getElementById('publishTable').innerHTML = table(
    ['平台', '内容标题', '来源', '发布时间', '状态', '进度', '挂起说明', '操作'],
    visibleTasks().map((task) => [
      `<span class="status-pill ${platformColors[task.platform] || 'blue'}">${escapeHtml(task.platformName)}</span>`,
      escapeHtml(task.title),
      escapeHtml(task.source || '发布中心'),
      task.publishTime ? new Date(task.publishTime).toLocaleString('zh-CN') : '立即发布',
      statusPill(task.status),
      `<div class="progress"><span style="width:${task.progress || 0}%"></span></div>`,
      suspendInfo(task),
      publishActions(task)
    ])
  );

  document.getElementById('logList').innerHTML = state.store.logs.slice(0, 12)
    .map((log) => `<div class="log-item"><strong>${escapeHtml(log.message)}</strong><span>${new Date(log.createdAt).toLocaleString('zh-CN')}</span></div>`)
    .join('');

  document.querySelectorAll('[data-run-task]').forEach((button) => {
    button.onclick = async () => {
      if (button.dataset.runTask === 'all') {
        const runnable = visibleTasks().filter((task) => ['待发布', '发布失败', '需要人工处理'].includes(task.status));
        if (!runnable.length) return toast('暂无可执行的发布任务');
        for (const task of runnable) await api('/api/publish-tasks/run', { taskId: task.id });
        toast(`已执行 ${runnable.length} 个发布任务`);
        await refresh();
        setView('publish');
        return;
      }
      await api('/api/publish-tasks/run', { taskId: button.dataset.runTask });
      toast('发布任务已执行，日志已更新');
      await refresh();
      setView('publish');
    };
  });
  document.querySelectorAll('[data-resume-task]').forEach((button) => {
    button.onclick = async () => {
      await api('/api/publish-tasks/resume', { taskId: button.dataset.resumeTask });
      toast('已确认登录，系统正在继续执行挂起任务');
      await refresh();
      setView('publish');
    };
  });
  document.querySelectorAll('[data-delete-task]').forEach((button) => {
    button.onclick = async () => {
      await api('/api/publish-tasks/delete', { taskId: button.dataset.deleteTask });
      toast('任务已删除，不再显示在发布中心');
      await refresh();
      setView('publish');
    };
  });

  document.getElementById('approveReadyTasks').onclick = async () => {
    const rows = state.store.reviews.filter((review) => review.status === '待审核');
    if (!rows.length) return toast('暂无待审核内容');
    for (const review of rows) {
      await api('/api/reviews/decision', {
        reviewId: review.id,
        decision: 'approve',
        note: '发布中心批量通过。'
      });
    }
    toast(`已通过 ${rows.length} 条内容，任务已进入待发布或等待登录`);
    await refresh();
    setView('publish');
  };

  document.getElementById('createPublishTask').onclick = async () => {
    const approved = state.store.generatedContent.filter((item) => item.status === '已通过');
    if (!approved.length) return toast('暂无已通过内容，请先在审核队列通过一条内容。');
    await api('/api/publish-tasks', {
      contentIds: [approved[0].id],
      platforms: Object.keys(platformNames),
      scheduleAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    });
    toast('已创建多平台发布任务');
    await refresh();
    setView('publish');
  };
}

function publishActions(task) {
  const deleteButton = `<button class="danger-btn" data-delete-task="${task.id}">删除</button>`;
  if (task.status === '等待登录' || task.status === '需要登录') {
    const loginUrl = task.suspended?.loginUrl || '#';
    return `<a class="secondary-btn" target="_blank" href="${escapeAttr(loginUrl)}">打开登录页</a> <button class="primary-btn" data-resume-task="${task.id}">我已登录并继续</button> ${deleteButton}`;
  }
  if (task.status === '待审核') return `<button class="secondary-btn" data-jump="review">去审核</button> ${deleteButton}`;
  return `<button class="primary-btn" data-run-task="${task.id}">${task.status === '发布失败' ? '重试' : '执行'}</button> ${deleteButton}`;
}

function suspendInfo(task) {
  if (task.publishPackagePath) {
    return `<span class="muted-text">${escapeHtml(task.publishPackagePath)}</span>`;
  }
  if (!task.suspended) return '<span class="muted-text">无</span>';
  return `
    <div class="suspend-cell">
      <strong>${escapeHtml(task.suspended.reason || '检测到登录界面')}</strong>
      <span>${escapeHtml(task.suspended.operatorAction || '登录后继续任务')}</span>
    </div>
  `;
}

function renderAnalytics() {
  const metrics = state.store.metrics.today;
  const platforms = state.store.metrics.platformStats || [];
  document.getElementById('analyticsPage').innerHTML = `
    <section class="panel span-2"><div class="metric-grid">${metric('待审核内容', metrics.pendingReview, '今日')}${metric('待发布任务', metrics.pendingPublish, '今日')}${metric('发布中任务', metrics.publishingTasks, '今日')}${metric('内容通过率', `${metrics.contentPassRate}%`, '+2.1%')}</div></section>
    <section class="panel span-2"><div class="panel-title"><h2>曝光与互动趋势</h2></div>${lineChart(state.store.metrics.chart, 260)}</section>
    <section class="panel span-2"><div class="panel-title"><h2>平台表现</h2><span>图片和平台图标已统一为本地可显示样式</span></div><div class="platform-stat-grid">${platforms.map(platformStatCard).join('')}</div></section>
    <section class="panel">
      <div class="panel-title"><h2>手动录入平台数据</h2><span>字段可选填</span></div>
      <form class="stack-form" id="manualMetricForm">
        <label>平台<select name="platform">${Object.entries(platformNames).map(([key, name]) => `<option value="${key}">${name}</option>`).join('')}</select></label>
        <label>日期<input name="date" type="date" value="${new Date().toISOString().slice(0, 10)}" /></label>
        <label>曝光量<input name="exposure" type="number" min="0" placeholder="可不填" /></label>
        <label>互动量<input name="interactions" type="number" min="0" placeholder="可不填" /></label>
        <label>点击量<input name="clicks" type="number" min="0" placeholder="可不填" /></label>
        <label>转化率 %<input name="conversionRate" type="number" step="0.01" min="0" placeholder="可不填" /></label>
        <label>备注<textarea name="note" rows="3" placeholder="比如来自平台后台、客户手填、抽样日期"></textarea></label>
        <button class="primary-btn" type="submit">保存手动数据</button>
      </form>
    </section>
    <section class="panel"><div class="panel-title"><h2>最近手动数据</h2></div>${manualEntries()}</section>
  `;
  document.getElementById('manualMetricForm').onsubmit = async (event) => {
    event.preventDefault();
    await api('/api/analytics/manual-entry', Object.fromEntries(new FormData(event.currentTarget).entries()));
    toast('平台数据已保存');
    await refresh();
    setView('analytics');
  };
}

function platformStatCard(item) {
  const color = platformColors[item.platform] || 'blue';
  return `
    <article class="platform-stat-card ${color}">
      <div class="mini-avatar">${escapeHtml(platformIcon(item.platform))}</div>
      <strong>${escapeHtml(item.platformName)}</strong>
      <span>曝光 ${formatNumber(item.exposure)} · 互动 ${formatNumber(item.interactions)}</span>
      <div class="progress"><span style="width:${Math.min(100, Number(item.conversionRate || 0) * 18)}%"></span></div>
      <small>点击 ${formatNumber(item.clicks)} · 转化率 ${item.conversionRate}%</small>
    </article>
  `;
}

function manualEntries() {
  const entries = state.store.metrics.manualEntries || [];
  if (!entries.length) return emptyBox('暂无手动录入数据。');
  return entries.slice(0, 8).map((entry) => `
    <p><strong>${escapeHtml(entry.platformName)} · ${escapeHtml(entry.date)}</strong><br><span>曝光 ${formatOptional(entry.exposure)} / 互动 ${formatOptional(entry.interactions)} / 点击 ${formatOptional(entry.clicks)} / 转化 ${formatOptional(entry.conversionRate)}%</span><br><span>${escapeHtml(entry.note || '')}</span></p>
  `).join('');
}

function renderSettings() {
  document.getElementById('settingsPage').innerHTML = `
    <div class="subnav">
      ${settingsTabButton('ai', 'AI 设置')}
      ${settingsTabButton('data', '数据连接')}
      ${settingsTabButton('accounts', '平台账号')}
      ${settingsTabButton('team', '团队权限')}
    </div>
    <div class="settings-layout">${settingsTabContent()}</div>
  `;
  document.querySelectorAll('[data-settings-tab]').forEach((button) => {
    button.onclick = () => {
      state.settingsTab = button.dataset.settingsTab;
      renderSettings();
    };
  });
  bindSettingsForms();
}

function settingsTabButton(key, label) {
  return `<button class="subnav-btn ${state.settingsTab === key ? 'is-active' : ''}" data-settings-tab="${key}">${label}</button>`;
}

function settingsTabContent() {
  if (state.settingsTab === 'data') {
    return `<section class="panel span-2"><div class="panel-title"><h2>后台数据连接</h2><span>当前：${escapeHtml(activeDataConnectionName())}</span></div><div class="connection-grid">${(state.store.settings.dataConnections?.connections || []).map(dataConnectionCard).join('')}</div></section>`;
  }
  if (state.settingsTab === 'accounts') {
    return `<section class="panel span-2"><div class="panel-title"><h2>平台账号</h2></div><div class="account-grid">${state.store.accounts.map(accountCard).join('')}</div></section>`;
  }
  if (state.settingsTab === 'team') {
    return `<section class="panel span-2"><div class="panel-title"><h2>团队权限</h2></div>${state.store.users.map((user) => `<p><strong>${escapeHtml(user.name)}</strong> · ${escapeHtml(user.role)}<br><span>${user.permissions.join(' / ')}</span></p>`).join('')}</section>`;
  }
  return `
    <section class="panel span-2">
      <div class="panel-title"><h2>AI 模型设置</h2><span>支持新增模型和上传官方文档</span></div>
      ${state.store.settings.ai.map(configForm).join('')}
    </section>
    <section class="panel span-2">
      <div class="panel-title"><h2>新增 AI 模型</h2></div>
      <form class="config-card config-form" id="addAiModelForm">
        <label>供应商<input name="provider" placeholder="如：通义千问、Claude、Gemini" /></label>
        <label>模型类型<select name="type"><option value="text">文案模型</option><option value="image">图片模型</option></select></label>
        <label>显示名称<input name="displayName" placeholder="如：企业私有文案模型" /></label>
        <label>模型名称<input name="modelName" placeholder="如：qwen-max" /></label>
        <label>API Base URL<input name="apiBaseUrl" placeholder="https://api.example.com/v1" /></label>
        <label>官方文档 URL<input name="officialDocUrl" placeholder="https://..." /></label>
        <label class="span-2">参数说明<textarea name="paramsNotes" rows="3" placeholder="记录 temperature、size、quality 等关键参数"></textarea></label>
        <button class="primary-btn span-2" type="submit">新增模型</button>
      </form>
    </section>
  `;
}

function bindSettingsForms() {
  const addTypeSelect = document.querySelector('#addAiModelForm select[name="type"]');
  if (addTypeSelect && !Array.from(addTypeSelect.options).some((option) => option.value === 'video')) {
    addTypeSelect.insertAdjacentHTML('beforeend', '<option value="video">视频模型</option>');
  }
  document.querySelectorAll('[data-config-form]').forEach((form) => {
    form.onsubmit = async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      data.enabled = form.querySelector('[name="enabled"]').checked;
      data.thinkingEnabled = form.querySelector('[name="thinkingEnabled"]')?.checked || false;
      data.transparentBackground = form.querySelector('[name="transparentBackground"]')?.checked || false;
      data.watermark = form.querySelector('[name="watermark"]')?.checked || false;
      await api('/api/settings', data);
      toast('AI 配置已保存');
      await refresh();
      state.settingsTab = 'ai';
      setView('settings');
    };
  });
  document.querySelectorAll('[data-doc-upload-form]').forEach((form) => {
    form.onsubmit = async (event) => {
      event.preventDefault();
      const file = new FormData(form).get('docFile');
      if (!file?.size) return toast('请选择官方文档文件');
      await api('/api/ai-models/doc-upload', {
        id: form.dataset.docUploadForm,
        fileName: file.name,
        dataUrl: await fileToDataUrl(file)
      });
      toast('官方文档已保存到本地模型文档目录');
      await refresh();
      state.settingsTab = 'ai';
      setView('settings');
    };
  });
  document.getElementById('addAiModelForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    await api('/api/ai-models/add', Object.fromEntries(new FormData(event.currentTarget).entries()));
    toast('AI 模型已新增');
    await refresh();
    state.settingsTab = 'ai';
    setView('settings');
  });
  document.querySelectorAll('[data-select-model]').forEach((button) => {
    button.onclick = async () => {
      await api('/api/ai-models/select', { id: button.dataset.selectModel, type: button.dataset.modelType });
      toast('默认模型已切换');
      await refresh();
      state.settingsTab = 'ai';
      setView('settings');
    };
  });
  document.querySelectorAll('[data-connection-form]').forEach((form) => {
    form.onsubmit = async (event) => {
      event.preventDefault();
      await api('/api/data-connections/update', connectionFormPayload(form));
      toast('数据连接配置已保存');
      await refresh();
      state.settingsTab = 'data';
      setView('settings');
    };
  });
  document.querySelectorAll('[data-test-connection]').forEach((button) => {
    button.onclick = async () => {
      const response = await api('/api/data-connections/test', { id: button.dataset.testConnection });
      toast(response.data.message);
      await refresh();
      state.settingsTab = 'data';
      setView('settings');
    };
  });
}

function configForm(config) {
  const isText = config.type === 'text';
  const isImage = config.type === 'image';
  const isVideo = config.type === 'video';
  const typeLabel = isText ? '文本模型' : isVideo ? '视频模型' : '图片模型';
  const activePill = config.isActive ? '<span class="status-pill blue">当前默认</span>' : '';
  const textFields = `<label>Endpoint<input name="endpointPath" value="${escapeAttr(config.endpointPath || '/v1/chat/completions')}" /></label><label>temperature<input name="temperature" type="number" step="0.01" min="0" max="2" value="${config.temperature ?? 0.7}"/></label><label>最大 token<input name="maxTokens" type="number" value="${config.maxTokens ?? 1800}"/></label>`;
  const imageFields = `<label>Endpoint<input name="endpointPath" value="${escapeAttr(config.endpointPath || '/v1/images/generations')}" /></label><label>图片尺寸<input name="size" value="${escapeAttr(config.size || '1024x1024')}"/></label><label>返回格式<input name="responseFormat" value="${escapeAttr(config.responseFormat || 'url')}"/></label>`;
  const videoFields = `<label>提交接口<input name="submitPath" value="${escapeAttr(config.submitPath || '/v2/videos/generations')}" /></label><label>轮询接口<input name="statusPath" value="${escapeAttr(config.statusPath || '/v2/videos/generations/:task_id')}" /></label><label>时长<input name="duration" type="number" value="${config.duration ?? 5}"/></label><label>比例<input name="aspectRatio" value="${escapeAttr(config.aspectRatio || '16:9')}"/></label><label>清晰度<input name="resolution" value="${escapeAttr(config.resolution || '780P')}"/></label>`;
  return `
    <form class="config-card config-form" data-config-form>
      <input type="hidden" name="id" value="${config.id}" />
      <h3 class="span-2">${escapeHtml(config.displayName || config.provider)} / ${typeLabel} ${activePill} <span class="status-pill ${config.apiKeySaved ? 'green' : 'orange'}">${config.apiKeyPreview}</span></h3>
      <label>API Base URL<input name="apiBaseUrl" value="${escapeAttr(config.apiBaseUrl || '')}" /></label>
      <label>模型名称<input name="modelName" value="${escapeAttr(config.modelName || '')}" /></label>
      <label>备用模型<input name="fallbackModelName" value="${escapeAttr(config.fallbackModelName || '')}" /></label>
      <label>共享密钥组<input name="sharedApiGroup" value="${escapeAttr(config.sharedApiGroup || '')}" placeholder="openai_compatible" /></label>
      ${isText ? textFields : isVideo ? videoFields : imageFields}
      <label>官方文档 URL<input name="officialDocUrl" value="${escapeAttr(config.officialDocUrl || '')}" /></label>
      <label>API Key<input name="apiKey" type="password" placeholder="留空则不修改本地密钥" /></label>
      <label class="span-2">参数说明<textarea name="paramsNotes" rows="2">${escapeHtml(config.paramsNotes || '')}</textarea></label>
      <label class="switch-row"><input type="checkbox" name="enabled" ${config.enabled ? 'checked' : ''}/> 启用</label>
      ${isText ? `<label class="switch-row"><input type="checkbox" name="thinkingEnabled" ${config.thinkingEnabled ? 'checked' : ''}/> 启用思考模式</label>` : ''}
      ${isImage ? `<label class="switch-row"><input type="checkbox" name="transparentBackground" ${config.transparentBackground ? 'checked' : ''}/> 透明背景</label>` : ''}
      ${isVideo ? `<label class="switch-row"><input type="checkbox" name="watermark" ${config.watermark ? 'checked' : ''}/> 视频水印</label>` : ''}
      <div class="editor-actions span-2">
        <button class="secondary-btn" type="button" data-select-model="${config.id}" data-model-type="${config.type}">设为当前默认</button>
        <button class="primary-btn" type="submit">保存配置</button>
      </div>
    </form>
    <form class="doc-upload" data-doc-upload-form="${config.id}">
      <span>官方文档：${escapeHtml(config.officialDocPreview || '未上传')}</span>
      <input type="file" name="docFile" accept=".pdf,.md,.txt,.json,.html" />
      <button class="secondary-btn" type="submit">上传文档</button>
    </form>
  `;
}

function accountCard(account) {
  return `<p><strong>${escapeHtml(account.platformName)}：</strong>${escapeHtml(account.accountName)} <span class="status-pill ${account.loginStatus === '已登录' ? 'green' : 'orange'}">${escapeHtml(account.loginStatus)}</span><br><span>${escapeHtml(account.publishMode)} · 人工审核 ${account.manualReviewRequired ? '开启' : '关闭'} · 重试 ${account.retryLimit} 次</span></p>`;
}

function dataConnectionCard(connection) {
  const active = state.store.settings.dataConnections?.active === connection.id;
  const statusClass = connection.status === 'connected' || connection.status === 'reachable' ? 'green' : connection.status === 'disabled' ? 'blue' : 'orange';
  const config = connection.config || {};
  return `
    <form class="config-card connection-card" data-connection-form>
      <input type="hidden" name="id" value="${escapeAttr(connection.id)}" />
      <input type="hidden" name="type" value="${escapeAttr(connection.type)}" />
      <h3>${escapeHtml(connection.name)} ${active ? '<span class="status-pill blue">当前使用</span>' : ''} <span class="status-pill ${statusClass}">${escapeHtml(connection.status || '未检查')}</span></h3>
      <p>${escapeHtml(connection.description || '')}</p>
      ${connectionFields(connection.type, config)}
      <label class="switch-row"><input type="checkbox" name="enabled" ${connection.enabled ? 'checked' : ''}/> 启用连接</label>
      <label class="switch-row"><input type="checkbox" name="setActive" ${active ? 'checked' : ''}/> 设为当前数据源</label>
      ${connection.lastCheckMessage ? `<div class="warning-box">${escapeHtml(connection.lastCheckMessage)}</div>` : ''}
      <div class="editor-actions">
        <button class="secondary-btn" type="button" data-test-connection="${escapeAttr(connection.id)}">测试连接</button>
        <button class="primary-btn" type="submit">保存连接</button>
      </div>
    </form>
  `;
}

function connectionFields(type, config) {
  if (type === 'local_json') {
    return `<label>数据文件路径<input name="storePath" value="${escapeAttr(config.storePath || 'data/store.json')}" /></label><label>密钥文件路径<input name="secretsPath" value="${escapeAttr(config.secretsPath || 'data/secrets.local.json')}" /></label><label>本地素材目录<input name="localAssetsPath" value="${escapeAttr(config.localAssetsPath || 'data/assets')}" /></label>`;
  }
  if (type === 'postgres') {
    return `<label>连接字符串<input name="connectionString" type="password" value="${escapeAttr(config.connectionString || '')}" placeholder="postgres://user:password@host:5432/db" /></label><label>连接池最小值<input name="poolMin" type="number" value="${escapeAttr(config.poolMin ?? 1)}" /></label><label>连接池最大值<input name="poolMax" type="number" value="${escapeAttr(config.poolMax ?? 8)}" /></label>`;
  }
  return `<label>Endpoint<input name="endpoint" value="${escapeAttr(config.endpoint || '')}" placeholder="https://s3.example.com" /></label><label>Bucket<input name="bucket" value="${escapeAttr(config.bucket || '')}" /></label><label>Region<input name="region" value="${escapeAttr(config.region || 'auto')}" /></label>`;
}

function connectionFormPayload(form) {
  const formData = new FormData(form);
  const type = formData.get('type');
  const config = {};
  for (const [key, value] of formData.entries()) {
    if (!['id', 'type', 'enabled', 'setActive'].includes(key)) config[key] = value;
  }
  if (type === 'postgres') {
    config.poolMin = Number(config.poolMin || 1);
    config.poolMax = Number(config.poolMax || 8);
  }
  return {
    id: formData.get('id'),
    enabled: form.querySelector('[name="enabled"]').checked,
    setActive: form.querySelector('[name="setActive"]').checked,
    config
  };
}

document.body.addEventListener('click', async (event) => {
  const editAsset = event.target.closest('[data-edit-asset]');
  if (editAsset) {
    const asset = state.store.assets.find((item) => item.id === editAsset.dataset.editAsset);
    if (!asset) return toast('素材不存在');
    const displayName = window.prompt('素材名称', asset.displayName || asset.originalFileName || '');
    if (displayName === null) return;
    const tags = window.prompt('素材标签（逗号分隔）', (asset.tags || []).join('，'));
    if (tags === null) return;
    const note = window.prompt('素材备注', asset.note || '');
    if (note === null) return;
    await api('/api/assets/update', { id: asset.id, displayName, tags, note });
    toast('素材信息已保存');
    await refresh();
    setView('assets');
    return;
  }
  const openAssetFolder = event.target.closest('[data-open-asset-folder]');
  if (openAssetFolder) {
    const response = await api('/api/assets/open-folder', { id: openAssetFolder.dataset.openAssetFolder });
    toast(response.data.opened ? '已打开文件所在位置' : `文件夹：${response.data.folderPath}`);
    return;
  }
  const openEdit = event.target.closest('[data-open-edit]');
  if (openEdit) {
    state.editingContentId = openEdit.dataset.openEdit;
    const editPanel = document.getElementById('generateEditPanel');
    const content = state.store.generatedContent.find((c) => c.id === state.editingContentId);
    if (editPanel && content) {
      editPanel.innerHTML = editPanelMarkup(content);
      editPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }
  const closeEdit = event.target.closest('[data-close-edit]');
  if (closeEdit) {
    state.editingContentId = null;
    const editPanel = document.getElementById('generateEditPanel');
    if (editPanel) editPanel.innerHTML = '';
    return;
  }
  const save = event.target.closest('[data-save-content]');
  if (save) {
    const id = save.dataset.saveContent;
    await api('/api/content/update', readContentEditor(id));
    toast('草稿已保存并重新审核风险词');
    await refresh();
  }
  const approve = event.target.closest('[data-approve-content]');
  if (approve) {
    const review = state.store.reviews.find((item) => item.contentId === approve.dataset.approveContent && item.status === '待审核');
    if (!review) return toast('没有待审核记录');
    await api('/api/reviews/decision', {
      reviewId: review.id,
      decision: 'approve',
      note: '生成中心快速通过。'
    });
    toast('内容已通过，发布任务已更新');
    await refresh();
    setView('generate');
  }
  const submit = event.target.closest('[data-submit-review]');
  if (submit) {
    toast('内容已在审核队列中');
    setView('review');
  }
});

function readContentEditor(id) {
  return {
    id,
    title: document.querySelector(`[data-edit-title="${id}"]`)?.value || '',
    body: document.querySelector(`[data-edit-body="${id}"]`)?.value || '',
    hashtags: document.querySelector(`[data-edit-tags="${id}"]`)?.value || ''
  };
}

async function api(url, body) {
  const options = body
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }
    : {};
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!payload.ok) {
    const error = new Error(payload.error || '请求失败');
    error.payload = payload;
    throw error;
  }
  return payload;
}

function activeTeam() {
  return state.store.teams.find((team) => team.id === state.store.session.activeTeamId) || state.store.teams[0];
}

function activeUser() {
  return state.store.users.find((user) => user.id === state.store.session.activeUserId) || state.store.users[0];
}

function selectedProduct() {
  return productById(state.selectedProductId) || state.store.products[0];
}

function productById(id) {
  return state.store.products.find((product) => product.id === id);
}

function primaryAsset(productId) {
  return state.store.assets.find((asset) => asset.productId === productId && asset.status === '本地素材') ||
    state.store.assets.find((asset) => asset.productId === productId);
}

function productAssetSummary(productId) {
  if (!productId) return '无产品';
  const count = state.store.assets.filter((asset) => asset.productId === productId).length;
  return `${count} 个素材可用于生成`;
}

function contentProductAsset(content) {
  const pid = content.productId;
  return state.store.assets.find((asset) => asset.productId === pid && asset.status === '本地素材') ||
    state.store.assets.find((asset) => asset.productId === pid);
}

function visibleTasks() {
  return state.store.publishTasks.filter((task) => {
    if (task.status === '已删除') return false;
    const content = state.store.generatedContent.find((item) => item.id === task.contentId);
    return !isLegacyTemplateRecord(content);
  });
}

function isLegacyTemplateRecord(content) {
  if (!content) return false;
  const marker = [content.generatedBy, content.imageSource, content.modelWarning, content.imageWarning].filter(Boolean).join(' ');
  return /本地模板|素材库图文卡片|兜底/.test(marker);
}

function quota(label, used, total, suffix = '') {
  const pct = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  return `<div class="quota-row"><div><span>${label}</span><span>${formatNumber(used)} / ${formatNumber(total)}${suffix}</span></div><div class="bar"><span style="width:${pct}%"></span></div></div>`;
}

function table(headers, rows) {
  return `<table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function metric(label, value, trend) {
  return `<div class="metric"><span>${label}</span><strong>${value}</strong><small>${trend}</small></div>`;
}

function lineChart(points, height = 130) {
  const max = Math.max(...points.flatMap((item) => [item.exposure, item.interactions]), 1);
  const w = 520;
  const h = height;
  const pad = 24;
  const x = (index) => pad + (index * (w - pad * 2)) / Math.max(1, points.length - 1);
  const y = (value) => h - pad - (value / max) * (h - pad * 2);
  const path = (key) => points.map((item, index) => `${index ? 'L' : 'M'}${x(index)},${y(item[key])}`).join(' ');
  return `<svg class="mini-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="数据趋势"><path d="${path('exposure')}" fill="none" stroke="#1f6bff" stroke-width="4" stroke-linecap="round"/><path d="${path('interactions')}" fill="none" stroke="#18a66a" stroke-width="4" stroke-linecap="round"/>${points.map((item, index) => `<text x="${x(index)}" y="${h - 4}" text-anchor="middle" font-size="11" fill="#667085">${item.hour.slice(0, 2)}</text>`).join('')}</svg>`;
}

function statusPill(status) {
  const cls = status.includes('失败') || status.includes('驳回') ? 'red' : status.includes('成功') || status.includes('已发布') || status.includes('通过') || status.includes('发布包') ? 'green' : status.includes('登录') || status.includes('处理') || status.includes('修改') ? 'orange' : 'blue';
  return `<span class="status-pill ${cls}">${escapeHtml(status)}</span>`;
}

function riskClass(risk) {
  return risk === '高' ? 'red' : risk === '中' ? 'orange' : 'green';
}

function reversePlatform(name) {
  return Object.entries(platformNames).find(([, value]) => value === name)?.[0] || name;
}

function activeDataConnectionName() {
  const dataConnections = state.store.settings.dataConnections;
  const active = dataConnections?.connections?.find((item) => item.id === dataConnections.active);
  return active?.name || '本地 JSON 文件';
}

function modelsByType(type) {
  return (state.store.settings.ai || []).filter((item) => item.type === type && item.enabled);
}

function activeModelId(type) {
  return state.store.settings.modelSelections?.[type] || modelsByType(type).find((item) => item.isActive)?.id || '';
}

function platformIcon(platform) {
  return state.store.platformProfiles.find((item) => item.platform === platform)?.icon || platform.slice(0, 1).toUpperCase();
}

function buildPlatformColors(profiles) {
  const palette = ['red', 'blue', 'orange', 'green', 'cyan', 'black', 'navy', 'red'];
  return Object.fromEntries(profiles.map((profile, index) => [profile.platform, palette[index % palette.length]]));
}

function fieldValue(id) {
  return document.getElementById(id)?.value || '';
}

function emptyBox(text) {
  return `<div class="warning-box">${escapeHtml(text)}</div>`;
}

function toast(message) {
  const node = document.getElementById('toast');
  node.textContent = message;
  node.classList.add('is-visible');
  setTimeout(() => node.classList.remove('is-visible'), 2400);
}

function setButtonBusy(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.idleText = button.textContent;
    button.disabled = true;
    button.textContent = label || '处理中...';
    return;
  }
  button.disabled = false;
  button.textContent = button.dataset.idleText || button.textContent;
  delete button.dataset.idleText;
}

function unique(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('zh-CN');
}

function formatOptional(value) {
  return value === null || value === undefined || value === '' ? '-' : formatNumber(value);
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('\n', ' ');
}
