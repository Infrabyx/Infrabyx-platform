import { describe, expect, it } from "vitest";
import type { IpbError } from "@infrabyx/contracts/errors";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import {
  LOCAL_KMS_KEYS,
  LocalKms,
  aesGcmEncrypt,
  concatBytes,
  fieldAad,
  localTenantKeyId,
  randomBytes,
} from "@infrabyx/crypto";
import { contextFromClaims, currentContext, runWithContext } from "./context.js";
import { rlsPolicySql, dataClassCommentsSql } from "./drizzle/index.js";
import { FieldCrypto } from "./field-crypto.js";
import { assertAllowedStatement, assertMayMutate } from "./kernel.js";
import { mask } from "./mask.js";
import { TenantContextInterceptor } from "./nest/index.js";

const claims = (over: Partial<VerifiedClaims> = {}): VerifiedClaims => ({
  sub: "usr_a",
  tid: "tnt_a",
  typ: "user",
  roles: ["ORG_ADMIN"],
  exp: 2_000_000_000,
  iat: 1_900_000_000,
  ...over,
});
const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (e) {
    return (e as IpbError).code ?? (e as Error).name;
  }
};

describe("@IPB-02-AT-04 @NN-01 context comes from verified claims only (IPB-02-13)", () => {
  it("the Nest interceptor ignores X-Tenant-Id and uses the token tenant", async () => {
    const req = {
      verifiedClaims: claims(),
      headers: {
        "x-tenant-id": "tnt_b",
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      },
    };
    const http = { switchToHttp: () => ({ getRequest: () => req }) };
    const seen: Array<string | undefined> = [];
    const next = {
      handle: () => ({
        subscribe: (s: { complete: () => void }) => (
          seen.push(currentContext()?.tenantId, currentContext()?.traceId),
          s.complete(),
          { unsubscribe() {} }
        ),
      }),
    };
    await new Promise<void>((done) =>
      new TenantContextInterceptor()
        .intercept(http as never, next as never)
        .subscribe({ complete: done }),
    );
    expect(seen).toEqual(["tnt_a", "4bf92f3577b34da6a3ce929d0e0e4736"]);
  });
  it("requests without verified claims are refused", () => {
    const http = {
      switchToHttp: () => ({ getRequest: () => ({ headers: { "x-tenant-id": "tnt_b" } }) }),
    };
    expect(() => new TenantContextInterceptor().intercept(http as never, {} as never)).toThrow(
      /Unauthorized/,
    );
  });
  it("PR-EQ-010: the principal id is the uid claim's tenancy.user id, and the subject stays", () => {
    expect(
      contextFromClaims(claims({ sub: "kc-1f2e", uid: "usr_01JZ8Q2V7N0000000000000000" }))
        .principal,
    ).toMatchObject({
      id: "usr_01JZ8Q2V7N0000000000000000",
      subject: "kc-1f2e",
    });
    // Without uid (a realm not yet re-applied) the principal id is the subject, as before.
    expect(contextFromClaims(claims({ sub: "kc-1f2e" })).principal).toMatchObject({
      id: "kc-1f2e",
      subject: "kc-1f2e",
    });
    // A malformed uid refuses the claims, never falls back silently.
    expect(() => contextFromClaims(claims({ uid: "usr_bogus" }))).toThrow();
  });
  it("maps act and bg claims and refuses a platform scope without a PLT_* role", () => {
    const c = contextFromClaims(claims({ act: { sub: "usr_staff", sid: "imp_1" }, bg: "bgr_1" }));
    expect(c).toMatchObject({
      act: { sub: "usr_staff", sessionId: "imp_1" },
      breakGlassGrantId: "bgr_1",
    });
    expect(code(() => contextFromClaims(claims(), { scope: "platform" }))).toBe("IPB-SEC-005");
    expect(
      code(() =>
        contextFromClaims(claims({ typ: "agent", roles: ["AGT_VIDHI", "PLT_SUPER_ADMIN"] }), {
          scope: "platform",
        }),
      ),
    ).toBe("IPB-SEC-005");
    expect(
      runWithContext(
        contextFromClaims(claims({ roles: ["PLT_SUPER_ADMIN"] }), { scope: "platform" }),
        () => currentContext()?.scope,
      ),
    ).toBe("platform");
  });
});

describe("kernel guards", () => {
  it("refuses session-level SET, app.* writes, role switches and transaction control", () => {
    for (const s of [
      "set app.tenant_id = 'tnt_b'",
      "SET search_path = public",
      "reset role",
      "set local role postgres",
      "set local app.tenant_id = 'tnt_b'",
      "select set_config('app.tenant_id', 'tnt_b', true)",
      "select set_config('statement_timeout', '0', false)",
      "set local session_replication_role = replica",
      "commit",
    ]) {
      expect(
        code(() => assertAllowedStatement(s)),
        s,
      ).toBe("KernelGuardError");
    }
    expect(code(() => assertAllowedStatement("set local statement_timeout = '5s'"))).toBeNull();
    expect(code(() => assertAllowedStatement("select * from tenancy.tenant"))).toBeNull();
  });
  it("@IPB-02-AT-08 refuses any mutation during impersonation (IPB-SEC-003)", () => {
    const ctx = contextFromClaims(claims({ act: { sub: "usr_staff", sid: "imp_1" } }));
    expect(code(() => assertMayMutate(ctx, { action: "documents.document.create" }))).toBe(
      "IPB-SEC-003",
    );
  });
  it("@IPB-02-AT-11 agents never approve, sign, disburse, delete or grant (IPB-SEC-004)", () => {
    const agent = contextFromClaims(
      claims({ typ: "agent", sub: "agt_vidhi", roles: ["AGT_VIDHI", "ORG_CHECKER"] }),
    );
    for (const verb of ["approve", "sign", "disburse", "delete", "grant"]) {
      expect(code(() => assertMayMutate(agent, { action: `x.y.${verb}` }))).toBe("IPB-SEC-004");
    }
    expect(code(() => assertMayMutate(agent, { action: "documents.draft.create" }))).toBeNull();
    const roleOnly = contextFromClaims(claims({ roles: ["AGT_VIDHI"] }));
    expect(code(() => assertMayMutate(roleOnly, { action: "approvals.request.approve" }))).toBe(
      "IPB-SEC-004",
    );
  });
});

