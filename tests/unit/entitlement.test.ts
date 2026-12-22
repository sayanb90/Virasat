/**
 * The entitlement state machine (lib/billing/entitlement.ts), checked against
 * the five invariants of the Release, entitlement and billing plan (Notion,
 * section 4), by walking every state against every event, four events deep.
 *
 * The machine is small enough to check exhaustively, so these are not samples:
 * if an invariant can be broken by any sequence of up to four events, a test
 * here fails.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ENTITLEMENT_STATES,
  effects,
  transition,
  type EntitlementEvent,
  type EntitlementState,
} from "@/lib/billing/entitlement";

const FULL_RELEASE: EntitlementEvent = {
  type: "release_completed",
  witnessConfirmed: true,
  beneficiaryConfirmed: true,
  ownerWarned: true,
};

/** Every kind of event, including each parameter variant. */
const ALL_EVENTS: EntitlementEvent[] = [
  { type: "paid" },
  { type: "payment_failed" },
  { type: "dunning_exhausted", inEscalation: false },
  { type: "dunning_exhausted", inEscalation: true },
  { type: "dunning_exhausted", inEscalation: "unknown" },
  { type: "entered_escalation" },
  { type: "owner_alive" },
  { type: "asserted_finished", by: "owner" },
  { type: "asserted_finished", by: "witness" },
  { type: "asserted_finished", by: "beneficiary" },
  FULL_RELEASE,
];

/** What billing and the heartbeat can send. Nothing here is a person asserting anything. */
const BILLING_AND_LIVENESS: EntitlementEvent[] = ALL_EVENTS.filter(
  (e) => !["asserted_finished", "release_completed"].includes(e.type)
);
const NON_PAYMENT: EntitlementEvent[] = ALL_EVENTS.filter((e) =>
  ["payment_failed", "dunning_exhausted"].includes(e.type)
);

/** Calls `visit` for every sequence of up to `depth` events from `start`. */
function walk(
  start: EntitlementState,
  events: EntitlementEvent[],
  depth: number,
  visit: (path: EntitlementEvent[], before: EntitlementState, after: EntitlementState) => void,
  path: EntitlementEvent[] = [],
  state: EntitlementState = start
): void {
  if (depth === 0) return;
  for (const event of events) {
    const next = transition(state, event).state;
    visit([...path, event], state, next);
    walk(start, events, depth - 1, visit, [...path, event], next);
  }
}

describe("entitlement: the table", () => {
  test("a failed payment moves active to past_due, and paying brings it back", () => {
    assert.equal(transition("active", { type: "payment_failed" }).state, "past_due");
    assert.equal(transition("past_due", { type: "paid" }).state, "active");
  });

  test("exhausted reminders: still checking in is grace, in escalation is preserved", () => {
    assert.equal(transition("past_due", { type: "dunning_exhausted", inEscalation: false }).state, "grace");
    assert.equal(transition("past_due", { type: "dunning_exhausted", inEscalation: true }).state, "preserved");
  });

  test("when the heartbeat cannot be read, uncertainty holds: preserved, not grace", () => {
    assert.equal(transition("past_due", { type: "dunning_exhausted", inEscalation: "unknown" }).state, "preserved");
  });

  test("grace to preserved stays open: someone who stopped paying in March can still die in June", () => {
    assert.equal(transition("grace", { type: "entered_escalation" }).state, "preserved");
  });

  test("grace and preserved both come back to active on payment", () => {
    assert.equal(transition("grace", { type: "paid" }).state, "active");
    assert.equal(transition("preserved", { type: "paid" }).state, "active");
  });

  test("a lifetime purchase cannot fail or lapse", () => {
    assert.equal(transition("active", { type: "payment_failed" }, { lifetime: true }).state, "active");
    assert.equal(
      transition("past_due", { type: "dunning_exhausted", inEscalation: true }, { lifetime: true }).state,
      "past_due"
    );
  });

  test("each state's effects", () => {
    assert.deepEqual(effects("active"), {
      access: "full", billingAttempts: true, paymentReminders: false,
      escalation: "runs", release: "enabled", data: "keep",
    });
    assert.equal(effects("past_due").access, "full");
    assert.equal(effects("grace").access, "read_only");
    assert.equal(effects("preserved").escalation, "runs");
    assert.equal(effects("archived").release, "disabled");
    assert.equal(effects("released").data, "retention_clock");
  });
});

describe("invariant 1: non-payment never deletes data", () => {
  test("no state asks for deletion, and only a completed release starts a retention clock", () => {
    for (const s of ENTITLEMENT_STATES) {
      const data: string = effects(s).data;
      assert.notEqual(data, "delete", s);
      if (s !== "released") assert.equal(data, "keep", s);
    }
  });

  test("failures and exhausted reminders from any state never reach released or archived", () => {
    for (const start of ENTITLEMENT_STATES) {
      walk(start, NON_PAYMENT, 4, (_path, before, after) => {
        if (before !== "released" && before !== "archived") {
          assert.ok(after !== "released" && after !== "archived", `${before} -> ${after}`);
        }
      });
    }
  });
});

