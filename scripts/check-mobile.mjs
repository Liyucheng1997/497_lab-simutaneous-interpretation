import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'light', reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const check = async () => {
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.page,.topbar,.session-toolbar,.direction,.panel-header,.transcript-scroll,.dock,.dock-inner,.main-controls,.reply-block')].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className));
    assert.deepEqual(overflow, []);
  };
  await page.goto(url);
  const source = page.getByLabel('对方说的语言');
  await page.getByRole('heading', { name: '戴上耳机，听中文' }).waitFor();
  assert.equal(await source.inputValue(), 'it');
  assert.equal(await page.locator('.start-button').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(8, 124, 113)');
  assert.equal(await page.getByLabel('切换界面风格').count(), 0);
  await check();
  await source.selectOption('multi');
  await page.reload();
  assert.equal(await source.inputValue(), 'multi');
  await source.selectOption('it');
  await page.getByRole('button', { name: '体验一段对话' }).click();
  await page.getByRole('button', { name: '朗读自然回应' }).waitFor();
  await page.getByRole('button', { name: '暂停翻译' }).click();
  await page.getByText('晚上好！请问你们已经预订座位了吗？', { exact: true }).waitFor();
  await page.getByRole('button', { name: '简短直接', exact: true }).click();
  await page.locator('.tones button[aria-pressed=true]').filter({hasText:'简短直接'}).waitFor();
  assert.ok(await page.getByText('没有预订，两位。').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth;
  }));
  await check();
  await page.setViewportSize({ width: 320, height: 640 });
  await check();
  assert.deepEqual(errors, []);
  console.log('PASS:', url, '随行界面、默认意大利语、语言偏好、演示字幕、回复切换及窄屏布局');
} finally { await browser.close(); }
