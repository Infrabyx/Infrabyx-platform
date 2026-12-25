import type { CheckerListProblem } from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";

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

/**
 * The organisation's list of checkers for an action names none of the roles that may check it
 * (OWNER-QUESTIONS #359, R1-D-630). Nothing is approved under it: the looser rule that would be left
 * is not what the organisation set.
 */
export class CheckerRuleError extends IpbError {
  readonly action: string;
  readonly possible: readonly string[];
  constructor(p: CheckerListProblem) {
    super("IPB-UX-011", {
      detail: `nobody may approve ${p.action} now: the organisation's list of its checkers names none of ${p.possible.join(", ")}; an administrator corrects the list (${checkerListKey(p.action)})`,
      meta: { reason: "checker_list", action: p.action, possible: [...p.possible] },
    });
    this.name = "CheckerRuleError";
    this.action = p.action;
    this.possible = p.possible;
  }
}

/** The setting that holds a tenant's checkers for an action. */
export const checkerListKey = (action: string): string =>
  `mc.checker_roles.${action.replace(/\./g, "_")}`;

/** A statement the kernel refuses to run inside a transaction (session-level SET and similar). */
export class KernelGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KernelGuardError";
  }
}
