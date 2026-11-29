// The template library on PostgreSQL with every platform migration applied (regulatory templates
// item (f); plan §6e; R1-D-334). The template is ABAC-A01 (Gifts, Hospitality and Third-Party Due
// Diligence Forms), the filed .docx at its filed SHA-256; the filled copies are synthetic and pass
// the real upload pipeline (`releaseUpload`, a CLEAN scan of exactly their bytes). Every template
// needs approval of its filled copies unless the owner marks it exempt (#230, R1-D-339); none is.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type {
  MediaPort,
  ScanProof,
  UploadRelease,
  UploadRouteInput,
} from "@infrabyx/contracts/ports";
import { releaseUpload } from "@infrabyx/connectors/upload";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { ApprovalsEngine, FieldCrypto } from "@infrabyx/tenancy";
import { localTenantKeyId } from "@infrabyx/crypto";
import {
  DOCX,
  MemoryStorage,
  fakeKms,
  platformContext,
  startPostgres,
  uploadCorpus,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  TEMPLATE_APPROVAL_EXEMPT,
  TEMPLATE_DOWNLOAD_TTL_SECONDS,
  TEMPLATE_SUBMISSION_ACTION,
  TemplateLibrary,
} from "../template-library.js";

const ROOT = new URL("../../../../docs/regulatory-templates/", import.meta.url);
const FILE =
  "Templates/Corporate Law Policies/Prevention of Corruption Act, 1988/Annexures/ABAC-A01 Gifts, Hospitality and Third-Party Due Diligence Forms.docx";
const filed = new Uint8Array(readFileSync(new URL(FILE, ROOT)));
const filedSha = readFileSync(new URL("SHA256SUMS", ROOT), "utf8")
  .split("\n")
  .find((l) => l.endsWith(`./${FILE}`))!
  .split(/\s+/)[0]!;

/** A storage key as IPB-01-27 has it: tenant/<tenant>/<module>/<ULID>.docx. */
const key = (tenant: string) => `tenant/${tenant}/library/${newId("ltv").slice(4)}.docx`;
const V1 = key("tnt_platform");
const V11 = key("tnt_platform");

let db: TestDatabase;
let storage: MemoryStorage;
let approvals: ApprovalsEngine;
let lib: TemplateLibrary;
const editor = platformContext(["PLT_CONTENT_EDITOR"], "tnt_platform", "usr_editor");
const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const maker = ctx("usr_officer", ["ORG_ADMIN"]);
const checker = ctx("usr_cco", ["ORG_CHECKER"]);
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );

const route: UploadRouteInput = {
  name: "library.filled",
  accept: [DOCX],
  maxBytes: 5 * 1024 * 1024,
};
const clean = (bytes: Uint8Array): ScanProof => ({
  verdict: "CLEAN",
  file: { storageKey: "tenant/tnt_a/quarantine/filled", sha256: sha256Hex(bytes) },
});
/** The media port is only for images; a DOCX never reaches it. */
const media = {} as MediaPort;
const release = (bytes: Uint8Array): Promise<UploadRelease> =>
  releaseUpload({ bytes, declaredType: DOCX, scan: clean(bytes) }, route, { media });

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A'), ('tnt_b', 'LDC', 'B') on conflict do nothing",
  );
  storage = new MemoryStorage();
  await storage.put(V1, filed, {
    bucketClass: "GENERAL",
    contentType: DOCX,
    sha256: filedSha,
  });
  approvals = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    product: "LDC",
    fieldCrypto: new FieldCrypto({ kms: fakeKms(), keyIdFor: localTenantKeyId }),
  });
  lib = new TemplateLibrary({ kernel: db.kernel, audit: db.audit, storage, approvals });
  approvals.register(
    TEMPLATE_SUBMISSION_ACTION,
    lib.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }),
  );
});
afterAll(async () => db?.end());

