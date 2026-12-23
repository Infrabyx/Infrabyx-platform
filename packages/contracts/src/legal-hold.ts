// Legal holds a product keeps in a register of its own (Operations Hub PR-OH-24 of 23 Dec;
// R1-D-547; IPB-08-37). The platform's clean-up jobs ask `LegalHoldCheck` before they delete, and
// leave what it names. It can only keep more: the retention periods, PostgreSQL's delete rules and
// the packages' own holds stay as they are.
import type { Tx } from "./kernel.js";

/** The records a clean-up job deletes, by table. */
export const LEGAL_HOLD_RESOURCES = [
  "consent.record",
  "consent.purpose_record",
  "consent.subject_status",
  "cms.content_item",
  "cms.redirect",
  "cms.media",
  "feedback.item",
  "trust.acknowledgement",
  "ai.run",
  "export.archive",
] as const;
export type LegalHoldResource = (typeof LEGAL_HOLD_RESOURCES)[number];

/** The most records asked about in one call. */
export const LEGAL_HOLD_BATCH = 1000;

export interface LegalHoldCheckQuery {
  tenantId: string;
  resourceType: LegalHoldResource;
  /** At most 1,000 (`LEGAL_HOLD_BATCH`). `subjectRef` is the person, where the record names one (`cid:…` for a visitor). */
  records: ReadonlyArray<{ id: string; subjectRef?: string }>;
}

/**
 * Which of these records are under legal hold now: their ids, or an empty list. It runs in the job's
 * transaction, in the tenant's context, just before the delete: a register in the same database is
 * read through `tx`. If it throws, nothing of the batch is deleted and the job fails.
 */
export type LegalHoldCheck = (q: LegalHoldCheckQuery, tx: Tx) => Promise<readonly string[]>;

export interface LegalHoldCandidate {
  id: string;
  subjectRef?: string;
  /**
   * What the record belongs to: while one record of it is held, the others stay too. A consent that
   * is kept without its later withdrawal would read as still given.
   */
  keepWith?: readonly string[];
}

/** One run's records of one kind in one tenant that may go; it remembers what is held. */
export class UnheldRecords {
  private readonly heldIds = new Set<string>();
  private readonly heldWith = new Set<string>();

  constructor(
    private readonly check: LegalHoldCheck,
    private readonly of: Pick<LegalHoldCheckQuery, "tenantId" | "resourceType">,
  ) {}

  /** The held records met so far. */
  get held(): number {
    return this.heldIds.size;
  }

  /**
   * Up to `size` ids that may be deleted. `due` reads the next `n` due records, oldest first, leaving
   * out `exclude`. Held records are passed over, so they never end a run or fill its batches.
   */
  async pick(
    tx: Tx,
    size: number,
    due: (exclude: readonly string[], n: number) => Promise<readonly LegalHoldCandidate[]>,
  ): Promise<string[]> {
    const free: string[] = [];
    while (free.length < size) {
      // A whole batch each time, also for the last place: held records may stand in long rows.
      const batch = await due([...this.heldIds, ...free], size);
      const ask = batch.filter((r) => !this.belongs(r));
      const named = new Set<string>();
      for (let i = 0; i < ask.length; i += LEGAL_HOLD_BATCH)
        for (const id of await this.ask(tx, ask.slice(i, i + LEGAL_HOLD_BATCH))) named.add(id);
      for (const r of ask) if (named.has(r.id)) this.keep(r);
      for (const r of batch)
        if (this.belongs(r)) this.keep(r);
        else if (!named.has(r.id) && free.length < size) free.push(r.id);
      if (batch.length < size || !batch.some((r) => this.heldIds.has(r.id))) break;
    }
    return free;
  }

  private keep(r: LegalHoldCandidate): void {
    this.heldIds.add(r.id);
    for (const k of r.keepWith ?? []) this.heldWith.add(k);
  }

  private belongs(r: LegalHoldCandidate): boolean {
    return (r.keepWith ?? []).some((k) => this.heldWith.has(k));
  }

  private async ask(tx: Tx, records: readonly LegalHoldCandidate[]): Promise<readonly string[]> {
    const answer: unknown = await this.check(
      {
        ...this.of,
        records: records.map((r) => ({
          id: r.id,
          ...(r.subjectRef === undefined ? {} : { subjectRef: r.subjectRef }),
        })),
      },
      tx,
    );
    if (!Array.isArray(answer))
      throw new TypeError(`legal hold check for ${this.of.resourceType}: expected a list of ids`);
    const asked = new Set(records.map((r) => r.id));
    if (answer.some((id) => !asked.has(id as string)))
      throw new Error(
        `legal hold check for ${this.of.resourceType}: named a record it was not asked about`,
      );
    return answer as string[];
  }
}
