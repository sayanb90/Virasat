/**
 * legaCrypt - Email copy.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE RULE, which is not negotiable and is enforced by a test:
 *
 *   No email this app sends may contain key material, passphrase material,
 *   or any decrypted note content.
 *
 *   One exception, by design (the Authentication design page (Notion) §7): at release, each
 *   Beneficiary gets the handover code that opens their PDF. It is sent only
 *   after a Witness and a Beneficiary have confirmed and the Owner's 21 days
 *   have passed, and always in its own email, never with the PDF.
 *
 * Email is plaintext in transit between providers, sits forever in two or
 * more inboxes, and is the single most commonly breached thing a person
 * owns. An email that carries the key to the vault *is* the vault. So a
 * legaCrypt email only ever says "something has happened, here is where to go"
 * — the secret itself is reached by the recipient, on a device they control,
 * with a key the server never had.
 *
 * `features/08_email_delivery.feature` asserts this against every template.
 * If you add a template, add it to that scenario's table.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * Voice: this audience is 65+ and may be reading on a small phone in a
 * second language. Short sentences. No jargon. Never the words "dead man's
 * switch", "escalation", "cryptographic" or "payload". Say what happened and
 * what to do, in that order.
 *
 * The words themselves are in lib/i18n/messages, one file per language. Every
 * email goes out in the language of the Owner's account (`ctx.lang`), to the
 * Witnesses and Beneficiaries too: one language per family.
 */

import { groupCode } from "../handover/code";
import { LANGUAGES, languageFor, type LanguageCode } from "../i18n/languages";
import type { MessageKey } from "../i18n/messages";
import { familyText } from "../i18n/family";
import { escapeHtml, type Params } from "../i18n/fill";
import { list, longDate, longDateTime } from "../i18n/format";
import { withLanguage } from "../i18n/link";
import { html, text } from "../i18n/translate";
import type { EmailAttachment, EmailMessage } from "./types";
import type { ContactPerson } from "../contact/log";
import type { HolderRole } from "../handover/code";

export interface TemplateContext {
  /** Absolute base URL for links, e.g. https://legacrypt.app */
  appUrl: string;
  /** The Owner's language. English when absent. */
  lang?: LanguageCode;
  /** Whose account the email is about, for the contact log. Absent before there is an account. */
  ownerId?: string;
}

const langOf = (ctx: TemplateContext): LanguageCode => ctx.lang ?? "en";

function link(ctx: TemplateContext, path: string): string {
  return `${ctx.appUrl.replace(/\/+$/, "")}${path}`;
}

const SIGN_OFF = "— legaCrypt";

/** Wraps ready-made HTML paragraphs in minimal, high-contrast, large-type HTML. */
function toHtml(lang: LanguageCode, subject: string, paragraphs: string[], cta?: { label: string; url: string }): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 18px;font-size:17px;line-height:1.65;color:#11161c;">${p}</p>`)
    .join("\n      ");

  const button = cta
    ? `<p style="margin:28px 0;"><a href="${escapeHtml(cta.url)}" style="display:inline-block;padding:18px 28px;font-size:18px;font-weight:600;color:#ffffff;background:#0b6e7f;border-radius:14px;text-decoration:none;">${escapeHtml(cta.label)}</a></p>`
    : "";

  return `<!doctype html>
<html lang="${lang}" dir="${LANGUAGES[lang].dir}"><body style="margin:0;padding:24px;background:#f7f8fb;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:20px;padding:32px;">
    <h1 style="margin:0 0 20px;font-size:23px;line-height:1.3;color:#11161c;">${escapeHtml(subject)}</h1>
      ${body}
    ${button}
    <p style="margin:28px 0 0;font-size:15px;color:#5b6472;">${SIGN_OFF}</p>
  </div>
</body></html>`;
}

/** One paragraph: a message, or a code set large on its own line. */
type Paragraph = { key: MessageKey; params?: Params } | { code: string };
const p = (key: MessageKey, params?: Params): Paragraph => ({ key, params });

/** Which Witness or Beneficiary an email is for. */
export interface Holder {
  role: HolderRole;
  id: string;
}

function personFor({ ownerId }: TemplateContext, holder?: Holder): ContactPerson {
  if (holder) return { ...holder, ownerId };
  return ownerId ? { role: "owner", id: ownerId, ownerId } : { role: "other" };
}

