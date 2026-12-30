// Attachable modules (Spec §11.1; Finbyx PR-FBX-43; R1-D-107): the lifecycle edges, the status of a
// licence on a day, and the module and legal-hold event schemas (§6.14, §6.16).
import { describe, expect, it } from "vitest";
import {
  AttachableModule,
  EntitlementChangeInput,
  MODULE_STATES,
  attachableParts,
  canMoveModule,
  entitlementInForceOn,
  entitlementStatusOn,
} from "./module-lifecycle.js";
import {
  LEGAL_HOLD_CHANGED_TYPE,
  LegalHoldChangedData,
  MODULE_ATTACHED_TYPE,
  MODULE_DETACHED_TYPE,
  ModuleAttachedData,
  ModuleDetachedData,
} from "./events/module-events.js";
import { ECOSYSTEM_TYPE_REGEX } from "./events/envelope.js";

describe("module lifecycle (Spec §11.1)", () => {
  it("has the Specification's states and moves only along its edges", () => {
    expect(MODULE_STATES).toEqual([
      "AVAILABLE",
      "LICENSED",
      "INSTALLED",
      "CONFIGURED",
      "CERTIFIED",
      "ENABLED",
      "READ_ONLY",
      "DETACHED",
    ]);
    expect(canMoveModule("CERTIFIED", "ENABLED")).toBe(true);
    expect(canMoveModule("ENABLED", "READ_ONLY")).toBe(true);
    expect(canMoveModule("READ_ONLY", "DETACHED")).toBe(true);
    expect(canMoveModule("INSTALLED", "ENABLED")).toBe(false);
    expect(canMoveModule("ENABLED", "DETACHED")).toBe(false);
    expect(canMoveModule("DETACHED", "ENABLED")).toBe(false);
  });

  it("reads a licence's status on a day from its latest version", () => {
    const g = { kind: "GRANT" as const, validFrom: "2026-11-01", validUntil: "2026-11-30" };
    expect(entitlementStatusOn(null, "2026-11-05")).toBe("NONE");
    // PR-UDF-177: a withdrawal counts from its day; one from before counts at once.
    const r = { kind: "REVOKE" as const, validFrom: "2026-11-20", validUntil: null };
    const from = { ...r, fromItsDay: true };
    expect(entitlementInForceOn([from, g], "2026-11-19")).toBe(g);
    expect(entitlementInForceOn([from, g], "2026-11-20")).toBe(from);
    expect(entitlementInForceOn([r, g], "2026-11-05")).toBe(r);
    expect(entitlementInForceOn([from], "2026-11-05")).toBeNull();
    expect(entitlementStatusOn(g, "2026-10-31")).toBe("NOT_YET");
    expect(entitlementStatusOn(g, "2026-11-01")).toBe("ACTIVE");
    expect(entitlementStatusOn(g, "2026-11-30")).toBe("ACTIVE");
    expect(entitlementStatusOn(g, "2026-12-01")).toBe("LAPSED");
    expect(entitlementStatusOn({ ...g, validUntil: null }, "2030-01-01")).toBe("ACTIVE");
    expect(
      entitlementStatusOn(
        { kind: "REVOKE", validFrom: "2026-11-02", validUntil: null },
        "2026-11-05",
      ),
    ).toBe("REVOKED");
  });

  it("validates a change and a registry entry", () => {
    const ok = {
      sku: "RECOVERY_CORE",
      kind: "GRANT",
      validFrom: "2026-11-01",
      reason: "signed order form",
    };
    expect(EntitlementChangeInput.safeParse(ok).success).toBe(true);
    expect(EntitlementChangeInput.safeParse({ ...ok, sku: "recovery" }).success).toBe(false);
    expect(EntitlementChangeInput.safeParse({ ...ok, validUntil: "2026-10-01" }).success).toBe(
      false,
    );
    expect(
      EntitlementChangeInput.safeParse({ ...ok, kind: "REVOKE", validUntil: "2026-12-01" }).success,
    ).toBe(false);
    const m = {
      id: "recovery.r1",
      version: "1.0.0",
      product: "FINBYX",
      requires: { modules: [], core: ["col", "lms"] },
      capabilities: ["mod.recovery.r1.cases"],
      eventsProduced: ["RecoveryCaseOpened", "LegalHoldChanged"],
      eventsConsumed: [],
      apis: ["/recovery-cases"],
      permissions: ["rec.case.open"],
      dataCategories: ["CONFIDENTIAL"],
      regulatoryRefs: ["RBI recovery directions"],
      retentionClass: "RECOVERY_CASE_FILE",
      licenceSku: "RECOVERY_CORE",
      uiSlots: ["recovery.cases"],
    };
    expect(AttachableModule.parse(m).migrations).toEqual([]);
    expect(AttachableModule.safeParse({ ...m, id: "R1" }).success).toBe(false);
  });

  describe("a module in parts (PR-UDF-1003)", () => {
    const part = (id: string, more: object = {}) => ({
      id,
      licenceSku: `RECOVERY_${id.toUpperCase()}`,
      capabilities: [`mod.udofin-recovery.${id}`],
      eventsProduced: [],
      eventsConsumed: [],
      apis: [`/${id}`],
      permissions: [],
      uiSlots: [],
      ...more,
    });
    const whole = {
      id: "recovery.udofin",
      version: "1.2.0",
      product: "UDOFIN",
      requires: { modules: [], core: ["loans"] },
      capabilities: [
        "mod.udofin-recovery.overdue",
        "mod.udofin-recovery.notices",
        "mod.udofin-recovery.reports",
      ],
      eventsProduced: ["PTPCaptured"],
      eventsConsumed: ["LegalNoticeIssued"],
      apis: ["/overdue", "/notices", "/reports"],
      permissions: [],
      dataCategories: ["CONFIDENTIAL"],
      regulatoryRefs: [],
      retentionClass: "RECOVERY_CASE_FILE",
      licenceSku: "RECOVERY_CORE",
      uiSlots: [],
      migrations: ["0001_recovery.sql"],
      parts: [
        part("overdue", { eventsProduced: ["PTPCaptured"] }),
        part("notices", { eventsConsumed: ["LegalNoticeIssued"], requires: ["overdue"] }),
      ],
    } as const;
    const why = (over: object) => {
      const r = AttachableModule.safeParse({ ...whole, ...over });
      return r.success ? "taken" : r.error.issues.map((i) => i.message).join("; ");
    };

    it("gives each part an id, a licence and a manifest of its own", () => {
      const all = attachableParts(AttachableModule.parse(whole));
      expect(all.map((m) => [m.id, m.licenceSku, m.capabilities, m.requires.modules])).toEqual([
        ["recovery.udofin", "RECOVERY_CORE", ["mod.udofin-recovery.reports"], []],
        ["recovery.udofin_overdue", "RECOVERY_OVERDUE", ["mod.udofin-recovery.overdue"], []],
        [
          "recovery.udofin_notices",
          "RECOVERY_NOTICES",
          ["mod.udofin-recovery.notices"],
          ["recovery.udofin_overdue"],
        ],
      ]);
      expect(all.map((m) => m.apis)).toEqual([["/reports"], ["/overdue"], ["/notices"]]);
      for (const m of all) {
        expect(AttachableModule.parse(m)).toEqual(m);
        expect(m).toMatchObject({ migrations: ["0001_recovery.sql"], version: "1.2.0" });
        expect(
          ModuleAttachedData.safeParse({
            module_id: m.id,
            version: m.version,
            capabilities: m.capabilities,
            sku: m.licenceSku,
            entitlement_id: "lic_1",
            entitlement_version: 1,
            approvers: ["usr_1"],
          }).success,
        ).toBe(true);
      }
    });

    it("leaves no entry for the module when the parts hold everything, and one without parts", () => {
      const { parts, ...rest } = AttachableModule.parse(whole);
      const only = AttachableModule.parse({
        ...rest,
        capabilities: rest.capabilities.slice(0, 2),
        parts,
      });
      expect(attachableParts(only).map((m) => m.id)).toEqual([
        "recovery.udofin_overdue",
        "recovery.udofin_notices",
      ]);
      expect(attachableParts(rest)).toEqual([rest]);
    });

    it("refuses parts that do not fit the module or each other", () => {
      expect(why({ parts: [part("overdue"), part("overdue")] })).toMatch(/twice/);
      expect(why({ parts: [part("other")] })).toMatch(/has no mod.udofin-recovery.other/);
      const both = part("notices", { capabilities: ["mod.udofin-recovery.overdue"] });
      expect(why({ parts: [part("overdue"), both] })).toMatch(/in two parts/);
      const sku = { licenceSku: "RECOVERY_OVERDUE" };
      expect(why({ parts: [part("overdue"), part("notices", sku)] })).toMatch(/two parts have/);
      expect(why({ parts: [part("overdue", { licenceSku: "RECOVERY_CORE" })] })).toMatch(
        /licence of the module/,
      );
      expect(why({ parts: [part("overdue", { requires: ["reports"] })] })).toMatch(/no part/);
      const ring = [
        part("overdue", { requires: ["notices"] }),
        part("notices", { requires: ["overdue"] }),
      ];
      expect(why({ parts: ring })).toMatch(/needs itself/);
      for (const key of ["mod.", "mod.udofin--x", "mod.-x", "mod.x-", "MOD.x"])
        expect(AttachableModule.safeParse({ ...whole, capabilities: [key] }).success).toBe(false);
    });
  });
});

