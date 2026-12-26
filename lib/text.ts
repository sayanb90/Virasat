/**
 * legaCrypt - Text a person typed, made safe to keep and to shorten.
 *
 * A "character" here is what a person sees as one: a grapheme. Cutting
 * between code points is not enough: it would turn a family emoji into one
 * of its members, and take the vowel sign off a Hindi letter, which changes
 * how a name is read. Lengths are still counted as JavaScript counts them,
 * so a limit means what it did and nothing gets longer.
 */

let graphemes: Intl.Segmenter | undefined;

/** The characters of `text`, as a person would count them. */
export function characters(text: string): string[] {
  // Older phones have no Segmenter; code points are the next best.
  if (typeof Intl.Segmenter !== "function") return [...text];
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(graphemes.segment(text), (s) => s.segment);
}

/** The start of `text`, at most `max` long, never ending in the middle of a character. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  // One character more than fits is enough to see that it does not.
  for (const c of characters(text.slice(0, max + 64))) {
    if (out.length + c.length > max) break;
    out += c;
  }
  if (out) return out;
  // A single "character" longer than the limit (piled-up accents): by code point.
  for (const c of text) {
    if (out.length + c.length > max) break;
    out += c;
  }
  return out;
}

/** Control characters (a new line too) and halves of characters: nothing a person can see or meant to type. */
const UNSEEN = /[\p{Cc}\p{Surrogate}]+/gu;

/** One line of text from a person, such as a name: cleaned, trimmed, and cut to `max` if given. */
export function personText(raw: unknown, max = Infinity): string {
  return cutText(String(raw ?? "").replace(UNSEEN, " ").replace(/\s+/g, " ").trim(), max).trim();
}

/** The longest address mail systems accept (RFC 5321). */
const MAX_EMAIL = 254;

/**
 * An email address as typed or pasted, or null if it cannot be one.
 * Characters nobody can see are dropped first: phones put them around an
 * address copied from the contacts. Control characters and broken emoji are
 * refused, because the address the person meant cannot be known.
 */
export function emailAddress(raw: unknown): string | null {
  const email = String(raw ?? "").replace(/\p{Cf}+/gu, "").trim();
  if (email.length > MAX_EMAIL || /[\p{Cc}\p{Surrogate}]/u.test(email)) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}
