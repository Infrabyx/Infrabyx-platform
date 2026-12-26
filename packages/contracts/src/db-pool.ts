// Database connections for transactions opened inside other transactions (LawDocsComply LDC-84;
// R1-D-609; IPB-01 §01.4.6). A service that reads a setting while its own transaction is open needs
// a second connection. From one pool, as many such requests as the pool is wide each hold one and
// wait for a second that never comes, and the process answers nobody again. Here a transaction
// opened inside n others takes its connection from the reserve of level n. Holders at level n wait
// only for level n + 1, and the innermost waits for nobody, so somebody can always go on. No wait
// is for ever: it ends with `IPB-DB-003`, a metric and a log line.
//
// A connection that the server ends must not end the process (LawDocs PR-LD-44, Udofin PR-UDF-159;
// R1-D-657). node-postgres emits `error` then, and Node.js stops a process whose `error` event has
// no listener. A lent connection is listened to here until it is given back, and the pool from its
// first use.
//
// Server only (`node:async_hooks`); it knows node-postgres by shape, so this package needs no
// driver.
import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { IpbError } from "./errors.js";

/** What a checkout gives back: `pg.PoolClient` by shape. */
export interface Releasable {
  release(err?: Error | boolean): void;
  on?(event: "error", fn: (err: Error) => void): unknown;
  removeListener?(event: "error", fn: (err: Error) => void): unknown;
}

export interface ConnectionSource<C extends Releasable> {
  connect(): Promise<C>;
}

export interface PoolSettings {
  /**
   * The most connections of the reserve at each level, opened only when a transaction is opened
   * inside another; default a quarter of the pool's `max`, rounded up.
   */
  nestedMax?: number;
  /**
   * The longest wait for a connection, in milliseconds; default the pool's own
   * `connectionTimeoutMillis`, or 30,000 where it has none.
   */
  connectTimeoutMs?: number;
}

/** The deepest a transaction may be opened inside others; deeper is a loop in the code. */
export const MAX_POOL_LEVELS = 8;
export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;

/** The most connections one process opens through a pool of `max` whose code nests `levels` deep. */
export const connectionsOf = (max: number, levels: number, nestedMax = Math.ceil(max / 4)) =>
  max + Math.min(levels, MAX_POOL_LEVELS) * nestedMax;

/** Published on `DB_POOL_CHANNEL`: numbers and fixed words only, never a query or a tenant. */
export interface PoolProblem {
  kind: "timeout" | "too_deep" | "no_reserve" | "idle_error" | "lent_error";
  /** 0 for the pool itself, n for the reserve of transactions opened inside n others. */
  nesting: number;
  waitedMs?: number;
  max?: number;
  total?: number;
  waiting?: number;
  /** The server's or the system's code of a lost connection, such as `57P01` or `ECONNRESET`. */
  code?: string;
}
/** `OtelObservability` listens here and counts `db_pool_problem_total`; anyone may. */
export const DB_POOL_CHANNEL = "infrabyx:db-pool";
const problems = channel(DB_POOL_CHANNEL);

function report(p: PoolProblem): void {
  // Always in the process's own log: a listener may count without writing, or export nowhere.
  process.stderr.write(`${JSON.stringify({ level: "error", msg: poolProblemText(p), ...p })}\n`);
  problems.publish(p);
}

export const poolProblemText = (p: PoolProblem): string =>
  ({
    timeout: "no database connection became free in time",
    too_deep: "transactions are opened inside each other too deeply",
    no_reserve: "no reserve could be opened for transactions inside transactions",
    idle_error: "an idle database connection was lost",
    lent_error: "a database connection was lost while it was in use",
  })[p.kind];

/** node-postgres's `Pool`, as far as this module uses it. */
interface PgPoolShape {
  readonly options: Record<string, unknown> & { max: number };
  readonly totalCount: number;
  readonly waitingCount: number;
  readonly ending?: boolean;
  Client?: unknown;
  end(cb?: () => void): unknown;
  on(event: string, fn: (...args: never[]) => void): unknown;
  emit(event: string, ...args: unknown[]): boolean;
  listenerCount(event: string): number;
}
const pgPool = (x: object): (PgPoolShape & ConnectionSource<Releasable>) | undefined => {
  const p = x as Partial<PgPoolShape>;
  return typeof p.options?.max === "number" &&
    typeof p.totalCount === "number" &&
    typeof p.on === "function" &&
    typeof p.end === "function"
    ? (x as PgPoolShape & ConnectionSource<Releasable>)
    : undefined;
};

