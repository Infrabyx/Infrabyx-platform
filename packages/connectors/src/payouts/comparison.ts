// The daily comparison of the payouts with the statement of the account that paid (step 3 of the plan;
// R1-D-784). The product brings the lines of its bank's statement; each payout is asked for at the
// vendor; its lines and the vendor's last answer are kept; and every difference is kept for a person, who closes it. Nothing is paid, sent again or
// corrected here.
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  PAYOUT_CLOSINGS,
  type PayoutClosing,
  type PayoutDifferenceKind,
  type PayoutsPort,
  type PayoutState,
} from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { payoutDayStart, type PayoutAccount } from "./rules.js";

/** One line of the bank's statement. */
export interface PayoutStatementLine {
  /** The bank's own number of the line; the same line has the same number in every statement. */
  lineRef: string;
  /** The day it was booked, `YYYY-MM-DD`. */
  bookedOn: string;
  /** Out of the account, or into it. */
  direction: "debit" | "credit";
  amountMinor: number;
  /** The bank's reference of the payment, when the statement has one. */
  utr?: string | null;
  /** The text of the line. It is only searched for our number, and never kept: it can hold a name. */
  text?: string;
}

export interface PayoutDifference {
  kind: PayoutDifferenceKind;
  payoutId: string | null;
  lineRef: string | null;
  /** The day of that line. */
  bookedOn: string | null;
  /** What the payout says, and what the bank shows, in paise. Null: not known. */
  expectedMinor: number | null;
  foundMinor: number | null;
}

/** A line of the account that belongs to a payout; kept, so that a second debit is seen months later. */
export type PayoutLine = Pick<
  PayoutStatementLine,
  "lineRef" | "bookedOn" | "direction" | "amountMinor"
>;

/** The vendor's last answer. `unshown`: it does not show the payout. */
export type PayoutAnswer = PayoutState | "mismatch" | "seen_before" | "unshown";

/** A payout that was sent, and how it stands. */
export interface PayoutStanding {
  payoutId: string;
  amountMinor: number;
  /** The days in India on which it was noted, and last sent. */
  createdOn: string;
  sentOn: string;
  /** `silent`: the vendor never said anything about it. */
  state: PayoutAnswer | "silent";
  /** The day on which this state was first seen. */
  since: string;
  utr: string | null;
  /** Its lines in earlier statements. */
  lines: readonly PayoutLine[];
}

/** How many days a payment may be on its way before its line is missed. Weekends and holidays fit in. */
export const PAYOUT_GRACE_DAYS = 5;
/** For so many days after it was sent, a payout is asked for each day, also a paid one. */
export const PAYOUT_WATCH_DAYS = 30;
const DAY = 86_400_000;
/** The reasons of `IPB-PORT-002` at `getStatus` that are an answer. Every other one is silence. */
const ANSWERS: Readonly<Record<string, PayoutAnswer>> = {
  payout_mismatch: "mismatch",
  seen_before: "seen_before",
  pending_unresolved: "unshown",
};
/** A shorter reference could be part of another number. */
const LEAST_UTR = 10;

