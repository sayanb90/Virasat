/**
 * legaCrypt - Email transport contract.
 *
 * Deliberately provider-agnostic. The app composes messages; a driver puts
 * them on the wire. Swapping Resend for SendGrid, or for a provider that does
 * not exist yet, must not touch a single template or caller.
 *
 * What a legaCrypt email may contain is a security question, not a formatting
 * one. See the rule in `templates.ts`: no email this app sends ever carries
 * key material, passphrase material or decrypted note content.
 */

import type { ContactPerson } from "../contact/log";

export interface EmailAddress {
  email: string;
  name?: string;
}

export interface EmailMessage {
  to: EmailAddress;
  subject: string;
  /** Plain text is mandatory. Many of this audience read mail as text. */
  text: string;
  /** HTML is optional and must carry no information the text lacks. */
  html?: string;
  /**
   * Stable identity for this exact message, so a ladder that is recomputed on
   * every read cannot send the same reminder twice. See `dispatch.ts`.
   */
  idempotencyKey: string;
  /**
   * Files sent with the message. Only one email carries any: a Beneficiary's
   * password-protected PDF at release, which the server cannot open.
   */
  attachments?: EmailAttachment[];
  /** Whom it is for, by role and id, for the contact log. Not sent to the provider. */
  person?: ContactPerson;
}

export interface EmailAttachment {
  filename: string;
  contentType: string;
  /** The file, base64-encoded. */
  contentBase64: string;
}

export interface SendResult {
  ok: boolean;
  /** The provider's own id, when it gives one. Useful for support requests. */
  providerId?: string;
  error?: string;
}

/** What `sendEmail` answers. */
export interface MailResult extends SendResult {
  /** Not sent now: it went out before, or another send of it is under way. */
  skipped?: boolean;
  /** This message, now or before, was accepted by a driver that delivers. */
  delivered: boolean;
}

/** What became of an email, in our words. Each driver translates its provider's. */
export type DeliveryResult =
  | "delivered"
  /** Turned away for now: a full mailbox, a server that is down. */
  | "soft_bounce"
  /** Turned away for good: there is no such mailbox. */
  | "hard_bounce"
  | "invalid_address"
  /** Not sent at all: the provider has the address on its block list. */
  | "blocked"
  | "spam"
  | "unsubscribed";

export interface DeliveryReport {
  /** The same for every copy of the same report, so a repeated one changes nothing. */
  id: string;
  /** The provider's id for the message, as `SendResult.providerId` gave it. */
  messageId: string;
  email: string;
  result: DeliveryResult;
  /** When it happened, by the provider's clock. */
  at: Date;
  reason?: string;
}

/** The provider calling us to say what became of an email. */
export interface DeliveryWebhook {
  /** False without its secret. Nothing is accepted then. */
  readonly ready: boolean;
  readonly notReadyReason?: string;
  /** Whether the call proves it comes from the provider. Asked before the body is read. */
  accepts(headers: Headers): boolean;
  /** The reports in it; those we have no use for are left out. Null: this is not a report at all. */
  read(rawBody: string, received: Date): DeliveryReport[] | null;
}

export interface EmailDriver {
  /** Short name for logs, the audit trail and `GET /api/email/status`. */
  readonly name: string;
  /**
   * True when the driver has everything it needs to actually deliver. A
   * driver missing its API key reports false rather than throwing on first
   * send, so the app can degrade loudly instead of silently dropping mail.
   */
  readonly ready: boolean;
  /**
   * True when a message this driver accepts really goes to the person. A
   * release counts nothing else: not as a warning to the Owner, not as notes
   * sent. Required, so that every new driver has to answer it.
   */
  readonly delivers: boolean;
  /** Why it is not ready, when it is not. */
  readonly notReadyReason?: string;
  send(message: EmailMessage, from: EmailAddress): Promise<SendResult>;
  /** Absent for a provider whose reports we do not read yet. */
  readonly webhook?: DeliveryWebhook;
}
