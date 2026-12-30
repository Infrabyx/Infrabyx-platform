// Cost metering and caps (IPB-03-45, 03-46; PL4 plan §4.8). Cost comes from the registry price
// (per million tokens, in the currency's major unit); a model without a price records a null cost
// and the caps fall back to token caps (PL4-D-01 A-07). Usage is summed from `ai.run`, so the
// metering total always equals the sum of runs. Days and months are UTC. What a run costs is kept in
// millionths of the major unit too (`cost_micros`): a call of a cheap model costs less than one minor
// unit, and a cap that added rounded amounts would never be reached (PR-OH-52; R1-D-787). A batch that
// is not collected yet counts with its estimate, today and in this month whenever it was submitted:
// its runs get the day on which it is collected.
import { isNumber, readSetting } from "@infrabyx/contracts/setting-read";
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { LlmUsage } from "@infrabyx/contracts";
import { keySegment, type SettingsReader } from "./kill.js";
import type { ModelRecord } from "./registry.js";

/** Minor units per major unit; every currency the registry accepts uses 2 decimals today. */
const MINOR = 100;

/** Millionths of the major unit in one minor unit. */
export const MICROS_PER_MINOR = 1_000_000 / MINOR;

export type ModelPrice = Pick<ModelRecord, "priceInPerMtok" | "priceOutPerMtok" | "currency"> &
  Partial<
    Pick<
      ModelRecord,
      | "priceCacheReadPerMtok"
      | "priceCacheWritePerMtok"
      | "priceBatchFactor"
      | "priceLongAboveTokens"
      | "priceLongFactor"
    >
  >;

/**
 * What the tokens cost, in millionths of the major unit; null without a price. Tokens read from or
 * written to the provider's cache have a price of their own; where the record has none they cost the
 * full input price, never less. A long request and a batch multiply every price.
 */
export function costMicros(m: ModelPrice, u: LlmUsage, o: { batch?: boolean } = {}): number | null {
  if (m.priceInPerMtok === null || m.priceOutPerMtok === null || !m.currency) return null;
  const read = Math.min(u.cachedTokens, u.inputTokens);
  const written = Math.min(u.cacheWriteTokens ?? 0, u.inputTokens - read);
  const long =
    m.priceLongAboveTokens && u.inputTokens > m.priceLongAboveTokens ? (m.priceLongFactor ?? 1) : 1;
  // A price for a million tokens in the major unit is the price of one token in millionths of it.
  return Math.round(
    ((u.inputTokens - read - written) * m.priceInPerMtok +
      read * (m.priceCacheReadPerMtok ?? m.priceInPerMtok) +
      written * (m.priceCacheWritePerMtok ?? m.priceInPerMtok) +
      u.outputTokens * m.priceOutPerMtok) *
      long *
      (o.batch ? (m.priceBatchFactor ?? 1) : 1),
  );
}

export function costOf(
  m: ModelPrice,
  u: LlmUsage,
  o: { batch?: boolean } = {},
): { minorUnits: number; currency: string } | null {
  const micros = costMicros(m, u, o);
  if (micros === null) return null;
  return { minorUnits: Math.round(micros / MICROS_PER_MINOR), currency: m.currency as string };
}

export interface CapUse {
  scope: string;
  cap: number;
  /** In the cap's unit; minor units with their fraction. */
  used: number;
  unit: "minor" | "tokens";
  /** When the period of the cap ends and the use starts again at nothing. */
  resetsAt?: Date;
}

/** A caller of the gateway: a key of the product, such as a position; never a person's name. */
export const CALLER_KEY = /^[a-z][a-z0-9_-]{0,63}$/;

export function assertCaller(callerKey: string | undefined): void {
  if (callerKey !== undefined && !CALLER_KEY.test(callerKey))
    throw new RangeError("callerKey is not a key");
}

/** Null is "no cap"; a cap that cannot be read refuses the run. */
const num = (s: SettingsReader, ctx: KernelContext, key: string): Promise<number | null> =>
  readSetting(s, ctx, key, { is: isNumber });