interface PoolState {
  settings: PoolSettings;
  reserves: Array<PgPoolShape & ConnectionSource<Releasable>>;
  noReserve?: boolean;
}
const states = new WeakMap<object, PoolState>();
const stateOf = (pool: object): PoolState => {
  let s = states.get(pool);
  if (!s) {
    states.set(pool, (s = { settings: {}, reserves: [] }));
    // Silent when the product listens as well: then it hears the same error itself.
    const p = pgPool(pool);
    p?.on("error", (err: unknown) => {
      if (!heardByOthers(p)) report({ kind: "idle_error", nesting: 0, ...codeOf(err) });
    });
  }
  return s;
};
/** Does anyone but this module listen to the pool's errors? */
const heardByOthers = (pool: PgPoolShape): boolean => pool.listenerCount("error") > 1;
const codeOf = (err: unknown): { code?: string } => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? { code } : {};
};

const wholeFrom = (n: number, min: number) => Number.isSafeInteger(n) && n >= min;

/**
 * Settings for one pool, before it is first used; every package that shares the pool follows them.
 * From this call on, a lost idle connection of the pool no longer stops the process.
 */
export function configurePool(pool: object, settings: PoolSettings): void {
  if (settings.nestedMax !== undefined && !wholeFrom(settings.nestedMax, 1))
    throw new RangeError("nestedMax is a whole number from 1");
  // The longest a timer can wait; a longer one would fire at once.
  if (
    settings.connectTimeoutMs !== undefined &&
    !(wholeFrom(settings.connectTimeoutMs, 1) && settings.connectTimeoutMs <= 2_147_483_647)
  )
    throw new RangeError("connectTimeoutMs is a whole number from 1 to 2147483647");
  const s = stateOf(pool);
  s.settings = { ...s.settings, ...settings };
}

/** A connection held by the code around the present call. */
interface Frame {
  /** The nearest one still held when this was taken. */
  readonly outer: Frame | undefined;
  readonly level: number;
  held: boolean;
}
const frames = new AsyncLocalStorage<Frame>();

/**
 * The innermost connection the calls around this one still hold, from whichever pool. The next
 * level counts from its level, not from how many are held: work left running by a transaction that
 * has ended keeps the level its own connection came from, and never waits for that level again.
 */
function heldAround(): Frame | undefined {
  let f = frames.getStore();
  while (f && !f.held) f = f.outer;
  return f;
}

/** Where and as whom a pool connects: a reserve that differs is not opened. */
const KEPT = ["connectionString", "host", "port", "database", "user"];

/** The reserve of level `n` of `pool`, opened when first needed. */
function reserveOf(pool: PgPoolShape, state: PoolState, n: number, timeoutMs: number) {
  const open = state.reserves[n - 1];
  if (open) return open;
  if (state.noReserve || pool.ending) return undefined;
  const o = pool.options;
  const max = state.settings.nestedMax ?? Math.ceil(o.max / 4);
  try {
    const Pool = pool.constructor as new (
      options: Record<string, unknown>,
      client?: unknown,
    ) => PgPoolShape & ConnectionSource<Releasable>;
    const reserve = new Pool(
      {
        ...o,
        // node-postgres hides the password from enumeration, so the copy above leaves it out.
        password: o["password"],
        max,
        min: 0,
        connectionTimeoutMillis: timeoutMs,
        // A reserve is for a moment: its idle connections always close.
        idleTimeoutMillis: Number(o["idleTimeoutMillis"]) || 10_000,
      },
      pool.Client,
    );
    // A pool class of the product's own may read its arguments otherwise.
    if (reserve.options.max !== max || KEPT.some((k) => reserve.options[k] !== o[k]))
      throw new TypeError("not a reserve of this pool");
    // What the product does for each connection of its pool holds here too.
    for (const event of ["connect", "acquire", "remove"])
      reserve.on(event, (client: never) => pool.emit(event, client));
    reserve.on("release", (err: never, client: never) => pool.emit("release", err, client));
    reserve.on("error", (err: never, client: never) => {
      if (heardByOthers(pool)) pool.emit("error", err, client);
      else report({ kind: "idle_error", nesting: n, ...codeOf(err) });
    });
    if (!state.reserves.length) endWith(pool, state);
    state.reserves[n - 1] = reserve;
    return reserve;
  } catch {
    // A pool class of the product's own that cannot be opened a second time.
    state.noReserve = true;
    report({ kind: "no_reserve", nesting: n });
    return undefined;
  }
}

