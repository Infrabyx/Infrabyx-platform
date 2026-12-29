#!/usr/bin/env node
// infrabyx-restore-drill <plan.mjs> [--out report.json] (common part C2; R1-D-728).
import { writeFile } from "node:fs/promises";
import pg from "pg";
import { planCli, runAsBin } from "../plan-file.js";
import {
  checkRestored,
  fingerprintDatabase,
  restoreDrill,
  type CheckOptions,
  type DrillOptions,
  type DrillReport,
} from "./index.js";

/** One of the three. */
export type DrillPlan =
  { copy: DrillOptions } | { check: CheckOptions } | { fingerprint: { url: string; file: string } };

const HELP = `usage: infrabyx-restore-drill <plan.mjs> [--out report.json]

The file's default export (or what its default function gives) is one of
  { copy: { sourceUrl, targetUrl, files?, smoke?, ... } }  copy a database into an empty one and compare
  { check: { targetUrl, expected?, files?, smoke?, ... } } look at what your provider restored
  { fingerprint: { url, file } }                           write what a database holds now, as hashes

Exit status: 0 everything is there; 1 something differs, or it took too long; 2 nothing is proven.
`;

const lines = (r: DrillReport): string[] => [
  r.ok ? "The drill passed." : "The drill did not pass:",
  ...r.problems.map((p) => `  - ${p}`),
  `Database: ${r.database.tables} tables, ${r.database.rows} rows${r.database.compared ? ", compared with the source" : ", not compared with a source"}`,
  ...r.database.differences
    .slice(0, 20)
    .map(
      (d) =>
        `  ${d.kind}: ${d.what}${d.source === undefined ? "" : ` (source ${d.source}, restored ${d.restored ?? "none"})`}`,
    ),
  r.ledger
    ? `Ledger: ${r.ledger.tenants} tenants, ${r.ledger.entries} entries, ${r.ledger.broken.length} broken; newest entry ${r.ledger.newestEntryAt ?? "none"}`
    : "Ledger: none found",
  r.files
    ? `Files: ${r.files.compared} of ${r.files.listed} compared, ${r.files.differences.length} differ`
    : "Files: not looked at",
  `Your own test: ${r.smoke.replace("_", " ")}`,
  `Time: ${r.seconds.total} seconds${r.allowedSeconds === null ? "" : ` of ${r.allowedSeconds} allowed`}`,
];

export const main = (argv: string[]): Promise<number> =>
  planCli<DrillPlan>(
    {
      name: "infrabyx-restore-drill",
      help: HELP,
      run: async (plan) => {
        if ("fingerprint" in plan) {
          const c = new pg.Client({ connectionString: plan.fingerprint.url });
          await c.connect();
          try {
            const f = await fingerprintDatabase(c);
            await writeFile(plan.fingerprint.file, `${JSON.stringify(f)}\n`, { mode: 0o600 });
            const summary = { takenAt: f.takenAt, tables: f.tables.length };
            return { ok: true, lines: [`Written: ${f.tables.length} tables`], report: summary };
          } finally {
            await c.end();
          }
        }
        if (!("copy" in plan) && !("check" in plan))
          throw new RangeError("the plan is one of copy, check and fingerprint");
        const r = "copy" in plan ? await restoreDrill(plan.copy) : await checkRestored(plan.check);
        return { ok: r.ok, lines: lines(r), report: r };
      },
    },
    argv,
  );

runAsBin(import.meta.url, main);