const plain = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** The day in India. */
const dayOf = (at: Date): string =>
  new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const plusDays = (day: string, n: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Oldest first, and always in the same order: a difference names the same line in each run. */
const byDay = (a: PayoutLine, b: PayoutLine): number =>
  a.bookedOn === b.bookedOn
    ? Number(a.lineRef > b.lineRef) - Number(a.lineRef < b.lineRef)
    : a.bookedOn < b.bookedOn
      ? -1
      : 1;
const sum = (lines: readonly PayoutLine[]): number => lines.reduce((n, l) => n + l.amountMinor, 0);

/** The payouts and the bank references that a line may name, to look them up. */
function namedIn(lines: readonly PayoutStatementLine[]): { ids: string[]; utrs: string[] } {
  const ids = new Set<string>();
  const utrs = new Set<string>();
  for (const l of lines) {
    for (const m of plain(l.text ?? "").matchAll(/IPBP([0-9A-F]{32})/g))
      ids.add(`ipbp_${m[1]!.toLowerCase()}`);
    if (l.utr) utrs.add(plain(l.utr));
    for (const word of (l.text ?? "").split(/[^A-Za-z0-9]+/))
      if (word.length >= LEAST_UTR && /\d/.test(word)) utrs.add(plain(word));
  }
  return { ids: [...ids], utrs: [...utrs] };
}

/**
 * The comparison itself, without any side effect. `lines` is a whole statement that ends with the day
 * `to`. `matched` are its lines that belong to a payout. `held`: a debit that may belong to a payout
 * whose reference is not known yet; it is told once that payout is five days old.
 */
export function comparePayouts(o: {
  to: string;
  lines: readonly PayoutStatementLine[];
  payouts: readonly PayoutStanding[];
}): {
  found: PayoutDifference[];
  matched: { payoutId: string; line: PayoutLine }[];
  held: number;
} {
  const found: PayoutDifference[] = [];
  const matched: { payoutId: string; line: PayoutLine }[] = [];
  const loose: PayoutStatementLine[] = [];
  /** A day up to which everything had time to come. */
  const lastSure = plusDays(o.to, -PAYOUT_GRACE_DAYS);
  const of = new Map(o.payouts.map((p) => [p, [...p.lines]]));
  const at = (l: PayoutLine) => `${l.bookedOn} ${l.lineRef}`;
  const kept = new Set(o.payouts.flatMap((p) => p.lines.map(at)));
  for (const l of o.lines) {
    if (kept.has(at(l))) continue;
    const text = plain(l.text ?? "");
    const utr = plain(l.utr ?? "");
    const named = o.payouts.filter((x) => {
      const its = plain(x.utr ?? "");
      return (
        text.includes(plain(x.payoutId)) ||
        (its !== "" && (its === utr || (its.length >= LEAST_UTR && text.includes(its))))
      );
    });
    // One reference for two payouts: the one of this amount that has no debit yet.
    const p =
      named.find((x) => x.amountMinor === l.amountMinor && !of.get(x)!.length) ??
      named.find((x) => x.amountMinor === l.amountMinor) ??
      named[0];
    if (p) {
      const { lineRef, bookedOn, direction, amountMinor } = l;
      const line = { lineRef, bookedOn, direction, amountMinor };
      of.get(p)!.push(line);
      matched.push({ payoutId: p.payoutId, line });
    } else if (l.direction === "debit") loose.push(l);
  }

  // A debit without a reference may be the one of a payout that the vendor has not told us about yet. One
  // for each payout, of the same amount, and for five days only.
  const waiting = [...of]
    .filter(
      ([p, lines]) =>
        !p.utr &&
        !lines.length &&
        p.createdOn > lastSure &&
        ["silent", "unshown", "accepted", "processing"].includes(p.state),
    )
    .sort(([a], [b]) => a.createdOn.localeCompare(b.createdOn));
  let held = 0;
  for (const l of loose.sort(byDay)) {
    const n = waiting.findIndex(
      ([p]) => p.amountMinor === l.amountMinor && p.createdOn <= l.bookedOn,
    );
    if (n >= 0) {
      waiting.splice(n, 1);
      held++;
    } else
      found.push({
        kind: "unknown_debit",
        payoutId: null,
        lineRef: l.lineRef,
        bookedOn: l.bookedOn,
        expectedMinor: null,
        foundMinor: l.amountMinor,
      });
  }

  for (const [p, lines] of of) {
    const { payoutId, amountMinor } = p;
    const add = (kind: PayoutDifferenceKind, line?: PayoutLine) =>
      found.push({
        kind,
        payoutId,
        lineRef: line?.lineRef ?? null,
        bookedOn: line?.bookedOn ?? null,
        expectedMinor: amountMinor,
        foundMinor: line?.amountMinor ?? (debits.length ? sum(debits) : null),
      });
    lines.sort(byDay);
    const debits = lines.filter((l) => l.direction === "debit");
    const credits = lines.filter((l) => l.direction === "credit");
    const exact = debits.filter((l) => l.amountMinor === amountMinor);
    // A charge does not come back, and is told by itself.
    const back = sum(credits) >= sum(exact.length ? exact : debits);
    const due = p.sentOn <= lastSure;
    // The first one that names this payout, but too late to be its first: that one may have come without
    // a reference, and a person has seen it as an unknown debit.
    if (exact[0] && exact[0].bookedOn > plusDays(p.sentOn, PAYOUT_GRACE_DAYS))
      add("late_debit", exact[0]);
    for (const l of exact.slice(1)) add("paid_twice", l);
    // Beside the right debit another one is a charge, or somebody else's use of the number.
    for (const l of debits)
      if (l.amountMinor !== amountMinor) add(exact.length ? "unknown_debit" : "amount_differs", l);
    switch (p.state) {
      case "mismatch":
        add("vendor_mismatch");
        break;
      case "seen_before":
        add("seen_before");
        break;
      case "settled":
        if (!debits.length && due) add("paid_but_missing");
        if (credits.length) add("returned_unnoticed", credits[0]);
        break;
      case "failed":
        // The bank takes a day or two to give it back.
        if (!back && debits[0]!.bookedOn <= lastSure) add("failed_but_paid", debits[0]);
        break;
      case "reversed":
        if (!back && p.since <= lastSure) add("return_missing");
        break;
      default:
        if (credits.length) add("returned_unnoticed", credits[0]);
        else if (!due) break;
        else if (p.state === "silent") add("no_answer");
        else add(p.state === "unshown" && !debits.length ? "never_left" : "open_too_long");
    }
  }
  return { found, matched, held };
}

export interface PayoutComparisonOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  account: PayoutAccount;
  payouts: Pick<PayoutsPort, "getStatus">;
  /** The kernel context of the daily job, or of the person who closes a difference. */
  context: () => KernelContext;
  now?: () => number;
  /**
   * Tell a person of the product. Called for each difference until it was told: once, and again only when
   * it failed or the process stopped in between.
   */
  tell: (d: OpenPayoutDifference) => Promise<void> | void;
}

