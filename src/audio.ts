export async function acquireMicrophone(deviceId: string) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('手机收音需要 HTTPS。请用安全域名打开；电脑可通过 localhost 预览。');
  return navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
}

/** 传给 say() 表示用 Deepgram 自然语音；不传或传 null 则用浏览器 / 系统自带语音。 */
export type CloudVoice = { token: string; voice?: string };

const RATE = 24000;             // 服务端返回 24kHz、16 位、单声道的裸 PCM
const MIN_CHUNK = RATE / 5;     // 攒够约 100ms 再排进播放队列，避免碎片过多
let queued = 0;                 // 还没播完的句子数
let cloudPlaying = 0;           // 其中走云端语音的句子数
let voiceGeneration = 0;        // 每次打断加一，旧的回调据此作废
let context: AudioContext | null = null;
let playhead = 0;               // 已排到的播放时间点（AudioContext 时钟）
let chain: Promise<void> = Promise.resolve();
let aborter: AbortController | null = null;
let cloudDownUntil = 0;         // 云端出错后的一段时间内直接用系统语音
let warned = false;
const sources = new Set<AudioBufferSourceNode>();

/** 在点击等用户手势里调用一次，之后自动播报才不会被浏览器拦截。 */
export function unlockAudio() {
  try {
    if (!context || context.state === 'closed') {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try { context = new Ctor({ sampleRate: RATE, latencyHint: 'interactive' }); } catch { context = new Ctor(); }
      playhead = 0;
    }
    if (context.state === 'suspended') void context.resume().catch(() => {});
    return context;
  } catch { return null; }
}

/** 立刻停掉所有正在播和排队中的语音（云端与系统语音都停）。 */
export function stopSpeaking() {
  voiceGeneration++; queued = 0; cloudPlaying = 0;
  window.speechSynthesis?.cancel();
  aborter?.abort(); aborter = null;
  for (const node of sources) { try { node.stop(); } catch { /* already stopped */ } }
  sources.clear(); playhead = 0;
}

function schedule(ctx: AudioContext, pcm: Uint8Array) {
  const samples = pcm.byteLength >> 1;
  if (!samples) return;
  const buffer = ctx.createBuffer(1, samples, RATE), out = buffer.getChannelData(0), view = new DataView(pcm.buffer, pcm.byteOffset, samples * 2);
  for (let i = 0; i < samples; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  const node = ctx.createBufferSource(); node.buffer = buffer; node.connect(ctx.destination);
  // 合成速度只比实时略快：每句开头（或中途断流后）先垫 0.18 秒，免得播到一半卡顿。
  const at = playhead > ctx.currentTime + 0.02 ? playhead : ctx.currentTime + 0.18;
  node.start(at); playhead = at + buffer.duration;
  sources.add(node); node.onended = () => sources.delete(node);
}

function sayLocal(text: string, language: string, rate: number, onError: ((error: string) => void) | undefined, done: () => void) {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language.startsWith('zh') ? 'zh-CN' : language === 'it' ? 'it-IT' : 'en-US';
  utterance.voice = speechSynthesis.getVoices().find(v => v.lang.startsWith(language)) || null;
  utterance.rate = rate;
  utterance.onend = done;
  utterance.onerror = event => { done(); if (!['interrupted', 'canceled'].includes(event.error)) onError?.('语音播放失败。请在手机系统安装对应语言的语音包，并检查媒体音量。'); };
  speechSynthesis.speak(utterance);
}

function sayCloud(ctx: AudioContext, text: string, language: string, rate: number, onError: ((error: string) => void) | undefined, cloud: CloudVoice, done: () => void) {
  const generation = voiceGeneration, signal = (aborter ??= new AbortController()).signal;
  cloudPlaying++;
  const finish = () => { if (generation === voiceGeneration) cloudPlaying = Math.max(0, cloudPlaying - 1); done(); };
  // 请求立刻发出，播放按顺序排队：前一句的音频排完才轮到后一句。
  const pending = fetch('/api/speak', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cloud.token}` }, body: JSON.stringify({ text, language, speed: rate, voice: language === 'zh' ? cloud.voice : undefined }) });
  pending.catch(() => {});
  chain = chain.then(async () => {
    if (generation !== voiceGeneration) return;
    let scheduled = false;
    try {
      const response = await pending;
      if (!response.ok || !response.body) throw new Error(`speak ${response.status}`);
      if (playhead > ctx.currentTime) playhead += 0.14;   // 两句之间留一口气
      const reader = response.body.getReader();
      let carry = new Uint8Array(0);
      for (;;) {
        const { done: ended, value } = await reader.read();
        if (generation !== voiceGeneration) { void reader.cancel().catch(() => {}); return; }
        if (value?.length) { const merged = new Uint8Array(carry.length + value.length); merged.set(carry); merged.set(value, carry.length); carry = merged; }
        const usable = carry.length - (carry.length % 2);
        if (usable && (ended || usable >= MIN_CHUNK)) { schedule(ctx, carry.subarray(0, usable)); scheduled = true; carry = carry.slice(usable); }
        if (ended) break;
      }
      if (!scheduled) throw new Error('speak empty');
      setTimeout(finish, Math.max(0, (playhead - ctx.currentTime) * 1000));
    } catch {
      if (generation !== voiceGeneration) return;
      if (scheduled) { setTimeout(finish, Math.max(0, (playhead - ctx.currentTime) * 1000)); return; }   // 中途断流：已播的部分照常播完
      // 这一句没出声：改用系统语音，并在一分钟内不再尝试云端，免得每句都先等一次失败。
      cloudDownUntil = Date.now() + 60000; cloudPlaying = Math.max(0, cloudPlaying - 1);
      if (!warned) { warned = true; onError?.('自然语音暂时不可用，已改用系统语音。请检查 Deepgram Key、额度和网络。'); }
      if ('speechSynthesis' in window) sayLocal(text, language, rate, onError, done); else done();
    }
  });
}

export function say(text: string, language = 'zh', rate = 1.05, onError?: (error: string) => void, replace = false, cloud: CloudVoice | null = null) {
  const local = 'speechSynthesis' in window;
  const ctx = cloud && Date.now() >= cloudDownUntil ? unlockAudio() : null;
  if (!ctx && !local) { onError?.('当前浏览器不支持语音播报。'); return; }
  if (!cloudPlaying && !(local && (speechSynthesis.speaking || speechSynthesis.pending))) queued = 0;
  if (replace || queued >= 3) { stopSpeaking(); if (!replace) onError?.('语音播报积压，已切到最新译文；完整内容保留在字幕中。'); }
  const generation = voiceGeneration; queued++;
  const done = () => { if (generation === voiceGeneration) queued = Math.max(0, queued - 1); };
  if (ctx && cloud) sayCloud(ctx, text, language, rate, onError, cloud, done);
  else sayLocal(text, language, rate, onError, done);
}
