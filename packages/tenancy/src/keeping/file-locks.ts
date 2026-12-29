// The fixed lock of files, as a choice for one class of records in one tenant (R1-D-726; IPB-01-28,
// IPB-02-24). Off until one person asks and another approves, each with a fresh sign-in, because
// nobody can take a lock back before its day. A lock is as long as the record is kept, and at most
// `stepDays` at a time: a job lengthens it before it ends. That way an event that has not happened
// yet, or a hold, needs no lock without an end. Nothing here deletes.
import { localDay } from "@infrabyx/contracts/calendar";
import type { ErasureCheck, ErasureWork } from "@infrabyx/contracts";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  keepingOf,
  type Keeping,
  type KeepingFacts,
  type RecordClass,
} from "@infrabyx/contracts/keeping";
import {
  isValidStorageKey,
  type ObjectMeta,
  type StoragePort,
  type VerifiedClaims,
} from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { ConflictError, NotFoundError } from "../errors.js";
import { roleHeldBefore, samePersonRef } from "../erasure/people.js";
import { assertFreshSignIn } from "../fresh-proof.js";
import {
  actingPerson,
  assertNarrower,
  narrowed,
  refused,
  type LegalHolds,
  type PeopleOptions,
} from "./holds.js";

export const FILE_LOCK_ASKERS: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];
export const FILE_LOCK_APPROVERS: readonly string[] = ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"];
/** An approval has to come within this time. */
export const FILE_LOCK_LAPSE_DAYS = 14;

const DAY = 86_400_000;

export interface FileLockOptions extends PeopleOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  storage: Pick<StoragePort, "putWithRetention" | "extendRetention" | "retentionOf">;
  /** `recordClasses([...])` of the product. */
  classes: ReadonlyMap<string, RecordClass>;
  /** A held file stays locked. */
  holds: LegalHolds;
  /** The longest lock at once, in days (default 366). */
  stepDays?: number;
  /** A lock that ends within this many days is lengthened (default 60). */
  aheadDays?: number;
  now?: () => number;
}

export interface FileLockChoice {
  id: string;
  recordClass: string;
  why: string;
  state: "asked" | "lapsed" | "on" | "end_asked" | "ended";
  askedBy: string;
  approvedBy: string | null;
  endedAt: Date | null;
}
export interface LockedFile {
  key: string;
  recordClass: string;
  /** The last day it is kept, or null while an event is missing. */
  keptUntil: string | null;
  lockedUntil: Date;
}
export interface FileLockRun {
  extended: number;
  /** Their time is over and nothing holds them: their lock runs out. */
  over: number;
  /** Listed, but the store has no such file or no lock on it. Look at each. */
  notLocked: string[];
  /** The store was away, or the product no longer names the class; the next run tries again. */
  failed: string[];
}

interface Choice {
  id: string;
  record_class: string;
  why: string;
  asked_by: string;
  asked_subject: string | null;
  asked_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
  stop_asked_by: string | null;
  stop_subject: string | null;
  stop_asked_at: Date | null;
  stopped_at: Date | null;
}
interface FileRow {
  storage_key: string;
  record_class: string;
  facts: Record<string, string>;
  subject_refs: string[];
  locked_until: Date | null;
}

/** When the last day is over in India. */
const endOf = (day: string) => Date.parse(`${day}T00:00:00+05:30`) + DAY;

/**
 * Until when a file is locked now, or null when it needs no lock: to the end of its last day, but at
 * most `stepDays` from now; the whole step while an event is missing or a hold stands.
 */
export function lockUntil(
  k: Keeping,
  o: { held: boolean; now: number; stepDays: number },
): Date | null {
  const step = o.now + o.stepDays * DAY;
  if (o.held || k.state === "open") return new Date(step);
  return k.state === "kept" ? new Date(Math.min(endOf(k.lastDay!), step)) : null;
}

/**
 * For `ErasureChecks.retention`: clear only when the time of every record that the erasure touches is
 * over. `records` finds them; one of an unknown class stops the erasure.
 */
