/**
 * legaCrypt - The email the Owner sends each Witness and Beneficiary.
 *
 * It goes from the Owner's own mailbox, never from legaCrypt
 * (the Authentication design page (Notion) §7). The person's piece of the handover code is
 * inside the link, after the `#`. If legaCrypt sent these emails, it would
 * hold every piece and could make the code whenever it liked.
 */

import { holderEmailSubject } from "../email/templates";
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
}): HolderEmail {
  const link = `${args.webBase.replace(/\/+$/, "")}${handoverPath(args.person.linkId, args.piece)}`;
  const first = args.person.name.split(/\s+/)[0] || args.person.name;
  const body =
    args.role === "witness"
      ? [
          `Dear ${first},`,
          "",
          `I have named you as a Witness in legaCrypt, which looks after my important papers for the family.`,
          "",
          `Please keep this email. If anything happens to me, you will be asked to confirm it by opening the link below. You will never be sent my papers, and nothing happens on your word alone.`,
          "",
          `Confirm with legaCrypt:`,
          link,
          "",
          `If you would like to check now that the link works, open it and choose "Check it works". That tells nobody anything.`,
          "",
          `Thank you,`,
          args.ownerName,
        ]
      : [
          `Dear ${first},`,
          "",
          `I use legaCrypt to keep my important papers safe for the family. If anything happens to me, you will receive my papers by email.`,
          "",
          `Please keep this email. If anything happens to me, open the link below to let legaCrypt know. Your papers will then reach you, after someone else has confirmed it too and a waiting period has passed.`,
          "",
          `Confirm with legaCrypt:`,
          link,
          "",
          `If you would like to check now that the link works, open it and choose "Check it works". That tells nobody anything.`,
          "",
          `With love,`,
          args.ownerName,
        ];
  return { to: args.person.email, subject: holderEmailSubject(args.ownerName), body: body.join("\n"), link };
}

/** A `mailto:` link that opens the Owner's mail app with the email written. */
export function mailtoUrl(email: HolderEmail): string {
  // encodeURIComponent, not URLSearchParams: some mail apps show a "+" for
  // every space.
  return `mailto:${encodeURIComponent(email.to)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
}
