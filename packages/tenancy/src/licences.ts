// A licence that comes from the Operations Hub, and the trial of a workspace (LawDocs PR-LD-69;
// R1-D-772; Ecosystem Spec §6.27; tenancy/0062). Off until a product builds it with the Hub's keys.
//   * `apply` runs in the transaction of the inbox that handles `EntitlementChanged`. The Hub is the
//     source of truth for a licence, so nobody here approves it a second time: what stands for the
//     approval is its signature, checked against the pinned Hub key and kept with each version.
//   * `limitIn` gives one number for a meter and `moduleIn` one answer for a module; the same two
//     functions exist in SQL, for a product's own policies. `TenantEntitlements.assertWritableIn`
//     and `statusIn` take these licences into account by themselves.
//   * `startTrial`: one for each workspace, ever, with its end; `tellDue` tells of the end before it
//     comes and when it has come, for a Hub licence too.
// A licence that has ended refuses writes and never a read or an export (§6.27).
import type { EntitlementChangedData } from "@infrabyx/contracts/events";
import { EntitlementChangedData as EntitlementChangedSchema } from "@infrabyx/contracts/events";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { LicenceSku } from "@infrabyx/contracts/module-lifecycle";
import { type RegulatedKeyRing, canonicalize, newId, verifyEntitlementJws } from "@infrabyx/crypto";
import type { InboxEvent } from "./eco-inbox.js";

export const HUB_ENTITLEMENT_ACTION = "tenancy.entitlement.from_hub";
export const TRIAL_START_ACTION = "tenancy.trial.start";
export const LICENCE_NOTICE_ACTION = "tenancy.licence.notice";
/** The longest trial; the table holds the same number. */
export const TRIAL_MAX_DAYS = 90;
/** Who starts a trial for their workspace, unless the product names others. */
export const TRIAL_ROLES: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];

export type LicenceNoticeKind = "CHANGED" | "STARTED" | "ENDING" | "ENDED";

export interface LicenceNotice {
  id: string;
  source: "HUB" | "TRIAL";
  licenceId: string;
  version: number;
  kind: LicenceNoticeKind;
  sku: string;
  endsAt: string | null;
  noticedAt: string;
}

export interface HubLicence {
  entitlementId: string;
  version: number;
  sku: string;
  modules: string[];
  limits: Record<string, number>;
  startsAt: string;
  endsAt: string | null;
  /** The Hub said with this version that the licence is over (PR-OH-57). */
  over: boolean;
  contractRef: string;
  /** The Hub's own signature, and the fields it signed (`verifyEntitlementJws`). */
  entitlementJws: string;
  licence: Omit<EntitlementChangedData, "entitlement_jws">;
  recordedAt: string;
}

export interface Trial {
  sku: string;
  modules: string[];
  limits: Record<string, number>;
  startsAt: string;
  endsAt: string;
}

/** What a product gives for its trial. Without it there is none. */
export interface TrialOffer {
  sku: string;
  modules?: readonly string[];
  limits?: Readonly<Record<string, number>>;
  /** 1 to `TRIAL_MAX_DAYS`. */
  days: number;
}

/**
 * What no licence can take away (PR-OH-59): a client reads its own data and takes it out, also
 * without a licence, with one that ended, and while it leaves.
 */
export const LICENCE_NEVER_TAKES = ["READ", "EXPORT", "EXIT_EXPORT"] as const;
export type LicenceNeverTakes = (typeof LICENCE_NEVER_TAKES)[number];
/** What somebody wants to do in a module; `WORK` is everything that needs a licence. */
export type LicenceUse = LicenceNeverTakes | "WORK";

export interface HubLicencesOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The pinned keys the Hub signs licences with. */
  hubKeys: RegulatedKeyRing;
  /** The `source` the Hub's messages have, with its colon, e.g. `urn:infrabyx:oh:`. */
  hubSource?: string;
  /** The id the Hub knows a workspace by, where it is not the workspace's own (Spec §4.1). */
  hubTenantId?: (tenantId: string) => string | Promise<string>;
  trial?: TrialOffer;
  trialRoles?: readonly string[];
  /** How many days before its end a licence or a trial is announced. */
  tellDaysBefore?: number;
  /**
   * A meter that an earlier version of an active licence named and its newest leaves out:
   * `no_ceiling` (the Specification's rule, and the default) or `zero` (PR-OH-57).
   */
  leftOutMeter?: "no_ceiling" | "zero";
  /** Tell the workspace (NOTIFY, an outbox event), in the transaction that records the notice. */
  onNotice?: (tx: Tx, notice: LicenceNotice) => Promise<void>;
}

