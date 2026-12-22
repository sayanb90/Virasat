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
 */

import { groupCode } from "../handover/code";
import type { EmailAttachment, EmailMessage } from "./types";

export interface TemplateContext {
  /** Absolute base URL for links, e.g. https://legacrypt.app */
  appUrl: string;
}

function link(ctx: TemplateContext, path: string): string {
  return `${ctx.appUrl.replace(/\/+$/, "")}${path}`;
}

const SIGN_OFF = "— legaCrypt";

/** Wraps plain text in minimal, high-contrast, large-type HTML. */
export function toHtml(subject: string, paragraphs: string[], cta?: { label: string; url: string }): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 18px;font-size:17px;line-height:1.65;color:#11161c;">${p}</p>`)
    .join("\n      ");

  const button = cta
    ? `<p style="margin:28px 0;"><a href="${cta.url}" style="display:inline-block;padding:18px 28px;font-size:18px;font-weight:600;color:#ffffff;background:#0b6e7f;border-radius:14px;text-decoration:none;">${cta.label}</a></p>`
    : "";

  return `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#f7f8fb;font-family:system-ui,-apple-system,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:20px;padding:32px;">
    <h1 style="margin:0 0 20px;font-size:23px;line-height:1.3;color:#11161c;">${subject}</h1>
      ${body}
    ${button}
    <p style="margin:28px 0 0;font-size:15px;color:#5b6472;">${SIGN_OFF}</p>
  </div>
</body></html>`;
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
    daysUntilRelease: number;
    notificationId: string;
    /** The Owner's account and check-in cycle: each Owner's ladder, once per cycle. */
    cycleKey: string;
  }
): EmailMessage {
  const url = link(ctx, "/heartbeat");
  const days = args.daysUntilRelease;

  const subject =
    args.tone === "gentle"
      ? "A quick hello from legaCrypt"
      : args.tone === "urgent"
        ? "Please let us know you are well"
        : "We still have not heard from you";

  const opening =
    args.tone === "gentle"
      ? `It has been a while since we heard from you, so this is just a friendly hello.`
      : args.tone === "urgent"
        ? `We have written a few times and have not heard back, so we wanted to try again.`
        : `We have not been able to reach you, and we do not want to pass anything on by mistake.`;

  const consequence =
    days > 0
      ? `If we do not hear from you in the next ${days} ${days === 1 ? "day" : "days"}, we will share what you saved with the people you chose. That is what you asked us to do — we would just rather hear from you first.`
      : `We will shortly share what you saved with the people you chose, which is what you asked us to do.`;

  const paragraphs = [
    `Hello ${args.ownerName},`,
    opening,
    `All you need to do is open legaCrypt and tap <strong>I am safe and well</strong>. It takes a moment, and then we will leave you in peace.`,
    consequence,
  ];

  return {
    to: { email: args.ownerEmail, name: args.ownerName },
    subject,
    text: [
      `Hello ${args.ownerName},`,
      opening,
      `All you need to do is open legaCrypt and tap "I am safe and well". It takes a moment, and then we will leave you in peace.`,
      consequence,
      "",
      url,
      "",
      SIGN_OFF,
    ].join("\n"),
    html: toHtml(subject, paragraphs, { label: "I am safe and well", url }),
    idempotencyKey: `ladder:${args.cycleKey}:${args.notificationId}`,
  };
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
  const url = link(ctx, "/heartbeat");
  const subject = "Please tell us you are well";
  return message(
    { email: args.ownerEmail, name: args.ownerName },
    subject,
    [
      `Hello ${args.ownerName},`,
      `Something has changed with the account that pays for legaCrypt, and we would like to be sure you are well.`,
      `All you need to do is open legaCrypt and tap <strong>I am safe and well</strong>. What you saved stays safe, whatever happens with the payment.`,
    ],
    `billing-concern:${args.key}`,
    { label: "I am safe and well", url }
  );
}

/* ---------------------------------------------------------------------- */
/* Sign-in                                                                */
/* ---------------------------------------------------------------------- */

/*
 * A six-digit code is not key material: it proves the reader owns the inbox,
 * is useless after ten minutes or five wrong tries, and opens nothing on its
 * own. Every sign-in email still follows THE RULE above.
 */