export interface OpenPayoutDifference extends PayoutDifference {
  id: string;
  foundAt: Date;
}

export interface PayoutComparisonResult {
  from: string;
  to: string;
  lines: number;
  payouts: number;
  /** So many the vendor said nothing about today. Its last answer counts. */
  unanswered: number;
  /** Debits that wait up to five days for the reference of a payout. */
  held: number;
  /** The differences that no comparison had found before. */
  found: OpenPayoutDifference[];
}

const RUNS = "connectors.payout_comparison";
const DIFFERENCES = "connectors.payout_difference";
const RECORDS = "connectors.payout_record";
const STANDINGS = "connectors.payout_standing";
const LINES = "connectors.payout_line";
const ACCOUNT = "tenant_id = $1 and adapter = $2 and account_ref = $3";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** At least so many days, so that each day is compared again when its lines had time; at most a quarter. */
const LEAST_DAYS = PAYOUT_GRACE_DAYS * 2;
const MOST_DAYS = 92;
const AT_ONCE = 5;

const refused = (adapter: string, detail: string, reason: string): PortError =>
  new PortError("IPB-PORT-001", "PAYOUTS", { adapter, detail, meta: { reason, definite: true } });

interface DifferenceRow {
  id: string;
  kind: PayoutDifferenceKind;
  payout_id: string | null;
  line_ref: string | null;
  booked_on: string | null;
  expected_minor: string | null;
  found_minor: string | null;
  found_at: Date;
}
const COLUMNS =
  "id, kind, payout_id, line_ref, booked_on::text, expected_minor::text, found_minor::text, found_at";
interface SentRow {
  payout_id: string;
  amount_minor: string;
  created_at: Date;
  sent_at: Date;
  state: PayoutAnswer | null;
  since: string | null;
  utr: string | null;
}
interface LineRow {
  payout_id: string;
  line_ref: string;
  booked_on: string;
  direction: "debit" | "credit";
  amount_minor: string;
}
const open = (r: DifferenceRow): OpenPayoutDifference => ({
  id: r.id,
  kind: r.kind,
  payoutId: r.payout_id,
  lineRef: r.line_ref,
  bookedOn: r.booked_on,
  expectedMinor: r.expected_minor === null ? null : Number(r.expected_minor),
  foundMinor: r.found_minor === null ? null : Number(r.found_minor),
  foundAt: r.found_at,
});

/** On the four tables of migration `connectors/0034`. */
export class PayoutComparison {
  constructor(private readonly o: PayoutComparisonOptions) {}

  private ctx(): KernelContext {
    const ctx = this.o.context();
    if (ctx.tenantId !== this.o.account.tenantId)
      throw refused(
        this.o.account.adapter,
        "the account belongs to another workspace",
        "not_the_owner",
      );
    return ctx;
  }

  private get of(): string[] {
    const { tenantId, adapter, accountRef } = this.o.account;
    return [tenantId, adapter, accountRef];
  }

