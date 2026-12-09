// Coded refusals of @infrabyx/returns-kernel. A defect in a product's data is never thrown: it is a
// finding (`Finding`), returned with the file. A refusal is for a call the kernel cannot answer.

export type ReturnsKernelReason =
  /** A format pack failed its schema, its SHA-256 or the manifest (or the digest function failed its self-test). */
  | "pack_invalid"
  /** No pack, or more than one, is in force for the kind, reference date and CIC asked. */
  | "pack_not_in_force"
  /** An argument is malformed: a date that is not a calendar date, a JavaScript `number` for an amount, an unknown CIC. */
  | "input_invalid"
  /** The call is not allowed for this input, such as an incremental file for a month-end cycle (para 10(2)(ii)). */
  | "not_allowed";

export class ReturnsKernelError extends Error {
  /** The HTTP status of the validation problem a product returns for it. */
  readonly status = 422 as const;
  constructor(
    readonly reason: ReturnsKernelReason,
    message: string,
    readonly field?: string,
  ) {
    super(field ? `${field}: ${message}` : message);
    this.name = "ReturnsKernelError";
  }
}
