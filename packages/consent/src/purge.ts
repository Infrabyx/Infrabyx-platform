// The consent-record purge (OWNER-QUESTIONS #48, PL5-D-05: life of the consent plus 3 years; the
// owner's approval of this deletion). Run `sweep()` daily from one worker. SVC_CONSENT_SWEEP finds
// the tenants with candidate records (ids, tenants and times only; each read ledgered per tenant);
// each tenant's batch is one transaction with one `consent.record.purge` ledger entry listing the
// ids. The rule itself is in PostgreSQL (migrations `consent/0001` and `0002`): a record is deleted
// only 3 years after a later record for the same person and pack replaced it, 3 years after its
// cookie expired, or, for a marketing lead's form consent, 3 years after its end 24 months past the
// last interaction unless the person has an active relationship (#57); never under legal hold. Any
// other delete is refused for every caller. Status rows whose consent records are all gone leave
// 24 months after their last change, unless held (#57). A tenant's first run since `consent/0007`
// reports what is due and deletes nothing (owner, 23 Dec 2026; #337 (2)).
//
// `sweepPurposes()` is #95's purge (OWNER-QUESTIONS #95, the owner's approval of this deletion;
// R1-plan M41; R1-D-72): purpose-consent records and their notice versions are kept 8 years after
// the relationship ends or the consent is withdrawn, then purged; a legal hold stops it. Deletion is
// on the locked list, so the later of the two clocks applies: only once the reported relationship
// end is 8 years past (never while it has not ended), and any withdrawal of the purpose at or after
// the record is also 8 years past. The rule is again PostgreSQL's (`consent/0004`): the 8 years are
// fixed there and no setting shortens them.
// Each tenant's batch is one transaction with one `consent.purpose.purge` entry (counts only, no
// personal data). Retired tenant notices no longer cited go in the same transaction; retired
// platform notices go once no record in any tenant cites them (the foreign key decides), in one
// `consent.purpose_notice.purge` entry in the platform tenant. Re-running it finds nothing more.
import { inClosedWorkspaces } from "@infrabyx/contracts/kernel";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  UnheldRecords,
  type LegalHoldCheck,
  type LegalHoldResource,
} from "@infrabyx/contracts/legal-hold";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { canonicalDigest, newId } from "@infrabyx/crypto";
import { ServiceReader } from "@infrabyx/tenancy";

export const CONSENT_PURGE_PRINCIPAL_ID = "svc_consent_sweep";
/** OWNER-QUESTIONS #95: the fixed retention of purpose-consent records (enforced by consent/0004). */
export const PURPOSE_CONSENT_RETENTION_YEARS = 8;
const NOTHING_DUE = Symbol("nothing due");
const PURPOSE_PURGE_ACTION = "consent.purpose.purge";
/** One ledger entry per purpose-consent record deleted (Finbyx PR-FBX-37, R1-D-97). */
export const PURPOSE_RECORD_PURGE_ACTION = "consent.purpose.purge.record";
export const PURPOSE_DRY_RUN_ACTION = "consent.purpose.purge.dry_run";
/** A live run follows a dry run of the same tenant no older than this (PR-FBX-37). */
export const PURPOSE_DRY_RUN_VALID_HOURS = 72;
const DRY_RUN = Symbol("dry run");
const NOTICE_PURGE_ACTION = "consent.purpose_notice.purge";
const PURPOSE_RULE =
  "8 years after the later of the relationship end and any withdrawal; never while the relationship continues; never held";

/** What a dry run would delete in one tenant (PR-FBX-37): ids, purposes and times only. */
export interface PurposePurgeReport {
  runId: string;
  tenantId: string;
  records: Array<{ id: string; purpose: string; recordedAt: string }>;
  byPurpose: Record<string, number>;
  /** SHA-256 of the canonical JSON of `records`, kept with the run and in the ledger. */
  reportSha256: string;
}

