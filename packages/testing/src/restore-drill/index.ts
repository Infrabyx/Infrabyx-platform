// The restore drill (common part C2; IPB-02-64; docs/phases/R1-restore-and-crowd-plan.md; R1-D-728): the
// database and the files are set up elsewhere, every table, the ledger's chains and the files are compared,
// and the times are written down. Two ways: `restoreDrill` copies a running database itself; `checkRestored`
// looks at one that your provider restored from a backup, which is the real test of the backup.
import {
  chainStart,
  cutCounts,
  cutMatchesAnchor,
  laneHeadMismatch,
  lastCut,
  verifyChain,
  type LaneHead,
  type LedgerEntry,
} from "@infrabyx/audit";
import type { StoragePort } from "@infrabyx/contracts/ports";
import { sha256Hex as hash } from "@infrabyx/crypto";
import pg from "pg";
import { copyDatabase, pgAddress, type CopyTools } from "./copy.js";
import {
  compareFingerprints,
  fingerprintDatabase,
  fingerprintIn,
  plainSession,
  type DatabaseFingerprint,
  type Difference,
} from "./fingerprint.js";

export * from "./fingerprint.js";
export { pgAddress, toolErrors, type CopyTools, type PgAddress } from "./copy.js";

export interface LedgerCheck {
  tenants: number;
  entries: number;
  /** Each tenant whose chain does not hold, with the reason of the ledger's own check. */
  broken: { tenantId: string; reason: string }[];
  /** The newest entry: what was done after it is lost. */
  newestEntryAt: string | null;
}

export type FileProblem = "missing" | "unreadable" | "content";
export interface FileCheck {
  /** Files of the source under the prefixes, and how many of them were compared. */
  listed: number;
  compared: number;
  copied: number;
  bytes: number;
  differences: { key: string; problem: FileProblem }[];
}

export interface DrillFiles {
  source: Pick<StoragePort, "list" | "get">;
  /** Another store, in a place of its own. */
  target: Pick<StoragePort, "list" | "get"> & Partial<Pick<StoragePort, "put">>;
  /** What to look at, such as `tenant/<id>/`. At least one. */
  prefixes: readonly string[];
  /** Copy each file first (`target.put`). Without it the target holds what your provider restored. */
  copy?: boolean;
  /** Compare one file in so many, always the same ones (default 1: every file). */
  oneIn?: number;
}

/** Your own look at the restored system, such as a sign-in and a page. It throws when something is wrong. */
export type SmokeTest = (o: { targetUrl: string }) => Promise<void>;

export interface CheckOptions {
  /** The restored database: a user who sees every row. */
  targetUrl: string;
  /** What the source held at the moment of the backup, from `fingerprintDatabase`. */
  expected?: DatabaseFingerprint;
  files?: DrillFiles;
  smoke?: SmokeTest;
  /** When the restore was begun, so that the time taken counts from there. */
  begunAt?: Date;
  /** The time that you allow for the whole, in seconds (IPB-02 §02.4.9: four hours for the database). */
  allowedSeconds?: number;
  /** The moment of the failure that the drill plays, to say how much would be lost. */
  failedAt?: Date;
  now?: () => Date;
}

export interface DrillOptions extends Omit<CheckOptions, "expected" | "begunAt" | "failedAt"> {
  /** The database to copy: a user who sees every row. It is only read. */
  sourceUrl: string;
  tools?: CopyTools;
}

export interface DrillReport {
  format: 1;
  ok: boolean;
  /** Why not, in words. */
  problems: string[];
  begunAt: string;
  endedAt: string;
  seconds: Record<"copy" | "compare" | "ledger" | "files" | "smoke", number | null> & {
    total: number;
  };
  allowedSeconds: number | null;
  /** From the newest entry of the ledger to `failedAt`: work that would be lost. */
  lostSeconds: number | null;
  database: { tables: number; rows: number; compared: boolean; differences: Difference[] };
  ledger: LedgerCheck | null;
  files: FileCheck | null;
  smoke: "passed" | "failed" | "not_run";
}

