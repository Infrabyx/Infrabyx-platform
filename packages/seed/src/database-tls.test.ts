// @IPB-11-AT-02 IPB-11-19, PR-LD-51 (R1-D-668): what `databaseConnection` gives to `pg`, against a
// server that speaks PostgreSQL's TLS start and nothing after it. Here because this package has `pg`.
import { createServer, type Server, type Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { databaseConnection, type DatabaseSettings } from "@infrabyx/config/env";
import { mtlsTestAuthority, type TestIssued } from "@infrabyx/crypto/mtls-test";

const authority = mtlsTestAuthority({ CN: "Example database CA" });
const servers: Server[] = [];
/** What each connection sent after the start: a name if TLS was agreed, "plain" if not. */
let reached: string[] = [];

const listen = (cert: TestIssued) =>
  new Promise<number>((resolve) => {
    const secureContext = createSecureContext({ cert: cert.certPem, key: cert.keyPem });
    const s = createServer((raw: Socket) => {
      raw.on("error", () => undefined);
      raw.once("data", (d) => {
        // SSLRequest: length 8, code 80877103.
        if (d.length !== 8 || d.readInt32BE(4) !== 80877103) {
          reached.push("plain");
          raw.destroy();
          return;
        }
        raw.write("S");
        const t = new TLSSocket(raw, { isServer: true, secureContext });
        t.on("error", () => undefined);
        t.once("data", () => {
          reached.push("tls");
          t.destroy();
        });
      });
    });
    servers.push(s);
    s.listen(0, "127.0.0.1", () => resolve((s.address() as { port: number }).port));
  });
let right: number;
let otherName: number;
beforeAll(async () => {
  const serverAuth = { extendedKeyUsage: ["serverAuth"] as const };
  right = await listen(authority.issue({ CN: "localhost" }, serverAuth));
  otherName = await listen(authority.issue({ CN: "db.example.org" }, serverAuth));
});
afterAll(() => servers.forEach((s) => s.close()));

const connect = async (port: number, s: Partial<DatabaseSettings>) => {
  reached = [];
  const c = new pg.Client(
    databaseConnection({ DB_URL: `postgres://app@localhost:${port}/x`, ...s }),
  );
  c.on("error", () => undefined);
  const why = await c.connect().then(
    () => "connected",
    (e: { code?: string; message: string }) => e.code ?? e.message,
  );
  return { why, reached: [...reached] };
};

describe("databaseConnection", () => {
  for (const DB_SSL_MODE of ["verify-full", "require"] as const)
    it(`${DB_SSL_MODE} sends nothing to a server it cannot check`, async () => {
      const ca = { DB_SSL_MODE, DB_SSL_CA_REF: authority.certPem };
      // Known by its own CA and by its name: the start-up message, with the user's name, goes out.
      expect((await connect(right, ca)).reached).toEqual(["tls"]);
      const unknown = await connect(right, { DB_SSL_MODE });
      expect(unknown).toEqual({
        why: expect.stringMatching(/SELF_SIGNED|UNABLE_TO/),
        reached: [],
      });
      const named = await connect(otherName, ca);
      expect(named).toEqual({ why: "ERR_TLS_CERT_ALTNAME_INVALID", reached: [] });
    });

  it("stays checked when the process turns the check off, and for a pool", async () => {
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    try {
      expect((await connect(right, { DB_SSL_MODE: "verify-full" })).reached).toEqual([]);
      reached = [];
      const pool = new pg.Pool({
        ...databaseConnection({
          DB_URL: `postgres://app@localhost:${right}/x`,
          DB_SSL_MODE: "verify-full",
        }),
        max: 1,
      });
      await expect(pool.query("select 1")).rejects.toThrow();
      expect(reached).toEqual([]);
      await pool.end();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("disable says so to pg, also when PGSSLMODE says otherwise", async () => {
    vi.stubEnv("PGSSLMODE", "require");
    try {
      expect((await connect(right, {})).reached).toEqual(["plain"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses an address that says anything about TLS, and shows no address", () => {
    for (const q of [
      "sslmode=disable",
      "sslmode=verify-full",
      "ssl=0",
      "sslrootcert=/x",
      "uselibpqcompat=true",
      "application_name=a&sslmode=no-verify",
    ])
      for (const DB_SSL_MODE of ["disable", "verify-full"] as const) {
        const go = () =>
          databaseConnection({ DB_URL: `postgres://app@db.internal/x?${q}`, DB_SSL_MODE });
        expect(go).toThrow(/IPB-ENV-007.*DB_SSL_MODE/);
        expect(go).not.toThrow(/db\.internal/);
      }
  });

  it("puts the password in, as pg reads it", () => {
    const pw = "p@ss:w/rd%41 é#?";
    const c = new pg.Client(
      databaseConnection({ DB_URL: "postgres://app@h/db?application_name=x", DB_PASSWORD: pw }),
    );
    expect([c.password, c.user, c.host, c.database]).toEqual([pw, "app", "h", "db"]);
  });
});
