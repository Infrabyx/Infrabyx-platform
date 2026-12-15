// A product role as an approval's checker role (Finbyx PR-FBX-945; R1-D-463, R1-D-468): it never
// lets the maker check their own request (IPB-02-06) or an agent check (IPB-02-10), and with the
// catalogue on the kernel it counts only together with its floor ORG_* role.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { defineProductRoles } from "@infrabyx/contracts/roles";
import { LocalKms, localTenantKeyId, newId } from "@infrabyx/crypto";
import { ApprovalsEngine } from "./approvals/index.js";
import { FieldCrypto } from "./field-crypto.js";
import { PgKernel } from "./kernel.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

class RecordingAudit implements AuditSink {
  async record(tx: Tx, _e: AuditEntryInput): Promise<{ id: string }> {
    tx.markAudited();
    return { id: "led_x" };
  }
}

const FBX = defineProductRoles("FBX", {
  FBX_COLLATERAL: {
    label: "Collateral team",
    workspaces: ["collateral-legal"],
    floor: "ORG_MAKER",
  },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});
const ACTION = "fbx.property.policy_check";

let db: TestDb;
let kernel: PgKernel;
let engine: ApprovalsEngine;
let tenantId: string;

const user = (id: string, roles: string[]): KernelContext => ({
  tenantId,
  principal: { id, type: "user", roles },
});
const agent = (id: string, roles: string[]): KernelContext => ({
  tenantId,
  principal: { id, type: "agent", roles: ["AGT_VIDHI", ...roles] },
});
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: Error & { code?: string }) => e.code ?? e.name,
  );
const raise = (maker: KernelContext) =>
  kernel
    .mutate(
      maker,
      (tx) =>
        engine.request(tx, {
          action: ACTION,
          riskClass: "R2",
          payload: { property: "prp-1" },
          summary: "policy check",
        }),
      { action: "fbx.request" },
    )
    .then((r) => r.id);

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool, productRoles: FBX });
  engine = new ApprovalsEngine({
    kernel,
    audit: new RecordingAudit(),
    product: "FBX",
    fieldCrypto: new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId }),
  });
  engine.register(ACTION, { checkerRoles: ["FBX_CREDIT_HEAD"] });
  tenantId = "tnt_prodroles";
  await db.admin.query("insert into tenancy.tenant (id, product, name) values ($1, 'FBX', $1)", [
    tenantId,
  ]);
});
afterAll(async () => db?.end());

describe("@IPB-02-06 @IPB-02-10 a product checker role (R1-D-468)", () => {
  it("lets a different person holding the role and its floor approve", async () => {
    const id = await raise(user(newId("usr"), ["ORG_MAKER", "FBX_COLLATERAL"]));
    const checker = user(newId("usr"), ["ORG_CHECKER", "FBX_CREDIT_HEAD"]);
    expect((await engine.decide(checker, id, "approve")).state).toBe("approved");
  });

  it("never lets the maker check their own request, whatever product role they hold", async () => {
    const makerId = newId("usr");
    const both = ["ORG_MAKER", "ORG_CHECKER", "FBX_COLLATERAL", "FBX_CREDIT_HEAD"];
    const id = await raise(user(makerId, both));
    expect(await codeOf(engine.decide(user(makerId, both), id, "approve"))).toBe("IPB-SEC-007");
  });

  it("never lets an agent check, even holding the role and its floor", async () => {
    const id = await raise(user(newId("usr"), ["ORG_MAKER", "FBX_COLLATERAL"]));
    const a = agent(newId("usr"), ["ORG_CHECKER", "FBX_CREDIT_HEAD"]);
    expect(await codeOf(engine.decide(a, id, "approve"))).toBe("IPB-SEC-004");
  });

  it("refuses the role without its floor, before the request is read", async () => {
    const id = await raise(user(newId("usr"), ["ORG_MAKER", "FBX_COLLATERAL"]));
    expect(
      await codeOf(
        engine.decide(user(newId("usr"), ["ORG_MAKER", "FBX_CREDIT_HEAD"]), id, "approve"),
      ),
    ).toBe("IPB-UX-011");
    // The floor alone is not the product's checker role.
    expect(await codeOf(engine.decide(user(newId("usr"), ["ORG_CHECKER"]), id, "approve"))).toBe(
      "IPB-UX-011",
    );
  });

  it("refuses a maker holding a product role without its floor", async () => {
    expect(await codeOf(raise(user(newId("usr"), ["ORG_MEMBER", "FBX_COLLATERAL"])))).toBe(
      "IPB-UX-011",
    );
  });
});
