// 真机诊断：把“走到了哪一步 / 报了什么错”发给服务器写进日志，用来排查只在手机上出现的问题。
// 只发步骤名和报错文字，不含对话内容、口令或音频。
export function report(event: string) {
  try {
    const body = JSON.stringify({ event: event.slice(0, 280) });
    if (!navigator.sendBeacon?.('/api/log', new Blob([body], { type: 'application/json' }))) void fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch { /* 诊断失败不能影响正常使用 */ }
}

export function watchHealth() {
  report(`boot standalone=${matchMedia('(display-mode: standalone)').matches} size=${innerWidth}x${innerHeight} dpr=${devicePixelRatio} ui=${getComputedStyle(document.documentElement).getPropertyValue('--ui').trim() || 1}`);
  addEventListener('error', e => report(`error ${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`));
  addEventListener('unhandledrejection', e => report(`rejection ${(e.reason as Error)?.message || e.reason}`));
  addEventListener('pointerdown', e => report(`first-tap ${(e.target as HTMLElement)?.closest('button, a, input, select')?.textContent?.trim().slice(0, 20) || (e.target as HTMLElement)?.tagName}`), { once: true, capture: true });
  // 主线程被卡住时定时器会迟到；恢复后把卡了多久报上来。
  let last = performance.now();
  setInterval(() => { const now = performance.now(), late = now - last - 1000; last = now; if (late > 1500 && document.visibilityState === 'visible') report(`main-thread-blocked ${Math.round(late)}ms`); }, 1000);
}
