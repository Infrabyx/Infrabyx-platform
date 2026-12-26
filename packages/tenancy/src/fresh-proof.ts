// A proof that this very person signed in a moment ago (R1-D-560, R1-D-667): the part that the hardware
// passkey of platform staff and the fresh sign-in of a tenant's people share.
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";

/** How recently the person signed in or used the passkey, in seconds. */
export const FRESH_PROOF_MAX_AGE_S = 300;

export const proofRefused = (detail: string, refusal: string) =>
  new IpbError("IPB-SEC-005", { detail, meta: { refusal } });

/** Refuses unless the verified claims are this person's own, in this tenant, for nobody else. */
export function assertOwnClaims(ctx: KernelContext, claims: VerifiedClaims): void {
  const p = ctx.principal;
  if (
    (claims.uid ?? claims.sub) !== p.id ||
    (p.subject !== undefined && p.subject !== claims.sub) ||
    claims.tid !== ctx.tenantId ||
    claims.typ !== "user" ||
    claims.act ||
    claims.bg
  )
    throw proofRefused("the passkey was shown by somebody else", "passkey_person");
}

export function isFresh(claims: VerifiedClaims, nowMs: number): boolean {
  const age = claims.auth_time === undefined ? NaN : nowMs / 1000 - claims.auth_time;
  return age >= -5 && age <= FRESH_PROOF_MAX_AGE_S;
}

/**
 * Refuses unless this person signed in during the last five minutes, by `auth_time` of the verified
 * claims (the IDENTITY adapter's `verifyToken`, never a request's body).
 */
export function assertFreshSignIn(
  ctx: KernelContext,
  claims: VerifiedClaims,
  nowMs = Date.now(),
): void {
  assertOwnClaims(ctx, claims);
  if (!isFresh(claims, nowMs)) throw proofRefused("sign in again to go on", "fresh_sign_in");
}
