#!/usr/bin/env bash
# One-command deploy on a plain Linux VM (no Docker — see docs/decisions/0001).
# Steps per docs/architecture.md §6: pull, install, migrate, build, restart, health check.
#
# Usage (on the VM, as a user with sudo):
#   APP_DIR=/srv/slide-solution BRANCH=main sudo -E scripts/deploy.sh
#
# Env (with defaults):
#   APP_DIR=/srv/slide-solution  BRANCH=main  SERVICE_NAME=slide-solution
#   PORT=3001  HEALTH_PATHS="/ /login"  REGISTRY=https://registry.npmmirror.com
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/slide-solution}"
BRANCH="${BRANCH:-main}"
SERVICE_NAME="${SERVICE_NAME:-slide-solution}"
PORT="${PORT:-3001}"
HEALTH_PATHS="${HEALTH_PATHS:-/ /login}"
REGISTRY="${REGISTRY:-https://registry.npmmirror.com}"

cd "$APP_DIR"

echo "==> pull ($BRANCH)"
git fetch origin
target=$(git rev-parse --verify "refs/remotes/origin/$BRANCH^{commit}")
# CI supplies the exact tested commit. Manual VM runs default to the fetched tip.
if [[ -n "${DEPLOY_SHA:-}" && "$DEPLOY_SHA" != "$target" ]]; then
  echo "Refusing stale deployment: expected $DEPLOY_SHA, origin/$BRANCH is $target" >&2
  exit 1
fi
git reset --hard "$target"

echo "==> install (registry=$REGISTRY)"
pnpm config set registry "$REGISTRY"
pnpm install --frozen-lockfile

echo "==> prisma generate + migrate deploy"
pnpm db:generate
pnpm exec prisma migrate deploy

echo "==> build"
pnpm build

echo "==> restart $SERVICE_NAME"
sudo systemctl restart "$SERVICE_NAME"

echo "==> health check (paths: $HEALTH_PATHS)"
ok=0
for _ in $(seq 1 30); do
  ok=1
  for path in $HEALTH_PATHS; do
    # curl -f fails on any HTTP status >= 400, so 5xx pages fail the check
    if ! curl -sf -o /dev/null --max-time 3 "http://127.0.0.1:${PORT}${path}"; then ok=0; break; fi
  done
  [ "$ok" = "1" ] && break
  sleep 1
done
if [ "$ok" != "1" ]; then
  echo "!! health check FAILED — inspect: sudo journalctl -u $SERVICE_NAME -n 100"
  exit 1
fi
echo "==> deployed OK"
