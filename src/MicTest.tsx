import { useEffect, useRef, useState } from 'react';

// 双麦克风测试：同时打开所有麦克风（手机自带、蓝牙耳机等），显示各自的电平，
// 并比较波形，判断它们是各自独立的两路，还是系统把两路指到了同一个麦克风。
type Line = { id: string; label: string; state: 'live' | 'ended' | 'failed'; note: string; level: number; peak: number };
// value：波形相似度；spread：两路音量差（dB）在测试期间变化了多少；count：有效比较次数。
type Pair = { a: number; b: number; value: number; spread: number; count: number };

const WINDOW = 2048, LAG = 256;
// 把音量（均方根）换算成 0–1 的条长：-60dB 为空，-10dB 为满。
const toBar = (rms: number) => Math.max(0, Math.min(1, (20 * Math.log10(rms || 1e-6) + 60) / 50));
const rmsOf = (buf: Float32Array) => { let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]; return Math.sqrt(sum / buf.length); };
// 两段波形在 ±LAG 个采样的错位范围内的最大归一化相关：同一个麦克风接近 1，两个不同的麦克风明显更低。
function similarity(x: Float32Array, y: Float32Array) {
  const from = LAG, to = WINDOW - LAG;
  let ex = 0; for (let i = from; i < to; i++) ex += x[i] * x[i];
  let best = 0;
  for (let lag = -LAG; lag <= LAG; lag += 2) {
    let dot = 0, ey = 0;
    for (let i = from; i < to; i++) { const v = y[i + lag]; dot += x[i] * v; ey += v * v; }
    if (ex > 0 && ey > 0) best = Math.max(best, Math.abs(dot) / Math.sqrt(ex * ey));
  }
  return best;
}

