"use client";

/**
 * legaCrypt - The language of the app on this phone.
 *
 * Signed in, it is the account's. Before that nobody has an account yet, so
 * it is the one chosen on the welcome screen, or left by the last account
 * used here, or else the first of the phone's own languages that is
 * switched on. Signing up takes it into the new account.
 */

import { useSyncExternalStore } from "react";
import { DEFAULT_LANGUAGE, isLanguageOn, languageFor, type LanguageCode } from "./languages";

const STORAGE_KEY = "legacrypt.language";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function phoneLanguage(): LanguageCode {
  if (typeof window === "undefined") return DEFAULT_LANGUAGE;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (isLanguageOn(stored)) return stored;
  } catch {
    /* storage blocked: go by the phone */
  }
  // "de-AT" and "de" are both our German.
  const spoken = (window.navigator?.languages ?? []).map((l) => l.split("-")[0].toLowerCase());
  return spoken.find(isLanguageOn) ?? DEFAULT_LANGUAGE;
}

export function rememberLanguage(language: LanguageCode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    /* storage blocked: it lasts as long as the account says so */
  }
  for (const listener of listeners) listener();
}

/** An account whose language is not known yet follows the phone. */
export function appLanguage(user: { language?: string } | null): LanguageCode {
  return user?.language ? languageFor(user) : phoneLanguage();
}

export function useAppLanguage(user: { language?: string } | null): LanguageCode {
  return useSyncExternalStore(subscribe, () => appLanguage(user), () => DEFAULT_LANGUAGE);
}
