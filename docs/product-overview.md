# Virasat — Product Overview

*A zero-knowledge digital estate vault with an automated check-in cycle.*

**Sources:** `README.md`, `docs/runbook.md` (24 Oct 2026), `docs/authentication.md`, `docs/release-and-entitlement.md`, `docs/developmentPlan.md`, and the code layout. Where the README and the runbook disagree, this document follows the runbook, which is newer.

---

## 1. What Virasat is

Virasat is a vault for the things a family would otherwise have to hunt for after someone dies or is incapacitated: policy numbers, where the locker key is, who the nominee is, which bank holds which account. The user writes these down as notes (with scans or photos attached). Each note is **encrypted on the user's own device** before it goes anywhere.

The user then does nothing. The app stays silent for most of a chosen cycle (a year by default). If the user stops confirming they are well, an escalating series of reminders goes out. If those go unanswered, and the people the user named confirm the worst, the notes are handed to the family the user chose.

In one line: **a dead man's switch for the paperwork of a life, built so that even Virasat cannot read it.**

### Who it is for

- **Primary user (the "Owner"):** senior citizens (65+), and the adult children who set it up with them.
- **Recipients:** the family and loved ones (the "Beneficiaries").
- **Launch market:** India first, with international support designed in from the start.

### The vocabulary split

The code and docs say *check-in cycle*, *escalation* and *release*. The shipped UI never does. On screen the user sees "I am safe and well", "your family" and "taking a break". The product's first job is not to feel like software about dying. New screens must keep that split: precise names in code, plain language in front of the user.

---

## 2. Core principles

| Principle | What it means in practice |
| :--- | :--- |
| **Silence by default** | No logins, nudges or notifications for the first ~74% of the cycle. On the default one-year cycle, that is about nine months of quiet. |
| **Zero-knowledge by construction** | Encryption happens in the app. The server stores ciphertext, IVs, wrapped keys and sealed envelopes. It holds no password, no vault key and no plaintext. |
| **Senior-friendly** | High contrast, 18–24pt+ type, 60px+ touch targets, one decision per screen, no jargon. |
| **Proportional escalation** | The reminder ladder is derived from the user's own cycle length, so changing the interval keeps the same shape. |
| **India-first, international-ready** | One universal category structure, with swappable vocabulary per country. |
| **Uncertainty resolves to hold** | When it is unclear whether someone is alive, the system never deletes and never releases. It keeps the data and keeps trying. |

---

## 3. The people in the product

| Role | Job | Needs an account? |
| :--- | :--- | :--- |
| **Owner** | Writes the notes, checks in, can veto a release at any time until it happens. | Yes |
| **Beneficiary** | Receives the notes on release. Any number. One of them co-confirms the death. | No (planned: everything arrives by email) |
| **Witness** | Vouches the Owner is well, and later confirms they are not. At least one, at most two. | No |

**Naming note:** the Witness role is currently called **"Trusted Friend"** in the built product (`/trusted-friends`). The rename to Witness is decided in principle but not done. It is listed as Phase 0 in `release-and-entitlement.md`, still awaiting confirmation.

---

## 4. Feature set

### 4.1 The vault

- **Two-level category tree.** 8 groups and 46 universal subcategories (48 in India), each with a plain-English line on what belongs there.
- **Locale packs.** India sees EPF/UAN, PPF, NPS/PRAN, demat DP IDs, folio numbers, Aadhaar and PAN, khata and encumbrance certificates. It also gets two subcategories with no international equivalent: **Nominee Details** and **Bank Locker**. The country is chosen in Settings. Switching never rewrites stored notes, and a note stays reachable even if its subcategory only exists in another market.
- **Encrypted notes.** Create, read, edit in place, attach a file to, and delete.
- **Attachments.** A PDF or image is packed inside the encrypted payload. The filename and MIME type are encrypted too, so none of them leak as metadata.
- **In-memory session.** The vault key lives only in memory while unlocked. Locking, a cold start, or five minutes in the background drops it.
- **Backup and restore.** Export an encrypted backup file (tested to contain no plaintext), delete everything, restore, and confirm it still decrypts.

### 4.2 The check-in cycle