export type HubLicenceRefusalReason =
  | "not_a_licence"
  | "source"
  | "unsigned"
  | "malformed"
  | "wrong_typ"
  | "unknown_key"
  | "other_content"
  | "signature"
  | "version_changed";

/** A licence of the Hub that is not taken; thrown in the inbox's handler, so the message waits. */
export class HubLicenceRefusal extends Error {
  readonly status = 422;
  readonly code = "hub_licence_refused" as const;
  constructor(readonly reason: HubLicenceRefusalReason) {
    super(`the licence of the Operations Hub is refused: ${reason}`);
    this.name = "HubLicenceRefusal";
  }
}

export type TrialRefusalReason = "off" | "used" | "licensed";

/** No trial (409): there is none, it was used before, or the workspace has a licence. */
export class TrialRefusal extends Error {
  readonly status = 409;
  readonly code = "trial_refused" as const;
  constructor(readonly reason: TrialRefusalReason) {
    super(`no trial: ${reason}`);
    this.name = "TrialRefusal";
  }
}

const LICENCE_COLUMNS = `entitlement_id, version, sku, modules, limits, contract_ref, entitlement_jws,
  licence, to_json(starts_at)#>>'{}' as starts_at, to_json(ends_at)#>>'{}' as ends_at,
  to_json(recorded_at)#>>'{}' as recorded_at`;
const NOTICE_COLUMNS = `id, source, licence_id, version, kind, sku,
  to_json(ends_at)#>>'{}' as ends_at, to_json(noticed_at)#>>'{}' as noticed_at`;

type R = Record<string, unknown>;
const toLicence = (x: R): HubLicence => ({
  entitlementId: String(x.entitlement_id),
  version: Number(x.version),
  sku: String(x.sku),
  modules: x.modules as string[],
  limits: x.limits as Record<string, number>,
  startsAt: String(x.starts_at),
  endsAt: (x.ends_at as string | null) ?? null,
  over: (x.licence as HubLicence["licence"]).state === "OVER",
  contractRef: String(x.contract_ref),
  entitlementJws: String(x.entitlement_jws),
  licence: x.licence as HubLicence["licence"],
  recordedAt: String(x.recorded_at),
});
const toNotice = (x: R): LicenceNotice => ({
  id: String(x.id),
  source: x.source as LicenceNotice["source"],
  licenceId: String(x.licence_id),
  version: Number(x.version),
  kind: x.kind as LicenceNoticeKind,
  sku: String(x.sku),
  endsAt: (x.ends_at as string | null) ?? null,
  noticedAt: String(x.noticed_at),
});
const toTrial = (x: R): Trial => ({
  sku: String(x.sku),
  modules: x.modules as string[],
  limits: x.limits as Record<string, number>,
  startsAt: String(x.starts_at),
  endsAt: String(x.ends_at),
});

const METER = /^[A-Z][A-Z0-9_]{1,63}$/;
const MODULE = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/;

export class HubLicences {
  private readonly source: string;
  private readonly trial: Required<TrialOffer> | null;
  private readonly tellDays: number;

