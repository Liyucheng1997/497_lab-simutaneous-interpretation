import 'dotenv/config';
import express from 'express';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { speakerSegments, safeError, ttsModel, ttsSpeed, pcmOffset } from './core.mjs';
import { translate, suggest } from './ai.mjs';

const app = express();
const production = process.argv.includes('--production');
if (production && !process.env.APP_ACCESS_TOKEN) { console.error('外网运行前请设置 APP_ACCESS_TOKEN。本地预览使用 npm run dev。'); process.exit(1); }
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');   // 放在本机 nginx 后面时，限速按转发来的访客地址算，而不是全算在 127.0.0.1 头上
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Referrer-Policy', 'same-origin'); next(); });
function authorized(token) {
  const expected = process.env.APP_ACCESS_TOKEN;
  if (!expected) return true;
  const a = Buffer.from(String(token || '')), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
app.get('/api/config', (_req, res) => res.json({ claude: !!process.env.ANTHROPIC_API_KEY, deepgram: !!process.env.DEEPGRAM_API_KEY, realtime: !!process.env.OPENAI_API_KEY, tts: !!process.env.DEEPGRAM_API_KEY, authRequired: !!process.env.APP_ACCESS_TOKEN }));
// 手机端诊断日志：只收步骤名和报错文字（不含对话内容），写进服务日志，用来排查只在真机上出现的问题。
// 放在口令校验之前，这样连口令都还没填、页面刚打开时的问题也能看到；按分钟限量，防止被刷。
let logged = 0; setInterval(() => { logged = 0; }, 60000).unref();
app.post('/api/log', (req, res) => {
  if (++logged <= 120) console.log('[client]', String(req.body?.event || '').replace(/[\r\n]+/g, ' ').slice(0, 300), '|', String(req.headers['user-agent'] || '').replace(/[\r\n]+/g, ' ').slice(0, 110));
  res.status(204).end();
});
app.use('/api', (req, res, next) => authorized(req.headers.authorization?.replace(/^Bearer /, '')) ? next() : res.status(401).json({ error: '请输入正确的访问口令。' }));
const rates = new Map();
app.use('/api', (req, res, next) => {
  // 朗读每句话都要请求一次，单独计数，避免挤占翻译建议的额度。
  const speak = req.path === '/speak', now = Date.now(), key = `${req.ip}|${speak ? 'speak' : 'api'}`, state = rates.get(key);
  if (!state || now - state.at > 60000) rates.set(key, { at: now, count: 1 });
  else if (++state.count > (speak ? 90 : 30)) return res.status(429).json({ error: '请求过于频繁，请稍后重试。' });
  next();
});
setInterval(() => { for (const [k,v] of rates) if (Date.now() - v.at > 60000) rates.delete(k); }, 60000).unref();
app.post('/api/replies', async (req, res) => {
  const controller = new AbortController(); res.on('close', () => controller.abort());
  try {
    if (!Array.isArray(req.body.context) || req.body.context.length > 12 || JSON.stringify(req.body).length > 16000) return res.status(400).json({ error: '对话内容过长或格式不正确。' });
    res.json({ replies: await suggest(req.body.context, String(req.body.intent || '').slice(0, 1000), controller.signal) });
  } catch (e) { if (!res.destroyed) res.status(502).json({ error: safeError(e) }); }
});
app.post('/api/speak', async (req, res) => {
  if (!process.env.DEEPGRAM_API_KEY) return res.status(400).json({ error: '自然语音需要配置 DEEPGRAM_API_KEY，当前使用系统语音。' });
  const text = String(req.body.text || '').trim().slice(0, 1200);
  if (!text) return res.status(400).json({ error: '没有可朗读的文字。' });
  const language = ['zh', 'en', 'it'].includes(req.body.language) ? req.body.language : 'zh';
  const controller = new AbortController(); res.on('close', () => controller.abort());
  try {
    // Flux TTS：裸 16 位 PCM、24kHz，边合成边返回，前端可以边收边播。
    const params = new URLSearchParams({ model: ttsModel(language, req.body.voice), encoding: 'linear16', container: 'none', sample_rate: '24000' });
    // 语速只用于外语（耳语提词要慢一点好跟读）：0.5–1.5、步长 0.05。中文声音是早期开放，不传语速。
    const speed = ttsSpeed(req.body.speed), slow = language !== 'zh' && speed !== 1;
    const call = withSpeed => fetch(`${process.env.DEEPGRAM_TTS_URL || 'https://api.deepgram.com/v2/speak'}?${params}${withSpeed ? `&speed=${speed}` : ''}`, {
      method: 'POST', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
    });
    let upstream = await call(slow);
    // 这个声音不支持调速时（上游返回 4xx），按正常语速再合成一次，不让提词直接失败。
    if (slow && !upstream.ok && upstream.status >= 400 && upstream.status < 500 && ![401, 403, 429].includes(upstream.status)) { await upstream.body?.cancel(); upstream = await call(false); }
    if (!upstream.ok || !upstream.body) { await upstream.body?.cancel(); throw new Error(`Deepgram 语音合成返回 ${upstream.status}。${upstream.status === 401 || upstream.status === 403 ? '请检查 API Key 和项目权限。' : upstream.status === 429 ? '并发或额度受限。' : '请检查声音名称和服务可用性。'}`); }
    res.set({ 'Content-Type': 'audio/l16;rate=24000;channels=1', 'Cache-Control': 'no-store' });
    let head = Buffer.alloc(0), started = false;
    for await (const chunk of upstream.body) {
      if (started) { res.write(chunk); continue; }
      head = Buffer.concat([head, chunk]);
      const offset = pcmOffset(head);
      if (offset < 0) continue;
      started = true; if (head.length > offset) res.write(head.subarray(offset));
    }
    if (!started && head.length) res.write(head.subarray(pcmOffset(head, true)));
    res.end();
  } catch (e) { if (res.headersSent) res.destroy(); else if (!res.destroyed) res.status(502).json({ error: safeError(e) }); }
});
app.post('/api/realtime-session', async (_req, res) => {
  if (!process.env.OPENAI_API_KEY) return res.status(400).json({ error: '语音直译需配置 OPENAI_API_KEY；多人模式使用 Claude + Deepgram。' });
  try {
    const response = await fetch('https://api.openai.com/v1/realtime/translations/client_secrets', {
      method: 'POST', signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: { model: 'gpt-realtime-translate', audio: { output: { language: 'zh' } } } }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error(`语音直译服务返回 ${response.status}，请检查额度及模型权限。`); }
    const data = await response.json(); res.set('Cache-Control', 'no-store').json({ value: data.value });
  } catch (e) { res.status(502).json({ error: safeError(e) }); }
});
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 65536 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://localhost').pathname !== '/live') return;
  const origin = req.headers.origin;
  let validOrigin = false;
  try { validOrigin = !!origin && new URL(origin).host === req.headers.host; } catch { /* malformed origin */ }
  if (!validOrigin) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); return socket.destroy(); }
  if (wss.clients.size >= 8) { socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
});
wss.on('connection', client => {
  let upstream, keepAlive, ending = false, started = false, processing = false, seq = 0, fixedLanguage = '';
  // 用户把哪些说话人标成了“我”：这些人的话不翻译、不播报，只把原文发回去显示；留一份以便标错时按需补译。
  let mine = new Set();
  const skipped = new Map();
  const queue = [], history = [], controller = new AbortController();
  const send = data => { if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(data)); };
  const fail = e => send({ type: 'error', error: safeError(e) });
  const authTimer = setTimeout(() => client.close(1008, 'start required'), 5000);
  const sessionTimer = setTimeout(() => { fail(new Error('本次会话已到 30 分钟，请重新开始。')); client.close(); }, 30 * 60000);
  async function drain() {
    if (processing) return;
    processing = true;
    while (queue.length && !controller.signal.aborted) {
      const item = queue.shift(), at = Date.now();
      if (!item.known && item.speaker !== null && mine.has(item.speaker)) {
        skipped.set(item.id, item); if (skipped.size > 40) skipped.delete(skipped.keys().next().value);
        history.push({ speaker: item.speaker, text: item.text, zh: '', me: true }); if (history.length > 12) history.shift();
        send({ type: 'utterance', ...item, mine: true });
        continue;
      }
      if (!item.known) send({ type: 'utterance', ...item });
      try {
        let first = true;
        const zh = await translate(item.text, history.slice(-8), { signal: controller.signal, onDelta: delta => { send({ type: 'translation_delta', id: item.id, delta, latency: first ? Date.now() - item.receivedAt : undefined }); first = false; } });
        history.push({ speaker: item.speaker, text: item.text, zh }); if (history.length > 12) history.shift();
        send({ type: 'translation_done', id: item.id, zh, duration: Date.now() - at });
      } catch (e) { if (!controller.signal.aborted) send({ type: 'translation_error', id: item.id, error: safeError(e) }); }
    }
    processing = false;
    if (ending && upstream?.readyState === WebSocket.CLOSED) { send({ type: 'ended' }); client.close(); }
  }
  client.on('message', (data, binary) => {
    if (binary) {
      if (!ending && upstream?.readyState === WebSocket.OPEN) {
        if (upstream.bufferedAmount > 512000) { fail(new Error('网络发送拥堵，请重新连接。')); client.close(); }
        else upstream.send(data);
      }
      return;
    }
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'stop' && started) { ending = true; if (upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ type: 'CloseStream' })); else client.close(); return; }
      if (msg.type === 'me' && started) { mine = new Set((Array.isArray(msg.speakers) ? msg.speakers : []).filter(Number.isInteger).slice(0, 8)); return; }
      // 标错了：把之前跳过的那一句补译出来。
      if (msg.type === 'translate' && started) { const item = skipped.get(String(msg.id)); if (item && queue.length < 12) { skipped.delete(item.id); queue.push({ ...item, known: true, receivedAt: Date.now() }); void drain(); } return; }
      if (msg.type !== 'start' || started) return;
      if (!authorized(msg.token)) { fail(new Error('访问口令不正确。')); return client.close(1008); }
      if (!process.env.DEEPGRAM_API_KEY || !process.env.ANTHROPIC_API_KEY) { fail(new Error('真实模式需要在 .env 配置 Deepgram 和 Claude 的 API Key，当前可先体验演示。')); return client.close(1008); }
      started = true; clearTimeout(authTimer);
      const rate = Number(msg.sampleRate);
      if (![16000, 24000, 44100, 48000, 96000].includes(rate)) throw new Error('不支持当前麦克风采样率。');
      fixedLanguage = ['en', 'it'].includes(msg.language) ? msg.language : '';   // 单一源语言时用它给字幕打语言标签
      const params = new URLSearchParams({ model: 'nova-3', language: fixedLanguage || 'multi', diarize_model: 'latest', smart_format: 'true', interim_results: 'true', endpointing: '300', encoding: 'linear16', sample_rate: String(rate), channels: '1' });
      upstream = new WebSocket(`${process.env.DEEPGRAM_WS_URL || 'wss://api.deepgram.com/v1/listen'}?${params}`, { headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY}` }, handshakeTimeout: 12000 });
      upstream.on('open', () => { send({ type: 'ready' }); keepAlive = setInterval(() => { if (upstream.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({ type: 'KeepAlive' })); }, 5000); });
      upstream.on('message', raw => {
        try {
          const event = JSON.parse(raw.toString());
          if (event.type === 'Error') return fail(new Error('语音识别服务报错，请检查配置或重新连接。'));
          if (event.type !== 'Results') return;
          const alt = event.channel?.alternatives?.[0];
          if (!alt?.transcript) return;
          if (!event.is_final) return send({ type: 'interim', text: alt.transcript });
          send({ type: 'interim', text: '' });
          for (const segment of speakerSegments(alt.words, alt.transcript)) {
            if (queue.length >= 12) { fail(new Error('翻译速度跟不上语速，已停止以免累积延迟。请检查网络或改用语音直译。')); client.close(); return; }
            queue.push({ ...segment, language: segment.language === 'auto' && fixedLanguage ? fixedLanguage : segment.language, id: `u${++seq}`, receivedAt: Date.now() });
          }
          void drain();
        } catch { fail(new Error('语音数据格式异常，请重连。')); }
      });
      upstream.on('error', () => { fail(new Error('无法连接 Deepgram，请检查 Key、网络和额度。')); client.close(); });
      upstream.on('close', () => { clearInterval(keepAlive); if (ending) { if (!processing && !queue.length) { send({ type: 'ended' }); client.close(); } } else { fail(new Error('语音连接已断开，请重新开始；说话人编号将在新会话重置。')); client.close(); } });
    } catch (e) { fail(e); client.close(1008); }
  });
  client.on('error', () => {});
  client.on('close', () => { clearTimeout(authTimer); clearTimeout(sessionTimer); clearInterval(keepAlive); controller.abort(); if (upstream && upstream.readyState !== WebSocket.CLOSED) upstream.terminate(); });
});
if (production) { app.use(express.static(resolve('dist'))); app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html'))); }
else { const { createServer: createViteServer } = await import('vite'); const vite = await createViteServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' }); app.use(vite.middlewares); }
app.use((err, _req, res, _next) => res.status(400).json({ error: safeError(err) }));
server.listen(Number(process.env.PORT) || 5173, process.env.HOST || '0.0.0.0', () => console.log(`Lingo 已启动：http://localhost:${process.env.PORT || 5173}`));
