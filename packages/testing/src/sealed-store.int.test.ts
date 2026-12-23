// A sealed store on PostgreSQL (Equator PR-EQ-027; R1-D-559; tenancy/0042): its own role, pool and
// key, a log of every read and write, and no other way in.
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { KmsPort } from "@infrabyx/contracts/ports";
import { LocalKms, newId, randomBytes, toHex } from "@infrabyx/crypto";
import {
  SealedFieldCrypto,
  SealedStore,
  fieldCryptoForTenant,
  sealedStoreKeyId,
} from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const A = newId("tnt");
const B = newId("tnt");
const suffix = toHex(randomBytes(4));
/** Roles are cluster-wide, so each run has stores of its own. */
const STORE = `t${suffix}`;
const OTHER = `u${suffix}`;
const PASSWORD = toHex(randomBytes(16));

let db: TestDatabase;
let store: SealedStore;
let sealedPool: pg.Pool;
let appPool: pg.Pool;
const who = (t: string, roles: string[], id: string, extra: Partial<KernelContext> = {}) => ({
  ...withTenant(t, roles as never, { principal: { id } }),
  ...extra,
});
const member = who(A, ["EQ_IC_MEMBER"], "usr_member");
const keeper = who(A, ["EQ_IC_KEEPER"], "usr_keeper");
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  );
const table = (schema: string, name: string) => `
  create table ${schema}.${name} (
    tenant_id text not null, id text not null, stage text not null default 'new',
    body_enc bytea, body_key_id text, body_alg text, primary key (tenant_id, id));
  alter table ${schema}.${name} enable row level security;
  alter table ${schema}.${name} force row level security;
  create policy t on ${schema}.${name} using (tenant_id = current_setting('app.tenant_id', true))
    with check (tenant_id = current_setting('app.tenant_id', true));`;
const login = async (name: string, role: string) => {
  await db.admin.query(`create role ${name} login password '${PASSWORD}' in role ${role}`);
  const u = new URL(db.url);
  u.username = name;
  u.password = PASSWORD;
  const pool = new pg.Pool({ connectionString: u.toString(), max: 4 });
  pool.on("error", () => undefined);
  return pool;
};
const options = () => ({
  store: STORE,
  schema: "posh_sealed",
  tables: {
    complaint: {
      id: "id",
      columns: ["stage", "body_enc", "body_key_id", "body_alg"],
      update: true,
    },
    note: { id: "id", columns: ["stage"] },
  },
  purposes: {
    inquiry: { ops: ["read", "write"] as const, roles: ["EQ_IC_MEMBER"] },
    register: { ops: ["read"] as const, roles: ["EQ_IC_KEEPER"] },
    log_review: { ops: ["log"] as const, roles: ["EQ_IC_KEEPER"] },
  },
  pool: sealedPool,
  audit: db.audit,
});
const ledger = async () =>
  (
    await db.admin.query<Record<string, unknown>>(
      "select * from audit.ledger where action like 'security.sealed_store.%' order by seq",
    )
  ).rows;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'EQ', 'A'), ($2, 'EQ', 'B')",
    [A, B],
  );
  await db.admin.query(
    `create schema posh_sealed; ${table("posh_sealed", "complaint")} ${table("posh_sealed", "note")}
     create schema other_sealed; ${table("other_sealed", "thing")}
     grant usage on schema posh_sealed to app_rw; grant all on all tables in schema posh_sealed to app_rw, public;`,
  );
  await db.admin.query("select tenancy.register_sealed_store('posh_sealed', $1)", [STORE]);
  await db.admin.query(`grant update on posh_sealed.complaint to sealed_${STORE}`);
  await db.admin.query("select tenancy.register_sealed_store('other_sealed', $1)", [OTHER]);
  sealedPool = await login(`l_${STORE}`, `sealed_${STORE}`);
  appPool = await login(`a_${STORE}`, "app_rw");
  store = new SealedStore(options());
});
afterAll(async () => {
  await sealedPool?.end();
  await appPool?.end();
  await db?.admin.query(`
    drop schema if exists posh_sealed, other_sealed cascade;
    drop owned by sealed_${STORE}, sealed_${OTHER}, l_${STORE}, a_${STORE};
    drop role if exists l_${STORE}, a_${STORE}, sealed_${STORE}, sealed_${OTHER};`);
  await db?.end();
});

