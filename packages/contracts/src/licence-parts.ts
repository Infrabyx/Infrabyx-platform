// The parts of a product that a licence names in `modules` (Ecosystem Specification §6.27,
// `EntitlementChanged`), and the one licence that may end by a date: a trial (Finbyx PR-FBX-2013;
// R1-D-833). One list for the Hub, which signs them, and for the product, which opens a page by them.
// The names are proposed (PR-132, #432) until the Specification has them. A product that is not here
// has not told its parts yet.
export const LICENCE_PARTS = Object.freeze({
  FBX: [
    "fbx.basic",
    "fbx.accounting",
    "fbx.returns",
    "fbx.risk",
    "fbx.audit",
    "fbx.governance",
    "fbx.listed",
    "fbx.staff",
    "fbx.workplace",
    "fbx.recovery",
    "fbx.institutions",
    "fbx.investments",
    "fbx.portability",
    "fbx.voice",
    "fbx.assistant",
    "fbx.portal",
    "fbx.partner",
    "fbx.field",
  ],
}) satisfies Readonly<Record<string, readonly string[]>>;

/** The SKU of a product's trial. Every other licence of that product has no end date. */
export const TRIAL_SKUS: Readonly<Record<string, string>> = Object.freeze({ FBX: "FBX_TRIAL" });

/** The parts a licence names that the product does not know, in their order; empty: it knows all. */
export function unknownLicenceParts(
  product: keyof typeof LICENCE_PARTS,
  modules: readonly string[],
): string[] {
  const known: readonly string[] = LICENCE_PARTS[product];
  return modules.filter((m) => !known.includes(m));
}
