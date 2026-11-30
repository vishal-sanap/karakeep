#!/usr/bin/env bash
# Pull the latest code, build, and restart. Usage: sudo bash /opt/unfold/deploy/update.sh
set -euo pipefail
APP=/opt/unfold
cd "$APP"

sudo -u unfold git pull --ff-only
sudo -u unfold -H bash -c 'cd /opt/unfold && corepack pnpm install --frozen-lockfile && cd web && corepack pnpm build'

# Pick up changed unit files, if any.
cp deploy/unfold-web.service deploy/unfold-worker.service /etc/systemd/system/
systemctl daemon-reload
systemctl restart unfold-worker unfold-web
sleep 3
systemctl --no-pager --lines=5 status unfold-web unfold-worker | sed -n '1,30p'