  constructor(private readonly o: HubLicencesOptions) {
    this.source = o.hubSource ?? "urn:infrabyx:oh:";
    if (!/^urn:infrabyx:[a-z0-9-]+:$/.test(this.source))
      throw new RangeError("hubSource is `urn:infrabyx:<label>:`");
    if (!([undefined, "no_ceiling", "zero"] as const).includes(o.leftOutMeter))
      throw new RangeError("leftOutMeter is `no_ceiling` or `zero`");
    this.tellDays = o.tellDaysBefore ?? 7;
    if (!Number.isInteger(this.tellDays) || this.tellDays < 0 || this.tellDays > 60)
      throw new RangeError("tellDaysBefore is 0 to 60");
    const t = o.trial;
    if (t) {
      LicenceSku.parse(t.sku);
      if (!Number.isInteger(t.days) || t.days < 1 || t.days > TRIAL_MAX_DAYS)
        throw new RangeError(`a trial lasts 1 to ${TRIAL_MAX_DAYS} days`);
      for (const [m, n] of Object.entries(t.limits ?? {}))
        if (!METER.test(m) || !Number.isSafeInteger(n) || n < 0)
          throw new RangeError(`the limit of ${m} is a code and a whole number`);
      for (const m of t.modules ?? [])
        if (!MODULE.test(m)) throw new RangeError(`${m} is not a module's id`);
    }
    this.trial = t
      ? { ...t, modules: [...(t.modules ?? [])], limits: { ...(t.limits ?? {}) } }
      : null;
  }

  /**
   * Takes one `EntitlementChanged`, in the transaction the inbox handles it in: call it from the
   * handler of `EcosystemInbox.drain`. A version that is already here is not written again; a lower
   * one is kept and changes nothing, because the highest counts. What is wrong is thrown, so the
   * inbox keeps the message and tries it again.
   */
  async apply(tx: Tx, event: InboxEvent): Promise<{ applied: boolean; licence: HubLicence }> {
    const e = event.envelope;
    if (
      !/^in\.infrabyx\.billing\.EntitlementChanged\.v1$/.test(event.type) ||
      e.type !== event.type
    )
      throw new HubLicenceRefusal("not_a_licence");
    if (!event.source.startsWith(this.source) || e.source !== event.source)
      throw new HubLicenceRefusal("source");
    // The message itself is a regulated one: the inbox kept its own signature (§3.6).
    if (!event.jws) throw new HubLicenceRefusal("unsigned");
    const parsed = EntitlementChangedSchema.safeParse(e.data);
    const hubTenant = (await this.o.hubTenantId?.(tx.ctx.tenantId)) ?? tx.ctx.tenantId;
    if (!parsed.success || e.tenantid !== hubTenant) throw new HubLicenceRefusal("not_a_licence");
    const { entitlement_jws: jws, ...licence } = parsed.data;
    const signed = verifyEntitlementJws(jws, {
      tenantId: hubTenant,
      entitlement: licence,
      keys: this.o.hubKeys,
      // The key must have been valid when the Hub sent it: a message may wait here for days.
      at: new Date(e.time),
    });
    if (!signed.ok) throw new HubLicenceRefusal(signed.reason);
    const inserted = await tx.query(
      `insert into tenancy.hub_entitlement (tenant_id, entitlement_id, version, sku, modules, limits,
         starts_at, ends_at, contract_ref, licence, entitlement_jws, signing_kid, source, event_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       on conflict (tenant_id, entitlement_id, version) do nothing`,
      [
        tx.ctx.tenantId,
        licence.entitlement_id,
        licence.version,
        licence.sku,
        licence.modules,
        JSON.stringify(licence.limits),
        licence.start,
        licence.end,
        licence.contract_ref,
        JSON.stringify(licence),
        jws,
        signed.kid,
        event.source,
        event.eventId,
      ],
    );
    const kept = toLicence(
      (
        await tx.query(
          `select ${LICENCE_COLUMNS} from tenancy.hub_entitlement
            where entitlement_id = $1 and version = $2`,
          [licence.entitlement_id, licence.version],
        )
      ).rows[0]!,
    );
    if (!inserted.rowCount) {
      // One version has one content: the Hub sends a change as a higher one.
      if (canonicalize(kept.licence) !== canonicalize(licence))
        throw new HubLicenceRefusal("version_changed");
      return { applied: false, licence: kept };
    }
    await this.o.audit.record(tx, {
      action: HUB_ENTITLEMENT_ACTION,
      resourceType: "hub_entitlement",
      resourceId: licence.entitlement_id,
      after: {
        version: licence.version,
        sku: licence.sku,
        modules: licence.modules,
        limits: licence.limits,
        start: licence.start,
        end: licence.end,
        ...(licence.state ? { state: licence.state } : {}),
        contract_ref: licence.contract_ref,
        signing_kid: signed.kid,
        event_id: event.eventId,
      },
    });
    const newest = await tx.query<{ v: number }>(
      "select max(version) as v from tenancy.hub_entitlement where entitlement_id = $1",
      [licence.entitlement_id],
    );
    if (Number(newest.rows[0]!.v) === licence.version)
      await this.notice(tx, {
        source: "HUB",
        licenceId: licence.entitlement_id,
        version: licence.version,
        kind: "CHANGED",
        sku: licence.sku,
        endsAt: licence.end,
      });
    return { applied: true, licence: kept };
  }

