/**
 * The sentences that reach `t(...)` through a variable, taken from where they
 * are defined. `EXPLAINED` says where each such call gets its words; a new
 * one fails tests/unit/i18n-app.test.ts until it is explained here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { NAV_ITEMS } from "@/lib/nav";
import { ACTIVITY, ARRIVAL } from "@/lib/state/activity";
import { CYCLE_OPTIONS, VACATION_PRESETS } from "@/lib/state/heartbeatMachine";
import { COUNTRY_OPTIONS } from "@/lib/taxonomy";

const read = (f: string) => readFileSync(path.join(__dirname, "../..", f), "utf8");
/** Every quoted sentence in one stretch of a file. */
function quoted(file: string, from: string, to: string): string[] {
  const text = read(file);
  const part = text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));
  return [...part.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]);
}

export const EXPLAINED: Record<string, () => string[]> = {
  "entry.about": () => Object.values(ACTIVITY).map((a) => a.about),
  "entry.title": () => Object.values(ACTIVITY).map((a) => a.title),
  "entry.details": () => Object.values(ACTIVITY).map((a) => a.details),
  "ARRIVAL[log.arrival]": () => Object.values(ARRIVAL),
  'COUNTRY_OPTIONS.find((c) => c.code === country)?.name ?? ""': () => COUNTRY_OPTIONS.map((o) => o.name),
  "o.name": () => COUNTRY_OPTIONS.map((o) => o.name),
  "option.name": () => COUNTRY_OPTIONS.map((o) => o.name),
  'cycleOptions.find((o) => o.days === settings?.checkInCycleDays)?.label ?? ""': () => CYCLE_OPTIONS.map((o) => o.label),
  "option.label": () => CYCLE_OPTIONS.map((o) => o.label),
  "preset.label": () => VACATION_PRESETS.map((o) => o.label),
  "biometrics.label": () => quoted("lib/device/native.ts", "const LABELS", "};"),
  label: () => quoted("lib/device/native.ts", "const LABELS", "};"),
  "item.label": () => NAV_ITEMS.map((i) => i.label),
  ...Object.fromEntries(
    ["removeWarning", "emptyTitle", "emptyBody", "addLabel", "full"].map((k) => [
      `copy.${k}`,
      () => [...read("components/HolderList.tsx").matchAll(new RegExp(`${k}:\\s*"([^"]+)"`, "g"))].map((m) => m[1]),
    ])
  ),
  problem: () => [...read("components/auth/Fields.tsx").matchAll(/return "([^"]+\.)"/g)].map((m) => m[1]),
  "step.title": () => quoted("app/welcome/page.tsx", "const STEPS", "];"),
  "step.body": () => [],
  "p.label": () => quoted("components/auth/SocialButtons.tsx", "const PROVIDERS", "];").filter((w) => w.includes(" ")),
  // Errors: this app's own, and every one the sign-in part of the server gives.
  error: () => [
    "Something went wrong. Please try again.",
    "Please sign in.",
    ...[...read("components/Safety.tsx").matchAll(/setError\("([^"]+)"/g)].map((m) => m[1]),
    "Please finish unlocking legaCrypt first.",
    "Please ask for a new code to go on.",
    // Any change, while the database does not answer (lib/auth/http.ts).
    "We could not save this just now. Please try again in a few minutes.",
    // Naming a person (lib/handover/holders.ts).
    "Please enter their name.",
    "That name or address is too long.",
    "That is your own address. Please name someone else.",
    "You have already named that person.",
    "You can name at most {count} Witnesses.",
    // Written with a number in it: appText puts the number back.
    "That PIN is not right. {count} tries left.",
    "That PIN is not right. {count} try left.",
    "Too many attempts from this network. Please wait {count} minutes and try again.",
    "Too many attempts from this network. Please wait {count} minute and try again.",
    "Your Face ID or fingerprint settings have changed, so legaCrypt needs your PIN this time. You can turn Face ID back on in Settings.",
    ...["lib/auth/flows.ts", "lib/auth/providers/native.ts", "lib/billing/purchase.ts", "lib/account/delete.ts"].flatMap((f) =>
      [...read(f).matchAll(/\bfail\((?:\d+,\s*)?"([^"]+)"/g)].map((m) => m[1])
    ),
    ...["lib/auth/client.ts", "lib/auth/socialSheets.ts", "lib/device/core.ts", "lib/push/alerts.ts"].flatMap((f) =>
      [...read(f).matchAll(/new Error\("([^"]+)"/g)].map((m) => m[1])
    ),
    ...[...read("lib/vault/backup.ts").matchAll(/BackupFormatError\(\s*"([^"]+)"/g)].map((m) => m[1]),
    ...[...read("lib/billing/access.ts").matchAll(/"([A-Z][^"]+\.)"/g)].map((m) => m[1]),
  ],
  kitError: () => [],
  settingsError: () => [...read("app/settings/page.tsx").matchAll(/setSettingsError\("([^"]+)"/g)].map((m) => m[1]),
  languageError: () => ["That language is not available yet."],
};
