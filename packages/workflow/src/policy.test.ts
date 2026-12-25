// The tenant's mc.* keys read for the approvals engine (PL3-D-08; #106, R1-D-89).
import { describe, expect, it } from "vitest";
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { settingsApprovalPolicy } from "./policy.js";

const ctx = {
  tenantId: "tnt_a",
  principal: { id: "usr_a", type: "user", roles: [] },
} as KernelContext;

describe("settingsApprovalPolicy", () => {
  it("reads mc.expiry_hours.<action> beside the checker roles and the dual threshold", async () => {
    const values: Record<string, unknown> = {
      "mc.expiry_hours.payments_refund": 12,
      "mc.dual_checker_above.payments_refund": 500,
    };
    const p = settingsApprovalPolicy({
      async get(_c, key) {
        if (key.startsWith("mc.checker_roles.")) throw new IpbError("IPB-UX-007", {});
        return values[key] ?? null;
      },
    });
    expect(await p.tenantPolicy(ctx, "payments.refund")).toEqual({
      checkerRoles: null,
      dualCheckerAbove: 500,
      expiryHours: 12,
    });
    expect(await p.tenantPolicy(ctx, "org.setting.change")).toEqual({
      checkerRoles: null,
      dualCheckerAbove: null,
      expiryHours: null,
    });
  });

  it("PR-EQ-054: a setting that could not be read is an error, never the platform's rule", async () => {
    const down = Object.assign(new Error("no connection became free"), { code: "IPB-DB-003" });
    for (const key of ["mc.checker_roles", "mc.dual_checker_above", "mc.expiry_hours"]) {
      const p = settingsApprovalPolicy({
        get: async (_c, k) => {
          if (k.startsWith(key)) throw down;
          return null;
        },
      });
      await expect(p.tenantPolicy(ctx, "payments.refund")).rejects.toBe(down);
    }
    const p = settingsApprovalPolicy({ get: () => Promise.reject(down) });
    await expect(p.reminderHours(ctx)).rejects.toBe(down);
    await expect(p.bulkThreshold(ctx)).rejects.toBe(down);
  });

  it("PR-EQ-054: a value of another kind is refused too, and nothing set is the platform's rule", async () => {
    for (const v of ["ORG_OWNER", [1], {}, true]) {
      const p = settingsApprovalPolicy({ get: async () => v });
      await expect(p.tenantPolicy(ctx, "payments.refund")).rejects.toThrow(/not usable/);
    }
    const p = settingsApprovalPolicy({ get: async () => null });
    expect(await p.reminderHours(ctx)).toBe(24);
    expect(await p.bulkThreshold(ctx)).toBe(20);
  });
});
