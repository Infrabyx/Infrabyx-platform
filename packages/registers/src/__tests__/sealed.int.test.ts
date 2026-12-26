// REGULATED register columns, sealed (R1-D-330; plan §6c). Synthetic rows on KYC-A20's filed
// `CKYCR Log` layout, with `KYC Identifier` REGULATED and a lookup. The cryptography is the approved
// one only: tenancy `FieldCrypto` (PL1-C-04, C-14) and crypto `BlindIndexer` (PL1-C-05).
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import {
  RegisterDefinition,
  RegisterError,
  definitionFromIndex,
  type SheetLayout,
} from "@infrabyx/contracts/registers";
import { AuditService } from "@infrabyx/audit";
import { BlindIndexer, LocalKms, localBlindIndexRoot, localTenantKeyId } from "@infrabyx/crypto";
import { ApprovalsEngine, FieldCrypto } from "@infrabyx/tenancy";
import { PLATFORM_MIGRATION_PACKAGES, platformSources } from "@infrabyx/tenancy/migrate";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import {
  REGISTER_LOOKUP_SCOPE,
  REGISTER_REVEAL_ACTION,
  REGISTER_ROW_ACTION,
  RegisterRevealRefused,
  RegisterStore,
  type RegisterRevealRequest,
} from "../store.js";

const MIGRATIONS = fileURLToPath(new URL("../../migrations/", import.meta.url));
let db: TestDatabase;
let approvals: ApprovalsEngine;
let store: RegisterStore;
let ledger: AuditService;
const reveals: RegisterRevealRequest[] = [];

const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const maker = ctx("usr_maker", ["ORG_ADMIN"]);
const checker = ctx("usr_checker", ["ORG_CHECKER"]);
const officer = ctx("usr_officer", ["ORG_ADMIN", "LD_KYC_OFFICER"]);
const otherTenant = ctx("usr_b", ["ORG_ADMIN", "LD_KYC_OFFICER"], "tnt_b");

const INDEX = JSON.parse(
  readFileSync(
    new URL("../../../../docs/regulatory-templates/template index.json", import.meta.url),
    "utf8",
  ),
) as Array<{ code: string; title: string; sheets: SheetLayout[] }>;
const KYC = (() => {
  const d = definitionFromIndex(
    INDEX.find((r) => r.code === "KYC-A20")!,
    { version: "1.0.0" },
  );
  const log = d.sheets.find((s) => s.name === "CKYCR Log")!;
  for (const c of log.columns) {
    if (c.key === "kyc_identifier") Object.assign(c, { dataClass: "REGULATED", lookup: true });
    if (c.key === "ucic") c.dataClass = "REGULATED";
  }
  return RegisterDefinition.parse(d);
})();
const SHEET = "CKYCR Log";
// Synthetic 14-digit identifiers (not issued by any registry).
const kycId = (i: number) => `90000000${String(100000 + i)}`;
const row = (i: number) => ({
  ucic: `SYN-UCIC-${1000 + i}`,
  customer: `Synthetic customer ${i}`,
  type_upload_update: "upload",
  kyc_identifier: kycId(i),
  on_time_y_n: "Y",
});
const err = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );

/** Every table cell in the database, as text, that contains `needle` (superuser, past RLS). */
async function foundInClear(needle: string): Promise<string[]> {
  const t = await db.admin.query<{ s: string; t: string }>(
    `select table_schema as s, table_name as t from information_schema.tables
      where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`,
  );
  const hits: string[] = [];
  for (const { s, t: name } of t.rows) {
    const q = `select count(*)::int as n from "${s}"."${name}" x where x::text like $1`;
    const r = await db.admin.query<{ n: number }>(q, [`%${needle}%`]);
    if (r.rows[0]!.n > 0) hits.push(`${s}.${name}`);
  }
  return hits;
}