export type CodeEmailPurpose = "signup" | "new-device" | "reset" | "recover" | "confirm";

const CODE_REASON: Record<CodeEmailPurpose, { subject: string; why: string }> = {
  signup: {
    subject: "Your legaCrypt code",
    why: "Here is the code to confirm your email address and finish setting up legaCrypt.",
  },
  "new-device": {
    subject: "Your legaCrypt code for a new phone",
    why: "Someone is signing in to your legaCrypt account on a phone it has not seen before. If that is you, here is the code.",
  },
  reset: {
    subject: "Your legaCrypt code to change your password",
    why: "Here is the code to choose a new legaCrypt password on your phone.",
  },
  recover: {
    subject: "Your legaCrypt code to recover your account",
    why: "Here is the code to start recovering your legaCrypt account with your Recovery Kit.",
  },
  confirm: {
    subject: "Your legaCrypt code",
    why: "Here is the code to finish what you started on the legaCrypt page.",
  },
};

export function verificationCode(
  _ctx: TemplateContext,
  args: { email: string; code: string; purpose: CodeEmailPurpose; sendId: string }
): EmailMessage {
  const { subject, why } = CODE_REASON[args.purpose];
  const spaced = `${args.code.slice(0, 3)} ${args.code.slice(3)}`;
  const paragraphs = [
    `Hello,`,
    why,
    `<strong style="font-size:28px;letter-spacing:4px;">${spaced}</strong>`,
    `The code works for 10 minutes. Nobody from legaCrypt will ever ask you for it.`,
    `If you did not ask for this, you can ignore this email. Nothing will change.`,
  ];
  return {
    to: { email: args.email },
    subject,
    text: [
      `Hello,`,
      why,
      "",
      `    ${spaced}`,
      "",
      `The code works for 10 minutes. Nobody from legaCrypt will ever ask you for it.`,
      `If you did not ask for this, you can ignore this email. Nothing will change.`,
      "",
      SIGN_OFF,
    ].join("\n"),
    html: toHtml(subject, paragraphs),
    idempotencyKey: `code:${args.purpose}:${args.sendId}`,
  };
}

/** Sent instead of a sign-up code when the address already has an account. */
export function alreadyRegistered(
  ctx: TemplateContext,
  args: { email: string; sendId: string }
): EmailMessage {
  const subject = "You already have a legaCrypt account";
  const paragraphs = [
    `Hello,`,
    `Someone tried to create a new legaCrypt account with this email address. You already have one, so nothing new was made.`,
    `To get back in, open legaCrypt and sign in. If you have forgotten your password, choose "Forgot password?" on the sign-in screen.`,
  ];
  return {
    to: { email: args.email },
    subject,
    text: [...paragraphs, "", SIGN_OFF].join("\n"),
    html: toHtml(subject, paragraphs),
    idempotencyKey: `already-registered:${args.sendId}`,
  };
}

export function newDeviceSignedIn(
  ctx: TemplateContext,
  args: { email: string; name: string; deviceName: string; deviceId: string }
): EmailMessage {
  const url = link(ctx, "/settings");
  const subject = "A new phone signed in to legaCrypt";
  const paragraphs = [
    `Hello ${args.name},`,
    `Your legaCrypt account was just set up on a new phone: <strong>${args.deviceName}</strong>.`,
    `If that was you, there is nothing to do.`,
    `If it was not you, open legaCrypt on your own phone, go to Settings, and remove it. Then change your password.`,
  ];
  return {
    to: { email: args.email, name: args.name },
    subject,
    text: [
      `Hello ${args.name},`,
      `Your legaCrypt account was just set up on a new phone: ${args.deviceName}.`,
      `If that was you, there is nothing to do.`,
      `If it was not you, open legaCrypt on your own phone, go to Settings, and remove it. Then change your password.`,
      "",
      url,
      "",
      SIGN_OFF,
    ].join("\n"),
    html: toHtml(subject, paragraphs, { label: "Open Settings", url }),
    idempotencyKey: `new-device:${args.deviceId}`,
  };
}

