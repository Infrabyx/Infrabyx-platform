// A tenant's own encryption key (PR-FBX-917; R1-D-754; IPB-01 KMS, IPB-02 §02.4.3): a key in the
// tenant's own AWS account that it grants to the platform, or the platform's key with material that the
// tenant brings. Two people choose it; the tenant can take its grant back at any time, and from then on
// nothing sealed under it opens (IPB-KMS-001 `key_unavailable`): no other key is tried and nothing is
// sealed under another one. Every step is an event that the tenant sees. Off until
// `int.tenant_keys.enabled` is on; switching it off later stops new choices, never the use of a key
// that is chosen, because the data under it would be lost.
//
// A key is taken only when it works for this tenant AND refuses the same call for another tenant. So
// nobody can register a key that somebody else granted: the grant has to name the tenant
// (`EncryptionContextSubset: { tenant_id }`).
import { IpbError, PortError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  TENANT_OWNED_KEY,
  type KmsPort,
  type TenantKeyImport,
  type TenantKeyStatus,
  type VerifiedClaims,
} from "@infrabyx/contracts/ports";
import { isBool, readSettingOr, type SettingSource } from "@infrabyx/contracts/setting-read";
import { newId } from "@infrabyx/crypto";
import { roleHeldBefore, samePersonRef } from "../erasure/people.js";
import { ConflictError, NotFoundError } from "../errors.js";
import {
  FieldCrypto,
  tenantFieldKeyId,
  type FieldCryptoForTenantOptions,
} from "../field-crypto.js";
import { assertFreshSignIn } from "../fresh-proof.js";
import { failClosed } from "../kms-closed.js";
import { actingPerson, assertNarrower, narrowed, refused, type PeopleOptions } from "./holds.js";

export const TENANT_KEY_ASKERS: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];
export const TENANT_KEY_APPROVERS: readonly string[] = ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"];
export const TENANT_KEYS_SETTING = "int.tenant_keys.enabled";
/** An approval has to come within this time. */
export const TENANT_KEY_LAPSE_DAYS = 14;
/** How long an opened data key stays in memory at most: so long can a value open after a revocation. */
export const TENANT_KEY_CACHE_MS = 60_000;
/** `meta.reason` of the IPB-KMS-001 when a tenant's key cannot be used, and the error code of a job. */
export const KEY_UNAVAILABLE = "key_unavailable";

/** `OWNED`: in the tenant's account. `IMPORTED`: the tenant's material. `PLATFORM`: ours, as at first. */
export type TenantKeyKind = "OWNED" | "IMPORTED" | "PLATFORM";

export interface TenantKey {
  id: string;
  kind: TenantKeyKind;
  /** The key's address; null for the platform's own. */
  keyRef: string | null;
  why: string;
  state: "asked" | "lapsed" | "current" | "earlier" | "withdrawn";
  askedBy: string;
  askedAt: Date;
  approvedBy: string | null;
  approvedAt: Date | null;
}

export type TenantKeyEventKind =
  | "asked"
  | "material_brought"
  | "approved"
  | "withdrawn"
  /** The key stopped working for the platform, and works again. */
  | "unavailable"
  | "available";

export interface TenantKeyEvent {
  keyId: string;
  kind: TenantKeyEventKind;
  /** For `unavailable`: what the KMS said. */
  status: TenantKeyStatus["status"] | null;
  at: Date;
  by: string;
}

export interface TenantKeysOptions extends PeopleOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  kms: KmsPort;
  /** `SettingsService`. A switch that cannot be read is off. */
  settings: SettingSource;
  now?: () => number;
}

interface Row {
  id: string;
  kind: TenantKeyKind;
  key_ref: string | null;
  why: string;
  asked_by: string;
  asked_subject: string | null;
  asked_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
  withdrawn_at: Date | null;
}

const unavailable = (status: string) =>
  new PortError("IPB-KMS-001", "KMS", {
    detail: "the tenant's own key cannot be used now; nothing is opened or sealed without it",
    meta: { reason: KEY_UNAVAILABLE, status },
  });

