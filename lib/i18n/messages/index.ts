import type { LanguageCode } from "../languages";
import { de } from "./de";
import { en, type Messages } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { it } from "./it";
import { pt } from "./pt";

export const MESSAGES: Record<LanguageCode, Messages> = { en, de, es, fr, hi, pt, it };
export type { MessageKey, Messages } from "./en";
