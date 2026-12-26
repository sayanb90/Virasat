/**
 * The source texts. Every other language translates these keys.
 *
 * `{name}` is filled in, and escaped, by lib/i18n/translate.ts. Two tags are
 * allowed: <b> for emphasis, and <q> around the exact words on a button
 * (bold in HTML, in quotation marks in plain text). A test checks that every
 * translation keeps the same placeholders and tags.
 *
 * Voice: see lib/email/templates.ts. Short sentences, no jargon.
 */
export const en = {
  "hello": "Hello {name},",
  "hello.nobody": "Hello,",
  "button.safe": "I am safe and well",

  "ladder.gentle.subject": "A quick hello from legaCrypt",
  "ladder.gentle.opening": "It has been a while since we heard from you, so this is just a friendly hello.",
  "ladder.urgent.subject": "Please let us know you are well",
  "ladder.urgent.opening": "We have written a few times and have not heard back, so we wanted to try again.",
  "ladder.critical.subject": "We still have not heard from you",
  "ladder.critical.opening": "We have not been able to reach you, and we do not want to pass anything on by mistake.",
  "ladder.action": "All you need to do is open legaCrypt and tap <q>I am safe and well</q>. It takes a moment, and then we will leave you in peace.",
  "ladder.days.one": "If we do not hear from you in the next day, we will ask the people you chose to check on you.",
  "ladder.days.many": "If we do not hear from you in the next {days} days, we will ask the people you chose to check on you.",
  "ladder.days.none": "We will shortly ask the people you chose to check on you.",

  "concern.subject": "Please tell us you are well",
  "concern.changed": "Something has changed with the account that pays for legaCrypt, and we would like to be sure you are well.",
  "concern.action": "All you need to do is open legaCrypt and tap <q>I am safe and well</q>. What you saved stays safe, whatever happens with the payment.",

  "code.signup.subject": "Your legaCrypt code",
  "code.signup.why": "Here is the code to confirm your email address and finish setting up legaCrypt.",
  "code.new-device.subject": "Your legaCrypt code for a new phone",
  "code.new-device.why": "Someone is signing in to your legaCrypt account on a phone it has not seen before. If that is you, here is the code.",
  "code.reset.subject": "Your legaCrypt code to change your password",
  "code.reset.why": "Here is the code to choose a new legaCrypt password on your phone.",
  "code.recover.subject": "Your legaCrypt code to recover your account",
  "code.recover.why": "Here is the code to start recovering your legaCrypt account with your Recovery Kit.",
  "code.confirm.subject": "Your legaCrypt code",
  "code.confirm.why": "Here is the code to finish what you started on the legaCrypt page.",
  "code.billing.subject": "Your legaCrypt code for the plans page",
  "code.billing.why": "Here is the code to see and change your legaCrypt plan on our website.",
  "code.valid": "The code works for 10 minutes. Nobody from legaCrypt will ever ask you for it.",
  "code.ignore": "If you did not ask for this, you can ignore this email. Nothing will change.",

  "registered.subject": "You already have a legaCrypt account",
  "registered.tried": "Someone tried to create a new legaCrypt account with this email address. You already have one, so nothing new was made.",
  "registered.signin": "To get back in, open legaCrypt and sign in. If you have forgotten your password, choose <q>Forgot your password?</q> on the sign-in screen.",

  "device.subject": "A new phone signed in to legaCrypt",
  "device.setup": "Your legaCrypt account was just set up on a new phone: <b>{device}</b>.",
  "device.you": "If that was you, there is nothing to do.",
  "device.notyou": "If it was not you, open legaCrypt on your own phone, go to Settings, and remove it. Then change your password.",
  "device.button": "Open Settings",

  "password.subject": "Your legaCrypt password was changed",
  "password.changed": "Your legaCrypt password has just been changed. Any other phone signed in to your account will be asked to sign in again.",
  "password.notyou": "If you did not do this, please contact us straight away by replying to this email.",

  "deleted.subject": "Your legaCrypt account is deleted",
  "deleted.gone": "Your legaCrypt account has been deleted, as you asked. Your notes, the copies for your family and the people you had named are gone from our server. Safety copies are gone within about 14 days.",
  "deleted.family": "Your family will not receive anything from legaCrypt. Please tell your Witnesses and Beneficiaries that the emails you sent them no longer work.",
  "deleted.again": "If you ever want to come back, you can sign up again with the same email address. Your old notes cannot be brought back.",

  "recovery.subject": "Someone is recovering your legaCrypt account",
  "recovery.started": "Someone has started recovering your legaCrypt account using your Recovery Kit. If nobody stops it, they will be able to choose a new password on <b>{when}</b>.",
  "recovery.you": "<b>If this is you</b>, there is nothing to do. Please wait until then.",
  "recovery.notyou": "<b>If this is not you</b>, use the link below. It stops the recovery straight away, and nothing else changes.",
  "recovery.button": "This is not me — stop it",

  "check.subject": "We have not heard from {owner}",
  "check.witness": "{owner} uses legaCrypt to keep important papers safe for their family, and named you as a Witness. We ask them to tell us now and then that they are well, and we have not heard from them for a long time.",
  "check.beneficiary": "{owner} uses legaCrypt to keep important papers safe for their family, and named you as someone to receive them. We ask them to tell us now and then that they are well, and we have not heard from them for a long time.",
  "check.please": "<b>Please check on them.</b> If they are well, ask them to open legaCrypt.",
  "check.passed": "If {owner} has passed away, please find the email they sent you, with the subject “{subject}”, and tap the button in it.",
  "check.rule": "Nothing is sent to anyone until a Witness and a family member have both told us, and {owner} then has 21 days to stop it.",

  "confirm.subject": "{confirmer} has told us about {owner}",
  "confirm.told": "{confirmer} has told us that {owner} has passed away. We are very sorry.",
  "confirm.true": "If this is true, please find the email {owner} sent you, with the subject “{subject}”, and tap the button in it.",
  "confirm.nottrue": "If it is not true, you do not need to do anything.",

  "warning.dated.subject": "Your notes go to your family on {date}",
  "warning.dated.told": "{who} have told us you have passed away. <b>Your notes go to your family on {date}.</b>",
  "warning.dated.action": "If you are reading this, use the link below. It stops everything straight away, and nothing is sent.",
  "warning.first.subject": "{who} has told us you have passed away",
  "warning.first.told": "{who} has told us you have passed away. Nothing is sent unless someone else confirms too, and you would then have 21 days to stop it.",
  "warning.first.action": "If you are reading this, use the link below to stop it now.",
  "warning.button": "I am here — stop it",

  "stopped.subject": "{owner} has told us they are well",
  "stopped.told": "You told us that {owner} had passed away. {owner} has since told us they are well, so nothing will be sent.",
  "stopped.thanks": "Thank you for looking out for them. Please keep the email they sent you.",

  "pdf.subject": "{owner} left these notes for you",
  "pdf.subject.part": "{owner} left these notes for you ({part} of {parts})",
  "pdf.intro": "Some time ago, {owner} wrote down details their family might one day need, and asked legaCrypt to pass them to you. They are in the PDF attached to this email.",
  "pdf.intro.part": "Some time ago, {owner} wrote down details their family might one day need, and asked legaCrypt to pass them to you. They are in the PDF attached to this email, which is part {part} of {parts}.",
  "pdf.locked": "The PDF is locked. <b>The code that opens it is not in this email.</b> We are sending it to you separately, straight after this one.",
  "pdf.private": "We have not opened these notes. They open only with the code, and once everything has been sent we keep no copy of that code.",
  "pdf.filename": "{owner} - notes for you",
  "pdf.filename.part": "{owner} - notes for you {part} of {parts}",

  "handover.subject": "The code to open {owner}'s notes",
  "handover.here": "Here is the code that opens the PDF of {owner}'s notes, which we sent you in the email just before this one:",
  "handover.how": "When your phone or computer asks for a password, type these {count} letters and numbers in capitals, without the spaces.",
  "handover.keep": "Please keep this email somewhere safe, and do not forward it with the PDF. Anyone who has both can read the notes.",

  "pdf.older": "This copy was made on {date}. {owner} changed something in the notes after that, and the change has not reached us. If it does, we will send you the newer copy.",
  "nonotes.subject": "About {owner}'s notes",
  "nonotes.told": "The waiting period is over. {owner} left no notes in legaCrypt addressed to you.",
  "nonotes.nothing": "There is nothing more you need to do. We are very sorry for your loss.",
  "nocopy.subject": "{owner}'s notes for you are not here yet",
  "nocopy.told": "The waiting period is over, and {owner} left notes for you. We cannot send them yet, because the locked copy that {owner}'s phone makes for you has not reached us.",
  "nocopy.wait": "We keep checking, and we will send it to you as soon as it arrives. You do not need to do anything. If you have a question, please reply to this email.",
  "again.subject": "Please confirm once more about {owner}",
  "again.told": "We were told that {owner} has passed away. Through a fault on our side we can no longer use that confirmation, so we have to ask for it again. We are very sorry.",
  "stopped.sent": "{owner} has told us they are well. The notes we sent you should not have gone out yet. We are very sorry.",
  "stopped.delete": "Please delete both of our emails, the one with the PDF and the one with the code. {owner} will make a new code.",

  // Phone alerts. On a lock screen: never a name, never what is kept here.
  "push.release.title": "legaCrypt needs you",
  "push.release.one": "Your notes go to your family in 1 day unless you stop it.",
  "push.release.many": "Your notes go to your family in {days} days unless you stop it.",
  "push.release.first": "Someone has told us you have passed away. Open legaCrypt to stop it.",
  "push.recovery.title": "Is someone getting into your legaCrypt?",
  "push.recovery.body": "Someone has started using your Recovery Kit. Open legaCrypt to stop it if it is not you.",

  // Our emails to the Owner do not arrive (SCRUM-87).
  "check.unreachable.subject": "We cannot reach {owner}",
  "check.unreachable.witness": "{owner} uses legaCrypt to keep important papers safe for their family, and named you as a Witness. We ask them now and then whether they are well, but our emails to them no longer arrive. So we do not know how they are, and they may not know that we are asking.",
  "check.unreachable.beneficiary": "{owner} uses legaCrypt to keep important papers safe for their family, and named you as someone to receive them. We ask them now and then whether they are well, but our emails to them no longer arrive. So we do not know how they are, and they may not know that we are asking.",
  "push.ladder.body": "Our emails to you are not arriving. Please open legaCrypt and tell us you are well.",
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