The user picks a cycle: 6 months, **1 year (default)**, 18 months or 2 years. Phase boundaries are fractions of the original 365-day design, so every cycle length gets the same escalation shape.

| Phase | Share of cycle | On a 1-year cycle | What happens |
| :--- | :--- | :--- | :--- |
| **P0 Silent** | 0 → 74.0% | Days 0–270 | Nothing. No alerts, no required logins. |
| **P1 Gentle** | 74.0 → 90.4% | Days 270–330 | 5 gentle check-in emails, 12–14 days apart. |
| **P2 Urgent** | 90.4 → 94.5% | Days 330–345 | 5 urgent alerts by SMS and email, 3–4 days apart. |
| **P3 Critical** | 94.5 → 100% | Days 345–365 | 10 daily alerts across email, SMS and WhatsApp. |
| **P4 Released** | 100%+ | Day 365+ | The handover begins. |

Every cycle length produces the same full ladder of 31 alerts by its end. **SMS and WhatsApp rungs are still simulated.** The dispatcher skips them rather than pretending to send.

A single tap on "I am safe and well" resets everything.

### 4.3 Taking a break (vacation mode)

A trip, a hospital stay or a stretch without a phone should not start the ladder. The user can pause for 2 weeks, 1 month, 3 months or 6 months.

- **6 months is a hard cap**, enforced by the server API and not just hidden in the UI, so nobody can pause indefinitely.
- **Paused days are credited back** to the cycle on return, capped at the hold's own end date so an overdue return cannot mint extra time.
- Resuming early takes one tap. An expired pause settles itself.
- A paused account is never chased by email.

### 4.4 Trusted Friends (to become Witnesses)

A second, human signal next to the automated one. The user invites people who can vouch for them. The invite link is accepted in the invitee's own browser, and only then does the entry turn green. Duplicate invites are refused, and the feature can be switched off per account.

### 4.5 Family views

- `/claim` explains to a beneficiary how notes will arrive. Delivery itself is not built yet.
- `/inherited` shows what has been left to the signed-in user.
- `/help` has plain-language answers, reachable from Settings and from `/inherited`.

### 4.6 Security log

An append-only record of cryptographic operations and contact attempts, tucked under Settings rather than in the main navigation. The release design leans on it: if a release is ever made wrongly, the log is how you show a defensible decision ("23 attempts over 14 months across four channels...").

### 4.7 Email

Provider-agnostic delivery (console, Resend or SendGrid) for invitations, the check-in ladder, recovery notices and the release notice.

> **The rule: no email may ever contain key material, passphrase material or decrypted note content.** An email carrying the key *is* the vault. Emails only say that something happened and where to go.

- Every message has an idempotency key, so the ladder is sent **at most once** however often the screen is read. A failed send stays retryable.
- A test checks every template for exact secrets, PEM blocks, and anything merely shaped like a secret.
- The release notice says in plain words that the key is *not* enclosed and Virasat holds no copy, because a grieving relative's first move is to search that email for a password.

---

## 5. Signing in and device security

Designed in `docs/authentication.md`. Every sign-in has **two tiers**, and the server decides when both are done.

| Tier one | Tier two | Result |
| :--- | :--- | :--- |
| Password, or Apple/Google/Facebook, on a phone already set up | Face ID or fingerprint, or the PIN | Full session |
| Password on a **new** phone | A code emailed to the account | Full session, then set up Face ID and PIN |
| A remembered sign-in (refresh token) | Face ID or PIN on every cold start and after 5 minutes away | Full session |

Key properties:

- **Tokens, not cookies.** A 15-minute access token held in memory and a 30-day refresh token that rotates on every use. Presenting one twice ends that sign-in everywhere. Both are stored server-side as hashes only.
- **PIN lockout.** Five wrong PINs delete the server's half of the PIN key, after which only the password brings that phone back.
- **Per-network rate limits** on sign-in, codes, PINs, recovery and social sign-in (HTTP 429 with `Retry-After`).
- **Every API route requires a session** or sits on a short, commented public allow-list. A test fails if any route on disk lacks a rule.
- **Social sign-in** (Apple, Google, Facebook) takes name and email only. It never links to an existing account on email alone, so the password is asked first. A provider alone cannot open the vault on a new phone.
- **Settings controls:** change the password (the current one is asked again, and every other sign-in ends), list the phones signed in and remove a lost one (its PIN stops working at once), and turn on alerts for this phone.
- **Push alerts** tell the Owner's phones when a recovery starts. The lock-screen text names nothing in the vault.

