// The record of an incident of the organisation itself (common part C4; migration trust/0005; R1-D-729;
// IPB-02 §02.4.8). `ProviderIncidents` is the other side: a provider that tells its tenants.
//   open / openIn     the incident, with the time at which it was noticed. Every clock starts there.
//   update            what is known now. The time only becomes earlier; a clock never gets more time.
//   told / takeBack   whom a person told, when and how; or that this entry was a mistake.
//   notNeeded / confirmNotNeeded  a clock that does not count: one person says why, another confirms.
//   list / get / due  the record with its clocks, and what an alarm should ring for.
//   draft             a text from the record, for a person to complete and to send.
// Nothing here sends: no mail, no report, no notice. The ledger holds ids, codes and times, never a text.
import type { BusinessCalendar } from "@infrabyx/contracts/calendar";
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import {
  IncidentEntryId,
  IncidentId,
  IncidentInput,
  IncidentNotNeeded,
  IncidentTakenBack,
  IncidentTold,
  IncidentUpdate,
  incidentClocks,
  incidentDraft,
  incidentOpenClocks,
  incidentView,
  type IncidentClock,
  type IncidentClockView,
  type IncidentDraft,
  type IncidentDraftTemplate,
  type IncidentEntry,
  type IncidentView,
} from "@infrabyx/contracts/incident";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { localDay } from "@infrabyx/contracts/calendar";
import { newId } from "@infrabyx/crypto";
import { ConflictError, NotFoundError } from "@infrabyx/tenancy";

/** Who writes the record of a tenant, besides the roles that a product names. */
export const INCIDENT_RECORD_ROLES = ["ORG_OWNER", "ORG_ADMIN"] as const;
/** Who writes the record of the platform's own organisation. */
export const INCIDENT_RECORD_PLATFORM_ROLES = [
  "PLT_SUPER_ADMIN",
  "PLT_SECURITY_OFFICER",
  "PLT_DPO",
] as const;
/** Who reads it, besides those who write. */
export const INCIDENT_RECORD_READERS = ["ORG_CHECKER", "ORG_AUDITOR_RO"] as const;

export interface IncidentsOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** Your clocks: `INCIDENT_CLOCKS.certIn` and others. An incident keeps those that it was opened with. */
  clocks: readonly IncidentClock[];
  /** Roles of the product that write too, such as a compliance officer. */
  roles?: readonly string[];
  /** Roles of the product that read. */
  readerRoles?: readonly string[];
  /** For clocks in working days; the calendar of the tenant. Without it such a clock says `now`. */
  calendar?: (
    tenantId: string,
  ) => BusinessCalendar | undefined | Promise<BusinessCalendar | undefined>;
  /**
   * Your own part, in the transaction of each entry, such as an item in the Work Inbox of your security
   * officer. It gets ids and codes. Do not send a notice about the incident from here.
   */
  onEntry?: (
    tx: Tx,
    e: { incidentId: string; number: string; entryId: string; kind: IncidentEntry["kind"] },
  ) => Promise<void>;
  now?: () => Date;
}

export interface IncidentDue {
  incidentId: string;
  number: string;
  severity: IncidentView["severity"];
  clock: string;
  to: string;
  state: "now" | "running" | "overdue";
  dueAt: string | null;
}

interface Row {
  incident_id: string;
  number: string;
  id: string;
  seq: number;
  kind: IncidentEntry["kind"];
  ref: string | null;
  body: unknown;
  written_by: string;
  written_at: Date;
}
type Held = { id: string; number: string; entries: IncidentEntry[] };

