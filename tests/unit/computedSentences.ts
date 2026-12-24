/**
 * The sentences that reach `t(...)` through a variable, taken from where they
 * are defined. `EXPLAINED` says where each such call gets its words; a new
 * one fails tests/unit/i18n-app.test.ts until it is explained here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { NAV_ITEMS } from "@/lib/nav";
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
  "CATEGORY_LABELS[log.category] ?? log.category": () => quoted("app/audit/page.tsx", "CATEGORY_LABELS:", "};"),
  'COUNTRY_OPTIONS.find((c) => c.code === country)?.name ?? ""': () => COUNTRY_OPTIONS.map((o) => o.name),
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
  // Errors: this app's own, and the server's sentences (which fall back to
  // English until they are listed; the sign-in screens bring the rest).
  error: () => [
    "Something went wrong. Please try again.",
    ...[...read("lib/vault/backup.ts").matchAll(/BackupFormatError\(\s*"([^"]+)"/g)].map((m) => m[1]),
    ...[...read("lib/billing/access.ts").matchAll(/"([A-Z][^"]+\.)"/g)].map((m) => m[1]),
  ],
  kitError: () => [],
  languageError: () => ["That language is not available yet."],
};
