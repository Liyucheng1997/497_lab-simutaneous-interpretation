import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel:'chrome',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'] });
try {
  const context = await browser.newContext({ permissions:['microphone'] });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  let audioFrames = 0;
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await original(constraints);
      window.__testTracks = stream.getTracks();
      return stream;
    };
  });
  await page.route('**/api/config', route => route.fulfill({ json:{claude:true,deepgram:true,realtime:false,authRequired:false} }));
  await page.route('**/api/replies', route => route.fulfill({json:{replies:[{tone:'自然回应',zh:'可以看看菜单吗？',text:'May I see the menu?',language:'en'},{tone:'礼貌一点',zh:'请给我看看菜单。',text:'Could I see the menu, please?',language:'en'},{tone:'简短直接',zh:'菜单，谢谢。',text:'The menu, please.',language:'en'}]}}));
  await page.routeWebSocket('**/live', ws => {
    ws.onMessage(message => {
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
      if (msg.type === 'stop') { ws.send(JSON.stringify({type:'ended'})); ws.close(); }
    });
  });
  await page.goto('http://localhost:5173');
  await page.getByText('真实语音服务已配置',{exact:true}).waitFor();
  await page.getByRole('button',{name:'开始实时翻译'}).click();
  await page.getByText('晚上好！',{exact:true}).waitFor();
  await page.getByRole('button',{name:'复制自然回应'}).waitFor();
  assert.ok(audioFrames>0);
  await page.getByRole('button',{name:'暂停翻译',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__testTracks[0].enabled),false);
  await page.getByRole('button',{name:'继续翻译',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__testTracks[0].enabled),true);
  await page.getByRole('button',{name:'结束翻译',exact:true}).click();
  await page.getByRole('button',{name:'开始实时翻译'}).waitFor();
  assert.equal(await page.evaluate(()=>window.__testTracks.every(t=>t.readyState==='ended')),true);
  console.log('PASS: real browser fake microphone → AudioWorklet PCM → mocked websocket → subtitles/replies; pause disables tracks; stop releases microphone. No provider credentials used.');
} finally { await browser.close(); }