beforeAll(async () => {
  db = await startPostgres({ requirePlatform: true });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B') on conflict do nothing",
  );
  const kms = new LocalKms();
  const fieldCrypto = new FieldCrypto({ kms, keyIdFor: localTenantKeyId });
  approvals = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    product: "LD",
    fieldCrypto,
  });
  ledger = new AuditService({ kernel: db.kernel, sink: db.audit, product: "LD" });
  store = new RegisterStore({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    ledger,
    fieldCrypto,
    blindIndex: new BlindIndexer({
      product: "ld",
      scope: REGISTER_LOOKUP_SCOPE,
      current: localBlindIndexRoot("1"),
    }),
    revealRule: (c, r) => {
      reveals.push(r);
      return c.principal.roles.includes("LD_KYC_OFFICER") && r.purpose.length > 3;
    },
  }).define(KYC);
  approvals.register(REGISTER_ROW_ACTION, store.approvalPolicy({ checkerRoles: ["ORG_CHECKER"] }));
});
afterAll(async () => db?.end());

describe("@infrabyx/registers: REGULATED columns sealed (R1-D-330)", () => {
  it("never holds a REGULATED value in clear; get omits it; reveal opens it and is ledgered", async () => {
    const v1 = await store.create(maker, "KYC-A20", SHEET, { data: row(1) });
    expect(v1.sealed).toEqual(["kyc_identifier", "ucic"]);
    expect(v1.data).not.toHaveProperty("kyc_identifier");
    expect(v1.data).not.toHaveProperty("ucic");
    expect(v1.data).toMatchObject({ customer: "Synthetic customer 1" });
    expect(await foundInClear(kycId(1))).toEqual([]);
    expect(await foundInClear("SYN-UCIC-1001")).toEqual([]);

    const got = await store.get(maker, v1.rowId);
    expect(got.sealed).toEqual(["kyc_identifier", "ucic"]);
    expect(got.data).not.toHaveProperty("kyc_identifier");

    const opened = await store.reveal(officer, v1.rowId, {
      columns: ["kyc_identifier"],
      purpose: "CKYCR upload check",
    });
    expect(opened).toEqual({ kyc_identifier: kycId(1) });
    const h = (await ledger.history(maker, v1.rowId)) as Array<{
      action: string;
      after?: Record<string, unknown>;
    }>;
    const rev = h.filter((e) => e.action === REGISTER_REVEAL_ACTION);
    expect(rev.length).toBe(1);
    expect(JSON.stringify(rev[0])).not.toContain(kycId(1));
    // Still nowhere in clear after the reveal (the ledger names the column, never the value).
    expect(await foundInClear(kycId(1))).toEqual([]);
  });

  it("refuses a reveal without the product's yes, to platform roles and to agents, and records nothing", async () => {
    const v1 = await store.create(maker, "KYC-A20", SHEET, { data: row(2) });
    const before = (await ledger.history(maker, v1.rowId)).length;
    expect(
      await err(store.reveal(maker, v1.rowId, { columns: ["ucic"], purpose: "curiosity" })),
    ).toBe("rule");
    const support = ctx("usr_plt", ["PLT_SUPPORT", "LD_KYC_OFFICER"]);
    expect(
      await err(store.reveal(support, v1.rowId, { columns: ["ucic"], purpose: "support ticket" })),
    ).toBe("platform_role");
    const agent = withTenant("tnt_a", ["LD_KYC_OFFICER"], {
      principal: { id: "agt_vidhi", type: "agent" },
    });
    expect(
      await err(store.reveal(agent, v1.rowId, { columns: ["ucic"], purpose: "agent mission" })),
    ).toBe("IPB-SEC-004");
    expect(
      await err(store.reveal(officer, v1.rowId, { columns: ["customer"], purpose: "check" })),
    ).toBe("RangeError");
    expect((await ledger.history(maker, v1.rowId)).length).toBe(before);
    const noRule = new RegisterStore({
      kernel: db.kernel,
      audit: db.audit,
      fieldCrypto: new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId }),
    }).define(
      RegisterDefinition.parse({
        ...KYC,
        sheets: KYC.sheets.map((s) => ({
          ...s,
          columns: s.columns.map(({ lookup: _l, ...c }) => c),
        })),
      }),
    );
    expect(
      await err(noRule.reveal(officer, v1.rowId, { columns: ["ucic"], purpose: "audit check" })),
    ).toBe("no_rule");
    expect(RegisterRevealRefused.name).toBe("RegisterRevealRefused");
  });

  it("a correction re-seals under the new version; the old version still opens its own value", async () => {
    const v1 = await store.create(maker, "KYC-A20", SHEET, { data: row(3) });
    const v2 = await store.correct(maker, v1.rowId, {
      data: { ...row(3), kyc_identifier: kycId(33) },
    });
    expect(v2.version).toBe(2);
    expect(
      await store.reveal(officer, v1.rowId, { columns: ["kyc_identifier"], purpose: "correction" }),
    ).toEqual({ kyc_identifier: kycId(33) });
    expect(
      await store.reveal(officer, v1.rowId, {
        columns: ["kyc_identifier"],
        purpose: "correction",
        version: 1,
      }),
    ).toEqual({ kyc_identifier: kycId(3) });
    // The digest binds the ciphertexts, not the value: the same plain data with another identifier
    // gives another digest, and neither is the digest of the identifier.
    expect(v2.dataSha256).not.toBe(v1.dataSha256);
  });

  it("a ciphertext moved to another row, version or column does not open", async () => {
    const a = await store.create(maker, "KYC-A20", SHEET, { data: row(4) });
    const b = await store.create(maker, "KYC-A20", SHEET, { data: row(5) });
    // Superuser only, past the immutability trigger, to prove the AAD binding: copy A's sealed
    // identifier over B's (row), then over B's UCIC (column).
    await db.admin.query("alter table registers.row_sealed disable trigger row_sealed_guard");
    try {
      await db.admin.query(
        `update registers.row_sealed d set value_enc = s.value_enc
           from registers.row_sealed s
          where s.row_id = $1 and s.column_key = 'kyc_identifier'
            and d.row_id = $2 and d.column_key in ('kyc_identifier', 'ucic')`,
        [a.rowId, b.rowId],
      );
    } finally {
      await db.admin.query("alter table registers.row_sealed enable trigger row_sealed_guard");
    }
    for (const col of ["kyc_identifier", "ucic"])
      await expect(
        store.reveal(officer, b.rowId, { columns: [col], purpose: "tamper check" }),
      ).rejects.toThrow();
    expect(
      await store.reveal(officer, a.rowId, {
        columns: ["kyc_identifier"],
        purpose: "tamper check",
      }),
    ).toEqual({ kyc_identifier: kycId(4) });
  });

  it("isolates tenants: RLS on the sealed table, and another tenant's key cannot open a copy", async () => {
    const a = await store.create(maker, "KYC-A20", SHEET, { data: row(6) });
    expect(await err(store.get(otherTenant, a.rowId))).toBe("NotFoundError");
    expect(
      await err(store.reveal(otherTenant, a.rowId, { columns: ["ucic"], purpose: "cross tenant" })),
    ).toBe("NotFoundError");
    const seen = await db.kernel.read(
      otherTenant,
      async (tx) =>
        (await tx.query("select 1 from registers.row_sealed where row_id = $1", [a.rowId])).rows,
    );
    expect(seen).toEqual([]);
    // A copied ciphertext under tenant B's identity fails: other key id and other AAD.
    const sealed = await db.admin.query<{ value_enc: Buffer; value_key_id: string }>(
      "select value_enc, value_key_id from registers.row_sealed where row_id = $1 and column_key = 'ucic'",
      [a.rowId],
    );
    const fc = new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId });
    await expect(
      fc.decryptFieldText(
        "tnt_b",
        {
          enc: new Uint8Array(sealed.rows[0]!.value_enc),
          keyId: sealed.rows[0]!.value_key_id,
          alg: "aes-256-gcm",
        },
        { table: "registers.row_sealed", column: "ucic", rowId: `${a.rowId}/1` },
      ),
    ).rejects.toThrow();
  });

  it("finds a row by its lookup column, normalised, only in the caller's tenant", async () => {
    const a = await store.create(maker, "KYC-A20", SHEET, { data: row(7) });
    await store.create(otherTenant, "KYC-A20", SHEET, { data: row(7) });
    const spaced = `${kycId(7).slice(0, 7)} ${kycId(7).slice(7)}`;
    const p = await store.list(maker, {
      code: "KYC-A20",
      sheet: SHEET,
      where: { kyc_identifier: spaced },
    });
    expect(p.items.map((x) => x.rowId)).toEqual([a.rowId]);
    expect(p.items[0]!.sealed).toEqual(["kyc_identifier", "ucic"]);
    const none = await store.list(maker, {
      code: "KYC-A20",
      sheet: SHEET,
      where: { kyc_identifier: kycId(70) },
    });
    expect(none.items).toEqual([]);
    await expect(
      store.list(maker, { code: "KYC-A20", sheet: SHEET, where: { ucic: "SYN-UCIC-1007" } }),
    ).rejects.toThrow(/no lookup/);
    // A superseded version's index is not matched: only current rows are listed.
    await store.correct(maker, a.rowId, { data: { ...row(7), kyc_identifier: kycId(77) } });
    expect(
      (
        await store.list(maker, {
          code: "KYC-A20",
          sheet: SHEET,
          where: { kyc_identifier: kycId(7) },
        })
      ).items,
    ).toEqual([]);
  });

  it("finds a row whose index was made under a UUID version, as AWS Secrets Manager gives (PR-FBX-110)", async () => {
    const version = "0f5a2c1e-6b7d-4c3a-9e21-3d4b5c6a7f80";
    const old = localBlindIndexRoot("1");
    const uuid = new RegisterStore({
      kernel: db.kernel,
      audit: db.audit,
      approvals,
      ledger,
      fieldCrypto: new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId }),
      blindIndex: new BlindIndexer({
        product: "ld",
        scope: REGISTER_LOOKUP_SCOPE,
        current: { key: old.key, version },
        previous: old,
      }),
    }).define(KYC);
    const before = await store.create(maker, "KYC-A20", SHEET, { data: row(41) });
    const after = await uuid.create(maker, "KYC-A20", SHEET, { data: row(42) });
    const find = async (i: number) => {
      const p = await uuid.list(maker, {
        code: "KYC-A20",
        sheet: SHEET,
        where: { kyc_identifier: kycId(i) },
      });
      return p.items.map((x) => x.rowId);
    };
    expect(await find(42)).toEqual([after.rowId]);
    expect(await find(41)).toEqual([before.rowId]); // still under version 1
    const kept = await db.admin.query<{ v: string }>(
      "select lookup_version as v from registers.row_sealed where row_id = $1 and lookup_version is not null",
      [after.rowId],
    );
    expect(kept.rows).toEqual([{ v: version }]);
    // Any other spelling is still refused by the table itself.
    for (const bad of [version.toUpperCase(), "01", `${version}x`])
      await expect(
        db.admin.query(
          `insert into registers.row_sealed (tenant_id, row_id, version, column_key, value_enc,
              value_key_id, value_alg, lookup_index, lookup_version, retain_until)
           select tenant_id, row_id, version, 'other_key', value_enc, value_key_id, value_alg,
              lookup_index, $2, retain_until
             from registers.row_sealed where row_id = $1 and lookup_version is not null`,
          [after.rowId, bad],
        ),
      ).rejects.toThrow(/row_sealed_lookup_version_check/);
  });

  it("the database refuses changing, deleting before retention, and truncating a sealed value", async () => {
    const a = await store.create(maker, "KYC-A20", SHEET, { data: row(8) });
    await expect(
      db.admin.query("delete from registers.row_sealed where row_id = $1", [a.rowId]),
    ).rejects.toThrow(/retained until/);
    await expect(
      db.admin.query("update registers.row_sealed set value_alg = value_alg where row_id = $1", [
        a.rowId,
      ]),
    ).rejects.toThrow(/immutable/);
    await expect(db.admin.query("truncate registers.row_sealed")).rejects.toThrow(
      /never truncated/,
    );
    const r = await db.admin.query<{ same: boolean }>(
      `select bool_and(s.retain_until = v.retain_until) as same from registers.row_sealed s
         join registers.row_version v using (tenant_id, row_id, version) where s.row_id = $1`,
      [a.rowId],
    );
    expect(r.rows[0]!.same).toBe(true);
    const g = await db.admin.query<{ upd: boolean; del: boolean }>(
      `select has_table_privilege('app_rw', 'registers.row_sealed', 'UPDATE') as upd,
              has_table_privilege('app_rw', 'registers.row_sealed', 'DELETE') as del`,
    );
    expect(g.rows[0]).toEqual({ upd: false, del: false });
  });

  it("maker-checker binds the sealed version; the approval makes it current", async () => {
    const v1 = await store.create(maker, "KYC-A20", SHEET, { data: row(9) });
    const v2 = await store.correct(maker, v1.rowId, {
      data: { ...row(9), kyc_identifier: kycId(99) },
      approval: { riskClass: "R2" },
    });
    expect(v2).toMatchObject({ state: "pending", sealed: ["kyc_identifier", "ucic"] });
    await approvals.decide(checker, v2.approvalId!, "approve");
    expect(await store.get(maker, v1.rowId)).toMatchObject({ version: 2, state: "current" });
    expect(
      await store.reveal(officer, v1.rowId, { columns: ["kyc_identifier"], purpose: "approved" }),
    ).toEqual({ kyc_identifier: kycId(99) });
    expect(await foundInClear(kycId(99))).toEqual([]);
  });

  it("refuses a REGULATED column without field encryption, and a lookup without a blind index", () => {
    expect(() => new RegisterStore({ kernel: db.kernel, audit: db.audit }).define(KYC)).toThrow(
      RegisterError,
    );
    expect(() =>
      new RegisterStore({
        kernel: db.kernel,
        audit: db.audit,
        fieldCrypto: new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId }),
      }).define(KYC),
    ).toThrow(RegisterError);
    expect(reveals.every((r) => r.code === "KYC-A20")).toBe(true);
  });
});

