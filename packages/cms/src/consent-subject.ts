import { addressHash, newId, type SecretKey } from "@infrabyx/crypto";

/**
 * The name of a visitor in the consent record when there is no cookie choice (PR-LD-50, R1-D-668):
 * the keyed address hash C-23, or a name used once when there is no key or no address. Give the same
 * name to `ConsentSubjects` (relationship, interaction, legal hold) for a person you know by address.
 */
export function consentSubject(
  from: "form" | "lead",
  key: SecretKey | undefined,
  email: string | undefined,
): string {
  return `${from}:${key && email ? addressHash(key, "email", email) : newId("fsb")}`;
}
