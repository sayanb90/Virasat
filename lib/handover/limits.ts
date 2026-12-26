/**
 * legaCrypt - The numbers the release rule runs on (the Authentication design page (Notion) §7).
 * Kept apart from the store so the app's screens can show them without
 * pulling in server code.
 */

/** At most two Witnesses; one is enough to release (the Owner's decision, 5 Dec 2026). */
export const MAX_WITNESSES = 2;

/** The Owner's decision of 5 Dec 2026 (the plan proposed 14). */
export const COOLING_OFF_DAYS = 21;

/**
 * A confirmation the other side never matches does not wait for ever: after
 * this long its piece is deleted and the attempt is closed.
 */
export const LONE_CONFIRMATION_DAYS = 30;

/**
 * A copy that arrives after the 21 days are over came from the Owner's own
 * phone, unlocked, so the Owner may well be alive. It is sent only after this
 * many more days, in which every screen of the app shows how to stop.
 */
export const LATE_COPY_WAIT_DAYS = 7;

/**
 * Someone who was sent a copy older than their notes has everything we had.
 * The release stays open this long after the 21 days, in case the newer copy
 * still arrives; then it closes and the pieces of the code are deleted.
 */
export const NEWER_COPY_DAYS = 90;

/*
 * How large notes can be and still reach the family by email.
 *
 * Brevo's help centre ("Add an attachment to a transactional email") allows
 * 20 MB for a whole email, attachment and text together, and advises keeping
 * each file under 4 MB; its API reference names no limit. It does not say
 * whether the 20 MB is counted before or after base64, which with its line
 * breaks turns 1 MB into 1.37 MB. So it is counted after: 14,000,000 bytes
 * become 19.2 million, with room for the text. Gmail takes 25 MB, counted
 * the same way. EMAIL_ATTACHMENT_DRIVER is the way out if Brevo holds to 4 MB.
 */

/** The largest PDF one email carries. */
export const MAX_EMAIL_PDF_BYTES = 14_000_000;

/** The largest file a note can carry: alone in its PDF, it still fits one email. */
export const MAX_FILE_BYTES = 12 * 1024 * 1024;

/**
 * All the files for one Beneficiary: ten phone photos of 4 MB, in four to six
 * emails. Past it the largest files are left out of the copy and the Owner is
 * told which. The limit is the store's: an Owner's notes and copies are one
 * record in the database, which holds 256 MB, and a file takes four times its
 * size there as part of a note (it is written as text, twice) and 1.33 times
 * in each copy.
 */
export const MAX_COPY_BYTES = 40 * 1024 * 1024;

/** What the server takes for one copy: the files, their pages and the words around them. */
export const MAX_COPY_PDF_BYTES = MAX_COPY_BYTES * 1.25;
export const MAX_COPY_PARTS = 40;
