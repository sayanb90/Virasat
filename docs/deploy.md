# Deploying the API host on a VPS

How to run legaCrypt's API host on one Linux server (for example a Hostinger
VPS), from a clean machine to serving HTTPS, and how to upgrade, roll back,
back up and restore it. The app itself ships inside the phone. This server
is what the app talks to, and what the links in emails open.

What runs, all from `deploy/docker-compose.yml`:

| Service | What it is |
| --- | --- |
| `api` | The `BUILD_TARGET=api` build (`deploy/Dockerfile`). It holds every store in memory, keeps them in Postgres, and runs the check-in job hourly. |
| `db` | Postgres 16, on a named volume. Not reachable from outside. |
| `caddy` | HTTPS on 443 (and 80 to redirect), with a Let's Encrypt certificate it renews itself. Only with `COMPOSE_PROFILES=caddy`; a server that already runs nginx uses that instead (§3b). |
| `backup` | A `pg_dump` at start and every night, kept 14 days in `deploy/backups/`. |

**One API process per database.** Never scale `api` past one: start-up
refuses a second (runbook §2, blocker 1).

---

## 1. The server, once

Any Ubuntu 22.04 or 24.04 VPS with 2 GB of memory or more. As root:

```bash
# A user to run things as, and SSH keys only.
adduser --disabled-password --gecos "" legacrypt
usermod -aG sudo legacrypt
mkdir -p /home/legacrypt/.ssh && cp ~/.ssh/authorized_keys /home/legacrypt/.ssh/
chown -R legacrypt:legacrypt /home/legacrypt/.ssh
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl restart ssh

# Firewall: SSH and web only.
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
ufw --force enable

# Docker, from Docker's own repository.
curl -fsSL https://get.docker.com | sh
usermod -aG docker legacrypt

# Security updates install themselves.
apt-get install -y unattended-upgrades
```

Hostinger's panel may have its own firewall as well. If so, open the same
four ports there.

## 2. DNS

For legaCrypt this is done: `legacrypt.tensortlabs.com` points at the
Hostinger VPS (201.18.200.86), in Hostinger's DNS for `tensortlabs.com`.

At your domain's DNS provider, add an **A record** for the API's name (for
example `api.yourdomain.com`) pointing at the server's IPv4 address. Add an
AAAA record too if the server has IPv6. Wait until
`dig +short api.yourdomain.com` answers with the server's address: Caddy
cannot get a certificate before that.

## 3. First deploy

As `legacrypt`:

```bash
git clone https://github.com/<owner>/Virasat.git ~/legacrypt
cd ~/legacrypt/deploy
cp .env.example .env
chmod 600 .env
```

Fill in `.env`:

- `API_DOMAIN` and `APP_URL`: the name from step 2.
- `POSTGRES_PASSWORD` and `AUTH_SERVER_SECRET`: generate each once with
  `openssl rand -hex 32`. **Never change `AUTH_SERVER_SECRET`** afterwards
  (runbook §4.1).
- Email, Google and push settings: from the accounts in runbook §3. Email
  is Brevo from `no-reply@legacrypt.tensortlabs.com` (runbook §5.1, from
  SCRUM-230). A production server refuses to start with
  `EMAIL_DRIVER=console`, which sends nothing, unless `ALLOW_CONSOLE_EMAIL=1`
  says it is a throwaway server. Never set that on the real one.

- `COMPOSE_PROFILES`: the example ships it commented out, which is right for
  the Hostinger VPS, whose nginx already serves `tensortlabs.com`: follow §3b
  before starting. Uncomment `COMPOSE_PROFILES=caddy` only on a server with
  nothing else on ports 80 and 443.

Then:

```bash
docker compose up -d --build
docker compose ps                      # all four "running"; api "healthy"
curl -s https://api.yourdomain.com/api/health
# {"success":true,"database":"up"}
```

Then run the smoke tests in runbook §6.4 against the host.

**Keep a copy of `deploy/.env` off the server**, in a password manager. It
holds the only copy of `AUTH_SERVER_SECRET` and the database password.

