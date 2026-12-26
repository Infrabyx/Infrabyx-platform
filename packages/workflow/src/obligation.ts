// Obligation tasks (regulatory templates item (e); plan §6d; owner answers 3 and 4, R1-D-301;
// LDC-71; R1-D-333). A filed obligation list (69 of the 70 share the 13-column layout; the
// advisories' has 7) is imported row by row: each `Frequency / timeline` through the product's
// reviewed frequency table to a `Recurrence`, each `Responsible` through its role table. A value
// missing from either table is refused, every such value named, and nothing is written: never a
// guess. `schedule` keeps one open Work Inbox task per obligation, the next due one; an event
// obligation gets its task when the product records the event. Completing a task needs evidence
// (STORAGE key and SHA-256, read back when STORAGE is given), writes `Status` and
// `Evidence location` back, and schedules the next occurrence, in one transaction.
import type {
  AuditSink,
  HumanQueue,
  KernelContext,
  MutationKernel,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { StoragePort } from "@infrabyx/contracts/ports";
import { IpbError } from "@infrabyx/contracts/errors";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { ConflictError, NotFoundError, isAgentPrincipal } from "@infrabyx/tenancy";
import type { EvidenceRef } from "./checklist.js";
import {
  EVENT_KEY,
  Recurrence,
  RecurrenceError,
  eventDue,
  frequencyKey,
  localDateOf,
  nextDue,
  type BusinessCalendar,
} from "./recurrence.js";

/** The 13-column layout of 69 of the 70 filed lists. */
export const OBLIGATION_STANDARD_LABELS = [
  "Sr.",
  "Policy / document",
  "Section",
  "Action / evidence",
  "Policy clause",
  "Regulatory reference",
  "Responsible",
  "Frequency / timeline",
  "Type",
  "Applicability tag",
  "Due date",
  "Status",
  "Evidence location",
] as const;
/** The advisories' 7-column layout. */
export const OBLIGATION_ADVISORY_LABELS = [
  "Sr.",
  "Task",
  "Source advisory",
  "Responsible",
  "Due date / frequency",
  "Evidence",
  "Status",
] as const;
export type ObligationLayout = "standard" | "advisory";
const COLUMNS: Record<
  ObligationLayout,
  { labels: readonly string[]; freq: string; evidence: string; title: string }
> = {
  standard: {
    labels: OBLIGATION_STANDARD_LABELS,
    freq: "Frequency / timeline",
    evidence: "Evidence location",
    title: "Action / evidence",
  },
  advisory: {
    labels: OBLIGATION_ADVISORY_LABELS,
    freq: "Due date / frequency",
    evidence: "Evidence",
    title: "Task",
  },
};
const LIST_CODE = /^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,4}$/;
const ROLE = /^[A-Z][A-Z0-9_]{1,63}$/;
const SHA = /^[0-9a-f]{64}$/;
const REF = /^[A-Za-z0-9_.:@/+=-]{1,128}$/;
const MAX_ROWS = 2000;

export type ObligationRefusal =
  | "layout_mismatch"
  | "frequency_unmapped"
  | "responsible_unmapped"
  | "row_invalid"
  | "evidence_required"
  | "evidence_unverified"
  | "task_done"
  | "business_calendar_required"
  | "entity_mismatch";

/** A refused step (409); `values` names what a person must map or fix. */
export class ObligationError extends ConflictError {
  readonly code = "obligation_refused";
  constructor(
    readonly reason: ObligationRefusal,
    detail: string,
    readonly values: readonly string[] = [],
  ) {
    super(`${reason}: ${detail}`);
    this.name = "ObligationError";
  }
}

export interface ObligationLibraryOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The Work Inbox (`InboxService`): raises a task and resolves it on completion. */
  inbox: HumanQueue & {
    resolveFor(
      tx: Tx,
      productModule: string,
      recordRef: string,
      resolution: string,
    ): Promise<number>;
  };
  /** With it, each evidence reference is read back and its SHA-256 checked. */
  storage?: StoragePort;
  /** Business days (LDC-71); without it a `business_days` span is refused. */
  calendar?: BusinessCalendar;
  /** The tenant's offset from UTC in minutes (default 330, +05:30). */
  utcOffsetMinutes?: number;
  /** The financial year's first month (default 4, April). */
  fiscalYearStartMonth?: number;
  /** The product's deep link to a task (default `/obligations/<task id>`). */
  deepLink?: (taskId: string) => string;
  now?: () => Date;
}

