import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// public/icon.svg 是唯一图稿。系统负责裁切的图标保留满版底色。
const source = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  for (const [file, size, square, scale] of [
    ['icon-192', 192, false, 1],
    ['icon-512', 512, false, 1],
    ['apple-touch-icon', 180, true, 1],
    ['icon-maskable', 512, true, 0.8],
  ]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent('<style>body{margin:0}svg{display:block;width:100%}</style>' + source);
    await page.evaluate(({ square, scale }) => {
      if (square) document.querySelector('svg > rect').removeAttribute('rx');
      const mark = document.querySelector('svg > g');
      mark.setAttribute('transform', `translate(64 64) scale(${scale}) translate(-64 -64) ${mark.getAttribute('transform')}`);
    }, { square, scale });
    await page.screenshot({ path: `public/${file}.png`, omitBackground: true });
  }
} finally { await browser.close(); }