## 3b. Behind the server's own nginx

For a server that already runs websites with nginx, as the Hostinger VPS
does. Caddy stays off, and the API listens on `127.0.0.1:3100` only
(`API_LOCAL_PORT`), so nothing but this machine can reach it. nginx is the
one proxy in front of it, which is what `TRUSTED_PROXY_HOPS=1` means.

```bash
cd ~/legacrypt
sudo mkdir -p /var/www/legacrypt && sudo cp -r site/. /var/www/legacrypt/
sudo cp deploy/nginx/legacrypt.conf /etc/nginx/sites-available/legacrypt.tensortlabs.com
sudo ln -s /etc/nginx/sites-available/legacrypt.tensortlabs.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d legacrypt.tensortlabs.com --redirect
```

If `certbot` is missing: `sudo apt install certbot python3-certbot-nginx`.
It adds the HTTPS block and the redirect to that file, and renews the
certificate on its own, as it does for the server's other sites.

The same host also serves the public website, the static pages in `site/`
(plain HTML and CSS, no scripts), from `/var/www/legacrypt`. The file sends
`/api`, `/handover`, `/welcome`, `/_next` and `/fonts` to the API and gives
anything else to the website first, then to the API. To change the website,
`git pull` and copy `site/.` over `/var/www/legacrypt` again; nginx needs no
reload for that.

`deploy/nginx/legacrypt.conf` raises nginx's request limit to 64 MB, because a
Beneficiary's family copy is uploaded in one request and nginx refuses
anything over 1 MB by default. If you change `API_LOCAL_PORT`, change the
`proxy_pass` port in the file to match.

Then, from §3: `docker compose up -d --build` and the health check.

## 3c. Telling legaCrypt about bounced emails

legaCrypt takes an Owner's silence as a sign that something may have
happened. That is only fair while our emails reach them, so Brevo must tell
the server what became of each one.

1. Put a new secret in `deploy/.env` as `BREVO_WEBHOOK_TOKEN`
   (`openssl rand -hex 32`; under 32 characters it is refused), then
   `docker compose up -d api`. If it is missing, the API says so in its log
   when it starts, and refuses every report.
2. In Brevo: your account name (bottom left) → **Integrations → Webhooks →
   Add webhook → Outbound webhook**.
   - URL: `https://legacrypt.tensortlabs.com/api/email/webhook`
   - Authentication: **Token authentication**, with the value of
     `BREVO_WEBHOOK_TOKEN`
   - Sending: one at a time (batches work too)
3. Event category **Transactional email**. Leave on exactly these, and turn
   the others off:
   **Delivered, Soft bounced, Hard bounced, Invalid email, Blocked, Spam,
   Unsubscribed**.
   Never leave out Delivered: it is how legaCrypt learns that an address works
   again.
4. Use **Send test request** on one event. Brevo should show a 200 answer. On
   401 the token did not arrive as `Authorization: Bearer <token>`: choose no
   authentication instead and add a header named `X-Legacrypt-Webhook-Token`
   with the same value.

The same webhook can be made with Brevo's API (`POST /v3/webhooks`), with
`"type": "transactional"`, `"auth": {"type": "bearer", "token": "..."}` and
`"events": ["delivered", "softBounce", "hardBounce", "invalid", "blocked",
"spam", "unsubscribed"]`.

What legaCrypt does with it:

- **The Owner's address does not work:** the 21 days before a release are put
  on hold unless their phone took the alert, and start again in full when a
  warning gets through. The job log says `release held`. Reminders also go
  to their phone, and the people they named are told that we cannot reach
  them, not that they have not answered.
- **A Witness's or Beneficiary's address does not work:** the app asks the
  Owner to correct it.

**An address that bounced stays blocked in Brevo**, so it cannot recover by
itself: after a hard bounce or a spam complaint Brevo sends nothing more
there, and reports every later email as blocked. When the person's mailbox
works again, unblock it: **CRM → Contacts →** the person **→ Preferences →
Transactional emails → Subscribed**, or `DELETE
/v3/smtp/blockedContacts/{email}` with the API. The next email that arrives
clears the warning in legaCrypt. Do not unblock someone who asked not to be
written to.