export interface ObligationImport {
  /** The filed rows, keyed by the layout's labels (`Sr.` unique). */
  rows: ReadonlyArray<Readonly<Record<string, string | number | null | undefined>>>;
  /** The reviewed frequency table: filed text (spaces collapsed) to its recurrence. */
  frequencies: Readonly<Record<string, Recurrence>>;
  /** The responsible table: filed text to a role name. */
  responsible: Readonly<Record<string, string>>;
}

export interface Obligation {
  id: string;
  listCode: string;
  sr: string;
  layout: ObligationLayout;
  row: Record<string, string>;
  frequencyText: string;
  recurrence: Recurrence;
  assigneeRole: string;
  status: string;
  evidenceLocation: string | null;
  /** The legal entity the list belongs to, or null for a tenant-wide list (PR-FBX-91). */
  legalEntityId: string | null;
}

export type ObligationTaskState = "open" | "done";
export interface ObligationTask {
  id: string;
  obligationId: string;
  occurrenceKey: string;
  dueAt: Date;
  inboxRef: string | null;
  state: ObligationTaskState;
  evidence: EvidenceRef[];
  note: string | null;
  completedBy: string | null;
  completedAt: Date | null;
}

interface OblRow {
  id: string;
  list_code: string;
  sr: string;
  layout: ObligationLayout;
  row_data: Record<string, string>;
  frequency_text: string;
  recurrence: Recurrence;
  event_key: string | null;
  legal_entity_id: string | null;
  assignee_role: string;
  status: string;
  evidence_location: string | null;
}
interface TaskRow {
  id: string;
  obligation_id: string;
  occurrence_key: string;
  due_at: Date;
  inbox_ref: string | null;
  state: ObligationTaskState;
  evidence: EvidenceRef[];
  note: string | null;
  completed_by: string | null;
  completed_at: Date | null;
}

const toObligation = (r: OblRow): Obligation => ({
  id: r.id,
  listCode: r.list_code,
  sr: r.sr,
  layout: r.layout,
  row: r.row_data,
  frequencyText: r.frequency_text,
  recurrence: r.recurrence,
  assigneeRole: r.assignee_role,
  status: r.status,
  evidenceLocation: r.evidence_location,
  legalEntityId: r.legal_entity_id ?? null,
});
const toTask = (r: TaskRow): ObligationTask => ({
  id: r.id,
  obligationId: r.obligation_id,
  occurrenceKey: r.occurrence_key,
  dueAt: r.due_at,
  inboxRef: r.inbox_ref,
  state: r.state,
  evidence: r.evidence,
  note: r.note,
  completedBy: r.completed_by,
  completedAt: r.completed_at,
});
const cell = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/** Evidence by reference: at most 20 files, each read back when STORAGE is given. */
export async function checkEvidence(
  evidence: readonly EvidenceRef[],
  storage: StoragePort | undefined,
  refuse: (why: "too_many" | "unverified", detail: string) => Error,
): Promise<void> {
  if (evidence.length > 20) throw refuse("too_many", "at most 20 evidence files");
  for (const e of evidence)
    if (typeof e?.storageKey !== "string" || !e.storageKey || !SHA.test(e?.sha256 ?? ""))
      throw refuse("unverified", "evidence is a STORAGE key and its SHA-256");
  if (storage)
    for (const e of evidence)
      if (sha256Hex((await storage.get(e.storageKey)).body) !== e.sha256)
        throw refuse("unverified", "an evidence file does not have its SHA-256");
}

export class ObligationLibrary {
  private readonly now: () => Date;
  constructor(private readonly o: ObligationLibraryOptions) {
    this.now = o.now ?? (() => new Date());
  }

  private get due() {
    return {
      utcOffsetMinutes: this.o.utcOffsetMinutes ?? 330,
      fiscalYearStartMonth: this.o.fiscalYearStartMonth ?? 4,
      ...(this.o.calendar ? { calendar: this.o.calendar } : {}),
    };
  }

