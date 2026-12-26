/**
 * legaCrypt - Any text a person can send, kept in Postgres exactly.
 *
 * A JavaScript string can hold two things a Postgres `text` or `jsonb`
 * cannot: the NUL character, and half of a character that takes two (what is
 * left when an emoji is cut in the middle). Postgres refuses the row, so
 * such a character is written as a mark and four hex digits, and read back
 * as itself. Nothing is lost or replaced, and every other string, which is
 * to say every ordinary one, is stored as it is.
 *
 * The mark is U+FFFF, which Unicode promises never to give a meaning. A
 * string that has it anyway gets the mark written as "mark + ffff", and
 * migration 0002 did the same once to the rows stored before this, so
 * reading is exact for old rows too.
 *
 * `jsonb` is kept, not swapped for the laxer `json`: one odd row in a `json`
 * column makes a query over the whole table fail (deploy/*.sql).
 */

const MARK = "\uFFFF";
/** With the `u` flag, \p{Surrogate} matches only a half without its other half. */
const UNSTORABLE = /[\u0000\uFFFF\p{Surrogate}]/gu;
const MARKED = /\uFFFF([0-9a-f]{4})/g;

export function encodeText(text: string): string {
  return text.replace(UNSTORABLE, (c) => MARK + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function decodeText(text: string): string {
  return text.includes(MARK) ? text.replace(MARKED, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : text;
}

/** Applies `change` to every string in a JSON value, the names of its fields included. */
function mapText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((v) => mapText(v, change));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [change(k), mapText(v, change)]));
}

/**
 * JSON.stringify writes NUL and halves as \u escapes, so a glance at the
 * text says whether there may be any, and the megabytes of an ordinary vault
 * are not taken apart. It may match for nothing (a typed "\u0000"): harmless.
 */
const SUSPECT = /\\u0000|\\ud[89a-f]|\uFFFF/;

function encodeJson(json: string): string {
  return SUSPECT.test(json) ? JSON.stringify(mapText(JSON.parse(json), encodeText)) : json;
}

/** Keys of the sign-in maps are JSON (lib/persistence/rows.ts); the others are plain text. */
const jsonKey = (store: string) => store.startsWith("auth.");

export function storedKey(store: string, key: string): string {
  return jsonKey(store) ? encodeJson(key) : encodeText(key);
}

export const storedValue = encodeJson;

/** A row as the database holds it, back to the row that was written. */
export function fromStored<R extends { store: string; key: string; value: unknown }>(row: R): R {
  const key = jsonKey(row.store) && row.key.includes(MARK) ? JSON.stringify(mapText(JSON.parse(row.key), decodeText)) : decodeText(row.key);
  return { ...row, key, value: mapText(row.value, decodeText) };
}
