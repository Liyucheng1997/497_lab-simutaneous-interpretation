import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';

test('authenticated audio → diarization → streamed translation → graceful drain; no real providers', { timeout: 20000 }, async t => {
  let audioReceived = false, requests = 0, spoken = null;
  const mock = createServer(async (req, res) => {
    let body = ''; for await (const chunk of req) body += chunk;
    if (req.url.startsWith('/v2/speak')) {
      // 假 Flux TTS：故意带 WAV 头并分两块返回，验证服务端剥掉文件头、逐块转发。
      if (req.url.includes('speed=0.5')) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"err_code":"SPEED_NOT_SUPPORTED"}'); }
      spoken = { url: req.url, auth: req.headers.authorization, text: JSON.parse(body).text };
      const header = Buffer.alloc(44); header.write('RIFF', 0, 'latin1'); header.write('WAVEfmt ', 8, 'latin1'); header.write('data', 36, 'latin1');
      res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.write(Buffer.concat([header, Buffer.alloc(10, 1)])); await new Promise(r => setTimeout(r, 30)); return res.end(Buffer.alloc(6, 2));
    }
    const request = JSON.parse(body); requests++;
    assert.equal(req.headers['x-api-key'], 'fake-claude');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const out = request.system.includes('JSON 数组') ? JSON.stringify(Array.from({length: 3}, () => ({zh:'可以看看菜单吗？',text:'May I see the menu?',language:'en'}))) : '晚上好，请问几位？';
    for (const text of [out.slice(0, 3), out.slice(3)]) res.write(`data: ${JSON.stringify({type:'content_block_delta',delta:{type:'text_delta',text}})}\n\n`);
    res.end('data: {"type":"message_stop"}\n\n');
  });
  const dg = new WebSocketServer({ server: mock });
  dg.on('connection', (ws, req) => {
    const query = new URL(req.url, 'http://mock').searchParams;
    assert.equal(query.get('language'), 'multi');
    assert.deepEqual(query.getAll('language_hint'), ['it', 'en']);
    assert.ok(req.url.includes('diarize_model=latest'));
    assert.ok(req.url.includes('sample_rate=48000'));
    let heard = false;   // 每条连接各自触发一次识别结果
    ws.on('message', (data, binary) => {
      if (binary && !heard) {
        heard = audioReceived = true;
        ws.send(JSON.stringify({type:'Results',is_final:false,channel:{alternatives:[{transcript:'Good evening'}]}}));
        ws.send(JSON.stringify({type:'Results',is_final:true,channel:{alternatives:[{transcript:'Good evening. Ciao!',words:[{punctuated_word:'Good evening.',speaker:0,language:'en'},{punctuated_word:'Ciao!',speaker:1,language:'it'}]}]}}));
      } else if (!binary && JSON.parse(data).type === 'CloseStream') ws.close();
    });
  });
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  const mockPort = mock.address().port;
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening'); const port = probe.address().port; await new Promise(r => probe.close(r));
  const child = spawn(process.execPath, ['server/index.mjs', '--production'], { env: { ...process.env, PORT: String(port), ANTHROPIC_API_KEY:'fake-claude', ANTHROPIC_BASE_URL:`http://127.0.0.1:${mockPort}/v1`, DEEPGRAM_API_KEY:'fake-dg', DEEPGRAM_WS_URL:`ws://127.0.0.1:${mockPort}/listen`, DEEPGRAM_TTS_URL:`http://127.0.0.1:${mockPort}/v2/speak`, APP_ACCESS_TOKEN:'test-only-token' }, stdio:['ignore','pipe','pipe'] });
  t.after(() => { child.kill(); for (const ws of dg.clients) ws.terminate(); dg.close(); mock.close(); });
  await new Promise((resolve,reject) => { child.stdout.on('data', chunk => { if (chunk.toString().includes('Lingo')) resolve(); }); child.on('exit', code => reject(new Error('Server exited: '+code))); });
  const config = await fetch(`http://127.0.0.1:${port}/api/config`).then(r => r.json());
  assert.equal(config.claude, true); assert.equal(config.tts, true); assert.equal('key' in config, false);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/replies`, {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
  // 诊断日志不需要口令（页面刚打开、还没填口令时也要能上报），只返回 204。
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/log`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:'boot test'})})).status,204);
  const denied = new WebSocket(`ws://127.0.0.1:${port}/live`, {origin:`http://127.0.0.1:${port}`});
  const deniedMessage = once(denied, 'message'); await once(denied,'open'); denied.send(JSON.stringify({type:'start',token:'wrong',sampleRate:48000})); assert.equal(JSON.parse((await deniedMessage)[0]).type,'error');
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live`, {origin:`http://127.0.0.1:${port}`});
  t.after(() => ws.terminate());
  const events = [];
  const ended = new Promise((resolve,reject) => {
    ws.on('error',reject);
    ws.on('message', raw => { const event = JSON.parse(raw); events.push(event);
      if (event.type === 'ready') ws.send(Buffer.alloc(4096));
      if (events.filter(e => e.type === 'translation_done').length === 2 && event.type === 'translation_done') ws.send(JSON.stringify({type:'stop'}));
      if (event.type === 'ended') resolve();
    });
  });
  await once(ws,'open'); ws.send(JSON.stringify({type:'start',token:'test-only-token',sampleRate:48000,language:'multi'})); await ended;
  assert.equal(audioReceived,true);
  assert.deepEqual(events.filter(e=>e.type==='utterance').map(e=>e.speaker),[0,1]);
  assert.equal(events.filter(e=>e.type==='translation_done').length,2);
  assert.ok(events.some(e=>e.type==='translation_delta' && e.delta==='晚上好'));
  const replyResponse = await fetch(`http://127.0.0.1:${port}/api/replies`, {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test-only-token'},body:JSON.stringify({context:[{text:'hello',zh:'你好'}]})});
  assert.equal(replyResponse.status,200); assert.equal((await replyResponse.json()).replies.length,3); assert.equal(requests,3);
  // 第二场：把说话人 1 标成“我”——他的话只回原文、不翻译；标错时可以按 id 补译。
  const second = new WebSocket(`ws://127.0.0.1:${port}/live`, {origin:`http://127.0.0.1:${port}`});
  t.after(() => second.terminate());
  const seen = [];
  const secondEnded = new Promise((resolve,reject) => {
    second.on('error',reject);
    second.on('message', raw => { const event = JSON.parse(raw); seen.push(event);
      if (event.type === 'ready') { second.send(JSON.stringify({type:'me',speakers:[1]})); second.send(Buffer.alloc(4096)); }
      if (event.type === 'utterance' && event.mine) second.send(JSON.stringify({type:'translate',id:event.id}));
      if (seen.filter(e => e.type === 'translation_done').length === 2 && event.type === 'translation_done') second.send(JSON.stringify({type:'stop'}));
      if (event.type === 'ended') resolve();
    });
  });
  await once(second,'open'); second.send(JSON.stringify({type:'start',token:'test-only-token',sampleRate:48000,language:'multi'})); await secondEnded;
  const said = seen.filter(e => e.type === 'utterance');
  assert.deepEqual(said.map(e => [e.speaker, !!e.mine]), [[0,false],[1,true]], 'only the other speaker is translated at first');
  const order = seen.map(e => e.type + (e.id ? ':' + e.id : ''));
  assert.ok(order.indexOf('utterance:' + said[1].id) < order.indexOf('translation_done:' + said[1].id), 'skipped line is translated on request, without a second utterance event');
  assert.equal(said.filter(e => e.id === said[1].id).length, 1);
  assert.equal(requests,5,'one translation for the other speaker plus one on-demand translation');
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/speak`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:'你好'})})).status,401);
  const speech = await fetch(`http://127.0.0.1:${port}/api/speak`, {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test-only-token'},body:JSON.stringify({text:'晚上好',language:'zh',voice:'flux-haoran-zh'})});
  assert.equal(speech.status,200); assert.match(speech.headers.get('content-type'),/audio\/l16/);
  assert.deepEqual(Buffer.from(await speech.arrayBuffer()), Buffer.concat([Buffer.alloc(10,1),Buffer.alloc(6,2)]), 'WAV header stripped, PCM forwarded intact');
  assert.equal(spoken.auth,'Token fake-dg'); assert.equal(spoken.text,'晚上好');
  const sent = new URL(spoken.url,'http://x').searchParams; assert.equal(sent.get('model'),'flux-haoran-zh'); assert.equal(sent.get('encoding'),'linear16'); assert.equal(sent.get('container'),'none'); assert.equal(sent.get('sample_rate'),'24000');
  const say = async body => { const r = await fetch(`http://127.0.0.1:${port}/api/speak`, {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test-only-token'},body:JSON.stringify(body)}); await r.arrayBuffer(); return [r.status, new URL(spoken.url,'http://x').searchParams.get('speed')]; };
  assert.deepEqual(await say({text:'Avete un tavolo per due?',language:'it',speed:0.85}), [200,'0.85'], 'slow speed is passed through for foreign speech');
  assert.deepEqual(await say({text:'晚上好',language:'zh',speed:0.85}), [200,null], 'Chinese playback never sends a speed');
  assert.deepEqual(await say({text:'Buonasera',language:'it',speed:0.5}), [200,null], 'unsupported speed falls back to normal speed instead of failing');
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/speak`, {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test-only-token'},body:JSON.stringify({text:'  '})})).status,400);
});