### Forgotten password

| Path | How it works |
| :--- | :--- |
| **A. A phone already set up** | Face ID or PIN, plus an emailed code. |
| **B. The Recovery Kit** | An emailed code, the printed kit code, and a **72-hour hold** during which the Owner gets an email with a "this is not me" link, and a banner with a one-tap stop appears on every screen. The kit is spent on use and a new one issued. |

---

## 6. Cryptographic architecture

```
Password + salt --Argon2id (64 MiB, 2 passes)--> K_root --HKDF--> K_auth   (login proof)
                                                         --HKDF--> K_wrap   (never leaves device)

K_vault (random, made at sign-up) is stored only wrapped: by K_wrap,
the Recovery Kit code, the PIN key, and the Face ID key.

{ notes, file, fileName, mimeType } --pack--> AES-256-GCM (fresh 12-byte IV, K_vault) --> ciphertext
```

| Key | Purpose |
| :--- | :--- |
| **K_root** | Derived from password and salt on the device with Argon2id (older PBKDF2 accounts upgrade silently at next sign-in). |
| **K_auth** | The login proof. The server stores only a slow hash of it. |
| **K_wrap** | Wraps `K_vault`. Never leaves the device. |
| **K_vault** | Random, encrypts every note. Held in memory only while unlocked. Changing the password re-wraps this one key and touches no note. |
| **Device keys** | Face ID and PIN keys live in the Secure Enclave (iOS) or Keystore (Android). |

The browser build is a **test harness, not the product**: device keys sit in IndexedDB and "Face ID" is a confirm button. The server still verifies the biometric key's signature.

### The planned handover design (not yet built)

The current RSA beneficiary-envelope approach is being **replaced** by a design in `authentication.md` §7:

- Each Beneficiary receives, by email, a **password-protected PDF** of exactly their notes, and the **handover code** in a separate email.
- The Owner's phone builds the PDFs. The server stores them and cannot open them.
- The code is never stored whole. It is `KDF(server_half ‖ witness_half ‖ beneficiary_half)`.

| Piece | Held by | Handed over when |
| :--- | :--- | :--- |
| `server_half` | Virasat | The release rule is satisfied |
| `witness_half` | Every Witness (same piece, so either is enough) | A Witness confirms the death |
| `beneficiary_half` | Every Beneficiary (same piece, so any is enough) | A Beneficiary confirms the death |

The Owner distributes the Witness and Beneficiary pieces from their own mail app, inside the link after the `#`, so Virasat's servers never see them until the moment they are used. After delivery, the server deletes all three pieces and the rebuilt code.

| Situation | Can the notes be read? |
| :--- | :--- |
| A breach of Virasat before release | No. It only has `server_half`. |
| A Virasat employee before release | No. |
| Both Witnesses together | No. They lack `beneficiary_half`. |
| Any number of Beneficiaries together | No. They lack `witness_half`. |
| After release | Yes, by the Beneficiaries, as intended. |

---

## 7. Release and entitlement (design)

The release design is a proposal in `docs/release-and-entitlement.md`. **Nothing in this section is built yet.**

### The release rule

> Release requires **one Witness confirmation**, **one Beneficiary confirmation**, *and* **the Owner failing to object during a 14-day cooling-off window**.

| Confirmations received | Releases? |
| :--- | :--- |
| A Witness + a Beneficiary | Yes, after the cooling-off window |
| Two Witnesses | No |
| Any number of Beneficiaries | No |
| One person alone | No |

During the 14 days the Owner gets loud, dated warnings on every channel. One tap from a living Owner stops the release and logs the attempt. Contacting a Beneficiary also acts as a channel back to a living Owner: a daughter told "your father named you" will phone him that afternoon.

### Entitlement: what a lapsed subscription does

Entitlement depends on **billing status × liveness**, not billing alone.

