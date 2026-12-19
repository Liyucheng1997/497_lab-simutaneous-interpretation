export function recognitionParams(language, rate) {
  const source = ['multi', 'it', 'en'].includes(language) ? language : 'it';
  const params = new URLSearchParams({ model: 'nova-3', language: source, diarize_model: 'latest', smart_format: 'true', interim_results: 'true', endpointing: '300', encoding: 'linear16', sample_rate: String(rate), channels: '1' });
  // Nova-3 对每种偏好语言需要独立的参数。提示只影响概率，不限制识别范围。
  if (source === 'multi') {
    params.append('language_hint', 'it');
    params.append('language_hint', 'en');
  }
  return params;
}

export function speakerSegments(words = [], fallback = '') {
  if (!words.length) return fallback ? [{ speaker: null, text: fallback, language: 'auto' }] : [];
  const segments = [];
  let votes, maxVotes;
  for (const word of words) {
    const speaker = Number.isInteger(word.speaker) ? word.speaker : null;
    let last = segments.at(-1);
    if (!last || last.speaker !== speaker) {
      segments.push(last = { speaker, text: '', language: 'auto' });
      votes = new Map();
      maxVotes = 0;
    }
    if (word.language) {
      const count = (votes.get(word.language) || 0) + 1;
      votes.set(word.language, count);
      if (count > maxVotes) { last.language = word.language; maxVotes = count; }
    }
    last.text += (last.text ? ' ' : '') + (word.punctuated_word || word.word || '');
  }
  return segments.filter(s => s.text.trim());
}

export async function* sseData(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let boundary;
    while ((boundary = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const frame = buffer.slice(0, boundary);
      const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)[0];
      buffer = buffer.slice(boundary + separator.length);
      const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
  }
  if (buffer.trim()) throw new Error('AI 数据流意外中断，请重试。');
}

export function parseReplies(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const result = JSON.parse(cleaned);
  if (!Array.isArray(result) || result.length !== 3 || !result.every(r => typeof r.zh === 'string' && typeof r.text === 'string' && ['en', 'it', 'zh'].includes(r.language))) throw new Error('回复格式异常，请重新生成。');
  return result.map((r, i) => ({ tone: ['自然回应', '礼貌一点', '简短直接'][i], zh: r.zh.slice(0, 500), text: r.text.slice(0, 1000), language: r.language }));
}

export function safeError(error) {
  if (error?.name === 'TimeoutError') return '上游服务超时，请检查网络后重试。';
  return String(error?.message || '连接失败，请重试。').replace(/(?:sk-|dg_)[a-zA-Z0-9_-]+/g, '[redacted]').slice(0, 260);
}

const TTS_DEFAULTS = { zh: 'flux-zhen-zh', en: 'flux-sienna-en', it: 'flux-chiara-it' };
// 声音名只接受 Flux TTS 的 flux-{voice}-{language} 形式，且语言后缀必须与要朗读的语言一致。
export function ttsModel(language, requested, env = process.env) {
  const lang = language in TTS_DEFAULTS ? language : 'zh';
  const pattern = new RegExp(`^flux-[a-z]{2,24}-${lang}$`);
  for (const candidate of [requested, env[`DEEPGRAM_TTS_VOICE_${lang.toUpperCase()}`]]) if (typeof candidate === 'string' && pattern.test(candidate)) return candidate;
  return TTS_DEFAULTS[lang];
}

// 返回裸 PCM 在缓冲区里的起始位置；-1 表示还要再等数据。上游若仍带 WAV 头就跳过它。
export function pcmOffset(buffer, ended = false) {
  if (buffer.length < 12) return ended ? 0 : -1;
  if (buffer.toString('latin1', 0, 4) !== 'RIFF') return 0;
  const data = buffer.indexOf('data', 12, 'latin1');
  if (data !== -1 && buffer.length >= data + 8) return data + 8;
  return ended || buffer.length > 4096 ? 0 : -1;
}

// Claude 接口根地址：只填了域名（没有路径）时补上 /v1，免得请求打到 /messages 得到 404。
export function apiBase(value) {
  const base = String(value || 'https://api.anthropic.com/v1').trim().replace(/\/+$/, '');
  try { return new URL(base).pathname === '/' ? base + '/v1' : base; } catch { return base; }
}

// 把请求里的语速规整到 Deepgram 接受的范围：0.5–1.5，步长 0.05；不是数字就按正常语速。
export function ttsSpeed(value) {
  const speed = Number(value);
  return Number.isFinite(speed) && speed > 0 ? Math.round(Math.min(1.5, Math.max(0.5, speed)) * 20) / 20 : 1;
}
