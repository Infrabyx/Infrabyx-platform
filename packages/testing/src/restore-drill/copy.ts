// The copy itself: `pg_dump` writes into `pg_restore`, and nothing is kept on the disk. A password goes
// through a file that only this user reads, never on the command line; and what the tools say is passed on
// without the lines that may quote a row.
import { spawn } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const PARAMETERS = new Set(["sslmode", "sslrootcert", "application_name"]);

export interface PgAddress {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  parameters: Record<string, string>;
}

/** The parts of a `postgres://` address. One that names a second server behind the "?" is refused. */
export function pgAddress(url: string, what: string): PgAddress {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new RangeError(`${what} is a postgres:// address`);
  }
  const parameters = Object.fromEntries(u.searchParams);
  const other = Object.keys(parameters).filter((p) => !PARAMETERS.has(p));
  if (!/^postgres(ql)?:$/.test(u.protocol) || !u.hostname || !u.username || u.pathname.length < 2)
    throw new RangeError(`${what} is a postgres:// address with a server, a user and a database`);
  if (other.length)
    throw new RangeError(`${what} has a parameter that is not taken: ${other.join(", ")}`);
  return {
    host: u.hostname.replace(/^\[(.*)\]$/, "$1"),
    port: u.port || "5432",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)),
    parameters,
  };
}

const conn = (a: PgAddress, passfile: string) =>
  Object.entries({
    host: a.host,
    port: a.port,
    user: a.user,
    dbname: a.database,
    passfile,
    ...a.parameters,
  })
    .map(([k, v]) => `${k}='${v.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`)
    .join(" ");
const passLine = (a: PgAddress) =>
  [a.host, a.port, a.database, a.user, a.password]
    .map((x) => x.replaceAll("\\", "\\\\").replaceAll(":", "\\:"))
    .join(":");

/** Only the tools' own error lines: a DETAIL or CONTEXT line may quote a row. */
export const toolErrors = (text: string): string =>
  text
    .split("\n")
    .filter((l) => /(^|: )(error|fatal|FATAL):/.test(l) && !/^(DETAIL|CONTEXT|HINT)/.test(l))
    .map((l) => l.slice(0, 300))
    .slice(0, 5)
    .join("; ") || "no reason given";

export interface CopyTools {
  /** The program and its first arguments (default `["pg_dump"]`), such as one in a container. */
  dump?: readonly string[];
  restore?: readonly string[];
  /** Where the password file is written for the time of the copy (default: the system's temporary folder). */
  workDir?: string;
}

/** Copy `from`, as `snapshot` sees it, into the empty database `to`. */
export async function copyDatabase(
  from: PgAddress,
  to: PgAddress,
  snapshot: string,
  tools: CopyTools = {},
): Promise<void> {
  const dir = await mkdtemp(join(tools.workDir ?? tmpdir(), "drill-"));
  try {
    const passfile = join(dir, "pgpass");
    await writeFile(passfile, `${passLine(from)}\n${passLine(to)}\n`, { mode: 0o600 });
    await chmod(passfile, 0o600);
    const run = (cmd: readonly string[], args: string[]) => {
      const [program, ...first] = cmd;
      if (!program) throw new RangeError("name the program");
      const p = spawn(program, [...first, ...args], { stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      p.stderr.on("data", (d: Buffer) => {
        if (err.length < 100_000) err += d.toString();
      });
      const done = new Promise<void>((ok, no) => {
        p.on("error", (e: NodeJS.ErrnoException) =>
          no(new Error(`${program} does not start (${e.code ?? e.name})`)),
        );
        p.on("close", (code) =>
          code === 0 ? ok() : no(new Error(`${program} ended with ${code}: ${toolErrors(err)}`)),
        );
      });
      return { p, done };
    };
    const dump = run(tools.dump ?? ["pg_dump"], [
      "--format=custom",
      "--no-password",
      "--no-publications",
      "--no-subscriptions",
      `--snapshot=${snapshot}`,
      `--dbname=${conn(from, passfile)}`,
    ]);
    const restore = run(tools.restore ?? ["pg_restore"], [
      "--exit-on-error",
      "--no-password",
      `--dbname=${conn(to, passfile)}`,
    ]);
    dump.p.stdin.end();
    restore.p.stdout.resume();
    const pipe = pipeline(dump.p.stdout, restore.p.stdin);
    const all = await Promise.allSettled([dump.done, restore.done, pipe]);
    // The program that failed first explains it; a broken pipe is only what followed.
    for (const r of all) if (r.status === "rejected") throw r.reason;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