  /**
   * Compare. `lines` must be the whole statement of the account from the first to the last day, ten
   * days at least, and the last day is over: run it each day for the ten days just past. A statement
   * goes back five days before the last one that was compared, and the first one to the day of the first
   * payout, so that no day is left out. After a long pause give several, the oldest first. A line out
   * of the period, a number twice on one day or an amount that is none refuses the statement as a whole.
   */
  async run(s: {
    from: string;
    to: string;
    lines: readonly PayoutStatementLine[];
  }): Promise<PayoutComparisonResult> {
    const ctx = this.ctx();
    const today = dayOf(new Date((this.o.now ?? Date.now)()));
    this.check(s, today);
    const latest = await this.latestStart(ctx);
    if (latest !== undefined && s.from > latest)
      throw refused(
        this.o.account.adapter,
        `the statement begins too late: it must begin on ${latest} or before`,
        "statement_gap",
      );
    const rows = await this.sentRows(ctx, s);
    const answers: ((Pick<PayoutStanding, "utr"> & { state: PayoutAnswer }) | undefined)[] = [];
    for (let i = 0; i < rows.length; i += AT_ONCE)
      answers.push(
        ...(await Promise.all(rows.slice(i, i + AT_ONCE).map((r) => this.ask(r.payout_id)))),
      );
    const lines = await this.keptLines(ctx, rows);
    const payouts = rows.map((r, n): PayoutStanding => {
      const now = answers[n];
      const same = !now || now.state === r.state;
      return {
        payoutId: r.payout_id,
        amountMinor: Number(r.amount_minor),
        createdOn: dayOf(r.created_at),
        sentOn: dayOf(r.sent_at),
        state: now?.state ?? r.state ?? "silent",
        since: (same ? r.since : null) ?? today,
        utr: now?.utr ?? r.utr,
        lines: lines.filter((l) => l.payoutId === r.payout_id),
      };
    });
    const result = comparePayouts({ ...s, payouts });
    const counts = {
      lines: s.lines.length,
      payouts: payouts.length,
      unanswered: answers.filter((a) => !a).length,
      held: result.held,
    };
    const { found, untold } = await this.o.kernel.mutate(
      ctx,
      (tx) => this.keep(tx, s, counts, payouts, result),
      { action: "connectors.payout_comparison.run" },
    );
    await this.tellAll(ctx, untold);
    return { from: s.from, to: s.to, ...counts, found };
  }

