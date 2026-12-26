// An incident at the provider: the record, the tenants it affects, the notice to each and its clock
// (Finbyx PR-FBX-111; migration trust/0003; R1-D-653). The same for every product:
//   record / raiseFromJob  an operator, or a job that found it, enters it in the platform tenant with
//                          the time the provider detected it. Every clock starts there.
//   addTenants             a tenant found to be affected later.
//   withdrawTenants        a tenant that was recorded by mistake: no notice, no clock.
//   requestNotice          an operator writes the notice to one tenant. It waits in the platform
//                          tenant: the affected tenant cannot see, cancel or be reminded of it.
//   openNotice             the second operator reads it (`openForChecker`; each reading is ledgered).
//   decideNotice           the second operator approves or rejects. An approval writes the notice in
//                          the tenant, its Work Inbox task and what the product opens from it, in one
//                          transaction of that tenant; the request is marked as done after it. If that
//                          last step fails, approving again finds the notice and sends no second one.
//   incidents              the operators' list with the clock; `overdue` for an alarm.
//   notices                the tenant's own view.
// Nothing here reports to an authority: the tenant's own people decide, file and record that.
// The ledger holds ids, codes and times, never the title or the text.
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type {
  AuditSink,
  HumanQueue,
  KernelContext,
  MutationKernel,
  Tx,
} from "@infrabyx/contracts/kernel";
import {
  INCIDENT_NOTICE_WINDOW_MS,
  incidentNoticeDueAt,
  incidentReportDueAt,
  ProviderIncidentId,
  ProviderIncidentInput,
  type ProviderIncidentNotice,
  ProviderIncidentNoticeInput,
  ProviderIncidentTenantsInput,
  ProviderIncidentWithdrawalInput,
  type ProviderIncidentView,
} from "@infrabyx/contracts/provider-incident";
import { newId } from "@infrabyx/crypto";
import { ConflictError, NotFoundError, type ApprovalsEngine } from "@infrabyx/tenancy";

export const INCIDENT_RECORD_ACTION = "trust.incident.record";
export const INCIDENT_WITHDRAW_ACTION = "trust.incident.withdraw";
export const INCIDENT_NOTICE_ACTION = "trust.incident.notice";
export const INCIDENT_NOTICE_REQUEST_ACTION = "trust.incident.notice_request";
/** Who records an incident, and writes or approves a notice: the provider's own people. */
export const INCIDENT_OPERATOR_ROLES = ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"] as const;
/** Who reads the notices in the tenant, unless the product names others. */
export const INCIDENT_READER_ROLES = ["ORG_OWNER", "ORG_ADMIN", "ORG_AUDITOR_RO"] as const;

type Severity = ProviderIncidentInput["severity"];
type IncidentClass = ProviderIncidentInput["class"];
type IncidentStatus = ProviderIncidentNoticeInput["status"];

export interface ProviderIncidentsOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** With `fieldCrypto`: the text waits sealed in the request. */
  approvals: ApprovalsEngine;
  /** Raises the tenant's task (`@infrabyx/workflow`). */
  inbox: HumanQueue;
  /** The page of the tenant's notices, a path in the product's app. */
  deepLink: string;
  /** The role the task goes to; `ORG_OWNER` unless given. */
  taskRole?: string;
  readerRoles?: readonly string[];
  /**
   * The product's part, in the notice's transaction and the tenant's context: publish
   * `SecurityIncidentNotified` (`securityIncidentOf`), send mail through NOTIFY, and open its own
   * record when `openCase` is asked for. Answers the references of what it opened. It works on `tx`
   * only: a write in the platform tenant from here waits for the approval, which waits for the hook.
   */
  onNotice?: (
    tx: Tx,
    notice: ProviderIncidentNotice,
    o: { openCase: boolean },
  ) => Promise<readonly string[] | void>;
  now?: () => Date;
}

