// A tenant's legal entities (PR-EQ-049): added and renamed by a named owner or administrator of the
// tenant, with the ledger entry in the same transaction, and never across tenants.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { PgKernel } from "./kernel.js";
import { LegalEntities, legalEntityName } from "./legal-entities.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  readonly entries: AuditEntryInput[] = [];
  fail = false;
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    if (this.fail) throw new Error("ledger down");
    this.entries.push(e);
    tx.markAudited();
    return { id: "led_x" };
  }
}

let db: TestDb;
let kernel: PgKernel;
let entities: LegalEntities;
const audit = new RecordingAudit();
const user = (roles: string[], tenantId = "tnt_a"): KernelContext => ({
  tenantId,
  principal: { id: newId("usr"), type: "user", roles },
});
const owner = user(["ORG_OWNER"]);
const names = async (tenantId = "tnt_a") =>
  (
    await db.admin.query<{ name: string }>(
      "select name from tenancy.legal_entity where tenant_id = $1 order by created_at, id",
      [tenantId],
    )
  ).rows.map((r) => r.name);

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
  entities = new LegalEntities({ kernel, audit });
});
afterAll(async () => {
  await db?.end();
});

describe("LegalEntities", () => {
  it("adds and renames an entity, each with its ledger entry", async () => {
    audit.entries.length = 0;
    const made = await entities.create(owner, { name: "  Example Finance Ltd " });
    expect(made).toMatchObject({ name: "Example Finance Ltd" });
    const renamed = await entities.rename(user(["ORG_ADMIN"]), made.id, {
      name: "Example Capital",
    });
    expect(renamed).toEqual({ ...made, name: "Example Capital" });
    expect(await entities.list(user(["VIEWER"]))).toEqual([renamed]);
    expect(audit.entries).toEqual([
      {
        action: "tenancy.legal_entity.create",
        resourceType: "legal_entity",
        resourceId: made.id,
        before: null,
        after: { name: "Example Finance Ltd" },
      },
      {
        action: "tenancy.legal_entity.rename",
        resourceType: "legal_entity",
        resourceId: made.id,
        before: { name: "Example Finance Ltd" },
        after: { name: "Example Capital" },
      },
    ]);
    await expect(entities.rename(owner, made.id, { name: "Example Capital" })).rejects.toThrow(
      /already has that name/,
    );
  });

  it("keeps nothing when the ledger or the caller's own work fails", async () => {
    const before = await names();
    audit.fail = true;
    await expect(entities.create(owner, { name: "Lost One" })).rejects.toThrow("ledger down");
    audit.fail = false;
    await expect(
      kernel.mutate(owner, async (tx) => {
        await entities.createIn(tx, { name: "Lost Two" });
        throw new Error("the product's record failed");
      }),
    ).rejects.toThrow("the product's record failed");
    expect(await names()).toEqual(before);
  });

  it("refuses another role, a service, the platform and another tenant's entity", async () => {
    const [mine] = await entities.list(owner);
    const change = (ctx: KernelContext) => entities.rename(ctx, mine!.id, { name: "Taken" });
    await expect(change(user(["VIEWER"]))).rejects.toMatchObject({ code: "IPB-UX-011" });
    await expect(
      change({
        tenantId: "tnt_a",
        principal: { id: "svc_x", type: "service", roles: ["ORG_OWNER"] },
      }),
    ).rejects.toMatchObject({ code: "IPB-SEC-005" });
    await expect(change({ ...owner, scope: "platform" })).rejects.toMatchObject({
      code: "IPB-SEC-005",
    });
    // The check also holds in a transaction the caller opened.
    await expect(
      kernel.mutate(user(["VIEWER"]), (tx) => entities.createIn(tx, { name: "Taken" })),
    ).rejects.toMatchObject({ code: "IPB-UX-011" });
    await expect(change(user(["ORG_OWNER"], "tnt_b"))).rejects.toMatchObject({ status: 404 });
    await expect(entities.rename(owner, "ent_1", { name: "Taken" })).rejects.toMatchObject({
      status: 404,
    });
    expect(await entities.list(user(["ORG_OWNER"], "tnt_b"))).toEqual([]);
    expect(await names()).not.toContain("Taken");
  });

  it("does not rename an entity that was removed", async () => {
    const gone = await entities.create(owner, { name: "Gone Ltd" });
    await db.admin.query("update tenancy.legal_entity set deleted_at = now() where id = $1", [
      gone.id,
    ]);
    await expect(entities.rename(owner, gone.id, { name: "Back" })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("takes one line of plain text as a name", () => {
    expect(legalEntityName(" A&B (India) Ltd ")).toBe("A&B (India) Ltd");
    for (const bad of ["", " A ", "x".repeat(201), "A\nB", "A\u202eB", "A\u2028B"])
      expect(() => legalEntityName(bad)).toThrow(RangeError);
  });
});
