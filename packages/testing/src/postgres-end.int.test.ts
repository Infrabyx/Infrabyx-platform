// `end()` of `startPostgres` and a pool of the test's own that was just closed: node-postgres says
// "closed" before the server has let its connections go, and the forced drop must not reach them.
import { connect, createServer, type AddressInfo } from "node:net";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { startPostgres } from "./postgres.js";

/** A way to the server on which a connection's goodbye takes its time, as on a busy machine. */
async function slowGoodbye(url: string, ms: number) {
  const to = new URL(url);
  const at = { host: to.hostname, port: Number(to.port || 5432) };
  const relay = createServer({ allowHalfOpen: true }, (from) => {
    const server = connect(at);
    from.on("data", (d) => {
      if (d[0] === 0x58) setTimeout(() => server.write(d), ms);
      else server.write(d);
    });
    server.on("data", (d) => from.write(d));
    server.on("end", () => from.end());
    from.on("error", () => server.destroy());
    server.on("error", () => from.destroy());
  });
  await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
  to.hostname = "127.0.0.1";
  to.port = String((relay.address() as AddressInfo).port);
  return { url: to.toString(), close: () => new Promise<void>((r) => relay.close(() => r())) };
}

describe("the end of a test database", () => {
  it("lets connections finish closing before it drops the database", async () => {
    const db = await startPostgres({ platform: false });
    const relay = await slowGoodbye(db.url, 300);
    const pool = new pg.Pool({ connectionString: relay.url, max: 3 });
    const seen: unknown[] = [];
    pool.on("connect", (c) => c.on("error", (e) => seen.push((e as { code?: string }).code)));
    pool.on("error", () => undefined);
    const clients = await Promise.all([1, 2, 3].map(() => pool.connect()));
    for (const c of clients) c.release();
    await pool.end();
    await db.end();
    await relay.close();
    expect(seen).toEqual([]);
  });

  it("still drops a database that a forgotten connection holds open", async () => {
    const db = await startPostgres({ platform: false });
    const left = new pg.Client({ connectionString: db.url });
    const closed = new Promise<string | undefined>((r) =>
      left.on("error", (e) => r((e as { code?: string }).code)),
    );
    await left.connect();
    await db.end();
    await expect(closed).resolves.toBe("57P01");
  });
});