  /**
   * Import (or re-import) a filed list. Every row is checked first: the layout's labels only,
   * `Sr.` present and unique, every frequency in the table (its recurrence valid) and every
   * `Responsible` mapped to a role. Any problem refuses the whole import, naming every value.
   * A re-import updates rows by `Sr.` and keeps their status and evidence location.
   */
  async import(
    ctx: KernelContext,
    code: string,
    input: ObligationImport,
    o: { legalEntityId?: string } = {},
  ): Promise<{ imported: number; updated: number }> {
    if (!LIST_CODE.test(code)) throw new ObligationError("row_invalid", "a list code as filed");
    // PR-FBX-91 (R1-D-436): a list belongs to one legal entity, or to none; it is imported in a
    // context of that entity, and its obligations and their tasks carry it.
    const entity = o.legalEntityId ?? null;
    if (entity !== null && entity !== ctx.entityId)
      throw new ObligationError(
        "entity_mismatch",
        "a list of a legal entity is imported in a context of that entity",
        [entity],
      );
    const rows = input.rows;
    if (!rows.length || rows.length > MAX_ROWS)
      throw new ObligationError("row_invalid", `1 to ${MAX_ROWS} rows`);
    const labels = new Set(rows.flatMap((r) => Object.keys(r)));
    const layout: ObligationLayout = labels.has("Frequency / timeline") ? "standard" : "advisory";
    const cols = COLUMNS[layout];
    const unknown = [...labels].filter((l) => !cols.labels.includes(l));
    if (
      unknown.length ||
      !labels.has("Sr.") ||
      !labels.has("Responsible") ||
      !labels.has(cols.freq)
    )
      throw new ObligationError(
        "layout_mismatch",
        `the ${layout} layout's labels only, with Sr., Responsible and ${cols.freq}`,
        unknown,
      );
    const freq = new Map<string, Recurrence>();
    for (const [k, v] of Object.entries(input.frequencies)) {
      const r = Recurrence.safeParse(v);
      if (!r.success)
        throw new ObligationError("row_invalid", `the recurrence of "${k}" is not valid`, [k]);
      freq.set(frequencyKey(k), r.data);
    }
    const roles = new Map<string, string>();
    for (const [k, v] of Object.entries(input.responsible)) {
      if (!ROLE.test(v))
        throw new ObligationError("row_invalid", `"${k}" maps to no role name`, [k]);
      roles.set(frequencyKey(k), v);
    }
    const seen = new Set<string>();
    const unmappedFreq = new Set<string>();
    const unmappedRole = new Set<string>();
    const parsed = rows.map((raw) => {
      const row: Record<string, string> = {};
      for (const l of cols.labels) if (cell(raw[l])) row[l] = cell(raw[l]).slice(0, 2000);
      const sr = row["Sr."] ?? "";
      if (!sr || sr.length > 20 || seen.has(sr))
        throw new ObligationError(
          "row_invalid",
          "each row has a unique Sr. of up to 20 characters",
          [sr],
        );
      seen.add(sr);
      const ft = frequencyKey(row[cols.freq] ?? "");
      const resp = frequencyKey(row["Responsible"] ?? "");
      const recurrence = freq.get(ft);
      const role = roles.get(resp);
      if (!recurrence) unmappedFreq.add(ft);
      if (!role) unmappedRole.add(resp);
      return { sr, row, ft, recurrence, role };
    });
    if (unmappedFreq.size)
      throw new ObligationError(
        "frequency_unmapped",
        `${unmappedFreq.size} frequency value(s) are not in the reviewed table`,
        [...unmappedFreq].sort(),
      );
    if (unmappedRole.size)
      throw new ObligationError(
        "responsible_unmapped",
        `${unmappedRole.size} Responsible value(s) map to no role`,
        [...unmappedRole].sort(),
      );
    let imported = 0;
    let updated = 0;
    await this.o.kernel
      .mutate(
        ctx,
        async (tx) => {
          // A list code is unique per tenant (batch 63 decision 2): a re-import keeps its entity.
          // A row of another entity is invisible here and its upsert is refused by RLS (below).
          const other = await tx.query<{ legal_entity_id: string | null }>(
            `select legal_entity_id from workflow.obligation
            where list_code = $1 and legal_entity_id is distinct from $2 limit 1`,
            [code, entity],
          );
          if (other.rows[0])
            throw new ObligationError(
              "entity_mismatch",
              `list ${code} belongs to ${other.rows[0].legal_entity_id === null ? "no legal entity" : "another legal entity"}`,
              [code],
            );
          for (const p of parsed) {
            const rec = p.recurrence!;
            const event = rec.kind === "event" ? rec.event : null;
            const r = await tx.query<{ id: string; inserted: boolean }>(
              `insert into workflow.obligation
               (id, tenant_id, list_code, sr, layout, row_data, frequency_text, recurrence, event_key,
                assignee_role, status, created_by, legal_entity_id)
             values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9, $10, $11, $12, $13)
             on conflict (tenant_id, list_code, sr) do update
               set layout = excluded.layout, row_data = excluded.row_data,
                   frequency_text = excluded.frequency_text, recurrence = excluded.recurrence,
                   event_key = excluded.event_key, assignee_role = excluded.assignee_role,
                   updated_at = now()
             returning id, (xmax = 0) as inserted`,
              [
                newId("obl"),
                ctx.tenantId,
                code,
                p.sr,
                layout,
                JSON.stringify(p.row),
                p.ft.slice(0, 500),
                JSON.stringify(rec),
                event,
                p.role,
                (p.row["Status"] ?? "Open").slice(0, 200),
                ctx.principal.id,
                entity,
              ],
            );
            if (r.rows[0]!.inserted) imported++;
            else updated++;
          }
          await this.ledger(tx, "import", code, "obligation_list", {
            ...(entity === null ? {} : { legal_entity_id: entity }),
            layout,
            rows: parsed.length,
            imported,
            updated,
          });
        },
        { action: "workflow.obligation.import" },
      )
      .catch((e: unknown) => {
        // The list exists in another legal entity's rows, which this context cannot see.
        if ((e as { code?: string }).code === "42501")
          throw new ObligationError(
            "entity_mismatch",
            `list ${code} belongs to another legal entity`,
            [code],
          );
        throw e;
      });
    return { imported, updated };
  }