describe("PR-EQ-027 (2): the store's own role, pool and log", () => {
  it("writes and reads for a declared purpose, logs both, and tells the ledger only that", async () => {
    await store.write(member, {
      purpose: "inquiry",
      changes: [
        { op: "insert", table: "complaint", id: "cmp_1", values: { stage: "new" } },
        { op: "insert", table: "complaint", id: "cmp_2", values: { stage: "new" } },
        { op: "insert", table: "note", id: "nte_1", values: {} },
      ],
    });
    await store.write(member, {
      purpose: "inquiry",
      changes: [{ op: "update", table: "complaint", id: "cmp_2", values: { stage: "closed" } }],
    });
    expect(
      await store.read(keeper, {
        purpose: "register",
        table: "complaint",
        columns: ["stage"],
        where: { stage: ["new", "closed"] },
      }),
    ).toEqual([
      { id: "cmp_1", stage: "new" },
      { id: "cmp_2", stage: "closed" },
    ]);
    // A read that finds nothing is logged too.
    expect(
      await store.read(member, {
        purpose: "inquiry",
        table: "complaint",
        columns: ["stage"],
        where: { id: "cmp_9" },
      }),
    ).toEqual([]);

    const log = await store.log(keeper, { purpose: "log_review" });
    expect(log.map((l) => [l.actorId, l.op, l.purpose, l.table, l.rowIds])).toEqual([
      ["usr_member", "read", "inquiry", "complaint", []],
      ["usr_keeper", "read", "register", "complaint", ["cmp_1", "cmp_2"]],
      ["usr_member", "write", "inquiry", "complaint", ["cmp_2"]],
      ["usr_member", "write", "inquiry", "note", ["nte_1"]],
      ["usr_member", "write", "inquiry", "complaint", ["cmp_1", "cmp_2"]],
    ]);
    const mine = await store.log(keeper, { purpose: "log_review", rowId: "cmp_1" });
    expect(mine.map((l) => l.op)).toEqual(["read", "write"]);
    expect((await store.log(keeper, { purpose: "log_review", limit: 1 }))[0]?.op).toBe("log");

    const entries = await ledger();
    expect(entries).toHaveLength(7);
    for (const e of entries) {
      expect(e.resource_type).toBe("sealed_access");
      expect(e.resource_id).toMatch(/^sac_/);
      expect([e.before_digest, e.after_digest]).toEqual([null, null]);
      expect(JSON.stringify(e)).not.toMatch(new RegExp(`${STORE}|cmp_|complaint|inquiry|posh`));
    }
  });

  it("keeps tenants apart", async () => {
    const theirs = who(B, ["EQ_IC_MEMBER"], "usr_b");
    expect(
      await store.read(theirs, { purpose: "inquiry", table: "complaint", columns: ["stage"] }),
    ).toEqual([]);
    expect(
      await code(
        store.write(theirs, {
          purpose: "inquiry",
          changes: [{ op: "update", table: "complaint", id: "cmp_1", values: { stage: "x" } }],
        }),
      ),
    ).toBe("IPB-SEC-005");
  });

  it("refuses an undeclared purpose, table, column or change, and every other kind of principal", async () => {
    const read = (ctx: KernelContext, q: object = {}) =>
      code(store.read(ctx, { purpose: "inquiry", table: "complaint", columns: ["stage"], ...q }));
    expect(await read(member, { purpose: "curiosity" })).toBe("IPB-SEC-005");
    expect(await read(member, { purpose: "log_review" })).toBe("IPB-SEC-005");
    expect(await read(keeper)).toBe("IPB-SEC-005"); // another role's purpose
    expect(await read(member, { table: "pg_authid" })).toBe("IPB-SEC-005");
    expect(await read(member, { columns: ["tenant_id"] })).toBe("IPB-SEC-005");
    expect(await read(member, { where: { "1=1 or stage": "x" } })).toBe("IPB-SEC-005");
    expect(
      await code(
        store.write(member, {
          purpose: "inquiry",
          changes: [{ op: "update", table: "note", id: "nte_1", values: { stage: "x" } }],
        }),
      ),
    ).toBe("IPB-SEC-005");
    const roles = ["EQ_IC_MEMBER"];
    const others: KernelContext[] = [
      who(A, [...roles, "PLT_SUPER_ADMIN"], "usr_p"),
      who(A, roles, "usr_i", { act: { sub: "usr_x", sessionId: "s" } }),
      who(A, roles, "usr_g", { breakGlassGrantId: newId("bgr") }),
      withTenant(A, roles as never, { principal: { id: "agt_1", type: "agent" } }),
    ];
    const before = (await ledger()).length;
    for (const ctx of others) expect(await read(ctx)).toBe("IPB-SEC-005");
    expect((await ledger()).length).toBe(before);
  });

  it("answers nothing when the access cannot be logged", async () => {
    const deaf = new SealedStore({
      ...options(),
      audit: { record: () => Promise.reject(new Error("ledger down")) },
    });
    const count = async () =>
      (await db.admin.query("select 1 from tenancy.sealed_access")).rowCount;
    const before = await count();
    expect(
      await code(deaf.read(member, { purpose: "inquiry", table: "complaint", columns: ["stage"] })),
    ).toBe("ledger down");
    expect(await count()).toBe(before);
  });

  it("is out of reach for the application's login, and reaches nothing else itself", async () => {
    for (const sql of [
      "select * from posh_sealed.complaint",
      "insert into posh_sealed.complaint (tenant_id, id) values ('x', 'y')",
      `set role sealed_${STORE}`,
      "select * from tenancy.sealed_access",
      "select * from tenancy.sealed_store",
      "select tenancy.register_sealed_store('posh_sealed', 'zz')",
    ])
      expect([sql, await code(appPool.query(sql))]).toEqual([sql, "42501"]);
    for (const sql of [
      "select * from tenancy.tenant",
      "select * from audit.ledger",
      "select * from other_sealed.thing",
      `set role sealed_${OTHER}`,
      "set role app_rw",
    ])
      expect([sql, await code(sealedPool.query(sql))]).toEqual([sql, "42501"]);
    // The log cannot be written for another store or person, nor changed, not even by its owner.
    const c = await sealedPool.connect();
    try {
      await c.query("select set_config('app.tenant_id', $1, false)", [A]);
      await c.query("select set_config('app.actor_id', 'usr_member', false)");
      await c.query(`set role sealed_${STORE}`);
      const put = (s: string, actor: string) =>
        code(
          c.query(
            `insert into tenancy.sealed_access (id, access_id, tenant_id, store, actor_id, op, purpose, table_name, row_ids)
             values ($1, $1, $2, $3, $4, 'read', 'inquiry', 'complaint', '{}')`,
            [newId("sac"), A, s, actor],
          ),
        );
      expect(await put(OTHER, "usr_member")).toBe("42501");
      expect(await put(STORE, "usr_other")).toBe("42501");
      expect(await code(c.query("delete from tenancy.sealed_access"))).toBe("42501");
    } finally {
      c.release(true);
    }
    expect(await code(db.admin.query("delete from tenancy.sealed_access"))).toBe("42501");
  });
});

