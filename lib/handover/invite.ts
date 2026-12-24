/**
 * legaCrypt - The email the Owner sends each Witness and Beneficiary.
 *
 * It goes from the Owner's own mailbox, never from legaCrypt
 * (the Authentication design page (Notion) §7). The person's piece of the handover code is
 * inside the link, after the `#`. If legaCrypt sent these emails, it would
 * hold every piece and could make the code whenever it liked.
 */

import { familyText, type FamilyKey } from "../i18n/family";
import type { LanguageCode } from "../i18n/languages";
import { handoverPath } from "../routes";
import type { HolderRole } from "./code";

export interface HolderEmail {
  to: string;
  subject: string;
  body: string;
  link: string;
}

/**
 * The email, ready for the Owner's mail app. `webBase` is the host that
 * serves the handover page (lib/config.ts, publicWebUrl).
 */
export function holderEmail(args: {
  role: HolderRole;
  ownerName: string;
  person: { name: string; email: string; linkId: string };
  piece: string;
  webBase: string;
  /** The family's language; the page behind the link opens in it too. */
  lang: LanguageCode;
}): HolderEmail {
  const t = (key: FamilyKey, params?: Record<string, string>) => familyText(args.lang, key, params);
  const link = `${args.webBase.replace(/\/+$/, "")}${handoverPath(args.person.linkId, args.piece, args.lang)}`;
  const first = args.person.name.split(/\s+/)[0] || args.person.name;
  const [who, keep, bye] =
    args.role === "witness"
      ? [t("invite.witness.named"), t("invite.witness.keep"), t("invite.witness.bye")]
      : [t("invite.beneficiary.uses"), t("invite.beneficiary.keep"), t("invite.beneficiary.bye")];
  const body = [
    t("invite.dear", { name: first }),
    "",
    who,
    "",
    keep,
    "",
    t("invite.link"),
    link,
    "",
    t("invite.check"),
    "",
    bye,
    args.ownerName,
  ];
  return { to: args.person.email, subject: t("invite.subject", { owner: args.ownerName }), body: body.join("\n"), link };
}

/** A `mailto:` link that opens the Owner's mail app with the email written. */
export function mailtoUrl(email: HolderEmail): string {
  // encodeURIComponent, not URLSearchParams: some mail apps show a "+" for
  // every space.
  return `mailto:${encodeURIComponent(email.to)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
}
