import { useEffect, useRef, useState } from 'react';
import { AudioLines, Headphones, Radio, History, Settings2, ArrowUpRight, ArrowRight, ChevronDown, Mic, Square, Play, Pause, Volume2, VolumeX, Sparkles, Copy, Check, X, Download, Globe2, Users, Zap, RefreshCw, Send, Smartphone, Info, ShieldCheck, FileText, CircleHelp, Moon, Sun } from 'lucide-react';
import type { Row, Reply, Config, Mode } from './types';
import { demoLines, demoReplies } from './demo';
import { acquireMicrophone, say, stopSpeaking, unlockAudio } from './audio';
import type { CloudVoice } from './audio';

const clock = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
const label = (language: string) => ({ it: '意大利语', en: '英语', zh: '中文', auto: '自动识别' }[language] || language);
const initialConfig: Config = { claude: false, deepgram: false, realtime: false, tts: false, authRequired: false };
const stored = (key: string) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
// Deepgram Flux TTS 的中文声音（文档标注为 Early Access）。
const zhVoices: [string, string][] = [['flux-lijuan-zh', '丽娟 · 女声 · 清晰悦耳'], ['flux-zhen-zh', '珍 · 女声 · 清晰礼貌'], ['flux-shufen-zh', '淑芬 · 女声 · 平静礼貌'], ['flux-wenjing-zh', '文静 · 女声 · 温暖气声'], ['flux-haoran-zh', '浩然 · 男声 · 清晰沉稳'], ['flux-jie-zh', '杰 · 男声 · 礼貌温暖'], ['flux-jian-zh', '健 · 男声 · 自信专业'], ['flux-wenbo-zh', '文博 · 男声 · 耐心沉稳'], ['flux-bo-zh', '波 · 男声 · 随和温暖'], ['flux-yawen-zh', '雅雯 · 女声 · 台湾国语'], ['flux-chiaying-zh', '佳颖 · 女声 · 台湾国语'], ['flux-yuting-zh', '雨婷 · 女声 · 台湾国语'], ['flux-kuanyu-zh', '冠宇 · 男声 · 台湾国语'], ['flux-manlok-zh', '文乐 · 男声 · 粤语']];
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
  const [language, setLanguage] = useState('multi');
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
  const [names, setNames] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(-1);
  const [saved, setSaved] = useState<{ at: string; rows: Row[] }[]>(() => { try { return JSON.parse(localStorage.getItem('lingo-sessions') || '[]'); } catch { return []; } });
  const [installable, setInstallable] = useState<any>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const [pane, setPane] = useState<'talk' | 'reply'>('talk');
  const [fresh, setFresh] = useState(false);
  const [voiceMode, setVoiceMode] = useState<'cloud' | 'system'>(() => stored('lingo-voice-mode') === 'system' ? 'system' : 'cloud');
  const [zhVoice, setZhVoice] = useState(() => zhVoices.some(([id]) => id === stored('lingo-voice-zh')) ? stored('lingo-voice-zh') : zhVoices[0][0]);
  const resource = useRef<Resources>({});
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const muteRef = useRef(muted); muteRef.current = muted;
  const demoRef = useRef(demo); demoRef.current = demo;
  const demoIndex = useRef(0);
  // 配了 Deepgram Key 且选了「自然语音」时走云端；演示模式始终用系统语音，不调用付费 API。
  const cloudVoice = useRef<CloudVoice | null>(null); cloudVoice.current = config.tts && voiceMode === 'cloud' ? { token, voice: zhVoice } : null;
  const speak = (text: string, language: string, rate: number, replace = false, local = demoRef.current) => say(text, language, rate, setError, replace, local ? null : cloudVoice.current);
  const replyAbort = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const live = status === 'live';
  const occupied = status !== 'idle';
  const people = [...new Set(rows.filter(r => r.speaker !== null).map(r => r.speaker!))];
  const speakerName = (id: number | null) => id === null ? '未分配说话人' : names[id] || `说话人 ${String.fromCharCode(65 + id)}`;
  function commitRows(update: (previous: Row[]) => Row[]) { const next = update(rowsRef.current); rowsRef.current = next; setRows(next); }

  useEffect(() => {
    fetch('/api/config').then(r => r.json()).then(setConfig).catch(() => setError('无法连接本地服务，请确认服务已启动。'));
    const handler = (e: Event) => { e.preventDefault(); setInstallable(e); };
    window.addEventListener('beforeinstallprompt', handler);
    const visible = () => { if (document.visibilityState === 'visible' && resource.current.stream) void requestWake(); };
    document.addEventListener('visibilitychange', visible);
    return () => { window.removeEventListener('beforeinstallprompt', handler); document.removeEventListener('visibilitychange', visible); cleanup(); replyAbort.current?.abort(); if (replyTimer.current) clearTimeout(replyTimer.current); };
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#000000' : '#f5f5f7'); }, [theme]);
  useEffect(() => { if (status !== 'idle' && !rowsRef.current.length) { setPane('talk'); setFresh(false); } }, [status]);
  useEffect(() => { if (replies.length && pane === 'talk') setFresh(true); }, [replies]);
  useEffect(() => { if (!live || paused) return; const t = setInterval(() => setSeconds(s => s + 1), 1000); return () => clearInterval(t); }, [live, paused]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 3500); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => { transcript.current?.scrollTo({ top: transcript.current.scrollHeight, behavior: 'smooth' }); }, [rows, interim]);
  useEffect(() => { if (muted) stopSpeaking(); if (resource.current.audio) resource.current.audio.muted = muted; }, [muted]);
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
          else { setReplies(demoReplies[i]); if (!muteRef.current) say(line.zh, 'zh', 1.05, setError); resource.current.timer = setTimeout(tick, 4200); }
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
    cleanup(); replyAbort.current?.abort(); generation.current++; setBusy(false); setRows([]); setReplies([]); setNames({}); setSeconds(0); setLatency(null); setError(''); setPaused(false); setDemo(true); demoIndex.current = 0; setStatus('live');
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
    const context = contextRows.filter(r => !r.pending && !r.error).slice(-12).map(({ speaker, text, zh }) => ({ speaker, text, zh }));
    if (!context.length) { setToast('先听一段对话，再生成回复。'); return; }
    replyAbort.current?.abort(); const controller = new AbortController(); replyAbort.current = controller; const current = ++generation.current; setBusy(true); setReplies([]);
    try { const data = await request('/api/replies', { context, intent: customIntent }, controller.signal); if (generation.current === current) setReplies(data.replies); }
    catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (generation.current === current) setBusy(false); }
  }
  async function startReal() {
    if (config.authRequired && !token.trim()) { setModal('settings'); setError('这是线上版本，请先在下方输入服务器访问口令。'); return; }
    if ((mode === 'speakers' && (!config.claude || !config.deepgram)) || (mode === 'instant' && !config.realtime)) { setModal('settings'); setError(mode === 'speakers' ? '真实多人翻译需要配置 Claude 和 Deepgram。请按下方配置说明填写服务器 .env。' : '语音直译需要 OpenAI API Key。你现有的 Claude Key 可用于多人模式。'); return; }
    cleanup(); if (cloudVoice.current) unlockAudio(); replyAbort.current?.abort(); generation.current++; setBusy(false); setRows([]); setReplies([]); setNames({}); setSeconds(0); setLatency(null); setDemo(false); setPaused(false); setError(''); setStatus('connecting');
    const r: Resources = {}; resource.current = r;
    try {
      r.stream = await acquireMicrophone(deviceId);
      if (r.cancelled) { r.stream.getTracks().forEach(t => t.stop()); return; }
      r.stream.getAudioTracks()[0].onended = () => { if (!r.cancelled && resource.current === r) { setError('麦克风已断开，请重新连接设备并开始。'); finish(); } };
      await requestWake();
      if (mode === 'instant') { await startInstant(r); return; }
      r.audioContext = new AudioContext(); await r.audioContext.resume();
      await r.audioContext.audioWorklet.addModule('/pcm-worklet.js');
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
        if (msg.type === 'ready') { clearTimeout(r.timer); source.connect(r.node!); setStatus('live'); }
        if (msg.type === 'interim') setInterim(msg.text);
        if (msg.type === 'utterance') commitRows(prev => [...prev, { ...msg, zh: '', time: clock(), pending: true }]);
        if (msg.type === 'translation_delta') { commitRows(prev => prev.map(row => row.id === msg.id ? { ...row, zh: row.zh + msg.delta } : row)); if (msg.latency !== undefined) setLatency(msg.latency); }
        if (msg.type === 'translation_done') {
          const next = rowsRef.current.map(row => row.id === msg.id ? { ...row, zh: msg.zh, pending: false } : row);
          rowsRef.current = next; setRows(next);
          if (!muteRef.current) speak(msg.zh, 'zh', 1.08);
          if (replyTimer.current) clearTimeout(replyTimer.current);
          replyTimer.current = setTimeout(() => void makeReplies('', next), 700);
        }
        if (msg.type === 'translation_error') { commitRows(prev => prev.map(row => row.id === msg.id ? { ...row, pending: false, error: msg.error } : row)); setError(msg.error); }
        if (msg.type === 'error') setError(msg.error);
        if (msg.type === 'ended') finish();
      };
      r.ws.onerror = () => setError('实时连接失败，请检查网络和服务状态。');
      r.ws.onclose = () => { if (resource.current === r) finish(); };
    } catch (e) { if (!r.cancelled) { setError((e as Error).message || '无法打开麦克风，请检查权限。'); finish(); } }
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
      if (!r.cancelled && config.claude) void makeReplies('', next);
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
  function exportRows(data = rows) { const blob = new Blob([data.map(r => `${speakerName(r.speaker)} · ${r.time}\n${r.text}\n${r.zh}${r.error ? '\n翻译失败：' + r.error : ''}\n`).join('\n')], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `耳畔-对话-${new Date().toISOString().slice(0, 10)}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  function toggleTheme() { const next = theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('lingo-theme', next); } catch { /* private mode */ } setTheme(next); }
  async function install() { if (installable) { await installable.prompt(); setInstallable(null); } else { setModal('guide'); } }
  async function copy(reply: Reply, i: number) { try { await navigator.clipboard.writeText(reply.text); setCopied(i); setTimeout(() => setCopied(-1), 2000); } catch { setError('复制失败，请长按文字手动复制。'); } }

  const showIntro = !occupied && !rows.length;
  const serviceReady = config.claude && config.deepgram;
  const statusLabel = demo ? '示例演示' : live ? paused ? '已暂停' : '正在聆听' : status === 'connecting' ? '正在连接' : status === 'stopping' ? '正在收尾' : '准备就绪';
  const statusTone = live ? paused ? 'wait' : 'on' : occupied ? 'wait' : '';

  return <div className={`app-shell${showIntro ? '' : ' in-session'}${occupied ? ' busy' : ''}`}>
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="耳畔首页">
        <span className="logo-mark"><AudioLines size={18}/></span>
        <span className="brand-text"><strong>耳畔 Lingo</strong><small>你的随身同传</small></span>
      </a>
      <nav>
        <button className="nav-item active" onClick={() => setModal(null)}><Radio size={18}/><span>实时翻译</span></button>
        <button className="nav-item" onClick={() => setModal('history')}><History size={18}/><span>会话记录</span>{saved.length > 0 && <small>{saved.length}</small>}</button>
        <button className="nav-item" onClick={() => setModal('guide')}><CircleHelp size={18}/><span>使用指南</span></button>
        <button className="nav-item" onClick={() => setModal('settings')}><Settings2 size={18}/><span>偏好与连接</span></button>
      </nav>
      <div className="sidebar-foot">
        <div className="pocket-card">
          <span className="pocket-icon"><Smartphone size={18}/></span>
          <strong>把世界，装进口袋</strong>
          <p>添加到手机桌面，随时开启面对面对话。</p>
          <button className="btn btn-sm" onClick={install}>安装耳畔 <ArrowUpRight size={14}/></button>
        </div>
        <div className="private-note"><ShieldCheck size={14}/> 密钥仅存于服务端</div>
      </div>
    </aside>
    <main>
      <header className="topbar">
        <a className="mobile-brand" href="/" aria-label="耳畔首页"><span className="logo-mark"><AudioLines size={17}/></span><strong>耳畔</strong></a>
        <span className="service-status"><i className={`dot ${demo ? '' : serviceReady ? 'ok' : 'warn'}`}/>{demo ? '演示模式' : serviceReady ? '真实语音服务已配置' : '演示可用 · 真实服务待配置'}</span>
        <div className="top-actions">
          <button className="tb-round mobile-only" onClick={() => setModal('history')} aria-label="查看会话记录"><History size={18}/></button>
          <button className="tb-round mobile-only" onClick={() => setModal('guide')} aria-label="查看使用指南"><CircleHelp size={18}/></button>
          <button className="tb-round" onClick={toggleTheme} aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}>{theme === 'dark' ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <button className="tb-round mobile-only" onClick={() => setModal('settings')} aria-label="打开设置"><Settings2 size={18}/></button>
        </div>
      </header>
      <div className="page">
        <section className="welcome">
          <div><h1>听见世界，<span>自在回应。</span></h1><p>不止听懂每一句，更从容地说出下一句。</p></div>
          <button className="btn demo-button" onClick={startDemo} disabled={occupied}><Play size={13} fill="currentColor"/> 体验一段对话</button>
        </section>
        {showIntro && <section className="hero-card">
          <div className="hero-copy">
            <span className="hero-label"><Headphones size={14}/> 你的私人 AI 同声传译</span>
            <h2>戴上耳机，让对话自然发生。</h2>
            <p>英语、意大利语 → 中文 · 实时听译 · 多人区分 · 智能回复</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="bubble bubble-src"><span>IT</span>Piacere di conoscerti!</div>
            <div className="bubble bubble-zh"><span>中</span>很高兴认识你！</div>
          </div>
        </section>}
        <section className="session-toolbar">
          <div className="seg" role="group" aria-label="翻译模式">
            <button className={mode === 'speakers' ? 'active' : ''} disabled={occupied} onClick={() => setMode('speakers')}><Users size={15}/> 多人对话</button>
            <button className={mode === 'instant' ? 'active' : ''} disabled={occupied} onClick={() => setMode('instant')}><Zap size={15}/> 语音直译</button>
          </div>
          <div className="language-pair">
            <label className="select-pill"><Globe2 size={15}/><select aria-label="源语言" value={language} disabled={occupied || mode === 'instant'} onChange={e => setLanguage(e.target.value)}><option value="multi">自动 · 英语 / 意大利语</option><option value="en">英语</option><option value="it">意大利语</option></select><ChevronDown size={13}/></label>
            <ArrowRight size={15}/>
            <strong>中文</strong>
          </div>
          <button className="btn device-button" onClick={() => setModal('settings')} aria-label="设备与声音"><Headphones size={15}/><span>设备与声音</span></button>
        </section>
        {error && <div role="alert" className="error-banner"><Info size={17}/><span>{error}</span><button className="icon-btn" aria-label="关闭提示" onClick={() => setError('')}><X size={16}/></button></div>}
        <div className="seg pane-tabs" role="tablist" aria-label="面板切换">
          <button role="tab" aria-selected={pane === 'talk'} className={pane === 'talk' ? 'active' : ''} onClick={() => setPane('talk')}>对话{rows.length > 0 && <small>{rows.length}</small>}</button>
          <button role="tab" aria-selected={pane === 'reply'} className={pane === 'reply' ? 'active' : ''} onClick={() => { setPane('reply'); setFresh(false); }}>回复建议{fresh && <i className="fresh-dot" aria-label="有新建议"/>}</button>
        </div>
        <div className={`conversation-grid show-${pane}`}>
          <section className="panel transcript-panel">
            <div className="panel-header">
              <h3>实时对话</h3>
              <span className={`status ${statusTone}`}><i/><span className="status-label">{statusLabel}</span></span>
              <div className="panel-actions">
                <span className="session-time">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</span>
                <button aria-label="保存对话" className="icon-btn" onClick={save}><Download size={17}/></button>
              </div>
            </div>
            <div className="speaker-strip">
              <div className="speaker-chips">{people.length ? people.map(id => <button key={id} className={`speaker-chip color-${id % 4}`} onClick={() => { const name = window.prompt('给这位说话人起个名字（仅当前会话）', speakerName(id)); if (name?.trim()) setNames(n => ({ ...n, [id]: name.trim().slice(0, 18) })); }} title="点击修改名字"><span>{String.fromCharCode(65 + id)}</span>{speakerName(id)}</button>) : <span className="speaker-placeholder"><Users size={14}/> {mode === 'instant' ? '直译优先 · 无说话人标签' : '聆听后自动区分说话人'}</span>}</div>
              <span className="subtle">{rows.length} 条</span>
            </div>
            <div className="transcript-scroll" ref={transcript} role="log" aria-label="对话与翻译">
              {!rows.length && !interim && <div className="empty-state">
                <AudioLines size={34} strokeWidth={1.4}/>
                <h4>{status === 'connecting' ? '正在连接你的世界…' : live ? '我在听，你们聊。' : '下一段对话，从这里开始'}</h4>
                <p>{live ? '对方说话后，原文和中文会出现在这里。' : '点击下方开始翻译，或先听一段示例。'}</p>
                {!live && <button className="btn btn-ghost" onClick={startDemo}>试试意大利餐厅对话 <ArrowRight size={14}/></button>}
              </div>}
              {rows.map(row => <article key={row.id} className={`utterance color-${row.speaker === null ? 3 : row.speaker % 4}`}>
                <div className="avatar">{row.speaker === null ? <AudioLines size={16}/> : String.fromCharCode(65 + row.speaker)}</div>
                <div className="utterance-body">
                  <div className="utterance-meta"><strong>{speakerName(row.speaker)}</strong><span>{label(row.language)}</span><time>{row.time}</time></div>
                  <p className="source-text">{row.text}</p>
                  <p className={`translated-text ${row.pending ? 'typing' : ''}`}>{row.zh || (row.error ? '翻译未完成' : '正在翻译…')}</p>
                  {row.error && <small className="row-error">{row.error}</small>}
                  <button className="inline-play" aria-label="播放中文翻译" disabled={!row.zh || row.pending} onClick={() => speak(row.zh, 'zh', 1.05, true)}><Volume2 size={14}/> 中文播报</button>
                </div>
              </article>)}
              {interim && <div className="interim"><AudioLines size={16}/><span>{interim}</span><i/></div>}
            </div>
            <div className="capture-bar">
              <div className={`mini-wave ${live && !paused ? 'animated' : ''}`}>{Array.from({ length: 16 }, (_, i) => <i key={i} style={{ height: `${5 + (Math.sin(i * 2.3) ** 2) * 13}px`, animationDelay: `${i * 50}ms` }}/>)}</div>
              <span>{live ? paused ? '麦克风已暂停' : demo ? '正在播放预设对话' : '麦克风正在收音' : '准备好，随时开始'}</span>
              {latency !== null && <small className="latency">首字 {latency}ms</small>}
              <button className={`icon-btn ${muted ? 'is-muted' : ''}`} onClick={() => setMuted(v => !v)} aria-label={muted ? '开启中文自动播报' : '静音中文自动播报'}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button>
            </div>
          </section>
          <section className="panel assistant-panel">
            <div className="panel-header">
              <h3><Sparkles size={17} className="sparkle"/> 这句，可以这样回</h3>
              <span className="ai-badge">AI 灵感</span>
            </div>
            <div className="assistant-body">
              <div className="assistant-caption">{busy ? '正在结合上下文思考…' : replies.length ? '结合刚刚的对话，为你准备' : '听懂之后，也帮你把话说好'}</div>
              {replies.length ? replies.map((reply, i) => <article className={`reply-card ${i === 0 ? 'recommended' : ''}`} key={`${reply.text}-${i}`}>
                <div className="reply-heading"><span>{reply.tone}</span>{i === 0 && <small>推荐</small>}</div>
                <h4>{reply.zh}</h4>
                <p>{reply.text}</p>
                <div className="reply-actions">
                  <span>{label(reply.language)}</span>
                  <button className="icon-btn" onClick={() => copy(reply, i)} aria-label={`复制${reply.tone}`}>{copied === i ? <Check size={16}/> : <Copy size={16}/>}</button>
                  <button className="btn btn-sm speak-reply" onClick={() => { if (occupied && !paused) { setPaused(true); resource.current.stream?.getAudioTracks().forEach(t => t.enabled = false); } speak(reply.text, reply.language, 0.94, true); setToast('正在朗读回复；收音已暂停，听完后可继续。'); }}><Volume2 size={14}/> 帮我说</button>
                </div>
              </article>) : <div className={`empty-state ${busy ? 'thinking' : ''}`}>
                <Sparkles size={34} strokeWidth={1.4}/>
                <h4>{busy ? '让回应更自然一点…' : '你的下一句，我来准备'}</h4>
                <p>{busy ? '回复建议不会阻塞实时翻译。' : '对方说完后，这里会出现三种回复。\n你也可以输入自己的中文想法。'}</p>
              </div>}
            </div>
            <form className="intent-box" onSubmit={e => { e.preventDefault(); void makeReplies(intent); }}>
              <div className="intent-field">
                <input aria-label="你的中文回复意图" value={intent} onChange={e => setIntent(e.target.value)} maxLength={1000} placeholder="想怎么回？用中文告诉我…" enterKeyHint="send"/>
                <button type="submit" disabled={busy || !rows.length} aria-label="生成回复">{busy ? <RefreshCw size={16} className="spin"/> : <Send size={16}/>}</button>
              </div>
              <small><ShieldCheck size={13}/> 建议仅供参考，表达由你决定。<button type="button" disabled={busy || !rows.length} onClick={() => void makeReplies(intent)}><RefreshCw size={13}/> 换一组</button></small>
            </form>
          </section>
        </div>
      </div>
      <section className="dock">
        <div className="dock-inner">
          <div className="connection-summary">
            <span className={`connection-icon ${live ? 'connected' : ''}`}><Headphones size={19}/></span>
            <div>
              <strong>{demo ? '演示体验 · 预设对话' : live ? '随身同传已开启' : '耳机就绪，即可出发'}</strong>
              <span>{demo ? '示例文本与人物标签，不调用付费 API' : mode === 'speakers' ? '手机收音 · 耳机聆听 · Claude 智能回复' : 'WebRTC 语音直译 · 优先低延迟'}</span>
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
    {modal && <div className="modal-backdrop" onClick={() => setModal(null)}><section className="modal" role="dialog" aria-modal="true" aria-label={modal === 'settings' ? '偏好与连接' : modal === 'history' ? '会话记录' : '使用指南'} onClick={e => e.stopPropagation()}>
      <div className="modal-header"><h2>{modal === 'settings' ? '偏好与连接' : modal === 'history' ? '会话记录' : '带上耳畔，走进世界'}</h2><button className="modal-x" aria-label="关闭弹窗" onClick={() => setModal(null)}><X size={16}/></button></div>
      {modal === 'settings' && <div className="modal-body settings-content">
        <p>华为安卓手机连接蓝牙耳机后，声音会跟随系统媒体输出。网页无法保证分别指定手机收音和蓝牙播放。</p>
        <div className="setting-section">
          <h4><Headphones size={16}/> 收音与播放</h4>
          <label>输入设备<select className="input" value={deviceId} disabled={occupied} onChange={e => setDeviceId(e.target.value)}><option value="">跟随系统默认麦克风</option>{devices.map((d, i) => <option value={d.deviceId} key={d.deviceId}>{d.label || `麦克风 ${i + 1}`}</option>)}</select></label>
          <div className="setting-buttons">
            <button className="btn" onClick={() => void loadDevices()} disabled={occupied}>检测麦克风</button>
            <button className="btn" onClick={() => { speak('你好，我是耳畔。现在你可以听见中文翻译了。', 'zh', 1, true, false); void resource.current.audio?.play().catch(() => {}); }}>测试耳机 <Volume2 size={14}/></button>
          </div>
          <div className="setting-row"><span>播报声音</span><div className="seg" role="group" aria-label="播报声音"><button className={config.tts && voiceMode === 'cloud' ? 'active' : ''} disabled={!config.tts} onClick={() => { setVoiceMode('cloud'); remember('lingo-voice-mode', 'cloud'); }}>自然语音</button><button className={!config.tts || voiceMode === 'system' ? 'active' : ''} onClick={() => { stopSpeaking(); setVoiceMode('system'); remember('lingo-voice-mode', 'system'); }}>系统语音</button></div></div>
          {config.tts && voiceMode === 'cloud' && <label>中文声音<select className="input" value={zhVoice} onChange={e => { setZhVoice(e.target.value); remember('lingo-voice-zh', e.target.value); }}>{zhVoices.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>}
          <small>{config.tts ? '自然语音由 Deepgram 合成，按字符计费；换声音后点「测试耳机」试听。出错时自动退回系统语音。演示模式始终使用系统语音。' : '配置 Deepgram Key 后可使用更自然的云端语音；现在用的是系统语音，音质取决于系统语言包。'}建议手机靠近对方，测试声音确认来自耳机后，再开始对话。</small>
        </div>
        <div className="setting-section">
          <h4><Zap size={16}/> 服务连接</h4>
          <div className="service-row"><span>Claude · 翻译与建议</span><b className={config.claude ? 'ready' : 'todo'}>{config.claude ? '已配置' : '待配置'}</b></div>
          <div className="service-row"><span>Deepgram · 识别、多人区分与自然语音</span><b className={config.deepgram ? 'ready' : 'todo'}>{config.deepgram ? '已配置' : '待配置'}</b></div>
          <div className="service-row"><span>OpenAI · 可选语音直译</span><b className={config.realtime ? 'ready' : ''}>{config.realtime ? '已配置' : '未启用'}</b></div>
          <p className="config-note">在项目目录复制 <code>.env.example</code> 为 <code>.env</code>，填写 <code>ANTHROPIC_API_KEY</code> 与 <code>DEEPGRAM_API_KEY</code>，重启服务即可。Claude 网关可通过 <code>ANTHROPIC_BASE_URL</code> 和 <code>CLAUDE_MODEL</code> 配置。密钥请勿发送到聊天里。</p>
        </div>
        {config.authRequired && <label className="token-label">服务器访问口令<input className="input" type="password" autoComplete="off" value={token} onChange={e => { setToken(e.target.value); remember('lingo-token', e.target.value); }}/><small>口令会记在这台设备的浏览器里，下次打开不用再输；清空输入框即可让这台设备忘记。借用别人的设备时，用完请清空。</small></label>}
        <div className="notice"><Info size={16}/><p>多人区分是会话内声学聚类，编号可能修正；短句、远场和多人重叠时会出错。它不验证真实身份，也不保证跨会话认出同一个人。</p></div>
      </div>}
      {modal === 'guide' && <div className="modal-body guide-content">
        <div className="guide-intro"><span><Headphones size={26}/></span><h3>听懂世界，只需要几步。</h3><p>为面对面交流而设计，为自在表达而生。</p></div>
        {[['1', '连接耳机，测试声音', '在“设备与声音”中测试中文播放。尽量把手机放在对方附近，让别人声音也能清晰被收录。'], ['2', '选择多人模式，开始聆听', '英语和意大利语可自动切换。不同说话人会分配不同颜色，点击名字可以重命名。'], ['3', '看建议，用自己的方式回应', '选择自然、礼貌或简短回复，也可输入中文想法。“帮我说”会暂停收音，避免把播报又识别进去。'], ['4', '安装到手机桌面', '正式部署到 HTTPS 后，在安卓 Chrome 右上角菜单中选择“安装应用”或“添加到主屏幕”。使用期间保持应用在前台；锁屏和切后台可能中断收音。']].map(([n, h, p]) => <div className="guide-step" key={n}><span>{n}</span><div><h4>{h}</h4><p>{p}</p></div></div>)}
        <div className="notice"><Info size={16}/><p>开始真实模式会把音频发送给语音服务，文本发送给 Claude。请先取得参与者同意。只有点击保存后，对话才会留在本机；不保存原始录音。</p></div>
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
      </> : <div className="empty-state"><History size={34} strokeWidth={1.4}/><h4>把值得记住的对话，留在这里</h4><p>对话结束后点击保存，即可在本机回看和导出。</p></div>}</div>}
    </section></div>}
  </div>;
}