describe("the template library (item (f)): ABAC-A01", () => {
  it("publishes the filed file at its filed SHA-256, and refuses a wrong one", async () => {
    expect(sha256Hex(filed)).toBe(filedSha);
    expect(
      await refusal(
        lib.publish(editor, "ABAC-A01", {
          title: "Gifts, Hospitality and Third-Party Due Diligence Forms",
          version: "1.0.0",
          storageKey: V1,
          sha256: "0".repeat(64),
          contentType: DOCX,
        }),
      ),
    ).toBe("hash_mismatch");
    const v = await lib.publish(editor, "ABAC-A01", {
      title: "Gifts, Hospitality and Third-Party Due Diligence Forms",
      version: "1.0.0",
      storageKey: V1,
      sha256: filedSha,
      contentType: DOCX,
    });
    expect(v).toMatchObject({
      version: "1.0.0",
      sha256: filedSha,
      current: true,
      approvalRequired: true,
    });
    // A tenant cannot publish (the platform context only).
    expect(
      await refusal(
        lib.publish(maker, "ABAC-A01", {
          title: "x",
          version: "9.9.9",
          storageKey: V1,
          sha256: filedSha,
          contentType: DOCX,
        }),
      ),
    ).not.toBeNull();
    expect((await lib.versions(maker, "ABAC-A01")).map((x) => x.version)).toEqual(["1.0.0"]);
  });

  it("refuses to publish a template without approval unless the owner marked it exempt (#230)", async () => {
    expect(TEMPLATE_APPROVAL_EXEMPT).toEqual([]);
    expect(Object.isFrozen(TEMPLATE_APPROVAL_EXEMPT)).toBe(true);
    expect(
      await refusal(
        lib.publish(editor, "ABAC-A01", {
          title: "Gifts, Hospitality and Third-Party Due Diligence Forms",
          version: "1.0.1",
          storageKey: V1,
          sha256: filedSha,
          contentType: DOCX,
          approvalRequired: false,
        }),
      ),
    ).toBe("approval_exemption_refused");
    expect(
      await refusal(
        lib.publish(editor, "ABAC-A01", {
          title: "Gifts, Hospitality and Third-Party Due Diligence Forms",
          version: "1.0.1",
          storageKey: V1,
          sha256: filedSha,
          contentType: DOCX,
          approvalRequired: "no" as unknown as boolean,
        }),
      ),
    ).toBe("template_invalid");
    expect((await lib.versions(maker, "ABAC-A01")).map((x) => x.version)).toEqual(["1.0.0"]);
  });

  it("downloads as a short-lived attachment URL with its SHA-256", async () => {
    const d = await lib.download(maker, "ABAC-A01");
    expect(d).toMatchObject({ version: "1.0.0", sha256: filedSha, expiresInSeconds: 300 });
    expect(typeof d.url).toBe("string");
    expect((await lib.download(maker, "ABAC-A01", { ttlSeconds: 9000 })).expiresInSeconds).toBe(
      TEMPLATE_DOWNLOAD_TTL_SECONDS,
    );
    expect(await refusal(lib.download(maker, "ABAC-A99"))).toBe("template_unknown");
  });

  it("takes a filled copy the upload pipeline released, linked to the version; refuses the rest", async () => {
    const filled = uploadCorpus.cleanDocx().bytes;
    const r = await release(filled);
    expect(r.released).toBe(true);
    const s = await lib.submit(maker, "ABAC-A01", {
      version: "1.0.0",
      release: r,
      storageKey: key("tnt_a"),
      subjectRef: "vendor_synthetic_01",
    });
    expect(s).toMatchObject({
      state: "pending",
      stale: false,
      version: "1.0.0",
      templateId: (await lib.current(maker, "ABAC-A01")).id,
    });
    expect(s.uploadSteps).toContain("office_checked");
    expect(sha256Hex((await storage.get(s.storageKey)).body)).toBe(s.sha256);
    // A macro document is refused by the pipeline, and so by the library.
    const macro = await release(uploadCorpus.docxWithMacro().bytes);
    expect(macro.released).toBe(false);
    expect(
      await refusal(
        lib.submit(maker, "ABAC-A01", {
          version: "1.0.0",
          release: macro,
          storageKey: key("tnt_a"),
        }),
      ),
    ).toBe("upload_refused");
    // Bytes other than the ones released, and a key outside the tenant's prefix.
    if (r.released) {
      const swapped = { ...r, record: { ...r.record, bytes: new Uint8Array([1, 2, 3]) } };
      expect(
        await refusal(
          lib.submit(maker, "ABAC-A01", {
            version: "1.0.0",
            release: swapped,
            storageKey: key("tnt_a"),
          }),
        ),
      ).toBe("hash_mismatch");
    }
    expect(
      await refusal(
        lib.submit(maker, "ABAC-A01", {
          version: "1.0.0",
          release: r,
          storageKey: key("tnt_b"),
        }),
      ),
    ).toBe("storage_key_invalid");
  });

  it("flags a filled copy of a version that is no longer current", async () => {
    await storage.put(V11, filed, {
      bucketClass: "GENERAL",
      contentType: DOCX,
      sha256: filedSha,
    });
    await lib.publish(editor, "ABAC-A01", {
      title: "Gifts, Hospitality and Third-Party Due Diligence Forms",
      version: "1.1.0",
      storageKey: V11,
      sha256: filedSha,
      contentType: DOCX,
      approvalRequired: true,
    });
    expect((await lib.versions(maker, "ABAC-A01")).map((x) => `${x.version}:${x.current}`)).toEqual(
      ["1.1.0:true", "1.0.0:false"],
    );
    const s = await lib.submit(maker, "ABAC-A01", {
      version: "1.0.0",
      release: await release(uploadCorpus.cleanDocx().bytes),
      storageKey: key("tnt_a"),
    });
    expect(s).toMatchObject({ stale: true, state: "pending" });
    // A version never changes.
    await expect(
      db.admin.query(
        "update cms.library_template_version set sha256 = $1 where version = '1.0.0'",
        ["1".repeat(64)],
      ),
    ).rejects.toThrow(/immutable/);
  });

  it("where the template needs approval: pending, the maker cannot approve, a checker can", async () => {
    const s = await lib.submit(maker, "ABAC-A01", {
      version: "1.1.0",
      release: await release(uploadCorpus.cleanDocx().bytes),
      storageKey: key("tnt_a"),
      riskClass: "R2",
    });
    expect(s).toMatchObject({ state: "pending", stale: false });
    expect(await refusal(approvals.decide(maker, s.approvalId!, "approve"))).toBe("IPB-SEC-007");
    await approvals.decide(checker, s.approvalId!, "approve");
    expect((await lib.submission(maker, s.id)).state).toBe("approved");
    const s2 = await lib.submit(maker, "ABAC-A01", {
      version: "1.1.0",
      release: await release(uploadCorpus.cleanDocx().bytes),
      storageKey: key("tnt_a"),
    });
    await approvals.decide(checker, s2.approvalId!, "reject", "synthetic: incomplete");
    expect((await lib.refreshApproval(maker, s2.id)).state).toBe("rejected");
  });

  it("reads a version stored without approval (cms 1.2.0) as needing it", async () => {
    await db.admin.query(
      `insert into cms.library_template_version
         (id, tenant_id, code, version, title, storage_key, sha256, content_type,
          approval_required, is_current, published_by)
       values ($1, 'tnt_platform', 'ABAC-A03', '1.0.0', 'A 1.2.0 row', $2, $3, $4, false, true,
               'usr_editor')`,
      [newId("ltv"), V1, filedSha, DOCX],
    );
    expect((await lib.current(maker, "ABAC-A03")).approvalRequired).toBe(true);
    const s = await lib.submit(maker, "ABAC-A03", {
      version: "1.0.0",
      release: await release(uploadCorpus.cleanDocx().bytes),
      storageKey: key("tnt_a"),
    });
    expect(s.state).toBe("pending");
    expect(await refusal(approvals.decide(maker, s.approvalId!, "approve"))).toBe("IPB-SEC-007");
  });

  it("keeps each tenant's submissions to itself (RLS); every tenant reads the library", async () => {
    const other = ctx("usr_b", ["ORG_ADMIN"], "tnt_b");
    expect(await lib.submissions(other)).toEqual([]);
    expect((await lib.submissions(maker, { code: "ABAC-A01" })).length).toBe(4);
    expect((await lib.submissions(maker)).length).toBe(5);
    expect((await lib.current(other, "ABAC-A01")).version).toBe("1.1.0");
    const mine = (await lib.submissions(maker))[0]!;
    expect(await refusal(lib.submission(other, mine.id))).toBe("NotFoundError");
  });
});
