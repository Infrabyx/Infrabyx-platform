// The record of an incident of the organisation itself, on PostgreSQL (common part C4; trust/0005).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { INCIDENT_CLOCKS, INCIDENT_DRAFTS } from "@infrabyx/contracts/incident";
import { newId } from "@infrabyx/crypto";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { platformContext, startPostgres, type TestDatabase } from "@infrabyx/testing";
import { Incidents, type IncidentsOptions } from "../index.js";

const A = "tnt_a";
const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-26T04:00:00Z");
let db: TestDatabase;
let now = T0;
let inc: Incidents;
const seen: { kind: string; number: string }[] = [];
const time = (hours: number) => new Date(T0 + hours * HOUR).toISOString();

const tenantContext = (tenantId: string, id: string, roles: string[]): KernelContext => ({
  tenantId,
  scope: "tenant",
  principal: { id, type: "user", roles },
});
const owner = tenantContext(A, "usr_owner", ["ORG_OWNER"]);
const admin = tenantContext(A, "usr_admin", ["ORG_ADMIN"]);
const checker = tenantContext(A, "usr_checker", ["ORG_CHECKER"]);
const member = tenantContext(A, "usr_member", ["ORG_MEMBER"]);
const officer = tenantContext(A, "usr_officer", ["LD_COMPLIANCE"]);
const other = tenantContext("tnt_b", "usr_b", ["ORG_OWNER"]);
const job: KernelContext = {
  tenantId: A,
  scope: "tenant",
  principal: { id: "svc_alarm", type: "service", roles: [] },
};
const make = (over: Partial<IncidentsOptions> = {}) =>
  new Incidents({
    kernel: db.kernel,
    audit: db.audit,
    clocks: [INCIDENT_CLOCKS.certIn, INCIDENT_CLOCKS.people],
    onEntry: async (_tx, e) => {
      seen.push({ kind: e.kind, number: e.number });
    },
    now: () => new Date(now),
    ...over,
  });
const incident = (over: object = {}) => ({
  noticedAt: time(0),
  severity: "SEV2",
  class: "DATA_BREACH",
  title: "A copy in a wrong place",
  known: "A copy of a list was in a wrong place for ten minutes.",
  ...over,
});
const told = (over: object = {}) => ({
  clock: "cert_in",
  to: "CERT-In",
  at: time(2),
  how: "PORTAL",
  reference: "R-1",
  ...over,
});
const no = { clocks: ["people"], why: "The list held no data about a person." };
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string; name: string }) => e.code ?? e.name,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B'), ('tnt_platform', 'PLATFORM', 'P') on conflict do nothing",
  );
  inc = make();
});
afterAll(async () => {
  await db?.end();
});
beforeEach(() => {
  now = T0 + HOUR;
  seen.length = 0;
});