export function passwordChanged(
  _ctx: TemplateContext,
  args: { email: string; name: string; sendId: string }
): EmailMessage {
  const subject = "Your legaCrypt password was changed";
  const paragraphs = [
    `Hello ${args.name},`,
    `Your legaCrypt password has just been changed. Any other phone signed in to your account will be asked to sign in again.`,
    `If you did not do this, please contact us straight away by replying to this email.`,
  ];
  return {
    to: { email: args.email, name: args.name },
    subject,
    text: [...paragraphs, "", SIGN_OFF].join("\n"),
    html: toHtml(subject, paragraphs),
    idempotencyKey: `password-changed:${args.sendId}`,
  };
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
  const url = link(ctx, `/welcome/recover/cancel#${encodeURIComponent(args.cancelToken)}`);
  const when = args.releasableAt.toUTCString().replace(/:\d\d GMT$/, " GMT");
  const subject = "Someone is recovering your legaCrypt account";
  const paragraphs = [
    `Hello ${args.name},`,
    `Someone has started recovering your legaCrypt account using your Recovery Kit. If nobody stops it, they will be able to choose a new password on <strong>${when}</strong>.`,
    `<strong>If this is you</strong>, there is nothing to do. Please wait until then.`,
    `<strong>If this is not you</strong>, tap the button below. It stops the recovery straight away, and nothing else changes.`,
  ];
  return {
    to: { email: args.email, name: args.name },
    subject,
    text: [
      `Hello ${args.name},`,
      `Someone has started recovering your legaCrypt account using your Recovery Kit. If nobody stops it, they will be able to choose a new password on ${when}.`,
      `If this is you, there is nothing to do. Please wait until then.`,
      `If this is not you, open the link below. It stops the recovery straight away, and nothing else changes.`,
      "",
      url,
      "",
      SIGN_OFF,
    ].join("\n"),
    html: toHtml(subject, paragraphs, { label: "This is not me — stop it", url }),
    idempotencyKey: `recovery-started:${args.recoveryId}`,
  };
}

/* ---------------------------------------------------------------------- */
/* Release (the Authentication design page (Notion) §7)                                    */
/* ---------------------------------------------------------------------- */

/** Plain text and HTML from the same paragraphs; HTML tags are dropped from the text. */
function message(
  to: { email: string; name?: string },
  subject: string,
  paragraphs: string[],
  idempotencyKey: string,
  cta?: { label: string; url: string },
  attachments?: EmailAttachment[]
): EmailMessage {
  const plain = paragraphs.map((p) => p.replace(/<[^>]+>/g, ""));
  return {
    to,
    subject,
    text: [...plain, ...(cta ? ["", cta.url] : []), "", SIGN_OFF].join("\n"),
    html: toHtml(subject, paragraphs, cta),
    idempotencyKey,
    ...(attachments ? { attachments } : {}),
  };
}

function longDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** The subject of the email the Owner sent each Witness and Beneficiary, so they can find it. */
export function holderEmailSubject(ownerName: string): string {
  return `Please keep this email — from ${ownerName}`;
}

/**
 * To everyone the Owner named, when the check-in ladder ends unanswered.
 * The ladder alone never releases anything: it asks people to check.
 */
export function checkOnOwner(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; role: "witness" | "beneficiary"; cycleKey: string; holderId: string }
): EmailMessage {
  const subject = `We have not heard from ${args.ownerName}`;
  return message(
    { email: args.to, name: args.name },
    subject,
    [
      `Hello ${args.name},`,
      `${args.ownerName} uses legaCrypt to keep important papers safe for their family, and named you as ${
        args.role === "witness" ? "a Witness" : "someone to receive them"
      }. We ask them to tell us now and then that they are well, and we have not heard from them for a long time.`,
      `<strong>Please check on them.</strong> If they are well, ask them to open legaCrypt.`,
      `If ${args.ownerName} has passed away, please find the email they sent you, with the subject "${holderEmailSubject(
        args.ownerName
      )}", and tap the button in it.`,
      `Nothing is sent to anyone until a Witness and a family member have both told us, and ${args.ownerName} then has 21 days to stop it.`,
    ],
    `check-on-owner:${args.cycleKey}:${args.holderId}`
  );
}

