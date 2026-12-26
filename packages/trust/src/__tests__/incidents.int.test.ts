// An incident at the provider and its notices, on PostgreSQL (Finbyx PR-FBX-111; trust/0003).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InboxItemInput, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { securityIncidentOf, type ProviderIncidentNotice } from "@infrabyx/contracts";
import { LocalKms, localTenantKeyId } from "@infrabyx/crypto";
import { ApprovalsEngine, FieldCrypto } from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { platformContext, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { ProviderIncidents } from "../index.js";

const A = "tnt_a";
const B = "tnt_b";
const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-26T04:00:00Z");
let db: TestDatabase;
let now = T0;
let inc: ProviderIncidents;
let approvals: ApprovalsEngine;
const raised: InboxItemInput[] = [];
let hook:
  ((tx: Tx, n: ProviderIncidentNotice, o: { openCase: boolean }) => Promise<string[]>) | undefined;
const one = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_one");
const two = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_two");
const job: KernelContext = {
  tenantId: "tnt_platform",
  scope: "platform",
  principal: { id: "svc_backup", type: "service", roles: ["PLT_SUPER_ADMIN"] },
};
const incident = (over: object = {}) => ({
  detectedAt: new Date(T0).toISOString(),
  severity: "SEV2",
  class: "DATA_BREACH",
  title: "Backup copied to a wrong place",
  tenantIds: [A],
  ...over,
});
const text = (over: object = {}) => ({
  tenantId: A,
  status: "OPEN",
  affectedData: ["CONTACT_DETAILS"],
  known: "A copy of a backup was in the wrong place for ten minutes.",
  notKnown: "Whether anybody read it.",
  openCase: false,
  ...over,
});
const send = async (id: string, over: object = {}) => {
  const { requestId } = await inc.requestNotice(one, id, text(over));
  await inc.decideNotice(two, requestId, "approve");
  return requestId;
};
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
  approvals = new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    product: "REF",
    fieldCrypto: new FieldCrypto({ kms: new LocalKms(), keyIdFor: localTenantKeyId }),
  });
  inc = new ProviderIncidents({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    inbox: {
      raise: async (_tx, item) => {
        raised.push(item);
        return { id: "inb_1" };
      },
    },
    deepLink: "/settings/security/incidents",
    onNotice: (tx, n, o) => hook?.(tx, n, o) ?? Promise.resolve([]),
    now: () => new Date(now),
  });
});
afterAll(async () => {
  await db?.end();
});

