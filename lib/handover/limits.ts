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
