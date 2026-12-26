/**
 * legaCrypt - Mailer.
 *
 * Driver is chosen by environment, defaulting to `console`: a deployment that
 * forgot to configure email prints to the log rather than silently dropping a
 * release notice, and never posts a real address to an unconfigured provider.
 *
 * Configuration:
 *   EMAIL_DRIVER     console (default) | brevo | resend | sendgrid
 *   EMAIL_ATTACHMENT_DRIVER
 *                    optional, same choices: carries the messages that have
 *                    files (a Beneficiary's PDF at release) instead of
 *                    EMAIL_DRIVER, for when its provider limits file size
 *   EMAIL_FROM       e.g. "legaCrypt <no-reply@legacrypt.tensortlabs.com>"   (required for real sends)
 *   APP_URL          e.g. "https://legacrypt.tensortlabs.com"              (links in emails)
 *   BREVO_API_KEY    when a driver is brevo
 *   RESEND_API_KEY   when a driver is resend
 *   SENDGRID_API_KEY when a driver is sendgrid
 *   EMAIL_REDIRECT_TO  development and demos only: deliver every message to
 *                      this one address instead, with the intended recipient
 *                      in the subject. Lets a whole flow (owners, witnesses,
 *                      beneficiaries) land in one inbox, and is what a
 *                      provider's sandbox needs (Resend's onboarding@resend.dev
 *                      sends only to the account's own address).
 */

import { createBrevoDriver } from "./drivers/brevo";
import { createConsoleDriver } from "./drivers/console";
import { createResendDriver } from "./drivers/resend";
import { createSendGridDriver } from "./drivers/sendgrid";
import { claim, record, wasDelivered } from "./outbox";
import type { EmailAddress, EmailDriver, EmailMessage, MailResult, SendResult } from "./types";
import type { TemplateContext } from "./templates";
import { languageFor } from "../i18n/languages";

const DEFAULT_FROM: EmailAddress = { email: "hello@legacrypt.local", name: "legaCrypt" };
const DEFAULT_APP_URL = "http://localhost:3000";

/** Parses `Name <addr@host>` or a bare address. */
export function parseFrom(raw: string | undefined): EmailAddress {
  if (!raw) return DEFAULT_FROM;
  const match = raw.match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
  if (match) return { name: match[1] || undefined, email: match[2] };
  return { email: raw.trim() };
}

export function resolveDriver(env: NodeJS.ProcessEnv = process.env, name: string | undefined = env.EMAIL_DRIVER): EmailDriver {
  switch ((name ?? "console").toLowerCase()) {
    case "brevo":
      return createBrevoDriver(env.BREVO_API_KEY);
    case "resend":
      return createResendDriver(env.RESEND_API_KEY);
    case "sendgrid":
      return createSendGridDriver(env.SENDGRID_API_KEY);
    case "console":
      return createConsoleDriver(env);
    default:
      // An unrecognised driver name is a configuration mistake, and silently
      // falling back to console would hide it. Report it instead.
      return {
        name: `unknown:${name}`,
        ready: false,
        delivers: false,
        notReadyReason: `EMAIL_DRIVER="${name}" is not a driver. Use console, brevo, resend or sendgrid.`,
        async send() {
          return { ok: false, error: `EMAIL_DRIVER="${name}" is not a driver.` };
        },
      };
  }
}

/**
 * The driver for one message: EMAIL_ATTACHMENT_DRIVER when the message has
 * files and one is set, otherwise EMAIL_DRIVER.
 */
export function driverFor(message: EmailMessage, env: NodeJS.ProcessEnv = process.env): EmailDriver {
  const forFiles = env.EMAIL_ATTACHMENT_DRIVER?.trim();
  return message.attachments?.length && forFiles ? resolveDriver(env, forFiles) : resolveDriver(env);
}

/**
 * `owner`: whose account the email is about. Everyone it involves is written
 * to in that Owner's language. Required, so that no email can fall back to
 * English by accident; undefined is for an address with no account yet.
 */
export function templateContext(owner: { language?: string } | undefined): TemplateContext {
  return { appUrl: process.env.APP_URL ?? DEFAULT_APP_URL, lang: languageFor(owner) };
}

export interface MailerStatus {
  driver: string;
  ready: boolean;
  reason?: string;
  /** The driver for messages with files, when it is not the one above. */
  attachmentDriver?: string;
  from: string;
  appUrl: string;
}

export function mailerStatus(): MailerStatus {
  const driver = resolveDriver();
  const from = parseFrom(process.env.EMAIL_FROM);
  return {
    driver: driver.name,
    ready: driver.ready,
    reason: driver.notReadyReason,
    ...(process.env.EMAIL_ATTACHMENT_DRIVER?.trim() ? { attachmentDriver: resolveDriver(process.env, process.env.EMAIL_ATTACHMENT_DRIVER.trim()).name } : {}),
    from: from.name ? `${from.name} <${from.email}>` : from.email,
    appUrl: templateContext(undefined).appUrl,
  };
}

/**
 * Why this server must not start in production as configured, or null.
 *
 * Codes, reminders and the release itself all travel by email, so a server
 * that cannot send them is broken, however healthy it looks: sign-up would
 * wait for a code that never comes. Only the test harness (LEGACRYPT_E2E=1),
 * which reads the outbox instead, and a throwaway server that says so
 * (ALLOW_CONSOLE_EMAIL=1, for the restore drill in docs/deploy.md) run
 * without a provider.
 */
