// Errors without an IPB catalogue code. Not-found answers 404 rather than 403 so that object
// existence is not disclosed (IPB-02-14).
export class NotFoundError extends Error {
  readonly status = 404;
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

/**
 * An approval request whose payload is no longer the one its digest was taken of (PR-LD-33;
 * R1-D-625): it is neither approved nor run. Reject or cancel it and raise it again.
 */
export class ApprovalAlteredError extends ConflictError {
  constructor(readonly requestId: string) {
    super(`approval ${requestId} was altered after it was made: it is neither approved nor run`);
    this.name = "ApprovalAlteredError";
  }
}

/** A statement the kernel refuses to run inside a transaction (session-level SET and similar). */
export class KernelGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KernelGuardError";
  }
}