/** Builds both parts of an email from the same paragraphs, so they cannot drift apart. */
function message(
  ctx: TemplateContext,
  m: {
    to: { email: string; name?: string };
    subject: [MessageKey, Params?];
    paragraphs: Paragraph[];
    idempotencyKey: string;
    cta?: { label: MessageKey; url: string };
    attachments?: EmailAttachment[];
    /** The Witness or Beneficiary it is for. Without one, it is for the Owner. */
    holder?: Holder;
  }
): EmailMessage {
  const lang = langOf(ctx);
  const subject = text(lang, ...m.subject);
  const plain = m.paragraphs.map((x) => ("code" in x ? `\n    ${x.code}\n` : text(lang, x.key, x.params)));
  const rich = m.paragraphs.map((x) =>
    "code" in x
      ? `<strong style="font-size:28px;letter-spacing:4px;">${escapeHtml(x.code)}</strong>`
      : html(lang, x.key, x.params)
  );
  const cta = m.cta && { label: text(lang, m.cta.label), url: m.cta.url };
  return {
    to: m.to,
    subject,
    text: [...plain, ...(cta ? ["", cta.url] : []), "", SIGN_OFF].join("\n"),
    html: toHtml(lang, subject, rich, cta),
    idempotencyKey: m.idempotencyKey,
    person: personFor(ctx, m.holder),
    ...(m.attachments ? { attachments: m.attachments } : {}),
  };
}

/* ---------------------------------------------------------------------- */
/* Safety check-in ladder, to the owner                                   */
/* ---------------------------------------------------------------------- */

export type LadderTone = "gentle" | "urgent" | "critical";

export function safetyCheckIn(
  ctx: TemplateContext,
  args: {
    ownerName: string;
    ownerEmail: string;
    tone: LadderTone;
    /** Days until the people the Owner named are asked to check on them. */
    daysUntilRelease: number;
    notificationId: string;
    /** The Owner's account and check-in cycle: each Owner's ladder, once per cycle. */
    cycleKey: string;
  }
): EmailMessage {
  const days = args.daysUntilRelease;
  return message(ctx, {
    to: { email: args.ownerEmail, name: args.ownerName },
    subject: [`ladder.${args.tone}.subject`],
    paragraphs: [
      p("hello", { name: args.ownerName }),
      p(`ladder.${args.tone}.opening`),
      p("ladder.action"),
      // Silence alone releases nothing: it only asks people to check
      // (lib/handover/release.ts). Never say here that notes will be sent.
      days <= 0 ? p("ladder.days.none") : days === 1 ? p("ladder.days.one") : p("ladder.days.many", { days }),
    ],
    cta: { label: "button.safe", url: link(ctx, "/heartbeat") },
    idempotencyKey: `ladder:${args.cycleKey}:${args.notificationId}`,
  });
}

/* ---------------------------------------------------------------------- */
/* Billing: a payment problem that may mean the Owner is not well         */
/* ---------------------------------------------------------------------- */

/**
 * Sent once, early, when the way an Owner pays has changed in a way that may
 * mean something has happened to them (the bank closed the account, or the
 * standing instruction was cancelled). It leads with the person, not the
 * invoice: "your payment failed" reads as marketing and gets ignored.
 *
 * It is one plain question. It does not say what happens next, because
 * nothing does: the ladder and the release run on check-ins and on the
 * people the Owner named, never on a payment.
 */
export function billingConcern(
  ctx: TemplateContext,
  args: { ownerName: string; ownerEmail: string; /** One message per concern raised. */ key: string }
): EmailMessage {
  return message(ctx, {
    to: { email: args.ownerEmail, name: args.ownerName },
    subject: ["concern.subject"],
    paragraphs: [p("hello", { name: args.ownerName }), p("concern.changed"), p("concern.action")],
    cta: { label: "button.safe", url: link(ctx, "/heartbeat") },
    idempotencyKey: `billing-concern:${args.key}`,
  });
}

/* ---------------------------------------------------------------------- */
/* Sign-in                                                                */
/* ---------------------------------------------------------------------- */

/*
 * A six-digit code is not key material: it proves the reader owns the inbox,
 * is useless after ten minutes or five wrong tries, and opens nothing on its
 * own. Every sign-in email still follows THE RULE above.
 */

