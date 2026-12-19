import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel:'chrome',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
try {
  const context = await browser.newContext({ permissions:['microphone'] });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let audioFrames = 0; const spoken = [];
  const until = async (check, what) => { const began = Date.now(); while (!check()) { if (Date.now() - began > 10000) throw new Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 50)); } };
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await original(constraints);
      window.__testTracks = stream.getTracks();
      return stream;
    };
  });
  await page.route('**/api/config', route => route.fulfill({ json:{claude:true,deepgram:true,realtime:false,tts:true,authRequired:false} }));
  // 假云端语音：返回 0.3 秒 24kHz PCM（奇数字节结尾，验证前端能处理半个采样）。
  await page.route('**/api/speak', route => { const { text, language, speed } = route.request().postDataJSON(); spoken.push({ text, language, speed }); return route.fulfill({ status:200, contentType:'audio/l16;rate=24000;channels=1', body: Buffer.alloc(14401, 3) }); });
  await page.addInitScript(() => { window.__scheduled = 0; const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...args) { window.__scheduled += this.buffer.length; return start.apply(this, args); }; });
  await page.route('**/api/replies', route => route.fulfill({json:{replies:[{tone:'自然回应',zh:'可以看看菜单吗？',text:'May I see the menu?',language:'en'},{tone:'礼貌一点',zh:'请给我看看菜单。',text:'Could I see the menu, please?',language:'en'},{tone:'简短直接',zh:'菜单，谢谢。',text:'The menu, please.',language:'en'}]}}));
  let server; const fromClient = [];
  await page.routeWebSocket('**/live', ws => {
    server = ws;
    ws.onMessage(message => {
      if (typeof message === 'string') fromClient.push(JSON.parse(message));
      if (typeof message !== 'string') {
        if (++audioFrames === 1) {
          ws.send(JSON.stringify({type:'utterance',id:'ui1',speaker:0,text:'Good evening!',language:'en'}));
          ws.send(JSON.stringify({type:'translation_delta',id:'ui1',delta:'晚上',latency:85}));
          ws.send(JSON.stringify({type:'translation_delta',id:'ui1',delta:'好！'}));
          ws.send(JSON.stringify({type:'translation_done',id:'ui1',zh:'晚上好！'}));
        }
        return;
      }
      const msg = JSON.parse(message);
      if (msg.type === 'start') ws.send(JSON.stringify({type:'ready'}));
      if (msg.type === 'translate') ws.send(JSON.stringify({type:'translation_done',id:msg.id,zh:'非常感谢。'}));
      if (msg.type === 'stop') { ws.send(JSON.stringify({type:'ended'})); ws.close(); }
    });
  });
  await page.goto('http://localhost:5173');
  await page.getByText('真实语音服务已配置',{exact:true}).waitFor();
  await page.getByRole('button',{name:'开始实时翻译'}).click();
  await page.getByText('晚上好！',{exact:true}).waitFor();
  assert.equal(fromClient.find(m => m.type === 'start').language, 'it');
  await page.getByRole('button',{name:'朗读自然回应'}).waitFor();
  // 先读中文译文；随后耳语提词：把推荐回复用外语慢速读一遍。
  await until(() => spoken.length >= 2, 'translation + whispered reply');
  assert.equal(spoken[0].text,'晚上好！');
  assert.deepEqual(spoken[1], { text:'May I see the menu?', language:'en', speed:0.85 }, 'recommended reply is whispered slowly after the translation');
  await page.waitForFunction(() => window.__scheduled === 14400);
  assert.equal(await page.getByRole('button',{name:'耳语提词'}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('alert').count(),0,'cloud voice played without falling back');
  assert.ok(audioFrames>0);
  // —— 只翻译别人的：认出用户自己说的话 ——
  const sentMe = () => fromClient.filter(m => m.type === 'me').map(m => m.speakers.join(','));
  const line = text => page.locator('.utterance', { hasText: text });
  // 1) 自动：这句明显是照着回复建议（May I see the menu?）说的，应被认作“我”，译文回来也不播报。
  server.send(JSON.stringify({type:'utterance',id:'ui2',speaker:1,text:'May I see the menu',language:'en'}));
  server.send(JSON.stringify({type:'translation_done',id:'ui2',zh:'我可以看看菜单吗？'}));
  await line('May I see the menu').getByRole('button',{name:'不是我'}).waitFor();
  await page.getByText(/认出你的声音了/).waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual(sentMe(), ['1'], 'server is told speaker 1 is the user');
  assert.equal(spoken.length,2,'the user\'s own line is not read back');
  assert.equal(await page.getByText('我可以看看菜单吗？',{exact:true}).count(),0,'and its translation is not shown');
  // 2) 服务端已经知道是“我”的句子：只显示原文；点「不是我」会撤销标记并补译、播报。
  server.send(JSON.stringify({type:'utterance',id:'ui3',speaker:1,text:'Thank you very much indeed',language:'en',mine:true}));
  await line('Thank you very much indeed').getByRole('button',{name:'不是我'}).click();
  await page.getByText('非常感谢。',{exact:true}).waitFor();
  await until(() => spoken.some(item => item.text === '非常感谢。'), 'retranslated line to be spoken');
  assert.equal(sentMe().at(-1), '', 'undo clears the mark');
  assert.ok(fromClient.some(m => m.type === 'translate' && m.id === 'ui3'));
  // 关掉提词后，新的回复建议不再朗读。
  await until(() => spoken.filter(item => item.speed === 0.85).length >= 2, 'second whisper');
  await page.getByRole('button',{name:'耳语提词'}).click();
  const whispers = spoken.filter(item => item.speed === 0.85).length;
  await page.getByRole('button',{name:/换一组/}).click();
  await page.waitForTimeout(900);
  assert.equal(spoken.filter(item => item.speed === 0.85).length, whispers, 'no whisper while the prompter is off');
  // 3) 手动：在对方的句子上点「是我」。
  await line('Good evening!').getByRole('button',{name:'是我',exact:true}).click();
  await line('Good evening!').getByRole('button',{name:'不是我'}).waitFor();
  assert.equal(sentMe().at(-1), '0');
  await page.getByRole('button',{name:'暂停翻译',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__testTracks[0].enabled),false);
  await page.getByRole('button',{name:'继续翻译',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__testTracks[0].enabled),true);
  await page.getByRole('button',{name:'结束翻译',exact:true}).click();
  await page.getByRole('button',{name:'开始实时翻译'}).waitFor();
  assert.equal(await page.evaluate(()=>window.__testTracks.every(t=>t.readyState==='ended')),true);
  assert.deepEqual(pageErrors, []);
  console.log('PASS: real browser fake microphone → AudioWorklet PCM → mocked websocket → subtitles/replies; translation spoken through mocked cloud voice as streamed PCM; recommended reply whispered slowly (and silent when switched off); own speech recognised (auto + manual) and left untranslated, undo retranslates; pause disables tracks; stop releases microphone. No provider credentials used.');
} finally { await browser.close(); }
