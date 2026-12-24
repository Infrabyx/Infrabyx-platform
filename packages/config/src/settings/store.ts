// Settings stores. PgSettingsStore runs inside kernel transactions (RLS applies through SET LOCAL);
// MemorySettingsStore is for unit tests.
import type { Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import type { SettingTier, SettingVersion, SettingVersionStatus } from "@infrabyx/contracts/tiers";
import { SETTING_TIERS, isTenantScopedTier, tierRank } from "@infrabyx/contracts/tiers";
import type { SettingChange, SettingHistoryPage, SettingScopeRef, StoredSetting } from "./types.js";

export interface SettingWrite {
  key: string;
  tier: SettingTier;
  scopeId: string | null;
  /** Tenant the row belongs to (null for PLATFORM, PLAN and BRAND rows). */
  tenantId: string | null;
  value: unknown;
  actorId: string;
}

/** A change to keep in the history, written in the same transaction as the value and the ledger. */
export interface SettingChangeWrite extends Omit<SettingChange, "id" | "at"> {
  /** Tenant the change belongs to (null for PLATFORM, PLAN and BRAND). */
  tenantId: string | null;
}

export interface SettingHistoryQuery extends SettingScopeRef {
  key: string;
  /** 1 to MAX_HISTORY_PAGE. */
  limit: number;
  /** A `nextCursor` from the previous page. */
  cursor?: string;
}

export const MAX_HISTORY_PAGE = 100;
const CURSOR = /^[1-9]\d{0,17}$/;

/** A history cursor as a number, or a RangeError for one this store did not hand out. */
export function historyCursor(cursor: string | undefined): number | undefined {
  if (cursor === undefined) return undefined;
  if (!CURSOR.test(cursor)) throw new RangeError("invalid history cursor");
  return Number(cursor);
}

export interface SettingsStore {
  read(tx: Tx | null, key: string, refs: readonly SettingScopeRef[]): Promise<StoredSetting[]>;
  /**
   * Every stored row of `key` in the tiers outside `tier`, whichever plan, entity or branch it is
   * for: the platform's own, and `tenantId`'s when given. For `UNIT`, which can nest, also every
   * unit's or role's row, the asked one's included. A store without it makes every removal of an explicit true
   * of an `mcDeactivate` key, and every false where nothing is stored, ask for a checker (owner
   * answers #338 (3) and #347 (2)).
   */
  outer?(
    tx: Tx | null,
    key: string,
    tier: SettingTier,
    tenantId: string | null,
  ): Promise<StoredSetting[]>;
  /** Upsert (or delete when value is null); returns the previous value. */
  write(tx: Tx | null, w: SettingWrite): Promise<{ old: unknown; version: number }>;
  /** Keep a change in the per-value history (PR-LDC-17, R1-D-82); a store without it keeps none. */
  appendChange?(tx: Tx | null, c: SettingChangeWrite): Promise<void>;
  /** The changes of one key at one scope, newest first. */
  history?(tx: Tx | null, q: SettingHistoryQuery): Promise<SettingHistoryPage>;
  /**
   * Erase a person's USER values and USER change history in a tenant (DPDP erasure, #110,
   * R1-D-95): the erasure is recorded first, then both are deleted. Other tiers are untouched.
   */
  eraseUser?(tx: Tx | null, e: SettingUserErasure): Promise<SettingUserErasureResult>;
  /** Effective-dated versions (config/0007; PR-FBX-15 part (2)); a store without them keeps none. */
  versions?: SettingVersionStore;
}

/** Tiers where several scopes apply to one read: units nest, and a person can hold several roles. */
export const PEER_TIERS: ReadonlySet<SettingTier> = new Set<SettingTier>(["UNIT", "ROLE"]);

/** A new version row; the store assigns the id and the creation time. */
export interface SettingVersionInsert {
  key: string;
  tier: SettingTier;
  scopeId: string | null;
  tenantId: string | null;
  value: unknown;
  effectiveFrom: Date | null;
  status: SettingVersionStatus;
  reason: string | null;
  createdBy: string;
  mcRequestId?: string | null;
  decidedAt?: Date | null;
  activatedAt?: Date | null;
  supersededAt?: Date | null;
  backfilled?: boolean;
  /** Backfill only: the id derived from the source row, so a rerun writes nothing twice. */
  id?: string;
  /** Backfill only: the source row's own time. */
  createdAt?: Date;
}

/** A lifecycle move; the store's trigger refuses any other change (config/0007). */
export interface SettingVersionPatch {
  status: SettingVersionStatus;
  effectiveFrom?: Date;
  mcRequestId?: string;
  decidedAt?: Date;
  activatedAt?: Date;
  supersededAt?: Date;
  supersededBy?: string;
}

export interface SettingVersionQuery extends SettingScopeRef {
  key: string;
  statuses?: readonly SettingVersionStatus[];
  limit: number;
  cursor?: string;
}

export interface OpenWorkQuery {
  tenantId: string;
  statuses: readonly SettingVersionStatus[];
  limit: number;
}

/** A version's metadata, never its value or reason. */
export interface OpenVersion {
  id: string;
  key: string;
  tier: SettingScopeRef["tier"];
  scopeId: string | null;
  status: SettingVersionStatus;
  effectiveFrom: string | null;
  createdBy: string;
  createdAt: string;
}

export interface SettingVersionPage {
  /** Newest first. */
  items: SettingVersion[];
  nextCursor: string | null;
}

/** What a scope held at an instant. */
export interface SettingAt {
  ref: SettingScopeRef;
  /** The value; null when the value at this scope was cleared. */
  value: unknown;
  /** The version in force, or null when read from the history kept before versions (config/0003). */
  versionId: string | null;
  /** When it took effect (ISO 8601). */
  effectiveFrom: string;
  approvalRequestId: string | null;
}

export interface SettingVersionStore {
  insert(tx: Tx | null, v: SettingVersionInsert): Promise<SettingVersion>;
  /** One version, locked for the rest of the transaction when `forUpdate`. */
  get(tx: Tx | null, id: string, forUpdate?: boolean): Promise<SettingVersion | null>;
  update(tx: Tx | null, id: string, patch: SettingVersionPatch): Promise<SettingVersion>;
  /** The ACTIVE version at a scope, locked. */
  active(tx: Tx | null, key: string, ref: SettingScopeRef): Promise<SettingVersion | null>;
  list(tx: Tx | null, q: SettingVersionQuery): Promise<SettingVersionPage>;
  /**
   * What each scope held at `asOf`: the version in force (the latest `effectiveFrom` at or before
   * it among SCHEDULED, ACTIVE and SUPERSEDED versions) for a scope with versions; for one without,
   * its change history (config/0003), then its stored value from its last update. A scope with
   * nothing at that instant is left out.
   */
  at(
    tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
    asOf: Date,
  ): Promise<SettingAt[]>;
  /**
   * Per scope, the latest SCHEDULED version already due at `now` (its activation has not run yet),
   * so a current read is right before the sweep or timer moves it.
   */
  scheduledDue(
    tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
    now: Date,
  ): Promise<SettingAt[]>;
  /**
   * Every SCHEDULED version due at `now`, not only the latest of its scope, latest first, in the tiers up to and
   * including `tier`, for the platform's own scopes and `tenantId`'s. Without it, switching off an `mcDeactivate` key always asks a checker.
   */
  dueWithin?(
    tx: Tx | null,
    key: string,
    tier: SettingTier,
    tenantId: string | null,
    now: Date,
  ): Promise<SettingAt[]>;
  /** SCHEDULED versions due at `now` that the transaction can see, earliest first. */
  due(tx: Tx | null, now: Date, limit: number): Promise<SettingVersion[]>;
  /** The versions an approval request carries. */
  byRequest(tx: Tx | null, requestId: string): Promise<SettingVersion[]>;
  /**
   * A tenant's versions in `statuses`, without their values, newest first, at most `limit`
   * (`SettingsService.attention`, R1-D-509). RLS scopes the tenant in PostgreSQL as well.
   */
  openWork(tx: Tx | null, q: OpenWorkQuery): Promise<OpenVersion[]>;
  /**
   * Seed one scope's versions from its stored value and change history when it has none (the
   * backfill, idempotent); returns the rows written. Locks the scope for the transaction.
   */
  seed(tx: Tx | null, key: string, ref: SettingScopeRef, actorId: string): Promise<number>;
  /**
   * Scopes with a stored value or history but no versions, up to `limit`: a tenant's own scopes
   * (`tenantOwned`), or the platform tiers' (PLATFORM, PLAN, BRAND) in a platform context.
   */
  unseeded(
    tx: Tx | null,
    limit: number,
    tenantOwned: boolean,
  ): Promise<Array<{ key: string; ref: SettingScopeRef }>>;
}

export interface SettingUserErasure {
  tenantId: string;
  userId: string;
  /** The product's erasure request id. */
  requestRef: string;
  actorId: string;
}

export interface SettingUserErasureResult {
  erasureId: string;
  /** USER values deleted. */
  values: number;
  /** USER change-history rows deleted. */
  changes: number;
  /** USER setting versions deleted (config/0007), when the store keeps versions. */
  versions?: number;
  /** UI preferences deleted (config/0008), when the store keeps them. */
  preferences?: number;
}

export class MemorySettingsStore implements SettingsStore {
  private readonly rows = new Map<string, StoredSetting>();
  private readonly updatedAt = new Map<string, string>();
  private readonly changes: (SettingChange & { seq: number })[] = [];
  readonly versions: MemorySettingVersions = new MemorySettingVersions(
    (key, ref) => {
      const id = this.id(key, ref.tier, ref.scopeId);
      const row = this.rows.get(id);
      return row ? { value: row.value, at: this.updatedAt.get(id)! } : null;
    },
    (key, ref) =>
      this.changes.filter((c) => c.key === key && c.tier === ref.tier && c.scopeId === ref.scopeId),
    () => {
      const out = new Map<string, { key: string; ref: SettingScopeRef }>();
      for (const r of this.rows.values())
        out.set(this.id(r.key, r.tier, r.scopeId), {
          key: r.key,
          ref: { tier: r.tier, scopeId: r.scopeId },
        });
      for (const c of this.changes)
        out.set(this.id(c.key, c.tier, c.scopeId), {
          key: c.key,
          ref: { tier: c.tier, scopeId: c.scopeId },
        });
      return [...out.values()];
    },
  );
  private id(key: string, tier: string, scopeId: string | null): string {
    return `${key}\u0000${tier}\u0000${scopeId ?? ""}`;
  }
  async read(
    _tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
  ): Promise<StoredSetting[]> {
    return refs
      .map((r) => this.rows.get(this.id(key, r.tier, r.scopeId)))
      .filter((r): r is StoredSetting => r !== undefined);
  }
  async outer(
    _tx: Tx | null,
    key: string,
    tier: SettingTier,
    tenantId: string | null,
  ): Promise<StoredSetting[]> {
    return [...this.rows.values()].filter(
      (r) =>
        r.key === key &&
        (tierRank(r.tier) < tierRank(tier) || (PEER_TIERS.has(tier) && r.tier === tier)) &&
        (!isTenantScopedTier(r.tier) ||
          (tenantId !== null && (r.tier !== "TENANT" || r.scopeId === tenantId))),
    );
  }
  async write(_tx: Tx | null, w: SettingWrite): Promise<{ old: unknown; version: number }> {
    const id = this.id(w.key, w.tier, w.scopeId);
    const prev = this.rows.get(id);
    const version = (prev?.version ?? 0) + 1;
    if (w.value === null) this.rows.delete(id);
    else {
      this.rows.set(id, { key: w.key, tier: w.tier, scopeId: w.scopeId, value: w.value, version });
      this.updatedAt.set(id, new Date().toISOString());
    }
    return { old: prev?.value ?? null, version };
  }
  async appendChange(_tx: Tx | null, c: SettingChangeWrite): Promise<void> {
    const { tenantId: _tenant, ...change } = c;
    const seq = this.changes.length + 1;
    this.changes.push({ ...change, id: newId("sch"), at: new Date().toISOString(), seq });
  }
  async history(_tx: Tx | null, q: SettingHistoryQuery): Promise<SettingHistoryPage> {
    const before = historyCursor(q.cursor) ?? Number.MAX_SAFE_INTEGER;
    const hits = this.changes
      .filter(
        (c) => c.key === q.key && c.tier === q.tier && c.scopeId === q.scopeId && c.seq < before,
      )
      .reverse();
    const page = hits.slice(0, q.limit);
    const more = hits.length > q.limit;
    return {
      items: page.map(({ seq: _seq, ...c }) => c),
      nextCursor: more ? String(page.at(-1)!.seq) : null,
    };
  }
  async eraseUser(_tx: Tx | null, e: SettingUserErasure): Promise<SettingUserErasureResult> {
    let values = 0;
    for (const [id, r] of this.rows)
      if (r.tier === "USER" && r.scopeId === e.userId) {
        this.rows.delete(id);
        values++;
      }
    let changes = 0;
    for (let i = this.changes.length - 1; i >= 0; i--)
      if (this.changes[i]!.tier === "USER" && this.changes[i]!.scopeId === e.userId) {
        this.changes.splice(i, 1);
        changes++;
      }
    const versions = this.versions.eraseUser(e.userId);
    return { erasureId: newId("ser"), values, changes, versions };
  }
}

type MemoryVersion = SettingVersion & { seq: number; tenantId: string | null };
const IN_FORCE: readonly SettingVersionStatus[] = ["SCHEDULED", "ACTIVE", "SUPERSEDED"];
const TRANSITIONS: Readonly<Record<SettingVersionStatus, readonly SettingVersionStatus[]>> = {
  DRAFT: ["PENDING_APPROVAL", "SCHEDULED", "ACTIVE", "WITHDRAWN"],
  PENDING_APPROVAL: ["SCHEDULED", "ACTIVE", "REJECTED", "WITHDRAWN"],
  SCHEDULED: ["ACTIVE", "SUPERSEDED", "WITHDRAWN"],
  ACTIVE: ["SUPERSEDED"],
  SUPERSEDED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

/** The lifecycle moves config/0007's trigger allows, for stores without it. */
export function versionTransitionAllowed(
  from: SettingVersionStatus,
  to: SettingVersionStatus,
): boolean {
  return TRANSITIONS[from].includes(to);
}

const sameScope = (v: SettingVersion, key: string, ref: SettingScopeRef) =>
  v.key === key && v.tier === ref.tier && v.scopeId === ref.scopeId;

/** In-memory versions for unit tests, with config/0007's rules. */
export class MemorySettingVersions implements SettingVersionStore {
  private readonly rows: MemoryVersion[] = [];
  constructor(
    private readonly valueOf: (
      key: string,
      ref: SettingScopeRef,
    ) => { value: unknown; at: string } | null,
    private readonly changesOf: (key: string, ref: SettingScopeRef) => readonly SettingChange[],
    private readonly scopes: () => Array<{ key: string; ref: SettingScopeRef }>,
  ) {}

  async insert(_tx: Tx | null, v: SettingVersionInsert): Promise<SettingVersion> {
    const id = v.id ?? newId("stv");
    if (this.rows.some((r) => r.id === id)) throw new Error(`duplicate version ${id}`);
    const row: MemoryVersion = {
      id,
      key: v.key,
      tier: v.tier,
      scopeId: v.scopeId,
      value: v.value ?? null,
      effectiveFrom: v.effectiveFrom?.toISOString() ?? null,
      status: v.status,
      reason: v.reason,
      approvalRequestId: v.mcRequestId ?? null,
      createdBy: v.createdBy,
      createdAt: (v.createdAt ?? new Date()).toISOString(),
      decidedAt: v.decidedAt?.toISOString() ?? null,
      activatedAt: v.activatedAt?.toISOString() ?? null,
      supersededAt: v.supersededAt?.toISOString() ?? null,
      supersededBy: null,
      backfilled: v.backfilled ?? false,
      seq: this.rows.length + 1,
      tenantId: v.tenantId,
    };
    this.assertUnique(row);
    this.rows.push(row);
    return strip(row);
  }

  async get(_tx: Tx | null, id: string): Promise<SettingVersion | null> {
    const r = this.rows.find((x) => x.id === id);
    return r ? strip(r) : null;
  }

  async update(_tx: Tx | null, id: string, p: SettingVersionPatch): Promise<SettingVersion> {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new Error(`no version ${id}`);
    if (p.status !== r.status && !versionTransitionAllowed(r.status, p.status))
      throw new Error(`setting_version ${id} cannot move from ${r.status} to ${p.status}`);
    if (p.effectiveFrom && r.effectiveFrom && p.effectiveFrom.toISOString() !== r.effectiveFrom)
      throw new Error(`setting_version ${id} keeps its effective_from`);
    const next: MemoryVersion = {
      ...r,
      status: p.status,
      effectiveFrom: p.effectiveFrom?.toISOString() ?? r.effectiveFrom,
      approvalRequestId: p.mcRequestId ?? r.approvalRequestId,
      decidedAt: p.decidedAt?.toISOString() ?? r.decidedAt,
      activatedAt: p.activatedAt?.toISOString() ?? r.activatedAt,
      supersededAt: p.supersededAt?.toISOString() ?? r.supersededAt,
      supersededBy: p.supersededBy ?? r.supersededBy,
    };
    this.assertUnique(next);
    Object.assign(r, next);
    return strip(r);
  }

  async active(_tx: Tx | null, key: string, ref: SettingScopeRef): Promise<SettingVersion | null> {
    const r = this.rows.find((x) => sameScope(x, key, ref) && x.status === "ACTIVE");
    return r ? strip(r) : null;
  }

  async list(_tx: Tx | null, q: SettingVersionQuery): Promise<SettingVersionPage> {
    const before = historyCursor(q.cursor) ?? Number.MAX_SAFE_INTEGER;
    const hits = this.rows
      .filter(
        (r) =>
          sameScope(r, q.key, q) &&
          r.seq < before &&
          (!q.statuses || q.statuses.includes(r.status)),
      )
      .reverse();
    const page = hits.slice(0, q.limit);
    return {
      items: page.map(strip),
      nextCursor: hits.length > q.limit ? String(page.at(-1)!.seq) : null,
    };
  }

  async at(
    _tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
    asOf: Date,
  ): Promise<SettingAt[]> {
    const out: SettingAt[] = [];
    const t = asOf.getTime();
    for (const ref of refs) {
      const mine = this.rows.filter((r) => sameScope(r, key, ref));
      if (mine.length) {
        const v = mine
          .filter((r) => IN_FORCE.includes(r.status) && Date.parse(r.effectiveFrom!) <= t)
          .sort(
            (a, b) => Date.parse(b.effectiveFrom!) - Date.parse(a.effectiveFrom!) || b.seq - a.seq,
          )[0];
        if (v)
          out.push({
            ref,
            value: v.value,
            versionId: v.id,
            effectiveFrom: v.effectiveFrom!,
            approvalRequestId: v.approvalRequestId,
          });
        continue;
      }
      const ch = this.changesOf(key, ref);
      if (ch.length) {
        const c = ch.filter((x) => Date.parse(x.at) <= t).at(-1);
        if (c)
          out.push({
            ref,
            value: c.new,
            versionId: null,
            effectiveFrom: c.at,
            approvalRequestId: c.approvalRequestId,
          });
        continue;
      }
      const s = this.valueOf(key, ref);
      if (s && Date.parse(s.at) <= t)
        out.push({
          ref,
          value: s.value,
          versionId: null,
          effectiveFrom: s.at,
          approvalRequestId: null,
        });
    }
    return out;
  }

  async scheduledDue(
    _tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
    now: Date,
  ): Promise<SettingAt[]> {
    const out: SettingAt[] = [];
    for (const ref of refs) {
      const v = this.rows
        .filter(
          (r) =>
            sameScope(r, key, ref) &&
            r.status === "SCHEDULED" &&
            Date.parse(r.effectiveFrom!) <= now.getTime(),
        )
        .sort(
          (a, b) => Date.parse(b.effectiveFrom!) - Date.parse(a.effectiveFrom!) || b.seq - a.seq,
        )[0];
      if (v)
        out.push({
          ref,
          value: v.value,
          versionId: v.id,
          effectiveFrom: v.effectiveFrom!,
          approvalRequestId: v.approvalRequestId,
        });
    }
    return out;
  }

  async dueWithin(
    _tx: Tx | null,
    key: string,
    tier: SettingTier,
    tenantId: string | null,
    now: Date,
  ): Promise<SettingAt[]> {
    return this.rows
      .filter(
        (r) =>
          r.key === key &&
          r.status === "SCHEDULED" &&
          Date.parse(r.effectiveFrom!) <= now.getTime() &&
          tierRank(r.tier) <= tierRank(tier) &&
          (r.tenantId === null || r.tenantId === tenantId),
      )
      .sort((a, b) => Date.parse(b.effectiveFrom!) - Date.parse(a.effectiveFrom!) || b.seq - a.seq)
      .map((r) => ({
        ref: { tier: r.tier, scopeId: r.scopeId },
        value: r.value,
        versionId: r.id,
        effectiveFrom: r.effectiveFrom!,
        approvalRequestId: r.approvalRequestId,
      }));
  }

  async due(_tx: Tx | null, now: Date, limit: number): Promise<SettingVersion[]> {
    return this.rows
      .filter((r) => r.status === "SCHEDULED" && Date.parse(r.effectiveFrom!) <= now.getTime())
      .sort((a, b) => Date.parse(a.effectiveFrom!) - Date.parse(b.effectiveFrom!) || a.seq - b.seq)
      .slice(0, limit)
      .map(strip);
  }

  async byRequest(_tx: Tx | null, requestId: string): Promise<SettingVersion[]> {
    return this.rows.filter((r) => r.approvalRequestId === requestId).map(strip);
  }

  async openWork(_tx: Tx | null, q: OpenWorkQuery): Promise<OpenVersion[]> {
    return this.rows
      .filter((r) => r.tenantId === q.tenantId && q.statuses.includes(r.status))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.seq - a.seq)
      .slice(0, q.limit)
      .map(meta);
  }

  async seed(_tx: Tx | null, key: string, ref: SettingScopeRef, actorId: string): Promise<number> {
    if (this.rows.some((r) => sameScope(r, key, ref))) return 0;
    const rows = seedRows(this.changesOf(key, ref), this.valueOf(key, ref));
    for (const r of rows)
      await this.insert(null, {
        ...r,
        key,
        tier: ref.tier,
        scopeId: ref.scopeId,
        tenantId: null,
        createdBy: actorId,
      });
    return rows.length;
  }

  async unseeded(
    _tx: Tx | null,
    limit: number,
    tenantOwned: boolean,
  ): Promise<Array<{ key: string; ref: SettingScopeRef }>> {
    const owned = (t: SettingTier) => isTenantScopedTier(t);
    return this.scopes()
      .filter((s) => owned(s.ref.tier) === tenantOwned)
      .filter((s) => !this.rows.some((r) => sameScope(r, s.key, s.ref)))
      .slice(0, limit);
  }

  /** Erasure of a person's USER versions (config/0004's rule). */
  eraseUser(userId: string): number {
    let n = 0;
    for (let i = this.rows.length - 1; i >= 0; i--)
      if (this.rows[i]!.tier === "USER" && this.rows[i]!.scopeId === userId) {
        this.rows.splice(i, 1);
        n++;
      }
    return n;
  }

  private assertUnique(v: MemoryVersion): void {
    for (const r of this.rows) {
      if (r.id === v.id || !sameScope(r, v.key, v)) continue;
      if (v.status === "ACTIVE" && r.status === "ACTIVE")
        throw new Error("setting_version_active_uq: one ACTIVE version per scope");
      const pend = (s: SettingVersionStatus) => s === "PENDING_APPROVAL" || s === "SCHEDULED";
      if (
        pend(v.status) &&
        pend(r.status) &&
        v.effectiveFrom !== null &&
        r.effectiveFrom === v.effectiveFrom
      )
        throw new Error("setting_version_pending_uq: one pending version per scope and instant");
    }
  }
}

const toSettingAt = (x: {
  tier: SettingTier;
  scope_id: string | null;
  value: unknown;
  id: string;
  effective_from: Date;
  mc_request_id: string | null;
}): SettingAt => ({
  ref: { tier: x.tier, scopeId: x.scope_id },
  value: x.value ?? null,
  versionId: x.id,
  effectiveFrom: x.effective_from.toISOString(),
  approvalRequestId: x.mc_request_id,
});

const strip = ({ seq: _seq, tenantId: _tenant, ...v }: MemoryVersion): SettingVersion => ({ ...v });
const meta = (v: SettingVersion & { seq?: number }): OpenVersion => ({
  id: v.id,
  key: v.key,
  tier: v.tier,
  scopeId: v.scopeId,
  status: v.status,
  effectiveFrom: v.effectiveFrom,
  createdBy: v.createdBy,
  createdAt: v.createdAt,
});

/**
 * The versions a scope's history becomes (the backfill): each change but the last SUPERSEDED from
 * its time to the next one's, the last (or the stored value, when it has no history) ACTIVE.
 */
export function seedRows(
  changes: readonly Pick<SettingChange, "id" | "at" | "new" | "approvalRequestId">[],
  stored: { value: unknown; at: string; id?: string } | null,
): Array<Omit<SettingVersionInsert, "key" | "tier" | "scopeId" | "tenantId" | "createdBy">> {
  const out: Array<
    Omit<SettingVersionInsert, "key" | "tier" | "scopeId" | "tenantId" | "createdBy">
  > = [];
  const ordered = [...changes];
  const last = ordered.length - 1;
  ordered.forEach((c, i) => {
    const at = new Date(c.at);
    const next = i < last ? new Date(ordered[i + 1]!.at) : null;
    const id = `stv_${c.id.slice(4)}`;
    if (next) {
      out.push({
        id,
        value: c.new,
        effectiveFrom: at,
        status: "SUPERSEDED",
        reason: null,
        mcRequestId: c.approvalRequestId,
        createdAt: at,
        decidedAt: at,
        activatedAt: at,
        supersededAt: next.getTime() < at.getTime() ? at : next,
        backfilled: true,
      });
    } else if (stored === null || c.new === null) {
      out.push({
        id,
        value: c.new,
        effectiveFrom: at,
        status: "ACTIVE",
        reason: null,
        mcRequestId: c.approvalRequestId,
        createdAt: at,
        decidedAt: at,
        activatedAt: at,
        backfilled: true,
      });
    }
  });
  const hasActive = out.some((r) => r.status === "ACTIVE");
  if (!hasActive && stored !== null) {
    const lastChange = ordered.at(-1);
    const at = lastChange ? new Date(lastChange.at) : new Date(stored.at);
    out.push({
      ...(stored.id
        ? { id: `stv_${stored.id.slice(4)}` }
        : lastChange
          ? { id: `stv_${lastChange.id.slice(4)}` }
          : {}),
      value: stored.value,
      effectiveFrom: at,
      status: "ACTIVE",
      reason: null,
      mcRequestId: lastChange?.approvalRequestId ?? null,
      createdAt: at,
      decidedAt: at,
      activatedAt: at,
      backfilled: true,
    });
  }
  return out;
}

/** Store on table config.setting_value (migrations/0001_config.sql). */
export class PgSettingsStore implements SettingsStore {
  readonly versions: PgSettingVersions = new PgSettingVersions();

  async read(
    tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
  ): Promise<StoredSetting[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    if (refs.length === 0) return [];
    const tiers = refs.map((r) => r.tier);
    const scopes = refs.map((r) => r.scopeId ?? "");
    const res = await tx.query<{
      key: string;
      tier: SettingTier;
      scope_id: string | null;
      value: unknown;
      version: number;
    }>(
      `select key, tier, scope_id, value, version
         from config.setting_value
        where key = $1
          and (tier, coalesce(scope_id, '')) in (select * from unnest($2::text[], $3::text[]))`,
      [key, tiers, scopes],
    );
    return res.rows.map((r) => ({
      key: r.key,
      tier: r.tier,
      scopeId: r.scope_id,
      value: r.value,
      version: r.version,
    }));
  }

  async outer(
    tx: Tx | null,
    key: string,
    tier: SettingTier,
    tenantId: string | null,
  ): Promise<StoredSetting[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const res = await tx.query<StoredSetting>(
      `select key, tier, scope_id as "scopeId", value, version
         from config.setting_value
        where key = $1 and tier = any($2::text[]) and (tenant_id is null or tenant_id = $3)`,
      [key, SETTING_TIERS.slice(0, tierRank(tier) + (PEER_TIERS.has(tier) ? 1 : 0)), tenantId],
    );
    return [...res.rows];
  }

  async write(tx: Tx | null, w: SettingWrite): Promise<{ old: unknown; version: number }> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const prev = await tx.query<{ value: unknown; version: number }>(
      `select value, version from config.setting_value
        where key = $1 and tier = $2 and scope_id is not distinct from $3
        for update`,
      [w.key, w.tier, w.scopeId],
    );
    const old = prev.rows[0]?.value ?? null;
    const version = (prev.rows[0]?.version ?? 0) + 1;
    if (w.value === null) {
      await tx.query(
        `delete from config.setting_value where key = $1 and tier = $2 and scope_id is not distinct from $3`,
        [w.key, w.tier, w.scopeId],
      );
    } else {
      await tx.query(
        `insert into config.setting_value (id, key, tier, scope_id, tenant_id, value, version, updated_by)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
         on conflict (key, tier, scope_id) do update
           set value = excluded.value, version = excluded.version, updated_by = excluded.updated_by, updated_at = now()`,
        [
          newId("set"),
          w.key,
          w.tier,
          w.scopeId,
          w.tenantId,
          JSON.stringify(w.value),
          version,
          w.actorId,
        ],
      );
    }
    return { old, version };
  }

  /** Into config.setting_change (migrations/0003), insert-only under forced RLS. */
  async appendChange(tx: Tx | null, c: SettingChangeWrite): Promise<void> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    await tx.query(
      `insert into config.setting_change
         (id, ledger_id, key, tier, scope_id, tenant_id, old_value, new_value, version, actor_id,
          mc_request_id)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11)`,
      [
        newId("sch"),
        c.ledgerId,
        c.key,
        c.tier,
        c.scopeId,
        c.tenantId,
        c.old === null || c.old === undefined ? null : JSON.stringify(c.old),
        c.new === null || c.new === undefined ? null : JSON.stringify(c.new),
        c.version,
        c.actorId,
        c.approvalRequestId,
      ],
    );
  }

  async history(tx: Tx | null, q: SettingHistoryQuery): Promise<SettingHistoryPage> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const before = historyCursor(q.cursor);
    const r = await tx.query<{
      seq: string;
      id: string;
      ledger_id: string;
      key: string;
      tier: SettingTier;
      scope_id: string | null;
      actor_id: string;
      changed_at: Date;
      old_value: unknown;
      new_value: unknown;
      version: number;
      mc_request_id: string | null;
    }>(
      `select seq::text as seq, id, ledger_id, key, tier, scope_id, actor_id, changed_at, old_value,
              new_value, version, mc_request_id
         from config.setting_change
        where key = $1 and tier = $2 and scope_id is not distinct from $3
          and ($4::bigint is null or seq < $4::bigint)
        order by seq desc
        limit $5`,
      [q.key, q.tier, q.scopeId, before ?? null, q.limit + 1],
    );
    const page = r.rows.slice(0, q.limit);
    return {
      items: page.map((c) => ({
        id: c.id,
        ledgerId: c.ledger_id,
        key: c.key,
        tier: c.tier,
        scopeId: c.scope_id,
        actorId: c.actor_id,
        at: c.changed_at.toISOString(),
        old: c.old_value ?? null,
        new: c.new_value ?? null,
        version: c.version,
        approvalRequestId: c.mc_request_id,
      })),
      nextCursor: r.rows.length > q.limit ? page.at(-1)!.seq : null,
    };
  }

  /**
   * DPDP erasure of one person's USER settings (config/0004): the `setting_erasure` row first, which
   * the history's only delete policy requires, then the values and the history; counts recorded.
   */
  async eraseUser(tx: Tx | null, e: SettingUserErasure): Promise<SettingUserErasureResult> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const n = await tx.query<{ values: number; changes: number }>(
      `select (select count(*)::int from config.setting_value
                where tier = 'USER' and scope_id = $1 and tenant_id = $2) as values,
              (select count(*)::int from config.setting_change
                where tier = 'USER' and scope_id = $1 and tenant_id = $2) as changes`,
      [e.userId, e.tenantId],
    );
    const values = n.rows[0]!.values;
    const changes = n.rows[0]!.changes;
    const erasureId = newId("ser");
    await tx.query(
      `insert into config.setting_erasure
         (id, tenant_id, user_id, request_ref, value_rows, change_rows, erased_by)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [erasureId, e.tenantId, e.userId, e.requestRef, values, changes, e.actorId],
    );
    const v = await tx.query(
      `delete from config.setting_value where tier = 'USER' and scope_id = $1 and tenant_id = $2`,
      [e.userId, e.tenantId],
    );
    const c = await tx.query(
      `delete from config.setting_change where tier = 'USER' and scope_id = $1 and tenant_id = $2`,
      [e.userId, e.tenantId],
    );
    // A change written between the count and the delete fails the erasure; the caller retries.
    if ((v.rowCount ?? 0) !== values || (c.rowCount ?? 0) !== changes)
      throw new Error(`erasure of ${e.userId}'s settings deleted a different number of rows`);
    const sv = await tx.query(
      `delete from config.setting_version where tier = 'USER' and scope_id = $1 and tenant_id = $2`,
      [e.userId, e.tenantId],
    );
    // The person's UI preferences (config/0008) go with their USER settings (R1-D-512).
    const up = await tx.query(
      `delete from config.ui_preference where user_id = $1 and tenant_id = $2`,
      [e.userId, e.tenantId],
    );
    return {
      erasureId,
      values,
      changes,
      versions: sv.rowCount ?? 0,
      preferences: up.rowCount ?? 0,
    };
  }
}

