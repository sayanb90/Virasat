"use client";

import React, { useMemo } from "react";
import { useAuth } from "@/lib/auth/client";
import { appText } from "./index";
import { fillText, type Params } from "../fill";
import { useAppLanguage } from "../appLanguage";
import { localDate, localDateTime, money } from "../format";
import type { LanguageCode } from "../languages";

export interface Translate {
  /** The English sentence in, the Owner's language out. Blanks are `{name}`. */
  (english: string, params?: Params): string;
  /** The same, with `<b>…</b>` shown in bold. What is filled in is never markup. */
  rich(english: string, params?: Params): React.ReactNode;
  /** A day, as the language writes it, in the reader's own time zone. */
  date(value: string | number | Date): string;
  /** The same, with the time. */
  dateTime(value: string | number | Date): string;
  /** 23.60 rupees, as the language writes it. In paise or cents, as the server sends it. */
  money(minorUnits: number, currency: string): string;
  lang: LanguageCode;
}

function translator(lang: LanguageCode): Translate {
  const t = (english: string, params?: Params) => appText(lang, english, params);
  return Object.assign(t, {
    lang,
    rich: (english: string, params: Params = {}) =>
      appText(lang, english, undefined, true)
        .split(/<b>(.*?)<\/b>/)
        .map((part, i) => {
          const words = fillText(part, params);
          return i % 2 ? <strong key={i}>{words}</strong> : <React.Fragment key={i}>{words}</React.Fragment>;
        }),
    date: (value: string | number | Date) => localDate(lang, new Date(value)),
    dateTime: (value: string | number | Date) => localDateTime(lang, new Date(value)),
    money: (minorUnits: number, currency: string) => money(lang, minorUnits, currency),
  });
}

/**
 * The words of the Owner's app, in the language of their account, or of the
 * phone before there is one (../appLanguage.ts).
 *
 *   const t = useT();
 *   <h1>{t("My notes")}</h1>
 *
 * Write the English straight in the code, as one whole sentence: a sentence
 * put together from pieces cannot be translated. tests/unit/i18n-app.test.ts
 * finds every one and fails until each language has it.
 *
 * `language` is for the plans page on our website, where nobody is signed in
 * to the app but the account, and so its language, is known.
 */
export function useT(language?: LanguageCode): Translate {
  const { user } = useAuth();
  const ours = useAppLanguage(user);
  const lang = language ?? ours;
  return useMemo(() => translator(lang), [lang]);
}