  /**
   * Keep one open task per scheduled obligation (every kind but `event`): the next occurrence
   * after its last task's due date, or after `from` (default now) for its first. Each raises a
   * Work Inbox task for the obligation's role, due at the occurrence. Returns the tasks raised.
   */
  async schedule(ctx: KernelContext, o: { from?: Date } = {}): Promise<ObligationTask[]> {
    const from = o.from ?? this.now();
    const out: ObligationTask[] = [];
    // Nothing to raise is not a mutation (and writes no ledger entry).
    const pending = await this.o.kernel.read(ctx, (tx) =>
      tx.query(
        `select 1 from workflow.obligation o
          where o.event_key is null
            and not exists (select 1 from workflow.obligation_task t
                             where t.obligation_id = o.id and t.state = 'open')
          limit 1`,
      ),
    );
    if (!pending.rows.length) return out;
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const due = await tx.query<OblRow & { last_due: Date | null }>(
          `select o.*, (select max(t.due_at) from workflow.obligation_task t where t.obligation_id = o.id) as last_due
             from workflow.obligation o
            where o.event_key is null
              and not exists (select 1 from workflow.obligation_task t
                               where t.obligation_id = o.id and t.state = 'open')
            order by o.list_code, o.sr
            for update of o`,
        );
        for (const r of due.rows) {
          const t = await this.raiseNext(tx, r, r.last_due ?? from);
          if (t) out.push(t);
        }
        await this.ledger(tx, "schedule", ctx.tenantId, "obligation_list", { tasks: out.length });
      },
      { action: "workflow.obligation.schedule" },
    );
    return out;
  }

  /**
   * Record one occurrence of an event (`AGM`, `board_meeting`): a task for every obligation tied
   * to it, due at its offset from `occurredAt`; idempotent on `ref`.
   */
  async recordEvent(
    ctx: KernelContext,
    event: string,
    o: { occurredAt: Date; ref: string },
  ): Promise<ObligationTask[]> {
    if (!EVENT_KEY.test(event)) throw new ObligationError("row_invalid", "an event key");
    if (!REF.test(o.ref)) throw new ObligationError("row_invalid", "an event reference (an id)");
    const out: ObligationTask[] = [];
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const obls = await tx.query<OblRow>(
          "select * from workflow.obligation where event_key = $1 order by list_code, sr for update",
          [event],
        );
        for (const r of obls.rows) {
          const dueAt = this.compute(() => eventDue(r.recurrence, o.occurredAt, this.due));
          const t = await this.insertTask(tx, r, `event:${o.ref}`, dueAt);
          if (t) out.push(t);
        }
        await this.ledger(tx, "event", o.ref, "obligation_event", { event, tasks: out.length });
      },
      { action: "workflow.obligation.event" },
    );
    return out;
  }

  /**
   * Complete a task with its evidence (at least one STORAGE key and SHA-256). The inbox task is
   * resolved, `Status` and `Evidence location` are written back, and a scheduled obligation's next
   * occurrence is raised, all in one transaction. Never by an agent (IPB-02-10).
   */
  async complete(
    ctx: KernelContext,
    taskId: string,
    input: { evidence: readonly EvidenceRef[]; note?: string },
  ): Promise<{ task: ObligationTask; next: ObligationTask | null }> {
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", {
        detail: "a person completes an obligation task",
        meta: { action: "workflow.obligation.complete" },
      });
    const evidence = [...(input.evidence ?? [])];
    if (!evidence.length)
      throw new ObligationError("evidence_required", "a task is completed with evidence");
    await checkEvidence(
      evidence,
      this.o.storage,
      (why, detail) =>
        new ObligationError(why === "too_many" ? "row_invalid" : "evidence_unverified", detail),
    );
    const note = input.note?.trim() || null;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const t = (
          await tx.query<TaskRow>(
            "select * from workflow.obligation_task where id = $1 for update",
            [taskId],
          )
        ).rows[0];
        if (!t) throw new NotFoundError("obligation task");
        if (t.state === "done")
          throw new ObligationError("task_done", "this task is already completed");
        const done = (
          await tx.query<TaskRow>(
            `update workflow.obligation_task
                set state = 'done', evidence = $2::jsonb, note = $3, completed_by = $4, completed_at = now()
              where id = $1 returning *`,
            [
              taskId,
              JSON.stringify(evidence.map((e) => ({ storageKey: e.storageKey, sha256: e.sha256 }))),
              note?.slice(0, 2000) ?? null,
              ctx.principal.id,
            ],
          )
        ).rows[0]!;
        await this.o.inbox.resolveFor(tx, "obligation", taskId, "done");
        const ob = (
          await tx.query<OblRow>(
            `update workflow.obligation set status = $2, evidence_location = $3, updated_at = now()
              where id = $1 returning *`,
            [
              t.obligation_id,
              `Done on ${localDateOf(this.now(), this.due.utcOffsetMinutes)} (due ${localDateOf(t.due_at, this.due.utcOffsetMinutes)})`,
              evidence
                .map((e) => e.storageKey)
                .join("; ")
                .slice(0, 2000),
            ],
          )
        ).rows[0]!;
        await this.ledger(tx, "complete", taskId, "obligation_task", {
          obligation_id: ob.id,
          occurrence: t.occurrence_key,
          evidence: evidence.map((e) => e.sha256),
        });
        const next = ob.event_key === null ? await this.raiseNext(tx, ob, t.due_at) : null;
        return { task: toTask(done), next };
      },
      { action: "workflow.obligation.complete" },
    );
  }

  /** The list's obligations, in `Sr.` order. */
  async obligations(ctx: KernelContext, code: string): Promise<Obligation[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<OblRow>(
        "select * from workflow.obligation where list_code = $1 order by length(sr), sr",
        [code],
      ),
    );
    return r.rows.map(toObligation);
  }

  /** An obligation's tasks, newest due first. */
  async tasks(ctx: KernelContext, obligationId: string): Promise<ObligationTask[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<TaskRow>(
        "select * from workflow.obligation_task where obligation_id = $1 order by due_at desc",
        [obligationId],
      ),
    );
    return r.rows.map(toTask);
  }

  /**
   * The list in its filed layout, for `registerExport`: each row as filed, with `Status` and the
   * evidence column written back and `Due date` the open task's local due date.
   */
  async rows(ctx: KernelContext, code: string): Promise<Record<string, string>[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<OblRow & { open_due: Date | null }>(
        `select o.*, (select t.due_at from workflow.obligation_task t
                       where t.obligation_id = o.id and t.state = 'open') as open_due
           from workflow.obligation o where o.list_code = $1 order by length(o.sr), o.sr`,
        [code],
      ),
    );
    return r.rows.map((o) => {
      const cols = COLUMNS[o.layout];
      const out: Record<string, string> = {};
      for (const l of cols.labels) out[l] = o.row_data[l] ?? "";
      out["Status"] = o.status;
      out[cols.evidence] = o.evidence_location ?? out[cols.evidence] ?? "";
      if (o.layout === "standard" && o.open_due)
        out["Due date"] = localDateOf(o.open_due, this.due.utcOffsetMinutes);
      return out;
    });
  }

  // ------------------------------------------------------------------ helpers

  private compute(f: () => Date | null): Date | null {
    try {
      return f();
    } catch (e) {
      if (e instanceof RecurrenceError && e.reason === "business_calendar_required")
        throw new ObligationError(
          "business_calendar_required",
          "business days need a business calendar",
        );
      if (e instanceof RecurrenceError && e.reason === "calendar_year_missing")
        throw new ObligationError(
          "business_calendar_required",
          "the calendar has no holidays for the year of the due day",
        );
      throw e;
    }
  }

  /**
   * The next task. While the calendar lacks the year of its due day there is none yet, and
   * `schedule` raises it once the list is there: a missing list must not stop the current task.
   */
  private async raiseNext(tx: Tx, o: OblRow, after: Date): Promise<ObligationTask | null> {
    const dueAt = this.compute(() => {
      try {
        return nextDue(o.recurrence, after, this.due);
      } catch (e) {
        if (e instanceof RecurrenceError && e.reason === "calendar_year_missing") return null;
        throw e;
      }
    });
    if (!dueAt) return null;
    return this.insertTask(tx, o, localDateOf(dueAt, this.due.utcOffsetMinutes), dueAt);
  }

  private async insertTask(
    tx: Tx,
    o: OblRow,
    occurrenceKey: string,
    dueAt: Date | null,
  ): Promise<ObligationTask | null> {
    if (!dueAt) return null;
    const id = newId("obt");
    const ins = await tx.query<TaskRow>(
      `insert into workflow.obligation_task
         (id, tenant_id, obligation_id, occurrence_key, due_at, state, legal_entity_id)
       values ($1, $2, $3, $4, $5, 'open', $6)
       on conflict do nothing returning *`,
      [id, tx.ctx.tenantId, o.id, occurrenceKey, dueAt, o.legal_entity_id ?? null],
    );
    if (!ins.rows[0]) return null;
    const cols = COLUMNS[o.layout];
    // The inbox is not scoped by legal entity, so an entity's task keeps its row text out of the
    // title: the list code and Sr. only (PR-FBX-91); the task itself is read under RLS.
    const what = o.legal_entity_id ? "" : (o.row_data[cols.title] ?? "").slice(0, 120);
    const { id: inboxRef } = await this.o.inbox.raise(tx, {
      type: "task",
      productModule: "obligation",
      recordRef: id,
      title: `${o.list_code} ${o.sr}: ${what || "obligation due"}`.slice(0, 200),
      assignee: { kind: "role", id: o.assignee_role },
      severity: "info",
      actionHint: "complete_obligation",
      deepLink: this.o.deepLink?.(id) ?? `/obligations/${id}`,
      helpKey: "hlp.obligation.task_due",
      dueAt: dueAt.toISOString(),
    });
    const r = await tx.query<TaskRow>(
      "update workflow.obligation_task set inbox_ref = $2 where id = $1 returning *",
      [id, inboxRef],
    );
    await this.ledger(tx, "raise", id, "obligation_task", {
      obligation_id: o.id,
      occurrence: occurrenceKey,
      due_at: dueAt.toISOString(),
    });
    return toTask(r.rows[0]!);
  }

  private async ledger(
    tx: Tx,
    step: string,
    id: string,
    resourceType: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.o.audit.record(tx, {
      action: `workflow.obligation.${step}`,
      resourceType,
      resourceId: id,
      after,
      businessIds: [id],
    });
  }
}
