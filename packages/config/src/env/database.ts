// The database settings of an app, and the one way from them to a connection (IPB-11-19; PR-LD-51,
// R1-D-668). What `pg` reads from the address wins over its own options, so an address that says
// anything about TLS is refused; everything else about TLS is in DB_SSL_MODE. The server, the port,
// the user and the database are what stands before the "?", and nowhere else (PR-LD-55, R1-D-706).
import { IpbError } from "@infrabyx/contracts/errors";
import { z } from "zod";
import { envUrl, envVar } from "./schema.js";

/** Spread it into an app's schema: `z.object({ ...databaseEnv, … })`. */
export const databaseEnv = {
  DB_URL: envVar(envUrl(), {
    desc: "PostgreSQL URL without password and without sslmode",
    example: "postgres://app@localhost:5432/ldc",
    required: "all",
    sens: "C",
    port: "DB",
  }),
  DB_PASSWORD: envVar(z.string().min(1).optional(), {
    desc: "PostgreSQL password",
    example: "app",
    prodExample: "secret://aws-sm/infrabyx/ldc/prod/db#password",
    required: "prod",
    sens: "S",
    port: "DB",
  }),
  DB_SSL_MODE: envVar(z.enum(["disable", "require", "verify-full"]).default("disable"), {
    desc: "disable|require|verify-full; must be verify-full in staging, pre-prod, prod and dr",
    example: "disable",
    required: "prod",
    sens: "C",
    port: "DB",
  }),
  DB_SSL_CA_REF: envVar(z.string().min(1).optional(), {
    desc: "CA certificates (PEM) of the database server; the public ones when unset",
    example: "",
    prodExample: "secret://aws-sm/infrabyx/ldc/prod/db#ca",
    required: "opt",
    sens: "S",
    port: "DB",
  }),
};

export interface DatabaseSettings {
  DB_URL: string;
  DB_PASSWORD?: string | undefined;
  DB_SSL_MODE?: "disable" | "require" | "verify-full" | undefined;
  DB_SSL_CA_REF?: string | undefined;
}

export interface DatabaseConnection {
  connectionString: string;
  ssl: false | { rejectUnauthorized: true; ca?: string };
}

const namesIn = (url: string, names: RegExp): string[] =>
  URL.canParse(url)
    ? [...new Set(new URL(url).searchParams.keys())].filter((k) => names.test(k))
    : [];

/** The names in an address that change how `pg` uses TLS, whatever its options say. */
export const tlsNamesIn = (url: string): string[] => namesIn(url, /^(?:ssl|uselibpqcompat)/i);

/**
 * The names in an address that lead to another server, user or database than the one a person reads
 * in it: those `pg` obeys, those only libpq does, and `options`, by which some hosts choose the
 * database.
 */
export const targetNamesIn = (url: string): string[] =>
  namesIn(
    url,
    /^(?:host|hostaddr|port|user|db|dbname|database|options|service|servicefile|passfile|target_session_attrs|load_balance_hosts)$/i,
  );

/**
 * False for an address that names no server. `pg` takes one from PGHOST then or, where `URL` cannot
 * read the address (`postgres://app@/db?host=…`), from behind the "?".
 */
export const namesServer = (url: string): boolean =>
  URL.canParse(url) && new URL(url).hostname !== "";

/**
 * The options for `new pg.Pool({ ...databaseConnection(env), max: 10 })`. The server's certificate is
 * checked, its name included, with every mode but `disable`: encryption to a server that nobody
 * checked protects nothing.
 */
export function databaseConnection(s: DatabaseSettings): DatabaseConnection {
  const named = tlsNamesIn(s.DB_URL);
  if (named.length)
    throw new IpbError("IPB-ENV-007", {
      detail: `DB_URL says ${named.join(", ")}; take it out and set DB_SSL_MODE`,
    });
  const target = targetNamesIn(s.DB_URL);
  if (target.length)
    throw new IpbError("IPB-ENV-007", {
      detail: `DB_URL says ${target.join(", ")}; the server, port, user and database stand before the "?"`,
    });
  if (!namesServer(s.DB_URL))
    throw new IpbError("IPB-ENV-007", { detail: "DB_URL names no server" });
  let connectionString = s.DB_URL;
  if (s.DB_PASSWORD) {
    // An address with an empty password would win over a separate `password` (PR-FBX-07).
    const u = new URL(s.DB_URL);
    u.password = encodeURIComponent(s.DB_PASSWORD);
    connectionString = u.toString();
  }
  if ((s.DB_SSL_MODE ?? "disable") === "disable") return { connectionString, ssl: false };
  return {
    connectionString,
    ssl: { rejectUnauthorized: true, ...(s.DB_SSL_CA_REF ? { ca: s.DB_SSL_CA_REF } : {}) },
  };
}
