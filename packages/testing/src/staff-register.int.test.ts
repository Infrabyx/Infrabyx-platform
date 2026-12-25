// The platform's list of its own staff, kept from the staff realm, on PostgreSQL (PR-LDC-83; R1-D-640).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityStaffMember } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import {
  PgKernel,
  PgOutbox,
  StaffKeys,
  staffAccessReadiness,
  StaffRegister,
  staffKeysContext,
} from "@infrabyx/tenancy";
import { platformContext, withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const P = "tnt_platform";
const A = newId("tnt");
const OLD = newId("usr");
const JOB = newId("usr");
const OPS = newId("usr");
let db: TestDatabase;
let kernel: PgKernel;
let register: StaffRegister;
let realm: IdentityStaffMember[] | Error = [];
const person = (sub: string, roles: IdentityStaffMember["roles"], enabled = true) => ({
  sub,
  roles,
  enabled,
});
const ana = person("ana", ["PLT_SUPER_ADMIN"]);

const members = async () =>
  Object.fromEntries(
    (
      await db.admin.query<{ idp_subject: string; roles: string[] }>(
        `select u.idp_subject, m.roles from tenancy.membership m
           join tenancy."user" u on u.id = m.user_id where m.tenant_id = $1`,
        [P],
      )
    ).rows.map((r) => [r.idp_subject, r.roles]),
  );
const ledger = async (what: string) =>
  (
    await db.admin.query<{ resource_id: string }>(
      "select resource_id from audit.ledger where tenant_id = $1 and action = $2 order by seq",
      [P, `security.staff_register.${what}`],
    )
  ).rows.map((r) => r.resource_id);
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message: string; meta?: { reason?: string } }) =>
      e.meta?.reason ?? e.code ?? e.message,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'LDC', 'A'), ($2, 'PLATFORM', 'P')",
    [A, P],
  );
  // Somebody who left the realm, a service with a platform role, and a member for another reason.
  for (const [id, sub, type, roles] of [
    [OLD, "old", "user", ["PLT_AUDITOR_RO"]],
    [JOB, "job", "service", ["PLT_SECURITY_OFFICER"]],
    [OPS, "ops", "user", ["OPS_AGENT"]],
  ] as const) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject, type) values ($1, $2, $3)', [
      id,
      sub,
      type,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)",
      [P, id, roles],
    );
  }
  kernel = new PgKernel({ pool: db.pool, audit: db.audit });
  register = new StaffRegister({
    kernel,
    audit: db.audit,
    identity: {
      staffMembers: async (tid) => {
        expect(tid).toBe(P);
        if (realm instanceof Error) throw realm;
        return realm;
      },
    },
  });
});
afterAll(() => db?.end());

