import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const child = spawn(process.execPath, ['server/index.mjs', '--production'], { env: {...process.env,PORT:'5175',APP_ACCESS_TOKEN:'pwa-check-only'}, stdio:['ignore','pipe','pipe'] });
let browser;
try {
  await new Promise((resolve,reject) => { child.stdout.on('data',data=>{if(data.toString().includes('Lingo'))resolve()}); child.once('exit',code=>reject(new Error('Server exited: '+code))); });
  browser = await chromium.launch({channel:'chrome',headless:true});
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('http://localhost:5175');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const manifest = await page.evaluate(async () => await fetch('/manifest.webmanifest').then(r=>r.json()));
  assert.equal(manifest.display,'standalone');
  for (const icon of manifest.icons) { const result = await page.request.get('http://localhost:5175'+icon.src); assert.equal(result.status(),200); }
  const cachesBefore = await page.evaluate(async () => { const cache = await caches.open('lingo-shell-v1'); return (await cache.keys()).map(r=>new URL(r.url).pathname); });
  assert.ok(cachesBefore.some(path=>path.endsWith('.js')&&path.startsWith('/assets/')));
  assert.ok(cachesBefore.some(path=>path.endsWith('.css')));
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading',{name:'听见世界，自在回应。'}).waitFor();
  await page.getByRole('button',{name:'体验一段对话'}).click();
  await page.getByText('晚上好！请问你们已经预订座位了吗？',{exact:true}).waitFor();
  console.log('PASS: production PWA manifest/icons, first-install assets cached, offline shell and preset demo.');
} finally { await browser?.close(); child.kill(); }