export default function MicTest({ disabled }: { disabled: boolean }) {
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [message, setMessage] = useState('');
  const stopRef = useRef<() => void>(() => {});
  useEffect(() => () => stopRef.current(), []);

  async function start() {
    setMessage(''); setLines([]); setPairs([]); setRunning(true);
    const streams: MediaStream[] = []; let context: AudioContext | undefined, timer: ReturnType<typeof setInterval> | undefined, cancelled = false;
    stopRef.current = () => {
      cancelled = true; clearInterval(timer); streams.forEach(s => s.getTracks().forEach(t => t.stop()));
      if (context && context.state !== 'closed') void context.close();
      stopRef.current = () => {}; setRunning(false);
    };
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('需要通过 HTTPS 打开才能使用麦克风。');
      // 先申请一次权限，否则读不到麦克风的名称。
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop());
      const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
      const real = all.filter(d => d.deviceId !== 'default' && d.deviceId !== 'communications');   // 这两个只是别名，不是单独的麦克风
      const inputs = (real.length ? real : all).slice(0, 4);
      context = new AudioContext(); await context.resume();
      const taps: { analyser: AnalyserNode; buf: Float32Array<ArrayBuffer>; index: number }[] = [];
      const next: Line[] = [];
      for (const device of inputs) {
        const index = next.length;
        const line: Line = { id: device.deviceId || String(index), label: device.label || `麦克风 ${index + 1}`, state: 'failed', note: '', level: 0, peak: 0 };
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: device.deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
          if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
          streams.push(stream);
          const track = stream.getAudioTracks()[0], rate = track.getSettings().sampleRate;
          line.state = 'live';
          line.note = [rate ? `${rate} Hz` : '', track.label && track.label !== line.label ? `系统实际给的是：${track.label}` : ''].filter(Boolean).join(' · ');
          track.onended = () => setLines(prev => prev.map((l, i) => i === index ? { ...l, state: 'ended' } : l));
          const analyser = context.createAnalyser(); analyser.fftSize = WINDOW;
          context.createMediaStreamSource(stream).connect(analyser);
          taps.push({ analyser, buf: new Float32Array(WINDOW), index });
        } catch (e) {
          const error = e as Error;
          line.note = error.name === 'NotReadableError' ? '被占用，或系统不允许同时打开' : error.name === 'OverconstrainedError' ? '系统找不到这个麦克风' : error.message || error.name;
        }
        next.push(line); setLines([...next]);
      }
      if (cancelled) return;
      const peaks = next.map(() => 0), scores = new Map<string, { value: number; low: number; high: number; count: number }>();
      timer = setInterval(() => {
        const levels = next.map(() => 0);
        for (const tap of taps) { tap.analyser.getFloatTimeDomainData(tap.buf); const rms = rmsOf(tap.buf); levels[tap.index] = rms; peaks[tap.index] = Math.max(peaks[tap.index], rms); }
        for (let i = 0; i < taps.length; i++) for (let j = i + 1; j < taps.length; j++) {
          const a = taps[i], b = taps[j];
          if (levels[a.index] < 0.004 || levels[b.index] < 0.004) continue;   // 两路都有声音时才比较
          const key = `${a.index}-${b.index}`, value = similarity(a.buf, b.buf), gap = 20 * Math.log10(levels[a.index] / levels[b.index]), before = scores.get(key);
          scores.set(key, before ? { value: before.value * 0.85 + value * 0.15, low: Math.min(before.low, gap), high: Math.max(before.high, gap), count: before.count + 1 } : { value, low: gap, high: gap, count: 1 });
        }
        setLines(prev => prev.map((l, i) => ({ ...l, level: toBar(levels[i]), peak: toBar(peaks[i]) })));
        setPairs([...scores].map(([key, score]) => { const [a, b] = key.split('-').map(Number); return { a, b, value: score.value, spread: score.high - score.low, count: score.count }; }));
      }, 90);
    } catch (e) { setMessage((e as Error).name === 'NotAllowedError' ? '没有麦克风权限，请在浏览器里允许后重试。' : (e as Error).message || '无法打开麦克风。'); stopRef.current(); }
  }

  const live = lines.filter(l => l.state === 'live');
  const settled = pairs.filter(p => p.count >= 15);   // 攒够一秒多的有效比较再下结论
  const verdict = !running || !lines.length ? ''
    : lines.length < 2 ? '只找到一个麦克风。请先连上蓝牙耳机，再重新测试。'
    : live.length < 2 ? '系统没有让两路同时打开：这台设备在浏览器里不能同时用两个麦克风。'
    // 同一个麦克风被当成两路时：波形几乎一样，而且不管声音从哪来，两路的音量差都不变。
    // 真正独立的两路：你靠近耳机说话和靠近手机说话时，音量差会明显变化。
    : settled.some(p => p.value > 0.9 && p.spread < 3) ? '有两路的波形和音量始终一样，说明实际只有一个麦克风在收音，系统把它们指到了同一个。'
    : settled.some(p => p.spread >= 6 || p.value < 0.6) ? '两路是各自独立的声音，这台手机可以同时用两个麦克风收音。'
    : '都已打开，还不能下结论。请先贴近耳机说一句，再贴近手机说一句：如果两条电平一强一弱地交替，就是独立的两路。';

  return <div className="setting-section">
    <h4>双麦克风测试</h4>
    <small>先连上蓝牙耳机。测试会同时打开所有麦克风，看这台手机能不能一边用耳机收你的声音，一边用手机收对方的声音。</small>
    <div className="setting-buttons"><button className="btn" onClick={() => running ? stopRef.current() : void start()} disabled={disabled && !running}>{running ? '结束测试' : '开始测试'}</button></div>
    {message && <p className="mic-verdict">{message}</p>}
    {lines.map((line, i) => <div className="mic-line" key={`${line.id}-${i}`}>
      <div className="mic-head"><strong>{line.label}</strong><b className={line.state === 'live' ? 'ready' : 'todo'}>{line.state === 'live' ? '已打开' : line.state === 'ended' ? '被系统断开' : '打不开'}</b></div>
      <div className="mic-meter" role="meter" aria-label={`${line.label} 的音量`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(line.level * 100)}><i style={{ width: `${line.level * 100}%` }}/><u style={{ left: `${line.peak * 100}%` }}/></div>
      {line.note && <small>{line.note}</small>}
    </div>)}
    {pairs.map(pair => <p className="mic-pair" key={`${pair.a}-${pair.b}`}>「{lines[pair.a]?.label}」与「{lines[pair.b]?.label}」：波形相似度 {Math.round(pair.value * 100)}%，音量差变化 {pair.spread.toFixed(1)} dB</p>)}
    {verdict && <p className="mic-verdict">{verdict}</p>}
    {running && lines.length > 0 && <small>测试进行时点上面的「测试耳机」：如果播报听起来像电话里的声音，说明开着耳机麦克风时，耳机的播放音质会下降。</small>}
  </div>;
}
