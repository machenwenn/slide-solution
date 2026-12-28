# Deployment — plain Linux VM (no Docker)

Settled by `docs/decisions/0001-no-docker-direct-node-deployment.md` and
`docs/architecture.md` §6. Everything below runs inside mainland China with
zero calls to blocked/external services.

## 1. VM preparation (once)

- Ubuntu/Debian VM, 2 vCPU / 4 GB for the MVP target (200 concurrent players).
- Node.js 24 LTS (NodeSource or nvm), pnpm 12 (`corepack enable`).
- PostgreSQL installed natively (`apt install postgresql`) or as a managed service
  (for example Alibaba RDS). Redis is optional for shared rate limiting; without
  it, the application uses its in-memory fallback for a single-process deployment.
- nginx + certbot for TLS.
- Registry for China builds: `pnpm config set registry https://registry.npmmirror.com`
  (deploy.sh sets it automatically).

```bash
sudo apt update && sudo apt install -y postgresql nginx certbot python3-certbot-nginx git
# Optional shared rate limiting: sudo apt install -y redis-server
sudo -u postgres psql -c "CREATE DATABASE \"slide-solution\";"
# create the app user, clone the repo:
sudo useradd -m slide && sudo mkdir -p /srv/slide-solution && sudo chown slide /srv/slide-solution
git clone <repo> /srv/slide-solution   # as slide; use branch dev on test VMs, main on prod
cp /srv/slide-solution/.env.example /srv/slide-solution/.env   # fill DATABASE_URL, SESSION_SECRET, NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_APP_NAME; set REDIS_URL only when using Redis
```

Notes for VM images with preinstalled app stacks (one-click marketplace images):

- They usually ship Docker with a proxy already bound on ports 80/443. Stop and
  remove those containers before starting the native nginx, or nginx fails to
  bind (`docker compose ls` then `docker compose down` in the listed directory).
- A provider-assigned hostname (e.g. `vps-xxxx.vps.ovh.ca`) already resolves to
  the VM and works as `YOUR_DOMAIN` for nginx and the Let's Encrypt HTTP-01
  challenge; no DNS record or custom domain is required for a test VM.

## 1b. Database ownership (PostgreSQL 15+)

Since PostgreSQL 15, a user cannot create tables in the `public` schema of a
database it does not own, so `prisma migrate deploy` fails with
`permission denied for schema public`. After creating the database and the app
user, make the user the database owner:

```bash
sudo -u postgres psql -c 'CREATE USER slide WITH PASSWORD '"'"'<password>'"'"';'
sudo -u postgres psql -c 'ALTER DATABASE "slide-solution" OWNER TO slide;'
```

## 1c. Passwordless restart for the app user (also required by CI)

`deploy.sh` runs `sudo systemctl restart slide-solution`. The `slide` user has
no password, so grant it that single command without a prompt:

```bash
echo 'slide ALL=(root) NOPASSWD: /usr/bin/systemctl restart slide-solution' | sudo tee /etc/sudoers.d/slide-solution
sudo chmod 440 /etc/sudoers.d/slide-solution
sudo visudo -c   # sanity-check the sudoers syntax
```

The deploy workflow (`.github/workflows/deploy.yml`) runs the same script over
SSH unattended and relies on this rule. On a push to `dev`, CI calls it only
when `changes`, `check`, and `integration` succeed and `e2e`, `e2e_merge`, and
`load-test` either succeed or skip legitimately because the cumulative path
filter reports no application change. Failure, cancellation, or a missing
required report blocks deployment. Pull requests and other branches never deploy. To request a manual deployment, run **Actions → CI →
Run workflow** on `dev` and enable **Deploy dev after all checks pass**.
Leaving the option off runs checks only.

The VM reads the deployment script from the tested SHA and verifies that the
fetched tip of `dev` still matches before resetting the checkout. If a newer
push supersedes a run, the stale deployment fails before installation. Check
the latest commit's CI run instead of retrying the obsolete one.

The workflow requires these repository secrets (Settings → Secrets and
variables → Actions): `VPS_SSH_HOST`, `VPS_SSH_USER`, `VPS_SSH_KEY`,
`VPS_PUBLIC_URL`. Before connecting, it records the VM's SSH host key in
`known_hosts` (anti-MITM): via `ssh-keyscan $VPS_SSH_HOST` (trust-on-first-use),
or pinned strictly if you also set `VPS_SSH_HOST_KEY` to the host key obtained
out-of-band from a trusted machine:

```bash
ssh-keyscan -t ed25519 <VPS_SSH_HOST>   # optional: paste as the VPS_SSH_HOST_KEY secret
```

## 2. App service

```bash
sudo cp deploy/systemd/slide-solution.service /etc/systemd/system/
# adjust User/WorkingDirectory/ExecStart paths if needed
sudo systemctl daemon-reload
sudo systemctl enable --now slide-solution
sudo journalctl -u slide-solution -f
```

## 2b. Content and media capabilities

`CONTENT_WRITES_ENABLED=true` enables canonical Content text and layout writes. It defaults to false, and retired write variables are not aliases: configure the new variable before deploying this artifact, otherwise the service remains explicitly read-only. Text, layouts, and empty image zones remain usable without media activation while every media reference is null.

