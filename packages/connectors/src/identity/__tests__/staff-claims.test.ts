// A recent staff sign-in (PR-OH-25), the Spec's staff claims and a product's own (PR-OH-14).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { recentSignInContractCases } from "@infrabyx/testing";
import {
  assertRecentSignIn,
  checkExtraClaims,
  namesOf,
  stepUpChallenge,
  toVerifiedClaims,
} from "../common.js";

const now = Math.floor(Date.now() / 1000);
const raw = { sub: "u1", tid: "tnt_a", roles: ["ORG_MEMBER"], iat: now, exp: now + 300 };
const reason = (f: () => unknown) => {
  try {
    f();
    return null;
  } catch (e) {
    return (e as { meta?: { reason?: string } }).meta?.reason ?? (e as Error).message;
  }
};

describe("assertRecentSignIn", () => {
  for (const c of recentSignInContractCases({ maxAgeSeconds: 300 }))
    it(c.name, () => c.run((claims) => assertRecentSignIn(claims, { maxAgeSeconds: 300 })));

  it("answers in RFC 9470 form and refuses a limit that means nothing", () => {
    let e: unknown;
    try {
      assertRecentSignIn({}, { maxAgeSeconds: 300 });
    } catch (x) {
      e = x;
    }
    expect(e).toMatchObject({ code: "IPB-SEC-001", meta: { step_up: true, max_age: 300 } });
    expect(stepUpChallenge(e)).toMatchObject({
      status: 401,
      maxAge: 300,
      headers: { "www-authenticate": expect.stringContaining("max_age=300") },
    });
    for (const maxAgeSeconds of [0, 59, 1.5, Number.NaN, 86_401])
      expect(() => assertRecentSignIn({ auth_time: now }, { maxAgeSeconds })).toThrow(TypeError);
  });
});

describe("staff claims", () => {
  const staff = { org_id: "org_1", entity_scope: ["ent_1", "ent_2"], grant_ids: ["grt_1"] };

  it("are read only when asked for, and then refuse the token when malformed", () => {
    expect(toVerifiedClaims({ ...raw, ...staff })).not.toHaveProperty("org_id");
    expect(toVerifiedClaims({ ...raw, org_id: 7 }).sub).toBe("u1");
    expect(toVerifiedClaims({ ...raw, ...staff }, { staffClaims: true })).toMatchObject(staff);
    expect(toVerifiedClaims(raw, { staffClaims: true })).not.toHaveProperty("entity_scope");
    for (const bad of [{ org_id: 7 }, { entity_scope: "ent_1" }, { grant_ids: [""] }])
      expect(reason(() => toVerifiedClaims({ ...raw, ...bad }, { staffClaims: true }))).toBe(
        "claims",
      );
  });

  it("a product's own claims meet the product's schema, under ext", () => {
    const extraClaims = { desk: z.enum(["A", "B"]), "eq/case": z.string().optional() };
    expect(toVerifiedClaims({ ...raw, desk: "A", other: "x" }, { extraClaims }).ext).toEqual({
      desk: "A",
    });
    expect(reason(() => toVerifiedClaims({ ...raw, desk: "C" }, { extraClaims }))).toBe("claims");
    expect(reason(() => toVerifiedClaims(raw, { extraClaims }))).toBe("claims");
    expect(toVerifiedClaims(raw)).not.toHaveProperty("ext");
    for (const taken of ["roles", "tid", "auth_time", "cnf", "ext", "__proto__", "a b"])
      expect(() => checkExtraClaims(JSON.parse(`{${JSON.stringify(taken)}:1}`))).toThrow(TypeError);
  });
});

describe("namesOf", () => {
  it("reads each person once, a few at a time, and leaves out those without a name", async () => {
    let open = 0;
    let most = 0;
    const read: string[] = [];
    const ids = Array.from({ length: 30 }, (_, i) => `u${i}`);
    const out = await namesOf([...ids, "u1", "../roles", "__proto__"], async (id) => {
      read.push(id);
      most = Math.max(most, ++open);
      await new Promise((ok) => setTimeout(ok, 1));
      open--;
      return id === "u2" ? undefined : `Name ${id}`;
    });
    expect(Object.keys(out)).toHaveLength(30); // 29 of the ids, and __proto__ as a plain key
    expect(out).not.toHaveProperty("u2");
    expect(read).toHaveLength(31);
    expect(most).toBeLessThanOrEqual(8);
    await expect(
      namesOf(
        Array.from({ length: 101 }, (_, i) => `u${i}`),
        async () => "x",
      ),
    ).rejects.toThrow(RangeError);
  });
});
