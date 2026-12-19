import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AudioLines, ArrowRight, Headphones, Radio, History, Settings2, ArrowUpRight, ChevronDown, Mic, Square, Play, Pause, Volume2, VolumeX, Sparkles,  X, Download, Globe2, Users, Zap, RefreshCw, Send, Smartphone, Info, ShieldCheck, FileText, CircleHelp, Moon, Sun, Minus, Plus, Ear, Lock } from 'lucide-react';
import type { Row, Reply, Config, Mode } from './types';
import { demoLines, demoReplies } from './demo';
import { acquireMicrophone, say, stopSpeaking, unlockAudio } from './audio';
import type { CloudVoice } from './audio';
import { report } from './diag';
import { Headset } from './Appearance';
import { soundsLikeReply } from './match';

const clock = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
const label = (language: string) => ({ it: '意大利语', en: '英语', zh: '中文', multi: '自动识别', auto: '自动识别', hi: '印地语', fa: '波斯语' }[language] || language);
// 给某一步加上时限：手机音频偶尔会卡住不返回，超时后要明确告诉用户卡在哪，而不是一直转圈。
const within = <T,>(promise: Promise<T>, ms: number, message: string) => new Promise<T>((resolve, reject) => { const timer = setTimeout(() => reject(new Error(message)), ms); promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); }); });
const restartTip = '请把应用完全关掉再打开；如果连着蓝牙耳机，先断开再重新连接。';
const initialConfig: Config = { claude: false, deepgram: false, realtime: false, tts: false, authRequired: false };
const stored = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
// 已经装成桌面应用时不再显示安装入口；各浏览器的添加方法不同，按环境给提示。
const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const installTip = /MicroMessenger/i.test(navigator.userAgent) ? '微信里装不了：先点右上角「···」→「在浏览器打开」，再按浏览器的方法添加。'
  : /iPhone|iPad|iPod/i.test(navigator.userAgent) ? '用 Safari 打开本页，点底部的「分享」按钮 →「添加到主屏幕」。'
  : /Android|HarmonyOS/i.test(navigator.userAgent) ? '点浏览器的菜单（右上角或底部的「⋮」「≡」）→「添加到主屏幕」/「添加到桌面」/「安装应用」。'
  : '点地址栏右侧的安装图标，或浏览器菜单里的「安装耳畔 Lingo」。';
