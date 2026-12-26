// The database settings of an app, and the one way from them to a connection (IPB-11-19; PR-LD-51,
// R1-D-668). What `pg` reads from the address wins over its own options, so an address that says
// anything about TLS is refused; everything else about TLS is in DB_SSL_MODE.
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

/** The names in an address that change how `pg` uses TLS, whatever its options say. */
export const tlsNamesIn = (url: string): string[] =>
  URL.canParse(url)
    ? [...new URL(url).searchParams.keys()].filter((k) => /^(?:ssl|uselibpqcompat)/i.test(k))
    : [];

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
