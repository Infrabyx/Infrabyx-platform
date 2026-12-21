// Per-user UI preferences (PR-FBX-15 plan §6.3, owner question #311; R1-D-512). A page keeps one
// person's own choices for a surface (`fbx.settings.home`: pinned, hidden and ordered sections)
// without a settings key registered for each. Values are small JSON, at most 4 KiB, and a value
// holding a protected identifier is refused as the saved views' filters are (IPB-07-17), so the store
// stays INTERNAL. Every change goes through the mutation kernel and writes the ledger with digests
// only (`config/0008`, forced RLS: a row is its owner's alone). A person's rows are deleted with
// their USER settings on a DPDP erasure (`SettingsService.eraseUser`).
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import { searchRefusal } from "@infrabyx/contracts/search-refusal";
import { canonicalDigest } from "@infrabyx/crypto";

export const UI_PREFERENCE_ACTION = "ux.preference.set";
/** The stored JSON of one value, in bytes. */
export const UI_PREFERENCE_MAX_BYTES = 4096;
/** Keys one person may keep for one surface. */
export const UI_PREFERENCE_MAX_KEYS = 50;
const MAX_DEPTH = 4;

const SURFACE = /^[a-z0-9][a-z0-9_.-]{0,99}$/;
const KEY = /^[A-Za-z0-9_.-]{1,64}$/;

/** A preference value: JSON of strings, finite numbers, booleans, null, arrays and plain objects. */
export type UiPreferenceValue =
  | string
  | number
  | boolean
  | null
  | readonly UiPreferenceValue[]
  | { readonly [k: string]: UiPreferenceValue };

export interface UiPreferencesOptions {
  kernel: MutationKernel;
  audit: AuditSink;
}

export class UiPreferences {
  constructor(private readonly o: UiPreferencesOptions) {}

  /** The caller's values for a surface, by key; `{}` when none is kept. */
  async get(ctx: KernelContext, surface: string): Promise<Record<string, UiPreferenceValue>> {
    assertUser(ctx);
    assertSurface(surface);
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{ key: string; value: UiPreferenceValue }>(
        "select key, value from config.ui_preference where user_id = $1 and surface = $2 order by key",
        [ctx.principal.id, surface],
      ),
    );
    return Object.fromEntries(r.rows.map((row) => [row.key, row.value]));
  }

  /** Keep `value` under `key` for the caller; a value equal to the one kept writes nothing. */
  async set(
    ctx: KernelContext,
    surface: string,
    key: string,
    value: UiPreferenceValue,
  ): Promise<void> {
    assertUser(ctx);
    assertSurface(surface);
    assertKey(key);
    const json = assertValue(value);
    const after = canonicalDigest({ value });
    const prev = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{ value: UiPreferenceValue }>(
        "select value from config.ui_preference where user_id = $1 and surface = $2 and key = $3",
        [ctx.principal.id, surface, key],
      ),
    );
    const before = prev.rows[0] ? canonicalDigest({ value: prev.rows[0].value }) : null;
    if (before === after) return;
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const n = await tx.query<{ n: number }>(
          `select count(*)::int as n from config.ui_preference
            where user_id = $1 and surface = $2 and key <> $3`,
          [ctx.principal.id, surface, key],
        );
        if ((n.rows[0]?.n ?? 0) >= UI_PREFERENCE_MAX_KEYS)
          throw new RangeError(`at most ${UI_PREFERENCE_MAX_KEYS} preferences per surface`);
        const old = await tx.query<{ value: UiPreferenceValue }>(
          `select value from config.ui_preference
            where user_id = $1 and surface = $2 and key = $3 for update`,
          [ctx.principal.id, surface, key],
        );
        await tx.query(
          `insert into config.ui_preference (tenant_id, user_id, surface, key, value)
           values ($1, $2, $3, $4, $5::jsonb)
           on conflict (tenant_id, user_id, surface, key)
             do update set value = excluded.value, updated_at = now()`,
          [ctx.tenantId, ctx.principal.id, surface, key, json],
        );
        const was = old.rows[0];
        await this.o.audit.record(tx, {
          action: UI_PREFERENCE_ACTION,
          resourceType: "ui_preference",
          resourceId: `${ctx.principal.id}:${surface}:${key}`,
          before: was ? { value_digest: canonicalDigest({ value: was.value }) } : null,
          after: { value_digest: after },
        });
      },
      { action: UI_PREFERENCE_ACTION },
    );
  }

  /** Forget one key of a surface, or every key of it; returns how many were kept. */
  async clear(ctx: KernelContext, surface: string, key?: string): Promise<number> {
    assertUser(ctx);
    assertSurface(surface);
    if (key !== undefined) assertKey(key);
    const params =
      key === undefined ? [ctx.principal.id, surface] : [ctx.principal.id, surface, key];
    const where = `user_id = $1 and surface = $2${key === undefined ? "" : " and key = $3"}`;
    const n = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{ n: number }>(
        `select count(*)::int as n from config.ui_preference where ${where}`,
        params,
      ),
    );
    if ((n.rows[0]?.n ?? 0) === 0) return 0;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ key: string; value: UiPreferenceValue }>(
          `delete from config.ui_preference where ${where} returning key, value`,
          params,
        );
        for (const row of r.rows)
          await this.o.audit.record(tx, {
            action: UI_PREFERENCE_ACTION,
            resourceType: "ui_preference",
            resourceId: `${ctx.principal.id}:${surface}:${row.key}`,
            before: { value_digest: canonicalDigest({ value: row.value }) },
            after: null,
          });
        return r.rows.length;
      },
      { action: UI_PREFERENCE_ACTION },
    );
  }
}

function assertUser(ctx: KernelContext): void {
  if (ctx.scope === "platform" || ctx.principal.type !== "user")
    throw new IpbError("IPB-SEC-005", {
      detail: "UI preferences belong to the tenant's named users",
    });
}

function assertSurface(surface: string): void {
  if (typeof surface !== "string" || !SURFACE.test(surface))
    throw new RangeError(`invalid surface ${JSON.stringify(surface)}`);
}

function assertKey(key: string): void {
  if (typeof key !== "string" || !KEY.test(key))
    throw new RangeError(`invalid preference key ${JSON.stringify(key)}`);
}

/** The value as stored JSON: plain JSON only, bounded, and no refused identifier in any text. */
function assertValue(value: UiPreferenceValue): string {
  walk(value, 0);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, "utf8") > UI_PREFERENCE_MAX_BYTES)
    throw new RangeError(`a preference value is at most ${UI_PREFERENCE_MAX_BYTES} bytes of JSON`);
  return json;
}

function walk(v: unknown, depth: number): void {
  if (depth > MAX_DEPTH)
    throw new RangeError(`a preference value nests at most ${MAX_DEPTH} levels`);
  if (v === null || typeof v === "boolean") return;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new RangeError("a preference number is finite");
    return;
  }
  if (typeof v === "string") {
    // The pattern class only: the value itself is not repeated (IPB-07-17).
    const refused = searchRefusal(v);
    if (refused)
      throw new IpbError("IPB-UX-003", { meta: { pattern_class: refused.patternClass } });
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) walk(x, depth + 1);
    return;
  }
  if (typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (!KEY.test(k)) throw new RangeError("invalid key inside a preference value");
      walk(x, depth + 1);
    }
    return;
  }
  throw new RangeError("a preference value is plain JSON");
}