describe("module and legal-hold events (Spec §6.14, §6.16)", () => {
  it("are ecosystem types with the Specification's fields", () => {
    for (const t of [MODULE_ATTACHED_TYPE, MODULE_DETACHED_TYPE, LEGAL_HOLD_CHANGED_TYPE])
      expect(ECOSYSTEM_TYPE_REGEX.test(t), t).toBe(true);
    const ent = { entitlement_id: "lic_01J9ZC9Q2K7M8N3P4R5S6T7V8W", entitlement_version: 1 };
    expect(
      ModuleAttachedData.safeParse({
        module_id: "recovery.r1",
        version: "1.0.0",
        capabilities: ["mod.recovery.r1.cases"],
        sku: "RECOVERY_CORE",
        ...ent,
        approvers: ["usr_sec"],
      }).success,
    ).toBe(true);
    expect(
      ModuleDetachedData.safeParse({
        module_id: "recovery.r1",
        mode: "READ_ONLY",
        detached_at: "2026-11-05T10:00:00Z",
        export_pack_sha256: null,
        records_on_hold: 12,
        ...ent,
      }).success,
    ).toBe(true);
    expect(
      ModuleDetachedData.safeParse({ module_id: "recovery.r1", mode: "DELETED" }).success,
    ).toBe(false);
    expect(
      LegalHoldChangedData.safeParse({
        hold_id: "hld_1",
        version: 1,
        state: "APPLIED",
        scope: { kind: "LOAN", ref: "loan_1" },
        reason: "suit filed",
        start: "2026-11-05",
        end: null,
      }).success,
    ).toBe(true);
    expect(
      LegalHoldChangedData.safeParse({
        hold_id: "hld_1",
        version: 1,
        state: "APPLIED",
        scope: { kind: "ACCOUNT", ref: "x" },
        reason: "suit filed",
        start: "2026-11-05",
        end: null,
      }).success,
    ).toBe(false);
  });
});
