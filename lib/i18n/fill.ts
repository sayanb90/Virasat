/**
 * legaCrypt - Filling in a message.
 *
 * What is filled in (names, a phone's name) is written by people, so in HTML
 * it is always escaped: a name must not be able to add a link to an email a
 * Witness receives.
 */

export type Params = Record<string, string | number>;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Fills in `{name}`. One pass, so a value that itself contains `{x}` is left as it is. */
function fill(template: string, params: Params, write: (value: string) => string): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? write(String(params[name])) : whole
  );
}

/** Plain text: <q>words on a button</q> go in quotation marks, <b> is dropped. */
export function fillText(template: string, params: Params): string {
  return fill(template.replace(/<q>(.*?)<\/q>/g, "“$1”").replace(/<\/?b>/g, ""), params, (v) => v);
}

/** HTML: both marks become bold, and everything filled in is escaped. */
export function fillHtml(template: string, params: Params): string {
  return fill(template.replace(/<(\/?)[bq]>/g, "<$1strong>"), params, escapeHtml);
}