export type CodeEmailPurpose = "signup" | "new-device" | "reset" | "recover" | "confirm" | "billing";

export function verificationCode(
  ctx: TemplateContext,
  args: { email: string; code: string; purpose: CodeEmailPurpose; sendId: string; /** For "confirm": who is confirming. */ holder?: Holder }
): EmailMessage {
  return message(ctx, {
    to: { email: args.email },
    subject: [`code.${args.purpose}.subject`],
    paragraphs: [
      p("hello.nobody"),
      p(`code.${args.purpose}.why`),
      { code: `${args.code.slice(0, 3)} ${args.code.slice(3)}` },
      p("code.valid"),
      p("code.ignore"),
    ],
    idempotencyKey: `code:${args.purpose}:${args.sendId}`,
    holder: args.holder,
  });
}

/** Sent instead of a sign-up code when the address already has an account. */
export function alreadyRegistered(ctx: TemplateContext, args: { email: string; sendId: string }): EmailMessage {
  return message(ctx, {
    to: { email: args.email },
    subject: ["registered.subject"],
    paragraphs: [p("hello.nobody"), p("registered.tried"), p("registered.signin")],
    idempotencyKey: `already-registered:${args.sendId}`,
  });
}

export function newDeviceSignedIn(
  ctx: TemplateContext,
  args: { email: string; name: string; deviceName: string; deviceId: string }
): EmailMessage {
  return message(ctx, {
    to: { email: args.email, name: args.name },
    subject: ["device.subject"],
    paragraphs: [
      p("hello", { name: args.name }),
      p("device.setup", { device: args.deviceName }),
      p("device.you"),
      p("device.notyou"),
    ],
    cta: { label: "device.button", url: link(ctx, "/settings") },
    idempotencyKey: `new-device:${args.deviceId}`,
  });
}

export function passwordChanged(
  ctx: TemplateContext,
  args: { email: string; name: string; sendId: string }
): EmailMessage {
  return message(ctx, {
    to: { email: args.email, name: args.name },
    subject: ["password.subject"],
    paragraphs: [p("hello", { name: args.name }), p("password.changed"), p("password.notyou")],
    idempotencyKey: `password-changed:${args.sendId}`,
  });
}

/** The last email an account gets. */
export function accountDeleted(ctx: TemplateContext, args: { email: string; name: string; sendId: string }): EmailMessage {
  return message(ctx, {
    to: { email: args.email, name: args.name },
    subject: ["deleted.subject"],
    paragraphs: [p("hello", { name: args.name }), p("deleted.gone"), p("deleted.family"), p("deleted.again")],
    idempotencyKey: `account-deleted:${args.sendId}`,
  });
}

/**
 * The Owner's veto on a Recovery Kit recovery (the Authentication design page (Notion) 3.6).
 * One tap cancels it. Cancelling can only ever delay a recovery, never
 * expose anything, so the link alone is enough.
 */
export function recoveryStarted(
  ctx: TemplateContext,
  args: { email: string; name: string; releasableAt: Date; cancelToken: string; recoveryId: string }
): EmailMessage {
  return message(ctx, {
    to: { email: args.email, name: args.name },
    subject: ["recovery.subject"],
    paragraphs: [
      p("hello", { name: args.name }),
      p("recovery.started", { when: longDateTime(langOf(ctx), args.releasableAt) }),
      p("recovery.you"),
      p("recovery.notyou"),
    ],
    cta: { label: "recovery.button", url: link(ctx, withLanguage(`/welcome/recover/cancel#${encodeURIComponent(args.cancelToken)}`, langOf(ctx))) },
    idempotencyKey: `recovery-started:${args.recoveryId}`,
  });
}

/* ---------------------------------------------------------------------- */
/* Release (the Authentication design page (Notion) §7)                                    */
/* ---------------------------------------------------------------------- */

/**
 * The subject of the email the Owner sent this Witness or Beneficiary, as it
 * really was, so they can find it. The Owner may have changed the family's
 * language since: quoting a subject that was never used would send a family
 * looking for an email that does not exist.
 */