type Resources = { stream?: MediaStream; audioContext?: AudioContext; node?: AudioWorkletNode; ws?: WebSocket; peer?: RTCPeerConnection; audio?: HTMLAudioElement; wake?: WakeLockSentinel; timer?: ReturnType<typeof setTimeout>; flushTimer?: ReturnType<typeof setTimeout>; flush?: () => void; cancelled?: boolean };
export default function App() {
  const [config, setConfig] = useState(initialConfig);
  const [rows, setRows] = useState<Row[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'stopping'>('idle');
  const [demo, setDemo] = useState(false);
  const [paused, setPaused] = useState(false);
  const [interim, setInterim] = useState('');
  const [muted, setMuted] = useState(false);
  const [mode, setMode] = useState<Mode>('speakers');
  const [language, setLanguage] = useState(() => {
    const saved = stored('lingo-language');
    return ['it', 'en', 'multi'].includes(saved) ? saved : 'it';
  });
  const [seconds, setSeconds] = useState(0);
  const [latency, setLatency] = useState<number | null>(null);
  const [modal, setModal] = useState<'settings' | 'guide' | 'history' | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [intent, setIntent] = useState('');
  const [busy, setBusy] = useState(false);
  const [deviceId, setDeviceId] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [token, setToken] = useState(() => stored('lingo-token'));
  const [saved, setSaved] = useState<{ at: string; rows: Row[] }[]>(() => { try { return JSON.parse(localStorage.getItem('lingo-sessions') || '[]'); } catch { return []; } });
  const [installable, setInstallable] = useState<any>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const [whisper, setWhisper] = useState(() => stored('lingo-whisper') !== 'off');   // 耳语提词：译完把推荐回复慢速读到耳机里
  const [pocket, setPocket] = useState(false);       // 口袋模式：全黑、锁触摸
  const [pocketHint, setPocketHint] = useState(false);
  const [phase, setPhase] = useState('');   // 连接过程走到了哪一步
  const [replyOn, setReplyOn] = useState(() => stored('lingo-reply') !== 'off');
  const [uiScale, setUiScale] = useState(() => { const v = Number(stored('lingo-ui-scale')); return v >= 50 && v <= 130 ? v : 100; });   // 界面整体缩放，百分比
  const resource = useRef<Resources>({});
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const muteRef = useRef(muted); muteRef.current = muted;
  const demoRef = useRef(demo); demoRef.current = demo;
  const demoIndex = useRef(0);
  // 配了 Deepgram Key 就用它的自然语音（出错自动退回系统语音）；演示模式始终用系统语音，不调用付费 API。
  const cloudVoice = useRef<CloudVoice | null>(null); cloudVoice.current = config.tts ? { token } : null;
  const replyRef = useRef(replyOn); replyRef.current = replyOn;
  const whisperRef = useRef(whisper); whisperRef.current = whisper;
  const pocketTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pocketWake = useRef<WakeLockSentinel | null>(null);
  const speak = (text: string, language: string, rate: number, replace = false, local = demoRef.current) => say(text, language, rate, setError, replace, local ? null : cloudVoice.current);
  const replyAbort = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const live = status === 'live';
  const occupied = status !== 'idle';
  const replyList = useRef<HTMLDivElement>(null);
  const [toneIndex, setToneIndex] = useState(0);
  useLayoutEffect(() => {
    setToneIndex(0);
    if (replyList.current) replyList.current.scrollLeft = 0;
  }, [replies]);
  const speakerName = (id: number | null) => id === null ? '未分配说话人' : `说话人 ${String.fromCharCode(65 + id)}`;
  // 被标成“我”的说话人编号（仅当前会话）；以及最近给过的回复建议，用来认出“照着建议说的那句是我”。
  const me = useRef(new Set<number>());
  const offered = useRef<string[]>([]);
  function commitRows(update: (previous: Row[]) => Row[]) { const next = update(rowsRef.current); rowsRef.current = next; setRows(next); }

  useEffect(() => {
    fetch('/api/config').then(r => r.json()).then(setConfig).catch(() => setError('无法连接本地服务，请确认服务已启动。'));
    const handler = (e: Event) => { e.preventDefault(); setInstallable(e); };
    window.addEventListener('beforeinstallprompt', handler);
    const visible = () => { if (document.visibilityState === 'visible' && resource.current.stream) void requestWake(); };
    document.addEventListener('visibilitychange', visible);
    return () => { window.removeEventListener('beforeinstallprompt', handler); document.removeEventListener('visibilitychange', visible); cleanup(); replyAbort.current?.abort(); if (replyTimer.current) clearTimeout(replyTimer.current); };
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pocket ? '#000000' : getComputedStyle(root).getPropertyValue('--bg').trim());
  }, [theme, pocket]);
  useEffect(() => { if (replies.length && replyRef.current && whisperRef.current && !muteRef.current) speak(replies[0].text, replies[0].language, 0.85); }, [replies]);
  useEffect(() => { if (replies.length) offered.current = [...replies.map(r => r.text), ...offered.current].slice(0, 9); }, [replies]);
  useEffect(() => { document.documentElement.style.setProperty('--ui', String(uiScale / 100)); }, [uiScale]);
  useEffect(() => { if (!live || paused) return; const t = setInterval(() => setSeconds(s => s + 1), 1000); return () => clearInterval(t); }, [live, paused]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 3500); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => {
    const box = transcript.current; if (!box) return;
    // 有回复建议时，让最后一句译文停在可视区顶部、建议紧跟其下，不被建议顶出屏幕；没有建议就滚到底。
    const block = box.querySelector<HTMLElement>('.reply-block'), last = box.querySelector<HTMLElement>('.utterance:last-of-type');
    box.scrollTo({ top: block && last ? Math.min(box.scrollHeight - box.clientHeight, last.offsetTop - 4) : box.scrollHeight, behavior: 'smooth' });
  }, [rows, interim, replies, busy]);
  useEffect(() => { if (muted) stopSpeaking(); if (resource.current.audio) resource.current.audio.muted = muted; }, [muted]);
  useEffect(() => { if (!pocket) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') exitPocket(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [pocket]);
  useEffect(() => { if (!modal) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setModal(null); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [modal]);
  useEffect(() => {
    if (!live || !demo || paused) return;
    const tick = () => {
      if (demoIndex.current >= demoLines.length) { setInterim(''); setStatus('idle'); return; }
      const i = demoIndex.current++, line = demoLines[i], id = `demo-${i}-${Date.now()}`;
      setInterim(line.text);
      resource.current.timer = setTimeout(() => {
        setInterim(''); setRows(r => [...r, { ...line, id, zh: '', pending: true, time: clock() }]);
        let length = 0;
        const animate = () => {
          length += 2;
          setRows(r => r.map(row => row.id === id ? { ...row, zh: line.zh.slice(0, length), pending: length < line.zh.length } : row));
          if (length < line.zh.length) resource.current.timer = setTimeout(animate, 45);
          else { if (replyRef.current) setReplies(demoReplies[i]); if (!muteRef.current) say(line.zh, 'zh', 1.05, setError, true); resource.current.timer = setTimeout(tick, 4200); }
        };
        animate();
      }, 1100);
    };
    resource.current.timer = setTimeout(tick, 600);
    return () => {
      clearTimeout(resource.current.timer);
      setRows(prev => prev.map(row => {
        const line = demoLines.find(d => d.text === row.text);
        return row.pending && line ? { ...row, zh: line.zh, pending: false } : row;
      }));
    };
  }, [live, demo, paused]);

  function cleanup() {
    const r = resource.current; r.cancelled = true;
    if (replyTimer.current) clearTimeout(replyTimer.current);
    clearTimeout(r.timer); clearTimeout(r.flushTimer); r.flush?.(); r.node?.disconnect(); r.stream?.getTracks().forEach(t => t.stop());
    if (r.audioContext?.state !== 'closed') void r.audioContext?.close();
    r.ws?.close(); r.peer?.close(); if (r.audio) { r.audio.pause(); r.audio.srcObject = null; }
    void r.wake?.release(); stopSpeaking(); resource.current = {};
  }
  async function requestWake() { const r = resource.current; try { if ('wakeLock' in navigator) { const wake = await navigator.wakeLock.request('screen'); if (r.cancelled) await wake.release(); else r.wake = wake; } } catch { /* visibility or platform can decline */ } }
  function finish() {
    cleanup(); setStatus('idle'); setPaused(false); setInterim('');
    if (!demoRef.current) setRows(prev => prev.map(row => row.pending ? { ...row, pending: false, error: '连接结束前未完成翻译，请以完整译文为准。' } : row));
  }
  function stop() {
    if (!demo && resource.current.ws?.readyState === WebSocket.OPEN && status === 'live') {
      setStatus('stopping'); resource.current.node?.disconnect(); resource.current.stream?.getTracks().forEach(t => t.stop());
      resource.current.ws.send(JSON.stringify({ type: 'stop' })); resource.current.timer = setTimeout(finish, 20000);
    } else finish();
  }
  function startDemo() {
    cleanup(); replyAbort.current?.abort(); generation.current++; setBusy(false); setRows([]); setReplies([]); me.current = new Set(); offered.current = []; setSeconds(0); setLatency(null); setError(''); setPaused(false); setDemo(true); demoIndex.current = 0; setStatus('live');
  }
  async function loadDevices() {
    let stream: MediaStream | undefined;
    try { stream = await acquireMicrophone(''); setDevices((await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput')); } catch (e) { setError((e as Error).message); }
    finally { stream?.getTracks().forEach(t => t.stop()); }
  }
  async function request(path: string, body: unknown, signal?: AbortSignal) {
    const response = await fetch(path, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`); return data;
  }
  async function makeReplies(customIntent = '', contextRows = rowsRef.current) {
    if (replyTimer.current) clearTimeout(replyTimer.current);
    if (demoRef.current) { setReplies(demoReplies[Math.max(0, Math.min(demoIndex.current - 1, 3))]); setToast(customIntent ? '演示模式使用预设回复。真实模式会根据你的意图生成。' : '已刷新示例回复'); return; }
    const context = contextRows.filter(r => !r.pending && !r.error).slice(-12).map(({ speaker, text, zh, mine }) => ({ speaker, text, zh, ...(mine ? { me: true } : {}) }));
    if (!context.length) { setToast('先听一段对话，再生成回复。'); return; }
    replyAbort.current?.abort(); const controller = new AbortController(); replyAbort.current = controller; const current = ++generation.current; setBusy(true); setReplies([]);
    try { const data = await request('/api/replies', { context, intent: customIntent }, controller.signal); if (generation.current === current) setReplies(data.replies); }
    catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (generation.current === current) setBusy(false); }
  }
  async function startReal() {
    if (config.authRequired && !token.trim()) { setModal('settings'); setError('这是线上版本，请先在下方输入服务器访问口令。'); return; }
    if ((mode === 'speakers' && (!config.claude || !config.deepgram)) || (mode === 'instant' && !config.realtime)) { setModal('settings'); setError(mode === 'speakers' ? '真实多人翻译需要配置 Claude 和 Deepgram。请按下方配置说明填写服务器 .env。' : '语音直译需要 OpenAI API Key。你现有的 Claude Key 可用于多人模式。'); return; }
    report(`start mode=${mode} lang=${language} cloud=${!!cloudVoice.current}`);
    cleanup(); if (cloudVoice.current) { report('playback-audio begin'); unlockAudio(); report('playback-audio done'); } replyAbort.current?.abort(); generation.current++; setBusy(false); setRows([]); setReplies([]); me.current = new Set(); offered.current = []; setSeconds(0); setLatency(null); setDemo(false); setPaused(false); setError(''); setStatus('connecting');
    const r: Resources = {}; resource.current = r;
    try {
      setPhase('正在打开麦克风'); report('mic begin');
      const microphone = acquireMicrophone(deviceId);
      // 超时后麦克风若又迟迟打开了，要把它关掉，免得一直占着。
      try { r.stream = await within(microphone, 12000, '麦克风一直没有响应。先看看有没有被挡住的权限提示；没有的话，' + restartTip); } catch (e) { microphone.then(stream => stream.getTracks().forEach(t => t.stop()), () => {}); throw e; }
      if (r.cancelled) { r.stream.getTracks().forEach(t => t.stop()); return; }
      report(`mic ok ${r.stream.getAudioTracks()[0].label} ${r.stream.getAudioTracks()[0].getSettings().sampleRate || ''}Hz`);
      r.stream.getAudioTracks()[0].onended = () => { if (!r.cancelled && resource.current === r) { setError('麦克风已断开，请重新连接设备并开始。'); finish(); } };
      void requestWake();   // 屏幕常亮不是必需的，不让它挡住后面的步骤
      if (mode === 'instant') { setPhase('正在连接语音服务'); await startInstant(r); return; }
      setPhase('正在启动音频'); report('capture-audio begin');
      r.audioContext = new AudioContext();
      await within(r.audioContext.resume(), 5000, '').catch(() => {});
      if (r.cancelled) return;
      if (r.audioContext.state !== 'running') throw new Error('手机的音频没有启动成功。' + restartTip);
      await within(r.audioContext.audioWorklet.addModule('/pcm-worklet.js'), 10000, '收音组件加载超时，请检查网络后重试。');
      report(`capture-audio ok ${r.audioContext.sampleRate}Hz`); setPhase('正在连接语音服务');
      if (r.cancelled) return;
      const source = r.audioContext.createMediaStreamSource(r.stream);
      r.node = new AudioWorkletNode(r.audioContext, 'pcm-capture');
      const silence = r.audioContext.createGain(); silence.gain.value = 0;
      r.node.connect(silence).connect(r.audioContext.destination);
      r.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/live`);
      r.ws.onopen = () => r.ws?.send(JSON.stringify({ type: 'start', token, language, sampleRate: r.audioContext!.sampleRate }));
      r.timer = setTimeout(() => { if (resource.current === r) { setError('语音连接超时，请检查网络。'); finish(); } }, 18000);
      r.node.port.onmessage = event => {
        if (r.ws?.readyState === WebSocket.OPEN) {
          if (r.ws.bufferedAmount > 256000) { setError('音频上传拥堵，请重新连接。'); finish(); return; }
          r.ws.send(event.data);
        }
      };
      r.ws.onmessage = event => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ready') { clearTimeout(r.timer); source.connect(r.node!); setStatus('live'); report('live'); }
        if (msg.type === 'interim') setInterim(msg.text);
        if (msg.type === 'utterance') {
          // 服务端已知是“我”的，或者这句明显是照着回复建议说的：算作用户自己，不翻译不播报。
          let own = !!msg.mine;
          if (!own && msg.speaker !== null && soundsLikeReply(msg.text, offered.current)) { own = true; markMe(msg.speaker, true); }
          commitRows(prev => [...prev, { ...msg, mine: own, zh: '', time: clock(), pending: !own }]);
        }
        const own = 'id' in msg && !!rowsRef.current.find(row => row.id === msg.id)?.mine;   // “我”的句子即使译回来也只存不播
        if (msg.type === 'translation_delta') { commitRows(prev => prev.map(row => row.id === msg.id ? { ...row, zh: row.zh + msg.delta } : row)); if (msg.latency !== undefined) setLatency(msg.latency); }
        if (msg.type === 'translation_done' && own) commitRows(prev => prev.map(row => row.id === msg.id ? { ...row, zh: msg.zh } : row));
        if (msg.type === 'translation_done' && !own) {
          const next = rowsRef.current.map(row => row.id === msg.id ? { ...row, zh: msg.zh, pending: false } : row);
          rowsRef.current = next; setRows(next);
          if (!muteRef.current) speak(msg.zh, 'zh', 1.08);
          if (replyTimer.current) clearTimeout(replyTimer.current);
          if (replyRef.current) replyTimer.current = setTimeout(() => void makeReplies('', next), 700);
        }
        if (msg.type === 'translation_error' && !own) { commitRows(prev => prev.map(row => row.id === msg.id ? { ...row, pending: false, error: msg.error } : row)); setError(msg.error); }
        if (msg.type === 'error') setError(msg.error);
        if (msg.type === 'ended') finish();
      };
      r.ws.onerror = () => setError('实时连接失败，请检查网络和服务状态。');
      r.ws.onclose = () => { if (resource.current === r) finish(); };
    } catch (e) { report(`start-failed ${(e as Error).name}: ${(e as Error).message}`); if (!r.cancelled) { setError((e as Error).message || '无法打开麦克风，请检查权限。'); finish(); } }
  }
  async function startInstant(r: Resources) {
    const session = await request('/api/realtime-session', {});
    if (r.cancelled) return;
    r.peer = new RTCPeerConnection(); r.audio = new Audio(); r.audio.autoplay = true; r.audio.muted = muteRef.current;
    r.peer.ontrack = ({ streams }) => { if (r.audio) { r.audio.srcObject = streams[0]; void r.audio.play().catch(() => setError('浏览器阻止了声音，请点击“测试耳机”解锁音频。')); } };
    r.peer.addTrack(r.stream!.getAudioTracks()[0], r.stream!);
    const channel = r.peer.createDataChannel('oai-events'); let outputId = '', output = '', sourceText = '';
    // Translation emits continuous deltas; the UI groups fragments after a quiet gap.
    const flush = () => {
      if (!outputId) return;
      const id = outputId, zh = output;
      const next = rowsRef.current.map(row => row.id === id ? { ...row, zh, pending: false } : row);
      rowsRef.current = next; setRows(next);
      outputId = ''; output = ''; sourceText = '';
      if (!r.cancelled && config.claude && replyRef.current) void makeReplies('', next);
    };
    r.flush = flush;
    channel.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'error') setError('语音直译服务异常，请重新连接。');
      if (msg.type === 'session.input_transcript.delta') {
        sourceText += msg.delta;
        if (outputId) { const id = outputId, text = sourceText; commitRows(prev => prev.map(row => row.id === id ? { ...row, text } : row)); }
      }
      if (msg.type === 'session.output_transcript.delta') {
        if (!outputId) { outputId = `instant-${Date.now()}`; const id = outputId; commitRows(prev => [...prev, { id, speaker: null, text: sourceText || '语音直译 · 不提供说话人标签', zh: '', language: 'auto', time: clock(), pending: true }]); }
        output += msg.delta;
        const id = outputId, zh = output; commitRows(prev => prev.map(row => row.id === id ? { ...row, zh } : row));
        clearTimeout(r.flushTimer); r.flushTimer = setTimeout(flush, 1100);
      }
    };
    const offer = await r.peer.createOffer(); await r.peer.setLocalDescription(offer);
    const response = await fetch('https://api.openai.com/v1/realtime/translations/calls', { method: 'POST', signal: AbortSignal.timeout(18000), headers: { Authorization: `Bearer ${session.value}`, 'Content-Type': 'application/sdp' }, body: offer.sdp });
    if (!response.ok) throw new Error(`WebRTC 语音直译连接失败 (${response.status})`);
    if (r.cancelled) return;
    await r.peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });
    r.peer.onconnectionstatechange = () => { const state = r.peer?.connectionState; if (state === 'connected') setStatus('live'); if (['failed', 'disconnected'].includes(state || '')) { setError('语音直译连接中断，请重新开始。'); finish(); } };
    if (r.peer.connectionState === 'connected') setStatus('live');
    r.timer = setTimeout(() => { if (r.peer?.connectionState !== 'connected' && !r.cancelled) { setError('WebRTC 连接超时，请检查网络。'); finish(); } }, 20000);
  }
  function togglePause() { setPaused(p => { resource.current.stream?.getAudioTracks().forEach(t => t.enabled = p); if (!p) stopSpeaking(); return !p; }); }
  function save() {
    if (!rows.length) { setToast('还没有可以保存的对话。'); return; }
    const next = [{ at: new Date().toLocaleString('zh-CN'), rows }, ...saved].slice(0, 20);
    try { localStorage.setItem('lingo-sessions', JSON.stringify(next)); setSaved(next); setToast('已保存在这台设备，可在“会话记录”查看。'); } catch { setError('本地存储空间不足，请导出后清理记录。'); }
  }
  function exportRows(data = rows) { const blob = new Blob([data.map(r => `${r.mine ? '我' : speakerName(r.speaker)} · ${r.time}\n${r.text}\n${r.mine ? '' : r.zh}${r.error ? '\n翻译失败：' + r.error : ''}\n`).join('\n')], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `耳畔-对话-${new Date().toISOString().slice(0, 10)}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    remember('lingo-theme', next);
    setTheme(next);
  }
  function testOutput() {
    speak('你好，我是耳畔。现在你可以听见中文翻译了。', 'zh', 1, true, demoRef.current || (config.authRequired && !token.trim()));
    void resource.current.audio?.play().catch(() => {});
  }
  async function install() { if (installable) { await installable.prompt(); setInstallable(null); } else { setModal('settings'); } }
  function setWhisperMode(on: boolean) { setWhisper(on); remember('lingo-whisper', on ? 'on' : 'off'); if (!on) stopSpeaking(); else if (replies.length && !muteRef.current) speak(replies[0].text, replies[0].language, 0.85, true); }
  // 口袋模式：屏幕全黑并锁住触摸，看起来像熄屏；网页应用熄屏会断收音，所以只能“看起来黑”。长按退出。
  function flashPocketHint() { setPocketHint(true); if (pocketTimer.current) clearTimeout(pocketTimer.current); pocketTimer.current = setTimeout(() => setPocketHint(false), 2600); }
  async function enterPocket() {
    setPocket(true); flashPocketHint(); report('pocket on');
    try { await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); } catch { /* 不支持全屏也没关系 */ }
    try { if (!resource.current.wake && 'wakeLock' in navigator) pocketWake.current = await navigator.wakeLock.request('screen'); } catch { /* 平台可能拒绝 */ }
  }
  function exitPocket() {
    setPocket(false); setPocketHint(false); if (pocketTimer.current) clearTimeout(pocketTimer.current); report('pocket off');
    void pocketWake.current?.release(); pocketWake.current = null;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  const pocketPress = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pocketDown = () => { flashPocketHint(); if (pocketPress.current) clearTimeout(pocketPress.current); pocketPress.current = setTimeout(exitPocket, 1200); };
  const pocketUp = () => { if (pocketPress.current) clearTimeout(pocketPress.current); };
  function resize(step: number) { const next = Math.max(50, Math.min(130, uiScale + step)); setUiScale(next); remember('lingo-ui-scale', String(next)); }
  function markMe(speaker: number, auto: boolean, rowId?: string) {
    me.current.add(speaker);
    const ws = resource.current.ws;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'me', speakers: [...me.current] }));
    stopSpeaking();   // 如果正在把你自己那句读回给你，立刻停下
    // 只改点中的那一句和还没译完的；之前已经译好的留着，免得认错时把对方的译文也藏掉。
    commitRows(prev => prev.map(row => row.id === rowId || (row.speaker === speaker && row.pending) ? { ...row, mine: true, pending: false } : row));
    setToast(auto ? '认出你的声音了，之后你说的话不再翻译。认错了就点那句旁边的「不是我」。' : '好，之后这个声音说的话不再翻译。');
    report(`me ${auto ? 'auto' : 'manual'} speaker=${speaker}`);
  }
  function notMe(row: Row) {
    if (row.speaker !== null) me.current.delete(row.speaker);
    const ws = resource.current.ws, open = ws?.readyState === WebSocket.OPEN;
    if (open) { ws!.send(JSON.stringify({ type: 'me', speakers: [...me.current] })); if (!row.zh) ws!.send(JSON.stringify({ type: 'translate', id: row.id })); }
    commitRows(prev => prev.map(r => r.id === row.id ? { ...r, mine: false, pending: open && !r.zh, error: !open && !r.zh ? '会话已结束，这一句没有翻译。' : r.error } : r));
    report('me undo');
  }
  // 「翻译 + 回复」与「只翻译」随时可切：关掉就不再请求建议，打开则立刻为当前对话补上。
  function setReplyMode(on: boolean) {
    if (on === replyOn) return;
    remember('lingo-reply', on ? 'on' : 'off'); setReplyOn(on); replyRef.current = on;
    if (!on) { if (replyTimer.current) clearTimeout(replyTimer.current); replyAbort.current?.abort(); generation.current++; setBusy(false); setReplies([]); }
    else if (demoRef.current) setReplies(demoReplies[Math.max(0, Math.min(demoIndex.current - 1, 3))]);
    else if (rowsRef.current.some(r => !r.pending && !r.error)) void makeReplies('');
  }

  const serviceReady = config.claude && config.deepgram;
  const home = !occupied && !rows.length;
  const source = mode === 'instant' ? 'multi' : language;
  const statusLabel = paused ? '已暂停' : live ? demo ? '示例演示' : '正在聆听' : status === 'connecting' ? '连接中' : status === 'stopping' ? '正在收尾' : demo ? '演示结束' : '翻译结束';
  const statusTone = live ? paused ? 'wait' : 'on' : occupied ? 'wait' : '';
  const dockNote = live ? paused ? demo ? '演示已暂停' : '麦克风已暂停' : demo ? '预设对话 · 不收音' : '麦克风正在收音' : status === 'connecting' ? `${phase || '正在连接'}…` : status === 'stopping' ? '正在翻完最后几句…' : '开始前，请先征得对方同意';

  return <div className={`app-shell${home ? ' home' : ''}${occupied ? ' busy' : ''}`}>
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="耳畔首页">
        <img className="logo-mark" src="/icon.svg?v=3" alt="" width="34" height="34"/>
        <span className="brand-text"><strong>耳畔 Lingo</strong><small>你的随身同传</small></span>
      </a>
      <nav>
        <button className="nav-item active" onClick={() => setModal(null)}><Radio size={18}/><span>实时翻译</span></button>
        <button className="nav-item" aria-label="会话记录" onClick={() => setModal('history')}><History size={18}/><span>会话记录</span>{saved.length > 0 && <small>{saved.length}</small>}</button>
        <button className="nav-item" aria-label="使用指南" onClick={() => setModal('guide')}><CircleHelp size={18}/><span>使用指南</span></button>
        <button className="nav-item" aria-label="偏好与连接" onClick={() => setModal('settings')}><Settings2 size={18}/><span>偏好与连接</span></button>
      </nav>
      <div className="sidebar-foot">
        {!standalone && <div className="pocket-card">
          <span className="pocket-icon"><Smartphone size={18}/></span>
          <strong>把世界，装进口袋</strong>
          <p>添加到手机桌面，随时开启面对面对话。</p>
          <button className="btn btn-sm" onClick={install}>安装耳畔 <ArrowUpRight size={14}/></button>
        </div>}
        <div className="private-note"><ShieldCheck size={14}/> 密钥仅存于服务端</div>
      </div>
    </aside>
    <main>
      <header className="topbar">
        <a className="mobile-brand" href="/" aria-label="耳畔首页"><img className="logo-mark" src="/icon.svg?v=3" alt="" width="34" height="34"/><strong>耳畔 <em>Lingo</em></strong></a>
        <span className="service-status"><i className={`dot ${demo && occupied ? '' : serviceReady ? 'ok' : 'warn'}`}/>{demo && occupied ? '演示模式' : serviceReady ? '真实语音服务已配置' : '演示可用 · 真实服务待配置'}</span>
        <div className="top-actions">
          <button className="tb-round mobile-only" onClick={() => setModal('history')} aria-label="查看会话记录"><History size={18}/></button>
          <button className="tb-round desktop-only" onClick={toggleTheme} aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <button className="tb-round mobile-only" onClick={() => setModal('settings')} aria-label="打开设置"><Settings2 size={18}/></button>
        </div>
      </header>
      <div className="page">
        <section className="session-toolbar">
          <div className="seg" role="group" aria-label="翻译与回复">
            <button className={replyOn ? 'active' : ''} aria-pressed={replyOn} onClick={() => setReplyMode(true)}><Sparkles size={15}/> 翻译 + 回复</button>
            <button className={replyOn ? '' : 'active'} aria-pressed={!replyOn} onClick={() => setReplyMode(false)}>只翻译</button>
          </div>
          <div className="direction">
            <label className="select-pill">
              <Globe2 size={17}/><strong>{demo && occupied ? '意英示例' : label(source)}</strong>
              {mode !== 'instant' && !occupied && <ChevronDown size={15}/>}
              <select aria-label="对方说的语言" value={source} disabled={occupied || mode === 'instant'} onChange={e => { setLanguage(e.target.value); remember('lingo-language', e.target.value); }}>
                <option value="it">意大利语</option><option value="en">英语</option><option value="multi">自动识别（优先意大利语和英语）</option>
              </select>
            </label>
            <ArrowRight size={19}/><strong>中文</strong>
          </div>
        </section>
        {error && <div role="alert" className="error-banner"><Info size={17}/><span>{error}</span><button className="icon-btn" aria-label="关闭提示" onClick={() => setError('')}><X size={16}/></button></div>}
        <section className="panel">
          {!home && <div className="panel-header">
            <span className={`status ${statusTone}`}><i/><span className="status-label">{statusLabel}</span></span>
            <span className="session-time">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</span>
            <div className="panel-actions">
              <button className={`icon-btn ${muted ? 'is-muted' : ''}`} onClick={() => setMuted(v => !v)} aria-label={muted ? '开启中文自动播报' : '静音中文自动播报'}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button>
              <button aria-label="保存对话" className="icon-btn save-action" disabled={!rows.length} onClick={save}><Download size={18}/>保存</button>
              <button aria-label="口袋模式" className="icon-btn pocket-action" onClick={() => void enterPocket()}><Lock size={17}/>口袋</button>
            </div>
          </div>}
          <div className="transcript-scroll" ref={transcript} role="log" aria-label="对话与翻译">
            {!rows.length && !interim && (occupied ? <div className="empty-state">
              <AudioLines size={34} strokeWidth={1.4}/>
              <h4>{status === 'connecting' ? `${phase || '正在连接'}…` : '我在听，你们聊。'}</h4>
              <p>对方说话后，原文和中文会出现在这里。</p>
            </div> : <div className="empty-state intro">
              <Headset/>
              <h1>{muted ? '实时看中文字幕' : '戴上耳机，听中文'}</h1>
              <p>{muted ? '已关闭自动播报，译文会显示在屏幕上。' : '手机靠近对方，中文译文会自动播报。'}{replyOn && <><br/>可选三种回复，点喇叭就能朗读。</>}</p>
              <button className="btn" onClick={startDemo}><Play size={13} fill="currentColor"/> 体验一段对话</button>
            </div>)}
            {rows.map(row => row.mine ? <article key={row.id} className="utterance mine">
              <div className="avatar">我</div>
              <div className="utterance-body">
                <div className="utterance-meta"><strong>我</strong><span>{label(row.language)}</span><i className="spacer"/><time>{row.time}</time><button className="tag-btn" onClick={() => notMe(row)}>不是我</button></div>
                <p className="source-text">{row.text}</p>
              </div>
            </article> : <article key={row.id} className={`utterance color-${row.speaker === null ? 3 : row.speaker % 4}`}>
              <div className="avatar">{row.speaker === null ? <AudioLines size={16}/> : String.fromCharCode(65 + row.speaker)}</div>
              <div className="utterance-body">
                <div className="utterance-meta">
                  <strong>{speakerName(row.speaker)}</strong>
                  <span>{label(row.language)}</span>
                  <i className="spacer"/>
                  <time>{row.time}</time>
                  {row.speaker !== null && !demo && <button className="tag-btn" onClick={() => markMe(row.speaker!, false, row.id)}>是我</button>}
                  <button className="icon-btn replay" aria-label="播放中文翻译" disabled={!row.zh || row.pending} onClick={() => speak(row.zh, 'zh', 1.05, true)}><Volume2 size={15}/></button>
                </div>
                <p className="source-text">{row.text}</p>
                <p className={`translated-text ${row.pending ? 'typing' : ''}`}>{row.zh || (row.error ? '翻译未完成' : '正在翻译…')}</p>
                {row.error && <small className="row-error">{row.error}</small>}
              </div>
            </article>)}
            {interim && <div className="interim"><AudioLines size={16}/><span>{interim}</span><i/></div>}
            {replyOn && rows.length > 0 && <section className="reply-block" aria-label="回复建议">
              <div className="reply-head">
                <Sparkles size={15} className="sparkle"/>
                <strong>{busy ? '正在想怎么回…' : replies.length ? '可以这样回' : '等对方说完，告诉你怎么回'}</strong>
                <button className={`whisper-toggle ${whisper ? 'on' : ''}`} aria-pressed={whisper} aria-label="耳语提词" title="译完后把推荐回复读到耳机里" onClick={() => setWhisperMode(!whisper)}><Ear size={14}/> 提词</button>
                {replies.length > 0 && <button className="reply-refresh" disabled={busy} onClick={() => void makeReplies(intent)}><RefreshCw size={13} className={busy ? 'spin' : ''}/> 换一组</button>}
              </div>
              {replies.length > 0 && <div className="tones" role="group" aria-label="回复语气">
                {replies.map((reply, i) => <button key={i} aria-pressed={toneIndex === i} onClick={() => {
                  const list = replyList.current;
                  if (list) list.scrollLeft = (list.children[i] as HTMLElement).offsetLeft;
                }}>{reply.tone}</button>)}
              </div>}
              {replies.length > 0 && <div className="reply-list" ref={replyList} onScroll={e => {
                const list = e.currentTarget;
                const step = (list.children[1] as HTMLElement | undefined)?.offsetLeft;
                if (step) setToneIndex(Math.round(list.scrollLeft / step));
              }}>{replies.map((reply, i) => <article className={`reply-card ${i === 0 ? 'recommended' : ''}`} key={`${reply.text}-${i}`}>
                <div className="reply-text"><small>{reply.tone}</small><h4>{reply.zh}</h4><p>{reply.text}</p></div>
                <button className="reply-speak" aria-label={`朗读${reply.tone}`} onClick={() => { if (occupied && !paused) { setPaused(true); resource.current.stream?.getAudioTracks().forEach(t => t.enabled = false); } speak(reply.text, reply.language, 0.94, true); setToast(occupied ? '正在朗读，已暂停。说完点继续。' : '正在朗读回复。'); }}><Volume2 size={18}/></button>
              </article>)}</div>}
              <form className="intent-field" onSubmit={e => { e.preventDefault(); void makeReplies(intent); }}>
                <input aria-label="你的中文回复意图" value={intent} onChange={e => setIntent(e.target.value)} maxLength={1000} placeholder="想怎么回？用中文告诉我…" enterKeyHint="send"/>
                <button type="submit" disabled={busy} aria-label="生成回复">{busy ? <RefreshCw size={16} className="spin"/> : <Send size={16}/>}</button>
              </form>
            </section>}
          </div>
        </section>
      </div>
      <section className="dock">
        {home && <div className="quick-tools">
          <button onClick={testOutput}><Headphones size={18}/>测试耳机</button>
          <button aria-pressed={!muted} onClick={() => setMuted(v => !v)}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}播报{muted ? '关' : '开'}</button>
          <button onClick={() => setModal('guide')}><CircleHelp size={18}/>怎么用</button>
        </div>}
        <div className="dock-inner">
          <div className="connection-summary">
            <span className={`connection-icon ${live ? 'connected' : ''}`}><Headphones size={19}/></span>
            <div>
              <strong>{live ? demo ? '演示体验 · 预设对话' : '随身同传已开启' : mode === 'instant' ? '语音直译 · 自动识别' : label(language) + ' → 中文'}</strong>
              <span>{dockNote}{latency !== null && live && !paused && ` · 首字 ${latency}ms`}</span>
            </div>
          </div>
          <div className="main-controls">
            {live && <button className="pause-button" onClick={togglePause} aria-label={paused ? '继续翻译' : '暂停翻译'}>{paused ? <Play size={18} fill="currentColor"/> : <Pause size={18} fill="currentColor"/>}</button>}
            <button className={`start-button ${occupied ? 'recording' : ''}`} onClick={occupied ? stop : () => void startReal()} disabled={status === 'stopping'}>{occupied ? status === 'connecting' || status === 'stopping' ? <RefreshCw size={17} className="spin"/> : <Square size={14} fill="currentColor"/> : <Mic size={18}/>} {status === 'connecting' ? '取消连接' : status === 'stopping' ? '正在完成翻译…' : occupied ? '结束翻译' : '开始实时翻译'}</button>
          </div>
        </div>
      </section>
    </main>
    {toast && <div className="toast" role="status">{toast}</div>}
    {pocket && <div className={`pocket ${pocketHint ? 'hint' : ''}`} role="dialog" aria-modal="true" aria-label="口袋模式，长按屏幕退出" onPointerDown={pocketDown} onPointerUp={pocketUp} onPointerCancel={pocketUp} onPointerLeave={pocketUp} onContextMenu={e => e.preventDefault()}><p>{statusLabel}{live && replyOn ? whisper ? ' · 提词开' : ' · 提词关' : ''}<br/>长按屏幕退出</p></div>}
    {modal && <div className="modal-backdrop" onClick={() => setModal(null)}><section className="modal" role="dialog" aria-modal="true" aria-label={modal === 'settings' ? '偏好与连接' : modal === 'history' ? '会话记录' : '使用指南'} onClick={e => e.stopPropagation()}>
      <div className="modal-header"><h2>{modal === 'settings' ? '偏好与连接' : modal === 'history' ? '会话记录' : '带上耳畔，走进世界'}</h2><button className="modal-x" aria-label="关闭弹窗" onClick={() => setModal(null)}><X size={16}/></button></div>
      {modal === 'settings' && <div className="modal-body settings-content">
        {config.authRequired && <div className="setting-section">
          <label className="token-label">访问口令<input className="input" type="password" autoComplete="off" value={token} onChange={e => { setToken(e.target.value); remember('lingo-token', e.target.value); }}/></label>
          <small>输一次就会记在这台设备上；清空即可让它忘记。借用别人的设备时，用完请清空。</small>
        </div>}
        <div className="setting-section">
          <h4>显示</h4>
          <div className="setting-row"><span>外观</span><div className="seg" role="group" aria-label="外观"><button className={theme === 'light' ? 'active' : ''} onClick={() => theme === 'dark' && toggleTheme()}>浅色</button><button className={theme === 'dark' ? 'active' : ''} onClick={() => theme === 'light' && toggleTheme()}>深色</button></div></div>
          <div className="setting-row"><span>界面大小</span><div className="stepper" role="group" aria-label="界面大小"><button aria-label="缩小界面" disabled={uiScale <= 50} onClick={() => resize(-5)}><Minus size={16}/></button><output>{uiScale}%</output><button aria-label="放大界面" disabled={uiScale >= 130} onClick={() => resize(5)}><Plus size={16}/></button></div></div>
          <small>按钮、间距和文字一起缩放，只对这台设备生效，不受浏览器默认大小影响。</small>
        </div>
        <div className="setting-section">
          <h4>收音与播放</h4>
          <label>麦克风<select className="input" value={deviceId} disabled={occupied} onChange={e => setDeviceId(e.target.value)}><option value="">跟随系统默认</option>{devices.map((d, i) => <option value={d.deviceId} key={d.deviceId}>{d.label || `麦克风 ${i + 1}`}</option>)}</select></label>
          <div className="setting-buttons">
            <button className="btn" onClick={() => void loadDevices()} disabled={occupied}>检测麦克风</button>
            <button className="btn" onClick={testOutput}>测试耳机 <Volume2 size={14}/></button>
          </div>
          <div className="setting-row"><span>耳语提词</span><div className="seg" role="group" aria-label="耳语提词"><button className={whisper ? 'active' : ''} onClick={() => setWhisperMode(true)}>开</button><button className={whisper ? '' : 'active'} onClick={() => setWhisperMode(false)}>关</button></div></div>
          <small>译文读完后，把推荐的那句回复慢速读到耳机里，照着说就行。只在「翻译 + 回复」下生效。</small>
          <small>连上蓝牙耳机后声音跟随系统输出。先点「测试耳机」确认声音来自耳机，对话时把手机靠近对方。</small>
        </div>
        {config.realtime && <div className="setting-section">
          <h4>翻译方式</h4>
          <div className="seg seg-wide" role="group" aria-label="翻译方式"><button className={mode === 'speakers' ? 'active' : ''} disabled={occupied} onClick={() => setMode('speakers')}><Users size={15}/> 多人对话</button><button className={mode === 'instant' ? 'active' : ''} disabled={occupied} onClick={() => setMode('instant')}><Zap size={15}/> 语音直译</button></div>
          <small>语音直译延迟更低，但不区分说话人。</small>
        </div>}
        {!standalone && <div className="setting-section">
          <h4>添加到桌面</h4>
          {installable ? <button className="btn btn-primary" onClick={install}><Smartphone size={15}/> 安装成应用</button> : <p className="install-tip">{installTip}</p>}
          <small>装好后从桌面图标打开，就是全屏的独立应用。</small>
        </div>}
        <div className="setting-section">
          <h4>服务</h4>
          <div className="service-row"><span>Claude · 翻译与回复</span><b className={config.claude ? 'ready' : 'todo'}>{config.claude ? '已配置' : '待配置'}</b></div>
          <div className="service-row"><span>Deepgram · 识别与语音</span><b className={config.deepgram ? 'ready' : 'todo'}>{config.deepgram ? '已配置' : '待配置'}</b></div>
          {!serviceReady && <p className="config-note">在项目目录复制 <code>.env.example</code> 为 <code>.env</code>，填写 <code>ANTHROPIC_API_KEY</code> 与 <code>DEEPGRAM_API_KEY</code>，重启服务即可。密钥请勿发送到聊天里。</p>}
        </div>
        <div className="setting-buttons setting-links">
          <button className="btn" onClick={() => setModal('guide')}><CircleHelp size={15}/> 使用指南</button>
          <button className="btn" onClick={() => setModal('history')}><History size={15}/> 会话记录</button>
        </div>
      </div>}
      {modal === 'guide' && <div className="modal-body guide-content">
        <div className="guide-intro"><span><Headphones size={26}/></span><h3>听懂世界，只需要几步。</h3><p>为面对面交流而设计，为自在表达而生。</p></div>
        {[['1', '连接耳机，测试声音', '在「偏好与连接」里点「测试耳机」。对话时把手机放在对方附近，让对方的声音能被清楚收到。'], ['2', '点「开始实时翻译」', '多人对话默认识别意大利语。开始前点顶部语言可改为英语或自动识别，选择会保存在本机。自动识别优先考虑意大利语和英语，仍可能识别出其他语言。语音直译仅支持自动识别。'], ['3', '听提词，照着说', '「翻译 + 回复」会在译文下面给出三种回法；开着「提词」时，推荐的那句会慢速读到耳机里，照着说就行。你说的话可以点「是我」标出来，之后不再翻译。只想听翻译就切到「只翻译」。'], ['4', '口袋模式', '点对话框右上角的锁，屏幕变成全黑并锁住触摸，看起来像熄屏，手机可以放在桌上或拿在手里。长按屏幕约一秒退出。应用仍需保持在前台，真正锁屏会中断收音。'], ['5', '添加到手机桌面', '在「偏好与连接」→「添加到桌面」按提示操作。使用期间保持应用在前台；锁屏和切后台可能中断收音。']].map(([n, h, p]) => <div className="guide-step" key={n}><span>{n}</span><div><h4>{h}</h4><p>{p}</p></div></div>)}
        <div className="notice"><Info size={16}/><p>真实模式会把音频发送给语音服务，文本发送给 Claude，请先取得对方同意。说话人区分靠声音聚类，短句和多人重叠时会出错。只有点保存后，对话才会留在本机；不保存原始录音。</p></div>
        <button className="btn btn-primary btn-lg" onClick={() => { setModal(null); startDemo(); }} disabled={occupied}><Play size={14} fill="currentColor"/> 先体验一段对话</button>
      </div>}
      {modal === 'history' && <div className="modal-body history-content">{saved.length ? <>
        <p>记录仅保存在当前设备，最多 20 场。清除浏览器数据会移除记录。</p>
        {saved.map((session, i) => <div className="history-row" key={`${session.at}-${i}`}>
          <span className="history-icon"><FileText size={17}/></span>
          <div><strong>{session.at}</strong><small>{session.rows.length} 条对话 · {session.rows[0]?.zh.slice(0, 30)}</small></div>
          <button className="icon-btn" aria-label="导出记录" onClick={() => exportRows(session.rows)}><Download size={17}/></button>
          <button className="icon-btn" aria-label="删除记录" onClick={() => { const next = saved.filter((_, n) => n !== i); localStorage.setItem('lingo-sessions', JSON.stringify(next)); setSaved(next); }}><X size={16}/></button>
        </div>)}
      </> : <div className="empty-state"><History size={34} strokeWidth={1.4}/><h4>把值得记住的对话，留在这里</h4><p>对话结束后点右上角的保存，即可在本机回看和导出。</p></div>}</div>}
    </section></div>}
  </div>;
}
