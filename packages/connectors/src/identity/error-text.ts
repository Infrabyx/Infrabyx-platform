// What the identity adapters say when a call failed (LawDocsComply LDC-97; R1-D-799). A product logs
// these sentences, so they name the call and the reason, never a person.
import type { EgressResponse } from "../core/http.js";

/**
 * What an error says of the call that failed: the first `parts` pieces of its path. Never the query,
 * which holds the address or the number that was looked up (LawDocsComply LDC-97; R1-D-799).
 */
export const callName = (method: string, path: string, parts: number): string =>
  `${method} ${path
    .split(/[?#]/, 1)[0]!
    .split("/")
    .slice(0, parts + 1)
    .join("/")}`;

/** Zitadel's own id of an error, such as `COMMAND-0pk2nu`. Its sentence can name a person, so that stays out. */
export function zitadelErrorId(r: Pick<EgressResponse, "text">): string {
  const id = /\(([A-Z]{2,10}-[A-Za-z0-9]{3,10})\)/.exec(r.text())?.[1];
  return id ? ` (${id})` : "";
}

/**
 * The admin API's validation hint on a 4xx: its `field` and `errorMessage` (user profile), or its
 * `error_description` (password policy); never the body itself, nor a sentence with an address or a
 * long number in it.
 */
export function keycloakHint(r: Pick<EgressResponse, "status" | "body" | "json">): string {
  if (r.status < 400 || r.status >= 500 || !r.body.byteLength) return "";
  try {
    const b = r.json<{ field?: unknown; errorMessage?: unknown; error_description?: unknown }>();
    const msg =
      typeof b.errorMessage === "string"
        ? b.errorMessage
        : typeof b.error_description === "string"
          ? b.error_description
          : "";
    if (!msg || /@|\d{5}/.test(msg)) return "";
    return typeof b.field === "string" ? ` (${b.field}: ${msg})` : ` (${msg})`;
  } catch {
    return "";
  }
}