describe("masking (IPB-02 §02.4.3.3)", () => {
  it("applies the shared rules", () => {
    expect(mask("aadhaar", "9999 1234 5678")).toBe("XXXX XXXX 5678");
    expect(mask("pan", "ABCDE1234F")).toBe("ABCXX1234X");
    expect(mask("bank_account", "001234567890")).toBe("XXXX7890");
    expect(mask("mobile", "+91 99999 01234")).toBe("+91 XXXXXXX234");
    expect(mask("email", "test.user@lawdocs.test")).toBe("tXXXXXXXX@lawdocs.test");
    // IPB-02-22: a passport number is displayed masked (PR-UDF-007).
    expect(mask("passport", "J8369854")).toBe("XXXXX854");
    expect(() => mask("unknown", "x")).toThrow();
  });
});

describe("field encryption (IPB-02-20)", () => {
  it("binds ciphertext to tenant and location and never stores plaintext", async () => {
    const fc = new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId });
    const at = { table: "kyc.party", column: "pan", rowId: "pty_1" };
    const sealed = await fc.encryptField("tnt_a", "REGULATED", "ZZZZA1234Z", at);
    expect(Buffer.from(sealed.enc).toString("latin1")).not.toContain("ZZZZA1234Z");
    expect(await fc.decryptFieldText("tnt_a", sealed, at)).toBe("ZZZZA1234Z");
    await expect(fc.decryptField("tnt_b", sealed, at)).rejects.toThrow(/another tenant/);
    await expect(fc.decryptField("tnt_a", sealed, { ...at, rowId: "pty_2" })).rejects.toThrow();
    await expect(fc.encryptField("tnt_a", "INTERNAL", "x", at)).rejects.toThrow();
  });

  it("v2 binds the data key to the tenant even when tenants share the platform key (C-15, PL2-D-50)", async () => {
    const kms = new LocalKms();
    const shared = { kms, keyIdFor: () => LOCAL_KMS_KEYS.platform };
    const at = { table: "kyc.party", column: "pan", rowId: "pty_1" };
    const sealed = await new FieldCrypto(shared).encryptField(
      "tnt_a",
      "REGULATED",
      "ZZZZA1234Z",
      at,
    );
    expect(new FieldCrypto(shared).formatVersion(sealed)).toBe(2);
    // Same key id, same location string, other tenant: the KMS context does not match.
    const tnt_b_at = { ...at };
    await expect(new FieldCrypto(shared).decryptField("tnt_b", sealed, tnt_b_at)).rejects.toThrow();
    expect(await new FieldCrypto(shared).decryptFieldText("tnt_a", sealed, at)).toBe("ZZZZA1234Z");
  });

  it("rewrapField upgrades a v1 field to v2 and keeps its ciphertext", async () => {
    const kms = new LocalKms();
    const keyId = localTenantKeyId("tnt_a");
    const at = { table: "kyc.party", column: "pan", rowId: "pty_9" };
    const dk = randomBytes(32);
    const wrapped = await kms.encrypt(keyId, dk);
    const body = aesGcmEncrypt(
      dk,
      new TextEncoder().encode("ZZZZA1234Z"),
      fieldAad("tnt_a", at.table, at.column, at.rowId),
    );
    const v1 = {
      enc: concatBytes(
        new Uint8Array([1, wrapped.byteLength >> 8, wrapped.byteLength & 0xff]),
        wrapped,
        body,
      ),
      keyId,
      alg: "aes-256-gcm" as const,
    };
    const fc = new FieldCrypto({ kms, keyIdFor: localTenantKeyId });
    expect(await fc.decryptFieldText("tnt_a", v1, at)).toBe("ZZZZA1234Z");
    const v2 = await fc.rewrapField("tnt_a", v1);
    expect(fc.formatVersion(v2)).toBe(2);
    expect(Buffer.from(v2.enc).subarray(-body.byteLength).equals(Buffer.from(body))).toBe(true);
    expect(
      await new FieldCrypto({ kms, keyIdFor: localTenantKeyId }).decryptFieldText("tnt_a", v2, at),
    ).toBe("ZZZZA1234Z");
    await expect(fc.rewrapField("tnt_b", v1)).rejects.toThrow(/another tenant/);
  });
});

describe("drizzle helpers", () => {
  it("emit RLS and data-class SQL", () => {
    expect(rlsPolicySql("cases.note")).toContain("force row level security");
    expect(rlsPolicySql("cases.note")).toContain("current_setting('app.tenant_id', true)");
    expect(dataClassCommentsSql("cases.note", { body: "CONFIDENTIAL" })).toBe(
      "comment on column cases.note.body is 'dataclass:CONFIDENTIAL';",
    );
    expect(() => rlsPolicySql("note; drop table x")).toThrow();
  });
});
