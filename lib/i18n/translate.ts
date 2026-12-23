/**
 * legaCrypt - Turning an email message key into words. A key missing from a
 * language falls back to English, never to the key.
 *
 * Server side: this loads every email in every language. The pages and the
 * phone use ./family instead.
 */

import { fillHtml, fillText, type Params } from "./fill";
import type { LanguageCode } from "./languages";
import { MESSAGES, type MessageKey } from "./messages";

const lookup = (lang: LanguageCode, key: MessageKey) => MESSAGES[lang][key] ?? MESSAGES.en[key];

/** Plain text: subjects, buttons, phone alerts, the text part of an email. */
export const text = (lang: LanguageCode, key: MessageKey, params: Params = {}): string => fillText(lookup(lang, key), params);

/** The same message as HTML, with everything filled in escaped. */
export const html = (lang: LanguageCode, key: MessageKey, params: Params = {}): string => fillHtml(lookup(lang, key), params);
