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
  "connectors.intake_batch",
  "connectors.transient_file",
  "connectors.idempotency_record",
  "connectors.statement_analysis",
  "connectors.kyc_aadhaar_otp_verify",
  "connectors.kyc_digilocker_pull",
  "connectors.kyc_bank_account_verify",
  "connectors.kyc_score_check",
  "connectors.customer_device",
  "connectors.customer_known_key",
  "connectors.customer_factor_reset",
  /** The record of a sign-in code, only where a product keeps it longer than 720 hours (PR-UDF-181). */
  "connectors.customer_otp_challenge",
  "tenancy.idempotency_key",
  "notify.notification",
  /** A sent envelope of any `<schema>.outbox`, by the id of its event. */
  "outbox",
] as const;
export type LegalHoldResource = (typeof LEGAL_HOLD_RESOURCES)[number];

/** The most records asked about in one call. */
export const LEGAL_HOLD_BATCH = 1000;

export interface LegalHoldCheckQuery {
  tenantId: string;
  resourceType: LegalHoldResource;
  /**
   * At most 1,000 (`LEGAL_HOLD_BATCH`). `subjectRefs` is every reference by which the record names a
   * person: a user id, the product's own reference, `cid:…` for a visitor. Empty when it names none.
   */
  records: ReadonlyArray<{ id: string; subjectRefs: readonly string[] }>;
}

/**
 * Which of these records are under legal hold now: their ids, or an empty list. It runs in the job's
 * transaction, in the tenant's context, just before the delete: a register in the same database is
 * read through `tx`. If it throws, nothing of the batch is deleted and the job fails.
 */
export type LegalHoldCheck = (q: LegalHoldCheckQuery, tx: Tx) => Promise<readonly string[]>;

export interface LegalHoldCandidate {
  id: string;
  subjectRefs?: readonly string[];
  /**
   * What the record belongs to: the records of it behind a held one stay too. A consent that is kept
   * without its later withdrawal would read as still given.
   */
  keepWith?: readonly string[];
}

/**
 * Asks the product and checks the answer: the held ids among `records`. It throws when the product
 * does, when the answer is no list, or when it names a record that was not asked about.
 */
export async function askLegalHolds(
  check: LegalHoldCheck,
  q: Omit<LegalHoldCheckQuery, "records"> & { records: readonly LegalHoldCandidate[] },
  tx: Tx,
): Promise<Set<string>> {
  const held = new Set<string>();
  for (let i = 0; i < q.records.length; i += LEGAL_HOLD_BATCH) {
    const records = q.records
      .slice(i, i + LEGAL_HOLD_BATCH)
      .map((r) => ({ id: r.id, subjectRefs: r.subjectRefs ?? [] }));
    const answer: unknown = await check({ ...q, records }, tx);
    if (!Array.isArray(answer))
      throw new TypeError(`legal hold check for ${q.resourceType}: expected a list of ids`);
    const asked = new Set<unknown>(records.map((r) => r.id));
    for (const id of answer as unknown[]) {
      if (!asked.has(id))
        throw new Error(
          `legal hold check for ${q.resourceType}: named a record it was not asked about`,
        );
      held.add(id as string);
    }
  }
  return held;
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
      const named = await askLegalHolds(
        this.check,
        { ...this.of, records: batch.filter((r) => !this.belongs(r)) },
        tx,
      );
      for (const r of batch)
        if (named.has(r.id) || this.belongs(r)) this.keep(r);
        else if (free.length < size) free.push(r.id);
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
}
