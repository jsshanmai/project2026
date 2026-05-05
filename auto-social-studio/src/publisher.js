import { promises as fs } from 'node:fs';
import path from 'node:path';
import { makeId, nowIso, paths } from './dataStore.js';

export function createPublishTasks({ store, contentIds, platforms, scheduleAt, source = '发布中心手动创建' }) {
  const tasks = [];

  for (const contentId of contentIds) {
    const content = store.generatedContent.find((item) => item.id === contentId);
    if (!content) continue;

    const targetPlatforms = platforms?.length ? platforms : [content.platform];
    for (const platform of targetPlatforms) {
      const account = store.accounts.find((item) => item.platform === platform);
      const platformName = account?.platformName || content.platformName || platform;
      const status = initialTaskStatus({ content, account });
      const task = {
        id: makeId('task'),
        contentId: content.id,
        productId: content.productId,
        platform,
        platformName,
        accountId: account?.id || '',
        title: content.title,
        publishTime: scheduleAt || null,
        status,
        source,
        progress: status === '待审核' ? 10 : status === '等待登录' ? 20 : 0,
        errorMessage: status === '待审核' ? '生成结果已自动进入发布中心，等待审核通过后才会继续发布。' : '',
        retryCount: 0,
        screenshot: '',
        suspended: status === '等待登录'
          ? createLoginSuspension({
              account,
              platformName,
              reason: '任务创建时账号未登录'
            })
          : null,
        createdAt: nowIso()
      };
      if (status === '等待登录') task.errorMessage = '该平台需要先完成人工网页登录，任务已挂起。';
      store.publishTasks.unshift(task);
      log(store, task.id, status === '待审核' ? 'info' : status === '等待登录' ? 'warning' : 'info', task.errorMessage || `${platformName}任务已进入待发布队列。`);
      tasks.push(task);
    }
  }

  return tasks;
}

export function deletePublishTask({ store, taskId }) {
  const task = store.publishTasks.find((item) => item.id === taskId);
  if (!task) throw new Error('发布任务不存在');
  task.status = '已删除';
  task.deletedAt = nowIso();
  task.progress = 0;
  task.suspended = null;
  task.errorMessage = '';
  log(store, task.id, 'info', `${task.platformName}任务已从发布中心移除。`);
  return task;
}

export function refreshTasksAfterReview({ store, contentId }) {
  for (const task of store.publishTasks.filter((item) => item.contentId === contentId && item.status === '待审核')) {
    const content = store.generatedContent.find((item) => item.id === task.contentId);
    const account = store.accounts.find((item) => item.id === task.accountId);
    if (content?.status !== '已通过') continue;
    if (account?.loginStatus !== '已登录') {
      suspendTaskForLogin({ task, account, reason: '内容已审核通过，但该平台仍需人工登录。' });
    } else {
      task.status = '待发布';
      task.progress = 0;
      task.errorMessage = '';
      task.suspended = null;
      log(store, task.id, 'success', `${task.platformName}内容审核通过，任务已进入待发布。`);
    }
  }
}

