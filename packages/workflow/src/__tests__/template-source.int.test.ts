// @IPB-02-AT-.. maker-checker: which filed template and which approval of its text a document came
// from (Udofin PR-UDF-095; batch 5 plan (b); R1-D-449), on PostgreSQL with every platform migration
// applied. A policy naming an approval that is pending, rejected or for another template or version
// is refused at issue; an issue carries the policy's source, written once. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import {
  FakeDocgen,
  MemoryStorage,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { DocumentIssuer, type TemplateApprovalRecord } from "../documents.js";

let db: TestDatabase;
let storage: MemoryStorage;
let docgen: FakeDocgen;

const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const maker = ctx("usr_maker", ["ORG_ADMIN"]);
const later = () => new Date(Date.now() + 8 * 365 * 24 * 3_600_000);
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );

const APPROVALS: Record<string, TemplateApprovalRecord> = {
  apr_ok: { state: "approved", code: "RBC-A21", version: "3" },
  apr_pending: { state: "pending", code: "RBC-A21", version: "3" },
  apr_rejected: { state: "rejected", code: "RBC-A21", version: "3" },
  apr_other_code: { state: "approved", code: "RBC-A03", version: "3" },
  apr_other_version: { state: "approved", code: "RBC-A21", version: "2" },
};
const seen: Array<{ tenant: string; id: string }> = [];
const issuerWith = () =>
  new DocumentIssuer({
    kernel: db.kernel,
    audit: db.audit,
    docgen,
    storage,
    templateApproval: async (c, id) => {
      seen.push({ tenant: c.tenantId, id });
      return APPROVALS[id] ?? null;
    },
  });
const notice = {
  templateId: "decline_letter",
  data: { applicant: "Synthetic Applicant 9K2M" },
  format: "pdf" as const,
  outputPrefix: "tenant/tnt_a/letters",
  retainUntil: later(),
};

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A') on conflict do nothing",
  );
  storage = new MemoryStorage();
  const pdf = (doc: unknown) =>
    new TextEncoder().encode(`%PDF-1.4\n% synthetic\n${JSON.stringify(doc)}\n%%EOF\n`);
  docgen = new FakeDocgen([{ templateId: "decline_letter", version: "7", formats: ["pdf"] }], {
    storage,
    renderers: { pdf },
  });
});
afterAll(async () => db?.end());

describe("@IPB-02-AT-.. the template source of an issued document (PR-UDF-095)", () => {
  it("records the policy's template code, version and approval on the issue and the ledger", async () => {
    const issuer = issuerWith().registerTemplate("decline_letter", {
      signing: "none",
      template: { code: "RBC-A21", version: "3", approvalId: "apr_ok" },
    });
    const issue = await issuer.issue(maker, notice);
    expect(issue).toMatchObject({
      templateId: "decline_letter",
      templateVersion: "7",
      templateCode: "RBC-A21",
      templateSourceVersion: "3",
      templateApprovalId: "apr_ok",
    });
    expect(seen.at(-1)).toEqual({ tenant: "tnt_a", id: "apr_ok" });
    expect(await issuer.get(maker, issue.id)).toMatchObject({ templateApprovalId: "apr_ok" });
    // The ledger entry was written in the same transaction as the row.
    const { rows } = await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [issue.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["workflow.document_issue.issue"]);
  });

  it("refuses an approval that is pending, rejected, unknown, or for another code or version", async () => {
    for (const approvalId of [
      "apr_pending",
      "apr_rejected",
      "apr_unknown",
      "apr_other_code",
      "apr_other_version",
    ]) {
      const issuer = issuerWith().registerTemplate("decline_letter", {
        signing: "none",
        template: { code: "RBC-A21", version: "3", approvalId },
      });
      expect(await refusal(issuer.issue(maker, notice)), approvalId).toBe("template_unapproved");
    }
    const { rows } = await db.admin.query<{ n: string }>(
      "select count(*) as n from workflow.document_issue where template_approval_id <> 'apr_ok'",
    );
    expect(rows[0]!.n).toBe("0");
  });

  it("keeps older issues without a source, and refuses a source without a reader", async () => {
    const plain = new DocumentIssuer({ kernel: db.kernel, audit: db.audit, docgen, storage });
    const issue = await plain
      .registerTemplate("decline_letter", { signing: "none" })
      .issue(maker, notice);
    expect(issue).toMatchObject({
      templateCode: null,
      templateSourceVersion: null,
      templateApprovalId: null,
    });
    expect(() =>
      plain.registerTemplate("decline_letter", {
        signing: "none",
        template: { code: "RBC-A21", version: "3", approvalId: "apr_ok" },
      }),
    ).toThrow(RangeError);
    expect(() =>
      issuerWith().registerTemplate("decline_letter", {
        signing: "none",
        template: { code: "", version: "3", approvalId: "apr_ok" },
      }),
    ).toThrow(RangeError);
  });

  it("refuses a later change of the source (written once) and a partial source", async () => {
    const issue = await issuerWith()
      .registerTemplate("decline_letter", {
        signing: "none",
        template: { code: "RBC-A21", version: "3", approvalId: "apr_ok" },
      })
      .issue(maker, notice);
    await expect(
      db.admin.query(
        "update workflow.document_issue set template_approval_id = 'apr_other' where id = $1",
        [issue.id],
      ),
    ).rejects.toThrow(/written once/);
    await expect(
      db.admin.query(
        "update workflow.document_issue set state = 'reviewed', reviewed_by = 'usr_x' where id = $1",
        [issue.id],
      ),
    ).resolves.toBeDefined();
    const plain = await new DocumentIssuer({ kernel: db.kernel, audit: db.audit, docgen, storage })
      .registerTemplate("decline_letter", { signing: "none" })
      .issue(maker, notice);
    await expect(
      db.admin.query("update workflow.document_issue set template_code = 'RBC-A21' where id = $1", [
        plain.id,
      ]),
    ).rejects.toThrow();
  });
});