  /**
   * The ceiling of a meter for the transaction's workspace now: `0` without an active licence,
   * `null` when no active licence names it (then it has none), otherwise the highest that one of
   * its active licences gives. Several licences are not added up. With `leftOutMeter: "zero"` a
   * licence that named the meter before and leaves it out now gives `0`.
   */
  async limitIn(tx: Tx, meter: string): Promise<number | null> {
    if (!METER.test(meter)) throw new RangeError("a meter is an upper-case code");
    const zero = this.o.leftOutMeter === "zero";
    const r = await tx.query<{ n: string | null }>(
      `select tenancy.${zero ? "entitlement_limit_kept" : "entitlement_limit"}($1) as n`,
      [meter],
    );
    const n = r.rows[0]!.n;
    return n === null ? null : Number(n);
  }

  /** Whether an active licence of the Hub, or the trial, names this module. */
  async moduleIn(tx: Tx, module: string): Promise<boolean> {
    const r = await tx.query<{ y: boolean }>("select tenancy.entitlement_module($1) as y", [
      module,
    ]);
    return r.rows[0]!.y;
  }

  /**
   * Whether the workspace's licence lets somebody do this in a module. Reading, an export and the
   * export of an exit are always allowed, whatever the licence says; `WORK` needs the module. It is
   * about the licence alone: the person's role and the workspace's isolation still decide.
   */
  async mayIn(tx: Tx, module: string, use: LicenceUse): Promise<boolean> {
    if ((LICENCE_NEVER_TAKES as readonly string[]).includes(use)) return true;
    if (use !== "WORK") throw new RangeError(`not a use of a module: ${String(use)}`);
    return this.moduleIn(tx, module);
  }

