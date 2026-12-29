// How one product asks another (PR-OH-48 part 2; R1-D-738; docs/phases/R1-one-product-asks-another-plan.md).
// The right that a product may ask for, and which products may have it. A new right, or another
// product, is a decision of the owner (answer #391), so both are named here and not in a setting.

/** What one product may do in another. Reading, and nothing else. */
export const MACHINE_RIGHTS = ["directory.professional:read"] as const;
export type MachineRight = (typeof MACHINE_RIGHTS)[number];

/** Which products may ask for a right: Finbyx first (owner answer #391). */
export const MACHINE_RIGHT_PRODUCTS: Readonly<Record<MachineRight, readonly string[]>> =
  Object.freeze({ "directory.professional:read": Object.freeze(["FINBYX"]) });

export const isMachineRight = (v: unknown): v is MachineRight =>
  (MACHINE_RIGHTS as readonly unknown[]).includes(v);

/** The product that asks, as the product that is asked knows it. */
export interface MachineClient {
  /** Its client at the identity provider of the product that is asked. */
  clientId: string;
  /** Its code, such as `FINBYX`. */
  product: string;
  right: MachineRight;
}

/** One verified question of a machine. No person is in it, and no role. */
export interface MachineCall extends MachineClient {
  /** For which company, by the id that the asking product gave it. */
  company: string;
  /** The id of the call's proof, for the ledger. */
  callId: string;
}

/** The header that carries the proof of a call, beside `Authorization`. */
export const MACHINE_CALL_HEADER = "x-infrabyx-machine-call";
/** A company's id: no name, no address, no number of a person. */
export const MACHINE_COMPANY = /^[A-Za-z][A-Za-z0-9_-]{2,79}$/;
/** The audience of a machine's token. A person's token never has it, and no other route takes it. */
export const machineTokenAudience = (audience: string): string => `${audience}#machine`;
