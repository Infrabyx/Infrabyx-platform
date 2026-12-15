// The kernel's product role floor (Finbyx PR-FBX-945; R1-D-463 §3.2, R1-D-468): a context holding a
// declared product role without its floor ORG_* role is refused before any connection is taken.
import { describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { defineProductRoles } from "@infrabyx/contracts/roles";
import { PgKernel } from "./kernel.js";

const FBX = defineProductRoles("FBX", {
  FBX_CREDIT: { label: "Credit", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});
const LDC = defineProductRoles("LDC", {
  LDC_COMPLIANCE_HEAD: {
    label: "Compliance head",
    workspaces: [],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});

/** A pool that records whether the kernel asked for a connection. */
function pool() {
  const p = {
    connects: 0,
    async connect(): Promise<never> {
      p.connects++;
      throw new Error("connected");
    },
  };
  return p;
}
const ctx = (roles: string[]): KernelContext => ({
  tenantId: "tnt_a",
  principal: { id: "usr_a", type: "user", roles },
});
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: Error & { code?: string }) => e.code ?? e.message,
  );

describe("@IPB-02-06 the kernel refuses a product role without its floor (R1-D-468)", () => {
  it("refuses mutate and read with IPB-UX-011, before a connection is taken", async () => {
    const p = pool();
    const k = new PgKernel({ pool: p, productRoles: FBX });
    for (const roles of [["FBX_CREDIT_HEAD"], ["ORG_MAKER", "FBX_CREDIT_HEAD"], ["FBX_CREDIT"]]) {
      expect(await codeOf(k.mutate(ctx(roles), async () => 1))).toBe("IPB-UX-011");
      expect(await codeOf(k.read(ctx(roles), async () => 1))).toBe("IPB-UX-011");
      expect(await codeOf(k.ambient(ctx(roles), async () => 1))).toBe("IPB-UX-011");
    }
    expect(p.connects).toBe(0);
  });

  it("lets a context with each role's floor through to the database", async () => {
    const p = pool();
    const k = new PgKernel({ pool: p, productRoles: [FBX, LDC] });
    expect(await codeOf(k.read(ctx(["ORG_CHECKER", "FBX_CREDIT_HEAD"]), async () => 1))).toBe(
      "connected",
    );
    expect(
      await codeOf(
        k.mutate(ctx(["ORG_MAKER", "ORG_CHECKER", "FBX_CREDIT", "FBX_CREDIT_HEAD"]), async () => 1),
      ),
    ).toBe("connected");
    // Undeclared roles under a declared prefix are the product's to police.
    expect(await codeOf(k.read(ctx(["ORG_MEMBER", "FBX_OTHER"]), async () => 1))).toBe("connected");
    // Each catalogue is checked.
    expect(await codeOf(k.read(ctx(["ORG_MAKER", "LDC_COMPLIANCE_HEAD"]), async () => 1))).toBe(
      "IPB-UX-011",
    );
    expect(p.connects).toBe(3);
  });

  it("checks nothing without a catalogue, as before", async () => {
    const p = pool();
    const k = new PgKernel({ pool: p });
    expect(await codeOf(k.read(ctx(["FBX_CREDIT_HEAD"]), async () => 1))).toBe("connected");
  });

  it("takes only catalogues built by defineProductRoles, each prefix once", () => {
    expect(() => new PgKernel({ pool: pool(), productRoles: [FBX, FBX] })).toThrow(/FBX twice/);
    expect(
      () =>
        new PgKernel({
          pool: pool(),
          productRoles: { prefix: "FBX", roles: {}, names: [] } as never,
        }),
    ).toThrow(/defineProductRoles/);
  });
});