interface VersionRow {
  seq: string;
  id: string;
  key: string;
  tier: SettingTier;
  scope_id: string | null;
  value: unknown;
  effective_from: Date | null;
  status: SettingVersionStatus;
  reason: string | null;
  mc_request_id: string | null;
  created_by: string;
  created_at: Date;
  decided_at: Date | null;
  activated_at: Date | null;
  superseded_at: Date | null;
  superseded_by: string | null;
  backfilled: boolean;
}
const VERSION_COLUMNS = `seq::text as seq, id, key, tier, scope_id, value, effective_from, status, reason,
  mc_request_id, created_by, created_at, decided_at, activated_at, superseded_at, superseded_by, backfilled`;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const toVersion = (r: VersionRow): SettingVersion => ({
  id: r.id,
  key: r.key,
  tier: r.tier,
  scopeId: r.scope_id,
  value: r.value ?? null,
  effectiveFrom: iso(r.effective_from),
  status: r.status,
  reason: r.reason,
  approvalRequestId: r.mc_request_id,
  createdBy: r.created_by,
  createdAt: r.created_at.toISOString(),
  decidedAt: iso(r.decided_at),
  activatedAt: iso(r.activated_at),
  supersededAt: iso(r.superseded_at),
  supersededBy: r.superseded_by,
  backfilled: r.backfilled,
});
const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v));
const tenantOfRef = (tx: Tx, ref: SettingScopeRef): string | null =>
  isTenantScopedTier(ref.tier) ? tx.ctx.tenantId : null;

