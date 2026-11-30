#!/usr/bin/env bash
# Nightly PostgreSQL backup to local disk (pg_dump | gzip), with retention.
# OSS (Alibaba Cloud) upload can be appended later — keep the same file format.
#
# Install the cron entry on the VM (see docs/deployment.md):
#   0 3 * * * /srv/slide-solution/scripts/backup.sh >> /var/log/slide-solution-backup.log 2>&1
#
# Env (with defaults):
#   APP_DIR=/srv/slide-solution  BACKUP_DIR=/var/backups/slide-solution  RETENTION_DAYS=14
set -euo pipefail

APP_DIR="${APP_DIR:-/srv/slide-solution}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/slide-solution}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

# DATABASE_URL comes from the app env file.
set -a
# shellcheck disable=SC1090
[ -f "$APP_DIR/.env" ] && . "$APP_DIR/.env"
set +a
if [ -z "${DATABASE_URL:-}" ]; then
  echo "!! DATABASE_URL not set (looked in $APP_DIR/.env)" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/slide-solution-$TS.sql.gz"
pg_dump "$DATABASE_URL" | gzip > "$OUT"
# Retention: delete backups older than RETENTION_DAYS.
find "$BACKUP_DIR" -name 'slide-solution-*.sql.gz' -mtime +"$RETENTION_DAYS" -delete
echo "backup written: $OUT ($(du -h "$OUT" | cut -f1))"