describe("Incidents (C4)", () => {
  it("passes the row-security lint", async () => {
    expect(await lintRls(db.admin, { schemas: ["trust"] })).toEqual([]);
  });

  it("@IPB-02-57 numbers each incident, starts its clocks, and tells the audit ledger no text", async () => {
    const one = await inc.open(owner, incident());
    const two = await inc.open(admin, incident({ title: "Another one" }));
    expect([one.number, two.number]).toEqual(["INC-2026-000001", "INC-2026-000002"]);
    expect((await inc.open(other, incident())).number).toBe("INC-2026-000001");
    const v = await inc.get(checker, one.id);
    expect(v.clocks.map((c) => [c.clock.id, c.state, c.dueAt])).toEqual([
      ["people", "now", null],
      ["cert_in", "running", time(6)],
    ]);
    expect(seen.map((s) => s.kind)).toEqual(["opened", "opened", "opened"]);
    const rows = await db.admin.query(
      "select row_to_json(l)::text as t from audit.ledger l where resource_id = $1",
      [one.id],
    );
    expect(rows.rows.length).toBe(1);
    expect(rows.rows[0].t).toContain("trust.incident_record.open");
    expect(rows.rows[0].t).not.toContain("wrong place");
  });

  it("is written by few, read by a checker, and seen by nobody else", async () => {
    const { id } = await inc.open(owner, incident());
    expect(await code(inc.open(member, incident()))).toBe("IPB-SEC-005");
    expect(await code(inc.open(checker, incident()))).toBe("IPB-SEC-005");
    expect(await code(inc.open(job, incident()))).toBe("IPB-SEC-005");
    expect(await code(inc.open(platformContext(["PLT_SUPER_ADMIN"], A, "usr_p"), incident()))).toBe(
      "IPB-SEC-005",
    );
    expect(await code(inc.get(member, id))).toBe("IPB-SEC-005");
    expect(await code(inc.get(other, id))).toBe("NotFoundError");
    expect(await code(inc.open(officer, incident()))).toBe("IPB-SEC-005");
    expect(await code(make({ roles: ["LD_COMPLIANCE"] }).open(officer, incident()))).toBe("ok");
    const platform = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_sec");
    expect(await code(inc.open(platform, incident()))).toBe("ok");
  });

  it("gives a clock no more time, and refuses a time in the future", async () => {
    const { id } = await inc.open(owner, incident());
    expect(await code(inc.update(owner, id, { noticedAt: time(0.5) }))).toBe("ConflictError");
    expect(await code(inc.update(owner, id, { noticedAt: time(-1) }))).toBe("ok");
    const v = await inc.get(owner, id);
    expect(v.clocks.find((c) => c.clock.id === "cert_in")!.dueAt).toBe(time(5));
    expect(await code(inc.open(owner, incident({ noticedAt: time(3) })))).toBe("ConflictError");
    expect(await code(inc.told(owner, id, told({ at: time(3) })))).toBe("ConflictError");
    expect(await code(inc.told(owner, id, told({ at: time(-2) })))).toBe("ConflictError");
  });

  it("is closed only when every clock was answered: told, or not needed for two people", async () => {
    now = T0 + 3 * HOUR;
    const { id } = await inc.open(owner, incident());
    expect(await code(inc.update(owner, id, { status: "CLOSED" }))).toBe("ConflictError");
    await inc.told(owner, id, told());
    const { entryId } = await inc.notNeeded(owner, id, no);
    expect(await code(inc.notNeeded(admin, id, no))).toBe("ConflictError");
    expect(await code(inc.update(owner, id, { status: "CLOSED" }))).toBe("ConflictError");
    expect(await code(inc.confirmNotNeeded(owner, id, entryId))).toBe("IPB-SEC-007");
    await inc.confirmNotNeeded(admin, id, entryId);
    expect(await code(inc.confirmNotNeeded(admin, id, entryId))).toBe("ConflictError");
    await inc.update(owner, id, { status: "CLOSED" });
    expect(await inc.due(job)).not.toContainEqual(expect.objectContaining({ incidentId: id }));
    // A closed record stays as it is until somebody opens it again.
    const first = (await inc.get(owner, id)).told[0]!.entryId;
    expect(await code(inc.takeBack(owner, id, first, { why: "wrong number" }))).toBe(
      "ConflictError",
    );
    await inc.update(owner, id, { status: "OPEN" });
    await inc.takeBack(owner, id, first, { why: "wrong number" });
    expect(await code(inc.takeBack(owner, id, first, { why: "wrong number" }))).toBe(
      "ConflictError",
    );
    const v = await inc.get(owner, id);
    expect(v.clocks.find((c) => c.clock.id === "cert_in")!.state).toBe("running");
    expect(v.told[0]).toMatchObject({ takenBack: true, reference: "R-1" });
  });

  it("keeps its clocks when the product changes them", async () => {
    const { id } = await inc.open(owner, incident());
    const later = make({
      clocks: [{ ...INCIDENT_CLOCKS.certIn, within: { count: 60, unit: "hours" } }],
    });
    const v = await later.get(owner, id);
    expect(v.clocks.map((c) => c.clock.id).sort()).toEqual(["cert_in", "people"]);
    expect(v.clocks.find((c) => c.clock.id === "cert_in")!.dueAt).toBe(time(6));
  });

  it("rings for what is over, due now or ends soon, and lists by page", async () => {
    const { id } = await inc.open(owner, incident({ class: "MALWARE" }));
    const mine = async () => (await inc.due(job)).filter((d) => d.incidentId === id);
    expect((await mine()).map((d) => [d.clock, d.state])).toEqual([["people", "now"]]);
    now = T0 + 5.5 * HOUR;
    expect((await mine()).map((d) => [d.clock, d.state])).toEqual([
      ["people", "now"],
      ["cert_in", "running"],
    ]);
    now = T0 + 7 * HOUR;
    expect((await mine()).map((d) => [d.clock, d.state])).toEqual([
      ["cert_in", "overdue"],
      ["people", "now"],
    ]);
    const [first, second] = await inc.list(owner, { limit: 2 });
    const next = await inc.list(owner, { limit: 1, before: first!.number });
    expect(next[0]!.id).toBe(second!.id);
  });

  it("takes an incident of a job once for its key", async () => {
    const run = () =>
      db.kernel.mutate(
        job,
        async (tx) => {
          const made = await inc.openIn(tx, "backup:2026-12-26", incident());
          tx.markAudited();
          return made;
        },
        { action: "test.job" },
      );
    const first = await run();
    expect(first?.number).toMatch(/^INC-2026-/);
    expect(await run()).toBeNull();
    // A person answers for it, not the job.
    expect((await inc.get(owner, first!.id)).entries[0]!.by).toBe("svc_alarm");
  });

  it("makes a draft and stores nothing", async () => {
    const { id } = await inc.open(owner, incident());
    const d = await inc.draft(checker, id, INCIDENT_DRAFTS.people, { organisation: "Example Ltd" });
    expect(d.body).toContain("with Example Ltd");
    expect(d.missing).toContain("what_you_can_do");
    expect((await inc.get(owner, id)).entries).toHaveLength(1);
  });

  it("holds against SQL: no change, no removal, no other author, no lone second person", async () => {
    const { id } = await inc.open(owner, incident());
    const { entryId } = await inc.notNeeded(owner, id, no);
    const sql = (ctx: KernelContext, q: string, p: unknown[] = []) =>
      db.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(q, p);
          tx.markAudited();
        },
        { action: "test.sql" },
      );
    for (const q of [
      "update trust.incident_entry set body = '{}'",
      "delete from trust.incident_entry",
      "update trust.incident set number = 'INC-2026-999999'",
      "delete from trust.incident",
    ]) {
      expect(await code(sql(owner, q))).not.toBe("ok");
      await expect(db.admin.query(q)).rejects.toThrow();
    }
    const add = (ctx: KernelContext, kind: string, by: string, ref: string | null) =>
      code(
        sql(
          ctx,
          `insert into trust.incident_entry (id, tenant_id, incident_id, seq, kind, ref, body, written_by)
           values ($1, $2, $3, 3, $4, $5, '{}', $6)`,
          [newId("ien"), A, id, kind, ref, by],
        ),
      );
    expect(await add(owner, "confirmed", "usr_owner", entryId)).toBe("42501");
    expect(await add(owner, "confirmed", "usr_admin", entryId)).toBe("42501");
    expect(await add(admin, "confirmed", "usr_admin", null)).toBe("23514");
    expect(await add(admin, "confirmed", "usr_admin", entryId)).toBe("ok");
  });
});
