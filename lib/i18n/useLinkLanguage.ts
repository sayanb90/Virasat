"use client";

import { useEffect } from "react";
import { familyText, type FamilyKey } from "./family";
import type { Params } from "./fill";
import type { LanguageCode } from "./languages";
import { linkLanguage } from "./link";

/**
 * For a page opened from an emailed link: its language, and its texts. Also
 * tells the browser which language the page is in, so a screen reader reads
 * it aloud properly and no one is offered to translate it.
 *
 * These pages render nothing until their link has been read, so asking the
 * address bar while rendering cannot differ from the prerendered page.
 */
export function useLinkLanguage(): { lang: LanguageCode; t: (key: FamilyKey, params?: Params) => string } {
  const lang = linkLanguage();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return { lang, t: (key, params) => familyText(lang, key, params) };
}