export function productionMailProblem(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV !== "production" || env.LEGACRYPT_E2E === "1" || env.ALLOW_CONSOLE_EMAIL === "1") return null;
  const names = [env.EMAIL_DRIVER ?? "console"];
  const forFiles = env.EMAIL_ATTACHMENT_DRIVER?.trim();
  if (forFiles) names.push(forFiles);
  for (const name of names) {
    const driver = resolveDriver(env, name);
    if (!driver.ready) return driver.notReadyReason ?? `Email driver "${driver.name}" is not configured.`;
    if (!driver.delivers) {
      return `EMAIL_DRIVER is ${driver.name}, which sends nothing. Set EMAIL_DRIVER=brevo and BREVO_API_KEY (the Runbook (Notion) §5.1), or ALLOW_CONSOLE_EMAIL=1 for a throwaway server.`;
    }
  }
  // Every warning, PDF and code would go to that one inbox, and to nobody it is meant for.
  if (env.EMAIL_REDIRECT_TO?.trim()) return "EMAIL_REDIRECT_TO is set, so no email would reach the person it is for. Remove it, or set ALLOW_CONSOLE_EMAIL=1 for a throwaway server.";
  if (!env.EMAIL_FROM) return "EMAIL_FROM is not set. It must be an address on the domain verified with the provider.";
  if (!env.APP_URL || !/^https:\/\//.test(env.APP_URL)) {
    return "APP_URL must be the server's https:// address: every link in an email opens there.";
  }
  return null;
}

/** The message as delivered under EMAIL_REDIRECT_TO; unchanged when it is unset. */
export function redirected(message: EmailMessage, to: string | undefined = process.env.EMAIL_REDIRECT_TO): EmailMessage {
  const target = to?.trim();
  if (!target || target.toLowerCase() === message.to.email.toLowerCase()) return message;
  const intended = message.to.name ? `${message.to.name} <${message.to.email}>` : message.to.email;
  const note = `[Redirected by EMAIL_REDIRECT_TO. Meant for: ${intended}]`;
  return {
    ...message,
    to: { email: target, name: message.to.name },
    subject: `[to ${message.to.email}] ${message.subject}`,
    text: `${note}\n\n${message.text}`,
    ...(message.html ? { html: `<p style="color:#666;font-size:13px">${note.replace(/</g, "&lt;")}</p>${message.html}` } : {}),
  };
}

/**
 * Sends one message, at most once.
 *
 * Never throws: a provider outage must not take down the route that triggered
 * it — above all `/api/heartbeat`, which a user loads to tell us they are
 * alive. The result says what happened and the outbox records it.
 */
// On globalThis: see lib/state/mockDatabase.ts.
const mailG = globalThis as { __legacryptSentForTesting?: EmailMessage[] };

/**
 * Every message handed to a driver, kept only when LEGACRYPT_E2E=1 so the
 * end-to-end tests can read what a person would find in their inbox: the
 * PDF and the code at release. Read through /api/test/mail.
 */
export function sentForTesting(): EmailMessage[] {
  return (mailG.__legacryptSentForTesting ??= []);
}

export async function sendEmail(message: EmailMessage): Promise<MailResult> {
  const driver = driverFor(message);
  const from = parseFrom(process.env.EMAIL_FROM);

  // After anything above that can throw: a claim is released only by record().
  if (!claim(message.idempotencyKey, driver.delivers)) {
    return { ok: true, skipped: true, delivered: wasDelivered(message.idempotencyKey) };
  }

  if (!driver.ready) {
    const error = driver.notReadyReason ?? `Email driver "${driver.name}" is not configured.`;
    record({
      idempotencyKey: message.idempotencyKey,
      to: message.to.email,
      subject: message.subject,
      driver: driver.name,
      status: "failed",
      error,
      at: new Date().toISOString(),
    });
    return { ok: false, error, delivered: false };
  }

  if (process.env.LEGACRYPT_E2E === "1") {
    const sent = sentForTesting();
    sent.push(message);
    if (sent.length > 200) sent.shift();
  }

  let result: SendResult;
  try {
    result = await driver.send(redirected(message), from);
  } catch (err) {
    result = { ok: false, error: err instanceof Error ? err.message : "Email driver threw." };
  }

  if (!result.ok) {
    // The kind of email, never the address: logs are read by more people
    // than the database is.
    const kind = message.idempotencyKey.split(":")[0];
    console.warn(`[email] ${kind} not sent via ${driver.name}: ${result.error ?? "no reason given"}. Left open in the outbox to try again.`);
  }

  record({
    idempotencyKey: message.idempotencyKey,
    to: message.to.email,
    subject: message.subject,
    driver: driver.name,
    status: result.ok ? "sent" : "failed",
    ...(result.ok && !driver.delivers ? { printed: true as const } : {}),
    providerId: result.providerId,
    error: result.error,
    at: new Date().toISOString(),
  });

  return { ...result, delivered: result.ok && driver.delivers };
}

export { listOutbox, resetOutbox, alreadySent, wasDelivered } from "./outbox";
export type { EmailMessage, EmailAddress, EmailDriver, MailResult, SendResult } from "./types";
