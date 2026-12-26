// The duties of a record (LawDocs PR-LD-54; R1-D-682): what has to be done under one agreement, one
// matter or any other record of a product. Beside the obligation library, whose rows come from a
// filed list and name a role:
// - the owner is a person, who must be able to see the record;
// - a turn is closed with a note, with files, or as not needed with a reason;
// - every list holds only the duties of records that the caller may see. The product answers that
//   (`DutyRecords`), on every read and before every change; without its answer nothing is shown;
// - a due day may move off a holiday of a State. While the State's list lacks that year, the turn
//   keeps the day of its rule and says so (`awaitsCalendar`); `remind` moves it once the list is there.
// Call `remind` once a day for each workspace: it raises the Work Inbox item of each turn that is near.
import type {
  AuditSink,
  HumanQueue,
  KernelContext,
  MutationKernel,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { StoragePort } from "@infrabyx/contracts/ports";
import { IpbError } from "@infrabyx/contracts/errors";
import { newId } from "@infrabyx/crypto";
import { ConflictError, NotFoundError, isAgentPrincipal } from "@infrabyx/tenancy";
import type { EvidenceRef } from "./checklist.js";
import { checkEvidence } from "./obligation.js";
import {
  Recurrence,
  RecurrenceError,
  endOfLocalDay,
  localDateOf,
  moveToBusinessDay,
  nextDue,
  type BusinessCalendar,
  type HolidayMove,
} from "./recurrence.js";

export interface DutyRecord {
  /** The product's kind of record, `agreement`. */
  type: string;
  ref: string;
}
/** The product's own rule about who may see and change a record. */
export interface DutyRecords {
  /**
   * Those of `refs` that `userId` may see (`read`) or whose duties they may change (`change`). It is
   * asked outside any transaction of this library, with at most 200 references.
   */
  allowed(
    ctx: KernelContext,
    what: "read" | "change",
    type: string,
    refs: readonly string[],
    userId: string,
  ): Promise<readonly string[]>;
}

export type DutyRefusal =
  | "input_invalid"
  | "owner_cannot_see"
  | "calendar_required"
  | "no_turn"
  | "turn_closed"
  | "duty_ended"
  | "proof_required"
  | "evidence_unverified"
  | "entity_mismatch";
/** A refused step (409). */
export class DutyError extends ConflictError {
  readonly code = "duty_refused";
  constructor(
    readonly reason: DutyRefusal,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
    this.name = "DutyError";
  }
}

export interface RecordDutiesOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  records: DutyRecords;
  /** The Work Inbox (`InboxService`). */
  inbox: HumanQueue & {
    resolveFor(tx: Tx, module: string, recordRef: string, resolution: string): Promise<number>;
    reassignFor(
      tx: Tx,
      module: string,
      recordRef: string,
      from: { kind: "user"; id: string },
      to: { kind: "user"; id: string },
    ): Promise<number>;
  };
  /** The product's page of the duty. */
  deepLink: (d: { dutyId: string; record: DutyRecord }) => string;
  /** The holidays of a State (`holidayListCalendar`), or nothing when the product has none for it. */
  calendar?: (ctx: KernelContext, state: string) => Promise<BusinessCalendar | undefined>;
  /** With it, each file is read back and its SHA-256 checked. */
  storage?: StoragePort;
  /** The words of the inbox item, which its owner reads. It says nothing of the record by itself. */
  inboxTitle?: (t: { dueOn: string }) => string;
  helpKey?: string;
  /** The tenant's offset from UTC in minutes (default 330, +05:30). */
  utcOffsetMinutes?: number;
  /** The financial year's first month (default 4, April). */
  fiscalYearStartMonth?: number;
  now?: () => Date;
}

export interface DutyInput {
  record: DutyRecord;
  /** What has to be done, 1 to 200 characters. */
  title: string;
  ownerId: string;
  /** Any rule but an event. */
  recurrence: Recurrence;
  /** The first day that counts (default today). A day before today gives a turn that is late. */
  from?: string;
  /** The last day on which the rule may fall. */
  until?: string;
  /** Two letters, `MH`: the State whose holidays count, together with `onHoliday`. */
  state?: string;
  onHoliday?: HolidayMove;
  /** `note` (default): a note or a file closes a turn. `file`: only a file does. */
  proof?: "note" | "file";
  /** How many days before the due day the owner gets the inbox item (default 7). */
  remindDays?: number;
  /** The legal entity it belongs to: always the context's own, which is also the default. */
  legalEntityId?: string;
}