export function invitationSubject(
  owner: { name: string; language?: string },
  holder: { sentAt?: string; sentIn?: LanguageCode }
): string {
  // Sent before the language was recorded: those were all in English.
  const lang = holder.sentIn ?? (holder.sentAt ? "en" : languageFor(owner));
  return familyText(lang, "invite.subject", { owner: owner.name });
}

/**
 * To everyone the Owner named, when the check-in ladder ends unanswered.
 * The ladder alone never releases anything: it asks people to check.
 *
 * `unreachable`: our emails to the Owner do not arrive. Then "we have not
 * heard from them" would be unfair to the Owner and frighten the family for
 * nothing. It says what we know, and asks them to pass it on.
 */
export function checkOnOwner(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; role: "witness" | "beneficiary"; cycleKey: string; holderId: string; /** Subject of the Owner's own email to them. */ invitation: string; unreachable?: boolean }
): EmailMessage {
  const owner = args.ownerName;
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: [args.unreachable ? "check.unreachable.subject" : "check.subject", { owner }],
    paragraphs: [
      p("hello", { name: args.name }),
      p(args.unreachable ? `check.unreachable.${args.role}` : `check.${args.role}`, { owner }),
      p("check.please"),
      p("check.passed", { owner, subject: args.invitation }),
      p("check.rule", { owner }),
    ],
    idempotencyKey: `check-on-owner:${args.cycleKey}:${args.holderId}`,
    holder: { role: args.role, id: args.holderId },
  });
}

/** One side has confirmed; the other side is asked to confirm too, if it is true. */
export function confirmOtherSide(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; confirmerName: string; role: HolderRole; releaseId: string; holderId: string; /** Subject of the Owner's own email to them. */ invitation: string }
): EmailMessage {
  const names = { owner: args.ownerName, confirmer: args.confirmerName };
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: ["confirm.subject", names],
    paragraphs: [
      p("hello", { name: args.name }),
      p("confirm.told", names),
      p("confirm.true", { owner: args.ownerName, subject: args.invitation }),
      p("confirm.nottrue"),
    ],
    idempotencyKey: `confirm-other-side:${args.releaseId}:${args.holderId}`,
    holder: { role: args.role, id: args.holderId },
  });
}

/** We can no longer read what this side gave us: the same people are asked to confirm once more. */
export function confirmAgain(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; role: HolderRole; releaseId: string; holderId: string; invitation: string; /** So that a second loss asks again. */ keyId: string }
): EmailMessage {
  const owner = args.ownerName;
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: ["again.subject", { owner }],
    paragraphs: [
      p("hello", { name: args.name }),
      p("again.told", { owner }),
      p("confirm.true", { owner, subject: args.invitation }),
      p("confirm.nottrue"),
    ],
    idempotencyKey: `confirm-again:${args.releaseId}:${args.holderId}:${args.keyId}`,
    holder: { role: args.role, id: args.holderId },
  });
}

export const releaseWarningKey = (releaseId: string, step: string): string => `release-warning:${releaseId}:${step}`;

/**
 * The Owner's warning, on every channel, throughout the 21 days. One tap
 * stops it. Stopping can only ever delay a release, never expose anything,
 * so the link alone is enough.
 */
export function releaseWarning(
  ctx: TemplateContext,
  args: {
    to: string;
    ownerName: string;
    confirmers: string[];
    /** Absent while only one side has confirmed. */
    deliverOn?: Date;
    stopToken: string;
    releaseId: string;
    step: string;
  }
): EmailMessage {
  const lang = langOf(ctx);
  const who = list(lang, args.confirmers);
  const date = args.deliverOn ? longDate(lang, args.deliverOn) : "";
  const stage = args.deliverOn ? "dated" : "first";
  return message(ctx, {
    to: { email: args.to, name: args.ownerName },
    subject: [`warning.${stage}.subject`, { who, date }],
    paragraphs: [
      p("hello", { name: args.ownerName }),
      p(`warning.${stage}.told`, { who, date }),
      p(`warning.${stage}.action`),
    ],
    cta: { label: "warning.button", url: link(ctx, withLanguage(`/handover/stop#${encodeURIComponent(args.stopToken)}`, lang)) },
    idempotencyKey: releaseWarningKey(args.releaseId, args.step),
  });
}

