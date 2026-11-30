#!/usr/bin/env bash
# One-time setup for unfold on a fresh Ubuntu 22.04/24.04 VM (Oracle Cloud Always Free, ARM or x86).
# Usage:  sudo bash setup.sh <domain>
#   <domain>: e.g. 140-238-1-2.sslip.io (free, no account) or yourname.duckdns.org
set -euo pipefail

DOMAIN="${1:?Usage: sudo bash setup.sh <domain>}"
REPO="https://github.com/vishal-sanap/karakeep.git"
APP=/opt/unfold

echo "==> Packages"
apt-get update -y
apt-get install -y curl git ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

echo "==> Swap (helps small VMs build Next.js)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Node.js 22"
if ! node -v 2>/dev/null | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
corepack enable

echo "==> Caddy"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "==> Firewall: open 80 and 443 (Oracle's Ubuntu image blocks them in iptables)"
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport "$port" -j ACCEPT
done
netfilter-persistent save

echo "==> App user and code"
id unfold >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin unfold
if [ ! -d "$APP/.git" ]; then git clone "$REPO" "$APP"; fi
chown -R unfold:unfold "$APP"

if [ ! -f "$APP/web/.env.local" ]; then
  cp "$APP/web/.env.example" "$APP/web/.env.local"
  chown unfold:unfold "$APP/web/.env.local"; chmod 600 "$APP/web/.env.local"
  echo
  echo "!! Fill in $APP/web/.env.local (sudo nano $APP/web/.env.local), then run: sudo bash $APP/deploy/update.sh"
fi

echo "==> Services"
cp "$APP/deploy/unfold-web.service" "$APP/deploy/unfold-worker.service" /etc/systemd/system/
mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironment=UNFOLD_DOMAIN=%s\n' "$DOMAIN" > /etc/systemd/system/caddy.service.d/unfold.conf
cp "$APP/deploy/Caddyfile" /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable unfold-web unfold-worker caddy
systemctl restart caddy

echo "==> Done. Next: fill in .env.local if you haven't, then: sudo bash $APP/deploy/update.sh"