export interface PurposeSweepResult {
  /** Purpose-consent records deleted, across tenants. */
  records: number;
  /** Retired tenant notice versions deleted with their last records. */
  tenantNotices: number;
  /** Retired platform notice versions deleted once no tenant's record cites them. */
  platformNotices: number;
}

/** The purpose records `r` that may go; the restrictive policy of `consent/0005` has the last word. */
const PURPOSE_DUE = `not exists (
                        select 1 from consent.subject_status h
                         where h.tenant_id = r.tenant_id and h.subject_ref = r.subject_ref and h.legal_hold)
                  and exists (
                        select 1 from consent.subject_status s
                         where s.tenant_id = r.tenant_id and s.subject_ref = r.subject_ref
                           and not s.active_relationship and s.relationship_ended_at is not null
                           and greatest(s.relationship_ended_at, r.recorded_at) < now() - interval '8 years')
                  and not exists (
                        select 1 from consent.purpose_record w
                         where w.tenant_id = r.tenant_id and w.subject_ref = r.subject_ref
                           and w.purpose = r.purpose and w.action = 'withdrawn'
                           and w.recorded_at >= r.recorded_at and w.recorded_at >= now() - interval '8 years')`;

/**
 * The consent records `r` that may go: the restrictive policy of `consent/0002`, which decides, and
 * one clause that only keeps more: a choice stays with an earlier one under the platform's legal
 * hold, which would otherwise read as still standing (as `keepWith` does for the product's holds).
 */
const RECORD_DUE = `not exists (
                        select 1 from consent.subject_status h
                         where h.tenant_id = r.tenant_id and h.legal_hold
                           and h.subject_ref = coalesce(r.principal_ref, 'cid:' || r.cid))
                  and (
                    exists (
                        select 1 from consent.record n
                         where n.tenant_id = r.tenant_id and n.recorded_at > r.recorded_at
                           and coalesce(n.brand_pack_id, '') = coalesce(r.brand_pack_id, '')
                           and ((r.cid is not null and n.cid = r.cid)
                                or (r.principal_ref is not null and n.principal_ref = r.principal_ref))
                           and n.recorded_at < now() - interval '3 years')
                    or (r.method in ('CMP_BANNER', 'PREFERENCE_CENTRE')
                        and r.recorded_at < now() - interval '3 years' - interval '365 days')
                    or (r.method = 'FORM' and 'LEAD_CONTACT' = any(r.purposes)
                        and not exists (
                          select 1 from consent.subject_status s
                           where s.tenant_id = r.tenant_id and s.active_relationship
                             and s.subject_ref = coalesce(r.principal_ref, 'cid:' || r.cid))
                        and greatest(r.recorded_at, coalesce((
                          select s.last_interaction_at from consent.subject_status s
                           where s.tenant_id = r.tenant_id
                             and s.subject_ref = coalesce(r.principal_ref, 'cid:' || r.cid)), r.recorded_at))
                            < now() - interval '24 months' - interval '3 years'))
                  and r.recorded_at < now() - interval '3 years'
                  and not exists (
                        select 1 from consent.record e
                          join consent.subject_status h
                            on h.tenant_id = e.tenant_id and h.legal_hold
                           and h.subject_ref = coalesce(e.principal_ref, 'cid:' || e.cid)
                         where e.tenant_id = r.tenant_id and e.recorded_at <= r.recorded_at and e.id <> r.id
                           and coalesce(e.brand_pack_id, '') = coalesce(r.brand_pack_id, '')
                           and ((r.cid is not null and e.cid = r.cid)
                                or (r.principal_ref is not null and e.principal_ref = r.principal_ref)))`;

/** The status rows `s` that may go: the restrictive policy of `consent/0004`, which decides. */
const SUBJECT_DUE = `not s.legal_hold and s.updated_at < now() - interval '24 months'
                  and not exists (
                        select 1 from consent.record r
                         where r.tenant_id = s.tenant_id
                           and coalesce(r.principal_ref, 'cid:' || r.cid) = s.subject_ref)
                  and not exists (
                        select 1 from consent.purpose_record p
                         where p.tenant_id = s.tenant_id and p.subject_ref = s.subject_ref)`;

