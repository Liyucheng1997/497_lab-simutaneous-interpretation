import test from 'node:test';
import assert from 'node:assert/strict';
import { recognitionParams, speakerSegments, sseData, parseReplies } from '../server/core.mjs';

test('default to Italian, preserve explicit English, only hint in multilingual mode', () => {
  for (const language of [undefined, '', 'xx', 'it', 'en']) {
    const params = recognitionParams(language, 48000);
    assert.equal(params.get('language'), language === 'en' ? 'en' : 'it');
    assert.equal(params.has('language_hint'), false);
  }
  const auto = recognitionParams('multi', 48000);
  assert.equal(auto.get('language'), 'multi');
  assert.deepEqual(auto.getAll('language_hint'), ['it', 'en']);
});

test('use the most frequent word language per turn even after a missing or incorrect first tag', () => {
  const words = [undefined, 'hi', 'it', 'it', 'en'].map((language, index) => ({ word: 'test', speaker: index === 4 ? 1 : 0, language }));
  assert.deepEqual(speakerSegments(words).map(s => s.language), ['it', 'en']);
});

test('one result with A/B/A produces distinct chronological speaker segments', () => {
  assert.deepEqual(speakerSegments([{ word: 'hello', speaker: 0, language: 'en' }, { punctuated_word: 'there!', speaker: 0 }, { word: 'ciao', speaker: 1, language: 'it' }, { word: 'yes', speaker: 0 }]), [{ speaker: 0, text: 'hello there!', language: 'en' }, { speaker: 1, text: 'ciao', language: 'it' }, { speaker: 0, text: 'yes', language: 'auto' }]);
});
test('absent speaker labels remain unknown instead of fabricating speaker A', () => {
  assert.equal(speakerSegments([{ word: 'hello' }])[0].speaker, null);
  assert.equal(speakerSegments([], 'ciao')[0].speaker, null);
});
test('SSE handles split UTF-8 bytes and CRLF boundaries', async () => {
  const bytes = new TextEncoder().encode('event: content_block_delta\r\ndata: {"delta":{"text":"你好"}}\r\n\r\ndata: [DONE]\n\n');
  async function* chunks() { for (let i=0;i<bytes.length;i+=3) yield bytes.slice(i,i+3); }
  const result = []; for await (const event of sseData(chunks())) result.push(event);
  assert.equal(result[0].delta.text, '你好'); assert.equal(result.length, 1);
});
test('truncated streams are not marked successful', async () => {
  async function* chunks() { yield new TextEncoder().encode('data: {"partial":'); }
  await assert.rejects(async () => { for await (const e of sseData(chunks())) void e; }, /中断/);
});
test('reply validation rejects malformed or unsupported spoken language', () => {
  assert.throws(() => parseReplies('[{"zh":"你好","text":"hi","language":"xx"}]'));
  assert.equal(parseReplies('```json\n' + JSON.stringify(Array.from({ length: 3 }, () => ({ zh: '你好', text: 'hello', language: 'en' }))) + '\n```')[0].tone, '自然回应');
});

test('TTS voice selection only accepts Flux voices of the requested language', async () => {
  const { ttsModel } = await import('../server/core.mjs');
  assert.equal(ttsModel('zh', undefined, {}), 'flux-zhen-zh');
  assert.equal(ttsModel('zh', 'flux-haoran-zh', {}), 'flux-haoran-zh');
  assert.equal(ttsModel('it', 'flux-haoran-zh', {}), 'flux-chiara-it', 'wrong-language voice is ignored');
  assert.equal(ttsModel('en', 'aura-2-thalia-en&callback=http://evil', { DEEPGRAM_TTS_VOICE_EN: 'flux-jordan-en' }), 'flux-jordan-en');
  assert.equal(ttsModel('xx', undefined, {}), 'flux-zhen-zh');
});
test('PCM offset skips a WAV header and passes raw PCM through', async () => {
  const { pcmOffset } = await import('../server/core.mjs');
  const header = Buffer.alloc(44); header.write('RIFF', 0, 'latin1'); header.write('WAVEfmt ', 8, 'latin1'); header.write('data', 36, 'latin1');
  assert.equal(pcmOffset(Buffer.concat([header, Buffer.alloc(100, 7)])), 44);
  assert.equal(pcmOffset(header.subarray(0, 20)), -1, 'waits for the rest of the header');
  assert.equal(pcmOffset(Buffer.alloc(64, 7)), 0);
  assert.equal(pcmOffset(Buffer.alloc(4, 7)), -1);
  assert.equal(pcmOffset(Buffer.alloc(4, 7), true), 0);
});

test('Claude base URL gets /v1 only when no path was given', async () => {
  const { apiBase } = await import('../server/core.mjs');
  assert.equal(apiBase(undefined), 'https://api.anthropic.com/v1');
  assert.equal(apiBase('https://api.anthropic.com/'), 'https://api.anthropic.com/v1');
  assert.equal(apiBase('https://api.anthropic.com/v1/'), 'https://api.anthropic.com/v1');
  assert.equal(apiBase('https://gateway.example/anthropic/v1'), 'https://gateway.example/anthropic/v1');
});

test('TTS speed is clamped and snapped to the supported steps', async () => {
  const { ttsSpeed } = await import('../server/core.mjs');
  assert.equal(ttsSpeed(0.85), 0.85); assert.equal(ttsSpeed(0.87), 0.85); assert.equal(ttsSpeed(3), 1.5); assert.equal(ttsSpeed(0.1), 0.5);
  assert.equal(ttsSpeed(undefined), 1); assert.equal(ttsSpeed('fast'), 1); assert.equal(ttsSpeed(1.08), 1.1);
});