  /** Starts the workspace's one trial: by a person of it, never by staff of the platform. */
  async startTrial(ctx: KernelContext): Promise<Trial> {
    const offer = this.trial;
    if (!offer) throw new TrialRefusal("off");
    const roles = this.o.trialRoles ?? TRIAL_ROLES;
    if (
      ctx.scope === "platform" ||
      ctx.principal.type !== "user" ||
      ctx.act ||
      !ctx.principal.roles.some((r) => roles.includes(r))
    )
      throw new IpbError("IPB-SEC-005", {
        detail: `a trial is started by ${roles.join(" or ")} of the workspace, in person`,
      });
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const status = await tx.query<{ s: string; used: boolean }>(
          `select tenancy.entitlement_status($1) as s,
                  exists (select 1 from tenancy.trial) as used`,
          [offer.sku],
        );
        if (status.rows[0]!.used) throw new TrialRefusal("used");
        if (status.rows[0]!.s !== "NONE") throw new TrialRefusal("licensed");
        const r = await tx.query(
          `insert into tenancy.trial (tenant_id, sku, modules, limits, starts_at, ends_at, started_by)
           values ($1, $2, $3, $4, now(), now() + make_interval(days => $5), $6)
           on conflict (tenant_id) do nothing
           returning sku, modules, limits, to_json(starts_at)#>>'{}' as starts_at,
                     to_json(ends_at)#>>'{}' as ends_at`,
          [
            ctx.tenantId,
            offer.sku,
            offer.modules,
            JSON.stringify(offer.limits),
            offer.days,
            ctx.principal.id,
          ],
        );
        // Two people at the same time: one of them starts it.
        if (!r.rows[0]) throw new TrialRefusal("used");
        const trial = toTrial(r.rows[0]);
        await this.o.audit.record(tx, {
          action: TRIAL_START_ACTION,
          resourceType: "trial",
          resourceId: "trial",
          after: { sku: trial.sku, limits: trial.limits, ends_at: trial.endsAt },
        });
        await this.notice(tx, {
          source: "TRIAL",
          licenceId: "trial",
          version: 1,
          kind: "STARTED",
          sku: trial.sku,
          endsAt: trial.endsAt,
        });
        return trial;
      },
      { action: TRIAL_START_ACTION },
    );
  }

  /** The workspace's own view: the newest version of each licence, its trial, and what it was told. */
  async forTenant(
    ctx: KernelContext,
  ): Promise<{ licences: HubLicence[]; trial: Trial | null; notices: LicenceNotice[] }> {
    return this.o.kernel.read(ctx, async (tx) => {
      const licences = await tx.query(
        `select distinct on (entitlement_id) ${LICENCE_COLUMNS} from tenancy.hub_entitlement
          order by entitlement_id, version desc limit 500`,
      );
      const trial = await tx.query(
        `select sku, modules, limits, to_json(starts_at)#>>'{}' as starts_at,
                to_json(ends_at)#>>'{}' as ends_at from tenancy.trial`,
      );
      const notices = await tx.query(
        `select ${NOTICE_COLUMNS} from tenancy.licence_notice order by noticed_at desc, id desc limit 500`,
      );
      return {
        licences: licences.rows.map(toLicence),
        trial: trial.rows[0] ? toTrial(trial.rows[0]) : null,
        notices: notices.rows.map(toNotice),
      };
    });
  }

  /**
   * The sweep, from a platform context (the product's scheduled service): tells each workspace once
   * that a licence or its trial ends soon, and once that it has ended. Returns how many it told.
   */
  async tellDue(caller: KernelContext): Promise<number> {
    if (caller.scope !== "platform" || caller.act)
      throw new IpbError("IPB-SEC-005", { detail: "the sweep runs in a platform context" });
    const due = await this.o.kernel.read(
      caller,
      async (tx) =>
        (
          await tx.query<{
            tenant_id: string;
            source: LicenceNotice["source"];
            licence_id: string;
            version: number;
            kind: LicenceNoticeKind;
            sku: string;
            ends_at: Date;
          }>("select * from tenancy.licence_notices_due($1)", [this.tellDays])
        ).rows,
    );
    let told = 0;
    for (const d of due) {
      const ctx: KernelContext = { ...caller, tenantId: d.tenant_id };
      try {
        await this.o.kernel.mutate(
          ctx,
          async (tx) => {
            const n = await this.notice(tx, {
              source: d.source,
              licenceId: d.licence_id,
              version: Number(d.version),
              kind: d.kind,
              sku: d.sku,
              endsAt: new Date(d.ends_at).toISOString(),
            });
            if (!n) return;
            await this.o.audit.record(tx, {
              action: LICENCE_NOTICE_ACTION,
              resourceType: d.source === "HUB" ? "hub_entitlement" : "trial",
              resourceId: d.licence_id,
              after: { kind: d.kind, version: Number(d.version), sku: d.sku },
            });
            told++;
          },
          { action: LICENCE_NOTICE_ACTION },
        );
      } catch (e) {
        // An erasure closed the workspace: it is told nothing, unless it opens again.
        if ((e as { meta?: { reason?: unknown } }).meta?.reason !== "workspace_closed") throw e;
      }
    }
    return told;
  }

  private async notice(tx: Tx, n: Omit<LicenceNotice, "id" | "noticedAt">): Promise<boolean> {
    const r = await tx.query(
      `insert into tenancy.licence_notice (id, tenant_id, source, licence_id, version, kind, sku, ends_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (tenant_id, source, licence_id, version, kind) do nothing
       returning ${NOTICE_COLUMNS}`,
      [newId("lcn"), tx.ctx.tenantId, n.source, n.licenceId, n.version, n.kind, n.sku, n.endsAt],
    );
    if (!r.rows[0]) return false;
    await this.o.onNotice?.(tx, toNotice(r.rows[0]));
    return true;
  }
}
