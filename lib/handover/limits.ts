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
