// Contract cases for a route that needs a recent staff sign-in (OperationsHub PR-OH-25; R1-D-554;
// IPB-02-02). A product runs them against its own guard, so the rule is proved where it is applied:
// the age counts from `auth_time`, and a session that does not say when it began is refused.
import { expect } from "vitest";
import type { ContractCase } from "./contract.js";

/** The claims a guard may look at. */
export interface RecentSignInClaims {
  auth_time?: number;
  iat: number;
  exp: number;
}

/** The product's own guard: returns when the sign-in is recent enough, throws when it is not. */
export type RecentSignInGuard = (claims: RecentSignInClaims) => void | Promise<void>;

export function recentSignInContractCases(fx: {
  /** The oldest sign-in that the guard accepts. */
  maxAgeSeconds: number;
  /** The guard's clock in milliseconds; default the system's. */
  now?: () => number;
}): Array<ContractCase<RecentSignInGuard>> {
  const at = () => Math.floor((fx.now ?? Date.now)() / 1000);
  /** A token renewed just now, for a sign-in `age` seconds ago. */
  const claims = (age?: number): RecentSignInClaims => ({
    iat: at(),
    exp: at() + 300,
    ...(age === undefined ? {} : { auth_time: at() - age }),
  });
  const accepts = async (guard: RecentSignInGuard, c: RecentSignInClaims) => {
    await guard(c);
  };
  const refuses = async (guard: RecentSignInGuard, c: RecentSignInClaims, why: string) => {
    let refused = false;
    try {
      await guard(c);
    } catch {
      refused = true;
    }
    expect(refused, why).toBe(true);
  };
  return [
    {
      name: "a recent sign-in passes (PR-OH-25)",
      async run(guard) {
        await accepts(guard, claims(0));
        await accepts(guard, claims(Math.max(0, fx.maxAgeSeconds - 5)));
      },
    },
    {
      name: "a session without auth_time is refused",
      async run(guard) {
        await refuses(guard, claims(), "auth_time is missing");
        for (const bad of [Number.NaN, null, "now"])
          await refuses(
            guard,
            { ...claims(), auth_time: bad as unknown as number },
            `auth_time is ${String(bad)}`,
          );
      },
    },
    {
      name: "an old sign-in is refused, also when the token was renewed just now",
      async run(guard) {
        await refuses(guard, claims(fx.maxAgeSeconds + 5), "the sign-in is too old");
        await refuses(guard, claims(30 * 86_400), "the sign-in is a month old");
      },
    },
    {
      name: "a sign-in in the future is refused",
      async run(guard) {
        await refuses(guard, claims(-3600), "auth_time is an hour ahead");
      },
    },
  ];
}