/** The most differences and files that a report names. */
export const DRILL_REPORT_MAX = 200;

const PAGE = 5000;

/** Recompute every tenant's chains in the database of `c`, as `AuditService.verify` does for one. */
export async function checkLedger(c: pg.ClientBase): Promise<LedgerCheck | null> {
  await c.query("begin transaction isolation level repeatable read, read only");
  try {
    await plainSession(c);
    const has = await c.query<{ ok: boolean }>(
      "select to_regclass('audit.ledger') is not null and to_regclass('audit.ledger_lane') is not null as ok",
    );
    if (!has.rows[0]?.ok) return null;
    const newest = await c.query<{ at: Date | null }>(
      "select max(occurred_at) as at from audit.ledger",
    );
    const tenants = await c.query<{ id: string }>(
      "select tenant_id as id from audit.ledger union select tenant_id from audit.ledger_lane order by 1",
    );
    const out: LedgerCheck = {
      tenants: tenants.rows.length,
      entries: 0,
      broken: [],
      newestEntryAt: newest.rows[0]?.at?.toISOString() ?? null,
    };
    const cuts = await c.query<{ ok: boolean }>(
      "select to_regclass('audit.ledger_cut') is not null as ok",
    );
    for (const t of tenants.rows) {
      let lanes: LaneHead[] = [];
      let through: LaneHead[] = [];
      let after = "-1";
      let reason: string | undefined;
      // A ledger whose oldest part has ended begins at its last cut (PR-UDF-178). The drill has no key:
      // it compares the cut with its anchor, and `AuditService.verify` checks the two signatures.
      const cut = cuts.rows[0]?.ok ? await lastCut(c, t.id) : null;
      if (cut) {
        if (!cutMatchesAnchor(cut) || !(await cutCounts(c, cut, t.id))) reason = "cut-mismatch";
        else ({ lanes, through } = await chainStart(c, cut, t.id));
      }
      while (!reason) {
        const page = await c.query<
          Omit<LedgerEntry, "seq" | "occurred_at"> & { seq: string; occurred_at: Date }
        >("select * from audit.ledger where tenant_id = $1 and seq > $2 order by seq limit $3", [
          t.id,
          after,
          PAGE,
        ]);
        if (page.rows.length === 0) break;
        const r = verifyChain(
          page.rows.map((e) => ({
            ...e,
            seq: Number(e.seq),
            lane: e.lane ?? null,
            lane_seq: e.lane_seq === null || e.lane_seq === undefined ? null : Number(e.lane_seq),
            occurred_at: e.occurred_at.toISOString(),
          })),
          { lanes, through },
        );
        out.entries += r.checked;
        lanes = r.lanes;
        after = page.rows.at(-1)!.seq;
        if (r.break) {
          reason = r.break.reason;
          break;
        }
      }
      if (!reason) {
        const heads = await c.query<{ lane: number; lane_seq: string; entry_hash: string }>(
          "select lane, lane_seq, entry_hash from audit.ledger_lane where tenant_id = $1",
          [t.id],
        );
        const stored = heads.rows.map((h) => ({
          lane: Number(h.lane),
          seq: Number(h.lane_seq),
          hash: h.entry_hash,
        }));
        if (laneHeadMismatch(lanes, stored)) reason = "head-mismatch";
      }
      if (reason) out.broken.push({ tenantId: t.id, reason });
    }
    return out;
  } finally {
    await c.query("rollback");
  }
}

const isGone = (e: unknown) => (e as { code?: string }).code === "IPB-STOR-001";

