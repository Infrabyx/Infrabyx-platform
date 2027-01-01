// The register of models in a database where no seed ran, as in production (Hub PR-OH-61;
// R1-D-834): the platform's own line first, then two named people of the product's staff.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId } from "@infrabyx/crypto";
import { ApprovalsEngine, contextFromClaims, PgOutbox, TenantBootstrap } from "@infrabyx/tenancy";
import { platformContext, startPostgres, type TestDatabase } from "@infrabyx/testing";
import { ModelRegistry } from "../registry.js";

let db: TestDatabase;
let registry: ModelRegistry;
let approvals: ApprovalsEngine;
let modelId: string;
const service = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "svc_start");
/** A person who signs in to the platform tenant of their own product. */
const now = Math.floor(Date.now() / 1000);
const person = (sub: string, role: string) =>
  contextFromClaims(
    { sub, tid: "tnt_platform", typ: "user", roles: [role], iat: now, exp: now + 600 },
    {
      scope: "platform",
    },
  );
const OWNER = newId("usr");
const OFFICER = newId("usr");
const owner = person(OWNER, "PLT_SUPER_ADMIN");
const officer = person(OFFICER, "PLT_SECURITY_OFFICER");

beforeAll(async () => {
  db = await startPostgres();
  approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "OH" });
  registry = new ModelRegistry({
    kernel: db.kernel,
    audit: db.audit,
    product: "OH",
    outbox: new PgOutbox(),
    approvals,
    cacheSeconds: 0,
  });
  const m = await registry.addCandidate(service, {
    adapterKey: "bedrock_claude_in",
    providerModelName: "amazon.titan-embed-test",
    capabilities: ["embed"],
    embeddingDims: 256,
    residency: "IN",
    retentionPolicy: "ZERO",
    notes: "[VERIFY] test fixture",
  });
  modelId = m.modelId;
  await registry.transition(service, modelId, "EVALUATING", { reason: "eval" });
  await registry.recordEvidence(service, modelId, {
    retentionEvidenceUrl: "https://example.org/retention",
    trainingOptOut: true,
    trainingEvidenceUrl: "https://example.org/training",
    evalScores: { recall: 1 },
  });
});
afterAll(async () => {
  await db?.end();
});

describe("R1-D-834 a model is promoted without seeds (PR-OH-61)", () => {
  it("cannot be asked for while the platform has no line", async () => {
    await expect(registry.requestPromotion(owner, modelId)).rejects.toThrow(/foreign key/);
  });

  it("is asked for by the owner in their own name, and approved by another person", async () => {
    await new TenantBootstrap({
      kernel: db.kernel,
      audit: db.audit,
      appEnv: "prod",
    }).ensurePlatform(service);
    for (const p of [owner, officer]) {
      await db.admin.query(
        "insert into tenancy.user (id, idp_subject, type, status) values ($1, $1, 'user', 'active')",
        [p.principal.id],
      );
      await db.admin.query(
        "insert into tenancy.membership (tenant_id, user_id, roles) values ('tnt_platform', $1, $2)",
        [p.principal.id, p.principal.roles],
      );
    }
    const { approvalId } = await registry.requestPromotion(owner, modelId);
    const asked = await db.admin.query(
      "select maker_id from tenancy.approval_request where id = $1",
      [approvalId],
    );
    expect(asked.rows[0]).toEqual({ maker_id: OWNER });
    await expect(approvals.decide(owner, approvalId, "approve")).rejects.toThrow();
    await approvals.decide(officer, approvalId, "approve");
    await db.admin.query(
      "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
      [approvalId],
    );
    await approvals.execute(officer, approvalId);
    expect((await registry.get(service, modelId)).state).toBe("APPROVED");
  });
});
