#!/usr/bin/env bash
# Runs inside the node:22 container (see scripts/cf-docker.mjs). /src is the repo, read-only.
set -euo pipefail
mkdir -p /app
tar -C /src --exclude=node_modules --exclude=.next --exclude=.open-next --exclude=.wrangler --exclude=.git -cf - . | tar -C /app -xf -
cd /app
corepack enable >/dev/null
pnpm config set store-dir /pnpm-store >/dev/null
pnpm install --frozen-lockfile --reporter=silent
cd web
# OpenNext bakes .env files into the Worker bundle. Keep only public NEXT_PUBLIC_* values;
# server secrets come from `wrangler secret put` at runtime.
for f in .env .env.local .env.production .env.production.local; do
  [ -f "$f" ] && grep -E '^NEXT_PUBLIC_[A-Z0-9_]*=' "$f" > "$f.public" && mv "$f.public" "$f" || true
done
UNFOLD_TARGET=cloudflare npx opennextjs-cloudflare build
rm -rf /out/* /out/.[!.]* 2>/dev/null || true
cp -rL .open-next/. /out/
echo "Copied .open-next back to the host."
