export function speakerSegments(words = [], fallback = '') {
  if (!words.length) return fallback ? [{ speaker: null, text: fallback, language: 'auto' }] : [];
  const segments = [];
  for (const word of words) {
    const speaker = Number.isInteger(word.speaker) ? word.speaker : null;
    let last = segments.at(-1);
    if (!last || last.speaker !== speaker) segments.push(last = { speaker, text: '', language: word.language || 'auto' });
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