describe("tenancy.register_sealed_store and the lint", () => {
  const register = (schema: string, name: string) =>
    code(db.admin.query("select tenancy.register_sealed_store($1, $2)", [schema, name]));
  const findings = async () =>
    (await lintRls(db.admin)).filter((f) => f.rule === "sealed-store").map((f) => f.object);

  it("refuses platform schemas, a second schema, a table without RLS, a view and capture", async () => {
    for (const s of ["tenancy", "audit", "public", "pg_catalog", "missing"])
      expect([s, await register(s, STORE)]).toEqual([s, "P0001"]);
    expect(await register("other_sealed", STORE)).toBe("P0001");
    expect(await register("posh_sealed", "Bad-Name")).toBe("P0001");
    await db.admin.query("create table posh_sealed.loose (tenant_id text)");
    expect(await register("posh_sealed", STORE)).toBe("P0001");
    expect(await findings()).toEqual(["posh_sealed.loose"]);
    await db.admin.query("drop table posh_sealed.loose");
    await db.admin.query("create view posh_sealed.v as select 1 as x");
    expect(await register("posh_sealed", STORE)).toBe("P0001");
    await db.admin.query("drop view posh_sealed.v");
    // Again, for a table added later.
    expect(await register("posh_sealed", STORE)).toBeNull();
    expect(await findings()).toEqual([]);
  });

  it("refuses a role that is already there with more rights than it may have", async () => {
    const bad = `v${suffix}`;
    await db.admin.query(`create role sealed_${bad} login; create schema bad_sealed;`);
    try {
      expect(await register("bad_sealed", bad)).toBe("P0001");
    } finally {
      await db.admin.query(`drop schema bad_sealed; drop role sealed_${bad}`);
    }
  });

  it("finds each way a store could be opened again", async () => {
    const opened: Array<[string, string, string]> = [
      [
        "grant usage on schema posh_sealed to app_ro",
        "revoke usage on schema posh_sealed from app_ro",
        "posh_sealed",
      ],
      [
        "grant select (stage) on posh_sealed.complaint to app_rw",
        "revoke select (stage) on posh_sealed.complaint from app_rw",
        "posh_sealed.complaint",
      ],
      [
        "create view public.leak as select * from posh_sealed.complaint",
        "drop view public.leak",
        "public.leak",
      ],
      [
        "create function public.leak() returns bigint language sql security definer as 'select count(*) from posh_sealed.complaint'",
        "drop function public.leak()",
        "public.leak",
      ],
    ];
    for (const [open, close, object] of opened) {
      await db.admin.query(open);
      expect([open, await findings()]).toEqual([open, [object]]);
      await db.admin.query(close);
    }
    expect(await findings()).toEqual([]);
  });
});