export class Incidents {
  private readonly clocks: IncidentClock[];
  constructor(private readonly o: IncidentsOptions) {
    this.clocks = incidentClocks(o.clocks);
    if (!this.clocks.length) throw new RangeError("name at least one clock");
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  /** A person of the organisation, in their own name. */
  private person(ctx: KernelContext, extra: readonly string[] = []): void {
    const platform = ctx.tenantId === PLATFORM_TENANT_ID;
    const roles = [
      ...(platform ? INCIDENT_RECORD_PLATFORM_ROLES : INCIDENT_RECORD_ROLES),
      ...(this.o.roles ?? []),
      ...extra,
    ];
    if (
      ctx.principal.type !== "user" ||
      ctx.act ||
      ctx.breakGlassGrantId ||
      ctx.elevationGrantId ||
      (ctx.scope === "platform") !== platform ||
      !roles.some((r) => ctx.principal.roles.includes(r))
    )
      throw new IpbError("IPB-SEC-005", {
        detail: `one of ${roles.join(", ")}, in person and in the organisation itself`,
      });
  }

  private reader(ctx: KernelContext): void {
    this.person(ctx, [...INCIDENT_RECORD_READERS, ...(this.o.readerRoles ?? [])]);
  }

  // ---- writing ---------------------------------------------------------------------------------

  /** Open the record. Answers its number, such as `INC-2027-000001`, once in each organisation. */
  async open(ctx: KernelContext, input: unknown): Promise<{ id: string; number: string }> {
    this.person(ctx);
    const action = "trust.incident_record.open";
    return this.o.kernel.mutate(ctx, async (tx) => (await this.enter(tx, input, null))!, {
      action,
    });
  }

  /**
   * The same inside a transaction of yours: what a job found, or a notice of a provider
   * (`ProviderIncidents.onNotice`), once for its `key`. Null when it was entered before. You have
   * checked who may do it.
   */
  async openIn(
    tx: Tx,
    key: string,
    input: unknown,
  ): Promise<{ id: string; number: string } | null> {
    if (!/^[A-Za-z0-9_.:/-]{3,120}$/.test(key))
      throw new RangeError("a key is 3 to 120 characters of [A-Za-z0-9_.:/-]");
    return this.enter(tx, input, key);
  }

  private async enter(tx: Tx, input: unknown, key: string | null) {
    const i = IncidentInput.parse(input);
    this.past(i.noticedAt, "noticedAt");
    if (i.occurredAt && Date.parse(i.occurredAt) > Date.parse(i.noticedAt))
      throw new ConflictError("an incident is noticed after it happened");
    const { tenantId } = tx.ctx;
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `trust.incident.number ${tenantId}`,
    ]);
    if (key) {
      const had = await tx.query(
        "select 1 from trust.incident where tenant_id = $1 and source_key = $2",
        [tenantId, key],
      );
      if (had.rows.length) return null;
    }
    const year = localDay(this.now()).slice(0, 4);
    const last = await tx.query<{ n: number }>(
      "select coalesce(max(right(number, 6)::int), 0) as n from trust.incident where tenant_id = $1 and left(number, 9) = $2",
      [tenantId, `INC-${year}-`],
    );
    const number = `INC-${year}-${String(last.rows[0]!.n + 1).padStart(6, "0")}`;
    const id = newId("inc");
    await tx.query(
      "insert into trust.incident (id, tenant_id, number, source_key) values ($1, $2, $3, $4)",
      [id, tenantId, number, key],
    );
    await this.write(
      tx,
      { id, number, entries: [] },
      "opened",
      { ...i, clocks: this.clocks },
      null,
      {
        noticed_at: i.noticedAt,
        severity: i.severity,
        class: i.class,
      },
    );
    return { id, number };
  }

  private past(t: string, what: string): void {
    if (Date.parse(t) > this.now().getTime() + 60_000)
      throw new ConflictError(`${what} is in the future`);
  }

  private async write(
    tx: Tx,
    on: Held,
    kind: IncidentEntry["kind"],
    body: object,
    ref: string | null,
    facts: Record<string, unknown>,
  ): Promise<string> {
    const entryId = newId("ien");
    const { principal, tenantId } = tx.ctx;
    await tx.query(
      `insert into trust.incident_entry (id, tenant_id, incident_id, seq, kind, ref, body, written_by, subject)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [
        entryId,
        tenantId,
        on.id,
        on.entries.length + 1,
        kind,
        ref,
        JSON.stringify(body),
        principal.id,
        principal.subject ?? null,
      ],
    );
    await this.o.audit.record(tx, {
      action: `trust.incident_record.${kind === "opened" ? "open" : kind}`,
      resourceType: "incident",
      resourceId: on.id,
      after: { number: on.number, entry: entryId, ...(ref ? { ref } : {}), ...facts },
    });
    await this.o.onEntry?.(tx, { incidentId: on.id, number: on.number, entryId, kind });
    return entryId;
  }

  /** One entry at a time for an incident, with the record as it stands. */
  private add(
    ctx: KernelContext,
    incidentId: string,
    kind: "update" | "told" | "not_needed" | "confirmed" | "taken_back",
    make: (
      v: IncidentView,
      tx: Tx,
    ) => { body: object; ref?: string; facts: Record<string, unknown> },
  ): Promise<{ entryId: string }> {
    this.person(ctx);
    const id = IncidentId.parse(incidentId);
    const action = `trust.incident_record.${kind}`;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `trust.incident ${tx.ctx.tenantId} ${id}`,
        ]);
        const [held] = await this.held(tx, "i.id = $2", [id]);
        if (!held) throw new NotFoundError(`incident ${id}`);
        const v = incidentView(held, await this.at(tx.ctx.tenantId));
        const e = make(v, tx);
        // Closed: only its opening again. So nobody can take the ground away under a closed record.
        if (v.status === "CLOSED" && !(kind === "update" && "status" in e.body))
          throw new ConflictError("the incident is closed; open it again first");
        const entryId = await this.write(tx, held, kind, e.body, e.ref ?? null, e.facts);
        return { entryId };
      },
      { action },
    );
  }

  /** What is known now. Give only what changed. An incident is closed when no clock is open. */
  update(ctx: KernelContext, incidentId: string, input: unknown): Promise<{ entryId: string }> {
    const u = IncidentUpdate.parse(input);
    return this.add(ctx, incidentId, "update", (v) => {
      const known = { noticedAt: v.noticedAt, ...v.facts } as Record<string, string>;
      for (const [k, t] of Object.entries({
        ...(u.noticedAt ? { noticedAt: u.noticedAt } : {}),
        ...u.facts,
      })) {
        this.past(t, k);
        if (Object.hasOwn(known, k) && Date.parse(t) > Date.parse(known[k]!))
          throw new ConflictError(`${k} only becomes earlier; a clock never gets more time`);
      }
      const noticedAt = Date.parse(u.noticedAt ?? v.noticedAt);
      const occurredAt = u.occurredAt ?? v.occurredAt;
      if (occurredAt && Date.parse(occurredAt) > noticedAt)
        throw new ConflictError("an incident is noticed after it happened");
      if (u.status === "CLOSED") {
        // With what this update brings: the end of the incident may start a clock.
        const open = incidentOpenClocks(this.with(v, u));
        if (open.length)
          throw new ConflictError(`still open: ${open.map((c) => c.clock.id).join(", ")}`);
      }
      return {
        body: u,
        facts: {
          fields: Object.keys(u).sort(),
          ...(u.status ? { status: u.status } : {}),
          ...(u.severity ? { severity: u.severity } : {}),
          ...(u.class ? { class: u.class } : {}),
          ...(u.noticedAt ? { noticed_at: u.noticedAt } : {}),
        },
      };
    });
  }

  /** The record as it would be with this update. */
  private with(v: IncidentView, u: IncidentUpdate): IncidentView {
    const next: IncidentEntry = {
      id: "next",
      seq: v.entries.length + 1,
      at: this.now().toISOString(),
      by: "",
      kind: "update",
      body: u,
      ref: null,
    };
    return incidentView({ ...v, entries: [...v.entries, next] }, { now: this.now() });
  }

  /** Write down whom you told, after you told them. */
  told(ctx: KernelContext, incidentId: string, input: unknown): Promise<{ entryId: string }> {
    const t = IncidentTold.parse(input);
    return this.add(ctx, incidentId, "told", (v) => {
      this.past(t.at, "at");
      if (Date.parse(t.at) < Date.parse(v.noticedAt))
        throw new ConflictError("nobody is told before the incident was noticed");
      const c = t.clock === undefined ? null : this.clock(v, t.clock);
      return {
        body: t,
        facts: {
          at: t.at,
          how: t.how,
          complete: t.complete,
          ...(c
            ? {
                clock: c.clock.id,
                late: c.dueAt !== null && Date.parse(t.at) > Date.parse(c.dueAt),
              }
            : {}),
          ...(t.count ? { count: t.count } : {}),
        },
      };
    });
  }

  private clock(v: IncidentView, id: string): IncidentClockView {
    const c = v.clocks.find((x) => x.clock.id === id);
    if (!c) throw new NotFoundError(`clock ${id}`);
    return c;
  }

  /** These clocks do not count for this incident, and why. They go on until a second person confirms. */
  notNeeded(ctx: KernelContext, incidentId: string, input: unknown): Promise<{ entryId: string }> {
    const n = IncidentNotNeeded.parse(input);
    return this.add(ctx, incidentId, "not_needed", (v) => {
      for (const id of n.clocks) {
        const c = this.clock(v, id);
        if (c.state === "told" || c.state === "not_needed" || c.asked)
          throw new ConflictError(`${id}: ${c.asked ? "somebody asked this already" : c.state}`);
      }
      return { body: n, facts: { clocks: n.clocks } };
    });
  }

  /** The second person. Whoever asked is refused (`IPB-SEC-007`). */
  confirmNotNeeded(
    ctx: KernelContext,
    incidentId: string,
    entryId: string,
  ): Promise<{ entryId: string }> {
    const ref = IncidentEntryId.parse(entryId);
    return this.add(ctx, incidentId, "confirmed", (v, tx) => {
      const asked = v.clocks.filter((c) => c.asked?.entryId === ref);
      if (!asked.length) throw new ConflictError("nothing waits for a second person here");
      const { id, subject } = tx.ctx.principal;
      if ([id, subject].includes(asked[0]!.asked!.by))
        throw new IpbError("IPB-SEC-007", { meta: { request_id: ref } });
      return { body: {}, ref, facts: { clocks: asked.map((c) => c.clock.id) } };
    });
  }

  /** An entry about somebody told, or a request that a clock does not count, was a mistake. */
  takeBack(
    ctx: KernelContext,
    incidentId: string,
    entryId: string,
    input: unknown,
  ): Promise<{ entryId: string }> {
    const ref = IncidentEntryId.parse(entryId);
    const body = IncidentTakenBack.parse(input);
    return this.add(ctx, incidentId, "taken_back", (v) => {
      const e = v.entries.find((x) => x.id === ref);
      if (!e || (e.kind !== "told" && e.kind !== "not_needed"))
        throw new NotFoundError(`entry ${ref}`);
      if (v.entries.some((x) => x.ref === ref && x.kind === "taken_back"))
        throw new ConflictError("this was taken back already");
      return { body, ref, facts: { kind: e.kind } };
    });
  }

  // ---- reading ---------------------------------------------------------------------------------

  private async at(tenantId: string): Promise<{ now: Date; calendar?: BusinessCalendar }> {
    const calendar = await this.o.calendar?.(tenantId);
    return { now: this.now(), ...(calendar ? { calendar } : {}) };
  }

  private async held(tx: Tx, where: string, params: unknown[]): Promise<Held[]> {
    const r = await tx.query<Row>(
      `select i.id as incident_id, i.number, e.id, e.seq, e.kind, e.ref, e.body, e.written_by, e.written_at
         from trust.incident i
         join trust.incident_entry e on e.tenant_id = i.tenant_id and e.incident_id = i.id
        where i.tenant_id = $1 and ${where} order by i.number desc, e.seq`,
      [tx.ctx.tenantId, ...params],
    );
    const out = new Map<string, Held>();
    for (const x of r.rows) {
      const h = out.get(x.incident_id) ?? { id: x.incident_id, number: x.number, entries: [] };
      out.set(x.incident_id, h);
      h.entries.push({
        id: x.id,
        seq: Number(x.seq),
        at: new Date(x.written_at).toISOString(),
        by: x.written_by,
        kind: x.kind,
        body: x.body,
        ref: x.ref,
      } as IncidentEntry);
    }
    return [...out.values()];
  }

  /** The newest 200, or fewer with `limit`; `before` is the number of the last one that you have. */
  async list(
    ctx: KernelContext,
    o: { limit?: number; before?: string } = {},
  ): Promise<IncidentView[]> {
    this.reader(ctx);
    const limit = Math.min(Math.max(Math.trunc(o.limit ?? 200), 1), 200);
    const at = await this.at(ctx.tenantId);
    const all = await this.o.kernel.read(ctx, (tx) =>
      this.held(
        tx,
        `i.id in (select id from trust.incident where tenant_id = $1 and ($3::text is null or number < $3)
                   order by number desc limit $2)`,
        [limit, o.before ?? null],
      ),
    );
    return all.map((h) => incidentView(h, at));
  }

  async get(ctx: KernelContext, incidentId: string): Promise<IncidentView> {
    this.reader(ctx);
    const id = IncidentId.parse(incidentId);
    const at = await this.at(ctx.tenantId);
    const [h] = await this.o.kernel.read(ctx, (tx) => this.held(tx, "i.id = $2", [id]));
    if (!h) throw new NotFoundError(`incident ${id}`);
    return incidentView(h, at);
  }

  /** A draft from the record; see `incidentDraft`. */
  async draft(
    ctx: KernelContext,
    incidentId: string,
    template: Pick<IncidentDraftTemplate, "subject" | "body">,
    fill?: Readonly<Record<string, string | undefined>>,
  ): Promise<IncidentDraft> {
    return incidentDraft(template, await this.get(ctx, incidentId), fill);
  }

  /**
   * For an alarm, run by a job of the tenant every few minutes: every clock that is over, that ends
   * within `withinMinutes` (default 60), or that is due without delay. The most urgent first.
   */
  async due(ctx: KernelContext, o: { withinMinutes?: number } = {}): Promise<IncidentDue[]> {
    if (ctx.principal.type !== "service") this.reader(ctx);
    const at = await this.at(ctx.tenantId);
    const until = at.now.getTime() + (o.withinMinutes ?? 60) * 60_000;
    const open = await this.o.kernel.read(ctx, (tx) =>
      this.held(
        tx,
        `coalesce((select u.body ->> 'status' from trust.incident_entry u
                    where u.tenant_id = i.tenant_id and u.incident_id = i.id and u.kind = 'update'
                      and u.body ? 'status' order by u.seq desc limit 1), 'OPEN') <> 'CLOSED'`,
        [],
      ),
    );
    return open
      .flatMap((h) => {
        const v = incidentView(h, at);
        return incidentOpenClocks(v)
          .filter((c) => c.state === "now" || (c.dueAt !== null && Date.parse(c.dueAt) <= until))
          .map((c) => ({
            incidentId: v.id,
            number: v.number,
            severity: v.severity,
            clock: c.clock.id,
            to: c.clock.to,
            state: c.state as IncidentDue["state"],
            dueAt: c.dueAt,
          }));
      })
      .sort((a, b) => {
        const [x, y] = [a, b].map((d) => (d.state === "overdue" ? 0 : d.state === "now" ? 1 : 2));
        return x! - y! || ((a.dueAt ?? "") < (b.dueAt ?? "") ? -1 : 1);
      });
  }
}
