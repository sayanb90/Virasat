/** legaCrypt - Push notifications: the shapes every driver shares. */

export type PushPlatform = "ios" | "android";

export interface PushMessage {
  token: string;
  platform: PushPlatform;
  /**
   * Shown on the lock screen, to anyone holding the phone. Never a note, a
   * name or an amount: only that something needs the Owner, in legaCrypt.
   */
  title: string;
  body: string;
  /** For the app, when the notification is tapped. Not shown. */
  data?: Record<string, string>;
}

export type PushResult =
  | { ok: true }
  /** `gone`: the service says this token will never work again; forget it. */
  | { ok: false; error: string; gone?: boolean };

export interface PushDriver {
  readonly name: string;
  /**
   * True when a message this driver accepts really goes to the phone. Only
   * that counts as warning the Owner that their notes are about to be sent.
   * Required, so that every new driver has to answer it.
   */
  readonly delivers: boolean;
  send(message: PushMessage): Promise<PushResult>;
}