describe("PR-EQ-027 (1): the store's own key", () => {
  const at = { table: "posh_sealed.complaint", column: "body", rowId: "cmp_1" };
  let calls: string[] = [];
  let missing = false;
  const local = new LocalKms();
  const kms = Object.create(local, {
    generateDataKey: {
      value: (k: string, aad?: Uint8Array) => {
        calls.push(k);
        if (missing) return Promise.reject(new Error("NotFoundException"));
        return local.generateDataKey(k, aad);
      },
    },
    decrypt: {
      value: (k: string, c: Uint8Array, aad?: Uint8Array) => {
        calls.push(k);
        if (missing) return Promise.reject(new Error("DisabledException"));
        return local.decrypt(k, c, aad);
      },
    },
  }) as KmsPort;
  beforeEach(() => {
    calls = [];
    missing = false;
  });

  it("names one key per adapter, store and tenant", () => {
    const on = (adapter: string) =>
      sealedStoreKeyId({ descriptor: { ...local.descriptor, adapter } }, A, "posh");
    expect(on("local")).toBe(`local:sealed:posh:${A}`);
    expect(on("aws-kms")).toBe(`alias/ipb/sealed/posh/${A}`);
    expect(on("vault-transit")).toBe(`sealed-posh-${A}`);
    expect(() => on("other")).toThrow(expect.objectContaining({ code: "IPB-PORT-001" }));
    expect(() => sealedStoreKeyId(local, A, "Posh")).toThrow(RangeError);
    expect(() => sealedStoreKeyId(local, "tnt_a", "posh")).toThrow(RangeError);
  });

  it("never opens with another key, and refuses at once when its own is gone", async () => {
    const sealed = new SealedFieldCrypto(kms, A, "posh");
    const first = fieldCryptoForTenant(kms, A);
    const s = await sealed.encryptField(A, "REGULATED", "statement", at);
    expect(s.keyId).toBe(`local:sealed:posh:${A}`);
    expect(await sealed.decryptFieldText(A, s, at)).toBe("statement");
    const f = await first.encryptField(A, "REGULATED", "ordinary", at);
    calls = [];
    await expect(sealed.decryptField(A, f, at)).rejects.toThrow("another tenant key");
    await expect(first.decryptField(A, s, at)).rejects.toThrow("another tenant key");
    await expect(new SealedFieldCrypto(kms, A, "other").decryptField(A, s, at)).rejects.toThrow(
      "another tenant key",
    );
    await expect(sealed.encryptField(B, "REGULATED", "x", at)).rejects.toThrow("another tenant");
    expect(calls).toEqual([]);
    // A key id swapped in the row fails at the KMS.
    await expect(sealed.decryptField(A, { ...f, keyId: s.keyId }, at)).rejects.toMatchObject({
      code: "IPB-KMS-001",
    });
    // Nothing is kept: the key goes, and the very next read and write are refused.
    missing = true;
    calls = [];
    await expect(sealed.decryptField(A, s, at)).rejects.toMatchObject({ code: "IPB-KMS-001" });
    await expect(sealed.encryptField(A, "REGULATED", "x", at)).rejects.toMatchObject({
      code: "IPB-KMS-001",
    });
    expect(new Set(calls)).toEqual(new Set([s.keyId]));
    const v1 = { ...s, enc: Uint8Array.from([1, 0, 1, 0xaa, ...new Uint8Array(40)]) };
    await expect(sealed.decryptField(A, v1, at)).rejects.toThrow("format 2");
  });
});