export type DutyTurnState = "open" | "done" | "not_needed";
export interface DutyTurn {
  id: string;
  /** The day that the rule gives. */
  fallsOn: string;
  /** The day it is due. */
  dueOn: string;
  /** The State's holidays of that year are not known yet: `dueOn` may still move. */
  awaitsCalendar: boolean;
  state: DutyTurnState;
  note?: string;
  evidence: EvidenceRef[];
  closedBy?: string;
  closedAt?: string;
}
export interface Duty {
  id: string;
  record: DutyRecord;
  title: string;
  ownerId: string;
  recurrence: Recurrence;
  until?: string;
  state?: string;
  onHoliday?: HolidayMove;
  proof: "note" | "file";
  remindDays: number;
  legalEntityId?: string;
  createdBy: string;
  createdAt: string;
  endedAt?: string;
}
export interface DueDuty extends Duty {
  turn: DutyTurn;
  /** Its day is over. */
  late: boolean;
}

/** What one run of the daily job did. */
export interface DutyRun {
  /** Due days settled by a list that came later. */
  moved: number;
  /** Inbox items raised. */
  raised: number;
  /** Duties that are near and whose owner may no longer see the record: nobody was told. */
  unseen: Array<{ dutyId: string; ownerId: string }>;
  /** What failed: the calendar of a State, or one duty. */
  failed: Array<{ dutyId?: string; state?: string; error: unknown }>;
}

interface DutyRow {
  id: string;
  legal_entity_id: string | null;
  record_type: string;
  record_ref: string;
  title: string;
  recurrence: Recurrence;
  until_day: string | null;
  state: string | null;
  on_holiday: HolidayMove | null;
  proof: "note" | "file";
  owner_id: string;
  remind_days: number;
  created_by: string;
  created_at: Date;
  ended_at: Date | null;
}
interface TurnRow {
  turn_id: string;
  duty_id: string;
  falls_on: string;
  due_on: string;
  awaits_calendar: boolean;
  turn_state: DutyTurnState;
  note: string | null;
  evidence: EvidenceRef[];
  inbox_ref: string | null;
  closed_by: string | null;
  closed_at: Date | null;
}
const DUTY = `d.id, d.legal_entity_id, d.record_type, d.record_ref, d.title, d.recurrence,
  d.until_day::text, d.state, d.on_holiday, d.proof, d.owner_id, d.remind_days, d.created_by,
  d.created_at, d.ended_at`;
const TURN = `t.id as turn_id, t.duty_id, t.falls_on::text, t.due_on::text, t.awaits_calendar,
  t.state as turn_state, t.note, t.evidence, t.inbox_ref, t.closed_by, t.closed_at`;

const toDuty = (r: DutyRow): Duty => ({
  id: r.id,
  record: { type: r.record_type, ref: r.record_ref },
  title: r.title,
  ownerId: r.owner_id,
  recurrence: r.recurrence,
  ...(r.until_day ? { until: r.until_day } : {}),
  ...(r.state ? { state: r.state } : {}),
  ...(r.on_holiday ? { onHoliday: r.on_holiday } : {}),
  proof: r.proof,
  remindDays: r.remind_days,
  ...(r.legal_entity_id ? { legalEntityId: r.legal_entity_id } : {}),
  createdBy: r.created_by,
  createdAt: r.created_at.toISOString(),
  ...(r.ended_at ? { endedAt: r.ended_at.toISOString() } : {}),
});
const toTurn = (r: TurnRow): DutyTurn => ({
  id: r.turn_id,
  fallsOn: r.falls_on,
  dueOn: r.due_on,
  awaitsCalendar: r.awaits_calendar,
  state: r.turn_state,
  ...(r.note ? { note: r.note } : {}),
  evidence: r.evidence,
  ...(r.closed_by ? { closedBy: r.closed_by } : {}),
  ...(r.closed_at ? { closedAt: r.closed_at.toISOString() } : {}),
});

