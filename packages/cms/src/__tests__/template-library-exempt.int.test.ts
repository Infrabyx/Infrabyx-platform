// An exempt template (owner answer #230, R1-D-339). The platform's list is empty, so this test
// replaces it with one code to show what the owner's mark does: the filled copies of that template
// need no approval by default, and the exemption can still be waived (approval required).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { releaseUpload } from "@infrabyx/connectors/upload";
import { newId, sha256Hex } from "@infrabyx/crypto";
import type { MediaPort } from "@infrabyx/contracts/ports";
import {
  DOCX,
  MemoryStorage,
  platformContext,
  startPostgres,
  uploadCorpus,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";

vi.mock("../template-exemptions.js", () => ({
  TEMPLATE_APPROVAL_EXEMPT: Object.freeze(["ABAC-A02"]),
}));
const { TemplateLibrary, templateApprovalExempt } = await import("../template-library.js");

const ROOT = new URL("../../../../docs/regulatory-templates/", import.meta.url);
const FILE =
  "Templates/Corporate Law Policies/Prevention of Corruption Act, 1988/Annexures/ABAC-A01 Gifts, Hospitality and Third-Party Due Diligence Forms.docx";
const filed = new Uint8Array(readFileSync(new URL(FILE, ROOT)));
const key = (tenant: string) => `tenant/${tenant}/library/${newId("ltv").slice(4)}.docx`;
const V = key("tnt_platform");

let db: TestDatabase;
let lib: InstanceType<typeof TemplateLibrary>;
const editor = platformContext(["PLT_CONTENT_EDITOR"], "tnt_platform", "usr_editor");
const maker = withTenant("tnt_a", ["ORG_ADMIN"], { principal: { id: "usr_officer" } });
const release = (bytes: Uint8Array) =>
  releaseUpload(
    {
      bytes,
      declaredType: DOCX,
      scan: {
        verdict: "CLEAN",
        file: { storageKey: "tenant/tnt_a/quarantine/filled", sha256: sha256Hex(bytes) },
      },
    },
    { name: "library.filled", accept: [DOCX], maxBytes: 5 * 1024 * 1024 },
    { media: {} as MediaPort },
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A') on conflict do nothing",
  );
  const storage = new MemoryStorage();
  await storage.put(V, filed, {
    bucketClass: "GENERAL",
    contentType: DOCX,
    sha256: sha256Hex(filed),
  });
  // No approvals engine: an exempt template's copies never need one.
  lib = new TemplateLibrary({ kernel: db.kernel, audit: db.audit, storage });
});
afterAll(async () => db?.end());

describe("an exempt template (#230)", () => {
  it("needs no approval by default, and may still require it", async () => {
    expect(templateApprovalExempt("ABAC-A02")).toBe(true);
    expect(templateApprovalExempt("ABAC-A01")).toBe(false);
    const base = { title: "Exempt", storageKey: V, sha256: sha256Hex(filed), contentType: DOCX };
    const v = await lib.publish(editor, "ABAC-A02", { ...base, version: "1.0.0" });
    expect(v.approvalRequired).toBe(false);
    const s = await lib.submit(maker, "ABAC-A02", {
      version: "1.0.0",
      release: await release(uploadCorpus.cleanDocx().bytes),
      storageKey: key("tnt_a"),
    });
    expect(s).toMatchObject({ state: "accepted", approvalId: null });
    const v2 = await lib.publish(editor, "ABAC-A02", {
      ...base,
      version: "1.1.0",
      approvalRequired: true,
    });
    expect(v2.approvalRequired).toBe(true);
    // A template that is not exempt is still refused, and needs the approvals engine.
    await expect(
      lib.publish(editor, "ABAC-A01", { ...base, version: "1.0.0", approvalRequired: false }),
    ).rejects.toMatchObject({ reason: "approval_exemption_refused" });
  });
});