const ISO = (c: string) => `to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
type Row = Record<string, unknown>;
const NOTICE_COLUMNS = `id, incident_id, seq, ${ISO("detected_at")} as detected_at, ${ISO("due_at")} as due_at,
  ${ISO("notified_at")} as notified_at, late, severity, class, status, affected_data, known, not_known, opened`;
const toNotice = (r: Row): ProviderIncidentNotice => ({
  id: String(r.id),
  incidentId: String(r.incident_id),
  seq: Number(r.seq),
  detectedAt: String(r.detected_at),
  dueAt: String(r.due_at),
  notifiedAt: String(r.notified_at),
  late: r.late === true,
  reportDueAt: incidentReportDueAt(String(r.detected_at)),
  severity: r.severity as Severity,
  class: r.class as IncidentClass,
  status: r.status as IncidentStatus,
  affectedData: r.affected_data as string[],
  known: String(r.known),
  notKnown: String(r.not_known),
  opened: r.opened as string[],
});

export class ProviderIncidents {
  constructor(private readonly o: ProviderIncidentsOptions) {
    o.approvals.register(INCIDENT_NOTICE_ACTION, {
      checkerRoles: INCIDENT_OPERATOR_ROLES,
      platformCheckerRoles: INCIDENT_OPERATOR_ROLES,
      peopleOnly: true,
      execute: (tx, payload, request) => this.approved(tx, payload, request.makerId, request.id),
    });
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  /** One of the provider's people, in person, from the platform tenant. */
  private operator(caller: KernelContext): void {
    const roles = caller.principal.roles;
    if (
      caller.scope !== "platform" ||
      caller.tenantId !== PLATFORM_TENANT_ID ||
      caller.principal.type !== "user" ||
      caller.act ||
      caller.breakGlassGrantId ||
      caller.elevationGrantId ||
      !INCIDENT_OPERATOR_ROLES.some((r) => roles.includes(r))
    )
      throw new IpbError("IPB-SEC-005", {
        detail: `only ${INCIDENT_OPERATOR_ROLES.join(" or ")}, in person, from the platform`,
      });
  }

  /** The same person in the affected tenant, where its notice is. */
  private inTenant(c: KernelContext, tenantId: string): KernelContext {
    return {
      tenantId,
      principal: c.principal,
      scope: "platform",
      ...(c.traceId ? { traceId: c.traceId } : {}),
      ...(c.ip ? { ip: c.ip } : {}),
      ...(c.userAgent ? { userAgent: c.userAgent } : {}),
    };
  }

  // ---- the record ------------------------------------------------------------------------------

  async record(caller: KernelContext, input: unknown): Promise<{ incidentId: string }> {
    this.operator(caller);
    return { incidentId: (await this.enter(caller, ProviderIncidentInput.parse(input), null))! };
  }

  /**
   * What a platform job found, such as a backup that failed: entered once for its `key`. Null when it
   * was entered before. The job tells nobody; an operator writes the notices.
   */
  async raiseFromJob(caller: KernelContext, key: string, input: unknown): Promise<string | null> {
    if (
      caller.scope !== "platform" ||
      caller.tenantId !== PLATFORM_TENANT_ID ||
      caller.principal.type !== "service"
    )
      throw new IpbError("IPB-SEC-005", { detail: "only the platform's own job raises it" });
    if (!/^[A-Za-z0-9_.:/-]{3,120}$/.test(key))
      throw new RangeError("an incident's key is 3 to 120 characters of [A-Za-z0-9_.:/-]");
    return this.enter(caller, ProviderIncidentInput.parse(input), key);
  }

  private enter(
    caller: KernelContext,
    i: ProviderIncidentInput,
    key: string | null,
  ): Promise<string | null> {
    if (Date.parse(i.detectedAt) > this.now().getTime() + 5 * 60_000)
      throw new ConflictError("an incident is not detected in the future");
    return this.o.kernel.mutate(
      caller,
      async (tx) => {
        const r = await tx.query<{ id: string }>(
          `insert into trust.provider_incident (id, detected_at, severity, class, title, source_key, recorded_by)
           values ($1, $2::timestamptz, $3, $4, $5, $6, $7)
           on conflict (source_key) do nothing returning id`,
          [newId("pic"), i.detectedAt, i.severity, i.class, i.title, key, tx.ctx.principal.id],
        );
        const id = r.rows[0]?.id ?? null;
        if (id) await this.addIn(tx, id, i.tenantIds);
        await this.o.audit.record(tx, {
          action: INCIDENT_RECORD_ACTION,
          resourceType: "provider_incident",
          resourceId: id ?? key!,
          after: id
            ? {
                detected_at: i.detectedAt,
                severity: i.severity,
                class: i.class,
                tenants: i.tenantIds.length,
                ...(key ? { key } : {}),
              }
            : { seen_again: true },
        });
        return id;
      },
      { action: INCIDENT_RECORD_ACTION },
    );
  }

  /** Tenants found to be affected later. The clock does not start again for them. */
  async addTenants(
    caller: KernelContext,
    incidentId: string,
    input: unknown,
  ): Promise<{ added: number }> {
    this.operator(caller);
    const id = ProviderIncidentId.parse(incidentId);
    const { tenantIds } = ProviderIncidentTenantsInput.parse(input);
    return this.o.kernel.mutate(
      caller,
      async (tx) => {
        await this.incidentIn(tx, id);
        const added = await this.addIn(tx, id, tenantIds);
        await this.o.audit.record(tx, {
          action: INCIDENT_RECORD_ACTION,
          resourceType: "provider_incident",
          resourceId: id,
          after: { tenants_added: added },
        });
        return { added };
      },
      { action: INCIDENT_RECORD_ACTION },
    );
  }

  private async addIn(tx: Tx, incidentId: string, wanted: readonly string[]): Promise<number> {
    const known = await tx.query<{ id: string }>(
      "select id from tenancy.tenant where id = any($1::text[]) and status <> 'deleted'",
      [wanted],
    );
    const have = new Set(known.rows.map((r) => r.id));
    const missing = wanted.filter((t) => !have.has(t));
    if (missing.length) throw new NotFoundError(`tenant ${missing.slice(0, 5).join(", ")}`);
    const r = await tx.query(
      `insert into trust.provider_incident_tenant (id, incident_id, affected_tenant_id, recorded_by)
       select x.id, $1, x.tenant, $4 from unnest($2::text[], $3::text[]) as x (id, tenant)
       on conflict (incident_id, affected_tenant_id) do nothing returning id`,
      [incidentId, wanted.map(() => newId("pia")), wanted, tx.ctx.principal.id],
    );
    return r.rows.length;
  }

  /**
   * Tenants that were recorded by mistake and were sent no notice. Their row stays and says so; the
   * clock and the alarm leave them out. A wrong time or class is put right the same way: withdraw the
   * tenants and record the incident again.
   */
  async withdrawTenants(
    caller: KernelContext,
    incidentId: string,
    input: unknown,
  ): Promise<{ withdrawn: number }> {
    this.operator(caller);
    const id = ProviderIncidentId.parse(incidentId);
    const { tenantIds, reason } = ProviderIncidentWithdrawalInput.parse(input);
    return this.o.kernel.mutate(
      caller,
      async (tx) => {
        await this.incidentIn(tx, id);
        for (const t of [...tenantIds].sort()) await this.lockTenant(tx, id, t);
        const told = await tx.query<{ tenant_id: string }>(
          "select distinct tenant_id from trust.provider_incident_notice where incident_id = $1 and tenant_id = any($2::text[])",
          [id, tenantIds],
        );
        if (told.rows.length)
          throw new ConflictError(
            `${told.rows[0]!.tenant_id} was sent a notice: correct it with a further notice`,
          );
        const r = await tx.query(
          `insert into trust.provider_incident_withdrawal (id, incident_id, affected_tenant_id, reason, recorded_by)
           select x.id, $1, x.tenant, $4, $5 from unnest($2::text[], $3::text[]) as x (id, tenant)
             join trust.provider_incident_tenant t
               on t.incident_id = $1 and t.affected_tenant_id = x.tenant
           on conflict (incident_id, affected_tenant_id) do nothing returning id`,
          [id, tenantIds.map(() => newId("piw")), tenantIds, reason, tx.ctx.principal.id],
        );
        await this.o.audit.record(tx, {
          action: INCIDENT_WITHDRAW_ACTION,
          resourceType: "provider_incident",
          resourceId: id,
          after: { tenants_withdrawn: r.rows.length },
        });
        return { withdrawn: r.rows.length };
      },
      { action: INCIDENT_WITHDRAW_ACTION },
    );
  }

  /** One at a time for a tenant in an incident: a notice sent, or the tenant withdrawn. */
  private async lockTenant(tx: Tx, incidentId: string, tenantId: string): Promise<void> {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `trust.incident ${tenantId} ${incidentId}`,
    ]);
  }

  private async incidentIn(tx: Tx, id: string) {
    const r = await tx.query<{ detected_at: string; severity: Severity; class: IncidentClass }>(
      `select ${ISO("detected_at")} as detected_at, severity, class from trust.provider_incident where id = $1`,
      [id],
    );
    if (!r.rows[0]) throw new NotFoundError(`incident ${id}`);
    return r.rows[0];
  }

  /** The newest incidents (100 unless `limit` says fewer), each with its tenants and its clock. */
  async incidents(
    caller: KernelContext,
    o: { limit?: number } = {},
  ): Promise<ProviderIncidentView[]> {
    this.operator(caller);
    const limit = Math.min(Math.max(Math.trunc(o.limit ?? 100), 1), 100);
    return this.view(caller, "order by detected_at desc, id desc limit $1", [limit]);
  }

  async incident(caller: KernelContext, incidentId: string): Promise<ProviderIncidentView> {
    this.operator(caller);
    const id = ProviderIncidentId.parse(incidentId);
    const [v] = await this.view(caller, "where id = $1", [id]);
    if (!v) throw new NotFoundError(`incident ${id}`);
    return v;
  }

  private async view(caller: KernelContext, tail: string, params: unknown[]) {
    const now = this.now().getTime();
    const { rows, tenants, waiting } = await this.o.kernel.read(caller, async (tx) => {
      const rows = (
        await tx.query<Row>(
          `select id, ${ISO("detected_at")} as detected_at, severity, class, title
             from trust.provider_incident ${tail}`,
          params,
        )
      ).rows;
      const ids = rows.map((r) => r.id);
      const tenants = (
        await tx.query<Row>(
          `select t.incident_id, t.affected_tenant_id as tenant, ${ISO("f.notified_at")} as notified_at,
                  coalesce(f.late, false) as late, l.status, coalesce(l.seq, 0) as notices,
                  w.id is not null as withdrawn
             from trust.provider_incident_tenant t
             left join trust.provider_incident_withdrawal w
               on w.incident_id = t.incident_id and w.affected_tenant_id = t.affected_tenant_id
             left join trust.provider_incident_notice f
               on f.incident_id = t.incident_id and f.tenant_id = t.affected_tenant_id and f.seq = 1
             left join lateral (
               select n.status, n.seq from trust.provider_incident_notice n
                where n.incident_id = t.incident_id and n.tenant_id = t.affected_tenant_id
                order by n.seq desc limit 1) l on true
            where t.incident_id = any($1::text[]) order by t.affected_tenant_id`,
          [ids],
        )
      ).rows;
      // Only the request knows whether it was rejected or is over.
      const waiting = (
        await tx.query<Row>(
          `select d.incident_id, d.affected_tenant_id as tenant, d.approval_id, d.written_by,
                  ${ISO("d.written_at")} as written_at
             from trust.provider_incident_draft d
             join tenancy.approval_request r on r.id = d.approval_id and r.tenant_id = d.tenant_id
            where d.incident_id = any($1::text[]) and r.state = 'pending' and r.expires_at > $2::timestamptz
            order by d.written_at, d.id`,
          [ids, new Date(now).toISOString()],
        )
      ).rows;
      return { rows, tenants, waiting };
    });
    return rows.map((r): ProviderIncidentView => {
      const detectedAt = String(r.detected_at);
      const over = now > Date.parse(detectedAt) + INCIDENT_NOTICE_WINDOW_MS;
      return {
        incidentId: String(r.id),
        detectedAt,
        noticeDueAt: incidentNoticeDueAt(detectedAt),
        severity: r.severity as Severity,
        class: r.class as IncidentClass,
        title: String(r.title),
        tenants: tenants
          .filter((t) => t.incident_id === r.id)
          .map((t) => ({
            tenantId: String(t.tenant),
            notifiedAt: (t.notified_at as string | null) ?? null,
            late: t.late === true,
            overdue: t.notified_at === null && over && t.withdrawn !== true,
            withdrawn: t.withdrawn === true,
            status: (t.status as IncidentStatus | null) ?? null,
            notices: Number(t.notices),
          })),
        waiting: waiting
          .filter((d) => d.incident_id === r.id)
          .map((d) => ({
            tenantId: String(d.tenant),
            requestId: String(d.approval_id),
            writtenBy: String(d.written_by),
            writtenAt: String(d.written_at),
          })),
      };
    });
  }

  /**
   * For an alarm (a platform job, or an operator): every tenant without a first notice whose two
   * hours end within `withinMinutes` or are over, the most urgent first; at most 1,000.
   */
  async due(
    caller: KernelContext,
    o: { withinMinutes?: number } = {},
  ): Promise<{ incidentId: string; tenantId: string; dueAt: string; overdue: boolean }[]> {
    if (caller.principal.type !== "service") this.operator(caller);
    else if (caller.scope !== "platform" || caller.tenantId !== PLATFORM_TENANT_ID)
      throw new IpbError("IPB-SEC-005", { detail: "the clock is read in the platform tenant" });
    const now = this.now();
    const until = new Date(
      now.getTime() + (o.withinMinutes ?? 60) * 60_000 - INCIDENT_NOTICE_WINDOW_MS,
    );
    return this.o.kernel.read(caller, async (tx) =>
      (
        await tx.query<Row>(
          `select i.id, t.affected_tenant_id as tenant, ${ISO("i.detected_at")} as detected_at
             from trust.provider_incident i
             join trust.provider_incident_tenant t on t.incident_id = i.id
            where i.detected_at <= $1::timestamptz
              and not exists (select 1 from trust.provider_incident_notice n
                               where n.incident_id = i.id and n.tenant_id = t.affected_tenant_id)
              and not exists (select 1 from trust.provider_incident_withdrawal w
                               where w.incident_id = i.id and w.affected_tenant_id = t.affected_tenant_id)
            order by i.detected_at, i.id, t.affected_tenant_id limit 1000`,
          [until.toISOString()],
        )
      ).rows.map((r) => {
        const dueAt = incidentNoticeDueAt(String(r.detected_at));
        return {
          incidentId: String(r.id),
          tenantId: String(r.tenant),
          dueAt,
          overdue: now.getTime() > Date.parse(dueAt),
        };
      }),
    );
  }

  // ---- the notice ------------------------------------------------------------------------------

  /** Write the notice to one affected tenant. It goes out when a second person approves it. */
  async requestNotice(
    caller: KernelContext,
    incidentId: string,
    input: unknown,
  ): Promise<{ requestId: string }> {
    this.operator(caller);
    const id = ProviderIncidentId.parse(incidentId);
    const n = ProviderIncidentNoticeInput.parse(input);
    return this.o.kernel.mutate(
      caller,
      async (tx) => {
        const incident = await this.affected(tx, id, n.tenantId);
        const { id: requestId } = await this.o.approvals.request(tx, {
          action: INCIDENT_NOTICE_ACTION,
          riskClass: "R2",
          payload: { ...n, severity: n.severity ?? incident.severity, incidentId: id },
          payloadDataClass: "CONFIDENTIAL",
          summary: `Notice about incident ${id} to ${n.tenantId}`,
        });
        const draft = newId("pid");
        await tx.query(
          `insert into trust.provider_incident_draft (id, incident_id, affected_tenant_id, approval_id, written_by)
           values ($1, $2, $3, $4, $5)`,
          [draft, id, n.tenantId, requestId, tx.ctx.principal.id],
        );
        await this.o.audit.record(tx, {
          action: INCIDENT_NOTICE_REQUEST_ACTION,
          resourceType: "provider_incident_draft",
          resourceId: draft,
          after: {
            incident_id: id,
            affected_tenant_id: n.tenantId,
            approval_id: requestId,
            status: n.status,
          },
        });
        return { requestId };
      },
      { action: INCIDENT_NOTICE_REQUEST_ACTION },
    );
  }

  /** The incident, for a tenant that is recorded as affected and was not withdrawn. */
  private async affected(tx: Tx, incidentId: string, tenantId: string) {
    const incident = await this.incidentIn(tx, incidentId);
    const t = await tx.query<{ withdrawn: boolean }>(
      `select exists (select 1 from trust.provider_incident_withdrawal w
                       where w.incident_id = t.incident_id
                         and w.affected_tenant_id = t.affected_tenant_id) as withdrawn
         from trust.provider_incident_tenant t
        where t.incident_id = $1 and t.affected_tenant_id = $2`,
      [incidentId, tenantId],
    );
    if (!t.rows[0]) throw new ConflictError(`${tenantId} is not recorded as affected`);
    if (t.rows[0].withdrawn) throw new ConflictError(`${tenantId} was recorded by mistake`);
    return incident;
  }

  /** The text, for the second person. The writer is refused, and each reading is in the ledger. */
  async openNotice(
    caller: KernelContext,
    requestId: string,
  ): Promise<ProviderIncidentNoticeInput & { incidentId: string; detectedAt: string }> {
    this.operator(caller);
    const { incidentId, detectedAt } = await this.o.kernel.read(caller, async (tx) => {
      const d = await this.draft(tx, requestId);
      const i = await this.incidentIn(tx, d.incidentId);
      return { incidentId: d.incidentId, detectedAt: i.detected_at };
    });
    const { payload } = await this.o.approvals.openForChecker(caller, requestId);
    const { incidentId: _, ...n } = payload;
    return { ...ProviderIncidentNoticeInput.parse(n), incidentId, detectedAt };
  }

  /** The second person's decision; the engine refuses the writer (`IPB-SEC-007`). */
  async decideNotice(
    caller: KernelContext,
    requestId: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<{ sent: boolean }> {
    this.operator(caller);
    await this.o.kernel.read(caller, async (tx) => {
      const { tenantId } = await this.draft(tx, requestId);
      if (decision === "reject" && (await this.sent(tx, tenantId, requestId)))
        throw new ConflictError("this notice was sent: approve it again to close the request");
    });
    const r = await this.o.approvals.decide(caller, requestId, decision, reason);
    return { sent: r.state === "executed" };
  }

  /** What `requestNotice` wrote about a request. Another request, however it was made, has no row. */
  private async draft(tx: Tx, requestId: string) {
    const r = await tx.query<Row>(
      `select incident_id, affected_tenant_id, written_by from trust.provider_incident_draft
        where approval_id = $1`,
      [requestId],
    );
    const d = r.rows[0];
    if (!d) throw new NotFoundError(`notice ${requestId}`);
    return {
      incidentId: String(d.incident_id),
      tenantId: String(d.affected_tenant_id),
      writtenBy: String(d.written_by),
    };
  }

  private async sent(tx: Tx, tenantId: string, requestId: string): Promise<boolean> {
    const r = await tx.query(
      "select 1 from trust.provider_incident_notice where tenant_id = $1 and approval_id = $2",
      [tenantId, requestId],
    );
    return r.rows.length > 0;
  }

  /**
   * The approval's executor, in the platform tenant, however the approval was given: the same checks
   * as `decideNotice`, and what is sent goes by the record and the draft, not by the payload alone.
   */
  private async approved(
    tx: Tx,
    payload: Record<string, unknown>,
    makerId: string,
    approvalId: string,
  ): Promise<void> {
    this.operator(tx.ctx);
    const { incidentId, ...rest } = payload;
    const n = ProviderIncidentNoticeInput.parse(rest);
    const d = await this.draft(tx, approvalId);
    if (d.incidentId !== incidentId || d.tenantId !== n.tenantId || d.writtenBy !== makerId)
      throw new ConflictError("the request is not the notice that was written");
    // One person may appear as the user's id or as the subject of the sign-in: both are one person.
    const { id, subject } = tx.ctx.principal;
    const same = await tx.query(
      `select 1 from tenancy."user" where $1 in (id, idp_subject)
          and (id = any($2::text[]) or idp_subject = any($2::text[]))`,
      [makerId, [id, ...(subject ? [subject] : [])]],
    );
    if (same.rows.length || makerId === subject)
      throw new IpbError("IPB-SEC-007", { meta: { request_id: approvalId } });
    // Held until the approval ends; the notice below is on a connection of its own.
    await this.lockTenant(tx, d.incidentId, n.tenantId);
    const incident = await this.affected(tx, d.incidentId, n.tenantId);
    await this.o.kernel.mutate(
      this.inTenant(tx.ctx, n.tenantId),
      (at) => this.send(at, d.incidentId, incident, n, makerId, approvalId),
      { action: INCIDENT_NOTICE_ACTION },
    );
  }

  private async send(
    tx: Tx,
    id: string,
    incident: { detected_at: string; severity: Severity; class: IncidentClass },
    n: ProviderIncidentNoticeInput,
    writtenBy: string,
    approvalId: string,
  ): Promise<void> {
    if (await this.sent(tx, n.tenantId, approvalId)) {
      await this.o.audit.record(tx, {
        action: INCIDENT_NOTICE_ACTION,
        resourceType: "provider_incident",
        resourceId: id,
        after: { approval_id: approvalId, sent_before: true },
      });
      return;
    }
    const last = await tx.query<{ seq: number }>(
      "select coalesce(max(seq), 0)::int as seq from trust.provider_incident_notice where tenant_id = $1 and incident_id = $2",
      [n.tenantId, id],
    );
    const seq = last.rows[0]!.seq + 1;
    const detectedAt = incident.detected_at;
    const notifiedAt = this.now().toISOString();
    const dueAt = incidentNoticeDueAt(detectedAt);
    const late = seq === 1 && Date.parse(notifiedAt) > Date.parse(dueAt);
    const notice: ProviderIncidentNotice = {
      id: newId("pnt"),
      incidentId: id,
      seq,
      detectedAt,
      dueAt,
      notifiedAt,
      late,
      reportDueAt: incidentReportDueAt(detectedAt),
      severity: n.severity ?? incident.severity,
      class: incident.class,
      status: n.status,
      affectedData: n.affectedData,
      known: n.known,
      notKnown: n.notKnown,
      opened: [],
    };
    const opened = [...((await this.o.onNotice?.(tx, notice, { openCase: n.openCase })) ?? [])];
    if (n.openCase && opened.length === 0)
      throw new ConflictError("a record was asked for, and the product opened none");
    await tx.query(
      `insert into trust.provider_incident_notice (id, tenant_id, incident_id, seq, detected_at, due_at,
         notified_at, late, severity, class, status, affected_data, known, not_known, opened,
         approval_id, written_by, approved_by)
       values ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7::timestamptz, $8, $9, $10, $11,
         $12::text[], $13, $14, $15::text[], $16, $17, $18)`,
      [
        notice.id,
        n.tenantId,
        id,
        seq,
        detectedAt,
        dueAt,
        notifiedAt,
        late,
        notice.severity,
        notice.class,
        n.status,
        n.affectedData,
        n.known,
        n.notKnown,
        opened,
        approvalId,
        writtenBy,
        tx.ctx.principal.id,
      ],
    );
    await this.o.inbox.raise(tx, {
      type: "task",
      productModule: "trust",
      recordRef: id,
      title:
        seq === 1
          ? "An incident at your provider affects you: read the notice"
          : "More about the incident at your provider: read the notice",
      assignee: { kind: "role", id: this.o.taskRole ?? "ORG_OWNER" },
      severity: notice.severity === "SEV1" || notice.severity === "SEV2" ? "critical" : "warning",
      actionHint: "read_incident_notice",
      deepLink: this.o.deepLink,
      helpKey: "hlp.trust.incident_notice",
    });
    await this.o.audit.record(tx, {
      action: INCIDENT_NOTICE_ACTION,
      resourceType: "provider_incident_notice",
      resourceId: notice.id,
      after: {
        incident_id: id,
        seq,
        detected_at: detectedAt,
        notified_at: notifiedAt,
        late,
        severity: notice.severity,
        class: notice.class,
        status: n.status,
        opened: opened.length,
        approval_id: approvalId,
        written_by: writtenBy,
      },
    });
  }

  /** The tenant's own view: the notices it was sent, the newest first; at most 200. */
  async notices(ctx: KernelContext): Promise<ProviderIncidentNotice[]> {
    const readers = this.o.readerRoles ?? INCIDENT_READER_ROLES;
    if (
      ctx.scope === "platform" ||
      ctx.principal.type !== "user" ||
      !ctx.principal.roles.some((r) => readers.includes(r))
    )
      throw new IpbError("IPB-UX-011", { detail: `needs one of ${readers.join(", ")}` });
    return this.o.kernel.read(ctx, async (tx) =>
      (
        await tx.query<Row>(
          `select ${NOTICE_COLUMNS} from trust.provider_incident_notice
            where tenant_id = $1 order by recorded_at desc, id desc limit 200`,
          [ctx.tenantId],
        )
      ).rows.map(toNotice),
    );
  }
}
