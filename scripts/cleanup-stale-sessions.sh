#!/usr/bin/env bash
# DB-level backup reaper for sessions that were never ended (host closed the
# tab, crash, deploy). The in-process janitor (apps/web/src/server/realtime/
# janitor.ts) is the primary mechanism and also frees memory; this cron covers
# the case where the app process is down. Budgets must stay in sync with
# LOBBY_STALE_MS / RUNNING_STALE_MS in packages/shared/src/session.ts.
#
# Install the cron entry on the VM (see docs/deployment.md):
#   */15 * * * * slide /srv/slide-solution/scripts/cleanup-stale-sessions.sh >> /var/log/slide-solution-cleanup.log 2>&1
#
# Env: DATABASE_URL (sourced from $APP_DIR/.env like backup.sh).
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/slide-solution}"

set -a
# shellcheck disable=SC1090
[ -f "$APP_DIR/.env" ] && . "$APP_DIR/.env"
set +a
if [ -z "${DATABASE_URL:-}" ]; then
  echo "!! DATABASE_URL not set (looked in $APP_DIR/.env)" >&2
  exit 1
fi

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE "GameSession"
SET status = 'ended',
    phase = 'ended',
    "endedAt" = now(),
    "updatedAt" = now()
WHERE status <> 'ended'
  AND (
    (status = 'lobby'   AND "createdAt" < now() - interval '2 hours')
    OR
    (status = 'running' AND coalesce("startedAt", "createdAt") < now() - interval '12 hours')
  );
SQL
echo "cleanup-stale-sessions: done"
