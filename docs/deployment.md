# Deployment — plain Linux VM (no Docker)

Settled by `docs/decisions/0001-no-docker-direct-node-deployment.md` and
`docs/architecture.md` §6. Everything below runs inside mainland China with
zero calls to blocked/external services.

## 1. VM preparation (once)

- Ubuntu/Debian VM, 2 vCPU / 4 GB for the MVP target (200 concurrent players).
- Node.js 24 LTS (NodeSource or nvm), pnpm 12 (`corepack enable`).
- PostgreSQL and Redis installed natively (`apt install postgresql redis-server`),
  or managed services (Alibaba RDS / Tair) — only the connection strings change.
- nginx + certbot for TLS.
- Registry for China builds: `pnpm config set registry https://registry.npmmirror.com`
  (deploy.sh sets it automatically).

```bash
sudo apt update && sudo apt install -y postgresql redis-server nginx certbot python3-certbot-nginx git
sudo -u postgres psql -c "CREATE DATABASE \"slide-solution\";"
# create the app user, clone the repo:
sudo useradd -m slide && sudo mkdir -p /srv/slide-solution && sudo chown slide /srv/slide-solution
git clone <repo> /srv/slide-solution   # as slide, on branch main
cp /srv/slide-solution/.env.example /srv/slide-solution/.env   # fill DATABASE_URL, REDIS_URL, SESSION_SECRET, NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_APP_NAME
```

## 2. App service

```bash
sudo cp deploy/systemd/slide-solution.service /etc/systemd/system/
# adjust User/WorkingDirectory/ExecStart paths if needed
sudo systemctl daemon-reload
sudo systemctl enable --now slide-solution
sudo journalctl -u slide-solution -f
```

## 3. nginx + TLS

```bash
sudo cp deploy/nginx/slide-solution.conf /etc/nginx/sites-available/slide-solution.conf
# replace YOUR_DOMAIN, then:
sudo ln -s /etc/nginx/sites-available/slide-solution.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d YOUR_DOMAIN   # issues/renews the certificates referenced in the conf
```

nginx terminates TLS and proxies to `127.0.0.1:3001` with WebSocket upgrade
headers and `X-Forwarded-For` (the app's rate limiter relies on it).

## 4. Database migrations & first deploy

```bash
cd /srv/slide-solution
sudo -u slide APP_DIR=/srv/slide-solution BRANCH=main scripts/deploy.sh
```

`deploy.sh` = pull → `pnpm install --frozen-lockfile` → `prisma migrate deploy`
→ `pnpm build` → `systemctl restart` → health check on
`http://127.0.0.1:3001/login`.

## 5. Nightly backups

```bash
sudo mkdir -p /var/backups/slide-solution && sudo chown slide /var/backups/slide-solution
sudo tee /etc/cron.d/slide-solution-backup <<'CRON'
0 3 * * * slide /srv/slide-solution/scripts/backup.sh >> /var/log/slide-solution-backup.log 2>&1
CRON
```

`backup.sh` = `pg_dump | gzip` to `/var/backups/slide-solution`, 14-day
retention. Restore: `gunzip < backup.sql.gz | psql "$DATABASE_URL"`.

## 5b. Stale-session cleanup (backup cron)

The app reaps sessions that are never ended (lobby > 2 h, running > 12 h) via
its in-process janitor, which also frees memory. As a DB-level fallback — e.g.
while the app process is down — install this cron (same budgets as
`LOBBY_STALE_MS` / `RUNNING_STALE_MS` in `packages/shared/src/session.ts`):

```bash
sudo tee /etc/cron.d/slide-solution-cleanup <<'CRON'
*/15 * * * * slide /srv/slide-solution/scripts/cleanup-stale-sessions.sh >> /var/log/slide-solution-cleanup.log 2>&1
CRON
```

`cleanup-stale-sessions.sh` lives in `scripts/` next to `backup.sh` and marks
stale open `GameSession` rows `ended` directly in Postgres; it ships with the
repo, so `deploy.sh` (pull) keeps it up to date on the VM.

## 6. Checks after every deploy

- `scripts/load-test.mjs` against the VM (200 players) — see PRD §9 targets.
- `scripts/audit-external-calls.mjs` — must report zero external calls.
- Smoke: `SMOKE_URL=https://YOUR_DOMAIN node scripts/smoke-session.mjs`.