export class TenantKeys {
  constructor(private readonly o: TenantKeysOptions) {
    assertNarrower(TENANT_KEY_APPROVERS, o);
    if (!narrowed(TENANT_KEY_ASKERS, o).length)
      throw new RangeError(`roles: name one of ${TENANT_KEY_ASKERS.join(", ")}, who can ask`);
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  private async assertOn(ctx: KernelContext): Promise<void> {
    const on = await readSettingOr(this.o.settings, ctx, TENANT_KEYS_SETTING, {
      is: isBool,
      unreadable: false,
      used: "strict",
    });
    if (!on) throw refused("IPB-SEC-005", "a tenant's own key is switched off", "tenant_keys_off");
    if (!this.o.kms.tenantKeyStatus)
      throw new PortError("IPB-PORT-001", "KMS", {
        adapter: this.o.kms.descriptor.adapter,
        detail: "this KMS adapter holds no key of a tenant",
        meta: { reason: "unsupported" },
      });
  }

  /**
   * Whether the key can be taken. It has to work, and a key of the tenant's own account has to refuse
   * every other tenant.
   */
  private async assertFit(ctx: KernelContext, kind: TenantKeyKind, ref: string | null) {
    if (kind === "PLATFORM") return;
    const s = await this.o.kms.tenantKeyStatus!(ref!, ctx.tenantId);
    if (s.status !== "usable") throw unavailable(s.status);
    if (kind === "OWNED" && s.boundToTenant !== true)
      throw refused(
        "IPB-SEC-005",
        "the grant has to be for this tenant alone: name tenant_id in its encryption context",
        "grant_not_bound",
      );
  }

  /** Ask for a key of the tenant's own account, or to go back to the platform's key. */
  async ask(
    ctx: KernelContext,
    claims: VerifiedClaims,
    d: { why: string } & ({ kind: "OWNED"; keyRef: string } | { kind: "PLATFORM" }),
  ): Promise<TenantKey> {
    assertFreshSignIn(ctx, claims, this.now());
    await this.assertOn(ctx);
    const ref = d.kind === "OWNED" ? d.keyRef : null;
    if (ref !== null && !TENANT_OWNED_KEY.test(ref))
      throw new RangeError("keyRef: the ARN of an AWS KMS key in an India region");
    await this.assertPerson(ctx, TENANT_KEY_ASKERS);
    await this.assertFit(ctx, d.kind, ref);
    return this.add(ctx, d.kind, ref, d.why);
  }

  /**
   * Ask for a key of the platform's account with material that the tenant brings. Give the answer to
   * the tenant; it wraps its 32 bytes itself. Then `bringMaterial`, then the second person.
   */
  async askImport(
    ctx: KernelContext,
    claims: VerifiedClaims,
    d: { why: string },
  ): Promise<{ key: TenantKey; wrapWith: Omit<TenantKeyImport, "keyId"> }> {
    assertFreshSignIn(ctx, claims, this.now());
    await this.assertOn(ctx);
    if (!this.o.kms.startKeyImport || !this.o.kms.finishKeyImport)
      throw new PortError("IPB-PORT-001", "KMS", {
        adapter: this.o.kms.descriptor.adapter,
        detail: "this KMS adapter takes no key material",
        meta: { reason: "unsupported" },
      });
    // Asked before the key is made: a key costs money every month.
    await this.assertPerson(ctx, TENANT_KEY_ASKERS);
    const { keyId, ...wrapWith } = await this.o.kms.startKeyImport(ctx.tenantId);
    return { key: await this.add(ctx, "IMPORTED", keyId, d.why), wrapWith };
  }

  /** The wrapped material goes to the KMS; neither it nor the token is kept or written down. */
  async bringMaterial(
    ctx: KernelContext,
    claims: VerifiedClaims,
    id: string,
    d: { wrapped: Uint8Array; importToken: Uint8Array },
  ): Promise<void> {
    assertFreshSignIn(ctx, claims, this.now());
    await this.assertOn(ctx);
    const row = await this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, TENANT_KEY_ASKERS, this.o);
      return this.row(tx, id);
    });
    if (row.kind !== "IMPORTED" || this.view(row, null).state !== "asked")
      throw new ConflictError("no material is awaited for this key");
    await this.o.kms.finishKeyImport!(row.key_ref!, d);
    await this.o.kernel.mutate(ctx, (tx) => this.event(tx, row.id, "material_brought"), {
      action: "tenancy.tenant_key.material_brought",
    });
  }

  /** The second person. From here on every new value is sealed under this key. */
  async approve(ctx: KernelContext, claims: VerifiedClaims, id: string): Promise<TenantKey> {
    assertFreshSignIn(ctx, claims, this.now());
    await this.assertOn(ctx);
    const asked = await this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, TENANT_KEY_APPROVERS, this.o);
      return this.row(tx, id);
    });
    // Asked again now: the grant may have gone since the request.
    await this.assertFit(ctx, asked.kind, asked.key_ref);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, TENANT_KEY_APPROVERS, this.o);
        const c = await this.row(tx, id, true);
        const { state } = this.view(c, null);
        if (state !== "asked") throw new ConflictError(`this request is ${state}`);
        if (samePersonRef(me, { id: c.asked_by, subject: c.asked_subject }))
          throw refused("IPB-SEC-007", "another person has to agree", "same_person");
        const allowed = narrowed(TENANT_KEY_APPROVERS, this.o).filter((r) =>
          ctx.principal.roles.includes(r),
        );
        if (!roleHeldBefore(me, allowed, new Date(c.asked_at)))
          throw refused("IPB-SEC-007", "the role was given after the request", "role_too_new");
        const r = await tx.query<Row>(
          `update tenancy.tenant_key set approved_by = $2, approved_at = now()
            where id = $1 returning *`,
          [id, ctx.principal.id],
        );
        await this.event(tx, id, "approved");
        return this.view(r.rows[0]!, id);
      },
      { action: "tenancy.tenant_key.approved" },
    );
  }

  /** One person takes a request back. A key that was approved stays: values may be sealed under it. */
  withdraw(ctx: KernelContext, id: string): Promise<TenantKey> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await actingPerson(tx, TENANT_KEY_APPROVERS, this.o);
        const c = await this.row(tx, id, true);
        if (c.approved_at || c.withdrawn_at) throw new ConflictError("no request is open");
        const r = await tx.query<Row>(
          "update tenancy.tenant_key set withdrawn_at = now() where id = $1 returning *",
          [id],
        );
        await this.event(tx, id, "withdrawn");
        return this.view(r.rows[0]!, null);
      },
      { action: "tenancy.tenant_key.withdrawn" },
    );
  }

  /** The newest first, at most 200. */
  list(ctx: KernelContext): Promise<TenantKey[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, TENANT_KEY_APPROVERS, this.o);
      const current = (await this.approved(tx))[0]?.id ?? null;
      const r = await tx.query<Row>(
        "select * from tenancy.tenant_key order by asked_at desc, id desc limit 200",
      );
      return r.rows.map((x) => this.view(x, current));
    });
  }

  /** What happened with the tenant's keys, for the tenant to see: the newest first, at most 500. */
  events(ctx: KernelContext): Promise<TenantKeyEvent[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, TENANT_KEY_APPROVERS, this.o);
      const r = await tx.query<{
        key_id: string;
        kind: TenantKeyEventKind;
        status: TenantKeyStatus["status"] | null;
        at: Date;
        by: string;
      }>("select * from tenancy.tenant_key_event order by at desc, id desc limit 500");
      return r.rows.map((e) => ({
        keyId: e.key_id,
        kind: e.kind,
        status: e.status,
        at: new Date(e.at),
        by: e.by,
      }));
    });
  }

  /**
   * Whether the tenant's key can be used now. A change since the last look is an event. Run it as a
   * service of the tenant, every few minutes and before a long job.
   */
  async status(ctx: KernelContext): Promise<TenantKeyStatus["status"]> {
    const { current, last } = await this.o.kernel.read(ctx, async (tx) => {
      const [c] = await this.approved(tx);
      const e = c
        ? await tx.query<{ kind: string }>(
            `select kind from tenancy.tenant_key_event
              where key_id = $1 and kind in ('available', 'unavailable')
              order by at desc, id desc limit 1`,
            [c.id],
          )
        : null;
      return { current: c, last: e?.rows[0]?.kind ?? "available" };
    });
    if (!current || current.kind === "PLATFORM") return "usable";
    const status = this.o.kms.tenantKeyStatus
      ? (await this.o.kms.tenantKeyStatus(current.key_ref!, ctx.tenantId)).status
      : "away";
    const kind = status === "usable" ? "available" : "unavailable";
    // An outage says nothing about the tenant's grant, so it is no event of the key.
    if (kind !== last && status !== "away")
      await this.o.kernel.mutate(ctx, (tx) => this.event(tx, current.id, kind, status), {
        action: `tenancy.tenant_key.${kind}`,
      });
    return status;
  }

  /** Throws IPB-KMS-001 `key_unavailable` unless the tenant's key can be used now. */
  readonly gate = async (ctx: KernelContext): Promise<void> => {
    const s = await this.status(ctx);
    if (s !== "usable") throw unavailable(s);
  };

  /**
   * Field encryption for the tenant with the key of today. It opens what an earlier key of the tenant
   * sealed, as long as that key can be used, and nothing else. Make it anew for each piece of work: a
   * change of the key is seen only by a new one.
   */
  crypto(ctx: KernelContext, opts: FieldCryptoForTenantOptions = {}): Promise<FieldCrypto> {
    return this.o.kernel.read(ctx, (tx) => this.cryptoIn(tx, opts));
  }

  /** The id of the tenant's key of today; the platform's own for a tenant that has chosen none. */
  keyId(ctx: KernelContext): Promise<string> {
    return this.o.kernel.read(
      ctx,
      async (tx) =>
        (await this.approved(tx))[0]?.key_ref ?? tenantFieldKeyId(this.o.kms, ctx.tenantId),
    );
  }

  /** `crypto` for the length of a transaction that is already open. */
  readonly cryptoIn = async (
    tx: Tx,
    opts: FieldCryptoForTenantOptions = {},
  ): Promise<FieldCrypto> => {
    const { kms } = this.o;
    const { tenantId } = tx.ctx;
    const ours = tenantFieldKeyId(kms, tenantId);
    const rows = await this.approved(tx);
    const current = rows[0]?.key_ref ?? ours;
    const known = new Set([ours, ...rows.flatMap((r) => r.key_ref ?? [])]);
    const mine = (t: string) => {
      if (t !== tenantId) throw new Error("this FieldCrypto is bound to another tenant");
    };
    return new FieldCrypto({
      ...opts,
      ttlMs: Math.min(opts.ttlMs ?? TENANT_KEY_CACHE_MS, TENANT_KEY_CACHE_MS),
      kms: failClosed(kms, {
        reason: KEY_UNAVAILABLE,
        detail: "the tenant's key did not answer; no other key is tried",
        always: true,
      }),
      keyIdFor: (t) => {
        mine(t);
        return current;
      },
      alsoOpens: (t, keyId) => {
        mine(t);
        return known.has(keyId);
      },
    });
  };

  // ---------------------------------------------------------------------------------------------

  private assertPerson(ctx: KernelContext, roles: readonly string[]): Promise<void> {
    return this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, roles, this.o);
    });
  }

  private add(
    ctx: KernelContext,
    kind: TenantKeyKind,
    ref: string | null,
    why: string,
  ): Promise<TenantKey> {
    if (why.trim().length < 3 || why.length > 1000)
      throw new RangeError("why: 3 to 1,000 characters");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, TENANT_KEY_ASKERS, this.o);
        const r = await tx.query<Row>(
          `insert into tenancy.tenant_key (id, tenant_id, kind, key_ref, why, asked_by, asked_subject)
           values ($1, $2, $3, $4, $5, $6, $7) returning *`,
          [newId("tky"), ctx.tenantId, kind, ref, why, ctx.principal.id, me.subject ?? null],
        );
        await this.event(tx, r.rows[0]!.id, "asked");
        return this.view(r.rows[0]!, null);
      },
      { action: "tenancy.tenant_key.asked" },
    );
  }

  /** The approved keys, that of today first. */
  private async approved(tx: Tx): Promise<Row[]> {
    const r = await tx.query<Row>(
      `select * from tenancy.tenant_key where approved_at is not null
        order by approved_at desc, id desc`,
    );
    return r.rows;
  }

  private async row(tx: Tx, id: string, lock = false): Promise<Row> {
    const r = await tx.query<Row>(
      `select * from tenancy.tenant_key where id = $1${lock ? " for update" : ""}`,
      [id],
    );
    if (!r.rows[0]) throw new NotFoundError("tenant key");
    return r.rows[0];
  }

  private async event(
    tx: Tx,
    keyId: string,
    kind: TenantKeyEventKind,
    status: TenantKeyStatus["status"] | null = null,
  ): Promise<void> {
    await tx.query(
      `insert into tenancy.tenant_key_event (id, tenant_id, key_id, kind, status, by)
       values ($1, current_setting('app.tenant_id'), $2, $3, $4, current_setting('app.actor_id'))`,
      [newId("tke"), keyId, kind, kind === "unavailable" ? status : null],
    );
    await this.o.audit.record(tx, {
      action: `tenancy.tenant_key.${kind}`,
      resourceType: "tenant_key",
      resourceId: keyId,
      after: { kind, status },
    });
  }

  private view(r: Row, current: string | null): TenantKey {
    const late = this.now() - new Date(r.asked_at).getTime() > TENANT_KEY_LAPSE_DAYS * 86_400_000;
    return {
      id: r.id,
      kind: r.kind,
      keyRef: r.key_ref,
      why: r.why,
      state: r.withdrawn_at
        ? "withdrawn"
        : r.approved_at
          ? r.id === current
            ? "current"
            : "earlier"
          : late
            ? "lapsed"
            : "asked",
      askedBy: r.asked_by,
      askedAt: new Date(r.asked_at),
      approvedBy: r.approved_by,
      approvedAt: r.approved_at ? new Date(r.approved_at) : null,
    };
  }
}

/** Whether an error says that a tenant's own key cannot be used. */
export const isKeyUnavailable = (e: unknown): boolean =>
  e instanceof IpbError && e.code === "IPB-KMS-001" && e.meta?.["reason"] === KEY_UNAVAILABLE;