/** Compare the files of two stores by their bytes, after copying them where asked. */
export async function checkFiles(f: DrillFiles): Promise<FileCheck> {
  const oneIn = f.oneIn ?? 1;
  if (!f.prefixes.length || f.prefixes.some((p) => !p))
    throw new RangeError("name the prefixes to look at, such as tenant/<id>/");
  if (!Number.isInteger(oneIn) || oneIn < 1) throw new RangeError("oneIn is a whole number from 1");
  if ((f.source as unknown) === f.target) throw new RangeError("the two stores are the same one");
  const put = f.target.put?.bind(f.target);
  if (f.copy && !put) throw new RangeError("the target store takes no files");
  const out: FileCheck = { listed: 0, compared: 0, copied: 0, bytes: 0, differences: [] };
  const seen = new Set<string>();
  for (const prefix of f.prefixes) {
    if (f.copy && (await f.target.list(prefix)).keys.length)
      throw new RangeError("the target store holds files already; a drill overwrites nothing");
    let cursor: string | undefined;
    do {
      const page = await f.source.list(prefix, cursor);
      for (const key of page.keys) {
        if (seen.has(key)) continue;
        seen.add(key);
        out.listed++;
        if (parseInt(hash(key).slice(0, 12), 16) % oneIn !== 0) continue;
        const from = await f.source.get(key).catch((e: unknown) => {
          // Deleted since the list was made: no fault of the copy.
          if (isGone(e)) return null;
          throw e;
        });
        if (!from) continue;
        out.compared++;
        out.bytes += from.body.byteLength;
        if (f.copy && put) {
          await put(key, from.body, from.meta);
          out.copied++;
        }
        const to = await f.target.get(key).catch((e: unknown) => (isGone(e) ? null : undefined));
        if (!to) out.differences.push({ key, problem: to === null ? "missing" : "unreadable" });
        else if (hash(to.body) !== hash(from.body))
          out.differences.push({ key, problem: "content" });
      }
      cursor = page.cursor;
    } while (cursor);
  }
  return out;
}

const connect = async (url: string) => {
  const c = new pg.Client({ connectionString: url });
  // A server that goes away while nothing runs is found at the next question, not by ending this program.
  c.on("error", () => undefined);
  await c.connect();
  return c;
};

/** The roles that the source's tables, functions and rules name, and the target does not have. */
async function missingRoles(source: pg.Client, target: pg.Client): Promise<string[]> {
  const need = await source.query<{ name: string }>(
    `select r.rolname as name from pg_roles r
      where r.rolname !~ '^pg_' and exists (
        select 1 from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = r.oid
           and d.dbid = (select oid from pg_database where datname = current_database()))
      order by 1`,
  );
  const have = await target.query<{ name: string }>("select rolname as name from pg_roles");
  const set = new Set(have.rows.map((r) => r.name));
  return need.rows.map((r) => r.name).filter((n) => !set.has(n));
}

