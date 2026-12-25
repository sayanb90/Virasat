/**
 * Which language the app speaks before anyone has signed in, and how it
 * reaches the account (lib/i18n/appLanguage.ts). German is switched on here
 * for the test only.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { authStore } from "@/lib/auth/store";
import { setDeviceBridgeForTesting } from "@/lib/device/bridge";
import { createNativeBridgeWith } from "@/lib/device/native";
import { sentForTesting } from "@/lib/email";
import { requestHolderCode } from "@/lib/handover/release";
import { appLanguage, phoneLanguage, rememberLanguage } from "@/lib/i18n/appLanguage";
import { LANGUAGES } from "@/lib/i18n/languages";
import { MESSAGES } from "@/lib/i18n/messages";
import { newLinkId, vaultFor } from "@/lib/state/mockDatabase";
import { FakeDevicePlugin } from "../../features/support/fake_device_plugin";
import { freshClient, lastCode, quietConsole, resetServer, serveApiInProcess } from "./harness";

const EMAIL = "meera@example.com";
const PASSWORD = "Mango-Tree-Rain-42";

serveApiInProcess();

let client: ReturnType<typeof freshClient>;
let restoreConsole: () => void;
let spoken: string[];
let stored: Map<string, string>;

beforeEach(() => {
  restoreConsole = quietConsole();
  resetServer();
  process.env.LEGACRYPT_E2E = "1"; // keeps the emails for us to read
  sentForTesting().length = 0;
  LANGUAGES.de.signedOffBy = "a test";
  spoken = ["de-AT", "en-GB"];
  stored = new Map();
  (globalThis as { window?: unknown }).window = {
    localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) },
    navigator: { get languages() { return spoken; } },
  };
  setDeviceBridgeForTesting(createNativeBridgeWith(new FakeDevicePlugin(), "ios"));
  client = freshClient();
});

afterEach(async () => {
  await client.signOut();
  setDeviceBridgeForTesting(null);
  delete (globalThis as { window?: unknown }).window;
  LANGUAGES.de.signedOffBy = null;
  delete process.env.LEGACRYPT_E2E;
  restoreConsole();
});

async function signUp() {
  await client.startSignUp(EMAIL);
  const { signupTicket } = await client.verifySignUpCode(EMAIL, lastCode(EMAIL));
  await client.finishSignUp({ signupTicket, name: "Meera", email: EMAIL, password: PASSWORD });
  await client.setUpThisPhone({ pin: "482915", useBiometrics: false });
}
const account = () => authStore.userByEmail(EMAIL)!;

describe("the app's language before sign-in", () => {
  test("is the phone's, if we have it switched on; what was chosen here wins", () => {
    assert.equal(phoneLanguage(), "de");
    spoken = ["hi-IN", "ta-IN"];
    assert.equal(phoneLanguage(), "en", "Hindi is not switched on");
    spoken = ["hi-IN", "de"];
    assert.equal(phoneLanguage(), "de", "the next one the person reads");
    rememberLanguage("en");
    assert.equal(phoneLanguage(), "en");
  });

  test("an account with a language decides; one we know nothing of yet follows the phone", () => {
    assert.equal(appLanguage({ language: "en" }), "en");
    assert.equal(appLanguage({}), "de");
    assert.equal(appLanguage(null), "de");
  });

  test("signing up takes it into the account, and the first code is already in it", async () => {
    await client.startSignUp(EMAIL);
    assert.equal(sentForTesting().at(-1)!.subject, MESSAGES.de["code.signup.subject"]);
    await signUp();
    assert.equal(account().language, "de");
    assert.equal(client.getAuthState().user?.language, "de");
  });

  test("signing in shows the account's language at once, and the phone keeps it after signing out", async () => {
    await signUp();
    account().language = "en";
    await client.signOut();
    await client.signInWithPassword(EMAIL, PASSWORD);
    assert.equal(client.getAuthState().user?.language, "en", "not only after the next restart");
    await client.signOut();
    assert.equal(phoneLanguage(), "en");
  });

  test("a language that is not switched on is not taken into an account", async () => {
    LANGUAGES.de.signedOffBy = null;
    stored.set("legacrypt.language", "de");
    await signUp();
    assert.equal(account().language, "en");
  });

  test("a Beneficiary's code comes in the Owner's language, whatever their own account says", async () => {
    await signUp();
    const vault = vaultFor(account().id);
    const linkId = newLinkId();
    vault.addBeneficiary({ id: "ben-1", name: "Anita", email: "anita@example.com", relationship: "Daughter", linkId, createdAt: "t" });
    const asked = await requestHolderCode(linkId);
    assert.ok(asked.ok);
    const german = sentForTesting().at(-1)!;
    account().language = "en";
    await requestHolderCode(linkId);
    const english = sentForTesting().at(-1)!;
    assert.equal(german.to.email, "anita@example.com");
    assert.match(german.text, /Minuten/);
    assert.match(english.text, /minutes/);
  });
});
