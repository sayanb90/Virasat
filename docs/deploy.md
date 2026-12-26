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
| `backup` | An encrypted backup at start and every night, kept 14 days in `deploy/backups/`. This server cannot open them (§7). |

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
- `HANDOVER_PIECE_KEY`: another `openssl rand -hex 32`. While a release waits
  its 21 days, the server holds the parts of the code that a Witness and a
  Beneficiary sent; this key encrypts them in the database, so a stolen
  database or backup does not open the family's PDFs. It does not protect
  against someone who controls the running server, which has to have the key
  to send the code. The server refuses to start without it.
  - Never store it with the backups: together they open what each keeps shut.
  - To change it, put the old key in `HANDOVER_PIECE_KEY_OLD`, a new one in
    `HANDOVER_PIECE_KEY`, and `docker compose up -d api`. Remove the old one
    after six months.
  - If it is lost, make a new one and start. Any release under way goes on:
    its Witness and Beneficiary get an email asking them to confirm again, and
    the notes go once they have. Putting the old key back also works.
- Push may be left out at first: the server starts, says at start which phones
  it cannot alert, and never counts an alert it did not send as a warning to
  the Owner. Email may not be left out.
- Email, Google and push settings: from the accounts in runbook §3. Email
  is Brevo from `no-reply@legacrypt.tensortlabs.com` (runbook §5.1, from
  SCRUM-230). A production server refuses to start with
  `EMAIL_DRIVER=console`, which sends nothing, unless `ALLOW_CONSOLE_EMAIL=1`
  says it is a throwaway server. Never set that on the real one. It refuses
  `EMAIL_REDIRECT_TO` too, which would send everyone's email to one inbox.

- `BACKUP_PUBLIC_KEY`: from §7, "The two keys". Nothing starts without it,
  so that a server can never run without backups, or with readable ones.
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
holds the only copy of `AUTH_SERVER_SECRET`, `HANDOVER_PIECE_KEY` and the
database password. The private backup key (§7) is not in it, and must never be
on the server.

## 3b. Behind the server's own nginx

For a server that already runs websites with nginx, as the Hostinger VPS
does. Caddy stays off, and the API listens on `127.0.0.1:3100` only
(`API_LOCAL_PORT`), so nothing but this machine can reach it. nginx is the
one proxy in front of it, which is what `TRUSTED_PROXY_HOPS=1` means.

```bash
cd ~/legacrypt
sudo deploy/publish-site.sh /var/www/legacrypt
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
`/api`, `/handover`, `/welcome`, `/plans`, `/_next` and `/fonts` to the API and gives
anything else to the website first, then to the API. To change the website,
`git pull` and run `deploy/publish-site.sh /var/www/legacrypt` again; nginx
needs no reload for that.

**Never copy `site/` by hand.** The pages say `[[COMPANY_NAME]]` and so on
where a fact about the company belongs. `publish-site.sh` fills them in from
`deploy/site-details.txt`, where each is written once, and refuses to publish
while one is blank. Fill that file in, commit it, and test it with
`deploy/publish-site.sh --check`. It holds nothing secret.

The privacy policy, terms, refund policy and account-deletion page are drafts
until a lawyer has read them (SCRUM-43, `docs/legal-brief.md`). They describe
what the code does, so a change to what is stored, sent or deleted needs a
change there too, and a new date at the top of the page.

`deploy/nginx/legacrypt.conf` raises nginx's request limit to 64 MB, because a
note with a 12 MB file, the largest the app accepts, is about 50 MB on its
way to the server, and nginx refuses anything over 1 MB by default. If you change `API_LOCAL_PORT`, change the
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
docker compose run --rm --build backup now
docker compose up -d --build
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
unreachable, and also when changes have been waiting unsaved for more than
three minutes: then it says `"saving":"behind"`. (A save takes less than a
second, and a restart of the database or the server a minute or two.)

If it says `behind`, look for `[data]` in `docker compose logs api`:

- `write to postgres failed`: the database is away or full. Mend that and
  everything waiting is saved by itself.
- `could not save <store> #<number>`: one record is refused. All others are
  saved. The line names no person; send it to the developers.

**Do not restart or upgrade the API while it says `behind`.** What waits is
only in its memory. Until it is saved, the app tells people "We could not save
this just now", and reading notes, signing in and "I am here" go on working.

## 7. Backups and restore

`backup` writes `backups/legacrypt-<time>.dump.age` when it starts and every
night at `BACKUP_HOUR_UTC`, and deletes those older than `BACKUP_KEEP_DAYS`.
`docker compose ps` shows it `unhealthy` when there has been none for a day.

### The two keys

Backups are locked with a pair of keys. The **public** key locks and is on the
server. The **private** key opens, and only you have it. So someone who breaks
into the server, or finds an old backup, cannot read one.