export async function runPublishTask({ store, taskId }) {
  const task = store.publishTasks.find((item) => item.id === taskId);
  if (!task) throw new Error('发布任务不存在');
  if (task.status === '已删除') throw new Error('发布任务已删除');

  const content = store.generatedContent.find((item) => item.id === task.contentId);
  if (content?.status !== '已通过') {
    task.status = '待审核';
    task.progress = 10;
    task.errorMessage = '内容还没有审核通过，不能执行发布。';
    log(store, task.id, 'warning', `${task.platformName}任务暂停：内容未审核通过。`);
    return task;
  }

  const account = store.accounts.find((item) => item.id === task.accountId);
  if (account?.loginStatus !== '已登录') {
    suspendTaskForLogin({
      task,
      account,
      reason: '执行发布时检测到账号未登录'
    });
    log(store, task.id, 'warning', `${task.platformName}任务已挂起：需要人工登录后继续自动发布。`);
    return task;
  }

  // 小红书平台走 Playwright 半自动发布
  if (task.platform === 'xiaohongshu') {
    return runXiaohongshuSemiAuto({ store, task });
  }

  // 其他平台生成发布包
  task.status = '发布中';
  task.progress = 60;
  log(store, task.id, 'info', `${task.platformName}发布包生成中：整理素材、标题、正文和标签。`);

  const publishPackage = await writePublishPackage({ store, task, content });
  task.status = '发布包已生成';
  task.progress = 100;
  task.errorMessage = '';
  task.publishPackagePath = publishPackage.relativeDir;
  task.publishPackageFiles = publishPackage.files;
  log(store, task.id, 'success', `${task.platformName}发布包已生成：${publishPackage.relativeDir}`);
  return task;
}

export async function confirmPlatformLogin({ store, accountId }) {
  const account = store.accounts.find((item) => item.id === accountId);
  if (!account) throw new Error('平台账号不存在');

  account.loginStatus = '已登录';
  account.lastLoginAt = nowIso();

  for (const task of store.publishTasks) {
    if (task.accountId === accountId && (task.status === '等待登录' || task.status === '需要登录')) {
      task.status = '待发布';
      task.progress = 0;
      task.errorMessage = '';
      task.suspended = null;
      log(store, task.id, 'success', `${account.platformName}登录已确认，任务可继续自动发布。`);
    }
  }

  return account;
}

export async function resumeSuspendedPublishTask({ store, taskId }) {
  const task = store.publishTasks.find((item) => item.id === taskId);
  if (!task) throw new Error('发布任务不存在');
  const account = store.accounts.find((item) => item.id === task.accountId);
  if (!account) throw new Error('平台账号不存在');

  account.loginStatus = '已登录';
  account.lastLoginAt = nowIso();
  task.status = '待发布';
  task.progress = 0;
  task.errorMessage = '';
  task.suspended = null;
  log(store, task.id, 'success', `${task.platformName}登录已确认，系统继续执行挂起任务。`);
  return runPublishTask({ store, taskId });
}

async function runXiaohongshuSemiAuto({ store, task }) {
  task.status = '发布中';
  task.progress = 45;
  task.errorMessage = '';
  log(store, task.id, 'info', '小红书半自动发布开始：登录由人工完成，系统准备自动填充内容。');

  try {
    const { publishToXiaohongshu } = await import('../automation/xiaohongshuPublisher.js');
    const result = await publishToXiaohongshu({ store, task });
    if (result.code === 'LOGIN_REQUIRED') {
      const account = store.accounts.find((item) => item.id === task.accountId);
      if (account) account.loginStatus = '需要登录';
      suspendTaskForLogin({
        task,
        account,
        reason: result.message,
        screenshot: result.screenshot,
        loginUrl: result.loginUrl
      });
      log(store, task.id, 'warning', result.message);
      return task;
    }

    task.status = result.ok ? '已发布' : '需要人工处理';
    task.progress = result.ok ? 100 : 70;
    task.errorMessage = result.ok ? '' : result.message;
    task.screenshot = result.screenshot || '';
    task.suspended = null;
    log(store, task.id, result.ok ? 'success' : 'warning', result.message);
  } catch (error) {
    task.status = '需要人工处理';
    task.progress = 70;
    task.errorMessage = '未安装 Playwright 或平台页面结构需要配置，已保留任务和文案。';
    log(store, task.id, 'warning', `${task.errorMessage} ${error.message || ''}`.trim());
  }

  return task;
}

function initialTaskStatus({ content, account }) {
  if (content.status !== '已通过') return '待审核';
  if (account?.loginStatus !== '已登录') return '等待登录';
  return '待发布';
}