## 4. Upgrading

```bash
cd ~/legacrypt && git pull
cd deploy
docker compose exec backup sh -c 'pg_dump -Fc > /backups/pre-upgrade-$(date -u +%Y%m%dT%H%M%SZ).dump'
docker compose up -d --build api
curl -s https://api.yourdomain.com/api/health
```

The API stops gracefully: it writes everything pending to the database
first. While the new one starts (a few seconds), Caddy answers 502. The app
retries.

Database migrations run when the API starts. They only add, so an older
build still runs on a newer schema.

## 5. Rolling back

```bash
cd ~/legacrypt && git checkout <the previous release tag or commit>
cd deploy && docker compose up -d --build api
```

If the bad release damaged data, restore the backup taken before the
upgrade (§7).

## 6. Watching it

```bash
docker compose logs -f api             # [data], [check-in job] (a line an hour), email failures
docker compose logs backup             # one line per nightly backup
ls -lh backups/                        # the last 14 days
```

Point an uptime monitor (UptimeRobot, Better Stack or similar) at
`https://api.yourdomain.com/api/health`. It answers 503 when the database is
unreachable.

## 7. Backups and restore

`backup` writes `backups/legacrypt-<time>.dump` when it starts and every night
at `BACKUP_HOUR_UTC`, and deletes dumps older than `BACKUP_KEEP_DAYS`.

**Copy them off the server.** A backup on the same disk does not survive the
server. For example, nightly from another machine:

```bash
rsync -a legacrypt@<server>:legacrypt/deploy/backups/ ~/legacrypt-backups/
```

The dumps hold what the database holds: password hashes, wrapped keys and
vault ciphertext, never a password or a vault key. They are still sensitive
(account emails, names), so keep the copies encrypted at rest.

To restore one (this replaces everything in the database):

```bash
cd ~/legacrypt/deploy
./restore.sh backups/legacrypt-2026-12-04T210000Z.dump
curl -s https://api.yourdomain.com/api/health
```

`restore.sh` stops the API first, because the API would otherwise write its
in-memory state back over the restore. It restores, then starts the API,
which loads the restored records.

**Test a restore** once before launch and after any change to this kit, on
a scratch server or locally with the same compose file, never on the
production stack. `scripts/stack-check.ts` plays a real Owner against the
API and reads the emailed codes from the logs, so the scratch stack runs with
`EMAIL_DRIVER=console` and `ALLOW_CONSOLE_EMAIL=1`. The API listens on
`127.0.0.1:3100` (`API_LOCAL_PORT`), so no certificate is needed. From the
repository root, with Node and `npm ci`:

```bash
export STACK_URL=http://127.0.0.1:3100
run() { node --require ./tests/unit/setup.cjs scripts/stack-check.ts "$@"; }

run restart          # sign up, add a note, restart the API, sign in, read it
run create           # an Owner and a note to look for after the restore
sleep 2              # the write after the answer has landed
(cd deploy && docker compose exec -T backup sh -c 'pg_dump -Fc > /backups/drill.dump')
(cd deploy && docker compose down -v && docker compose up -d)   # an empty server
(cd deploy && ./restore.sh backups/drill.dump)
run verify           # signs in as that Owner and reads the note back
```

With `COMPOSE_PROFILES=caddy` the API is also on `https://localhost`: copy
Caddy's root certificate out
(`docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/caddy.crt`),
`export NODE_EXTRA_CA_CERTS=/tmp/caddy.crt` and set `STACK_URL=https://localhost`.

Last run: 11 December 2026 on the renamed kit, all three steps passed.

## 8. Moving to a new server

1. On the old server: `docker compose stop api`, then take a final dump
   (§4's `pg_dump` line).
2. On the new server: steps 1 and 3, with the same `.env`.
3. `./restore.sh` the final dump.
4. Point the DNS record at the new address.
