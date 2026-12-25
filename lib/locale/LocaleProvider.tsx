"use client";

import React, { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import { useAuth } from "@/lib/auth/client";
import { useAppLanguage } from "@/lib/i18n/appLanguage";
import { categoryText, inLanguage } from "@/lib/i18n/categories";
import {
  DEFAULT_COUNTRY,
  describeSubcategory,
  resolveTaxonomy,
  withNotes,
  type CategoryGroupDef,
  type CountryCode,
} from "@/lib/taxonomy";
import { appCountry, subscribeCountry } from "./appCountry";

interface LocaleContextValue {
  country: CountryCode;
  /** The country's categories, in the language of the app. */
  taxonomy: CategoryGroupDef[];
  /** The same, plus sections of other countries that hold these notes. */
  taxonomyWith: (subcategoryIds: Iterable<string>) => CategoryGroupDef[];
  /** The names of any section, of this country or another. */
  describe: (subcategoryId: string) => { groupLabel: string; subcategoryLabel: string };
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
  const lang = useAppLanguage(user);
  const value = useMemo(() => {
    const tree = resolveTaxonomy(country);
    return {
      country,
      taxonomy: inLanguage(tree, lang),
      taxonomyWith: (ids: Iterable<string>) => inLanguage(withNotes(tree, ids), lang),
      describe: (id: string) => {
        const { groupLabel, subcategoryLabel } = describeSubcategory(country, id);
        return { groupLabel: categoryText(lang, groupLabel), subcategoryLabel: categoryText(lang, subcategoryLabel) };
      },
      ready: true,
    };
  }, [country, lang]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error("useLocale must be used inside <LocaleProvider>");
  return ctx;
}
