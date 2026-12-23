import { describe, expect, it } from "vitest";
import { recentSignInContractCases, type RecentSignInGuard } from "./recent-sign-in.js";

const cases = recentSignInContractCases({ maxAgeSeconds: 300 });
const now = () => Math.floor(Date.now() / 1000);
const good: RecentSignInGuard = (c) => {
  const age = typeof c.auth_time === "number" ? now() - c.auth_time : Number.NaN;
  if (!(age >= -30 && age <= 300)) throw new Error("sign in again");
};
const fails = async (guard: RecentSignInGuard) => {
  const out: number[] = [];
  for (const [i, c] of cases.entries())
    await Promise.resolve(c.run(guard)).catch(() => out.push(i));
  return out;
};

describe("recent sign-in contract cases (PR-OH-25)", () => {
  it("pass a correct guard and catch the usual mistakes", async () => {
    expect(await fails(good)).toEqual([]);
    // Counts from iat, which every renewal refreshes.
    expect(await fails((c) => good({ ...c, auth_time: c.iat }))).toEqual([1, 2, 3]);
    // Lets a session through that does not say.
    expect(await fails((c) => (c.auth_time === undefined ? undefined : good(c)))).toEqual([1]);
    // Only looks at the past.
    expect(
      await fails((c) => {
        if (!(now() - (c.auth_time as number) <= 300)) throw new Error("old");
      }),
    ).toContain(3);
  });
});