/** Versions on config.setting_version (migrations/0007), under forced RLS and its trigger. */
export class PgSettingVersions implements SettingVersionStore {
  async insert(tx: Tx | null, v: SettingVersionInsert): Promise<SettingVersion> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<VersionRow>(
      `insert into config.setting_version
         (id, key, tier, scope_id, tenant_id, value, effective_from, status, reason, mc_request_id,
          created_by, created_at, decided_at, activated_at, superseded_at, backfilled)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, coalesce($12, now()), $13, $14,
               $15, $16)
       returning ${VERSION_COLUMNS}`,
      [
        v.id ?? newId("stv"),
        v.key,
        v.tier,
        v.scopeId,
        v.tenantId,
        json(v.value),
        v.effectiveFrom,
        v.status,
        v.reason,
        v.mcRequestId ?? null,
        v.createdBy,
        v.createdAt ?? null,
        v.decidedAt ?? null,
        v.activatedAt ?? null,
        v.supersededAt ?? null,
        v.backfilled ?? false,
      ],
    );
    return toVersion(r.rows[0]!);
  }

  async get(tx: Tx | null, id: string, forUpdate = false): Promise<SettingVersion | null> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<VersionRow>(
      `select ${VERSION_COLUMNS} from config.setting_version where id = $1${forUpdate ? " for update" : ""}`,
      [id],
    );
    return r.rows[0] ? toVersion(r.rows[0]) : null;
  }

  async update(tx: Tx | null, id: string, p: SettingVersionPatch): Promise<SettingVersion> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<VersionRow>(
      `update config.setting_version
          set status = $2,
              effective_from = coalesce($3, effective_from),
              mc_request_id = coalesce($4, mc_request_id),
              decided_at = coalesce($5, decided_at),
              activated_at = coalesce($6, activated_at),
              superseded_at = coalesce($7, superseded_at),
              superseded_by = coalesce($8, superseded_by)
        where id = $1
        returning ${VERSION_COLUMNS}`,
      [
        id,
        p.status,
        p.effectiveFrom ?? null,
        p.mcRequestId ?? null,
        p.decidedAt ?? null,
        p.activatedAt ?? null,
        p.supersededAt ?? null,
        p.supersededBy ?? null,
      ],
    );
    if (!r.rows[0]) throw new Error(`no version ${id}`);
    return toVersion(r.rows[0]);
  }

  async active(tx: Tx | null, key: string, ref: SettingScopeRef): Promise<SettingVersion | null> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<VersionRow>(
      `select ${VERSION_COLUMNS} from config.setting_version
        where key = $1 and tier = $2 and scope_id is not distinct from $3 and status = 'ACTIVE'
        for update`,
      [key, ref.tier, ref.scopeId],
    );
    return r.rows[0] ? toVersion(r.rows[0]) : null;
  }

  async list(tx: Tx | null, q: SettingVersionQuery): Promise<SettingVersionPage> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const before = historyCursor(q.cursor);
    const r = await tx.query<VersionRow>(
      `select ${VERSION_COLUMNS} from config.setting_version
        where key = $1 and tier = $2 and scope_id is not distinct from $3
          and ($4::text[] is null or status = any($4::text[]))
          and ($5::bigint is null or seq < $5::bigint)
        order by seq desc
        limit $6`,
      [q.key, q.tier, q.scopeId, q.statuses ? [...q.statuses] : null, before ?? null, q.limit + 1],
    );
    const page = r.rows.slice(0, q.limit);
    return {
      items: page.map(toVersion),
      nextCursor: r.rows.length > q.limit ? page.at(-1)!.seq : null,
    };
  }

  async at(
    tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
    asOf: Date,
  ): Promise<SettingAt[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    if (refs.length === 0) return [];
    // One row per scope: its version in force when it has versions, else its latest change at or
    // before the instant (config/0003), else its stored value when updated at or before it.
    const r = await tx.query<{
      tier: SettingTier;
      scope: string;
      value: unknown;
      version_id: string | null;
      effective_from: Date;
      mc_request_id: string | null;
    }>(
      `with refs(tier, scope) as (select * from unnest($2::text[], $3::text[])),
       has_v as (
         select distinct v.tier, coalesce(v.scope_id, '') as scope
           from config.setting_version v join refs r on r.tier = v.tier and r.scope = coalesce(v.scope_id, '')
          where v.key = $1),
       v as (
         select distinct on (v.tier, coalesce(v.scope_id, ''))
                v.tier, coalesce(v.scope_id, '') as scope, v.value, v.id as version_id,
                v.effective_from, v.mc_request_id
           from config.setting_version v join refs r on r.tier = v.tier and r.scope = coalesce(v.scope_id, '')
          where v.key = $1 and v.status in ('SCHEDULED', 'ACTIVE', 'SUPERSEDED') and v.effective_from <= $4
          order by v.tier, coalesce(v.scope_id, ''), v.effective_from desc, v.seq desc),
       has_c as (
         select distinct c.tier, coalesce(c.scope_id, '') as scope
           from config.setting_change c join refs r on r.tier = c.tier and r.scope = coalesce(c.scope_id, '')
          where c.key = $1),
       c as (
         select distinct on (c.tier, coalesce(c.scope_id, ''))
                c.tier, coalesce(c.scope_id, '') as scope, c.new_value as value, null::text as version_id,
                c.changed_at as effective_from, c.mc_request_id
           from config.setting_change c join refs r on r.tier = c.tier and r.scope = coalesce(c.scope_id, '')
          where c.key = $1 and c.changed_at <= $4
          order by c.tier, coalesce(c.scope_id, ''), c.seq desc),
       s as (
         select s.tier, coalesce(s.scope_id, '') as scope, s.value, null::text as version_id,
                s.updated_at as effective_from, null::text as mc_request_id
           from config.setting_value s join refs r on r.tier = s.tier and r.scope = coalesce(s.scope_id, '')
          where s.key = $1 and s.updated_at <= $4)
       select * from v
       union all
       select * from c where (tier, scope) not in (select tier, scope from has_v)
       union all
       select * from s where (tier, scope) not in (select tier, scope from has_v)
                         and (tier, scope) not in (select tier, scope from has_c)`,
      [key, refs.map((x) => x.tier), refs.map((x) => x.scopeId ?? ""), asOf],
    );
    return r.rows.map((x) => ({
      ref: { tier: x.tier, scopeId: x.scope === "" && x.tier === "PLATFORM" ? null : x.scope },
      value: x.value ?? null,
      versionId: x.version_id,
      effectiveFrom: x.effective_from.toISOString(),
      approvalRequestId: x.mc_request_id,
    }));
  }

  async dueWithin(
    tx: Tx | null,
    key: string,
    tier: SettingTier,
    tenantId: string | null,
    now: Date,
  ): Promise<SettingAt[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<{
      tier: SettingTier;
      scope_id: string | null;
      value: unknown;
      id: string;
      effective_from: Date;
      mc_request_id: string | null;
    }>(
      `select tier, scope_id, value, id, effective_from, mc_request_id
         from config.setting_version
        where key = $1 and status = 'SCHEDULED' and effective_from <= $2 and tier = any($3::text[])
          and (tenant_id is null or tenant_id = $4)
        order by effective_from desc, seq desc`,
      [key, now, SETTING_TIERS.slice(0, tierRank(tier) + 1), tenantId],
    );
    return r.rows.map(toSettingAt);
  }

  async scheduledDue(
    tx: Tx | null,
    key: string,
    refs: readonly SettingScopeRef[],
    now: Date,
  ): Promise<SettingAt[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    if (refs.length === 0) return [];
    const r = await tx.query<{
      tier: SettingTier;
      scope_id: string | null;
      value: unknown;
      id: string;
      effective_from: Date;
      mc_request_id: string | null;
    }>(
      `select distinct on (tier, coalesce(scope_id, ''))
              tier, scope_id, value, id, effective_from, mc_request_id
         from config.setting_version
        where key = $1 and status = 'SCHEDULED' and effective_from <= $4
          and (tier, coalesce(scope_id, '')) in (select * from unnest($2::text[], $3::text[]))
        order by tier, coalesce(scope_id, ''), effective_from desc, seq desc`,
      [key, refs.map((x) => x.tier), refs.map((x) => x.scopeId ?? ""), now],
    );
    return r.rows.map(toSettingAt);
  }

  async due(tx: Tx | null, now: Date, limit: number): Promise<SettingVersion[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<VersionRow>(
      `select ${VERSION_COLUMNS} from config.setting_version
        where status = 'SCHEDULED' and effective_from <= $1
        order by effective_from, seq
        limit $2`,
      [now, limit],
    );
    return r.rows.map(toVersion);
  }

  async openWork(tx: Tx | null, q: OpenWorkQuery): Promise<OpenVersion[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<{
      id: string;
      key: string;
      tier: SettingScopeRef["tier"];
      scope_id: string | null;
      status: SettingVersionStatus;
      effective_from: Date | null;
      created_by: string;
      created_at: Date;
    }>(
      `select id, key, tier, scope_id, status, effective_from, created_by, created_at
         from config.setting_version
        where tenant_id = $1 and status = any($2::text[])
        order by created_at desc, seq desc
        limit $3`,
      [q.tenantId, [...q.statuses], q.limit],
    );
    return r.rows.map((x) => ({
      id: x.id,
      key: x.key,
      tier: x.tier,
      scopeId: x.scope_id,
      status: x.status,
      effectiveFrom: iso(x.effective_from),
      createdBy: x.created_by,
      createdAt: x.created_at.toISOString(),
    }));
  }

  async byRequest(tx: Tx | null, requestId: string): Promise<SettingVersion[]> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<VersionRow>(
      `select ${VERSION_COLUMNS} from config.setting_version where mc_request_id = $1 order by seq`,
      [requestId],
    );
    return r.rows.map(toVersion);
  }

  async seed(tx: Tx | null, key: string, ref: SettingScopeRef, actorId: string): Promise<number> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    // One seeder per scope at a time; a second finds the rows the first wrote.
    await tx.query("select pg_advisory_xact_lock(hashtext('config.setting_version:' || $1))", [
      `${key}|${ref.tier}|${ref.scopeId ?? ""}`,
    ]);
    const has = await tx.query(
      `select 1 from config.setting_version
        where key = $1 and tier = $2 and scope_id is not distinct from $3 limit 1`,
      [key, ref.tier, ref.scopeId],
    );
    if (has.rows.length) return 0;
    const ch = await tx.query<{
      id: string;
      changed_at: Date;
      new_value: unknown;
      mc_request_id: string | null;
    }>(
      `select id, changed_at, new_value, mc_request_id from config.setting_change
        where key = $1 and tier = $2 and scope_id is not distinct from $3 order by seq`,
      [key, ref.tier, ref.scopeId],
    );
    const st = await tx.query<{ id: string; value: unknown; updated_at: Date }>(
      `select id, value, updated_at from config.setting_value
        where key = $1 and tier = $2 and scope_id is not distinct from $3`,
      [key, ref.tier, ref.scopeId],
    );
    const stored = st.rows[0]
      ? { id: st.rows[0].id, value: st.rows[0].value, at: st.rows[0].updated_at.toISOString() }
      : null;
    const rows = seedRows(
      ch.rows.map((c) => ({
        id: c.id,
        at: c.changed_at.toISOString(),
        new: c.new_value ?? null,
        approvalRequestId: c.mc_request_id,
      })),
      stored,
    );
    const tenantId = tenantOfRef(tx, ref);
    for (const r of rows)
      await this.insert(tx, {
        ...r,
        key,
        tier: ref.tier,
        scopeId: ref.scopeId,
        tenantId,
        createdBy: actorId,
      });
    return rows.length;
  }

  async unseeded(
    tx: Tx | null,
    limit: number,
    tenantOwned: boolean,
  ): Promise<Array<{ key: string; ref: SettingScopeRef }>> {
    if (!tx) throw new Error("PgSettingsStore needs a transaction");
    const r = await tx.query<{ key: string; tier: SettingTier; scope_id: string | null }>(
      `select key, tier, scope_id from (
         select key, tier, scope_id, tenant_id from config.setting_value
         union
         select key, tier, scope_id, tenant_id from config.setting_change) s
        where (s.tenant_id is not null) = $2
          and not exists (
          select 1 from config.setting_version v
           where v.key = s.key and v.tier = s.tier and v.scope_id is not distinct from s.scope_id)
        order by key, tier, scope_id
        limit $1`,
      [limit, tenantOwned],
    );
    return r.rows.map((x) => ({ key: x.key, ref: { tier: x.tier, scopeId: x.scope_id } }));
  }
}
