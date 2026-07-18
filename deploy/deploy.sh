#!/usr/bin/env bash
# 机房 CS 部署脚本（Ubuntu/Debian，域名已解析到本机）
# 用法：
#   sudo bash deploy/deploy.sh <你的域名> [仓库地址]
# 例：
#   sudo bash deploy/deploy.sh game.example.com https://github.com/Cuimao777/jifang-cs.git
#
# 做的事：
#   1. 安装 Node.js 22 + Caddy（已装则跳过）
#   2. 克隆/更新仓库到 /opt/jifang-cs，npm ci + 构建 dist
#   3. 配置 Caddy（自动 HTTPS）+ systemd 游戏服务
#   4. 防火墙只放行 80/443
#
# 之后更新版本只需：sudo bash deploy/deploy.sh <域名>（会 git pull 重新构建）
set -euo pipefail

DOMAIN="${1:?用法: sudo bash deploy/deploy.sh <域名> [仓库地址]}"
REPO="${2:-https://github.com/Cuimao777/jifang-cs.git}"
APP_DIR=/opt/jifang-cs

echo "==> 域名: $DOMAIN  仓库: $REPO"

# ---- 1. 基础环境 ----
if ! command -v git >/dev/null || ! command -v curl >/dev/null; then
  apt-get update && apt-get install -y git curl
fi
if ! command -v node >/dev/null; then
  echo "==> 安装 Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

if ! command -v caddy >/dev/null; then
  echo "==> 安装 Caddy"
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi

# ---- 2. 拉代码 + 构建 ----
if [ -d "$APP_DIR/.git" ]; then
  echo "==> 更新代码"
  git -C "$APP_DIR" pull --ff-only
else
  echo "==> 克隆仓库到 $APP_DIR"
  git clone "$REPO" "$APP_DIR"
fi
cd "$APP_DIR"
npm ci
npm run build

# ---- 3. Caddy 配置 ----
echo "==> 配置 Caddy（$DOMAIN，自动 HTTPS）"
sed "s/game\.example\.com/$DOMAIN/" deploy/Caddyfile.example > /etc/caddy/Caddyfile
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

# ---- 4. 游戏服务 ----
echo "==> 配置 systemd 游戏服务"
# 修正 ExecStart 里的 npx 路径
NPX_PATH="$(command -v npx)"
sed "s|/usr/bin/npx|$NPX_PATH|" deploy/jifang-cs.service > /etc/systemd/system/jifang-cs.service
systemctl daemon-reload
systemctl enable --now jifang-cs
systemctl restart jifang-cs

# ---- 5. 防火墙（有 ufw 才配置）----
if command -v ufw >/dev/null; then
  ufw allow 80/tcp >/dev/null || true
  ufw allow 443/tcp >/dev/null || true
fi

echo ""
echo "==> 完成！玩家访问 https://$DOMAIN 即可加入"
echo "    房间口令：编辑 /etc/systemd/system/jifang-cs.service 的 ROOM_PASS= 后"
echo "    执行 systemctl daemon-reload && systemctl restart jifang-cs"
echo "    查看日志: journalctl -u jifang-cs -f"