| State | Entered when | Behaviour |
| :--- | :--- | :--- |
| `active` | Paid | Everything |
| `past_due` | Payment failed, dunning running | Full access, reminders sent |
| `grace` | Dunning exhausted, still checking in | Read-only, keep asking |
| `preserved` | Dunning exhausted, in escalation | Read-only. Escalation and handover run to completion. Billing attempts stop. |
| `archived` | Someone **asserted** the Owner is alive and finished | Read-only, export offered. Release permanently disabled. |
| `released` | Handover completed | Retention clock starts |

Invariants:

1. Non-payment never deletes data.
2. Non-payment never stops an escalation or a release.
3. A release never fires on a timer alone with nobody contacted.
4. Billing stops once an account reaches `preserved` or `released`.
5. The Owner's veto wins from any state until the moment of release.

### Shrinking the "ambiguous" bucket

- Two one-tap actions in every message: **"I am safe and well"** and **"Stop — I don't want this any more"**.
- Verify email and mobile at sign-up and again at renewal.
- Treat a hard email bounce as a critical finding (the ladder is broken), not a statistic.
- Read the payment-failure reason as a liveness signal. A revoked bank mandate, or a closed or frozen account, is a strong signal. An expired card is a weak one.
- Feed payment failure into the single existing escalation ladder rather than running a parallel dunning sequence.
- Ping each named Witness and Beneficiary yearly to check their address and piece still work.

---

## 8. Billing

- **Provider-agnostic.** Drivers are `stub` (default) and `razorpay`. No new dependencies.
- **Entitlement is decided by signature-verified webhooks, never by the browser.**
- **No card data ever reaches the app.** Only provider identifiers are held.
- **Webhook handling:** HMAC-SHA256 over the raw request body with a timing-safe compare, applied at most once per event id. A processing failure returns 5xx so the provider retries. A bad signature returns 401.
- **Pricing is not decided in code.** The strategy document leans toward annual billing (fewer debits during a silent product), a lifetime option near $100, and an annual price just under ₹1,000 to stay below a gateway fee cliff. These are proposals.
- **Gateway:** Razorpay recommended, Cashfree as the alternative. The fee figures come from secondary sources and need confirming before any contract.
- **International:** phased behind domestic, ideally through a Merchant of Record to avoid multi-jurisdiction tax registration.

---

## 9. Platform and architecture

| Layer | Details |
| :--- | :--- |
| **Framework** | Next.js 16.3 (App Router, Turbopack), React 19.2, TypeScript 5 (strict) |
| **Styling and UI** | Tailwind CSS v4, Framer Motion, Lucide icons |
| **Crypto** | WebCrypto (AES-256-GCM, HKDF, ECDSA P-256), Argon2id via `hash-wasm`, `jose` for provider tokens |
| **Mobile** | Capacitor 8 shells for iOS and Android, with a custom `VirasatDevice` plugin for Secure Enclave and Keystore keys |
| **Persistence** | In-memory stores, optionally saved to one JSON file with `DATA_FILE`. **Dev and demo only. No database yet.** |

### Two builds from one repository