Media writes are a distinct capability. Media imports, ready-V1 first normalization, historical V1 restoration, and mutations of documents containing non-null media references additionally require `MEDIA_API_ENABLED=true`, `MEDIA_STORAGE_PERSISTENT=true`, an absolute private `MEDIA_STORAGE_DIR`, and every ownership, migration, storage, and concordance control in `media-storage.md`. Active classic and V1 authoring is retired. Content read-only always overrides media availability.

Activation is operations-owned and requires verification of the real VM configuration; CI activation is not evidence for the VPS. Back up the service environment, set `CONTENT_WRITES_ENABLED=true` before restarting the new artifact, then verify the reported Content capability and a text-only write with media intentionally unavailable. Activate media separately only after its persistent volume and migrations have been proved.

The offline Content migration writer is independent of `CONTENT_WRITES_ENABLED` and remains refused unless `CONTENT_MIGRATION_APPLY_ENABLED=true` is combined with the CLI apply flag, a backup attestation, and an exact database-name confirmation. These controls do not replace separate operations approval or a tested coordinated database-plus-files restore. CI proves only synthetic behavior in a disposable database, never the VPS backup or configuration. See [Content graphic integration](content-graphic-integration.md#bounded-migration-execution) for batch, resume, conflict, and rollback contracts before any authorized execution.

For application rollback, first disable Content writes with the new artifact and restart it in read-only mode. Before starting a previous artifact, apply that artifact's own documented read-only environment; never roll back to an instance whose legacy write controls remain active. Retain additive migrations, media relations, frozen sessions, and current readers. Do not strip graphic data or restore a parser that discards unknown fields.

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
Private media has no direct `/media/` alias. The exact `/api/media` upload
location limits request bodies to 11 MiB by default; adjust it together with
`MEDIA_MAX_INPUT_BYTES` and the 1 MiB multipart envelope when those defaults
change.

Before changing the active configuration, back it up and compare the real
storage, derivative and public roots, including symbolic links:

```bash
sudo cp /etc/nginx/sites-available/slide-solution.conf \
  "/etc/nginx/sites-available/slide-solution.conf.bak.$(date +%Y%m%d%H%M%S)"
readlink -f "$MEDIA_STORAGE_DIR"
find "$MEDIA_STORAGE_DIR" /srv/slide-solution/apps/web/public -type l -ls
```

Remove any active private-media alias and move historical public media outside
every public root without changing its ownership or references. Validate and
reload, then keep the backup for rollback:

```bash
sudo nginx -t && sudo systemctl reload nginx
# Rollback, with BACKUP set to the saved configuration path:
sudo cp "$BACKUP" /etc/nginx/sites-available/slide-solution.conf
sudo nginx -t && sudo systemctl reload nginx
```

With a known test image, verify that its former direct URL returns 404, the
authorized `GET /api/media/{assetId}` route returns the expected bytes for the
owner, and an authenticated third party receives no file bytes. Repeat for a
thumbnail and a static derivative. These are runbook steps for an authorized
server, not changes executed by this repository change.

## 4. Database migrations & first deploy

```bash
cd /srv/slide-solution
sudo -u slide APP_DIR=/srv/slide-solution BRANCH=main scripts/deploy.sh
# test VMs: BRANCH=dev (any uncommitted local changes are reset)
```

`deploy.sh` = pull → `pnpm install --frozen-lockfile` → `prisma migrate deploy`
→ `pnpm build` → `systemctl restart` → health check on
`http://127.0.0.1:3001/login`.

### Recoverable scoring migration (2026-12-25)

Migration `20261225220000_recoverable_scoring` adds nullable
`GameSession.slideShownAt` and the `ScoreAttribution` table. It does not alter
or drop existing columns. Apply it during a window with no active game, after a
`pg_dump` backup. Validate both an empty database and a copy containing existing
sessions, answers and participants. Exercise concurrent reveal, timer/next and
rejoin attempts with at least two PostgreSQL connections; exactly one
attribution per participant and slide must commit, including zero-point rows.
Old timed rows can be recovered only when `phaseEndsAt` and the frozen slide
duration determine `slideShownAt`; other uncertain recalculations remain
blocked and must be reported rather than guessed.

To return to the previous application, stop the new artifact and restart the
previous build. The previous code ignores the additive column and table, so
leave them in place with their data and migration history; this also makes a
later roll-forward safe. If the attribution data itself must be discarded,
restore the pre-migration backup instead of dropping objects ad hoc. Never run
the new scoring writer against a restored old snapshot without repeating the
empty/existing-data and concurrency checks.

### Host authentication revocation migration (2026-12-26)

Migration `20261226000000_host_auth_revocation` adds `User.authVersion` as an
integer with default `0`. It is additive and does not rewrite existing rows.
Take a backup and validate the migration on both an empty database and a copy
with existing users. Existing signed cookies without a version are treated as
version `0`; changing a password increments the version, invalidates older
cookies and disconnects that host's connected sockets. Anonymous participant
reconnect tokens are unaffected.

To roll back, restart the previous application and leave the additive column
and migration history in place; the previous code ignores the column. Do not
drop it during the transition. A roll-forward reuses the stored versions, so
cookies issued before the most recent password change remain revoked.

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
