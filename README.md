# 耳畔 Lingo

华为安卓 + 蓝牙耳机使用的实时翻译 PWA：听懂英语 / 意大利语，实时译成中文并读给你听，区分不同说话人，还帮你准备下一句怎么回。项目已包含前端、服务端、无 Key 演示、真实语音接入、安装资源和自动验证。

| 随行首页 | 翻译与回复 | 深色模式 |
| --- | --- | --- |
| ![随行首页](artifacts/mobile-home.png) | ![翻译与回复](artifacts/mobile-reply.png) | ![深色模式](artifacts/mobile-dark.png) |

首页可以测试耳机、切换自动播报。手机上点语气标签或左右滑动可选择自然、礼貌或简短的回复，点喇叭朗读。

**多人对话默认从意大利语译成中文。** 开始前点顶部语言，可切到英语或自动识别。应用会记住上次选择。自动模式通过 [Nova-3 语言提示](https://developers.deepgram.com/docs/nova-3-language-prompting) 优先考虑意大利语、英语，仍可能识别出其他语言。对方固定说一种语言时，直接选该语言。另选「语音直译」时由直译服务自动判断源语言，不使用这项偏好。

![桌面端演示](artifacts/desktop-demo.png)

顶部可随时切到「只翻译」，不再请求回复建议。界面大小、深浅外观和「添加到桌面」在「偏好与连接」里。演示用预设内容，模拟上游测试无法衡量真实耳机的识别准确率或延迟。

## 先体验

需要 Node.js 24。PowerShell 在项目目录执行：

```powershell
npm install
npm run dev
```

打开 http://localhost:5173 ，点击「体验一段对话」。也可运行 `启动耳畔.ps1`。演示是明确标记的预设餐厅场景，不收麦克风、不调用 API；显示的两位人物和回复均为示例。系统合成语音会读取中文。

## 接入你的 Claude API

```powershell
Copy-Item -LiteralPath .env.example -Destination .env
notepad .env
```

如果 `.env` 已存在，不要覆盖，直接编辑。在文件中填写：

```dotenv
ANTHROPIC_API_KEY=你的Claude_API_Key
CLAUDE_MODEL=claude-haiku-4-5
ANTHROPIC_BASE_URL=https://api.anthropic.com/v1
DEEPGRAM_API_KEY=你的Deepgram_API_Key
```

保存后重启 `npm run dev`。网页设置会显示已配置状态。不要在聊天、截图或前端代码中放密钥。

- Claude 是翻译和建议引擎。原生 Messages API 的 `x-api-key`、`anthropic-version: 2023-06-01`、SSE `text_delta` 已接入。若你用第三方网关，根地址以 `/v1` 结尾，并确保它支持 **Anthropic Messages 协议**；只有 OpenAI Chat Completions 协议的网关不能直接使用当前适配器。模型名按网关实际提供的填写。
- 另需一个 [Deepgram API Key](https://console.deepgram.com/)，用于实时识别英语/意大利语、在同一会话区分说话人。Claude Key 不能代替语音服务 Key。
- 配了 Deepgram Key 后，中文播报和外语回复朗读默认走 **Deepgram Flux TTS**（`/v2/speak`，和识别共用同一个 Key，按字符计费）：服务端转发 24kHz PCM，前端边收边播。云端出错时自动退回系统语音。中文固定用 `flux-zhen-zh`（珍，女声），英语 `flux-sienna-en`，意大利语 `flux-chiara-it`；要换可在 `.env` 里设 `DEEPGRAM_TTS_VOICE_ZH` / `_EN` / `_IT`。
- 没配 Deepgram Key 或在演示模式下，使用浏览器 / 系统 TTS，需系统安装相应语音包，音质取决于系统。合成语音并非真人或原说话人音色。
- 如果只想听低延迟语音直译，可选填 `OPENAI_API_KEY`，选择「语音直译」。它用专用 WebRTC 翻译 API，**不提供说话人区分**，本项目也不承诺保留原音色。该分支未用真实账户验证。

## 在华为手机上使用

电脑 `localhost` 仅用于电脑预览。手机访问 `http://电脑局域网IP:5173` 通常不能请求麦克风；必须使用 **HTTPS**（或受信任的本地 HTTPS）。

正式部署流程：

1. 在有稳定外网的服务器放置项目，配置 `.env`，另设置随机的 `APP_ACCESS_TOKEN`。
2. `npm ci` → `npm run build` → `npm start`。生产模式未配置口令会拒绝启动。
3. 用 Caddy/Nginx 通过 HTTPS 域名反向代理 5173，保留 WebSocket Upgrade。参考 `Caddyfile.example`。可用 Docker 构建运行，下方给出示例。
4. 手机 Chrome 打开 HTTPS 地址，在「偏好与连接」输入访问口令。在手机系统连接华为耳机，点「测试耳机」。
5. 选择麦克风后开始真实翻译。手机放到对方附近；操作系统可能强制使用蓝牙麦克风。输入和输出能否分别控制需实机验证。
6. Chrome 菜单 →「安装应用」或「添加到主屏幕」。安装依赖浏览器、系统和站点条件。使用时保持前台和屏幕常亮；PWA 不保证锁屏/后台持续录音。

Docker 示例（服务器）：

```sh
docker build -t lingo-live .
docker run -d --restart unless-stopped --name lingo-live --env-file .env -p 127.0.0.1:5173:5173 lingo-live
```

这需要支持长连接的 Node 服务。纯静态托管不承载本项目后端；仅将 `dist` 上传到静态网站不能启用真实模式。部署前应确认服务地区、网络连通性和 API 账户额度；浏览器能联网不代表服务器能访问所有供应商。

## 线上版本与自动部署

线上地址：https://talk.liyucheng.me （打开后在「偏好与连接」里输入访问口令；口令会记在这台设备的浏览器里，清空输入框即可忘记）。

推送到 GitHub 的 `main` 分支时，GitHub Actions（`.github/workflows/deploy.yml`）先构建并跑测试，通过后 SSH 到服务器运行 `deploy/deploy.sh`：拉取、装依赖、构建、再跑一遍测试、重启 `app-talk`；任何一步不过会自动退回原版本。不推送就不会更新。

服务器 `reader-server`，目录 `/opt/apps/talk`，只监听本机 4531 端口，由 nginx 反向代理并用 certbot 证书提供 HTTPS。API Key 和访问口令在服务器的 `/opt/apps/talk/.env`（不在仓库里）。Actions 用的部署密钥在服务器 `~/.ssh/authorized_keys` 里被限制为只能运行部署脚本；服务器地址和密钥存在仓库的 Secrets 里。systemd 与 nginx 配置的副本在 `deploy/`。

```powershell
gh run list --limit 5        # 查看最近的部署记录
gh workflow run deploy.yml   # 手动重新部署一次
ssh reader-server "grep APP_ACCESS_TOKEN /opt/apps/talk/.env"   # 查看访问口令
ssh reader-server "journalctl -u app-talk -n 50 --no-pager"     # 查看服务日志
```

换 Key 或口令：编辑服务器上的 `.env` 后执行 `ssh reader-server "sudo systemctl restart app-talk"`。

## 已实现

- AudioWorklet 连续 PCM16 收音；不等整段录音结束才提交。
- Nova-3 多语言识别、临时字幕、逐词说话人标签；按说话人变化拆成 A/B/A 段。未知标签显示未分配，不猜身份。
- Claude 简体中文流式翻译，保留最近上下文；中文自动播报（Deepgram 自然语音或系统语音）可静音。播报排队过多时提示并转到最新译文，完整文字保留。
- **耳语提词**：译文读完后，把推荐的那句回复用外语慢速读到耳机里，照着说就行，不用看手机。回复建议头上的「提词」或设置里可以关。语速用 Deepgram 的 `speed` 参数（0.85），某个声音不支持时自动按正常语速合成。
- **口袋模式**：点对话框右上角的锁，屏幕变成全黑并锁住触摸，看起来像熄屏；长按约一秒退出。网页应用真正熄屏会断收音，所以只是“看起来黑”，应用仍需保持在前台。
- **只翻译别人的**：手机只有一路麦克风，会把你自己说的外语也收进去。在自己那句上点「是我」，之后这个声音说的话只显示原文，不翻译、不播报；照着回复建议说出来的那句会被自动认作你。认错了点「不是我」即可撤销并补译。靠的是会话内的说话人区分，偶尔会认错。
- 不同人物用不同颜色；自然/礼貌/简短三种回复直接出现在译文下面，也可输入中文意图；点喇叭用外语替你说，此时自动暂停收音，手动继续。可切到「只翻译」，不生成建议。
- 翻译与建议独立；建议取消旧请求并在 700ms 内合并更新，翻译队列最多积压 12 段，超过则停止并提示。
- 正确释放麦克风、WebSocket、AudioContext 和 Wake Lock；断线可重新开始。不会悄悄重连后沿用错误的说话人编号。
- 结束时给识别服务发送 CloseStream，等待尾部翻译后关闭。前端最多等 20 秒，超时释放资源；可能未完成的字幕会明确标记。
- 用户主动保存后最多 20 场记录留在当前浏览器，可导出 TXT、逐条删除；不持久保存原始音频。
- PWA manifest、192/512 PNG 图标、安卓自适应图标、iOS 桌面图标、生产 Service Worker；首次在线加载后可缓存页面壳，离线不能翻译。
- 服务端密钥、访问口令、同源 WebSocket 校验、请求限速、队列和连接数量限制。适合个人试用；公开多用户产品仍需账户、配额和计费隔离。

图标源文件为 `public/icon.svg`。改图后运行 `node scripts/make-icons.mjs` 生成 PNG，并同步更新页面、安装清单和离线缓存中的图标版本。

## 验证

```powershell
npm test
npm run build
node scripts/smoke.mjs
node scripts/check-mobile.mjs
node scripts/check-live-ui.mjs
node scripts/check-pwa.mjs
```

浏览器脚本需要安装 Google Chrome，`smoke` / `check-mobile` / `check-live-ui` 需要 5173 开发服务已运行；`check-pwa` 会自行启动 5175 生产服务，先执行 build。若使用其他环境，调整脚本的 `channel: 'chrome'`。

后端测试用本地假 Claude / 假 Deepgram，不消耗额度：验证音频二进制发送、说话人分段、中文流式合并、鉴权、建议、语音合成转发（剥掉 WAV 头、参数与鉴权）和结束收尾。浏览器测试检查桌面/390px 手机布局、演示、暂停恢复、回复、历史保存、配置缺失提示、无横向溢出和无页面异常。截图在 `artifacts/`。

`check-live-ui` 用 Chrome 假麦克风和模拟 WebSocket 验证实际 AudioWorklet 发送、快速连续字幕事件、译文经模拟云端语音流式排进播放、暂停禁用音轨、结束释放音轨，不连接真实供应商。`check-pwa` 验证生产图标、第一次安装的脚本/样式缓存，以及离线页面与预设演示。

实机需再测：安静 / 噪声、同一人连续说话 / 两人交替 / 两人重叠、英语 / 意大利语 / 混说、拒绝麦克风权限、耳机断开、弱网、锁屏切回、停止后的麦克风指示器。建议各采集 20 次测 p50/p95；当前没有可报告的真实延迟或声纹准确率。

详细原理与调研依据见 [技术路线与调研](docs/技术路线与调研.md)。
