// The hardware passkey that staff elevation (PR-EQ-028; R1-D-560) and break-glass (owner answer #342;
// R1-D-578) both ask for.
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { assertOwnClaims, FRESH_PROOF_MAX_AGE_S, isFresh, proofRefused } from "./fresh-proof.js";

/** The `acr` an identity provider issues only for a hardware-bound passkey it has checked. */
export const HARDWARE_PASSKEY_ACR = "aal3";
/** How recently the passkey was used, in seconds. */
export const HARDWARE_PASSKEY_MAX_AGE_S = FRESH_PROOF_MAX_AGE_S;

/**
 * Refuses unless the verified claims show that this very person used a hardware passkey in the last
 * five minutes: `acr` is `aal3`, `amr` has `hwk`, and `auth_time` is there, recent and not ahead of the
 * clock. All three are needed. `amr` alone cannot tell a hardware key from one that syncs between
 * devices; and Keycloak moves `auth_time` for a whole session when another client signs in with a
 * password, while the first client's `acr` stays, so only the missing `hwk` shows it. The claims come from
 * the IDENTITY adapter's `verifyToken`, never from a request's body.
 */
export function assertHardwarePasskey(
  ctx: KernelContext,
  claims: VerifiedClaims,
  nowMs = Date.now(),
): void {
  assertOwnClaims(ctx, claims);
  if (
    claims.acr !== HARDWARE_PASSKEY_ACR ||
    !claims.amr?.includes("hwk") ||
    !isFresh(claims, nowMs)
  )
    throw proofRefused("use your hardware passkey again", "passkey");
}