describe("invariant 2: non-payment never stops an escalation or a release", () => {
  test("any run of billing and liveness events keeps escalation running and release enabled", () => {
    walk("active", BILLING_AND_LIVENESS, 4, (path, _before, after) => {
      const e = effects(after);
      const names = path.map((p) => p.type).join(", ");
      assert.equal(e.escalation, "runs", names);
      assert.equal(e.release, "enabled", names);
    });
  });

  test("only a person's assertion ends the escalation", () => {
    const reaching: string[] = [];
    for (const start of ENTITLEMENT_STATES) {
      for (const event of ALL_EVENTS) {
        const next = transition(start, event).state;
        if (next === "archived" && start !== "archived") reaching.push(event.type);
      }
    }
    assert.deepEqual([...new Set(reaching)], ["asserted_finished"]);
  });
});

describe("invariant 3: a release never fires on a timer alone with nobody contacted", () => {
  const partial = [
    { witnessConfirmed: false, beneficiaryConfirmed: false, ownerWarned: false },
    { witnessConfirmed: true, beneficiaryConfirmed: false, ownerWarned: true },
    { witnessConfirmed: false, beneficiaryConfirmed: true, ownerWarned: true },
    { witnessConfirmed: true, beneficiaryConfirmed: true, ownerWarned: false },
    { witnessConfirmed: true, beneficiaryConfirmed: false, ownerWarned: false },
    { witnessConfirmed: false, beneficiaryConfirmed: true, ownerWarned: false },
    { witnessConfirmed: false, beneficiaryConfirmed: false, ownerWarned: true },
  ];

  test("every incomplete combination is refused from every state", () => {
    for (const start of ENTITLEMENT_STATES.filter((s) => s !== "released")) {
      for (const p of partial) {
        const r = transition(start, { type: "release_completed", ...p });
        assert.equal(r.state, start, `${start} ${JSON.stringify(p)}`);
        assert.equal(r.changed, false);
        assert.ok(r.note, "the refusal says why");
      }
    }
  });

  test("released is reached only by a complete release_completed", () => {
    for (const start of ENTITLEMENT_STATES.filter((s) => s !== "released")) {
      for (const event of ALL_EVENTS) {
        const next = transition(start, event).state;
        if (next === "released") assert.equal(event, FULL_RELEASE, `${start} via ${event.type}`);
      }
    }
  });

  test("a complete release works from any state except archived, including a paid-up account", () => {
    for (const start of ["active", "past_due", "grace", "preserved"] as const) {
      assert.equal(transition(start, FULL_RELEASE).state, "released", start);
    }
    assert.equal(transition("archived", FULL_RELEASE).state, "archived");
  });
});

describe("invariant 4: billing attempts stop on preserved and released", () => {
  test("no billing in preserved, archived or released; billing in the three paying states", () => {
    assert.equal(effects("preserved").billingAttempts, false);
    assert.equal(effects("released").billingAttempts, false);
    assert.equal(effects("archived").billingAttempts, false);
    for (const s of ["active", "past_due", "grace"] as const) assert.equal(effects(s).billingAttempts, true, s);
  });

  test("every route into preserved or released lands in a state that does not bill", () => {
    for (const start of ENTITLEMENT_STATES) {
      walk(start, ALL_EVENTS, 3, (_path, _before, after) => {
        if (after === "preserved" || after === "released") assert.equal(effects(after).billingAttempts, false);
      });
    }
  });

  test("a payment event arriving after release or archive changes nothing", () => {
    for (const s of ["released", "archived"] as const) {
      assert.equal(transition(s, { type: "paid" }).state, s);
      assert.equal(transition(s, { type: "payment_failed" }).state, s);
    }
  });
});

describe("invariant 5: the Owner's veto wins from any state until release", () => {
  test("proof of life never archives or releases", () => {
    for (const start of ENTITLEMENT_STATES) {
      const after = transition(start, { type: "owner_alive" }).state;
      // Already archived or released stays so; what must not happen is proof of life CAUSING either.
      if (start !== "released" && start !== "archived") {
        assert.ok(after !== "released" && after !== "archived", `${start} -> ${after}`);
      }
    }
  });

  test("proof of life turns preserved back into grace: alive, so keep asking", () => {
    assert.equal(transition("preserved", { type: "owner_alive" }).state, "grace");
  });

  test("nothing undoes a release that has happened, the veto included", () => {
    for (const event of ALL_EVENTS.concat({ type: "owner_alive" })) {
      assert.equal(transition("released", event).state, "released", event.type);
    }
  });
});

describe("archived is only ever asserted", () => {
  test("silence, failure and exhausted reminders never archive", () => {
    for (const start of ENTITLEMENT_STATES.filter((s) => s !== "archived")) {
      walk(start, BILLING_AND_LIVENESS, 4, (_path, before, after) => {
        if (before !== "archived") assert.notEqual(after, "archived");
      });
    }
  });

  test("a person's assertion archives a lapsed account, and only a lapsed one", () => {
    for (const by of ["owner", "witness", "beneficiary"] as const) {
      assert.equal(transition("grace", { type: "asserted_finished", by }).state, "archived");
      assert.equal(transition("preserved", { type: "asserted_finished", by }).state, "archived");
      assert.equal(transition("active", { type: "asserted_finished", by }).state, "active");
    }
  });
});