/** `pool.end()` ends its reserves too, so nothing of the product's shutdown changes. */
function endWith(pool: PgPoolShape, state: PoolState): void {
  const end = pool.end.bind(pool);
  pool.end = (cb?: () => void) => {
    const reserves = Promise.allSettled(state.reserves.splice(0).map((r) => r?.end()));
    const all = Promise.all([end(), reserves]).then(() => undefined);
    if (!cb) return all;
    void all.then(cb, cb);
    return undefined;
  };
}

/** A connection taken with `leaseConnection`; `release` gives it back, once. */
export interface ConnectionLease<C extends Releasable> {
  readonly client: C;
  /** Runs code of others while the connection is held, so that what it opens takes the next level. */
  run<T>(fn: () => Promise<T>): Promise<T>;
  release(err?: Error | boolean): void;
}

/**
 * A connection of `pool`, or of its reserve when the call is made inside another transaction.
 * Every package that opens a transaction of its own takes its connection here.
 */
export async function leaseConnection<C extends Releasable>(
  pool: ConnectionSource<C>,
): Promise<ConnectionLease<C>> {
  const outer = heldAround();
  const level = outer ? outer.level + 1 : 0;
  const pg = pgPool(pool);
  const state = stateOf(pool);
  const timeoutMs =
    state.settings.connectTimeoutMs ??
    (Number(pg?.options["connectionTimeoutMillis"]) || DEFAULT_CONNECT_TIMEOUT_MS);
  if (level > MAX_POOL_LEVELS) {
    report({ kind: "too_deep", nesting: level });
    throw new IpbError("IPB-DB-003", {
      detail: `a transaction was opened inside ${level} others; at most ${MAX_POOL_LEVELS}`,
      meta: { reason: "too_deep", nesting: level },
    });
  }
  const reserve = pg && level > 0 ? reserveOf(pg, state, level, timeoutMs) : undefined;
  const from = (reserve ?? pool) as ConnectionSource<C>;
  const client = await inTime(from, timeoutMs, level);
  const frame: Frame = { outer, level, held: true };
  let lost: Error | undefined;
  const onError = (err: Error) => {
    if (!lost) report({ kind: "lent_error", nesting: level, ...codeOf(err) });
    lost ??= err;
  };
  client.on?.("error", onError);
  return {
    client,
    run: (fn) => frames.run(frame, fn),
    release(err) {
      if (!frame.held) return;
      frame.held = false;
      // A lost connection never goes back into the pool, whatever the caller says.
      client.release(err || lost);
      // Last: the pool listens again from the moment it has the connection back.
      client.removeListener?.("error", onError);
    },
  };
}

/** node-postgres's own two messages for a connection that did not come in time. */
const PG_TIMEOUT = /timeout exceeded when trying to connect|due to connection timeout/;

async function inTime<C extends Releasable>(
  from: ConnectionSource<C>,
  timeoutMs: number,
  level: number,
): Promise<C> {
  const t0 = performance.now();
  const asked = from.connect();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = Symbol("late");
  try {
    const got = await Promise.race([
      asked,
      new Promise<typeof late>((r) => (timer = setTimeout(r, timeoutMs, late))),
    ]);
    if (got !== late) return got as C;
    // It may still come: straight back to the pool with it.
    asked.then(
      (c) => c.release(),
      () => undefined,
    );
  } catch (e) {
    if (!(e instanceof Error) || !PG_TIMEOUT.test(e.message)) throw e;
  } finally {
    clearTimeout(timer);
  }
  const p = pgPool(from);
  report({
    kind: "timeout",
    nesting: level,
    waitedMs: Math.round(performance.now() - t0),
    ...(p ? { max: p.options.max, total: p.totalCount, waiting: p.waitingCount } : {}),
  });
  throw new IpbError("IPB-DB-003", {
    detail: `no database connection became free within ${timeoutMs} ms`,
    meta: { reason: "timeout", nesting: level },
  });
}