describe("ProviderIncidents (PR-FBX-111)", () => {
  it("passes the row-security lint", async () => {
    expect(await lintRls(db.admin, { schemas: ["trust"] })).toEqual([]);
  });

  it("records an incident and tells a tenant when a second person approves, in time", async () => {
    const { incidentId } = await inc.record(one, incident());
    now = T0 + HOUR;
    const { requestId } = await inc.requestNotice(one, incidentId, text());
    expect(await inc.incident(one, incidentId)).toMatchObject({
      noticeDueAt: "2026-12-26T06:00:00.000Z",
      tenants: [{ tenantId: A, notifiedAt: null, overdue: false, status: null, notices: 0 }],
      waiting: [{ tenantId: A, requestId, writtenBy: "usr_one" }],
    });
    // The tenant sees nothing of a notice that waits, in the service or in the table.
    const owner = withTenant(A, ["ORG_OWNER"]);
    expect(await inc.notices(owner)).toEqual([]);
    for (const t of ["provider_incident", "provider_incident_tenant", "provider_incident_draft"])
      expect(
        (await db.kernel.read(owner, (tx) => tx.query(`select 1 from trust.${t}`))).rows,
        t,
      ).toEqual([]);
    expect(
      (await db.kernel.read(owner, (tx) => tx.query("select 1 from tenancy.approval_request")))
        .rows,
    ).toEqual([]);
    expect(await code(approvals.get(owner, requestId))).not.toBe("ok");
    expect(await code(approvals.cancel(owner, requestId))).not.toBe("ok");
    expect(
      (
        await db.admin.query("select 1 from audit.ledger where tenant_id = $1 and action like $2", [
          A,
          "trust.incident%",
        ])
      ).rows,
    ).toEqual([]);

    expect(await code(inc.openNotice(one, requestId))).toBe("IPB-SEC-007");
    expect(await inc.openNotice(two, requestId)).toEqual({
      ...text(),
      severity: "SEV2",
      incidentId,
      detectedAt: "2026-12-26T04:00:00.000Z",
    });
    expect(await code(inc.decideNotice(one, requestId, "approve"))).toBe("IPB-SEC-007");
    raised.length = 0;
    expect(await inc.decideNotice(two, requestId, "approve")).toEqual({ sent: true });
    expect(raised).toMatchObject([
      { type: "task", recordRef: incidentId, severity: "critical", assignee: { id: "ORG_OWNER" } },
    ]);
    const [n] = await inc.notices(owner);
    expect(n).toMatchObject({
      incidentId,
      seq: 1,
      late: false,
      notifiedAt: "2026-12-26T05:00:00.000Z",
      reportDueAt: "2026-12-26T10:00:00.000Z",
      severity: "SEV2",
      class: "DATA_BREACH",
      known: text().known,
      opened: [],
    });
    expect(securityIncidentOf(n!)).toEqual({
      incident_id: incidentId,
      update_seq: 1,
      detected_at: "2026-12-26T04:00:00.000Z",
      class: "DATA_BREACH",
      affected_data_categories: ["CONTACT_DETAILS"],
      status: "OPEN",
      notified_re_at: "2026-12-26T05:00:00.000Z",
    });
    expect(await inc.notices(withTenant(B, ["ORG_OWNER"]))).toEqual([]);
    // A later notice only adds: no clock.
    now = T0 + 30 * HOUR;
    await send(incidentId, { status: "CLOSED", severity: "SEV4" });
    expect((await inc.notices(owner)).map((x) => [x.seq, x.late, x.status, x.severity])).toEqual([
      [2, false, "CLOSED", "SEV4"],
      [1, false, "OPEN", "SEV2"],
    ]);
    expect(await inc.incident(two, incidentId)).toMatchObject({
      tenants: [{ status: "CLOSED", notices: 2, late: false }],
      waiting: [],
    });
    const ledger = await db.admin.query<{ x: string }>(
      "select l::text as x from audit.ledger l where l::text like '%incident%'",
    );
    expect(ledger.rows.length).toBeGreaterThan(4);
    expect(ledger.rows.map((r) => r.x).join("\n")).not.toMatch(/wrong place|anybody read/);
  });

  it("keeps the clock: due, overdue and a notice that is late", async () => {
    now = T0;
    const { incidentId } = await inc.record(one, incident({ tenantIds: [A, B] }));
    const mine = async (o?: object) =>
      (await inc.due(job, o)).filter((d) => d.incidentId === incidentId);
    expect(await mine()).toEqual([]);
    expect(await mine({ withinMinutes: 120 })).toHaveLength(2);
    now = T0 + 2 * HOUR + 1;
    await send(incidentId);
    expect((await inc.notices(withTenant(A, ["ORG_ADMIN"])))[0]).toMatchObject({ late: true });
    expect(await mine()).toEqual([
      { incidentId, tenantId: B, dueAt: "2026-12-26T06:00:00.000Z", overdue: true },
    ]);
    expect((await inc.incidents(one)).find((i) => i.incidentId === incidentId)?.tenants).toEqual([
      expect.objectContaining({ tenantId: A, late: true, overdue: false }),
      expect.objectContaining({ tenantId: B, late: false, overdue: true }),
    ]);
  });

  it("opens the product's record in the same transaction, or sends nothing", async () => {
    now = T0;
    const { incidentId } = await inc.record(one, incident());
    const { requestId } = await inc.requestNotice(one, incidentId, text({ openCase: true }));
    expect(await code(inc.decideNotice(two, requestId, "approve"))).toBe("ConflictError");
    hook = async () => {
      throw new Error("the product is away");
    };
    await expect(inc.decideNotice(two, requestId, "approve")).rejects.toThrow(/away/);
    expect((await inc.incident(one, incidentId)).tenants[0]!.notices).toBe(0);
    const seen: string[] = [];
    hook = async (tx, n, o) => {
      seen.push(tx.ctx.tenantId, String(n.seq), String(o.openCase));
      return ["case_1"];
    };
    await inc.decideNotice(two, requestId, "approve");
    hook = undefined;
    expect(seen).toEqual([A, "1", "true"]);
    expect((await inc.notices(withTenant(A, ["ORG_OWNER"])))[0]!.opened).toEqual(["case_1"]);
  });

  it("enters a job's finding once, and tenants found later", async () => {
    now = T0;
    const id = await inc.raiseFromJob(job, "backup:2026-12-26", incident({ tenantIds: [B] }));
    expect(id).toMatch(/^pic_/);
    expect(await inc.raiseFromJob(job, "backup:2026-12-26", incident())).toBeNull();
    expect(await inc.addTenants(one, id!, { tenantIds: [A, B] })).toEqual({ added: 1 });
    expect((await inc.incident(one, id!)).tenants.map((t) => t.tenantId)).toEqual([A, B]);
    expect(await code(inc.addTenants(one, id!, { tenantIds: ["tnt_nobody"] }))).toBe(
      "NotFoundError",
    );
    // A rejected notice no longer waits.
    const { requestId } = await inc.requestNotice(one, id!, text({ tenantId: B }));
    expect(await inc.decideNotice(two, requestId, "reject", "not clear")).toEqual({
      sent: false,
    });
    expect((await inc.incident(one, id!)).waiting).toEqual([]);
  });

  it("is for the provider's own people in person; a tenant's people only read their notices", async () => {
    now = T0;
    const { incidentId } = await inc.record(one, incident());
    for (const who of [
      withTenant(A, ["ORG_OWNER"]),
      platformContext(["PLT_SUPPORT"]),
      platformContext(["PLT_SUPER_ADMIN"], A),
      { ...one, act: { sub: "usr_x", sessionId: "s" } },
      { ...one, breakGlassGrantId: "bgl_1" },
      { ...one, principal: { ...one.principal, type: "agent" as const } },
      job,
    ]) {
      expect(await code(inc.record(who, incident()))).toBe("IPB-SEC-005");
      expect(await code(inc.incidents(who))).toBe("IPB-SEC-005");
      expect(await code(inc.requestNotice(who, incidentId, text()))).toBe("IPB-SEC-005");
    }
    expect(await code(inc.raiseFromJob(one, "a:b", incident()))).toBe("IPB-SEC-005");
    expect(await code(inc.notices(withTenant(A, ["ORG_MEMBER"])))).toBe("IPB-UX-011");
    expect(await code(inc.notices(platformContext(["PLT_SUPER_ADMIN"], A)))).toBe("IPB-UX-011");
    // Another request of the tenant is not a notice.
    expect(await code(inc.requestNotice(one, incidentId, text({ tenantId: B })))).toBe(
      "ConflictError",
    );
  });

  it("is approved by a second person in person, however the approval is given", async () => {
    now = T0;
    const { incidentId } = await inc.record(one, incident());
    const { requestId } = await inc.requestNotice(one, incidentId, text());
    for (const who of [
      { ...job, principal: { ...job.principal, roles: ["PLT_SECURITY_OFFICER"] } },
      { ...two, breakGlassGrantId: "bgl_1" },
      { ...two, elevationGrantId: "elv_1" },
    ])
      expect(await code(approvals.decide(who, requestId, "approve"))).not.toBe("ok");
    expect((await inc.incident(one, incidentId)).tenants[0]!.notices).toBe(0);
    // The generic page of approvals sends it too.
    expect((await approvals.decide(two, requestId, "approve")).state).toBe("executed");
    expect((await inc.incident(one, incidentId)).tenants[0]!.notices).toBe(1);
  });

  it("knows one person under the user's id and under the subject", async () => {
    now = T0;
    await db.admin.query(
      `insert into tenancy."user" (id, idp_subject) values ('usr_01JB0000000000000000000001', 'kc-sub-1')`,
    );
    const roles = ["PLT_SECURITY_OFFICER"];
    const asUser = {
      ...one,
      principal: {
        id: "usr_01JB0000000000000000000001",
        subject: "kc-sub-1",
        type: "user" as const,
        roles,
      },
    };
    const asSubject = {
      ...one,
      principal: { id: "kc-sub-1", subject: "kc-sub-1", type: "user" as const, roles },
    };
    for (const [writer, approver] of [
      [asUser, asSubject],
      [asSubject, asUser],
    ] as const) {
      const { incidentId } = await inc.record(writer, incident());
      const { requestId } = await inc.requestNotice(writer, incidentId, text());
      expect(await code(inc.decideNotice(approver, requestId, "approve"))).toBe("IPB-SEC-007");
      expect((await inc.incident(one, incidentId)).tenants[0]!.notices).toBe(0);
    }
  });

  it("sends only what requestNotice wrote", async () => {
    now = T0;
    const { incidentId } = await inc.record(one, incident());
    for (const ctx of [one, withTenant(A, ["ORG_OWNER"])]) {
      const { id } = await db.kernel.mutate(
        ctx,
        (tx) =>
          approvals.request(tx, {
            action: "trust.incident.notice",
            riskClass: "R2",
            payload: { ...text(), severity: "SEV2", incidentId },
            payloadDataClass: "CONFIDENTIAL",
            summary: "x",
          }),
        { action: "test.request" },
      );
      expect(await code(inc.openNotice(two, id))).toBe("NotFoundError");
      expect(await code(inc.decideNotice(two, id, "approve"))).toBe("NotFoundError");
      expect(
        await code(approvals.decide({ ...two, tenantId: ctx.tenantId }, id, "approve")),
      ).not.toBe("ok");
    }
    expect((await inc.incident(one, incidentId)).tenants[0]!.notices).toBe(0);
  });

  it("sends once when the last step of the approval failed", async () => {
    now = T0;
    const { incidentId } = await inc.record(one, incident());
    const { requestId } = await inc.requestNotice(one, incidentId, text());
    await expect(
      db.kernel.ambient(
        two,
        async () => {
          await inc.decideNotice(two, requestId, "approve");
          throw new Error("the connection is lost");
        },
        { action: "test.lost" },
      ),
    ).rejects.toThrow(/lost/);
    const notices = async () => (await inc.incident(one, incidentId)).tenants[0]!.notices;
    expect(await notices()).toBe(1);
    expect(await code(inc.decideNotice(two, requestId, "reject", "no"))).toBe("ConflictError");
    expect(await inc.decideNotice(two, requestId, "approve")).toEqual({ sent: true });
    expect(await notices()).toBe(1);
    expect((await inc.incident(one, incidentId)).waiting).toEqual([]);
  });

  it("takes a tenant out that was recorded by mistake, and says so", async () => {
    now = T0;
    await db.admin.query(
      "insert into tenancy.tenant (id, product, name, status, deleted_at) values ('tnt_gone', 'LD', 'G', 'deleted', now()) on conflict do nothing",
    );
    expect(await code(inc.record(one, incident({ tenantIds: ["tnt_gone"] })))).toBe(
      "NotFoundError",
    );
    const { incidentId } = await inc.record(one, incident({ tenantIds: [A, B] }));
    const { requestId } = await inc.requestNotice(one, incidentId, text({ tenantId: B }));
    await send(incidentId);
    const out = { tenantIds: [B], reason: "Another customer was meant" };
    expect(await code(inc.withdrawTenants(job, incidentId, out))).toBe("IPB-SEC-005");
    expect(await code(inc.withdrawTenants(one, incidentId, { ...out, tenantIds: [A] }))).toBe(
      "ConflictError",
    );
    expect(await inc.withdrawTenants(one, incidentId, out)).toEqual({ withdrawn: 1 });
    expect(await inc.withdrawTenants(one, incidentId, out)).toEqual({ withdrawn: 0 });
    now = T0 + 5 * HOUR;
    expect((await inc.incident(one, incidentId)).tenants).toMatchObject([
      { tenantId: A, withdrawn: false },
      { tenantId: B, withdrawn: true, overdue: false },
    ]);
    expect((await inc.due(job)).filter((d) => d.incidentId === incidentId)).toEqual([]);
    expect(await code(inc.decideNotice(two, requestId, "approve"))).toBe("ConflictError");
    expect(await code(inc.requestNotice(one, incidentId, text({ tenantId: B })))).toBe(
      "ConflictError",
    );
  });

  it("refuses a wrong time, a wrong field, personal numbers in the text, and any later change", async () => {
    now = T0;
    const bad = async (p: Promise<unknown>) => expect(await code(p)).toBe("ZodError");
    expect(
      await code(inc.record(one, incident({ detectedAt: new Date(T0 + HOUR).toISOString() }))),
    ).toBe("ConflictError");
    await bad(inc.record(one, incident({ tenantIds: [A, A] })));
    await bad(inc.record(one, incident({ tenantIds: ["tnt_platform"] })));
    await bad(inc.record(one, incident({ severity: 1 })));
    const { incidentId } = await inc.record(one, incident());
    await bad(
      inc.requestNotice(one, incidentId, text({ known: "The person with PAN ABCDE1234F." })),
    );
    for (const gap of ["\n", "\r\n", "\t"])
      for (const n of ["ABCDE1234F", "234123412346"])
        await bad(inc.requestNotice(one, incidentId, text({ known: `The person:${gap}${n} now` })));
    await bad(inc.requestNotice(one, incidentId, text({ status: "DONE" })));
    await bad(inc.requestNotice(one, incidentId, text({ other: 1 })));
    await send(incidentId);
    for (const t of [
      "provider_incident",
      "provider_incident_tenant",
      "provider_incident_withdrawal",
      "provider_incident_draft",
      "provider_incident_notice",
    ]) {
      await expect(db.admin.query(`update trust.${t} set tenant_id = tenant_id`)).rejects.toThrow(
        /written once/,
      );
      await expect(db.admin.query(`delete from trust.${t}`)).rejects.toThrow(/written once/);
      await expect(db.admin.query(`truncate trust.${t} cascade`)).rejects.toThrow(/written once/);
    }
    // A tenant cannot write one either.
    await expect(
      db.kernel.mutate(
        withTenant(A, ["ORG_OWNER"]),
        (tx) =>
          tx.query(
            `insert into trust.provider_incident_draft (id, incident_id, affected_tenant_id, approval_id, written_by)
             values ('pid_01JB0000000000000000000001', $1, 'tnt_a', 'apr_1', 'usr_x')`,
            [incidentId],
          ),
        { action: "test.write" },
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