  /** The latest day on which the next statement may begin; undefined when there is nothing to miss. */
  private async latestStart(ctx: KernelContext): Promise<string | undefined> {
    const last = await this.lastDay();
    if (last !== undefined) return plusDays(last, -PAYOUT_GRACE_DAYS);
    const { rows } = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{ first: Date | null }>(
        `select min(created_at) as first from ${RECORDS} where ${ACCOUNT} and sent_at is not null`,
        this.of,
      ),
    );
    return rows[0]?.first ? dayOf(rows[0].first) : undefined;
  }

  /**
   * The payouts to look at: those of the last thirty days, those that are not over, those whose state
   * changed lately, and those that a line of this statement names, however old. One of which the vendor
   * shows nothing, or something else, is let go when a person has closed each of its differences.
   */
  private async sentRows(
    ctx: KernelContext,
    s: { from: string; to: string; lines: readonly PayoutStatementLine[] },
  ): Promise<SentRow[]> {
    const until = payoutDayStart(new Date(`${plusDays(s.to, 1)}T12:00:00Z`));
    const watched = new Date(until.getTime() - PAYOUT_WATCH_DAYS * DAY);
    const { ids, utrs } = namedIn(s.lines);
    const { rows } = await this.o.kernel.read(ctx, (tx) =>
      tx.query<SentRow>(
        `select r.payout_id, r.amount_minor::text, r.created_at, r.sent_at, s.state, s.since::text, s.utr
           from ${RECORDS} r
           left join ${STANDINGS} s on s.tenant_id = r.tenant_id and s.payout_id = r.payout_id
          where r.tenant_id = $1 and r.adapter = $2 and r.account_ref = $3
            and r.sent_at is not null and r.created_at < $4
            and (r.sent_at >= least($5::timestamptz, $6::date - ${LEAST_DAYS})
              or r.payout_id = any($7::text[]) or s.utr = any($8::text[])
              or s.since >= $6::date - ${LEAST_DAYS}
              or s.state in ('accepted', 'processing')
              or (coalesce(s.state, 'silent') not in ('settled', 'failed', 'reversed')
                and not coalesce((select bool_and(d.closed_at is not null) from ${DIFFERENCES} d
                  where d.tenant_id = r.tenant_id and d.payout_id = r.payout_id), false)))
          order by r.payout_id`,
        [...this.of, until, watched, s.from, ids, utrs],
      ),
    );
    return rows;
  }

  private async keptLines(
    ctx: KernelContext,
    rows: readonly SentRow[],
  ): Promise<(PayoutLine & { payoutId: string })[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<LineRow>(
        `select payout_id, line_ref, booked_on::text, direction, amount_minor::text from ${LINES}
          where ${ACCOUNT} and payout_id = any($4::text[]) order by booked_on, line_ref`,
        [...this.of, rows.map((x) => x.payout_id)],
      ),
    );
    return r.rows.map((l) => ({
      payoutId: l.payout_id,
      lineRef: l.line_ref,
      bookedOn: l.booked_on,
      direction: l.direction,
      amountMinor: Number(l.amount_minor),
    }));
  }

  /** Each one, also when one fails: that one is told by the next run. */
  private async tellAll(
    ctx: KernelContext,
    untold: readonly OpenPayoutDifference[],
  ): Promise<void> {
    if (!untold.length) return;
    const done = await Promise.allSettled(untold.map(async (d) => this.o.tell(d)));
    const told = untold.filter((_, n) => done[n]!.status === "fulfilled").map((d) => d.id);
    if (told.length)
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(
            `update ${DIFFERENCES} set told_at = clock_timestamp()
              where ${ACCOUNT} and id = any($4::text[]) and told_at is null`,
            [...this.of, told],
          );
          await this.o.audit.record(tx, {
            action: "connectors.payout_difference.told",
            resourceType: DIFFERENCES,
            resourceId: told[0]!,
            after: { ids: told },
          });
        },
        { action: "connectors.payout_difference.told" },
      );
    const failed = done.find((t) => t.status === "rejected");
    if (failed) throw failed.reason;
  }

  private check(
    s: { from: string; to: string; lines: readonly PayoutStatementLine[] },
    today: string,
  ): void {
    const bad = (detail: string) =>
      refused(this.o.account.adapter, `this is no whole statement: ${detail}`, "statement");
    const isDay = (d: string) =>
      DATE.test(d) && !Number.isNaN(Date.parse(d)) && plusDays(d, 0) === d;
    const days = (Date.parse(s.to) - Date.parse(s.from)) / DAY + 1;
    if (!isDay(s.from) || !isDay(s.to) || !(days >= LEAST_DAYS && days <= MOST_DAYS))
      throw bad(`it covers ${LEAST_DAYS} to ${MOST_DAYS} days`);
    if (s.to >= today) throw bad("its last day is not over");
    const seen = new Set<string>();
    for (const l of s.lines) {
      const at = `${l.bookedOn} ${l.lineRef}`;
      if (!l.lineRef || l.lineRef.length > 200 || seen.has(at))
        throw bad("each line of a day has a number of its own");
      seen.add(at);
      if (!isDay(l.bookedOn) || l.bookedOn < s.from || l.bookedOn > s.to)
        throw bad("a line is outside its days");
      if (!Number.isSafeInteger(l.amountMinor) || l.amountMinor <= 0)
        throw bad("a line has no amount");
      if (l.direction !== "debit" && l.direction !== "credit")
        throw bad("a line goes out of the account or into it");
    }
  }

  /** The vendor's answer; undefined when it gave none. A mistake of ours is thrown. */
  private async ask(
    payoutId: string,
  ): Promise<{ state: PayoutAnswer; utr: string | null } | undefined> {
    try {
      const { state, utr } = await this.o.payouts.getStatus(payoutId);
      // What is no reference must not stop the comparison of the whole account.
      const its = plain(utr ?? "");
      return { state, utr: its && its.length <= 100 ? its : null };
    } catch (e) {
      const meta =
        e instanceof PortError ? (e.meta as { reason?: unknown; definite?: unknown }) : {};
      if (!(e instanceof PortError) || meta?.definite === true) throw e;
      const state = ANSWERS[String(meta?.reason)];
      return state && { state, utr: null };
    }
  }

  private async keep(
    tx: Tx,
    s: { from: string; to: string },
    n: { lines: number; payouts: number; unanswered: number; held: number },
    payouts: readonly PayoutStanding[],
    result: Pick<ReturnType<typeof comparePayouts>, "found" | "matched">,
  ): Promise<{ found: OpenPayoutDifference[]; untold: OpenPayoutDifference[] }> {
    // One comparison of an account at a time.
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `connectors.payout_comparison\n${this.of.join("\n")}`,
    ]);
    const runId = newId("pcm");
    await tx.query(
      `insert into ${RUNS} (tenant_id, adapter, account_ref, id, from_day, to_day, lines, payouts,
                            unanswered, held, differences)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        ...this.of,
        runId,
        s.from,
        s.to,
        n.lines,
        n.payouts,
        n.unanswered,
        n.held,
        result.found.length,
      ],
    );
    for (const p of payouts)
      if (p.state !== "silent")
        await tx.query(
          `insert into ${STANDINGS} as s (tenant_id, payout_id, state, since, utr) values ($1, $2, $3, $4, $5)
           on conflict (tenant_id, payout_id)
             do update set state = excluded.state, since = excluded.since, utr = excluded.utr
             where (s.state, s.since, s.utr) is distinct from (excluded.state, excluded.since, excluded.utr)`,
          [this.of[0], p.payoutId, p.state, p.since, p.utr],
        );
    for (const { payoutId, line } of result.matched)
      await tx.query(
        `insert into ${LINES} (tenant_id, adapter, account_ref, line_ref, booked_on, payout_id, direction,
                               amount_minor)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
        [...this.of, line.lineRef, line.bookedOn, payoutId, line.direction, line.amountMinor],
      );
    const found: OpenPayoutDifference[] = [];
    for (const d of result.found) {
      const { rows } = await tx.query<DifferenceRow>(
        `insert into ${DIFFERENCES} (tenant_id, adapter, account_ref, id, run_id, kind, payout_id,
                                     line_ref, booked_on, expected_minor, found_minor)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict do nothing
         returning ${COLUMNS}`,
        [
          ...this.of,
          newId("pdf"),
          runId,
          d.kind,
          d.payoutId,
          d.lineRef,
          d.bookedOn,
          d.expectedMinor,
          d.foundMinor,
        ],
      );
      if (rows[0]) found.push(open(rows[0]));
    }
    await this.o.audit.record(tx, {
      action: "connectors.payout_comparison.run",
      resourceType: RUNS,
      resourceId: runId,
      after: {
        from: s.from,
        to: s.to,
        ...n,
        differences: result.found.length,
        found: found.map((d) => ({ id: d.id, kind: d.kind, payout_id: d.payoutId })),
      },
    });
    const { rows } = await tx.query<DifferenceRow>(
      `select ${COLUMNS} from ${DIFFERENCES}
        where ${ACCOUNT} and told_at is null and closed_at is null order by found_at, id`,
      this.of,
    );
    return { found, untold: rows.map(open) };
  }

  /** What still waits for a person, the oldest first. */
  open(): Promise<OpenPayoutDifference[]> {
    return this.o.kernel.read(this.ctx(), async (tx) =>
      (
        await tx.query<DifferenceRow>(
          `select ${COLUMNS} from ${DIFFERENCES}
            where ${ACCOUNT} and closed_at is null order by found_at, id`,
          this.of,
        )
      ).rows.map(open),
    );
  }

  /** The last day that was compared. A screen shows by it when the job stands still. */
  async lastDay(): Promise<string | undefined> {
    const { rows } = await this.o.kernel.read(this.ctx(), (tx) =>
      tx.query<{ day: string | null }>(
        `select max(to_day)::text as day from ${RUNS} where ${ACCOUNT}`,
        this.of,
      ),
    );
    return rows[0]?.day ?? undefined;
  }

  /** A person has looked. It is not found again. */
  async close(id: string, reason: PayoutClosing): Promise<void> {
    const ctx = this.ctx();
    if (ctx.principal.type !== "user")
      throw new IpbError("IPB-SEC-004", { detail: "a person does this" });
    if (!PAYOUT_CLOSINGS.includes(reason))
      throw refused(this.o.account.adapter, "no reason of the list", "closing");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const up = await tx.query(
          `update ${DIFFERENCES} set closed_at = clock_timestamp(), closed_by = $5, closed_as = $6
            where ${ACCOUNT} and id = $4 and closed_at is null`,
          [...this.of, id, ctx.principal.id, reason],
        );
        if (!up.rowCount)
          throw refused(
            this.o.account.adapter,
            "this difference is not there, or is closed",
            "no_such_difference",
          );
        await this.o.audit.record(tx, {
          action: "connectors.payout_difference.close",
          resourceType: DIFFERENCES,
          resourceId: id,
          after: { closed_as: reason },
        });
      },
      { action: "connectors.payout_difference.close" },
    );
  }
}