/** The ledger action of a tenant's first run: what has become due, and nothing deleted. */
export const PURGE_REPORT_ACTION = "consent.purge.report";
const REPORTED = Symbol("reported");

/** What `sweep` did. */
export interface ConsentSweepResult {
  /** Consent records deleted. */
  deleted: number;
  /** Status rows deleted. */
  subjects: number;
  /**
   * The tenants this run only reported on, with what is due there (OWNER-QUESTIONS #337 (2)): the
   * next run deletes it. Records your product holds are counted here and never deleted. Absent when
   * no tenant had its first run.
   */
  reported?: Array<{ tenantId: string; records: number; subjects: number }>;
}

const purgeContext = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: CONSENT_PURGE_PRINCIPAL_ID, type: "service", roles: ["SVC_CONSENT_RETENTION"] },
});

export class ConsentPurge {
  private readonly reader: ServiceReader;
  /** It goes on in a workspace that an erasure closed (PR-LD-20). */
  private readonly kernel: MutationKernel;
  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      /** Which due records the product holds; the purge leaves them (PR-OH-24 of 23 Dec, R1-D-547). */
      legalHoldCheck?: LegalHoldCheck;
      onRead?: ConstructorParameters<typeof ServiceReader>[0]["onRead"];
    },
  ) {
    this.kernel = inClosedWorkspaces(o.kernel);
    this.reader = new ServiceReader({
      kernel: o.kernel,
      audit: o.audit,
      role: "SVC_CONSENT_SWEEP",
      principalId: CONSENT_PURGE_PRINCIPAL_ID,
      ...(o.onRead ? { onRead: o.onRead } : {}),
    });
  }

  private unheld(tenantId: string, resourceType: LegalHoldResource): UnheldRecords | undefined {
    const check = this.o.legalHoldCheck;
    return check && new UnheldRecords(check, { tenantId, resourceType });
  }

  /** The due purpose records the product does not hold; undefined when it is not asked. */
  private pickPurposes(
    tx: Tx,
    size: number,
    unheld: UnheldRecords | undefined,
    within: readonly string[] | null,
  ): Promise<string[]> | undefined {
    return unheld?.pick(tx, size, async (exclude, n) =>
      (
        await tx.query<{
          id: string;
          subject_ref: string;
          purpose: string;
          guardian_ref: string | null;
        }>(
          `select r.id, r.subject_ref, r.purpose, r.guardian_ref from consent.purpose_record r
            where ${PURPOSE_DUE}
              and ($2::text[] is null or r.id = any($2::text[])) and r.id <> all($3::text[])
            order by r.recorded_at, (r.action = 'withdrawn'), r.id limit $1`,
          [n, within, exclude],
        )
      ).rows.map((x) => ({
        id: x.id,
        subjectRefs: [x.subject_ref, ...(x.guardian_ref ? [x.guardian_ref] : [])],
        // A grant kept without its withdrawal would read as a consent that still stands.
        keepWith: [`${x.purpose} ${x.subject_ref}`],
      })),
    );
  }

  /**
   * The daily purge. A tenant's first run since `consent/0007` deletes nothing: it reports how many
   * records and status rows are due (`reported`, and a `consent.purge.report` ledger entry).
   */
  async sweep(o: { batch?: number } = {}): Promise<ConsentSweepResult> {
    const batch = Math.max(1, Math.min(o.batch ?? 500, 1000));
    const records = await this.reader.read<{ tenant_id: string }>(
      "consent.record",
      `select tenant_id from consent.record where recorded_at < now() - interval '3 years' group by tenant_id order by tenant_id`,
    );
    const statuses = await this.reader.read<{ tenant_id: string }>(
      "consent.subject_status",
      `select tenant_id from consent.subject_status where updated_at < now() - interval '24 months' group by tenant_id order by tenant_id`,
    );
    const tenants = [...new Set([...records, ...statuses].map((x) => x.tenant_id))].sort();
    const reported: NonNullable<ConsentSweepResult["reported"]> = [];
    const errors: unknown[] = [];
    const out: ConsentSweepResult = { deleted: 0, subjects: 0 };
    for (const tenantId of tenants)
      try {
        const due = await this.report(tenantId);
        if (due) {
          reported.push({ tenantId, ...due });
          continue;
        }
        const unheld = this.unheld(tenantId, "consent.record");
        // Where the last batch ended: kept records before it are not read again.
        const from = { at: "-infinity" };
        for (;;) {
          const n = await this.purgeBatch(tenantId, batch, unheld, from);
          out.deleted += n;
          if (n < batch) break;
        }
        for (;;) {
          const n = await this.purgeSubjects(tenantId, batch);
          out.subjects += n;
          if (n < batch) break;
        }
      } catch (e) {
        // One tenant that fails never stops the purge of the others.
        errors.push(e);
      }
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors, "the purge failed for several tenants");
    return { ...out, ...(reported.length ? { reported } : {}) };
  }

  /**
   * A tenant's first run: counts what is due, once; undefined when it was reported an hour ago or
   * more. Within the hour the same report is answered, so a run beside the first one, or a retry
   * of it, deletes nothing either.
   */
  private async report(
    tenantId: string,
  ): Promise<{ records: number; subjects: number } | undefined> {
    const ctx = purgeContext(tenantId);
    const seen = await this.reportOf(ctx);
    if (seen) return seen.settled ? undefined : { records: seen.records, subjects: seen.subjects };
    try {
      return await this.kernel.mutate(
        ctx,
        async (tx) => {
          const due = (
            await tx.query<{ records: number; subjects: number }>(
              `select (select count(*)::int from consent.record r where ${RECORD_DUE}) as records,
                      (select count(*)::int from consent.subject_status s where ${SUBJECT_DUE}) as subjects`,
            )
          ).rows[0]!;
          const ins = await tx.query(
            `insert into consent.purge_report (tenant_id, records, subjects)
             values ($1, $2, $3) on conflict (tenant_id) do nothing`,
            [tenantId, due.records, due.subjects],
          );
          // Another worker reported it meanwhile: that is still this tenant's first run.
          if (!ins.rowCount) throw REPORTED;
          await this.o.audit.record(tx, {
            action: PURGE_REPORT_ACTION,
            resourceType: "consent_record",
            resourceId: "batch",
            after: { records: due.records, subjects: due.subjects, deleted: 0 },
          });
          return due;
        },
        { action: PURGE_REPORT_ACTION },
      );
    } catch (e) {
      if (e !== REPORTED) throw e;
      const other = await this.reportOf(ctx);
      return other && { records: other.records, subjects: other.subjects };
    }
  }

  private reportOf(ctx: KernelContext) {
    return this.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<{ records: number; subjects: number; settled: boolean }>(
            `select records, subjects, reported_at <= now() - interval '1 hour' as settled
               from consent.purge_report`,
          )
        ).rows[0],
    );
  }

  /**
   * #95's purge of purpose-consent records and their notice versions (R1-D-72). Run it daily from
   * one worker, beside `sweep()`. SVC_CONSENT_SWEEP finds the tenants with a relationship end older
   * than 8 years (status rows' tenants and times only; each read ledgered per tenant): no record is
   * due anywhere else. Each tenant is then purged in batches under its own RLS.
   */
  async sweepPurposes(o: { batch?: number } = {}): Promise<PurposeSweepResult> {
    const batch = Math.max(1, Math.min(o.batch ?? 500, 1000));
    const ended = await this.reader.read<{ tenant_id: string }>(
      "consent.subject_status",
      `select tenant_id from consent.subject_status
        where relationship_ended_at < now() - interval '8 years'
        group by tenant_id order by tenant_id`,
    );
    const out: PurposeSweepResult = { records: 0, tenantNotices: 0, platformNotices: 0 };
    const platformNotices = new Set<string>();
    for (const tenantId of [...new Set(ended.map((t) => t.tenant_id))].sort()) {
      const unheld = this.unheld(tenantId, "consent.purpose_record");
      for (;;) {
        const r = await this.purgePurposeBatch(tenantId, batch, platformNotices, unheld);
        out.records += r.records;
        out.tenantNotices += r.notices;
        if (r.records < batch) break;
      }
    }
    if (platformNotices.size)
      out.platformNotices = await this.purgePlatformNotices(platformNotices);
    return out;
  }

  /** The tenants with a purpose-consent purge possibly due (PR-FBX-37: run them one by one). */
  async tenantsWithPurposesDue(): Promise<string[]> {
    const ended = await this.reader.read<{ tenant_id: string }>(
      "consent.subject_status",
      `select tenant_id from consent.subject_status
        where relationship_ended_at < now() - interval '8 years'
        group by tenant_id order by tenant_id`,
    );
    return [...new Set(ended.map((t) => t.tenant_id))].sort();
  }

  /**
   * A dry run of #95's purge in one tenant (Finbyx PR-FBX-37, R1-D-97): the same delete under the
   * same rule and RLS, rolled back, so the report lists exactly what a live run would take. The
   * ids are kept with the run (`consent.purpose_purge_run`) and the report's digest is ledgered
   * (`consent.purpose.purge.dry_run`, counts by purpose). Nothing is deleted.
   */
  async dryRunPurposes(tenantId: string, o: { max?: number } = {}): Promise<PurposePurgeReport> {
    const max = Math.max(1, Math.min(o.max ?? 10_000, 50_000));
    return this.kernel.mutate(
      purgeContext(tenantId),
      async (tx) => {
        if (!tx.unit) throw new Error("a dry run needs a kernel with savepoint units");
        let rows: Array<{ id: string; purpose: string; recorded_at: Date }> = [];
        const free = await this.pickPurposes(
          tx,
          max,
          this.unheld(tenantId, "consent.purpose_record"),
          null,
        );
        const u = await tx.unit(async (t) => {
          const r = await t.query<{ id: string; purpose: string; recorded_at: Date }>(
            `delete from consent.purpose_record where id in (
               select r.id from consent.purpose_record r
                where ${PURPOSE_DUE}
                  and ($2::text[] is null or r.id = any($2::text[]))
                order by r.recorded_at, (r.action = 'withdrawn'), r.id limit $1)
             returning id, purpose, recorded_at`,
            [max, free ?? null],
          );
          rows = r.rows;
          throw DRY_RUN;
        });
        if (u.ok || u.error !== DRY_RUN)
          throw u.ok ? new Error("dry run not rolled back") : u.error;
        const records = rows
          .map((x) => ({ id: x.id, purpose: x.purpose, recordedAt: x.recorded_at.toISOString() }))
          .sort((a, b) => (a.id < b.id ? -1 : 1));
        const byPurpose: Record<string, number> = {};
        for (const x of records) byPurpose[x.purpose] = (byPurpose[x.purpose] ?? 0) + 1;
        const reportSha256 = canonicalDigest(records);
        const runId = newId("cpr");
        await tx.query(
          `insert into consent.purpose_purge_run
             (id, tenant_id, kind, record_ids, records, report_sha256, ran_by)
           values ($1, $2, 'dry_run', $3, $4, $5, $6)`,
          [
            runId,
            tenantId,
            records.map((x) => x.id),
            records.length,
            reportSha256,
            CONSENT_PURGE_PRINCIPAL_ID,
          ],
        );
        await this.o.audit.record(tx, {
          action: PURPOSE_DRY_RUN_ACTION,
          resourceType: "purpose_purge_run",
          resourceId: runId,
          after: {
            rule: PURPOSE_RULE,
            records: records.length,
            by_purpose: byPurpose,
            report_sha256: reportSha256,
          },
        });
        return { runId, tenantId, records, byPurpose, reportSha256 };
      },
      // The delete guard (consent/0004) admits only the purge's own action; the delete is rolled back.
      { action: PURPOSE_PURGE_ACTION },
    );
  }

  /**
   * A live run of #95's purge in one tenant after its dry run (PR-FBX-37): refused unless the
   * dry run is this tenant's and at most 72 hours old; deletes no record outside its report (and
   * none the rule no longer allows), each one ledgered; retired notices as in `sweepPurposes`.
   */
  async purgePurposesFor(
    tenantId: string,
    o: { dryRunId: string; batch?: number },
  ): Promise<PurposeSweepResult> {
    const batch = Math.max(1, Math.min(o.batch ?? 500, 1000));
    const dry = await this.kernel.read(purgeContext(tenantId), async (tx) => {
      const r = await tx.query<{ record_ids: string[]; fresh: boolean }>(
        `select record_ids, ran_at > now() - make_interval(hours => $2) as fresh
           from consent.purpose_purge_run where id = $1 and kind = 'dry_run'`,
        [o.dryRunId, PURPOSE_DRY_RUN_VALID_HOURS],
      );
      return r.rows[0];
    });
    if (!dry) throw new Error(`no dry run ${o.dryRunId} in tenant ${tenantId}`);
    if (!dry.fresh)
      throw new Error(`dry run ${o.dryRunId} is older than ${PURPOSE_DRY_RUN_VALID_HOURS} hours`);
    const out: PurposeSweepResult = { records: 0, tenantNotices: 0, platformNotices: 0 };
    const platformNotices = new Set<string>();
    const unheld = this.unheld(tenantId, "consent.purpose_record");
    for (;;) {
      const r = await this.purgePurposeBatch(tenantId, batch, platformNotices, unheld, {
        dryRunId: o.dryRunId,
        ids: dry.record_ids,
      });
      out.records += r.records;
      out.tenantNotices += r.notices;
      if (r.records < batch) break;
    }
    if (platformNotices.size)
      out.platformNotices = await this.purgePlatformNotices(platformNotices);
    return out;
  }

  private async purgePurposeBatch(
    tenantId: string,
    size: number,
    platformNotices: Set<string>,
    unheld?: UnheldRecords,
    live?: { dryRunId: string; ids: readonly string[] },
  ): Promise<{ records: number; notices: number }> {
    try {
      return await this.kernel.mutate(
        purgeContext(tenantId),
        async (tx) => {
          const before = unheld?.held ?? 0;
          const within = live ? [...live.ids] : null;
          const free = await this.pickPurposes(tx, size, unheld, within);
          // The restrictive policy decides which rows may go; the same test here only picks the
          // batch. Oldest first, a grant before a withdrawal recorded at the same instant.
          const r = await tx.query<{ id: string; notice_id: string | null; purpose: string }>(
            `delete from consent.purpose_record where id in (
               select r.id from consent.purpose_record r
                where ${PURPOSE_DUE}
                  and ($2::text[] is null or r.id = any($2::text[]))
                order by r.recorded_at, (r.action = 'withdrawn'), r.id limit $1)
             returning id, notice_id, purpose`,
            [size, free ?? within],
          );
          if (!r.rows.length) throw NOTHING_DUE;
          const cited = [...new Set(r.rows.map((x) => x.notice_id).filter((x) => x !== null))];
          const notices = cited.length ? await this.purgeTenantNotices(tx, cited) : 0;
          if (cited.length) {
            const p = await tx.query<{ id: string }>(
              "select id from consent.purpose_notice where id = any($1::text[]) and tenant_id = $2",
              [cited, PLATFORM_TENANT_ID],
            );
            for (const x of p.rows) platformNotices.add(x.id);
          }
          await this.o.audit.record(tx, {
            action: PURPOSE_PURGE_ACTION,
            resourceType: "purpose_consent",
            resourceId: "batch",
            after: {
              rule: PURPOSE_RULE,
              records: r.rows.length,
              notices,
              ...(unheld ? { held: unheld.held - before } : {}),
            },
          });
          // One entry per record deleted (PR-FBX-37): its id and purpose, never personal data.
          for (const x of r.rows)
            await this.o.audit.record(tx, {
              action: PURPOSE_RECORD_PURGE_ACTION,
              resourceType: "purpose_consent",
              resourceId: x.id,
              after: { purpose: x.purpose, ...(live ? { dry_run_id: live.dryRunId } : {}) },
            });
          if (live)
            await tx.query(
              `insert into consent.purpose_purge_run (id, tenant_id, kind, dry_run_id, records, ran_by)
               values ($1, $2, 'live', $3, $4, $5)`,
              [newId("cpr"), tenantId, live.dryRunId, r.rows.length, CONSENT_PURGE_PRINCIPAL_ID],
            );
          return { records: r.rows.length, notices };
        },
        { action: PURPOSE_PURGE_ACTION },
      );
    } catch (e) {
      if (e === NOTHING_DUE) return { records: 0, notices: 0 };
      throw e;
    }
  }

  /** The tenant's own retired notice versions that no record cites any more. */
  private async purgeTenantNotices(tx: Tx, ids: string[]): Promise<number> {
    const del = (t: Tx) =>
      t.query(
        `delete from consent.purpose_notice
          where id = any($1::text[]) and tenant_id = $2 and state = 'retired'`,
        [ids, t.ctx.tenantId],
      );
    if (!tx.unit) return (await del(tx)).rowCount ?? 0;
    // A notice another tenant still cites stays (the foreign key refuses); the records still go.
    const u = await tx.unit(del);
    if (u.ok) return u.value.rowCount ?? 0;
    if ((u.error as { code?: string }).code === "23503") return 0;
    throw u.error;
  }

  /** Retired platform notice versions once no record in any tenant cites them (#95). */
  private async purgePlatformNotices(ids: Set<string>): Promise<number> {
    try {
      return await this.kernel.mutate(
        purgeContext(PLATFORM_TENANT_ID),
        async (tx) => {
          let n = 0;
          for (const id of [...ids].sort()) {
            const del = (t: Tx) =>
              t.query(
                `delete from consent.purpose_notice
                  where id = $1 and tenant_id = $2 and state = 'retired'`,
                [id, PLATFORM_TENANT_ID],
              );
            if (!tx.unit) {
              n += (await del(tx)).rowCount ?? 0;
              continue;
            }
            // The foreign key sees every tenant's records: a notice still cited anywhere stays.
            const u = await tx.unit(del);
            if (u.ok) n += u.value.rowCount ?? 0;
            else if ((u.error as { code?: string }).code !== "23503") throw u.error;
          }
          if (!n) throw NOTHING_DUE;
          await this.o.audit.record(tx, {
            action: NOTICE_PURGE_ACTION,
            resourceType: "purpose_notice",
            resourceId: "batch",
            after: { rule: "retired; no record in any tenant cites it (#95)", notices: n },
          });
          return n;
        },
        { action: NOTICE_PURGE_ACTION },
      );
    } catch (e) {
      if (e === NOTHING_DUE) return 0;
      throw e;
    }
  }

  /** Status rows with no consent record left, 24 months after their last change (#57). */
  private async purgeSubjects(tenantId: string, size: number): Promise<number> {
    const unheld = this.unheld(tenantId, "consent.subject_status");
    try {
      return await this.kernel.mutate(
        purgeContext(tenantId),
        async (tx) => {
          const free = await unheld?.pick(tx, size, async (exclude, n) =>
            (
              await tx.query<{ subject_ref: string }>(
                `select s.subject_ref from consent.subject_status s
                  where ${SUBJECT_DUE} and s.subject_ref <> all($2::text[])
                  order by s.updated_at, s.subject_ref limit $1`,
                [n, exclude],
              )
            ).rows.map((x) => ({ id: x.subject_ref, subjectRefs: [x.subject_ref] })),
          );
          // The restrictive policy decides which rows may go; the same test here picks the batch, so
          // rows that must stay never fill it.
          const r = await tx.query(
            `delete from consent.subject_status where ctid in (
               select s.ctid from consent.subject_status s where ${SUBJECT_DUE}
                  and ($2::text[] is null or s.subject_ref = any($2::text[]))
                order by s.updated_at limit $1)`,
            [size, free ?? null],
          );
          if (!r.rowCount) throw NOTHING_DUE;
          await this.o.audit.record(tx, {
            action: "consent.subject.purge",
            resourceType: "consent_subject",
            resourceId: "batch",
            after: {
              rule: "no consent record left; 24 months after the last change",
              count: r.rowCount,
              ...(unheld ? { held: unheld.held } : {}),
            },
          });
          return r.rowCount;
        },
        { action: "consent.subject.purge" },
      );
    } catch (e) {
      if (e === NOTHING_DUE) return 0;
      throw e;
    }
  }

  private async purgeBatch(
    tenantId: string,
    size: number,
    unheld: UnheldRecords | undefined,
    from: { at: string },
  ): Promise<number> {
    let upto = from.at;
    try {
      const n = await this.kernel.mutate(
        purgeContext(tenantId),
        async (tx) => {
          const before = unheld?.held ?? 0;
          const free = await unheld?.pick(tx, size, async (exclude, n) =>
            (
              await tx.query<{
                id: string;
                cid: string | null;
                principal_ref: string | null;
                pack: string;
              }>(
                `select r.id, r.cid, r.principal_ref, coalesce(r.brand_pack_id, '') as pack
                   from consent.record r
                  where ${RECORD_DUE} and r.id <> all($2::text[])
                    and r.recorded_at >= $3::timestamptz
                  order by r.recorded_at, r.id limit $1`,
                [n, exclude, from.at],
              )
            ).rows.map((x) => {
              const subjectRefs = [
                ...(x.principal_ref ? [x.principal_ref] : []),
                ...(x.cid ? [`cid:${x.cid}`] : []),
              ];
              // A choice kept without the later one that changed it would read as still standing.
              return { id: x.id, subjectRefs, keepWith: subjectRefs.map((r) => `${x.pack} ${r}`) };
            }),
          );
          // The restrictive policy decides which rows may go; the same test here picks the batch, so
          // records that must stay never fill it (OWNER-QUESTIONS #337 (2)).
          const r = await tx.query<{ id: string; upto: string }>(
            `with gone as (
               delete from consent.record where id in (
                 select r.id from consent.record r where ${RECORD_DUE}
                    and ($2::text[] is null or r.id = any($2::text[]))
                    and r.recorded_at >= $3::timestamptz
                  order by r.recorded_at, r.id limit $1)
               returning id, recorded_at)
             select id, (select max(recorded_at)::text from gone) as upto from gone`,
            [size, free ?? null, from.at],
          );
          if (!r.rows.length) throw NOTHING_DUE;
          upto = r.rows[0]!.upto;
          await this.o.audit.record(tx, {
            action: "consent.record.purge",
            resourceType: "consent_record",
            resourceId: "batch",
            after: {
              rule: "life of consent + 3 years; form leads end 24 months after the last interaction",
              ids: r.rows.map((x) => x.id).sort(),
              ...(unheld ? { held: unheld.held - before } : {}),
            },
          });
          return r.rows.length;
        },
        { action: "consent.record.purge" },
      );
      from.at = upto;
      return n;
    } catch (e) {
      if (e === NOTHING_DUE) return 0;
      throw e;
    }
  }
}
