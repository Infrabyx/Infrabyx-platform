#!/usr/bin/env node
// infrabyx-crowd <plan.mjs> [--out report.json] (common part C2; R1-D-728).
import { planCli, runAsBin } from "../plan-file.js";
import { runCrowd, type CrowdOptions, type CrowdReport } from "./index.js";

const HELP = `usage: infrabyx-crowd <plan.mjs> [--out report.json]

The file's default export (or what its default function gives) is the test:
  { baseUrl, journeys: [{ name, visit: async (v) => { await v.get("/"); await v.think(); } }],
    visitors, seconds, rampSeconds?, limits?: { p95Ms, p99Ms, failedShare, perSecond } }
Only for a system that is yours and that customers do not use.

Exit status: 0 within the limits; 1 not; 2 nothing is proven.
`;

const lines = (r: CrowdReport): string[] => [
  r.ok ? "The crowd test passed." : "The crowd test did not pass:",
  ...r.problems.map((p) => `  - ${p}`),
  `${r.visitors} visitors, ${r.seconds} seconds, ${r.requests} answers (${r.perSecond} a second), ${r.failed} wrong`,
  `Half of the answers within ${r.p50Ms} ms, 95 of 100 within ${r.p95Ms} ms, 99 of 100 within ${r.p99Ms} ms`,
  ...r.steps
    .slice(0, 20)
    .map((s) => `  ${s.name}: ${s.requests}, ${s.failed} wrong, 95 of 100 within ${s.p95Ms} ms`),
];

export const main = (argv: string[]): Promise<number> =>
  planCli<CrowdOptions>(
    {
      name: "infrabyx-crowd",
      help: HELP,
      run: async (plan) => {
        const report = await runCrowd(plan);
        return { ok: report.ok, lines: lines(report), report };
      },
    },
    argv,
  );

runAsBin(import.meta.url, main);