function suspendTaskForLogin({ task, account, reason, screenshot = '', loginUrl }) {
  task.status = '等待登录';
  task.progress = Math.max(task.progress || 0, 20);
  task.errorMessage = reason || '检测到登录界面，任务已挂起。';
  task.screenshot = screenshot || task.screenshot || '';
  task.suspended = createLoginSuspension({
    account,
    platformName: task.platformName,
    reason: task.errorMessage,
    loginUrl
  });
}

function createLoginSuspension({ account, platformName, reason, loginUrl }) {
  return {
    type: 'login_required',
    reason,
    platformName,
    accountId: account?.id || '',
    accountName: account?.accountName || '',
    loginUrl: loginUrl || getLoginUrl(account?.platform),
    detectedAt: nowIso(),
    resumeAfterLogin: true,
    operatorAction: '请在打开的网页登录页完成人工登录，然后回到发布中心点击“我已登录并继续”。'
  };
}

function getLoginUrl(platform) {
  const urls = {
    xiaohongshu: 'https://creator.xiaohongshu.com/',
    douyin: 'https://creator.douyin.com/',
    kuaishou: 'https://cp.kuaishou.com/',
    shipinhao: 'https://channels.weixin.qq.com/',
    bilibili: 'https://member.bilibili.com/',
    tiktok: 'https://www.tiktok.com/creator-center/',
    baijiahao: 'https://baijiahao.baidu.com/',
    toutiao: 'https://mp.toutiao.com/'
  };
  return urls[platform] || '';
}

async function writePublishPackage({ store, task, content }) {
  const product = store.products.find((item) => item.id === task.productId);
  const asset = store.assets.find((item) => item.productId === task.productId && item.status === '本地素材') ||
    store.assets.find((item) => item.productId === task.productId);
  const packageDir = path.join(paths.dataDir, 'publish-packages', task.id);
  await fs.mkdir(packageDir, { recursive: true });

  const payload = {
    taskId: task.id,
    platform: task.platform,
    platformName: task.platformName,
    product: product ? {
      id: product.id,
      name: product.name,
      category: product.category,
      price: product.price,
      targetAudience: product.targetAudience,
      sellingPoints: product.sellingPoints
    } : null,
    content: {
      id: content.id,
      title: content.title,
      body: content.body,
      hashtags: content.hashtags,
      imageUrls: content.imageUrls,
      videoScript: content.videoScript || ''
    },
    primaryAsset: asset ? {
      id: asset.id,
      fileUrl: asset.fileUrl,
      folderPath: asset.folderPath,
      originalFileName: asset.originalFileName
    } : null,
    generatedAt: nowIso()
  };

  const jsonPath = path.join(packageDir, 'publish-package.json');
  const mdPath = path.join(packageDir, 'publish-copy.md');
  await fs.writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await fs.writeFile(mdPath, publishMarkdown(payload), 'utf8');

  return {
    relativeDir: path.relative(paths.rootDir, packageDir),
    files: [
      path.relative(paths.rootDir, jsonPath),
      path.relative(paths.rootDir, mdPath)
    ]
  };
}

function publishMarkdown(payload) {
  return [
    `# ${payload.platformName}发布包`,
    '',
    `产品：${payload.product?.name || '-'}`,
    `平台：${payload.platformName}`,
    '',
    '## 标题',
    payload.content.title,
    '',
    '## 正文',
    payload.content.body,
    '',
    '## 话题',
    (payload.content.hashtags || []).map((tag) => `#${tag}`).join(' '),
    '',
    '## 素材',
    payload.primaryAsset?.folderPath || payload.content.imageUrls?.[0] || '-',
    '',
    payload.content.videoScript ? `## 视频脚本\n${payload.content.videoScript}\n` : ''
  ].join('\n');
}

function log(store, taskId, level, message) {
  store.logs.unshift({
    id: makeId('log'),
    taskId,
    level,
    message,
    createdAt: nowIso()
  });
}
