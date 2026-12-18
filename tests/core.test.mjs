import test from 'node:test';
import assert from 'node:assert/strict';
import { speakerSegments, sseData, parseReplies } from '../server/core.mjs';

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
