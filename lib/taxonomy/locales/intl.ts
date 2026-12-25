import type { LocalePack } from "../types";

/**
 * International / default pack.
 *
 * The universal tree is already written in international English, so this
 * pack is intentionally empty. It exists so that "no overrides" is an
 * explicit, named choice. Everyone whose country has no pack sees it.
 */
export const INTL_PACK: LocalePack = {
  code: "INTL",
  name: "International",
};
