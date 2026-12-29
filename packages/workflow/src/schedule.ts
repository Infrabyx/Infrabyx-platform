// Jobs that run once a day at a time of day (Finbyx PR-FBX-932; R1-D-749): a module registers a job
// with its time, its switch and, if it needs one, its calendar; every attempt is a row that people can
// read (`workflow.scheduled_run`, 0015). For one record's own moment there are timers (`timers.ts`).
//   * Call `tick` every minute or so in each worker. It reads the tenants only when a job is due, so a
//     quiet minute costs nothing. Several workers may tick: an attempt is claimed by its unique key.
//   * A run that fails is tried again on the same day, and one whose worker stopped is taken for lost
//     when its lease ends. So a job may run twice, and must do no harm then.
//   * `on` is asked at each scan, so a switch that is turned off stops the job from the next day at the
//     latest. The ids it answers are the legal entities that the job runs for, one by one.
//   * Days that no worker ran are caught up, but only where the job has run before: a switch turned on
//     today does not run yesterday.
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { localDay } from "@infrabyx/contracts/calendar";
import { newId } from "@infrabyx/crypto";
import type { TenantSweep } from "@infrabyx/tenancy";
import { PRODUCT_TIMER_KIND_REGEX, type ProductTimerKind } from "./timers.js";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODE = /^[A-Za-z0-9_.:-]{1,64}$/;
const MINUTE = 60_000;

export interface ScheduledRunOf {
  /** The local day the run is for: also when it is caught up later. */
  day: string;
  /** Null for a job that runs once for the workspace. */
  entityId: string | null;
  attempt: number;
  runId: string;
}

export interface ScheduledJob {
  /** `<product>.<area>.<name>`, as for a timer of a product. */
  key: ProductTimerKind;
  /** `HH:MM`, in `timeZone`. */
  at: string;
  /** Default `Asia/Kolkata`. */
  timeZone?: string;
  /**
   * The switch, read from your settings: false for off, true for one run for the workspace, or the ids
   * of the legal entities it is on for.
   */
  on: (ctx: KernelContext) => Promise<boolean | readonly string[]>;
  /** Whether it runs on this day, for example a working day of the bank. Default: every day. */
  runsOn?: (ctx: KernelContext, day: string, entityId: string | null) => Promise<boolean>;
  /** The work. It answers what it counted: numbers, never names or data. */
  run: (ctx: KernelContext, of: ScheduledRunOf) => Promise<Record<string, number> | void>;
  /** Attempts on one day, 1 to 10. Default 3. */
  attempts?: number;
  /** Minutes until a failed run is tried again. Default 15. */
  retryMinutes?: number;
  /** Minutes after which a run that has not ended is lost. Longer than the job takes. Default 60. */
  leaseMinutes?: number;
  /** Days that are caught up, 0 to 7. Default 1. */
  catchUpDays?: number;
}

export type ScheduledRunState = "running" | "done" | "failed" | "lost";
export interface ScheduledRun {
  id: string;
  job: string;
  entityId: string | null;
  day: string;
  attempt: number;
  state: ScheduledRunState;
  startedAt: string;
  endedAt: string | null;
  counts: Record<string, number>;
  error: string | null;
}

export interface ScheduledTick {
  done: number;
  failed: number;
  /** The jobs, tenants and days that failed in this tick, for an alert. `last`: no further attempt. */
  failures: Array<{
    job: string;
    tenantId: string;
    entityId: string | null;
    day: string;
    error: string;
    last: boolean;
  }>;
}

interface Row {
  id: string;
  job: string;
  legal_entity_id: string | null;
  for_day: string;
  attempt: number;
  state: ScheduledRunState;
  started_at: Date | string;
  ended_at: Date | string | null;
  lease_until: Date | string;
  counts: Record<string, number>;
  error: string | null;
}
const COLUMNS =
  "id, job, legal_entity_id, for_day::text as for_day, attempt, state, started_at, ended_at, lease_until, counts, error";
