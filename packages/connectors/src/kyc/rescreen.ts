// Re-screening a tenant's customers against the sanction lists (Equator PR-EQ-024, R1-D-570). Lists
// change every day, so a name that was clear when the customer joined is screened again. The product
// owns the customers, their answers and the schedule; this job walks the pages the product gives,
// screens each party that is due and hands the outcome back. It keeps no table, writes no log line
// with a name in it, and decides nothing: a hit is work for a person, never a freeze or a refusal.
//
// An answer that lacks a required list, or searched too old an edition, is `incomplete`, whatever
// hits it has, so it can never be read as "clear" (`amlCoverage`). It is due again on the next run.
import {
  amlCoverage,
  type AmlCoverage,
  type AmlHit,
  type AmlListCode,
  type AmlParty,
  type AmlResult,
  type KycPort,
} from "@infrabyx/contracts/ports";
import type { z } from "zod";

export interface AmlLastScreening {
  /** ISO time of the last screening that was recorded. */
  at: string;
  outcome: AmlOutcomeKind;
  /** The hits it had, as `amlHitKey` gives them, so that only new ones are reported as new. */
  hitKeys: readonly string[];
}

export interface AmlSubject {
  /** The product's own id of the customer: no name, PAN or date of birth. */
  ref: string;
  party: z.infer<typeof AmlParty>;
  last: AmlLastScreening | null;
}

export type AmlOutcomeKind = "clear" | "hit" | "incomplete";

export interface AmlOutcome {
  ref: string;
  outcome: AmlOutcomeKind;
  /** The answer as the provider gave it, `incomplete` ones too. */
  result: AmlResult;
  coverage: AmlCoverage;
  /** Hits that the last recorded screening did not have. */
  newHits: AmlHit[];
}

export interface AmlRescreenSource {
  /** Up to `limit` customers with a `ref` after `after`, in the order of `ref`; none ends the run. */
  page(tenantId: string, after: string | null, limit: number): Promise<readonly AmlSubject[]>;
  /** Save the outcome, with its ledger entry, in one transaction of the product's own. */
  record(tenantId: string, outcome: AmlOutcome): Promise<void>;
}

export interface AmlRescreenOptions {
  port: Pick<KycPort, "amlScreen">;
  source: AmlRescreenSource;
  /** The lists that must answer for a screening to count. */
  required: readonly AmlListCode[];
  /** An older edition of a required list makes the screening incomplete. */
  maxListAgeDays: number;
  /** Days between two complete screenings of one customer, 1 to 365 (default 1: every day). */
  everyDays?: number;
  /** Customers read at a time (default 100). */
  pageSize?: number;
  /** Calls that fail one after another before the run stops (default 5): the provider is down. */
  stopAfterFailures?: number;
  now?: () => Date;
}

export interface AmlRescreenSummary {
  seen: number;
  notDue: number;
  clear: number;
  hit: number;
  incomplete: number;
  /** Customers whose call failed; nothing is recorded for them and they stay due. */
  failed: number;
  /** True when the run ended early because the provider kept failing. */
  stopped: boolean;
}

/** One hit, for comparing two screenings. The name is left out: the list's reference is enough. */
export const amlHitKey = (h: Pick<AmlHit, "list" | "listRef">): string => `${h.list}|${h.listRef}`;

const whole = (name: string, v: number, min: number, max: number): number => {
  if (!Number.isInteger(v) || v < min || v > max)
    throw new RangeError(`${name} is a whole number from ${min} to ${max}`);
  return v;
};

export class AmlRescreen {
  private readonly everyDays: number;
  private readonly pageSize: number;
  private readonly stopAfter: number;
  private readonly now: () => Date;
  constructor(private readonly o: AmlRescreenOptions) {
    this.everyDays = whole("everyDays", o.everyDays ?? 1, 1, 365);
    this.pageSize = whole("pageSize", o.pageSize ?? 100, 1, 1000);
    this.stopAfter = whole("stopAfterFailures", o.stopAfterFailures ?? 5, 1, 1000);
    this.now = o.now ?? (() => new Date());
    // Wrong options fail when the job is built, not at the first customer.
    this.coverage({});
  }

  private coverage(result: Pick<AmlResult, "screened">): AmlCoverage {
    return amlCoverage(result, {
      required: this.o.required,
      maxAgeDays: this.o.maxListAgeDays,
      now: this.now(),
    });
  }

  /** Counted in days of the calendar (UTC), so a daily run is never a few minutes too early. */
  private due(last: AmlLastScreening | null): boolean {
    if (!last || last.outcome === "incomplete") return true;
    const day = (t: number) => Math.floor(t / 86_400_000);
    const then = Date.parse(last.at);
    return Number.isNaN(then) || day(this.now().getTime()) - day(then) >= this.everyDays;
  }

  /** One tenant's run. Safe to repeat: what is recorded is not due again until its day comes. */
  async run(tenantId: string): Promise<AmlRescreenSummary> {
    const s: AmlRescreenSummary = {
      seen: 0,
      notDue: 0,
      clear: 0,
      hit: 0,
      incomplete: 0,
      failed: 0,
      stopped: false,
    };
    let after: string | null = null;
    let inARow = 0;
    for (;;) {
      const page: readonly AmlSubject[] = await this.o.source.page(tenantId, after, this.pageSize);
      if (page.length === 0) return s;
      for (const c of page) {
        s.seen++;
        if (!this.due(c.last)) {
          s.notDue++;
          continue;
        }
        let result: AmlResult;
        try {
          result = await this.o.port.amlScreen(c.party, { tenantId });
        } catch {
          // The error may quote the name that was sent, so it is counted and not passed on.
          s.failed++;
          if (++inARow >= this.stopAfter) return { ...s, stopped: true };
          continue;
        }
        inARow = 0;
        const coverage = this.coverage(result);
        const known = new Set(c.last?.hitKeys);
        const outcome: AmlOutcomeKind = !coverage.complete
          ? "incomplete"
          : result.hits.length > 0
            ? "hit"
            : "clear";
        // A failure to save is the product's fault to fix: it ends the run and is thrown.
        await this.o.source.record(tenantId, {
          ref: c.ref,
          outcome,
          result,
          coverage,
          newHits: result.hits.filter((h) => !known.has(amlHitKey(h))),
        });
        s[outcome]++;
      }
      const last: string = page[page.length - 1]!.ref;
      if (last === after) throw new Error("the page after a customer began with the same one");
      after = last;
    }
  }
}
