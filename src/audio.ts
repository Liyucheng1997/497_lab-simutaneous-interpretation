export async function acquireMicrophone(deviceId: string) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('手机收音需要 HTTPS。请用安全域名打开；电脑可通过 localhost 预览。');
  return navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
}
let queued = 0;
let voiceGeneration = 0;
export function say(text: string, language = 'zh', rate = 1.05, onError?: (error: string) => void, replace = false) {
  if (!('speechSynthesis' in window)) { onError?.('当前浏览器不支持语音播报。'); return; }
  if (!speechSynthesis.speaking && !speechSynthesis.pending) queued = 0;
  if (replace || queued >= 3) { speechSynthesis.cancel(); queued = 0; voiceGeneration++; if (!replace) onError?.('语音播报积压，已切到最新译文；完整内容保留在字幕中。'); }
  const currentGeneration = voiceGeneration; queued++;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language.startsWith('zh') ? 'zh-CN' : language === 'it' ? 'it-IT' : 'en-US';
  utterance.voice = speechSynthesis.getVoices().find(v => v.lang.startsWith(language)) || null;
  utterance.rate = rate;
  const complete = () => { if (currentGeneration === voiceGeneration) queued = Math.max(0, queued - 1); };
  utterance.onend = complete;
  utterance.onerror = event => { complete(); if (!['interrupted', 'canceled'].includes(event.error)) onError?.('语音播放失败。请在手机系统安装对应语言的语音包，并检查媒体音量。'); };
  speechSynthesis.speak(utterance);
}