/** The inbox's name for these items; their `recordRef` is the turn. */
export const DUTY_INBOX_MODULE = "record_duty";
const RECORD_TYPE = /^[a-z][a-z0-9_]{0,39}$/;
const RECORD_REF = /^[A-Za-z0-9_.:-]{1,128}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURSOR = /^(\d{4}-\d{2}-\d{2})\.(rdt_[0-9A-HJKMNP-TV-Z]{26})$/;
/** References of one question to the product, and turns of one run of the daily job. */
const ASK = 200;
const RUN = 5_000;
const invalid = (why: string) => new DutyError("input_invalid", why);
const day = (s: string, what: string): string => {
  const t = DATE.test(s) ? Date.parse(`${s}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s)
    throw invalid(`${what} is a calendar date, YYYY-MM-DD`);
  return s;
};
const plusDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export class RecordDuties {
  private readonly now: () => Date;
  constructor(private readonly o: RecordDutiesOptions) {
    this.now = o.now ?? (() => new Date());
  }
  private get offset(): number {
    return this.o.utcOffsetMinutes ?? 330;
  }
  private today(): string {
    return localDateOf(this.now(), this.offset);
  }

  /** Add a duty and its first turn. The caller may change the record, and the owner may see it. */
  async add(ctx: KernelContext, input: DutyInput): Promise<DueDuty> {
    this.person(ctx, "add");
    const { record } = input;
    if (!RECORD_TYPE.test(record?.type) || !RECORD_REF.test(record?.ref))
      throw invalid("a record has a type and a reference");
    await this.may(ctx, "change", record);
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title || title.length > 200) throw invalid("a title has 1 to 200 characters");
    const rule = Recurrence.safeParse(input.recurrence);
    if (!rule.success || rule.data.kind === "event")
      throw invalid("a duty has a rule with days: once, a period or an interval");
    const remindDays = input.remindDays ?? 7;
    if (!Number.isInteger(remindDays) || remindDays < 0 || remindDays > 365)
      throw invalid("remindDays is 0 to 365");
    const proof = input.proof ?? "note";
    if (proof !== "note" && proof !== "file") throw invalid("proof is note or file");
    if ((input.state === undefined) !== (input.onHoliday === undefined))
      throw invalid("a State and what happens on its holidays go together");
    if (input.state !== undefined && !/^[A-Z]{2}$/.test(input.state))
      throw invalid("a State has two letters, such as MH");
    if (input.onHoliday !== undefined && !["next", "previous"].includes(input.onHoliday))
      throw invalid("onHoliday is next or previous");
    const entity = ctx.entityId ?? null;
    if (input.legalEntityId !== undefined && input.legalEntityId !== entity)
      throw new DutyError("entity_mismatch", "a duty of a legal entity is added in its context");
    const from = day(input.from ?? this.today(), "from");
    const until = input.until === undefined ? null : day(input.until, "until");
    await this.ownerSees(ctx, record, input.ownerId);
    const calendar = await this.calendarOf(ctx, input.state);
    const falls = this.nextFall(rule.data, plusDays(from, -1), until);
    if (!falls) throw invalid("the rule gives no day from then on");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const id = newId("rdu");
        const d = (
          await tx.query<DutyRow>(
            `insert into workflow.record_duty as d
               (id, tenant_id, legal_entity_id, record_type, record_ref, title, recurrence, until_day,
                state, on_holiday, proof, owner_id, remind_days, created_by)
             values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14)
             returning ${DUTY}`,
            [
              id,
              ctx.tenantId,
              entity,
              record.type,
              record.ref,
              title,
              JSON.stringify(rule.data),
              until,
              input.state ?? null,
              input.onHoliday ?? null,
              proof,
              input.ownerId,
              remindDays,
              ctx.principal.id,
            ],
          )
        ).rows[0]!;
        await this.ledger(tx, "add", id, { record, owner: d.owner_id, state: d.state });
        return this.due(d, await this.addTurn(tx, d, falls, calendar));
      },
      { action: "workflow.duty.add" },
    );
  }

  /** Close the open turn and open the next. Its owner may, and whoever may change the record. */
  async close(
    ctx: KernelContext,
    turnId: string,
    input: { how: "done" | "not_needed"; note?: string; evidence?: readonly EvidenceRef[] },
  ): Promise<{ turn: DutyTurn; next: DutyTurn | null }> {
    this.person(ctx, "close");
    if (input.how !== "done" && input.how !== "not_needed")
      throw invalid("a turn is done or not needed");
    const d = await this.found(ctx, turnId);
    const asOwner = d.owner_id === ctx.principal.id;
    if (!asOwner) await this.may(ctx, "change", toDuty(d).record);
    const note = input.note?.trim() || null;
    if (note && note.length > 2000) throw invalid("a note has at most 2,000 characters");
    const evidence = (input.evidence ?? []).map((e) => ({
      storageKey: e?.storageKey,
      sha256: e?.sha256,
    }));
    if (input.how === "not_needed" && (!note || evidence.length))
      throw new DutyError("proof_required", "say in a note why it was not needed, without files");
    if (input.how === "done" && !evidence.length && (d.proof === "file" || !note))
      throw new DutyError("proof_required", `a ${d.proof === "file" ? "file" : "note"} closes it`);
    await checkEvidence(evidence, this.o.storage, (why, detail) =>
      why === "too_many" ? invalid(detail) : new DutyError("evidence_unverified", detail),
    );
    const calendar = await this.calendarOf(ctx, d.state ?? undefined);
    const sees =
      (await this.allowed(ctx, "read", d.record_type, [d.record_ref], d.owner_id)).size > 0;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.locked(tx, d.id);
        // Reading the files back takes a while, and somebody else may own the duty by now.
        if (asOwner && row.owner_id !== d.owner_id) throw this.notYours();
        const open = await this.openTurn(tx, d.id);
        if (open?.turn_id !== turnId)
          throw new DutyError("turn_closed", "this turn is closed already");
        const turn = await this.closeTurn(tx, open, input.how, note, evidence);
        await this.ledger(tx, "close", d.id, {
          turn: turnId,
          how: input.how,
          due_on: open.due_on,
          evidence: evidence.map((e) => e.sha256),
        });
        const falls = this.nextFall(row.recurrence, open.falls_on, row.until_day);
        const next = falls
          ? toTurn(
              await this.addTurn(tx, row, falls, calendar, row.owner_id === d.owner_id && sees),
            )
          : null;
        return { turn, next };
      },
      { action: "workflow.duty.close" },
    );
  }

  /** Give the duty to another person, who may see the record; the open inbox item goes along. */
  async assign(ctx: KernelContext, dutyId: string, ownerId: string): Promise<Duty> {
    this.person(ctx, "assign");
    const d = await this.found(ctx, dutyId);
    const { record } = toDuty(d);
    await this.may(ctx, "change", record);
    await this.ownerSees(ctx, record, ownerId);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const was = await this.locked(tx, dutyId);
        const row = await tx.query<DutyRow>(
          `update workflow.record_duty as d set owner_id = $2, updated_at = now()
            where id = $1 returning ${DUTY}`,
          [dutyId, ownerId],
        );
        const open = await this.openTurn(tx, dutyId);
        if (open?.inbox_ref)
          await this.o.inbox.reassignFor(
            tx,
            DUTY_INBOX_MODULE,
            open.turn_id,
            { kind: "user", id: was.owner_id },
            { kind: "user", id: ownerId },
          );
        await this.ledger(tx, "assign", dutyId, { from: was.owner_id, to: ownerId });
        return toDuty(row.rows[0]!);
      },
      { action: "workflow.duty.assign" },
    );
  }

  /** End a duty for good: its open turn is closed as not needed, for the reason given. */
  async end(ctx: KernelContext, dutyId: string, reason: string): Promise<Duty> {
    this.person(ctx, "end");
    const d = await this.found(ctx, dutyId);
    await this.may(ctx, "change", toDuty(d).record);
    const why = typeof reason === "string" ? reason.trim() : "";
    if (!why || why.length > 2000) throw invalid("a reason has 1 to 2,000 characters");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.locked(tx, dutyId);
        const open = await this.openTurn(tx, dutyId);
        if (open) await this.closeTurn(tx, open, "not_needed", why, []);
        const row = await tx.query<DutyRow>(
          `update workflow.record_duty as d set ended_by = $2, ended_at = now(), updated_at = now()
            where id = $1 returning ${DUTY}`,
          [dutyId, ctx.principal.id],
        );
        await this.ledger(tx, "end", dutyId, { turn: open?.turn_id ?? null });
        return toDuty(row.rows[0]!);
      },
      { action: "workflow.duty.end" },
    );
  }

  /** Every duty of one record with its turns, the newest 100 of each. */
  async ofRecord(
    ctx: KernelContext,
    record: DutyRecord,
  ): Promise<Array<Duty & { turns: DutyTurn[] }>> {
    await this.may(ctx, "read", record);
    const [duties, turns] = await this.o.kernel.read(ctx, async (tx) => [
      (
        await tx.query<DutyRow>(
          `select ${DUTY} from workflow.record_duty d
            where d.record_type = $1 and d.record_ref = $2 order by d.id limit 1000`,
          [record.type, record.ref],
        )
      ).rows,
      (
        await tx.query<TurnRow>(
          `select * from (select ${TURN}, row_number() over (partition by t.duty_id order by t.falls_on desc) as place
             from workflow.record_duty_turn t join workflow.record_duty d on d.id = t.duty_id
            where d.record_type = $1 and d.record_ref = $2) x where place <= 100 order by falls_on desc`,
          [record.type, record.ref],
        )
      ).rows,
    ]);
    return duties.map((d) => ({
      ...toDuty(d),
      turns: turns.filter((t) => t.duty_id === d.id).map(toTurn),
    }));
  }

  /**
   * The open turns up to `until`, the earliest first, of the records that the caller may see and no
   * others. `next` is there when the page is full. It names the last item of the page, never a duty
   * that was left out. The whole range is searched, so a screen gives `until` or `ownerId`.
   */
  async upcoming(
    ctx: KernelContext,
    q: { type: string; until?: string; ownerId?: string; limit?: number; after?: string },
  ): Promise<{ items: DueDuty[]; next?: string }> {
    if (!RECORD_TYPE.test(q.type)) throw invalid("name the type of record");
    const limit = q.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid("limit is 1 to 200");
    const until = q.until === undefined ? null : day(q.until, "until");
    let at = q.after === undefined ? undefined : CURSOR.exec(q.after);
    if (at === null) throw invalid("not a cursor of this list");
    const items: DueDuty[] = [];
    for (;;) {
      const rows = await this.o.kernel.read(
        ctx,
        async (tx) =>
          (
            await tx.query<DutyRow & TurnRow>(
              `select ${DUTY}, ${TURN} from workflow.record_duty_turn t
               join workflow.record_duty d on d.id = t.duty_id
              where t.state = 'open' and d.record_type = $1
                and ($2::date is null or t.due_on <= $2) and ($3::text is null or d.owner_id = $3)
                and ($4::date is null or (t.due_on, t.id) > ($4, $5))
              order by t.due_on, t.id limit ${ASK}`,
              [q.type, until, q.ownerId ?? null, at?.[1] ?? null, at?.[2] ?? null],
            )
          ).rows,
      );
      const seen = await this.allowed(
        ctx,
        "read",
        q.type,
        rows.map((r) => r.record_ref),
      );
      for (const r of rows) {
        at = CURSOR.exec(`${r.due_on}.${r.turn_id}`)!;
        if (!seen.has(r.record_ref)) continue;
        items.push(this.due(r, r));
        if (items.length === limit) return { items, next: at[0] };
      }
      if (rows.length < ASK) return { items };
    }
  }

  /**
   * The daily job of one workspace, as a service: settle the due day of turns that waited for a
   * State's list, then raise the inbox item of each turn that is near. Running it twice does no harm.
   * An owner who may no longer see the record gets no item: `unseen` names those duties, for somebody
   * to assign them anew. What fails is in `failed`, and the rest goes on.
   * The duties of a legal entity are seen only in a context of that entity: run it for each of them.
   */
  async remind(ctx: KernelContext): Promise<DutyRun> {
    if (ctx.principal.type !== "service")
      throw new IpbError("IPB-SEC-005", { detail: "the daily job runs as a service" });
    const today = this.today();
    const work = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<DutyRow & TurnRow>(
            `select ${DUTY}, ${TURN} from workflow.record_duty_turn t
             join workflow.record_duty d on d.id = t.duty_id
            where t.state = 'open' and (t.awaits_calendar
               or (t.inbox_ref is null and t.due_on <= $1::date + d.remind_days))
            order by t.awaits_calendar, t.due_on, t.id limit ${RUN}`,
            [today],
          )
        ).rows,
    );
    const calendars = new Map<string, BusinessCalendar | undefined>();
    const run: DutyRun = { moved: 0, raised: 0, unseen: [], failed: [] };
    for (const state of new Set(work.map((r) => r.state)))
      if (state)
        try {
          calendars.set(state, await this.o.calendar?.(ctx, state));
        } catch (error) {
          run.failed.push({ state, error });
        }
    const seen = await this.ownersWhoSee(ctx, work);
    for (const r of work)
      try {
        await this.remindOne(ctx, r, seen.has(r.id), calendars, run);
      } catch (error) {
        run.failed.push({ dutyId: r.id, error });
      }
    return run;
  }

  /** The duties among `work` whose owner may see the record. */
  private async ownersWhoSee(
    ctx: KernelContext,
    work: ReadonlyArray<DutyRow & TurnRow>,
  ): Promise<Set<string>> {
    const groups = new Map<string, DutyRow[]>();
    for (const r of work) {
      const key = JSON.stringify([r.owner_id, r.record_type]);
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const out = new Set<string>();
    for (const rows of groups.values())
      for (let i = 0; i < rows.length; i += ASK) {
        const part = rows.slice(i, i + ASK);
        const refs = await this.allowed(
          ctx,
          "read",
          part[0]!.record_type,
          part.map((r) => r.record_ref),
          part[0]!.owner_id,
        );
        for (const r of part) if (refs.has(r.record_ref)) out.add(r.id);
      }
    return out;
  }

  private async remindOne(
    ctx: KernelContext,
    r: DutyRow & TurnRow,
    sees: boolean,
    calendars: ReadonlyMap<string, BusinessCalendar | undefined>,
    run: DutyRun,
  ): Promise<void> {
    const to = this.dueDay(r, r.falls_on, r.state ? calendars.get(r.state) : undefined);
    const settles = r.awaits_calendar && !to.awaits;
    const dueOn = settles ? to.on : r.due_on;
    const without = !r.inbox_ref || dueOn !== r.due_on;
    const wanted = without && dueOn <= plusDays(this.today(), r.remind_days);
    if (wanted && !sees) run.unseen.push({ dutyId: r.id, ownerId: r.owner_id });
    const near = wanted && sees;
    if (!settles && !near) return;
    const did = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const d = (
          await tx.query<DutyRow>(
            `select ${DUTY} from workflow.record_duty d where d.id = $1 for update`,
            [r.id],
          )
        ).rows[0];
        const open = d && (await this.openTurn(tx, r.id));
        const same =
          open?.turn_id === r.turn_id &&
          open.inbox_ref === r.inbox_ref &&
          d!.owner_id === r.owner_id;
        if (same && settles) await this.setDue(tx, open, to.on);
        if (same && near) await this.raise(tx, d!, { ...open, due_on: dueOn });
        await this.ledger(tx, "remind", r.id, {
          turn: r.turn_id,
          due_on: dueOn,
          ...(same ? { moved: settles, raised: near } : { stale: true }),
        });
        return same;
      },
      { action: "workflow.duty.remind" },
    );
    if (did && settles) run.moved++;
    if (did && near) run.raised++;
  }

  // ------------------------------------------------------------------ helpers

  private person(ctx: KernelContext, step: string): void {
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", {
        detail: "a person changes a duty",
        meta: { action: `workflow.duty.${step}` },
      });
  }

  private async allowed(
    ctx: KernelContext,
    what: "read" | "change",
    type: string,
    refs: readonly string[],
    userId = ctx.principal.id,
  ): Promise<Set<string>> {
    const asked = [...new Set(refs)];
    if (!asked.length) return new Set();
    return new Set(await this.o.records.allowed(ctx, what, type, asked, userId));
  }

  /** A record that the caller may not see does not exist for them. */
  private async may(ctx: KernelContext, what: "read" | "change", r: DutyRecord): Promise<void> {
    if (!(await this.allowed(ctx, "read", r.type, [r.ref])).has(r.ref))
      throw new NotFoundError("record");
    if (what === "change" && !(await this.allowed(ctx, "change", r.type, [r.ref])).has(r.ref))
      throw this.notYours();
  }
  private notYours(): IpbError {
    return new IpbError("IPB-UX-011", { detail: "you may not change the duties of this record" });
  }

  private async ownerSees(ctx: KernelContext, r: DutyRecord, ownerId: string): Promise<void> {
    if (typeof ownerId !== "string" || !ownerId || ownerId.length > 200)
      throw invalid("a duty has a person as its owner");
    if (!(await this.allowed(ctx, "read", r.type, [r.ref], ownerId)).has(r.ref))
      throw new DutyError("owner_cannot_see", "the owner of a duty may see its record");
  }

  /** A duty, by its id or a turn's, whose record the caller may see; anything else is not found. */
  private async found(ctx: KernelContext, dutyOrTurnId: string): Promise<DutyRow> {
    const d = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<DutyRow>(
            `select ${DUTY} from workflow.record_duty d
            where d.id = $1
               or d.id = (select t.duty_id from workflow.record_duty_turn t where t.id = $1)`,
            [dutyOrTurnId],
          )
        ).rows[0],
    );
    if (!d || !(await this.allowed(ctx, "read", d.record_type, [d.record_ref])).has(d.record_ref))
      throw new NotFoundError("duty");
    return d;
  }

  private async locked(tx: Tx, dutyId: string): Promise<DutyRow> {
    const d = (
      await tx.query<DutyRow>(
        `select ${DUTY} from workflow.record_duty d where d.id = $1 for update`,
        [dutyId],
      )
    ).rows[0];
    if (!d) throw new NotFoundError("duty");
    if (d.ended_at) throw new DutyError("duty_ended", "this duty has ended");
    return d;
  }

  private async openTurn(tx: Tx, dutyId: string): Promise<TurnRow | undefined> {
    return (
      await tx.query<TurnRow>(
        `select ${TURN} from workflow.record_duty_turn t where t.duty_id = $1 and t.state = 'open' for update`,
        [dutyId],
      )
    ).rows[0];
  }

  private async calendarOf(ctx: KernelContext, state: string | undefined) {
    if (state === undefined) return undefined;
    if (!this.o.calendar)
      throw new DutyError("calendar_required", "this product gives no holidays of a State");
    return this.o.calendar(ctx, state);
  }

  /** The day of the rule after `after`, or nothing when the rule or `until` is over. */
  private nextFall(rule: Recurrence, after: string, until: string | null): string | null {
    let due: Date | null;
    try {
      due = nextDue(rule, endOfLocalDay(after, this.offset), {
        utcOffsetMinutes: this.offset,
        fiscalYearStartMonth: this.o.fiscalYearStartMonth ?? 4,
      });
    } catch (e) {
      if (e instanceof RecurrenceError)
        throw e.reason === "business_calendar_required"
          ? invalid("a duty's rule counts calendar days; use onHoliday for the holidays")
          : invalid("the rule gives no day");
      throw e;
    }
    const on = due && localDateOf(due, this.offset);
    return on && (until === null || on <= until) ? on : null;
  }

  /** Where the day of the rule goes; `awaits` while the State's list does not cover it. */
  private dueDay(
    d: Pick<DutyRow, "state" | "on_holiday">,
    falls: string,
    calendar: BusinessCalendar | undefined,
  ): { on: string; awaits: boolean } {
    if (!d.on_holiday) return { on: falls, awaits: false };
    if (!calendar) return { on: falls, awaits: true };
    try {
      return { on: moveToBusinessDay(falls, d.on_holiday, calendar), awaits: false };
    } catch (e) {
      if (e instanceof RecurrenceError && e.reason === "calendar_year_missing")
        return { on: falls, awaits: true };
      throw e;
    }
  }

  private async addTurn(
    tx: Tx,
    d: DutyRow,
    falls: string,
    calendar: BusinessCalendar | undefined,
    ownerSees = true,
  ): Promise<TurnRow> {
    const to = this.dueDay(d, falls, calendar);
    const t = (
      await tx.query<TurnRow>(
        `insert into workflow.record_duty_turn as t
           (id, tenant_id, legal_entity_id, duty_id, falls_on, due_on, awaits_calendar, state)
         values ($1, $2, $3, $4, $5, $6, $7, 'open') returning ${TURN}`,
        [newId("rdt"), tx.ctx.tenantId, d.legal_entity_id, d.id, falls, to.on, to.awaits],
      )
    ).rows[0]!;
    await this.ledger(tx, "turn", d.id, {
      turn: t.turn_id,
      falls_on: falls,
      due_on: to.on,
      awaits_calendar: to.awaits,
    });
    if (ownerSees && to.on <= plusDays(this.today(), d.remind_days)) await this.raise(tx, d, t);
    return t;
  }

  private async setDue(tx: Tx, t: TurnRow, on: string): Promise<void> {
    await tx.query(
      "update workflow.record_duty_turn set due_on = $2, awaits_calendar = false where id = $1",
      [t.turn_id, on],
    );
    // An item that is there already names the old day: take it away and raise a new one.
    if (t.inbox_ref && on !== t.due_on) {
      await this.o.inbox.resolveFor(tx, DUTY_INBOX_MODULE, t.turn_id, "moved");
      await tx.query("update workflow.record_duty_turn set inbox_ref = null where id = $1", [
        t.turn_id,
      ]);
    }
  }

  private async raise(tx: Tx, d: DutyRow, t: TurnRow): Promise<void> {
    const { id } = await this.o.inbox.raise(tx, {
      type: "task",
      productModule: DUTY_INBOX_MODULE,
      recordRef: t.turn_id,
      title: (this.o.inboxTitle?.({ dueOn: t.due_on }) ?? `A duty is due on ${t.due_on}`).slice(
        0,
        200,
      ),
      assignee: { kind: "user", id: d.owner_id },
      severity: "info",
      actionHint: "close_duty",
      deepLink: this.o.deepLink({
        dutyId: d.id,
        record: { type: d.record_type, ref: d.record_ref },
      }),
      helpKey: this.o.helpKey ?? "hlp.obligation.task_due",
      dueAt: endOfLocalDay(t.due_on, this.offset).toISOString(),
    });
    await tx.query("update workflow.record_duty_turn set inbox_ref = $2 where id = $1", [
      t.turn_id,
      id,
    ]);
  }

  private async closeTurn(
    tx: Tx,
    t: TurnRow,
    how: "done" | "not_needed",
    note: string | null,
    evidence: readonly EvidenceRef[],
  ): Promise<DutyTurn> {
    const r = await tx.query<TurnRow>(
      `update workflow.record_duty_turn as t
          set state = $2, note = $3, evidence = $4::jsonb, closed_by = $5, closed_at = now()
        where id = $1 returning ${TURN}`,
      [t.turn_id, how, note, JSON.stringify(evidence), tx.ctx.principal.id],
    );
    await this.o.inbox.resolveFor(tx, DUTY_INBOX_MODULE, t.turn_id, how);
    return toTurn(r.rows[0]!);
  }

  private due(d: DutyRow, t: TurnRow): DueDuty {
    return { ...toDuty(d), turn: toTurn(t), late: t.due_on < this.today() };
  }

  /** Ids, days and states only: never the title or a note. */
  private async ledger(
    tx: Tx,
    step: string,
    dutyId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.o.audit.record(tx, {
      action: `workflow.duty.${step}`,
      resourceType: "record_duty",
      resourceId: dutyId,
      after,
      businessIds: [dutyId],
    });
  }
}