> **If you lose the private key, no backup can ever be opened again, by
> anyone. If someone else gets it, they can read them all.** Never put it on
> the server, in an email or in a chat.

Make the pair once, **on your own computer, not on the server**:

1. Install `age`. On Windows, open "Terminal" and type:
   `winget install FiloSottile.age`
   On a Mac with Homebrew, open "Terminal" and type:
   `brew install age`
2. Close Terminal, open it again, and type:
   `age-keygen`
   It shows three lines. Leave the window open.
3. Copy the line that starts with `AGE-SECRET-KEY-1` into your password
   manager. Name it "legaCrypt backup PRIVATE key".
4. Write the same line on paper too, check it letter by letter, and keep the
   paper where you keep your will or passport.
5. Copy the part that starts with `age1`. That is the public key; it is not
   secret. On the server, open the settings:
   `nano ~/legacrypt/deploy/.env`
   and put it after `BACKUP_PUBLIC_KEY=`. Save with Ctrl+O, Enter, Ctrl+X.
6. On the server, go to the folder:
   `cd ~/legacrypt/deploy`
7. Make a backup now:
   `docker compose run --rm --build backup now`
   It must end with `[backup] wrote`. If it says `FAILED`, it says why.
8. Start everything with the new setting:
   `docker compose up -d --build`
9. If this server made backups before they were encrypted, delete those:
   `sudo find backups -name '*.dump' -delete`
   Delete any copies of them elsewhere too.
10. Close the window from step 2.

**Copy the backups off the server.** One on the same disk does not survive the
server. For example, nightly from another machine:

```bash
rsync -a legacrypt@<server>:legacrypt/deploy/backups/ ~/legacrypt-backups/
find ~/legacrypt-backups -name '*.dump.age' -mtime +14 -delete
```

The second line matters: the privacy policy says every backup is deleted
after about 14 days, so a copy may not outlive that. If you change
`BACKUP_KEEP_DAYS`, change this line and the policy too.

### Putting a backup back

This replaces everything in the database with what it was at that time.

1. On the server: `cd ~/legacrypt/deploy`
2. Keep today's state first, in case: `docker compose run --rm backup now`
3. See what there is: `ls -lh backups/`
4. Put one back, with its own name in place of this one:
   `./restore.sh backups/legacrypt-2026-12-04T210000Z.dump.age`
5. It asks for the private key. Paste it from your password manager and press
   Enter. Nothing shows as you paste. It is used once and kept nowhere.
6. It must end with `Restored`. If it says `FAILED`, nothing was changed.
7. Check: `curl -s https://api.yourdomain.com/api/health`

`restore.sh` stops the API meanwhile, because the API would otherwise write its
in-memory state back over the restore. If you ever restore on a server you do
not trust, make a new pair of keys afterwards: that server saw the old one. An
account deleted since that backup was made is back: delete it again (§9).

**Test a restore** once before launch and after any change to this kit, on
a scratch server or locally with the same compose file, never on the
production stack, and with a pair of keys made for the test. `scripts/stack-check.ts` plays a real Owner against the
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
(cd deploy && docker compose run --rm backup now)
(cd deploy && docker compose down -v && docker compose up -d)   # an empty server
(cd deploy && ./restore.sh backups/<the file it wrote>)
run verify           # signs in as that Owner and reads the note back
```

With `COMPOSE_PROFILES=caddy` the API is also on `https://localhost`: copy
Caddy's root certificate out
(`docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/caddy.crt`),
`export NODE_EXTRA_CA_CERTS=/tmp/caddy.crt` and set `STACK_URL=https://localhost`.

Last run: 26 December 2026 with encrypted backups, all three steps passed.

## 8. Moving to a new server

1. On the old server: `docker compose stop api`, then take a final dump
   (`docker compose run --rm backup now`), and copy it to the new server's
   `deploy/backups/`.
2. On the new server: steps 1 and 3, with the same `.env`.
3. `./restore.sh` the final dump.
4. Point the DNS record at the new address.

## 9. Deleting an account someone has asked us to delete

The app cannot do this yet, so the website (`/delete-account/`) asks people to
email, and promises it within 30 days.

1. The email must come from the account's own address. Reply to it and wait
   for the answer, so that a forged email deletes nothing.
2. If they pay for a plan, stop it first. The script refuses otherwise.
3. On the server:

   ```bash
   cd ~/legacrypt && deploy/delete-account.sh someone@example.com
   ```

   It stops the API for a few seconds, removes the account, its notes, people,
   phones and billing link in one transaction, and blanks the names and
   addresses in the record of emails sent. If anything is wrong it changes
   nothing and says why.
4. Tell them it is done. Keep their request for a year, then delete it.

Backups lose the account as they expire, after 14 days.