/** To the people who confirmed, when the Owner stops a release. */
export function releaseStopped(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; role: HolderRole; releaseId: string; holderId: string; /** Notes and code had already reached them. */ received?: boolean }
): EmailMessage {
  const owner = args.ownerName;
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: ["stopped.subject", { owner }],
    paragraphs: args.received
      ? [p("hello", { name: args.name }), p("stopped.sent", { owner }), p("stopped.delete", { owner })]
      : [p("hello", { name: args.name }), p("stopped.told", { owner }), p("stopped.thanks")],
    idempotencyKey: `release-stopped:${args.releaseId}:${args.holderId}`,
    holder: { role: args.role, id: args.holderId },
  });
}

/**
 * The notes, as the password-protected PDF the Owner's phone built. We
 * cannot open it. The code follows in a separate email.
 */
export function familyPdf(
  ctx: TemplateContext,
  args: {
    to: string;
    name: string;
    ownerName: string;
    releaseId: string;
    beneficiaryId: string;
    part: number;
    parts: number;
    pdfBase64: string;
    /** Which copy this is (copyStamp): a newer one is a new email. */
    copy: string;
    /** Set when the notes changed after this copy was made: the day it was made. */
    olderFrom?: Date;
  }
): EmailMessage {
  const params = { owner: args.ownerName, part: args.part, parts: args.parts };
  const several = args.parts > 1;
  // Marks are kept: without \p{M} a Hindi name loses its vowels.
  const safeName = args.ownerName.replace(/[^\p{L}\p{M}\p{N} .'-]/gu, "").trim() || "legaCrypt";
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: [several ? "pdf.subject.part" : "pdf.subject", params],
    paragraphs: [
      p("hello", { name: args.name }),
      p(several ? "pdf.intro.part" : "pdf.intro", params),
      ...(args.olderFrom ? [p("pdf.older", { owner: args.ownerName, date: longDate(langOf(ctx), args.olderFrom) })] : []),
      p("pdf.locked"),
      p("pdf.private"),
    ],
    idempotencyKey: `handover-pdf:${args.releaseId}:${args.beneficiaryId}:${args.copy}:${args.part}`,
    holder: { role: "beneficiary", id: args.beneficiaryId },
    attachments: [
      {
        filename: `${text(langOf(ctx), several ? "pdf.filename.part" : "pdf.filename", { ...params, owner: safeName })}.pdf`,
        contentType: "application/pdf",
        contentBase64: args.pdfBase64,
      },
    ],
  });
}

/** At release, to a Beneficiary whose notes the Owner's phone never put in a copy. */
export function copyNotHere(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; releaseId: string; beneficiaryId: string }
): EmailMessage {
  const owner = args.ownerName;
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: ["nocopy.subject", { owner }],
    paragraphs: [p("hello", { name: args.name }), p("nocopy.told", { owner }), p("nocopy.wait")],
    idempotencyKey: `no-copy-yet:${args.releaseId}:${args.beneficiaryId}`,
    holder: { role: "beneficiary", id: args.beneficiaryId },
  });
}

/** At release, to a Beneficiary the Owner left no notes for: otherwise they would wait for ever. */
export function noNotesForYou(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; releaseId: string; beneficiaryId: string }
): EmailMessage {
  const owner = args.ownerName;
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: ["nonotes.subject", { owner }],
    paragraphs: [p("hello", { name: args.name }), p("nonotes.told", { owner }), p("nonotes.nothing")],
    idempotencyKey: `no-notes:${args.releaseId}:${args.beneficiaryId}`,
    holder: { role: "beneficiary", id: args.beneficiaryId },
  });
}

/** The code that opens the PDF: the one email that carries key material (see THE RULE). */
export function handoverCode(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; code: string; releaseId: string; beneficiaryId: string; /** Which copy it opens. */ copy: string }
): EmailMessage {
  const owner = args.ownerName;
  return message(ctx, {
    to: { email: args.to, name: args.name },
    subject: ["handover.subject", { owner }],
    paragraphs: [
      p("hello", { name: args.name }),
      p("handover.here", { owner }),
      { code: groupCode(args.code) },
      p("handover.how", { count: args.code.length }),
      p("handover.keep"),
    ],
    idempotencyKey: `handover-code:${args.releaseId}:${args.beneficiaryId}:${args.copy}`,
    holder: { role: "beneficiary", id: args.beneficiaryId },
  });
}