- **The app:** a static export that ships inside the phone. It has no server and no route handlers.
- **The API host:** serves `/api` and the few pages opened from email links (Trusted Friend accept and the Owner's recovery veto). It answers CORS only for the native apps' origins and returns 404 for every other app screen.
- Sessions are bearer tokens, so the cross-origin split needs no credentialed CORS.

### Main screens

| Route | Purpose |
| :--- | :--- |
| `/` | Home: cycle status and the safety check-in |
| `/welcome`, `/welcome/sign-in`, `/welcome/recover` | Sign up, sign in, forgotten password |
| `/notes`, `/notes/category`, `/notes/new`, `/notes/view` | The category tree and note CRUD |
| `/beneficiaries` | Loved ones and heirs |
| `/trusted-friends` | Invite and accept |
| `/heartbeat` | Cycle detail |
| `/backup` | Export, restore, delete everything |
| `/settings`, `/audit` | Country, interval, vacation mode, phones, password, security log |
| `/claim`, `/inherited`, `/help` | Family-facing pages and plain-language help |

---

## 10. Quality and testing

| Suite | Scale | What it covers |
| :--- | :--- | :--- |
| **Unit** (Node test runner) | 267 tests | Formats, errors, every branch, a rule for every API route |
| **Cucumber** | 139 scenarios | Crypto round trips, escalation maths at every cycle length, taxonomy, backup, vacation arithmetic, "no secrets in logs or emails" guards |
| **Playwright** | 89 tests (2 skipped on purpose) | A real browser at 390×844 against the **production build**, including the split app/API topology used in CI |

New code from phase 2 onward must hold 100% line and function coverage and 95% branch coverage. CI runs on every pull request, and a separate workflow compiles the iOS and Android apps when native code changes.

*Test counts are from the README and may have moved since.*

---

## 11. Current status

### Built and verified

Encrypted notes, attachments, categories and locale packs; backup and restore; email and password sign-in with both recovery paths; Argon2id; per-network rate limits; change password, phone list and the recovery banner; the static app plus separate API build; CORS; mock data and CI.

### Built, not yet verified where it matters

| Area | What is missing |
| :--- | :--- |
| iOS and Android apps | Compiled in CI but never run on a simulator or a real device. |
| Keys in Secure Enclave and Keystore | The device checklist, especially Android's one-prompt unlock. |
| Apple, Google and Facebook sign-in | Provider accounts, and one real sign-up and sign-in each. |
| Push alerts | An APNs key, a Firebase project, and one real alert per platform. |
| Email | A provider account and a verified sending domain. |
| Billing (Razorpay) | Never run against Razorpay. Test and live keys, and a registered webhook, are needed. |
| Check-in ladder | Works, but on a **simulated clock** with no scheduled job. |

### Not built

- **Handover and release delivery.** Nothing reaches a Beneficiary yet.
- **Entitlement.** Billing events are not applied to accounts.
- The Trusted Friend → Witness rename.
- Universal or app links for emails, Sign in with Apple on Android, and app icons or splash screens (Capacitor's defaults remain).
- Bounce handling, address verification and real SMS and WhatsApp channels.

### Known security gaps

Three interacting defects in the *current* payload format stand between the product and an honest zero-knowledge claim. They are best fixed as one piece of work:

1. **A beneficiary cannot read the notes left to them.** The note is encrypted with the Owner's key, and the beneficiary receives a chest key that opens nothing.
2. **Note titles are stored in plaintext**, so a wrong passphrase still reveals them.
3. **The server stores every beneficiary's RSA private key.** Fixing defect 1 without fixing this one would make things worse, because the server could then decrypt every released note. The planned three-piece handover design removes beneficiary key pairs altogether and resolves it.

### Blockers before any real user

1. **Persistence:** a real database.
2. **A real clock** for the ladder, plus a scheduled daily job, with late-seen Owners getting only the latest due step.
3. **Release delivery** (phase 3b).
4. **Entitlement** logic.
5. **Upgrade Next.js**: the installed version has critical advisories.
6. **The device checklist** on simulators, then real phones.
7. **Confirm the app id** `com.virasat.app`, which cannot change after the first store upload.

Until all of these are done, Virasat should run only with test data.

---

## 12. Planned roadmap

| Phase | Scope | Status |
| :--- | :--- | :--- |
| Auth phase 1 | Two-tier sign-in, Face ID/PIN, recovery | Done |
| Phase 2 | Static export and API split | Done |
| Phase 3 | Capacitor iOS/Android shells with hardware keys | Built, not run on a device |
| Phase 4 | Real Apple, Google, Facebook sign-in | Built, not run against real accounts |
| Phase 5 | Hardening: rate limits, Argon2id, phones, password, alerts | Done |
| Phase 3b | Handover by email (PDF plus code) | Not started |
| Release phase 0 | Rename Trusted Friend → Witness | Awaiting confirmation |
| Release phase 1 | Entitlement and release state machines with a stub driver | Not started |
| Release phase 2 | Fix the three crypto defects as one change | Not started |
| Release phase 4 | Bounce handling, SMS, yearly contact re-verification | Not started |
| Release phase 5 | International billing via a Merchant of Record | Not started |

### Open questions

- Confirm the Witness rename.
- Annual and lifetime price points.
- Razorpay versus Cashfree.
- The long-stop for an account where nobody ever responds (proposed: five years, a final notice blitz, then deletion, which must go in the terms).
- Whether a Witness confirmation needs identity verification in v1.
