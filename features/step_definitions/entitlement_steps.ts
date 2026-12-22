import { Given, When, Then } from "@cucumber/cucumber";
import assert from "assert";
import {
  effects,
  transition,
  type EntitlementEvent,
  type EntitlementState,
} from "../../lib/billing/entitlement";

let state: EntitlementState = "active";
let lifetime = false;
let events: EntitlementEvent[] = [];

function send(event: EntitlementEvent): void {
  events.push(event);
  state = transition(state, event, { lifetime }).state;
}

Given("an account that has been paying", function () {
  state = "active";
  lifetime = false;
  events = [];
});

Given("an account with a lifetime purchase", function () {
  state = "active";
  lifetime = true;
  events = [];
});

When("the payment fails", function () {
  send({ type: "payment_failed" });
});

When("the reminders run out while the Owner is silent", function () {
  send({ type: "dunning_exhausted", inEscalation: true });
});

When("the reminders run out while the Owner is still checking in", function () {
  send({ type: "dunning_exhausted", inEscalation: false });
});

When("the reminders run out and nobody can tell if the Owner is checking in", function () {
  send({ type: "dunning_exhausted", inEscalation: "unknown" });
});

When("the Owner then stops checking in", function () {
  send({ type: "entered_escalation" });
});

When("the Owner shows they are alive", function () {
  send({ type: "owner_alive" });
});

When("the Owner's Witness says the Owner is alive and finished", function () {
  send({ type: "asserted_finished", by: "witness" });
});

When("a release is reported with no Witness, no Beneficiary and no warning to the Owner", function () {
  send({ type: "release_completed", witnessConfirmed: false, beneficiaryConfirmed: false, ownerWarned: false });
});

When("a release is reported with a Witness, a Beneficiary and the Owner warned", function () {
  send({ type: "release_completed", witnessConfirmed: true, beneficiaryConfirmed: true, ownerWarned: true });
});

Then("the account should be {string}", function (expected: string) {
  assert.strictEqual(state, expected);
});

Then("the account should not be {string}", function (unexpected: string) {
  assert.notStrictEqual(state, unexpected);
});

Then("its notes should be kept", function () {
  assert.strictEqual(effects(state).data, "keep");
});

Then("a deletion should never have been requested", function () {
  // The effects of every state the account passed through.
  let s: EntitlementState = "active";
  for (const e of events) {
    s = transition(s, e, { lifetime }).state;
    assert.notStrictEqual(String(effects(s).data), "delete");
  }
});

Then("the escalation should still run", function () {
  assert.strictEqual(effects(state).escalation, "runs");
});

Then("a release should still be possible", function () {
  assert.strictEqual(effects(state).release, "enabled");
});

Then("a release should not be possible", function () {
  assert.strictEqual(effects(state).release, "disabled");
});

Then("no more payments should be attempted", function () {
  assert.strictEqual(effects(state).billingAttempts, false);
});