describe("@infrabyx/registers: migrations 0002 and 0003 over rows written under 0001", () => {
  let old: TestDatabase;
  const dir = mkdtempSync(join(tmpdir(), "registers-0001-"));
  afterAll(async () => {
    await old?.end();
    rmSync(dir, { recursive: true, force: true });
  });

  it("reads the 0001 rows back unchanged, with nothing sealed", async () => {
    copyFileSync(join(MIGRATIONS, "0001_init.sql"), join(dir, "0001_init.sql"));
    const sums = JSON.parse(readFileSync(join(MIGRATIONS, "checksums.json"), "utf8")) as Record<
      string,
      string
    >;
    writeFileSync(
      join(dir, "checksums.json"),
      JSON.stringify({ "0001_init.sql": sums["0001_init.sql"] }),
    );
    // Every platform package's migrations but this one's, then its 0001 alone, from `dir`.
    const others = platformSources(
      process.cwd(),
      PLATFORM_MIGRATION_PACKAGES.filter((n) => n !== "@infrabyx/registers"),
    );
    old = await startPostgres({
      platform: false,
      template: false,
      migrations: [...others, { name: "@infrabyx/registers", dir }],
    });
    await old.admin.query(
      "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A') on conflict do nothing",
    );
    const plain = RegisterDefinition.parse(
      definitionFromIndex(
        INDEX.find((r) => r.code === "CA-A01")!,
        { version: "1.0.0" },
      ),
    );
    const before = new RegisterStore({ kernel: old.kernel, audit: old.audit }).define(plain);
    const data = { compliance: "Synthetic filing", frequency: "Annual" };
    const v1 = await before.create(maker, "CA-A01", "Calendar", { data });
    const exists = await old.admin.query("select to_regclass('registers.row_sealed') as t");
    expect(exists.rows[0]).toEqual({ t: null });

    await old.admin.query(readFileSync(join(MIGRATIONS, "0002_sealed.sql"), "utf8"));
    const after = new RegisterStore({ kernel: old.kernel, audit: old.audit }).define(plain);
    const got = await after.get(maker, v1.rowId);
    expect(got).toMatchObject({ version: 1, state: "current", data, sealed: [] });
    expect(got.dataSha256).toBe(v1.dataSha256);
    const v2 = await after.correct(maker, v1.rowId, { data: { ...data, frequency: "Quarterly" } });
    expect(v2).toMatchObject({ version: 2, sealed: [], postClose: false });

    // 0003 (the period lock): every earlier version reads as not post-close, digests unchanged.
    await old.admin.query(readFileSync(join(MIGRATIONS, "0003_period_lock.sql"), "utf8"));
    const vs = await after.versions(maker, v1.rowId);
    expect(vs.map((v) => [v.version, v.postClose, v.dataSha256])).toEqual([
      [2, false, v2.dataSha256],
      [1, false, v1.dataSha256],
    ]);
  });
});