/** The caps that apply to a tenant and feature, with what was used so far this day/month. */
export async function capUse(
  tx: Tx,
  settings: SettingsReader,
  ctx: KernelContext,
  featureKey: string,
  callerKey?: string,
): Promise<CapUse[]> {
  assertCaller(callerKey);
  const f = keySegment(featureKey);
  const none = Promise.resolve(null);
  const [dayMinor, dayTokens, monthMinor, monthTokens, callerMinor, callerTokens] =
    await Promise.all([
      num(settings, ctx, "ai.cost.tenant_daily_cap"),
      num(settings, ctx, "ai.cost.tenant_daily_token_cap"),
      num(settings, ctx, `ai.cost.feature_monthly_cap.${f}`),
      num(settings, ctx, `ai.cost.feature_monthly_token_cap.${f}`),
      callerKey ? num(settings, ctx, `ai.cost.caller_monthly_cap.${callerKey}`) : none,
      callerKey ? num(settings, ctx, `ai.cost.caller_monthly_token_cap.${callerKey}`) : none,
    ]);
  const r = await tx.query<{
    day_minor: string;
    day_tokens: string;
    month_minor: string;
    month_tokens: string;
    caller_minor: string;
    caller_tokens: string;
    next_day: string;
    next_month: string;
  }>(
    `with p as (
       select date_trunc('day', now() at time zone 'utc') as d,
              date_trunc('month', now() at time zone 'utc') as m
     ), used as (
       select feature_key, caller_key, created_at, tokens_in + tokens_out as tokens,
              coalesce(cost_micros, cost_minor_units::bigint * $3, 0) as micros
         from ai.run, p where created_at >= p.m at time zone 'utc'
       union all
       select b.feature_key, b.caller_key, now(), i.est_tokens, coalesce(i.est_micros, 0)
         from ai.batch_item i join ai.batch b on b.id = i.batch_id
        where i.open
     )
     select
       coalesce(sum(micros) filter (where created_at >= p.d at time zone 'utc'), 0) / $3 as day_minor,
       coalesce(sum(tokens) filter (where created_at >= p.d at time zone 'utc'), 0) as day_tokens,
       coalesce(sum(micros) filter (where feature_key = $1), 0) / $3 as month_minor,
       coalesce(sum(tokens) filter (where feature_key = $1), 0) as month_tokens,
       coalesce(sum(micros) filter (where caller_key = $2), 0) / $3 as caller_minor,
       coalesce(sum(tokens) filter (where caller_key = $2), 0) as caller_tokens,
       to_char(p.d + interval '1 day', 'YYYY-MM-DD') as next_day,
       to_char(p.m + interval '1 month', 'YYYY-MM-DD') as next_month
     from p left join used on true group by p.d, p.m`,
    [featureKey, callerKey ?? null, MICROS_PER_MINOR],
  );
  // The query always answers with one row.
  const u = r.rows[0]!;
  const tomorrow = new Date(`${u.next_day}T00:00:00Z`);
  const nextMonth = new Date(`${u.next_month}T00:00:00Z`);
  const out: CapUse[] = [];
  if (dayMinor !== null)
    out.push({
      scope: "tenant_daily",
      cap: dayMinor,
      used: Number(u.day_minor),
      unit: "minor",
      resetsAt: tomorrow,
    });
  if (dayTokens !== null)
    out.push({
      scope: "tenant_daily_tokens",
      cap: dayTokens,
      used: Number(u.day_tokens),
      unit: "tokens",
      resetsAt: tomorrow,
    });
  if (monthMinor !== null)
    out.push({
      scope: `feature_monthly:${f}`,
      cap: monthMinor,
      used: Number(u.month_minor),
      unit: "minor",
      resetsAt: nextMonth,
    });
  if (monthTokens !== null)
    out.push({
      scope: `feature_monthly_tokens:${f}`,
      cap: monthTokens,
      used: Number(u.month_tokens),
      unit: "tokens",
      resetsAt: nextMonth,
    });
  if (callerMinor !== null)
    out.push({
      scope: `caller_monthly:${callerKey}`,
      cap: callerMinor,
      used: Number(u.caller_minor),
      unit: "minor",
      resetsAt: nextMonth,
    });
  if (callerTokens !== null)
    out.push({
      scope: `caller_monthly_tokens:${callerKey}`,
      cap: callerTokens,
      used: Number(u.caller_tokens),
      unit: "tokens",
      resetsAt: nextMonth,
    });
  return out;
}

/**
 * The cap that leaves no room: one already reached, or one that `add` would pass. Of several, the
 * one that lasts longest, so that work which waits for it is not refused again by the next.
 */
export function capInTheWay(
  caps: readonly CapUse[],
  add?: { minor: number | null; tokens: number },
): CapUse | null {
  const extra = (c: CapUse) => (add ? (c.unit === "tokens" ? add.tokens : (add.minor ?? 0)) : 0);
  const hits = caps.filter((c) => c.used >= c.cap || c.used + extra(c) > c.cap);
  // Work that is larger than a whole cap never fits: named first, because waiting does not help.
  return (
    hits.find((c) => extra(c) > c.cap) ??
    [...hits].sort((a, b) => (b.resetsAt?.getTime() ?? 0) - (a.resetsAt?.getTime() ?? 0))[0] ??
    null
  );
}

/**
 * IPB-AI-022 when any cap is already reached (IPB-03-46), or would be passed by `add`. The error
 * says until when the work can wait (`wait_until`); without it, waiting does not help.
 */
export function assertUnderCaps(
  caps: readonly CapUse[],
  add?: { minor: number | null; tokens: number },
): void {
  const hit = capInTheWay(caps, add);
  if (!hit) return;
  const more = add ? (hit.unit === "tokens" ? add.tokens : (add.minor ?? 0)) : 0;
  throw new IpbError("IPB-AI-022", {
    detail: `AI usage cap ${hit.scope} reached`,
    meta: {
      scope: hit.scope,
      cap: hit.cap,
      used: hit.used,
      ...(hit.resetsAt && hit.cap > 0 && more <= hit.cap
        ? { wait_until: hit.resetsAt.toISOString() }
        : {}),
    },
  });
}

/** Caps this run pushed across 80 % or 100 % (one CostCapReached each). */
export function crossings(
  before: readonly CapUse[],
  add: { minor: number | null; tokens: number },
): Array<CapUse & { level: "warning" | "blocked"; after: number }> {
  const out: Array<CapUse & { level: "warning" | "blocked"; after: number }> = [];
  for (const c of before) {
    const delta = c.unit === "tokens" ? add.tokens : (add.minor ?? 0);
    const after = c.used + delta;
    if (c.used < c.cap && after >= c.cap) out.push({ ...c, level: "blocked", after });
    else if (c.used < 0.8 * c.cap && after >= 0.8 * c.cap)
      out.push({ ...c, level: "warning", after });
  }
  return out;
}
