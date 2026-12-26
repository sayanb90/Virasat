/**
 * legaCrypt - What the security log can say (Settings, My data).
 *
 * The server records which event happened and its few facts; the phone turns
 * that into words, in the Owner's language and time zone. Written for the
 * Owner, so no engineering terms. Never what a note says, nor its title.
 *
 * `date` is an ISO time, `section` a note's section id: the screen writes
 * both out (app/audit/page.tsx).
 */

const SAVED = "Saved securely";
const CHECK_IN = "Safety check-in";
const PEOPLE = "Your people";
const HANDOVER = "Handover";
const MESSAGES = "Messages we sent";

export const ACTIVITY = {
  accountReady: { about: SAVED, title: "Your account is ready", details: "Your encrypted notes were set up." },
  noteSaved: { about: SAVED, title: "Note saved", details: "A note in {section} was encrypted on your phone and saved." },
  noteChanged: { about: SAVED, title: "Note changed", details: "A note in {section} was encrypted on your phone and saved again." },
  noteDeleted: { about: SAVED, title: "Note deleted", details: "A note in {section} was deleted." },

  witnessNamed: { about: PEOPLE, title: "Witness named", details: "You named {name} as a Witness." },
  witnessRemoved: { about: PEOPLE, title: "Witness removed", details: "You removed {name}. Everyone needs a new email from you." },
  beneficiaryNamed: { about: PEOPLE, title: "Beneficiary named", details: "You named {name} as a Beneficiary." },
  beneficiaryRemoved: { about: PEOPLE, title: "Beneficiary removed", details: "You removed {name}. Everyone needs a new email from you." },
  addressNotWorking: { about: PEOPLE, title: "An email address does not work", details: "Our emails to {name} are not arriving. Please check the address and correct it." },
  addressCorrected: { about: PEOPLE, title: "Email address corrected", details: "You corrected the address of {name}. They need a new email from you." },
  codeMade: { about: PEOPLE, title: "New handover code", details: "Your phone made a new handover code. legaCrypt keeps only one of its three pieces." },

  checkedIn: { about: CHECK_IN, title: "You told us you are well", details: "The safety timer started again from the beginning." },
  cycleChanged: { about: CHECK_IN, title: "Check-in interval changed", details: "legaCrypt now stays silent for {days} days before it asks whether you are well." },
  vacationStarted: { about: CHECK_IN, title: "Vacation mode on", details: "The safety timer is paused until {date}." },
  vacationEnded: { about: CHECK_IN, title: "Vacation mode off", details: "The safety timer is running again. Days given back to you: {days}." },
  // Older entries only: each message now has an entry of its own, below.
  remindersSent: { about: CHECK_IN, title: "Reminders sent", details: "We had not heard from you for a while. Emails sent: {count}." },
  remindersFailed: { about: CHECK_IN, title: "Some reminders did not go out", details: "Emails that could not be sent: {count}." },
  ownerAddressNotWorking: { about: CHECK_IN, title: "Our emails are not reaching you", details: "We are not taking your silence as a sign that something has happened. Please check that your mailbox works." },

  witnessConfirmed: { about: HANDOVER, title: "Someone told us you have passed away", details: "{name}, a Witness, confirmed it." },
  beneficiaryConfirmed: { about: HANDOVER, title: "Someone told us you have passed away", details: "{name}, a Beneficiary, confirmed it." },
  releaseStarted: { about: HANDOVER, title: "The 21 days have started", details: "Your notes go to your family on {date} unless you stop it." },
  releaseMoved: { about: HANDOVER, title: "The 21 days start again", details: "We could not warn you until now, so you have the full time from today. Your notes go to your family on {date} unless you stop it." },
  releaseHeld: { about: HANDOVER, title: "The 21 days are on hold", details: "Our warnings are not reaching you. Nothing is sent to your family until one does, and then you have the full 21 days again." },
  releaseStoppedByCheckIn: { about: HANDOVER, title: "Handover stopped", details: "You told us you are well. What had been confirmed was deleted." },
  releaseStoppedInApp: { about: HANDOVER, title: "Handover stopped", details: "You stopped it in the app. What had been confirmed was deleted." },
  releaseStoppedByEmail: { about: HANDOVER, title: "Handover stopped", details: "It was stopped with the link in our email to you. What had been confirmed was deleted." },
  releaseStoppedByNewCode: { about: HANDOVER, title: "Handover stopped", details: "You made a new handover code. What had been confirmed was deleted." },
  releaseExpired: { about: HANDOVER, title: "A confirmation ran out", details: "Nobody from the other side confirmed within {days} days, so it was deleted." },
  notesDelivered: { about: HANDOVER, title: "Notes sent to your family", details: "Every Beneficiary was sent their PDF and its code. legaCrypt deleted the pieces of the code it held." },
  deliveryWaiting: { about: HANDOVER, title: "Notes not sent yet", details: "We have no copy of your notes to send to {name}. We keep trying." },

  // Every time we tried to reach someone, from the contact log (lib/contact/activity.ts).
  askedByEmail: { about: MESSAGES, title: "We asked if you are well", details: "We sent an email to your address." },
  askedByPhone: { about: MESSAGES, title: "We asked if you are well", details: "We sent an alert to your phone." },
  warnedByEmail: { about: MESSAGES, title: "We warned you about the handover", details: "We sent an email to your address." },
  warnedByPhone: { about: MESSAGES, title: "We warned you about the handover", details: "We sent an alert to your phone." },
  accountByEmail: { about: MESSAGES, title: "We wrote to you about your account", details: "We sent an email to your address." },
  accountByPhone: { about: MESSAGES, title: "We wrote to you about your account", details: "We sent an alert to your phone." },
  witnessWrittenTo: { about: MESSAGES, title: "We wrote to a Witness", details: "We sent an email to {name}." },
  beneficiaryWrittenTo: { about: MESSAGES, title: "We wrote to a Beneficiary", details: "We sent an email to {name}." },
  someoneWrittenTo: { about: MESSAGES, title: "We wrote to someone you named", details: "We sent an email to a person you have since removed." },
} as const satisfies Record<string, { about: string; title: string; details: string }>;

export type ActivityEvent = keyof typeof ACTIVITY;
export type StopReason = Extract<ActivityEvent, `releaseStopped${string}`>;

/** What became of a message, as far as we know. Nothing is said while we do not know. */
export const ARRIVAL = {
  arrived: "It arrived.",
  notNow: "It could not be delivered this time.",
  notArrived: "It did not arrive. The address may be wrong.",
  unwanted: "It was marked as unwanted, so our next emails may not arrive.",
  notSent: "It could not be sent.",
} as const;

export interface ActivityRecord {
  id: string;
  event: ActivityEvent;
  facts?: Record<string, string | number>;
  at: string;
  arrival?: keyof typeof ARRIVAL;
}

/** An entry written before events were recorded: English sentences, and the server's clock. */
export interface OldActivityRecord {
  id: string;
  action: string;
  category: string;
  details: string;
  timestamp: string;
}

export type AuditLogRecord = ActivityRecord | OldActivityRecord;
