// What searching as the person types needs beyond `searchRefusal` (PR-FBX-1000, PR-FBX-1002; plan
// §7.3). A plain module: the server wrappers and the client views both use it.

/** The shortest text a pause searches for; Enter searches for any. */
export const LIVE_MIN_LENGTH = 2;

/** The event `FilterBar`'s field raises on its form; `FilterBarNavigate` answers it. */
export const NAVIGATE_EVENT = "ibx:navigate";

/**
 * Whether the text may be a protected identifier that is still being typed: a run of five or more
 * digits (of any script, spaces and hyphens allowed between them), or a PAN's first six to nine
 * characters, also inside a GSTIN when it is a person's. Such text is not sent by a pause, or an Aadhaar number typed with a pause in it would
 * leave the browser in part. Enter still sends it, after the full check.
 */
export function isPartialIdentifier(text: string): boolean {
  const q = text.normalize("NFKC");
  return (
    /\p{Nd}(?:[ -]*\p{Nd}){4}/u.test(q) ||
    /(?:^|[^A-Z0-9])(?:[A-Z]{5}|\p{Nd}{2}[A-Z]{3}P[A-Z])\p{Nd}{1,4}(?:$|[^A-Z0-9])/iu.test(q)
  );
}

/**
 * The field's `pattern`, for a browser without script: no run of 12 to 19 digits, no PAN and no GSTIN
 * with a person's PAN, so the browser itself does not submit one. It is stricter than `searchRefusal` (it cannot do a checksum);
 * with script the full check decides instead.
 */
export const NO_IDENTIFIER_PATTERN =
  "(?!.*\\d(?:[ \\-]*\\d){11})(?!(?:.*[^A-Za-z0-9])?[A-Za-z]{5}\\d{4}[A-Za-z](?:[^A-Za-z0-9].*)?$)(?!(?:.*[^A-Za-z0-9])?\\d{2}[A-Za-z]{3}[Pp][A-Za-z]\\d{4}[A-Za-z]).*";

/** Whether `text` (lower case) holds every word of `query`; the rule `SettingsLiveFilter` uses. */
export function holdsWords(text: string, query: string): boolean {
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((w) => text.includes(w));
}