/** One side has confirmed; the other side is asked to confirm too, if it is true. */
export function confirmOtherSide(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; confirmerName: string; releaseId: string; holderId: string }
): EmailMessage {
  const subject = `${args.confirmerName} has told us about ${args.ownerName}`;
  return message(
    { email: args.to, name: args.name },
    subject,
    [
      `Hello ${args.name},`,
      `${args.confirmerName} has told us that ${args.ownerName} has passed away. We are very sorry.`,
      `If this is true, please find the email ${args.ownerName} sent you, with the subject "${holderEmailSubject(
        args.ownerName
      )}", and tap the button in it.`,
      `If it is not true, you do not need to do anything.`,
    ],
    `confirm-other-side:${args.releaseId}:${args.holderId}`
  );
}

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
  const url = link(ctx, `/handover/stop#${encodeURIComponent(args.stopToken)}`);
  const who = args.confirmers.join(" and ");
  const subject = args.deliverOn
    ? `Your notes go to your family on ${longDate(args.deliverOn)}`
    : `${who} has told us you have passed away`;
  const paragraphs = args.deliverOn
    ? [
        `Hello ${args.ownerName},`,
        `${who} have told us you have passed away. <strong>Your notes go to your family on ${longDate(args.deliverOn)}.</strong>`,
        `If you are reading this, tap the button below. It stops everything straight away, and nothing is sent.`,
      ]
    : [
        `Hello ${args.ownerName},`,
        `${who} has told us you have passed away. Nothing is sent unless someone else confirms too, and you would then have 21 days to stop it.`,
        `If you are reading this, tap the button below to stop it now.`,
      ];
  return message({ email: args.to, name: args.ownerName }, subject, paragraphs, `release-warning:${args.releaseId}:${args.step}`, {
    label: "I am here — stop it",
    url,
  });
}

/** To the people who confirmed, when the Owner stops a release. */
export function releaseStopped(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; releaseId: string; holderId: string }
): EmailMessage {
  const subject = `${args.ownerName} has told us they are well`;
  return message(
    { email: args.to, name: args.name },
    subject,
    [
      `Hello ${args.name},`,
      `You told us that ${args.ownerName} had passed away. ${args.ownerName} has since told us they are well, so nothing will be sent.`,
      `Thank you for looking out for them. Please keep the email they sent you.`,
    ],
    `release-stopped:${args.releaseId}:${args.holderId}`
  );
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
  }
): EmailMessage {
  const of = args.parts > 1 ? ` (${args.part} of ${args.parts})` : "";
  const subject = `${args.ownerName} left these notes for you${of}`;
  const safeName = args.ownerName.replace(/[^\p{L}\p{N} .'-]/gu, "").trim() || "legaCrypt";
  return message(
    { email: args.to, name: args.name },
    subject,
    [
      `Hello ${args.name},`,
      `Some time ago, ${args.ownerName} wrote down details their family might one day need, and asked legaCrypt to pass them to you. They are in the PDF attached to this email${
        args.parts > 1 ? `, which is part ${args.part} of ${args.parts}` : ""
      }.`,
      `The PDF is locked. <strong>The code that opens it is not in this email.</strong> We are sending it to you separately, straight after this one.`,
      `We cannot read these notes ourselves. Only you can, with the code.`,
    ],
    `handover-pdf:${args.releaseId}:${args.beneficiaryId}:${args.part}`,
    undefined,
    [
      {
        filename: `${safeName} - notes for you${args.parts > 1 ? ` ${args.part} of ${args.parts}` : ""}.pdf`,
        contentType: "application/pdf",
        contentBase64: args.pdfBase64,
      },
    ]
  );
}

/** The code that opens the PDF: the one email that carries key material (see THE RULE). */
export function handoverCode(
  ctx: TemplateContext,
  args: { to: string; name: string; ownerName: string; code: string; releaseId: string; beneficiaryId: string }
): EmailMessage {
  const subject = `The code to open ${args.ownerName}'s notes`;
  return message(
    { email: args.to, name: args.name },
    subject,
    [
      `Hello ${args.name},`,
      `Here is the code that opens the PDF of ${args.ownerName}'s notes, which we sent you in the email just before this one:`,
      `<strong style="font-size:26px;letter-spacing:3px;">${groupCode(args.code)}</strong>`,
      `When your phone or computer asks for a password, type these ${args.code.length} letters and numbers in capitals, without the spaces.`,
      `Please keep this email somewhere safe, and do not forward it with the PDF. Anyone who has both can read the notes.`,
    ],
    `handover-code:${args.releaseId}:${args.beneficiaryId}`
  );
}
