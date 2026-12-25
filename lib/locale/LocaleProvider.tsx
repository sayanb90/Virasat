"use client";

import React, { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth/client";
import { DEFAULT_COUNTRY, resolveTaxonomy, type CategoryGroupDef, type CountryCode } from "@/lib/taxonomy";
import { appCountry, subscribeCountry } from "./appCountry";

interface LocaleContextValue {
  country: CountryCode;
  taxonomy: CategoryGroupDef[];
  /** Retained for call sites that want to defer first paint; always true now
   *  that the stored value is read synchronously. */
  ready: boolean;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

/**
 * The country is external state (the account's, or this phone's), so it is
 * read through useSyncExternalStore rather than an effect. The server cannot
 * know it, so it always renders the default.
 */
export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const country = useSyncExternalStore(subscribeCountry, () => appCountry(user), () => DEFAULT_COUNTRY);
  const value = useMemo(() => ({ country, taxonomy: resolveTaxonomy(country), ready: true }), [country]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used inside <LocaleProvider>");
  return ctx;
}
