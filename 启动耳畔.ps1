$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '请先安装 Node.js 24 LTS，然后重新打开此脚本。' }
if (-not (Test-Path -LiteralPath 'node_modules')) { & npm install; if ($LASTEXITCODE -ne 0) { throw '依赖安装失败。' } }
Write-Host '耳畔 Lingo 即将启动。打开 http://localhost:5173 体验，按 Ctrl+C 停止。'
& npm run dev
