/**
 * What a family member reads outside an email from legaCrypt: the pages an
 * emailed link opens, the invitation the Owner sends, and the locked PDF.
 * Same rules as ../messages/en.ts. Kept apart from it so the phone and these
 * pages do not carry every email in every language.
 */
export const en = {
  "broken.title": "This link does not open",
  "broken.incomplete": "Part of the link is missing. Please open it straight from the email, by tapping it, rather than copying it.",
  "broken.later": "This link does not open. Please try again later.",
  "error.general": "Something went wrong. Please try again.",
  "button.back": "Go back",

  "sent.title": "{owner}'s notes have been sent",
  "sent.body": "Everything {owner} left has already gone to the family by email. There is nothing more to do here.",
  "checked.title": "Your link works",
  "checked.body": "Please keep {owner}'s email. Nobody has been told anything; {owner} only sees that you checked.",
  "thanks.title": "Thank you. We are so sorry.",
  "thanks.both": "Both a Witness and a Beneficiary have now confirmed. If {owner} does not stop it, the notes go to the family by email on {date}. We are warning {owner} until then, in case this is a mistake.",
  "thanks.witness": "We have asked a Beneficiary to confirm too, and told {owner}, in case this is a mistake. Nothing is sent until both have confirmed and 21 days have passed.",
  "thanks.beneficiary": "We have asked a Witness to confirm too, and told {owner}, in case this is a mistake. Nothing is sent until both have confirmed and 21 days have passed.",

  "hello": "Hello {name}",
  "intro.witness": "{owner} named you as a Witness in legaCrypt, which keeps their important papers for the family.",
  "intro.beneficiary": "{owner} uses legaCrypt to keep their important papers for you and the family.",
  "already.both": "You have already confirmed. Both sides have confirmed, and the 21-day wait has begun.",
  "already.witness": "You have already confirmed. We are waiting for a Beneficiary to confirm too.",
  "already.beneficiary": "You have already confirmed. We are waiting for a Witness to confirm too.",

  "explain.code": "We are very sorry. Before anything happens, we email you a 6-digit code to make sure this is you.",
  "explain.witness": "Nothing is sent on your word alone. A Beneficiary must confirm too, and then we wait 21 days, warning {owner} all along. If {owner} is well, they stop it with one tap.",
  "explain.beneficiary": "Nothing is sent on your word alone. A Witness must confirm too, and then we wait 21 days, warning {owner} all along. If {owner} is well, they stop it with one tap.",
  "code.send": "Email me a code at {email}",
  "code.sending": "Sending…",
  "code.label": "The code we emailed you",
  "code.hint": "We sent it to {email}. It is valid for 10 minutes.",
  "code.confirm": "Confirm that {owner} has passed away",
  "code.confirming": "Confirming…",
  "code.again": "Send a new code",
  "check.button": "Check it works",
  "check.working": "Checking…",
  "check.note": "Checking tells nobody anything. It only shows that your link still works.",
  "passed.button": "{owner} has passed away",

  "stop.done.title": "Stopped. We are glad you are well.",
  "stop.done.body": "Nothing has been sent to anyone. The people who confirmed have been told it was a mistake. Your notes are exactly as they were.",
  "stop.failed.title": "We could not stop it from this link",
  "stop.failed.hint": "If a release is still under way, open the legaCrypt app: the banner on the check-in screen stops it.",
  "cancel.done.title": "Stopped",
  "cancel.done.body": "Nobody can use that recovery now. Your password, your notes and your phone are exactly as they were. If you think someone has your Recovery Kit, sign in and make a new one in Settings.",

  "invite.subject": "Please keep this email — from {owner}",
  "invite.dear": "Dear {name},",
  "invite.witness.named": "I have named you as a Witness in legaCrypt, which looks after my important papers for the family.",
  "invite.witness.keep": "Please keep this email. If anything happens to me, you will be asked to confirm it by opening the link below. You will never be sent my papers, and nothing happens on your word alone.",
  "invite.beneficiary.uses": "I use legaCrypt to keep my important papers safe for the family. If anything happens to me, you will receive my papers by email.",
  "invite.beneficiary.keep": "Please keep this email. If anything happens to me, open the link below to let legaCrypt know. Your papers will then reach you, after someone else has confirmed it too and a waiting period has passed.",
  "invite.link": "Confirm with legaCrypt:",
  "invite.check": "If you would like to check now that the link works, open it and choose <q>Check it works</q>. That tells nobody anything.",
  "invite.witness.bye": "Thank you,",
  "invite.beneficiary.bye": "With love,",

  "pdf.title": "Notes from {owner}",
  "pdf.for": "For {name}",
  "pdf.part": "Part {part} of {parts}",
  "pdf.intro": "{owner} wrote these down for you in legaCrypt, so that you would have them when you needed them. This copy was last brought up to date on {date}.",
  "pdf.count.one": "It holds 1 note. Some details may have changed since they were written, so please check them before relying on them.",
  "pdf.count.many": "It holds {count} notes. Some details may have changed since they were written, so please check them before relying on them.",
  "pdf.untitled": "Untitled note",
  "pdf.changed": "Last changed {date}",
  "pdf.attached": "Attached: {file} ({size})",
  "pdf.pages": "Its pages follow.",
  "pdf.inside": "This file is inside this PDF as “{file}”. Most PDF readers show it under Attachments (a paperclip), where you can open or save it.",

  "late.title": "Not everything has been sent yet",
  "late.body": "The waiting period is over. Some of {owner}'s notes have not gone out yet. We keep trying, and there is nothing you need to do here.",
  "stop.part.body": "Some of your notes had already gone to {names}. We have told them that you are well, and nobody will receive anything more. Please open legaCrypt, so that your phone can make a new code.",
  "pdf.leftOut": "This note also has a file, {file} ({size}). It was too large to send by email, so it is not in this PDF. It is still in {owner}'s legaCrypt.",
  "pdf.unreadable": "This note could not be read when this copy was made.",
} as const;

export type FamilyKey = keyof typeof en;
export type FamilyMessages = Record<FamilyKey, string>;
