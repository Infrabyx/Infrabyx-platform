// LDC-84 (R1-D-609): connections for transactions inside transactions, with a pool in memory.
import { EventEmitter } from "node:events";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  configurePool,
  connectionsOf,
  DB_POOL_CHANNEL,
  leaseConnection,
  MAX_POOL_LEVELS,
  type PoolProblem,
} from "./db-pool.js";

/** As much of node-postgres's pool as the module uses. */
class Pool extends EventEmitter {
  static made: Pool[] = [];
  readonly options: Record<string, unknown> & { max: number };
  totalCount = 0;
  ended = false;
  private readonly queue: Array<() => void> = [];
  constructor(options: Record<string, unknown>) {
    super();
    this.options = { max: 10, ...options };
    Object.defineProperty(this.options, "password", {
      value: options["password"],
      enumerable: false,
    });
    Pool.made.push(this);
  }
  get waitingCount() {
    return this.queue.length;
  }
  async connect(): Promise<{ from: Pool; release: () => void }> {
    if (this.totalCount >= this.options.max) await new Promise<void>((r) => this.queue.push(r));
    this.totalCount += 1;
    let out = true;
    const release = () => {
      if (!out) throw new Error("released twice");
      out = false;
      this.totalCount -= 1;
      this.queue.shift()?.();
    };
    return { from: this, release };
  }
  async end() {
    this.ended = true;
  }
}
let seen: PoolProblem[] = [];
const hear = (m: unknown) => void seen.push(m as PoolProblem);
beforeEach(() => {
  Pool.made = [];
  seen = [];
  subscribe(DB_POOL_CHANNEL, hear);
});
afterEach(() => void unsubscribe(DB_POOL_CHANNEL, hear));

/** Transactions one inside another, `depth` in all; answers the pools they came from. */
async function nest(pool: Pool, depth: number): Promise<Pool[]> {
  const lease = await leaseConnection(pool);
  try {
    return [lease.client.from, ...(depth > 1 ? await lease.run(() => nest(pool, depth - 1)) : [])];
  } finally {
    lease.release();
  }
}

describe("leaseConnection (LDC-84)", () => {
  it("takes each level from a reserve of its own, a quarter of the pool, with its settings", async () => {
    const pool = new Pool({ max: 10, host: "db", password: "synthetic", idleTimeoutMillis: 0 });
    const used = await nest(pool, 3);
    expect(new Set(used).size).toBe(3);
    expect(used[0]).toBe(pool);
    for (const r of used.slice(1)) {
      expect(r.options).toMatchObject({ max: 3, min: 0, host: "db", idleTimeoutMillis: 10_000 });
      expect(r.options["password"]).toBe("synthetic");
      expect(r.totalCount).toBe(0);
    }
    // One after another is not nested, and a second round opens nothing new.
    await nest(pool, 1);
    await nest(pool, 3);
    expect(Pool.made).toHaveLength(3);
    expect(connectionsOf(10, 2)).toBe(16);
  });

  it("counts a connection of another pool too, so that two pools cannot wait for each other", async () => {
    const [a, b] = [new Pool({ max: 1 }), new Pool({ max: 1 })];
    const lease = await leaseConnection(a);
    const inner = await lease.run(() => leaseConnection(b));
    expect(inner.client.from).not.toBe(b);
    inner.release();
    // Work left behind by a transaction that has ended starts again from the pool itself.
    lease.release();
    const after = await lease.run(() => leaseConnection(a));
    expect(after.client.from).toBe(a);
    after.release();
  });

  it("never takes the level it holds again, when the transaction around it has ended", async () => {
    const pool = new Pool({ max: 4 });
    const outer = await leaseConnection(pool);
    const left = await outer.run(() => leaseConnection(pool));
    outer.release();
    // Its reserve has one connection, and `left` holds it.
    const inner = await left.run(() => leaseConnection(pool));
    expect(new Set([pool, left.client.from, inner.client.from]).size).toBe(3);
    inner.release();
    left.release();
  });

  it("goes on without a reserve, and says so, for a pool class that takes other arguments", async () => {
    class Own extends Pool {
      constructor(url: string) {
        super({ connectionString: url, max: 3 });
      }
    }
    const pool = new Own("postgres://synthetic");
    expect(new Set(await nest(pool, 2))).toEqual(new Set([pool]));
    expect(seen).toEqual([{ kind: "no_reserve", nesting: 1 }]);
  });

  it("never waits for ever: a clear error, one report, and a late connection goes back", async () => {
    const pool = new Pool({ max: 1 });
    configurePool(pool, { connectTimeoutMs: 20 });
    const held = await leaseConnection(pool);
    await expect(leaseConnection(pool)).rejects.toMatchObject({
      code: "IPB-DB-003",
      meta: { reason: "timeout", nesting: 0 },
    });
    expect(seen).toMatchObject([{ kind: "timeout", nesting: 0, max: 1, total: 1 }]);
    held.release();
    held.release();
    await new Promise((r) => setTimeout(r, 5));
    expect(pool.totalCount).toBe(0);
  });

  it("gives node-postgres's own timeout the same error, and passes any other error on", async () => {
    const failing = (message: string) =>
      leaseConnection({ connect: () => Promise.reject(new Error(message)) });
    await expect(failing("timeout exceeded when trying to connect")).rejects.toMatchObject({
      code: "IPB-DB-003",
    });
    await expect(failing("password authentication failed")).rejects.toThrow("password");
    expect(seen).toHaveLength(1);
  });

  it("refuses a loop of transactions instead of opening connections without end", async () => {
    const pool = new Pool({ max: 4 });
    await expect(nest(pool, MAX_POOL_LEVELS + 1)).resolves.toHaveLength(MAX_POOL_LEVELS + 1);
    await expect(nest(pool, MAX_POOL_LEVELS + 2)).rejects.toMatchObject({
      code: "IPB-DB-003",
      meta: { reason: "too_deep" },
    });
    for (const p of Pool.made) expect(p.totalCount).toBe(0);
  });

  it("ends the reserves with the pool, and keeps its listeners", async () => {
    const pool = new Pool({ max: 2 });
    const heard: string[] = [];
    for (const e of ["connect", "acquire", "release", "remove"]) pool.on(e, () => heard.push(e));
    const [, reserve] = await nest(pool, 2);
    for (const e of ["connect", "acquire", "release", "remove"]) reserve!.emit(e, {}, {});
    // No listener on the pool: reported, not thrown.
    reserve!.emit("error", new Error("x"), {});
    pool.on("error", () => heard.push("error"));
    reserve!.emit("error", new Error("x"), {});
    expect(heard).toEqual(["connect", "acquire", "release", "remove", "error"]);
    expect(seen).toEqual([{ kind: "idle_error", nesting: 1 }]);
    await pool.end();
    expect(Pool.made.map((p) => p.ended)).toEqual([true, true]);
  });

  it("uses a source that is no node-postgres pool as it is, and refuses settings out of range", async () => {
    let n = 0;
    const source = { connect: async () => ({ release: () => void (n += 1) }) };
    const lease = await leaseConnection(source);
    await lease.run(async () => (await leaseConnection(source)).release());
    lease.release();
    expect(n).toBe(2);
    for (const bad of [{ nestedMax: 0 }, { connectTimeoutMs: 0 }, { connectTimeoutMs: 2 ** 31 }])
      expect(() => configurePool(source, bad)).toThrow(RangeError);
  });
});
