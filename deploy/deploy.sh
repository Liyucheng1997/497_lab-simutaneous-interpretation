#!/usr/bin/env bash
# 在服务器上运行，由 GitHub Actions（.github/workflows/deploy.yml）在推送到 main 时通过 SSH 触发：
# 拉取最新提交 → 装依赖 → 构建 → 跑测试 → 重启服务。
# 任何一步不过就退回原来的版本并重新构建，线上不受影响。.env 不在仓库里，不会被动到。
set -euo pipefail
APP=/opt/apps/talk
SERVICE=app-talk
LOG=/tmp/talk-deploy.log
main() {
  cd "$APP"
  git fetch -q origin main
  local old new
  old=$(git rev-parse HEAD)
  new=$(git rev-parse origin/main)
  if [ "$old" = "$new" ]; then
    echo "已经是最新版本 ${old:0:7}"
    exit 0
  fi
  git reset -q --hard "$new"
  if (npm ci --silent && npm run build --silent && npm test) >"$LOG" 2>&1; then
    sudo systemctl restart "$SERVICE"
    sleep 2
    systemctl is-active --quiet "$SERVICE"
    echo "已更新到 $(git log -1 --format='%h %s')"
  else
    echo "部署失败（依赖安装、构建或测试没通过），退回 ${old:0:7}" >&2
    tail -n 40 "$LOG" >&2 || true
    git reset -q --hard "$old"
    (npm ci --silent && npm run build --silent) >/dev/null 2>&1 || true
    exit 1
  fi
}
main "$@"; exit
