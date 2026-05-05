import { promises as fs } from 'node:fs';
import path from 'node:path';
import { paths } from '../src/dataStore.js';

const creatorUrl = 'https://creator.xiaohongshu.com/';

export async function publishToXiaohongshu({ store, task }) {
  const content = store.generatedContent.find((item) => item.id === task.contentId);
  if (!content) {
    return { ok: false, message: '内容包不存在，无法发布。' };
  }

  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return {
      ok: false,
      message: 'Playwright 未安装。任务已保留，可安装依赖后继续自动填充。'
    };
  }

  const userDataDir = path.join(paths.dataDir, 'browser-profiles', 'xiaohongshu');
  await fs.mkdir(userDataDir, { recursive: true });

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chrome',
    headless: false,
    viewport: { width: 1440, height: 980 },
    slowMo: 120
  });

  const page = context.pages()[0] || (await context.newPage());
  try {
    await page.goto(creatorUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });

    const stillLogin = await page
      .locator('text=登录')
      .first()
      .isVisible({ timeout: 3000 })
      .catch(() => false);

    if (stillLogin) {
      return {
        ok: false,
        code: 'LOGIN_REQUIRED',
        loginUrl: creatorUrl,
        message: '检测到小红书登录界面，发布任务已挂起。请人工登录后回到发布中心继续。'
      };
    }

    const titleCandidates = [
      'input[placeholder*="标题"]',
      'textarea[placeholder*="标题"]',
      '[contenteditable="true"]'
    ];
    const bodyCandidates = [
      'textarea[placeholder*="正文"]',
      'textarea[placeholder*="描述"]',
      '[contenteditable="true"]'
    ];

    await fillFirst(page, titleCandidates, content.title);
    await fillFirst(page, bodyCandidates, `${content.body}\n\n${content.hashtags.map((tag) => `#${tag}`).join(' ')}`);
    const published = await clickFirst(page, [
      'button:has-text("发布")',
      'button:has-text("立即发布")',
      'button:has-text("发布笔记")',
      'text=发布笔记',
      'text=立即发布'
    ]);

    const screenshotName = `${task.id}-xiaohongshu.png`;
    const screenshotPath = path.join(paths.generatedDir, screenshotName);
    await page.screenshot({ path: screenshotPath, fullPage: true });

    return {
      ok: published,
      message: published
        ? '小红书内容已自动填充并点击发布，截图已保存。'
        : '小红书内容已自动填充，但没有找到可点击的发布按钮，已转人工处理并保存截图。',
      screenshot: `/generated-assets/${screenshotName}`
    };
  } catch (error) {
    const screenshotName = `${task.id}-xiaohongshu-error.png`;
    const screenshotPath = path.join(paths.generatedDir, screenshotName);
    await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    return {
      ok: false,
      message: `小红书自动填充失败：${error.message}`,
      screenshot: `/generated-assets/${screenshotName}`
    };
  }
}

async function fillFirst(page, selectors, value) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    const visible = await locator.isVisible({ timeout: 1500 }).catch(() => false);
    if (visible) {
      await locator.fill(value).catch(async () => {
        await locator.click();
        await page.keyboard.insertText(value);
      });
      return true;
    }
  }
  return false;
}

async function clickFirst(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    const visible = await locator.isVisible({ timeout: 1500 }).catch(() => false);
    if (visible) {
      await locator.click();
      return true;
    }
  }
  return false;
}
