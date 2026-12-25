#!/bin/bash
# 启动/重建吉安麻将云端账号服务容器。
# 账号/会话/备份数据都在 ./data，且以 AES-256-GCM 密文落盘；加密密钥放在数据目录之外：
#   /home/user/.config/jianmahjong/account.key（首次启动自动生成，权限 600，不进 NAS 备份链）
# 容器不发布任何宿主机端口，只加入专用 docker 网络 jianmahjong-net，由同网络的 jianmahjong-web
# （nginx，仅监听 127.0.0.1:5273）反代 /api/account/。局域网 / 公网都无法直连账号服务。
# 用法：bash /srv/jianmahjong/account/start-account.sh
set -euo pipefail
cd "$(dirname "$0")"

NODE_IMAGE="node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a"
NETWORK="jianmahjong-net"
KEY_FILE="${ACCOUNT_KEY_FILE:-/home/user/.config/jianmahjong/account.key}"

mkdir -p data
if [ ! -s "$KEY_FILE" ]; then
  mkdir -p "$(dirname "$KEY_FILE")"
  chmod 700 "$(dirname "$KEY_FILE")"
  (umask 077; od -An -tx1 -N32 /dev/urandom | tr -d ' \n' > "$KEY_FILE")
  chmod 600 "$KEY_FILE"
  echo "已生成新的账号加密密钥：$KEY_FILE（请离线备份这份密钥；丢了它账号数据无法解密）"
fi

docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create "$NETWORK" >/dev/null

docker rm -f jianmahjong-account >/dev/null 2>&1 || true
docker run -d --name jianmahjong-account --restart unless-stopped \
  --network "$NETWORK" \
  -e PORT=5280 -e DATA_DIR=/data -e ACCOUNT_KEY_FILE=/run/secrets/account.key \
  -v "$(pwd):/app:ro" \
  -v "$(pwd)/data:/data" \
  -v "$KEY_FILE:/run/secrets/account.key:ro" \
  -w /app \
  "$NODE_IMAGE" \
  node server.mjs >/dev/null

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if docker exec jianmahjong-account node -e "fetch('http://127.0.0.1:5280/api/account/health').then(r=>r.text()).then(t=>{const j=JSON.parse(t);if(!j.ok)process.exit(1);console.log(JSON.stringify(j))})" 2>/dev/null; then
    exit 0
  fi
  sleep 0.5
done
echo "账号服务启动失败，最近日志：" >&2
docker logs --tail 20 jianmahjong-account >&2 || true
exit 1
