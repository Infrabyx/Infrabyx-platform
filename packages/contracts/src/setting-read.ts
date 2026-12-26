// Reading a setting that protects somebody (owner, 25 Dec 2026; R1-D-631). "Nobody set it" and "it
// could not be read" are two answers: a limit, a stop, a consent or a second person that cannot be
// read is not a limit that does not exist. The reader's caller says what the strict side is, or lets
// the read refuse with `IPB-UX-016`. Server only (it writes to the process's log).
import { IpbError } from "./errors.js";
import type { KernelContext } from "./kernel.js";

/** What `explain` answers: the value in force, and the stored values that were left out. */
export interface ExplainedSetting {
  value: unknown;
  ignored?: readonly { reason?: unknown; looser?: true }[];
}

/** `SettingsService` by shape, or a product's own reader. */
export interface SettingSource {
  /** Null or undefined where nobody set a value; IPB-UX-007 for a key that is not registered. */
  get(ctx: KernelContext, key: string, scope?: never): Promise<unknown>;
  /**
   * Used in place of `get` where it is given. Give it: only this names the stored values that `get`
   * leaves out because they are not usable; with `get` alone they look like "nobody set it".
   */
  explain?(ctx: KernelContext, key: string, scope?: never): Promise<ExplainedSetting>;
}

/** A setting that could not be read, or holds a value that is not usable: refused, try again later. */
export class SettingUnreadableError extends IpbError {
  constructor(
    readonly key: string,
    cause: unknown,
  ) {
    super("IPB-UX-016", { detail: `the setting ${key} could not be read`, meta: { key }, cause });
    this.name = "SettingUnreadableError";
  }
}

export interface ReadSettingOptions<T> {
  /** What a usable value looks like; anything else that is stored counts as unreadable. */
  is: (v: unknown) => v is T;
  /** The scope `get` takes as its third argument (`{ userId }`). */
  scope?: unknown;
}

const LOG_EVERY_MS = 60_000;
const logged = new Map<string, number>();

/** One line in the process's log for each key and effect a minute: never the value or the tenant. */
function log(e: SettingUnreadableError, used: string): void {
  const id = `${e.key}|${used}`;
  const now = Date.now();
  const last = logged.get(id);
  if (last !== undefined && now - last < LOG_EVERY_MS) return;
  if (logged.size >= 1000) logged.clear();
  logged.set(id, now);
  const cause = e.cause as { name?: unknown; code?: unknown } | undefined;
  process.stderr.write(
    `${JSON.stringify({
      level: "error",
      code: e.code,
      msg: "a setting could not be read",
      key: e.key,
      used,
      error: String(cause?.code ?? cause?.name ?? "unknown"),
    })}\n`,
  );
}

async function read<T>(
  source: SettingSource | undefined,
  ctx: KernelContext,
  key: string,
  o: ReadSettingOptions<T>,
): Promise<T | null> {
  if (!source) return null;
  let v: unknown;
  try {
    if (typeof source.explain === "function") {
      const r = await source.explain(ctx, key, (o.scope ?? {}) as never);
      // A stored value that was left out may have been stricter than the one that stands.
      if (r.ignored?.some((i) => !i.looser)) throw new TypeError("a stored value is not usable");
      v = r.value;
    } else v = await source.get(ctx, key, o.scope as never);
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "IPB-UX-007") return null;
    throw new SettingUnreadableError(key, e);
  }
  if (v === null || v === undefined) return null;
  if (!o.is(v)) throw new SettingUnreadableError(key, new TypeError("the value is not usable"));
  return v;
}

/** The value, or null where nobody set one; one that cannot be read refuses (`IPB-UX-016`). */
export async function readSetting<T>(
  source: SettingSource | undefined,
  ctx: KernelContext,
  key: string,
  o: ReadSettingOptions<T>,
): Promise<T | null> {
  try {
    return await read(source, ctx, key, o);
  } catch (e) {
    if (e instanceof SettingUnreadableError) log(e, "refused");
    throw e;
  }
}

/**
 * The value, or null where nobody set one, or `unreadable` with a line in the log: the strict side
 * where the setting protects somebody, the default only where it changes how something looks.
 */
export async function readSettingOr<T, U>(
  source: SettingSource | undefined,
  ctx: KernelContext,
  key: string,
  o: ReadSettingOptions<T> & { unreadable: U; used: "strict" | "default" },
): Promise<T | null | U> {
  try {
    return await read(source, ctx, key, o);
  } catch (e) {
    if (!(e instanceof SettingUnreadableError)) throw e;
    log(e, o.used);
    return o.unreadable;
  }
}

export const isBool = (v: unknown): v is boolean => typeof v === "boolean";
export const isText = (v: unknown): v is string => typeof v === "string";
export const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);
export const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const isList = (v: unknown): v is unknown[] => Array.isArray(v);
/** A JSON object, not a list. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
