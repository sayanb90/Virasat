/** Text from a person: cleaned, and never cut in the middle of a character. */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { buildNewAccount } from "@/lib/crypto/account";
import { maskEmail } from "@/lib/handover/release";
import { resetVaultsForTesting } from "@/lib/state/mockDatabase";
import { characters, cutText, emailAddress, personText } from "@/lib/text";
import { quietConsole, resetServer, serveApiInProcess } from "./harness";

const FAMILY = "👩‍👩‍👧"; // One character on the screen, eight in JavaScript.

describe("shortening", () => {
  test("stops before a character that does not fit, whatever it is made of", () => {
    assert.equal(cutText("Meera", 80), "Meera");
    assert.equal(cutText("Meera", 3), "Mee");
    assert.equal(cutText("x".repeat(79) + "😀", 80), "x".repeat(79));
    assert.equal(cutText("x".repeat(78) + "😀", 80), "x".repeat(78) + "😀");
    assert.equal(cutText("x".repeat(75) + FAMILY + "y", 80), "x".repeat(75));
    // "नि" is one letter with its vowel sign: न alone would be another letter.
    assert.equal(cutText("aनि", 2), "a");
  });

  test("a single character longer than the limit still leaves something whole", () => {
    assert.equal(cutText("e" + "\u0301".repeat(500), 10), "e" + "\u0301".repeat(9));
    assert.equal(cutText(FAMILY, 3), "👩\u200d");
    assert.equal(cutText("😀", 1), "");
  });

  test("a phone without Intl.Segmenter still never halves an emoji", () => {
    const real = Intl.Segmenter;
    (Intl as { Segmenter?: unknown }).Segmenter = undefined;
    try {
      assert.deepEqual(characters("a😀"), ["a", "😀"]);
    } finally {
      (Intl as { Segmenter?: unknown }).Segmenter = real;
    }
  });
});

describe("a name or an address, as typed", () => {
  test("names lose what cannot be seen and keep the rest", () => {
    assert.equal(personText("  Meera\n\u0000Sharma\ud83d "), "Meera Sharma");
    assert.equal(personText(`मीरा ${FAMILY}`), `मीरा ${FAMILY}`);
    assert.equal(personText("\u0000\u0007"), "");
    assert.equal(personText(undefined), "");
    assert.equal(personText("ab cd", 3), "ab");
  });

  test("addresses: invisible marks from a paste are dropped, control characters and broken emoji refused", () => {
    assert.equal(emailAddress(" \u202ameera@example.com\u202c "), "meera@example.com");
    for (const bad of ["a\u0000b@example.com", "a\ud83db@example.com", "a\u0007@example.com", "a b@example.com", "a@b", "", null, `${"a".repeat(250)}@example.com`]) {
      assert.equal(emailAddress(bad), null, JSON.stringify(bad)?.slice(0, 40));
    }
  });

  test("the hint of an address shows its whole first character", () => {
    assert.equal(maskEmail("meera@example.com"), "m•••@example.com");
    assert.equal(maskEmail("😀x@example.com"), "😀•••@example.com");
  });
});

describe("where the server takes them in", () => {
  let restore: () => void;
  beforeEach(() => {
    restore = quietConsole();
    resetServer();
    resetVaultsForTesting();
    serveApiInProcess();
  });
  afterEach(() => restore());

  const post = async (path: string, body: unknown, token?: string) => {
    const res = await fetch(path, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const isWhole = (s: string) => assert.doesNotMatch(s, /[\p{Cc}\p{Surrogate}]/u);

  test("sign-up, a phone's name, and the people named", async () => {
    const refused = await post("/api/auth/signup/start", { email: "a\u0000b@example.com" });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, "Please enter a valid email address.");
    assert.equal(authStore.emailCodes.size, 0);

    await post("/api/auth/signup/start", { email: "meera@example.com" });
    const { signupTicket } = (await post("/api/auth/signup/verify", { email: "meera@example.com", code: authStore.lastCodesForTesting.get("meera@example.com") })).body;
    const account = await buildNewAccount("Mango-River-Lamp-42");
    const blank = await post("/api/auth/signup/complete", { signupTicket, name: "\u0000", ...account.send });
    assert.equal(blank.body.error, "Please tell us your name.");
    const done = await post("/api/auth/signup/complete", { signupTicket, name: "x".repeat(79) + "😀", ...account.send });
    const user = [...authStore.users.values()][0];
    assert.equal(user.name, "x".repeat(79));

    const token = done.body.accessToken;
    const jwk = { kty: "EC", crv: "P-256", x: "x", y: "y" };
    await flows.enrolDevice(flows.sessionForToken(token)!, { name: "p".repeat(59) + "😀", platform: "android", signingPublicKey: jwk, pin: "123456" });
    isWhole([...authStore.devices.values()][0].name);

    const access = flows.extend([...authStore.sessions.values()][0]);
    assert.ok(access.ok);
    const ravi = await post("/api/beneficiaries", { name: "Ravi\u0000", email: "ravi@example.com", relationship: "s".repeat(39) + "😀" }, access.data.accessToken);
    assert.equal(ravi.status, 200, ravi.body.error);
    assert.equal(ravi.body.person.name, "Ravi");
    assert.equal(ravi.body.person.relationship, "s".repeat(39));
    const bad = await post("/api/witnesses", { name: "Priya", email: "p\ud83d@example.com" }, access.data.accessToken);
    assert.equal(bad.body.error, "Please enter a valid email address.");
    const long = await post("/api/witnesses", { name: "P".repeat(81), email: "p@example.com" }, access.data.accessToken);
    assert.equal(long.body.error, "That name or address is too long.");
  });
});