describe("PR-LDC-83: the staff list follows the staff realm", () => {
  it("changes nothing when the realm cannot be read or names no administrator", async () => {
    const before = await members();
    for (const [r, why] of [
      [new Error("the realm does not answer"), "the realm does not answer"],
      [[], "no_administrator"],
      [[person("dev", ["PLT_DPO"])], "no_administrator"],
      [[{ ...ana, enabled: false }], "no_administrator"],
    ] as const) {
      realm = r as typeof realm;
      expect(await failure(register.sync())).toBe(why);
    }
    expect(await members()).toEqual(before);
    expect(await ledger("read")).toEqual([]);
    const without = new StaffRegister({ kernel, audit: db.audit, identity: {} });
    expect(await failure(without.sync())).toBe("unsupported");
    expect(await failure(register.sync(withTenant(A, ["ORG_OWNER"])))).toBe("IPB-SEC-005");
  });

  it("enters who came, takes out who left, and leaves services and other members alone", async () => {
    realm = [ana, person("dpo", ["PLT_DPO"]), person("off", ["PLT_SUPPORT"], false)];
    const r = await register.sync();
    expect(r).toMatchObject({ people: 2, changed: [], left: [OLD], inactive: [] });
    expect(r.entered).toHaveLength(2);
    expect(await members()).toEqual({
      ana: ["PLT_SUPER_ADMIN"],
      dpo: ["PLT_DPO"],
      job: ["PLT_SECURITY_OFFICER"],
      ops: ["OPS_AGENT"],
    });
    expect(await ledger("entered")).toEqual(r.entered);
    expect(await ledger("left")).toEqual([OLD]);
    // The person's row stays.
    const kept = await db.admin.query('select 1 from tenancy."user" where id = $1', [OLD]);
    expect(kept.rowCount).toBe(1);
    // Nothing new: one entry that it was read.
    expect(await register.sync()).toMatchObject({ entered: [], changed: [], left: [] });
    expect(await ledger("read")).toHaveLength(2);
  });

  it("follows the roles, keeps those that are not the realm's, and never brings back a disabled user", async () => {
    realm = [
      ana,
      person("dpo", ["PLT_DPO", "PLT_SECURITY_OFFICER"]),
      person("ops", ["PLT_SUPPORT"]),
      person("old", ["PLT_AUDITOR_RO"]),
    ];
    await db.admin.query(`update tenancy."user" set status = 'disabled' where id = $1`, [OLD]);
    const r = await register.sync();
    expect(r).toMatchObject({ entered: [], left: [], inactive: [OLD] });
    expect(r.changed).toHaveLength(2);
    expect(await members()).toMatchObject({
      dpo: ["PLT_DPO", "PLT_SECURITY_OFFICER"],
      ops: ["OPS_AGENT", "PLT_SUPPORT"],
    });
    expect(await members()).not.toHaveProperty("old");
    realm = [ana, person("dpo", ["PLT_DPO"])];
    // Who has no platform role any more keeps the role that was given here.
    expect((await register.sync()).left).toEqual([OPS]);
    expect(await members()).toMatchObject({ dpo: ["PLT_DPO"], ops: ["OPS_AGENT"] });
  });

  it("two runs at once enter a person once", async () => {
    realm = [...(realm as IdentityStaffMember[]), person("new", ["PLT_FINANCE"])];
    const both = await Promise.all([register.sync(), register.sync()]);
    expect(both.flatMap((r) => r.entered)).toHaveLength(1);
  });

  it("a run that read the realm earlier never undoes a later one", async () => {
    const seen: string[] = [];
    let open = () => {};
    const gate = new Promise<void>((r) => (open = r));
    let calls = 0;
    const slow = new StaffRegister({
      kernel,
      audit: db.audit,
      identity: {
        staffMembers: async () => {
          const mine = ++calls;
          seen.push(`start ${mine}`);
          if (mine === 1) await gate;
          seen.push(`end ${mine}`);
          return mine === 1
            ? [...(realm as IdentityStaffMember[]), person("gone", ["PLT_SUPPORT"])]
            : (realm as IdentityStaffMember[]);
        },
      },
    });
    const first = slow.sync();
    await expect.poll(() => seen.length).toBe(1);
    const second = slow.sync();
    await new Promise((r) => setTimeout(r, 300));
    open();
    await Promise.all([first, second]);
    // The second one read the realm only after the first had finished.
    expect(seen).toEqual(["start 1", "end 1", "start 2", "end 2"]);
    expect(await members()).not.toHaveProperty("gone");
  });

  it("one odd account does not stop the rest", async () => {
    const fn = async (sub: string, ended: boolean) => {
      const { rows } = await db.admin.query<{ id: string }>(
        'select id from tenancy."user" where idp_subject = $1',
        [sub],
      );
      await db.admin.query(
        `insert into tenancy.function_assignment (id, tenant_id, user_id, function, request_id,
           maker_id, approved_by, reason, revoked_at, revoked_by)
         values ($1, $2, $3, 'FN:DPO', 'apr_x', 'm', 'a', 'because', $4, $5)`,
        [newId("fna"), P, rows[0]!.id, ended ? new Date() : null, ended ? "x" : null],
      );
      return rows[0]!.id;
    };
    const now = realm as IdentityStaffMember[];
    realm = [...now, person("had", ["PLT_DPO"]), person("has", ["PLT_DPO"])];
    await register.sync();
    const had = await fn("had", true);
    const has = await fn("has", false);
    // The realm gives a platform role to an account that is a service here.
    realm = [...now, person("job", ["PLT_SUPER_ADMIN"])];
    const r = await register.sync();
    expect(r).toMatchObject({ entered: [], changed: [], conflicts: [JOB], functionsToEnd: [has] });
    expect([...r.left].sort()).toEqual([had, has].sort());
    expect(await members()).toMatchObject({ job: ["PLT_SECURITY_OFFICER"], had: [], has: [] });
    realm = now;
    expect(await register.sync()).toMatchObject({ left: [], conflicts: [] });
  });

  it("stops where too many would leave, until somebody has looked", async () => {
    const before = await members();
    const now = realm as IdentityStaffMember[];
    realm = [person("stranger", ["PLT_SUPER_ADMIN"]), ...now.filter((p) => p.sub !== "ana")];
    expect(await failure(register.sync())).toBe("many_leave");
    // An administrator who stays without the role is one who leaves.
    realm = [person("stranger", ["PLT_SUPER_ADMIN"]), person("ana", ["PLT_DPO"])];
    expect(await failure(register.sync())).toBe("many_leave");
    expect(await members()).toEqual(before);
    const five = ["p1", "p2", "p3", "p4", "p5"].map((s) => person(s, ["PLT_SUPPORT"]));
    realm = [...now, ...five];
    await register.sync();
    realm = now.slice(0, 1);
    expect(await failure(register.sync())).toBe("many_leave");
    realm = now;
    expect(await failure(register.sync())).toBe("many_leave");
    expect((await register.sync(undefined, { acceptManyLeaving: true })).left).toHaveLength(5);
    expect(await members()).toEqual(before);
  });

  it("the key job and the readiness then see them", async () => {
    const keys = new StaffKeys({
      kernel,
      audit: db.audit,
      outbox: new PgOutbox(),
      product: "LDC",
      identity: { passkeysOf: async () => [] },
    });
    expect((await keys.sync(staffKeysContext())).people).toBe(4);
    expect(
      await staffAccessReadiness(kernel, platformContext(["PLT_SUPER_ADMIN"], P, OPS)),
    ).toMatchObject({
      administrators: { people: 1, withPasskey: 0 },
      dataProtectionOfficers: 1,
      warnings: ["key_events_off", "no_passkey"],
    });
  });
});