const iso = (d: Date | string): string => new Date(d).toISOString();

const localTime = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
const dayBefore = (day: string, n: number): string =>
  new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10);

function errorCode(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && CODE.test(code) ? code : "error";
}
function counted(raw: unknown): Record<string, number> {
  const all = Object.entries((raw ?? {}) as Record<string, unknown>);
  if (
    all.length > 20 ||
    all.some(([k, v]) => !/^[a-z][A-Za-z0-9_]{0,39}$/.test(k) || !Number.isFinite(v))
  )
    throw Object.assign(new TypeError("a job answers at most 20 numbers"), {
      code: "counts_invalid",
    });
  return Object.fromEntries(all) as Record<string, number>;
}

type Resolved = Required<Omit<ScheduledJob, "runsOn">> & Pick<ScheduledJob, "runsOn">;
/** Leaves a transaction in which nothing was written: the kernel asks for a ledger entry otherwise. */
class NoClaim extends Error {
  constructor(readonly why: "nothing" | "busy") {
    super(why);
  }
}
type Outcome = "done" | "failed" | "failed_last" | "busy" | "nothing";

export class ScheduledJobs {
  private readonly jobs = new Map<string, Resolved>();
  /** When this worker looks at a job again (epoch milliseconds). Missing: at the next tick. */
  private readonly next = new Map<string, number>();
  private readonly now: () => number;

  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      /** Names the principal that the jobs run as (`jobPrincipal`). */
      sweep: Pick<TenantSweep, "run">;
      now?: () => number;
    },
  ) {
    this.now = o.now ?? Date.now;
  }

  register(job: ScheduledJob): this {
    const j: Resolved = {
      timeZone: "Asia/Kolkata",
      attempts: 3,
      retryMinutes: 15,
      leaseMinutes: 60,
      catchUpDays: 1,
      ...job,
    };
    const whole = (n: number, min: number, max: number) =>
      Number.isInteger(n) && n >= min && n <= max;
    if (!PRODUCT_TIMER_KIND_REGEX.test(j.key))
      throw new RangeError(`job ${j.key}: <product>.<area>.<name> in lower case`);
    if (!TIME.test(j.at)) throw new RangeError(`job ${j.key}: at is HH:MM`);
    if (
      !whole(j.attempts, 1, 10) ||
      !whole(j.retryMinutes, 1, 720) ||
      !whole(j.leaseMinutes, 1, 1440) ||
      !whole(j.catchUpDays, 0, 7)
    )
      throw new RangeError(`job ${j.key}: attempts, minutes or days out of range`);
    localTime(new Date(0), j.timeZone); // throws for a zone that does not exist
    if (this.jobs.has(j.key)) throw new Error(`job ${j.key} is registered twice`);
    this.jobs.set(j.key, j);
    return this;
  }

  /** Runs what is due. Call it every minute or so; two calls at once are safe. */
  async tick(): Promise<ScheduledTick> {
    const out: ScheduledTick = { done: 0, failed: 0, failures: [] };
    for (const j of this.jobs.values()) {
      const now = this.now();
      if ((this.next.get(j.key) ?? 0) > now) continue;
      // Looks again after the pause, unless everything of today is settled: then tomorrow at its time.
      this.next.set(j.key, now + j.retryMinutes * MINUTE);
      const today = localDay(new Date(now), j.timeZone);
      const passed = localTime(new Date(now), j.timeZone) >= j.at;
      const results = await this.o.sweep.run((ctx) => this.runDue(j, ctx, today, passed, out));
      const open = results.some((r) => !r.ok || r.value === true);
      for (const r of results)
        if (!r.ok)
          this.fail(out, {
            job: j.key,
            tenantId: r.tenantId,
            entityId: null,
            day: today,
            error: r.error ?? "error",
            last: false,
          });
      if (!open) this.next.set(j.key, this.nextTime(j, now));
    }
    return out;
  }

  /** The newest first, at most 200: the workspace's, and those of the context's legal entity. */
  runs(
    ctx: KernelContext,
    q: { job?: string; state?: ScheduledRunState; before?: string } = {},
  ): Promise<ScheduledRun[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>(
        `select ${COLUMNS} from workflow.scheduled_run
          where ($1::text is null or job = $1) and ($2::text is null or state = $2)
            and ($3::timestamptz is null or started_at < $3)
          order by started_at desc, id desc limit 200`,
        [q.job ?? null, q.state ?? null, q.before ?? null],
      );
      return r.rows.map((x) => ({
        id: x.id,
        job: x.job,
        entityId: x.legal_entity_id,
        day: x.for_day,
        attempt: x.attempt,
        state: x.state,
        startedAt: iso(x.started_at),
        endedAt: x.ended_at === null ? null : iso(x.ended_at),
        counts: x.counts,
        error: x.error,
      }));
    });
  }

  /** The first whole minute after `now` at which the clock of the job's zone shows its time. */
  private nextTime(j: Resolved, now: number): number {
    const start = Math.floor(now / MINUTE) * MINUTE + MINUTE;
    // Two days hold every time of day, also where a clock changes and one is left out.
    for (let t = start; t < start + 2880 * MINUTE; t += MINUTE)
      if (localTime(new Date(t), j.timeZone) === j.at) return t;
    return start;
  }

  private fail(out: ScheduledTick, f: ScheduledTick["failures"][number]): void {
    out.failed += 1;
    out.failures.push(f);
  }

  /** One tenant: every entity and every day that is due. True when something is left for later. */
  private async runDue(
    j: Resolved,
    ctx: KernelContext,
    today: string,
    passed: boolean,
    out: ScheduledTick,
  ): Promise<boolean> {
    const on = await j.on(ctx);
    const entities: readonly (string | null)[] = on === true ? [null] : on === false ? [] : on;
    let open = false;
    for (const entityId of entities) {
      for (const day of await this.daysDue(j, ctx, entityId, today, passed)) {
        const [outcome, error] = await this.one(j, ctx, entityId, day);
        if (outcome === "done") out.done += 1;
        if (outcome === "busy" || outcome === "failed") open = true;
        if (outcome === "failed" || outcome === "failed_last")
          this.fail(out, {
            job: j.key,
            tenantId: ctx.tenantId,
            entityId,
            day,
            error: error ?? "error",
            last: outcome === "failed_last",
          });
      }
    }
    return open;
  }

  private async daysDue(
    j: Resolved,
    workspace: KernelContext,
    entityId: string | null,
    today: string,
    passed: boolean,
  ): Promise<string[]> {
    const ctx: KernelContext = entityId === null ? workspace : { ...workspace, entityId };
    const first = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ day: string | null }>(
        `select min(for_day)::text as day from workflow.scheduled_run
          where job = $1 and legal_entity_id is not distinct from $2`,
        [j.key, entityId],
      );
      return r.rows[0]?.day ?? null;
    });
    const days: string[] = [];
    for (let n = j.catchUpDays; n > 0; n--) {
      const day = dayBefore(today, n);
      if (first !== null && day >= first) days.push(day);
    }
    return passed ? [...days, today] : days;
  }

  private async one(
    j: Resolved,
    workspace: KernelContext,
    entityId: string | null,
    day: string,
  ): Promise<[Outcome, string?]> {
    // A transaction sees the rows of one legal entity: the one that this run is for.
    const ctx: KernelContext = entityId === null ? workspace : { ...workspace, entityId };
    // The calendar first, so that a day off leaves no row; a calendar that fails is a failed run.
    let calendarError: unknown;
    try {
      if (j.runsOn && !(await j.runsOn(ctx, day, entityId))) return ["nothing"];
    } catch (e) {
      calendarError = e;
    }
    const claim = await this.claim(j, ctx, entityId, day);
    if (typeof claim === "string") return [claim];
    const of = { day, entityId, attempt: claim.attempt, runId: claim.id };
    try {
      if (calendarError !== undefined) throw calendarError;
      const counts = counted(await j.run(ctx, of));
      await this.end(ctx, claim.id, "done", counts, null);
      return ["done"];
    } catch (e) {
      const error = errorCode(e);
      await this.end(ctx, claim.id, "failed", {}, error);
      return [claim.attempt >= j.attempts ? "failed_last" : "failed", error];
    }
  }

  /** The next attempt, or why there is none: settled, still running elsewhere, or a pause. */
  private async claim(
    j: Resolved,
    ctx: KernelContext,
    entityId: string | null,
    day: string,
  ): Promise<{ id: string; attempt: number } | "nothing" | "busy"> {
    const work = async (tx: Tx): Promise<{ id: string; attempt: number } | "nothing"> => {
      const last = (
        await tx.query<Row & { over: boolean; paused: boolean }>(
          `select ${COLUMNS}, lease_until <= now() as over,
                    coalesce(ended_at + make_interval(mins => $4) > now(), false) as paused
               from workflow.scheduled_run
              where job = $1 and legal_entity_id is not distinct from $2 and for_day = $3::date
              order by attempt desc limit 1`,
          [j.key, entityId, day, j.retryMinutes],
        )
      ).rows[0];
      if (last?.state === "done") throw new NoClaim("nothing");
      if (last?.state === "running" && !last.over) throw new NoClaim("busy");
      const used = last !== undefined && last.attempt >= j.attempts;
      if (last?.state === "running") {
        await this.endIn(tx, last.id, "lost", {}, null, used);
        if (used) return "nothing";
      }
      if (used) throw new NoClaim("nothing");
      if (last?.state === "failed" && last.paused) throw new NoClaim("busy");
      const id = newId("srn");
      const attempt = (last?.attempt ?? 0) + 1;
      const r = await tx.query<{ id: string }>(
        `insert into workflow.scheduled_run
             (id, tenant_id, legal_entity_id, job, for_day, attempt, state, lease_until)
           values ($1, $2, $3, $4, $5::date, $6, 'running', now() + make_interval(mins => $7))
           on conflict do nothing returning id`,
        [id, ctx.tenantId, entityId, j.key, day, attempt, j.leaseMinutes],
      );
      if (!r.rows.length) throw new NoClaim("busy");
      await this.o.audit.record(tx, {
        action: "workflow.scheduled_run.start",
        resourceType: "workflow.scheduled_run",
        resourceId: id,
        after: { job: j.key, day, attempt, ...(entityId ? { legal_entity_id: entityId } : {}) },
      });
      return { id, attempt };
    };
    try {
      return await this.o.kernel.mutate(ctx, work, { action: "workflow.scheduled_run.start" });
    } catch (e) {
      if (e instanceof NoClaim) return e.why;
      throw e;
    }
  }

  private end(
    ctx: KernelContext,
    id: string,
    state: "done" | "failed",
    counts: Record<string, number>,
    error: string | null,
  ): Promise<void> {
    return this.o.kernel.mutate(ctx, (tx) => this.endIn(tx, id, state, counts, error), {
      action: `workflow.scheduled_run.${state}`,
    });
  }

  /** A run that another worker took for lost keeps that state: nothing is written then. */
  private async endIn(
    tx: Tx,
    id: string,
    state: "done" | "failed" | "lost",
    counts: Record<string, number>,
    error: string | null,
    last?: boolean,
  ): Promise<void> {
    const r = await tx.query(
      `update workflow.scheduled_run set state = $2, ended_at = clock_timestamp(), counts = $3::jsonb, error = $4
        where id = $1 and state = 'running' returning id`,
      [id, state, JSON.stringify(counts), error],
    );
    await this.o.audit.record(tx, {
      action: `workflow.scheduled_run.${state}`,
      resourceType: "workflow.scheduled_run",
      resourceId: id,
      after: {
        ...counts,
        recorded: r.rows.length === 1,
        ...(error ? { error } : {}),
        ...(last ? { last: true } : {}),
      },
    });
  }
}