async function check(
  o: CheckOptions,
  begun: Date,
  copySeconds: number | null,
  read?: { expected: DatabaseFingerprint },
): Promise<DrillReport> {
  const now = o.now ?? (() => new Date());
  const since = (t: Date) => Math.round((now().getTime() - t.getTime()) / 100) / 10;
  const seconds: DrillReport["seconds"] = {
    copy: copySeconds,
    compare: null,
    ledger: null,
    files: null,
    smoke: null,
    total: 0,
  };
  const problems: string[] = [];
  const expected = read?.expected ?? o.expected;
  const c = await connect(o.targetUrl);
  let restored: DatabaseFingerprint;
  let differences: Difference[] = [];
  let ledger: LedgerCheck | null;
  try {
    let t = now();
    restored = await fingerprintDatabase(c);
    if (expected) differences = compareFingerprints(expected, restored);
    seconds.compare = since(t);
    if (expected && expected.server !== restored.server)
      problems.push(
        `the source is PostgreSQL ${expected.server} and the copy ${restored.server}; objects may differ in their wording only`,
      );
    if (differences.length) problems.push(`${differences.length} differences in the database`);
    if (!restored.tables.length) problems.push("the restored database has no table");
    t = now();
    ledger = await checkLedger(c);
    seconds.ledger = since(t);
    if (ledger?.broken.length)
      problems.push(`the ledger of ${ledger.broken.length} tenants breaks`);
  } finally {
    await c.end();
  }
  let files: FileCheck | null = null;
  if (o.files) {
    const t = now();
    files = await checkFiles(o.files);
    seconds.files = since(t);
    if (files.differences.length) problems.push(`${files.differences.length} files differ`);
    if (!files.compared) problems.push("no file was compared");
  }
  let smoke: DrillReport["smoke"] = "not_run";
  if (o.smoke) {
    const t = now();
    try {
      await o.smoke({ targetUrl: o.targetUrl });
      smoke = "passed";
    } catch {
      // The message may quote what the page showed, so it is not in the report.
      smoke = "failed";
      problems.push("your own test of the restored system failed");
    }
    seconds.smoke = since(t);
  }
  const ended = now();
  seconds.total = Math.round((ended.getTime() - begun.getTime()) / 100) / 10;
  if (o.allowedSeconds !== undefined && seconds.total > o.allowedSeconds)
    problems.push(`it took ${seconds.total} seconds, and ${o.allowedSeconds} are allowed`);
  const newest = ledger?.newestEntryAt;
  return {
    format: 1,
    ok: problems.length === 0,
    problems,
    begunAt: begun.toISOString(),
    endedAt: ended.toISOString(),
    seconds,
    allowedSeconds: o.allowedSeconds ?? null,
    lostSeconds:
      o.failedAt && newest
        ? Math.max(0, Math.round((o.failedAt.getTime() - Date.parse(newest)) / 1000))
        : null,
    database: {
      tables: restored.tables.length,
      rows: restored.tables.reduce((n, x) => n + x.rows, 0),
      compared: expected !== undefined,
      differences: differences.slice(0, DRILL_REPORT_MAX),
    },
    ledger: ledger && { ...ledger, broken: ledger.broken.slice(0, DRILL_REPORT_MAX) },
    files: files && { ...files, differences: files.differences.slice(0, DRILL_REPORT_MAX) },
    smoke,
  };
}

/** Look at a database, and files, that were restored from a backup. It changes nothing. */
export async function checkRestored(o: CheckOptions): Promise<DrillReport> {
  return check(o, o.begunAt ?? (o.now ?? (() => new Date()))(), null);
}

/**
 * Copy a database into an empty one elsewhere, and check it. The source is only read. The target must be
 * empty, and is left for you to look at and to remove: it holds everything that the source holds.
 */
export async function restoreDrill(o: DrillOptions): Promise<DrillReport> {
  const now = o.now ?? (() => new Date());
  const from = pgAddress(o.sourceUrl, "sourceUrl");
  const to = pgAddress(o.targetUrl, "targetUrl");
  const begun = now();
  const source = await connect(o.sourceUrl);
  try {
    const target = await connect(o.targetUrl);
    try {
      const there = await target.query(
        `select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname !~ '^pg_' and n.nspname <> 'information_schema' limit 1`,
      );
      if (there.rowCount)
        throw new RangeError("the target database is not empty; a drill overwrites nothing");
      const roles = await missingRoles(source, target);
      if (roles.length)
        throw new RangeError(
          `the target server lacks these roles; create them first: ${roles.join(", ")}`,
        );
    } finally {
      await target.end();
    }
    await source.query("begin transaction isolation level repeatable read, read only");
    await plainSession(source);
    const snap = await source.query<{ id: string }>("select pg_export_snapshot() as id");
    const expected = await fingerprintIn(source);
    const t = now();
    await copyDatabase(from, to, snap.rows[0]!.id, o.tools);
    const copySeconds = Math.round((now().getTime() - t.getTime()) / 100) / 10;
    await source.query("rollback");
    return await check(o, begun, copySeconds, { expected });
  } finally {
    await source.end();
  }
}