export function keepingCheck(
  classes: ReadonlyMap<string, RecordClass>,
  records: (
    tx: Tx,
    w: ErasureWork,
  ) => Promise<ReadonlyArray<{ class: string; facts: KeepingFacts }>>,
  now: () => number = Date.now,
): ErasureCheck {
  return async (tx, w) => {
    const today = localDay(new Date(now()));
    for (const r of await records(tx, w)) {
      const c = classes.get(r.class);
      if (!c || keepingOf(c, r.facts, today).state !== "ended") return "stop";
    }
    return "clear";
  };
}

export class FileLocks {
  private readonly stepDays: number;
  private readonly aheadDays: number;

  constructor(private readonly o: FileLockOptions) {
    assertNarrower(FILE_LOCK_APPROVERS, o);
    if (!narrowed(FILE_LOCK_ASKERS, o).length)
      throw new RangeError(`roles: name one of ${FILE_LOCK_ASKERS.join(", ")}, who can ask`);
    this.stepDays = o.stepDays ?? 366;
    this.aheadDays = o.aheadDays ?? 60;
    if (!(Number.isInteger(this.aheadDays) && this.aheadDays >= 7))
      throw new RangeError("aheadDays: at least 7");
    if (
      !(Number.isInteger(this.stepDays) && this.stepDays <= 3660) ||
      this.stepDays < this.aheadDays + 30
    )
      throw new RangeError("stepDays: at least 30 more than aheadDays, at most 3,660");
    if (
      typeof o.storage.extendRetention !== "function" ||
      typeof o.storage.retentionOf !== "function"
    )
      throw new TypeError("this STORAGE adapter cannot lengthen a lock");
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  // ---- the choice, by two people

  /** Ask that the files of a class are locked from now on. Show the person that nobody can undo a lock. */
  async askStart(
    ctx: KernelContext,
    claims: VerifiedClaims,
    d: { recordClass: string; why: string },
  ): Promise<FileLockChoice> {
    assertFreshSignIn(ctx, claims, this.now());
    this.confirmed(d.recordClass);
    const action = "tenancy.file_lock.start_ask";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, FILE_LOCK_ASKERS, this.o);
        const open = (await this.choices(tx, d.recordClass)).filter((c) =>
          ["asked", "on", "end_asked"].includes(this.view(c).state),
        );
        if (open.length) throw new ConflictError("this class is locked, or somebody asked already");
        const row = (
          await tx.query<Choice>(
            `insert into tenancy.file_lock_choice (id, tenant_id, record_class, why, asked_by, asked_subject)
             values ($1, $2, $3, $4, $5, $6) returning *`,
            [newId("flc"), ctx.tenantId, d.recordClass, d.why.trim(), ctx.principal.id, me.subject],
          )
        ).rows[0]!;
        await this.ledger(tx, action, row);
        return this.view(row);
      },
      { action },
    );
  }

  approveStart(ctx: KernelContext, claims: VerifiedClaims, id: string): Promise<FileLockChoice> {
    return this.step(
      ctx,
      claims,
      id,
      "tenancy.file_lock.start",
      FILE_LOCK_APPROVERS,
      "asked",
      (c) => {
        this.confirmed(c.record_class);
        return {
          after: { id: c.asked_by, subject: c.asked_subject, at: c.asked_at },
          sql: "update tenancy.file_lock_choice set approved_by = $2, approved_at = now() where id = $1 returning *",
        };
      },
    );
  }

  /** Ask that no lock is lengthened any more. The locks that are there run to their day. */
  askEnd(ctx: KernelContext, claims: VerifiedClaims, id: string): Promise<FileLockChoice> {
    return this.step(
      ctx,
      claims,
      id,
      "tenancy.file_lock.end_ask",
      FILE_LOCK_ASKERS,
      "on",
      (_c, me) => ({
        sql: `update tenancy.file_lock_choice set stop_asked_by = $2, stop_asked_at = now(), stop_subject = $3
             where id = $1 returning *`,
        more: [me.subject],
      }),
    );
  }

  approveEnd(ctx: KernelContext, claims: VerifiedClaims, id: string): Promise<FileLockChoice> {
    return this.step(
      ctx,
      claims,
      id,
      "tenancy.file_lock.end",
      FILE_LOCK_APPROVERS,
      "end_asked",
      (c) => ({
        after: { id: c.stop_asked_by!, subject: c.stop_subject, at: c.stop_asked_at! },
        sql: "update tenancy.file_lock_choice set stopped_by = $2, stopped_at = now() where id = $1 returning *",
      }),
    );
  }

  /** The newest first, at most 200. */
  list(ctx: KernelContext): Promise<FileLockChoice[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, FILE_LOCK_APPROVERS, this.o);
      return (await this.choices(tx)).map((c) => this.view(c));
    });
  }

  /** Whether the files of a class are locked in this tenant: ask before you write one. */
  isOn(ctx: KernelContext, recordClass: string): Promise<boolean> {
    return this.o.kernel.read(
      ctx,
      async (tx) => (await this.active(tx, recordClass)) !== undefined,
    );
  }

  // ---- the files

  /**
   * Write a file with its lock. The list comes first, so that a file that was written and not noted
   * cannot exist; after a failure call it again with the same key.
   */
  async put(
    ctx: KernelContext,
    d: {
      key: string;
      recordClass: string;
      body: Uint8Array;
      /** The class of the bucket is `REGULATED` or `AUDIT`; a store refuses a lock elsewhere. */
      meta: ObjectMeta;
      facts: KeepingFacts;
      subjectRefs?: readonly string[];
    },
  ): Promise<LockedFile> {
    const until = await this.note(ctx, d, false);
    await this.o.storage.putWithRetention(d.key, d.body, until, d.meta);
    return this.noted(ctx, d.key, until);
  }

  /** Take in a file that is locked already, such as one written before the choice. */
  async take(
    ctx: KernelContext,
    d: {
      key: string;
      recordClass: string;
      facts: KeepingFacts;
      subjectRefs?: readonly string[];
    },
  ): Promise<LockedFile> {
    const until = await this.note(ctx, d, true);
    const now = await this.lengthen(d.key, until);
    if (!now)
      throw refused("IPB-SEC-022", "the file has no lock: write it with `put`", "file_not_locked");
    return this.noted(ctx, d.key, now);
  }

  /** The days of a file's events, when one happened or was wrong. The next run lengthens its lock. */
  async setFacts(
    ctx: KernelContext,
    key: string,
    facts: KeepingFacts,
  ): Promise<{ keptUntil: string | null }> {
    const action = "tenancy.file_lock.facts";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.file(tx, key);
        const k = this.keeping(row.record_class, facts);
        await tx.query(
          "update tenancy.file_lock set facts = $2, kept_until = $3 where storage_key = $1",
          [key, JSON.stringify(clean(facts)), k.missing.length ? null : k.lastDay],
        );
        await this.o.audit.record(tx, {
          action,
          resourceType: "file_lock",
          resourceId: key,
          before: { facts: row.facts },
          after: { facts: clean(facts) },
        });
        return { keptUntil: k.missing.length ? null : k.lastDay };
      },
      { action },
    );
  }

  /**
   * The job: run it every day for each tenant (`TenantSweep`). It lengthens the locks that end soon,
   * of the classes whose choice stands. At most `limit` files (default 500); call it again while it
   * lengthened that many.
   */
  async extendDue(ctx: KernelContext, o: { limit?: number } = {}): Promise<FileLockRun> {
    const out: FileLockRun = { extended: 0, over: 0, notLocked: [], failed: [] };
    const limit = o.limit ?? 500;
    let after = "";
    while (out.extended + out.failed.length + out.notLocked.length < limit) {
      const due = await this.o.kernel.read(ctx, async (tx) => {
        const rows = (
          await tx.query<FileRow>(
            `select f.* from tenancy.file_lock f
              where f.storage_key > $1 and (f.locked_until is null or f.locked_until < $2)
                and exists (select 1 from tenancy.file_lock_choice c
                  where c.tenant_id = f.tenant_id and c.record_class = f.record_class
                    and c.approved_at is not null and c.stopped_at is null)
              order by f.storage_key limit 100`,
            [after, new Date(this.now() + this.aheadDays * DAY)],
          )
        ).rows;
        const held = await this.held(tx, rows);
        return rows.map((r) => ({ r, held: held.has(r.storage_key) }));
      });
      if (due.length === 0) break;
      after = due.at(-1)!.r.storage_key;
      for (const { r, held } of due) {
        // A class that the product no longer names: its files are reported, and the rest goes on.
        if (!this.o.classes.has(r.record_class)) {
          out.failed.push(r.storage_key);
          continue;
        }
        const until = lockUntil(this.keeping(r.record_class, r.facts), {
          held,
          now: this.now(),
          stepDays: this.stepDays,
        });
        // The rest of a time that ends within the days ahead: the lock covers it already.
        if (!until) out.over++;
        else if (r.locked_until === null || until.getTime() > new Date(r.locked_until).getTime()) {
          try {
            const now = await this.lengthen(r.storage_key, until);
            if (now) {
              await this.noted(ctx, r.storage_key, now);
              out.extended++;
            } else out.notLocked.push(r.storage_key);
          } catch (e) {
            (codeOf(e) === "IPB-STOR-001" ? out.notLocked : out.failed).push(r.storage_key);
          }
        }
      }
    }
    return out;
  }

  // ---- inside

  private confirmed(recordClass: string): RecordClass {
    const c = this.o.classes.get(recordClass);
    if (!c) throw new RangeError(`no class ${recordClass}`);
    if (!c.periods.every((p) => p.confirmed))
      throw refused(
        "IPB-SEC-022",
        "counsel has not confirmed every period of this class",
        "period_not_confirmed",
      );
    return c;
  }

  private keeping(recordClass: string, facts: KeepingFacts): Keeping {
    const c = this.o.classes.get(recordClass);
    if (!c) throw new RangeError(`no class ${recordClass}`);
    return keepingOf(c, facts, localDay(new Date(this.now())));
  }

  private held(tx: Tx, rows: readonly FileRow[]): Promise<Set<string>> {
    return this.o.holds.heldAmong(
      tx,
      rows.map((r) => ({
        id: r.storage_key,
        classes: [r.record_class],
        subjectRefs: r.subject_refs,
      })),
    );
  }

  /** The lock as it is afterwards, never shorter; null when the file has none. */
  private async lengthen(key: string, until: Date): Promise<Date | null> {
    const is = await this.o.storage.retentionOf!(key);
    if (is.mode !== "COMPLIANCE" || is.retainUntil === null) return null;
    const now = new Date(is.retainUntil);
    if (now.getTime() >= until.getTime()) return now;
    return new Date((await this.o.storage.extendRetention!(key, until)).retainUntil ?? until);
  }

  /** The entry of the list, in a transaction of its own; the lock follows. */
  private async note(
    ctx: KernelContext,
    d: {
      key: string;
      recordClass: string;
      facts: KeepingFacts;
      subjectRefs?: readonly string[];
    },
    taken: boolean,
  ): Promise<Date> {
    if (!isValidStorageKey(d.key) || !d.key.startsWith(`tenant/${ctx.tenantId}/`))
      throw new RangeError("a storage key of this tenant is needed");
    const k = this.keeping(d.recordClass, d.facts);
    const action = taken ? "tenancy.file_lock.take" : "tenancy.file_lock.put";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        if (!(await this.active(tx, d.recordClass)))
          throw refused("IPB-SEC-022", "the files of this class are not locked", "file_lock_off");
        const row: FileRow = {
          storage_key: d.key,
          record_class: d.recordClass,
          facts: clean(d.facts),
          subject_refs: [...(d.subjectRefs ?? [])],
          locked_until: null,
        };
        const until = lockUntil(k, {
          held: (await this.held(tx, [row])).has(d.key),
          now: this.now(),
          stepDays: this.stepDays,
        });
        if (!until || until.getTime() <= this.now())
          throw refused("IPB-SEC-022", "its time is over: it needs no lock", "time_over");
        const r = await tx.query(
          `insert into tenancy.file_lock as f (tenant_id, storage_key, record_class, facts, subject_refs, kept_until)
           values ($1, $2, $3, $4, $5, $6)
           on conflict (tenant_id, storage_key) do update set facts = excluded.facts,
             subject_refs = excluded.subject_refs, kept_until = excluded.kept_until
             where f.locked_until is null and f.record_class = excluded.record_class`,
          [
            ctx.tenantId,
            d.key,
            d.recordClass,
            JSON.stringify(row.facts),
            row.subject_refs,
            k.missing.length ? null : k.lastDay,
          ],
        );
        if (!r.rowCount) throw new ConflictError("this key is on the list already");
        await this.o.audit.record(tx, {
          action,
          resourceType: "file_lock",
          resourceId: d.key,
          after: { recordClass: d.recordClass, facts: row.facts, until: until.toISOString() },
        });
        return until;
      },
      { action },
    );
  }

  private noted(ctx: KernelContext, key: string, until: Date): Promise<LockedFile> {
    const action = "tenancy.file_lock.locked";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = (
          await tx.query<FileRow & { kept_until: string | null }>(
            `update tenancy.file_lock set locked_until = greatest(locked_until, $2)
              where storage_key = $1 returning storage_key, record_class, kept_until::text, locked_until`,
            [key, until],
          )
        ).rows[0];
        if (!r) throw new NotFoundError("the file");
        await this.o.audit.record(tx, {
          action,
          resourceType: "file_lock",
          resourceId: key,
          after: { until: until.toISOString() },
        });
        return {
          key,
          recordClass: r.record_class,
          keptUntil: r.kept_until,
          lockedUntil: new Date(r.locked_until!),
        };
      },
      { action },
    );
  }

  private async file(tx: Tx, key: string): Promise<FileRow> {
    const r = await tx.query<FileRow>(
      "select * from tenancy.file_lock where storage_key = $1 for update",
      [key],
    );
    if (!r.rows[0]) throw new NotFoundError("the file");
    return r.rows[0];
  }

  private async choices(tx: Tx, recordClass?: string): Promise<Choice[]> {
    return (
      await tx.query<Choice>(
        `select * from tenancy.file_lock_choice where $1::text is null or record_class = $1
          order by asked_at desc, id desc limit 200`,
        [recordClass ?? null],
      )
    ).rows;
  }

  private async active(tx: Tx, recordClass: string): Promise<Choice | undefined> {
    return (
      await tx.query<Choice>(
        `select * from tenancy.file_lock_choice
          where record_class = $1 and approved_at is not null and stopped_at is null`,
        [recordClass],
      )
    ).rows[0];
  }

  private view(c: Choice): FileLockChoice {
    return {
      id: c.id,
      recordClass: c.record_class,
      why: c.why,
      state: c.stopped_at
        ? "ended"
        : c.stop_asked_at
          ? "end_asked"
          : c.approved_at
            ? "on"
            : this.now() - new Date(c.asked_at).getTime() >= FILE_LOCK_LAPSE_DAYS * DAY
              ? "lapsed"
              : "asked",
      askedBy: c.asked_by,
      approvedBy: c.approved_by,
      endedAt: c.stopped_at ? new Date(c.stopped_at) : null,
    };
  }

  private async step(
    ctx: KernelContext,
    claims: VerifiedClaims,
    id: string,
    action: string,
    roles: readonly string[],
    from: FileLockChoice["state"],
    plan: (
      c: Choice,
      me: { subject: string | null },
    ) => {
      sql: string;
      more?: unknown[];
      /** The person who asked: this one is another, and held the role before. */
      after?: { id: string; subject: string | null; at: Date };
    },
  ): Promise<FileLockChoice> {
    assertFreshSignIn(ctx, claims, this.now());
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, roles, this.o);
        const c = (
          await tx.query<Choice>(
            "select * from tenancy.file_lock_choice where id = $1 for update",
            [id],
          )
        ).rows[0];
        if (!c) throw new NotFoundError("the choice");
        const { state } = this.view(c);
        if (state !== from) throw new ConflictError(`this choice is ${state}`);
        const p = plan(c, me);
        if (p.after) {
          if (samePersonRef(me, p.after))
            throw refused("IPB-SEC-007", "another person has to agree", "same_person");
          const allowed = narrowed(roles, this.o).filter((r) => ctx.principal.roles.includes(r));
          if (!roleHeldBefore(me, allowed, new Date(p.after.at)))
            throw refused("IPB-SEC-007", "the role was given after the request", "role_too_new");
        }
        const row = (await tx.query<Choice>(p.sql, [id, ctx.principal.id, ...(p.more ?? [])]))
          .rows[0]!;
        await this.ledger(tx, action, row);
        return this.view(row);
      },
      { action },
    );
  }

  private async ledger(tx: Tx, action: string, c: Choice): Promise<void> {
    await this.o.audit.record(tx, {
      action,
      resourceType: "file_lock_choice",
      resourceId: c.id,
      after: { recordClass: c.record_class, why: c.why },
    });
  }
}

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const clean = (facts: KeepingFacts): Record<string, string> =>
  Object.fromEntries(
    Object.entries(facts).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
