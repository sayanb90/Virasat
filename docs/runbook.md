# Runbook: what is built, and how to take it live

**Last updated:** 5 December 2026, on `feat/SCRUM-229-vps-deploy` (the API behind the VPS's own nginx).

This file answers two questions:

1. **What exists today**, and how far each part has been checked.
2. **What it takes to put Virasat in front of real people**, in order, with
   every account, setting and command.

The design behind each part is in [`authentication.md`](authentication.md) and
[`release-and-entitlement.md`](release-and-entitlement.md). The order of work
is in [`developmentPlan.md`](developmentPlan.md). This file is the operational
view of both.

### Keeping it current

- **Any change that alters what ships, or how it is deployed, updates this
  file in the same pull request.** That covers a new setting, a new external
  service, a new build step, or a status changing from "built" to "verified on
  a device".
- Change the status rows in §1, and the steps in §4–§7 they affect.
- Add a line to the change log (§10).
- Bump the "Last updated" line above.
- Never put a secret's value here. Name the setting and say where it is kept.

---

## 1. Status at a glance

Legend:
- ✅ verified: automated tests pass and, where it applies, it has run on a device or service.
- 🟡 built, not verified where it matters: it passes every check here, but has not run on a device or against the real service.
- ❌ not built.

### The product

| Part | Status | Where | What is missing |
| :--- | :--- | :--- | :--- |
| Encrypted notes, attachments, categories (India + international) | ✅ | `lib/vault`, `lib/crypto`, `lib/taxonomy` | |
| Backup export and restore | ✅ | `lib/vault/backup.ts` | |
| Witnesses (one or two, sent their email from the Owner's own mail) | ✅ | `app/witnesses`, `components/HolderList.tsx` | |
| Check-in ladder and escalation emails | 🟡 | `lib/state/heartbeatMachine.ts`, `lib/email/dispatch.ts`, `lib/jobs/daily.ts` | On the real clock, with the hourly check-in job (§2, blocker 2). Not yet run against a real inbox (SCRUM-230) |
| Release to Beneficiaries (handover by email) | 🟡 | `lib/handover`, `app/handover`, `app/api/handover` | A Witness and a Beneficiary confirm, 21 days with warnings, then a locked PDF and a separate code email (SCRUM-38/40/83). Not yet run against a real inbox (SCRUM-230), nor the mail-app hand-off on a phone (the device checklist) |
| Entitlement (what a lapsed subscription does) | ❌ | `release-and-entitlement.md` | Billing events are not yet applied to accounts |
| Billing (Razorpay) | 🟡 | `lib/billing` | Test-mode and live keys; a webhook registered with Razorpay |

### Signing in and the device (phases 1, 3, 4, 5)

| Part | Status | Where | What is missing |
| :--- | :--- | :--- | :--- |
| Email + password, two-tier sign-in, both recovery paths | ✅ | `lib/auth` | |
| Argon2id for passwords; older accounts upgraded at next sign-in | ✅ | `lib/crypto/kdfPolicy.ts`, `lib/crypto/keys.ts` | |
| Per-network rate limits | ✅ | `lib/auth/rateLimit.ts` | `CLIENT_IP_HEADER` and `TRUSTED_PROXY_HOPS` set for the real host |
| Change password, your phones, recovery banner | ✅ | `app/settings`, `components/settings` | |
| iOS and Android apps (Capacitor 8) | 🟡 | `ios/`, `android/` | Compiled in CI; never run. The device checklist (§6.5) |
| Keys in Secure Enclave / Keystore, one-prompt unlock, PIN fallback | 🟡 | `lib/device/native.ts`, `VirasatDevicePlugin.swift/.java` | The device checklist. Android's one-prompt unlock most of all |
| Apple, Google, Facebook sign-in | 🟡 | `lib/auth/providers/native.ts`, `lib/auth/socialSheets.ts` | Provider accounts (§3); one sign-up and sign-in each on a device |
| Sign in with Apple on Android | ❌ | | An Apple Services ID and a redirect endpoint on the API host |
| Push alerts (recovery started) | 🟡 | `lib/push` | APNs key, Firebase project; one real alert on each platform |
| Universal / app links for Owner emails | ❌ | | Emails linking to `/heartbeat`, `/settings`, `/claim` reach a 404 on the API host |
| App icons and splash screens | ❌ | `ios/App/App/Assets.xcassets`, `android/app/src/main/res` | Capacitor's defaults are still in place |

### Platform

| Part | Status | Where | What is missing |
| :--- | :--- | :--- | :--- |
| Static app build + separate API host | ✅ | `next.config.ts`, `proxy.ts` | |
| CORS for the apps' origins only | ✅ | `proxy.ts` | |
| Email (Brevo) | 🟡 | `lib/email` | Code done (SCRUM-230): retries, refuses to start unconfigured. Waiting on a Brevo account with `legacrypt.tensortlabs.com` authenticated (§5.1) and every template checked in a real inbox |
| **Persistence** | 🟡 | `lib/persistence/postgres.ts`, `lib/persistence/rows.ts`, `instrumentation-node.ts` | Postgres with `DATABASE_URL`: one row per record, written after every API answer. Tested against a real database in CI, and in the Docker Compose stack (restart and restore drills, SCRUM-229); not yet run on the production host |
| Mock data | ✅ | `lib/dev/mockDb.ts`, `scripts/mock-db.ts` | `npm run db:mock` (§8.1) |
| Tests and CI | ✅ | `tests/unit`, `features`, `e2e`, `.github/workflows` | |

---

## 2. Blockers before any real user

None of these can be configured away. Each one is code to write first. Until
all are done, run Virasat only with test data.

1. **Persistence.** Done in SCRUM-37: with `DATABASE_URL` set, every store
   is kept in Postgres (`lib/persistence/postgres.ts`).
   - The stores stay in memory as the working set. Each record (an account,
     a session, a vault, an email sent) is one row in `records`, loaded at
     start and written back when it changes: right after every API answer,
     once a second as a backstop, and on SIGTERM. A write is one
     transaction.
   - **One API process per database.** Start-up takes an advisory lock and
     refuses to run while another process holds it. More than one process
     needs the stores to query Postgres directly, behind the same seams.
   - Migrations (`lib/persistence/migrations.ts`) run at start, or with
     `npm run db:migrate`.
   - A production server without `DATABASE_URL` (or `DATA_FILE`) refuses to
     start; so does one with a database and no `AUTH_SERVER_SECRET`.
   - Rate-limit counters are not saved; a restart resets them.
   - Backups: nightly `pg_dump`, kept 14 days, and `deploy/restore.sh`
     (`docs/deploy.md` §7). Copy them off the server.
2. **A real clock for the check-in ladder.** Done in SCRUM-227.
   - Elapsed days are counted from `lastCheckInDate` on the server clock.
     `simulatedElapsedDays` survives only as another name for the same
     number: setting it (the test time-machine, `/api/scheduler`, still
     404 in production) moves `lastCheckInDate`.
   - The check-in job (`lib/jobs/daily.ts`) runs inside the API process,
     30 seconds after start and then hourly, over every Owner: it settles
     expired vacation holds and sends what is due. It is safe to repeat; the
     outbox sends each email once. `CHECK_IN_JOB=off` turns it off.
   - Only the latest step due is sent. Earlier unsent steps are recorded as
     `skipped` in the outbox and never sent, so an Owner first seen late
     (or anyone after the job was down) gets one reminder, not a burst.
   - Fixed with it: reminder emails were keyed on the step alone
     (`ladder:notif-p1-1`), so one Owner's reminder marked the same step
     as sent for every other Owner, and for every later cycle. They are now
     keyed on the Owner's check-in cycle.
3. ~~**Release delivery** (phase 3b).~~ Done in SCRUM-38: see §1.
4. **Entitlement.** What a lapsed subscription does must be applied, with
   "uncertainty resolves to hold" (`release-and-entitlement.md` §4).
5. **Upgrade Next.js.** Done in SCRUM-228: `next` 16.5.0 clears the critical
   advisories (remote code execution in the image optimiser and `next/og`)
   and the high ones in `sharp` and `source-map-js`. CI now fails on any high
   or critical advisory in production dependencies
   (`npm audit --omit=dev --audit-level=high`). Left: a high advisory in
   `tar`, used only by `@capacitor/cli` on build machines; its fix needs
   Capacitor 9.
6. **The device checklist** (§6.5), on the iOS Simulator and an Android
   emulator, then one real phone of each.
7. **Confirm the app id `com.virasat.app`.** It cannot change after the first
   store upload.

Known gaps that are not blockers, but should be closed before a wide launch:
- Universal/app links for Owner emails.
- Sign in with Apple on Android.
- Real icons.

---

## 3. Accounts and credentials to obtain

Get these early: several involve review queues.

| Service | What to set up | Gives you | Goes into |
| :--- | :--- | :--- | :--- |
| A domain + HTTPS hosting | **`legacrypt.tensortlabs.com`** (decided 5 Dec 2026), on the Hostinger VPS | The API, and the pages email links open | `NEXT_PUBLIC_API_BASE`, `APP_URL` |
| **Apple Developer Program** | Team; App ID `com.virasat.app` with the **Sign in with Apple** and **Push Notifications** capabilities; an APNs auth key (`.p8`) | Signing, TestFlight, App Store, Sign in with Apple, push | `APPLE_CLIENT_IDS`, `APNS_*` |
| **Google Cloud** | OAuth consent screen; OAuth client ids: **iOS** (bundle id), **Android** (package + the signing key's SHA-1), **Web** (the "server" id Android's sheet is given) | Google sign-in | `GOOGLE_CLIENT_IDS`, `NEXT_PUBLIC_GOOGLE_*`, `GOOGLE_IOS_URL_SCHEME` |
| **Meta for Developers** | An app with Facebook Login; **app review for the `email` permission**; the client token | Facebook sign-in | `FACEBOOK_*`, `NEXT_PUBLIC_FACEBOOK_*` |
| **Firebase** | A project with the Android app registered; `google-services.json`; a service account with the FCM role | Android push | `android/app/google-services.json` (not committed), `FCM_SERVICE_ACCOUNT_JSON` |
| **Email provider**: Brevo (free: 300 emails a day) | An account and an API key (`xkeysib-…`); `legacrypt.tensortlabs.com` authenticated with the records in §5.1. Optional: a Resend account (free: 100 a day) only for messages with big files, see `EMAIL_ATTACHMENT_DRIVER` | Codes, recovery notices, the check-in ladder, the release | `EMAIL_DRIVER`, `EMAIL_FROM`, `BREVO_API_KEY` |
| **Razorpay** | Account (KYC); API keys in test and live mode; a webhook to `https://<api host>/api/billing/webhook` | Payments | `BILLING_DRIVER`, `RAZORPAY_*` |
| **Google Play Console** | Developer account; app listing; the **data-safety form** | Android release | |
| **App Store Connect** | App record; the **privacy labels** (we collect name and email only) | iOS release | |

Keep every secret in the hosting platform's secret store or the CI's
encrypted secrets, never in the repository. `.env.example` lists each
setting with comments.

---

## 4. Configuration reference

**When** a setting is read matters. `NEXT_PUBLIC_*` settings are baked into the
app bundle when it is built; changing them means a new app build and a store
release. Everything else is read by the API host at runtime.

### 4.1 API host, runtime

| Setting | Production value | Notes |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Set by `next start`. Turns the stub sign-in driver off. |
| `CHECK_IN_JOB` | unset | `off` stops the hourly check-in job (§2, blocker 2). Leave it unset in production. |
| `DATABASE_URL` | `postgres://…` | Required. One API process per database. Without it a production server refuses to start (`ALLOW_MEMORY_ONLY=1` overrides, for a throwaway demo only). |
| `NEXT_MANUAL_SIG_HANDLE` | `true` | Set by `deploy/Dockerfile`. Without it, Next exits on SIGTERM before the last database write, losing the last second of changes. The server logs a warning when it is missing. |
| `APP_URL` | `https://legacrypt.tensortlabs.com` | Links in emails. The API host is the only web server. A production server refuses to start unless it is an `https://` address. |
| `AUTH_SERVER_SECRET` | a long random value, fixed forever | Keys the fake salts for unknown emails. Changing it later reveals which emails had accounts. Set with persistence. |
| `EMAIL_DRIVER` | `brevo` | `console` (default) prints and sends nothing, so a production server refuses to start with it, or without the matching key (`ALLOW_CONSOLE_EMAIL=1` overrides, for a throwaway server such as the restore drill only). `resend` and `sendgrid` also work. |
| `EMAIL_ATTACHMENT_DRIVER` | unset, or `resend` | Sends the messages that carry files (a Beneficiary's PDF at release) through another provider. Set it if Brevo refuses large files (§5.1). Must be ready too, or the server will not start. |
| `EMAIL_FROM` | `Virasat <no-reply@legacrypt.tensortlabs.com>` | Must be on the verified domain. Required in production. |
| `BREVO_API_KEY` / `RESEND_API_KEY` / `SENDGRID_API_KEY` | secret | The one matching each driver in use. Kept only in the server's `deploy/.env`. |
| `AUTH_PROVIDERS_DRIVER` | `native` | Checks real Apple / Google / Facebook tokens. |
| `APPLE_CLIENT_IDS` | `com.virasat.app` | Comma-separated if a Services ID is added later. |
| `GOOGLE_CLIENT_IDS` | `<ios id>,<web id>` | Android's tokens carry the web id. |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | secret | `FACEBOOK_GRAPH_VERSION` defaults to `v23.0`; Meta retires versions about every two years. |
| `PUSH_DRIVER` | `native` | `console` (default) logs only. |
| `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC` | secret / `com.virasat.app` | `APNS_SANDBOX=1` only for development builds. |
| `FCM_SERVICE_ACCOUNT_JSON` | secret | The whole key file, as one value. |
| `BILLING_DRIVER` | `razorpay` | `stub` (default) moves no money. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | secret | Test and live mode have different values. |
| `CLIENT_IP_HEADER`, `TRUSTED_PROXY_HOPS` | to match the host | Default `x-forwarded-for`, `1`. If wrong, the per-network limits count the proxy (everyone shares one limit) or trust a forged address. |

**Must never be set in production:**
- `VIRASAT_E2E` opens the test routes (reset, codes, the clock and the scheduler time-machine) and lists every account's email outbox and billing ledger to any signed-in caller.
- `CORS_ALLOWED_ORIGINS` allows extra origins, for the test harness only.
- `STUB_WEBHOOK_SECRET`.
- `AUTH_PROVIDERS_DRIVER=stub`.

**Development and staging only:**
- `DATA_FILE` saves every store to this JSON file and loads it at start,
  instead of a database. Ignored when `DATABASE_URL` is set. If others can reach the
  server, set `AUTH_SERVER_SECRET` too: otherwise the fake salts change on
  every restart, which tells an observer which addresses are real.
- `EMAIL_REDIRECT_TO` delivers every email to this one address instead, with
  the intended recipient in the subject and the first line. The outbox still
  records who it was meant for. For a provider sandbox that sends only to
  its own account, or a staging server with real-looking addresses.
- `SEED_INBOX`, `SEED_PASSWORD`: defaults for `npm run db:mock` (§8.1).

### 4.2 The app bundle, build time (`npm run build:native`)

| Setting | Value |
| :--- | :--- |
| `NEXT_PUBLIC_API_BASE` | `https://<api host>`. The build refuses to run without it. |
| `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID` | Google client ids. A provider without its id is not offered. |
| `NEXT_PUBLIC_FACEBOOK_APP_ID`, `NEXT_PUBLIC_FACEBOOK_CLIENT_TOKEN` | Meta app id and client token. |

`NEXT_PUBLIC_NATIVE=1` is set by the script itself; never set it by hand.

### 4.3 The iOS project, build settings

Set these in the App target in Xcode, or on the `xcodebuild` command line:

- `FACEBOOK_APP_ID`
- `FACEBOOK_CLIENT_TOKEN`
- `GOOGLE_IOS_URL_SCHEME`: the reversed iOS client id, `com.googleusercontent.apps.<…>`

Until `FACEBOOK_APP_ID` is set, the Facebook SDK never starts.

---

## 5. Deploying the API host

The same repository builds the API host (`BUILD_TARGET=api`). It serves `/api`,
plus the pages a browser opens from an email:
- `/handover` (a Witness or Beneficiary, from the Owner's email) and
  `/handover/stop` (the Owner's "I am here")
- `/welcome/recover/cancel`

Every other app screen is a 404 there by design. The app itself ships inside
the phone.

**On a VPS, use the deploy kit:** `deploy/` runs the API, Postgres, HTTPS
(Caddy) and nightly backups with Docker Compose. `docs/deploy.md` takes a
clean Ubuntu server to serving, and covers upgrades, rollback and restore.
The steps below are what the kit does, for any other host.

1. **Prepare the host:** Node 22, Postgres 16, HTTPS, the settings in §4.1
   in its secret store. `GET /api/health` answers 200 when the API and the
   database are up, 503 when the database is not.
2. **Build and start:**
   ```bash
   npm ci
   npm run build:api
   npm run start            # next start; put it behind the platform's proxy
   ```
3. **Set `TRUSTED_PROXY_HOPS`** to the number of proxies that append to
   `X-Forwarded-For` (usually 1). Use `CLIENT_IP_HEADER` if the platform
   names the client in another header (for example `cf-connecting-ip`).
4. **Register the Razorpay webhook** at `https://<api host>/api/billing/webhook`
   with `RAZORPAY_WEBHOOK_SECRET`.
5. **Run the smoke tests in §6.4.**
6. **The check-in job needs nothing scheduled:** it runs inside the API process (§2, blocker 2). Keep exactly one API process running.

### 5.1 The sending domain

Email goes out through Brevo from `no-reply@legacrypt.tensortlabs.com`.

1. In Brevo, open Senders, Domains & Dedicated IPs, then Domains, and add
   `legacrypt.tensortlabs.com`.
2. Brevo shows the DNS records to add. Add them in Hostinger, in the DNS
   zone of `tensortlabs.com`. Hostinger wants each name relative to
   `tensortlabs.com`, as in the table. **The values come from Brevo's
   screen**; Brevo's wizard changes, so where it shows something different
   from the table, follow the wizard.
3. Press Authenticate in Brevo; it usually takes minutes.
4. Make an API key (SMTP & API, then API Keys) and put it only in the
   server's `deploy/.env` as `BREVO_API_KEY`.

| Type | Name | Value | What it does |
| :--- | :--- | :--- | :--- |
| TXT | `legacrypt` | `brevo-code:…` from Brevo | Shows the domain is yours |
| TXT or two CNAME | `mail._domainkey.legacrypt`, or `brevo1._domainkey.legacrypt` and `brevo2._domainkey.legacrypt` | from Brevo | DKIM: signs each message |
| TXT | `_dmarc.legacrypt` | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` | DMARC. Raise to `p=quarantine` after a week of clean sends |

Anyone can check that the records are published:

```bash
dig +short TXT legacrypt.tensortlabs.com
dig +short TXT mail._domainkey.legacrypt.tensortlabs.com
dig +short CNAME brevo1._domainkey.legacrypt.tensortlabs.com
dig +short TXT _dmarc.legacrypt.tensortlabs.com
```

**Turn off link and open tracking for transactional email**, in Brevo's
transactional settings. Tracking rewrites each link to go through Brevo
first. Some of our links carry a secret after the `#` (the stop link in a
release warning, the recovery cancel link); a rewritten link would send that
through a third party, or lose it.

**Checks that need a real account** (SCRUM-230, with the template checks).
Nothing here can be tested without one:
- A new Brevo account is checked by Brevo before it may send (the API
  answers `account_under_validation` until then). Allow a day.
- `no-reply@legacrypt.tensortlabs.com` must be accepted as a sender once the
  domain is authenticated. If Brevo asks for it to be validated by email,
  add a mailbox for it or send from an address that has one.
- Every link in a received email is on `legacrypt.tensortlabs.com`, not a
  Brevo address.
- A resend of the same message is not delivered twice (the `IdempotencyKey`
  header; the driver counts Brevo's `duplicate_request` as sent).
- **A family PDF over 4 MB.** Brevo's help centre says an attachment should
  stay under 4 MB and a message under 20 MB; its API reference gives no
  limit. A note can carry a file of any size, and one large file makes one
  large PDF. If Brevo refuses it, the message stays open in the outbox and
  the family never gets that copy. In that case set
  `EMAIL_ATTACHMENT_DRIVER=resend` (with a Resend account and
  `RESEND_API_KEY`): only the messages with files then go that way.

The free plan allows 300 emails a day. That is a limit on the day: the
reminders and the release wait for tomorrow once it is spent, and sign-up
codes fail until then. Move to a paid plan before it is reached.

A send that fails is tried again twice, a second and then four seconds
apart (lib/email/retry.ts). Past that it stays open in the outbox: the
hourly job sends a due reminder or a release again, and a person waiting
for a code can ask for another. Every failure is logged as
`[email] <kind> not sent via brevo: <reason>`, with the kind of email and
never the address.

**To roll back:** redeploy the previous build. The apps keep working against
an older API as long as no route they call was removed. Migrations only add,
so an older build runs on a newer schema; take a backup before every deploy
all the same.

---

## 6. Releasing the apps

### 6.1 Build the web bundle into both projects

```bash
NEXT_PUBLIC_API_BASE=https://<api host> \
NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID=… NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID=… \
NEXT_PUBLIC_FACEBOOK_APP_ID=… NEXT_PUBLIC_FACEBOOK_CLIENT_TOKEN=… \
npm run build:native        # static export + cap sync
```

### 6.2 iOS

1. `npx cap open ios`.
2. In Xcode, set the team and signing on the App target, and the build
   settings in §4.3.
3. Check that the Sign in with Apple and Push Notifications capabilities match
   the App ID. `App.entitlements` already declares both.
4. Archive, then upload to TestFlight.
5. Before review, fill in the privacy labels (name and email only; no
   tracking) and the Face ID usage reason (already in `Info.plist`).

### 6.3 Android

1. Put `google-services.json` in `android/app/`. It is not committed.
2. Create the upload key and set up Play App Signing. Register **both** the
   upload key's and Play's signing key's SHA-1 in the Google Android OAuth
   client, or Google sign-in will fail in release builds only.
3. `npx cap open android`, then build a signed App Bundle (`.aab`) and upload
   it to an internal testing track.
4. Fill in the data-safety form: name and email, encrypted in transit, no
   advertising id (the `AD_ID` permission is removed).

### 6.4 Smoke tests after every API deploy

```bash
API=https://<api host>
# The apps' origins get a preflight; anyone else does not.
curl -s -o /dev/null -w '%{http_code}\n' -X OPTIONS "$API/api/auth/login" \
  -H 'Origin: capacitor://localhost' -H 'Access-Control-Request-Method: POST'   # 204
curl -s -o /dev/null -w '%{http_code}\n' -X OPTIONS "$API/api/auth/login" \
  -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST'    # 403
# App screens are not served here; the email-link pages are.
curl -s -o /dev/null -w '%{http_code}\n' "$API/notes"                            # 404
curl -s -o /dev/null -w '%{http_code}\n' "$API/handover"                         # 200
# The test routes are closed.
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/api/test/reset"           # 404
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/api/scheduler"            # 404
# Up, and answering with Argon2id settings for an unknown address.
curl -s -X POST "$API/api/auth/prelogin" -H 'Content-Type: application/json' \
  -d '{"email":"nobody@example.com"}'                                         # "algorithm":"argon2id"
curl -s -o /dev/null -w '%{http_code}\n' "$API/api/auth/session"                 # 401 (up; no session)
```

### 6.5 The device checklist

The canonical list is in `developmentPlan.md` §1, phases 3 and 5. Run it on
the iOS Simulator (*Features → Face ID → Enrolled*) and an Android 11+
emulator with a fingerprint enrolled. Then run it on one real phone of each.
In short:

1. Sign up; Face ID / fingerprint is offered and works with one prompt.
2. Reopen the app, cancel the prompt, and check the PIN still works.
3. Add a face or fingerprint in the phone's settings. Expect a clear message
   and the PIN only. Settings can turn biometrics back on.
4. Both recovery paths complete. The Recovery Kit's 72-hour hold shows the
   banner, and the stop link works.
5. Apple (iOS), Google and Facebook each sign up and sign in.
6. Turn alerts on and start a recovery from another phone; the alert arrives
   and names nothing in the vault.
7. The app switcher shows the cover (iOS) or a blank card (Android).
8. After a reload under memory pressure (iOS), the app returns to unlock.
9. After uninstalling and reinstalling, the app starts signed out.
10. Remove a phone from another phone; its PIN stops working.

---

## 7. Pre-launch gate

Tick every line before the first real user:

- [ ] Blockers 1–7 in §2 are done.
- [ ] CI is green on the release commit: unit + Cucumber with the coverage
      gate, Playwright (split topology), iOS and Android builds.
- [ ] `npm audit --omit=dev` shows no critical or high advisory.
- [ ] Every setting in §4.1 is set in production, and none of the "never set"
      ones are.
- [ ] The smoke tests in §6.4 pass against production.
- [ ] The device checklist (§6.5) passes on real phones, with production
      settings.
- [ ] An email from production reaches a Gmail and an Outlook inbox (not
      spam): a sign-up code, and a "recovery started" notice.
- [ ] One real payment, and its refund, in Razorpay live mode.
- [ ] The store listings, privacy labels and data-safety form are approved.

---

## 8. Operations

- **Logs to watch:**
  - `[push] not delivered` (an alert channel failing)
  - email driver failures in the outbox (`status: failed`)
  - spikes of 429s (attack, or a wrong `TRUSTED_PROXY_HOPS` making everyone
    share one limit)
- **Rotating a secret:**
  - **Provider and push keys** (Apple `.p8`, FCM service account, Facebook
    secret, Razorpay keys, email key): add the new one, deploy, then revoke
    the old.
  - **`AUTH_SERVER_SECRET`** is never rotated: rotating it reveals which
    emails had accounts.
- **A lost phone:** the Owner removes it from Settings → Your phones on
  another device. That ends its sign-ins and its PIN at once.
- **A suspected break-in on an account:** the Owner changes the password,
  which signs out everything else. A Recovery Kit recovery in progress is
  stopped from the banner or the emailed link.
- **Facebook Graph version:** Meta retires each version about two years after
  release. Move `FACEBOOK_GRAPH_VERSION` before the date Meta announces.
- **Tuning the per-network limits:** `LIMITS` in `lib/auth/rateLimit.ts`.

### 8.1 Mock data

`npm run db:mock` builds six Owners through the real sign-up flow and the
real crypto, so their notes really decrypt, and saves them to a data file:

| Owner | Stage | What it shows |
| :--- | :--- | :--- |
| the inbox itself | healthy | Six notes, two Beneficiaries with a family copy each, one Witness sent their email and one not, a Recovery Kit |
| `+owner.gentle` | gentle reminder | |
| `+owner.urgent` | urgent reminder | |
| `+owner.critical` | final warning | |
| `+owner.released` | released | A request to its Beneficiary to check on the Owner (silence alone releases nothing) |
| `+owner.vacation` | on vacation | Nothing is sent |

Every Beneficiary and Witness is a plus-address of the same inbox
(`you+meera@gmail.com`), so all of it lands in one place. Every account has
the same password, printed at the end with the Recovery Kit code and the
link in each Witness's and Beneficiary's email from the Owner.

```bash
npm run db:mock -- --inbox you@gmail.com           # writes data/mock-db.json
DATA_FILE=data/mock-db.json npm run dev            # sign in as any of them
```

Options: `--out <file>`, `--password <p>`, `--force` (replace the file).

`--send` also sends what each Owner's stage calls for (reminders, release
notices, invitations), once each, through the configured driver. To see them
arrive in your own inbox, with every message redirected there so the mock
people's addresses get nothing:

```bash
EMAIL_DRIVER=brevo BREVO_API_KEY=<from the environment> \
EMAIL_FROM="Virasat <no-reply@legacrypt.tensortlabs.com>" EMAIL_REDIRECT_TO=you@gmail.com \
npm run db:mock -- --inbox you@gmail.com --force --send
```

Development only. `data/` is ignored by git: anyone with the file and the
printed password can open every seeded vault.

---

## 9. Where the tests are

| Command | What it runs |
| :--- | :--- |
| `npm run test:coverage` | Unit tests and Cucumber, under coverage, with the gate for code from phase 2 on (`.c8-new-code.json`) |
| `tests/unit/persistence-postgres.test.ts` (in the above) | Against a real Postgres when `TEST_DATABASE_URL` is set (CI always sets it): an account and its notes survive a restart and sign in again, nothing is mailed twice, the database holds no plaintext body or password, a second server is refused |
| `tests/unit/route-auth.test.ts` (in the above) | Every API route's rule: who may call it, 401/403 without the right session, no Owner reaching another's data. A new route fails it until it is given a rule |
| `npm run build:e2e-split && npm run test:e2e:split` | Playwright against the static app and a separate API, as shipped. CI runs the API on Postgres (`DATABASE_URL`) |
| `npm run test:e2e` | Playwright with app and API on one origin (development) |
| `npm run db:mock` | Not a test: the mock data in §8.1, for trying the whole thing by hand |
| CI: `.github/workflows/ci.yml` | All of the above, on every pull request |
| CI: `.github/workflows/native.yml` | The iOS Simulator build and the Android debug APK, when native code changes |

---

## 10. Change log

Newest first. One line per change that alters what ships or how it is
deployed.

| Date | Commit | Change |
| :--- | :--- | :--- |
| 2026-12-05 | SCRUM-229 | The kit also runs behind a server's own nginx (`deploy/nginx/virasat.conf`, `docs/deploy.md` §3b), as on the Hostinger VPS, where nginx already serves `tensortlabs.com`. Caddy only with `COMPOSE_PROFILES=caddy`; the API is published on `127.0.0.1:${API_LOCAL_PORT:-3100}`. The API host is `legacrypt.tensortlabs.com`. |
| 2026-12-04 | SCRUM-229 | Deploy kit for a VPS: `deploy/` (Docker Compose: API, Postgres, Caddy, backups) and `docs/deploy.md`. The API build is standalone when `STANDALONE=1`. New setting `NEXT_MANUAL_SIG_HANDLE=true` (set in the image) so a stop never loses the last write. `scripts/stack-check.ts` checks a stack end to end; restart and restore drills passed locally. |
| 2026-12-05 | SCRUM-38, SCRUM-40, SCRUM-83 | Release to Beneficiaries: a handover code split between Virasat, the Witnesses and the Beneficiaries; each Beneficiary's notes as a PDF the phone locks with it; a Witness and a Beneficiary confirm, then 21 days with warnings to the Owner. Beneficiary RSA key pairs, chest keys and Witness invitations are gone (old vaults drop them on load). New routes under `/api/handover`; new pages `/handover`, `/handover/stop`. The API accepts request bodies up to 64 MB (family copies). `npm run db:mock` prints each holder's link. Also fixed: a refresh whose answer was lost (app closed or network dropped mid-request) used to look like a stolen token and sign the Owner out everywhere; the same phone may now retry it for one minute. |
| 2026-12-04 | SCRUM-39 | Note titles are encrypted on the device; `POST /api/vault` refuses a plaintext title. Existing titles are re-encrypted on each Owner's next unlock. Backup files are version 2 (version 1 files still restore). |
| 2026-12-05 | SCRUM-81 | "Trusted Friend" is now "Witness" in the UI, routes (`/witnesses`, `/api/witnesses`), types, emails and tests. Data saved under the old names still loads. |
| 2026-12-04 | SCRUM-227 | The check-in ladder runs on the real clock, sent by a job inside the API process; only the latest due step is sent. New setting: `CHECK_IN_JOB=off`. Reminder emails are keyed per Owner and cycle (they were shared by every Owner). |
| 2026-12-05 | SCRUM-230 | Email from `no-reply@legacrypt.tensortlabs.com` through Brevo (the free plan sends 300 a day); Resend and SendGrid still work. A production server refuses to start without a working email driver, `EMAIL_FROM` and an `https://` `APP_URL` (new: `ALLOW_CONSOLE_EMAIL`, throwaway servers only). New: `BREVO_API_KEY`, and `EMAIL_ATTACHMENT_DRIVER` to send messages with files through another provider. Failed sends are retried with backoff and logged by kind. DNS records and the checks that need a real account in §5.1. |
| 2026-12-04 | SCRUM-228 | Next.js 16.5.0 (security advisories). CI fails on a high or critical advisory in production dependencies. |
| 2026-12-04 | SCRUM-37 | Postgres persistence. New settings: `DATABASE_URL` (required in production), `ALLOW_MEMORY_ONLY`; `AUTH_SERVER_SECRET` now required with a database. New: `GET /api/health`, `npm run db:migrate`. |
| 2026-10-30 | `985bc3e` | SCRUM-36: every API route has a tested rule. `GET /api/email` and `GET /api/billing` no longer list other accounts' mail and payments outside the test harness. |
| 2026-10-25 | `4dbd6a1` | Data file persistence and mock data. New settings: `DATA_FILE`, `EMAIL_REDIRECT_TO` (development and staging only); new: `npm run db:mock`. |
| 2026-10-24 | `4a03a72` | Playwright for the Settings phones list and change password. |
| 2026-10-24 | `0ad23d2` | Phase 5: per-network limits, Argon2id, change password, your phones, recovery banner, push alerts (APNs/FCM). New settings: `CLIENT_IP_HEADER`, `TRUSTED_PROXY_HOPS`, `PUSH_DRIVER`, `APNS_*`, `FCM_SERVICE_ACCOUNT_JSON`. |
| 2026-10-24 | `44bf4ce` | Phase 4: real Apple / Google / Facebook sign-in. New settings: `AUTH_PROVIDERS_DRIVER=native`, `APPLE_CLIENT_IDS`, `GOOGLE_CLIENT_IDS`, `FACEBOOK_*`, `NEXT_PUBLIC_GOOGLE_*`, `NEXT_PUBLIC_FACEBOOK_*`; iOS build settings. |
| 2026-10-24 | `234bc76` | Unit tests and the coverage gate in CI. |
| 2026-10-24 | `de30c6d` | Phase 3: iOS and Android apps with hardware-backed keys. New: `npm run build:native`; `native.yml` CI. |
| 2026-10-24 | `63eb0c3` | Phase 2: static app build and a separate API host. New: `NEXT_PUBLIC_API_BASE`, `npm run build:app` / `build:api`. |
| earlier | `main` | Phase 1 authentication, email delivery, Razorpay billing (`docs/developmentPlan.md` §1). |
