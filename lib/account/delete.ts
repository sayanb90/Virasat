/**
 * legaCrypt - Deleting an account.
 *
 * For good, and at once: the notes, the family's copies, the people named,
 * the phones, the plan. The nightly backups drop it as they age out
 * (docs/deploy.md §7).
 *
 * Two things come first. The password is asked again, because someone at an
 * unlocked phone must not be able to do this. And everything the payment
 * company could still charge is stopped: once the account is gone, nobody
 * here would know whose plan it was.
 *
 * Not while a handover is under way. Someone has said the Owner has died,
 * and the family is waiting; the Owner stops it first, which also shows
 * that it is them.
 */

import { confirmPassword, type Outcome } from "../auth/flows";
import { randomHex } from "../auth/secrets";
import { authStore } from "../auth/store";
import type { SessionRecord, UserRecord } from "../auth/types";
import { forgetBillingAccount } from "../billing/accounts";
import { stopAllBilling } from "../billing/purchase";
import type { BillingDriver } from "../billing/types";
import { forgetContacts } from "../contact/log";
import { sendEmail, templateContext } from "../email";
import { forgetInOutbox } from "../email/outbox";
import { accountDeleted } from "../email/templates";
import { existingVault, forgetVault } from "../state/mockDatabase";

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

function handoverUnderWay(userId: string): boolean {
  const release = existingVault(userId)?.getRelease();
  return Boolean(release && !release.deliveredAt);
}

export async function deleteAccount(
  session: SessionRecord,
  authKeyHex: unknown,
  driver: BillingDriver
): Promise<Outcome<{ deleted: true }>> {
  const confirmed = confirmPassword(session, authKeyHex);
  if (!confirmed.ok) return confirmed;
  const user = confirmed.data;

  const inTheWay = fail(409, "Someone has told us you have passed away. Please stop that first, and then delete your account.");
  if (handoverUnderWay(user.id)) return inTheWay;
  if (!(await stopAllBilling(user.id, driver))) {
    return fail(502, "We could not stop your plan, so nothing was deleted. Please try again in a few minutes.");
  }
  // One may have begun while the payment company answered.
  if (handoverUnderWay(user.id)) return inTheWay;

  // Read before it goes; sent after, so the email never says what is not so.
  const goodbye = accountDeleted(templateContext(user), { email: user.email, name: user.name, sendId: randomHex(8) });
  forgetEverything(user);
  await sendEmail(goodbye);
  forgetContacts(user.id, [user.email]);
  forgetInOutbox((e) => e.idempotencyKey === goodbye.idempotencyKey);
  return { ok: true, data: { deleted: true } };
}

/** Every store. tests/unit/delete-account.test.ts looks for what is left in all of them. */
function forgetEverything(user: UserRecord): void {
  const vault = existingVault(user.id);
  const addresses = new Set(
    [user.email, ...(vault ? [...vault.getWitnesses(), ...vault.getBeneficiaries()].map((p) => p.email) : [])].map((a) => a.toLowerCase())
  );
  // Before the outbox, which it asks for addresses.
  forgetContacts(user.id, addresses);
  // By address, by id, and by the Owner's name for people they had since removed.
  forgetInOutbox(
    (e) => addresses.has(e.to.toLowerCase()) || e.idempotencyKey.includes(user.id) || (user.name !== "" && e.subject.includes(user.name))
  );
  forgetVault(user.id);
  forgetBillingAccount(user.id);
  authStore.forgetUser(user);
}
