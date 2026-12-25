"use client";

/**
 * legaCrypt - Which country's categories this phone shows.
 *
 * Signed in, it is the account's. Before that it is the one picked on the
 * welcome screen, or left by the last account used here, or else the region
 * the phone is set to. Content only: it never decides the price
 * (lib/billing/plans.ts).
 */

import { rememberLanguage } from "../i18n/appLanguage";
import { languageFor } from "../i18n/languages";
import { DEFAULT_COUNTRY, INTERNATIONAL, LOCALE_PACKS, isCountryCode, type CountryCode } from "../taxonomy";

const STORAGE_KEY = "legacrypt.country";
const listeners = new Set<() => void>();

export function subscribeCountry(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** "de-AT" is Austria, which has no pack of its own: international, not Germany. */
function phoneRegion(): CountryCode {
  for (const tag of globalThis.window?.navigator?.languages ?? []) {
    const region = /-([A-Z]{2})\b/.exec(tag)?.[1];
    if (region) return isCountryCode(region) ? region : INTERNATIONAL;
  }
  return DEFAULT_COUNTRY;
}

export function phoneCountry(): CountryCode {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (isCountryCode(stored)) return stored;
  } catch {
    /* storage blocked: go by the phone */
  }
  return phoneRegion();
}

export function rememberCountry(country: CountryCode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, country);
  } catch {
    /* storage blocked: it lasts as long as the account says so */
  }
  // `storage` only fires in *other* tabs, so nudge this one directly.
  for (const listener of listeners) listener();
}

/**
 * Picked on the welcome screen. The country's language comes with it, or
 * English while we do not have that one switched on: never the language of
 * the country picked before. The language can still be changed on its own.
 */
export function chooseCountryOnThisPhone(country: CountryCode): void {
  rememberCountry(country);
  const { language } = LOCALE_PACKS[country];
  if (language) rememberLanguage(languageFor({ language }));
}

/** An account whose country is not known follows the phone. */
export function appCountry(user: { country?: string | null } | null): CountryCode {
  return isCountryCode(user?.country) ? user.country : phoneCountry();
}
