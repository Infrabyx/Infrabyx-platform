// Builds the data of `returnsKernelContractCases` (packages/testing/src/returns-kernel/golden-data.ts):
// the golden fixtures' inputs and the oracle's outputs (test/fixtures; plan §3.4, FR-P11-04), with the
// oracle's messages turned into the kernel's codes (test/oracle-codes.json; findings are compared by
// code and position, never by message or value, owner R1-D-401 (5)). Nothing here is computed by the
// kernel. Run from the repository root, then format the output:
//   node packages/returns-kernel/scripts/contract-cases.mjs
//   pnpm exec prettier --write packages/testing/src/returns-kernel/golden-data.ts
// Every fixture is checked against test/fixtures/SHA256SUMS before it is read.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FIX = fileURLToPath(new URL("../test/fixtures/", import.meta.url));
const OUT = fileURLToPath(
  new URL("../../testing/src/returns-kernel/golden-data.ts", import.meta.url),
);
const CODES = JSON.parse(
  readFileSync(new URL("../test/oracle-codes.json", import.meta.url), "utf8"),
);
const SUMS = readFileSync(`${FIX}SHA256SUMS`, "utf8");
const sha = (b) => createHash("sha256").update(b).digest("hex");

function read(rel) {
  const b = readFileSync(`${FIX}${rel}`);
  const line = SUMS.split("\n").find((l) => l.slice(66) === rel);
  if (!line || line.slice(0, 64) !== sha(b)) throw new Error(`${rel} does not match SHA256SUMS`);
  return b;
}
const text = (rel) => read(rel).toString("utf8");
const json = (rel) => JSON.parse(text(rel));

function code(table, message, field) {
  for (const [re, c] of table) {
    const [f, m] = re.includes(": ") ? re.split(": ") : [undefined, re];
    if ((f === undefined || f === field) && new RegExp(`^${m}`).test(message)) return c;
  }
  throw new Error(`no code for the oracle's message ${field ?? ""}: ${message}`);
}

/** The commercial checker's messages that the month-end and weekly files carry. */
function commercialFinding(msg, severity) {
  const m = /^line (\d+) \((\w+)\): non-ASCII/.exec(msg);
  if (!m) throw new Error(`unmapped oracle message: ${msg}`);
  return { code: "non_ascii", severity, line: Number(m[1]), segment: m[2] };
}
const commercialFindings = (r) => [
  ...r.errors.map((e) => commercialFinding(e, "error")),
  ...r.warnings.map((w) => commercialFinding(w, "warning")),
];

const iso = (d) => `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`;
const MEMBERS = {
  cibil: "NB12345671",
  crif: "HM00012345",
  equifax: "EQ00012345",
  experian: "EX00012345",
};

function workbook(rel) {
  const w = json(rel);
  return {
    referenceDate: iso(w.header[4]),
    createdOn: iso(w.header[3]),
    cycle: w.header[5],
    members: MEMBERS,
    rows: w.rows.map((r) => ({
      accountKey: r.accountKey,
      segment: r.segment,
      cells: r.cells.slice(1),
    })),
  };
}

const files = (dir) =>
  readdirSync(`${FIX}${dir}`)
    .sort()
    .map((f) => ({ fileName: f, text: text(`${dir}${f}`) }));

const meChecks = json("cic/commercial/me/checks.json");
const monthEnd = {
  input: workbook("cic/commercial/me/input.json"),
  files: files("cic/commercial/me/fanout/").map((f) => ({
    ...f,
    findings: commercialFindings(meChecks[f.fileName]),
  })),
};
const reasons = json("cic/commercial/w1/reasons.json");
const incremental = files("cic/commercial/w1/incremental/");
const weekly = {
  input: workbook("cic/commercial/w1/input.json"),
  previous: {
    fileName: "Commercial-ME-30112026-NB12345671.tap",
    text: text("cic/commercial/me/build-NB12345671.tap"),
  },
  files: incremental.filter((f) => !f.fileName.endsWith(".csv")),
  reasonsCsv: incremental.find((f) => f.fileName.endsWith(".csv")),
  reasons: reasons.reasons,
  missing: reasons.missing,
};

const CONSUMER = [
  ["test-cic", "2026-12-03T10:15:00", false],
  ["half-up", "2026-12-03T10:16:30", false],
  ["record-per-line", "2026-12-03T10:17:00", true],
  ["rules", "2026-12-03T10:18:00", false],
];
const consumerFindings = (list, offset) =>
  list.map(([row, , sev, field, msg]) => ({
    record: row - offset,
    code: code(CODES.consumerFindings, msg, field),
    severity: sev === "REJECT" ? "error" : "warning",
  }));
const consumer = CONSUMER.map(([name, createdAt, recordPerLine]) => {
  const r = json(`cic/consumer/${name}/result.json`);
  return {
    name,
    input: {
      referenceDate: "2026-11-30",
      createdAt,
      cycle: "ME",
      recordPerLine,
      member: { id: "NB12345671", shortName: "ILLUSTRATIVE FIN" },
      csv: text(`cic/consumer/${name}/input.csv`).replace(/^\uFEFF/, ""),
    },
    file: { fileName: r.file, text: text(`cic/consumer/${name}/${r.file}`) },
    findings: consumerFindings(r.findings, 1),
    duplicates: r.duplicates.map(([row]) => row - 1),
  };
});
const consumerChecks = ["check", "rules-check"].map((name) => {
  const r = json(`cic/consumer/${name}/findings.json`);
  return {
    name,
    file: { fileName: `${name}.txt`, text: text(`cic/consumer/${name}/unchecked.txt`) },
    records: r.records,
    findings: consumerFindings(r.findings, 0),
  };
});
const normCases = json("cic/commercial/norm.json").map((c) => ({
  segment: c.segment,
  values: c.in,
  fields: c.out.slice(1),
  findings: c.findings.map(([sev, name, msg]) => ({
    name,
    code: code(CODES.commercialNorm, msg),
    severity: sev === "REJECT" ? "error" : "warning",
  })),
}));

/** Every character outside printable ASCII as a \u escape, so the source shows each one. */
const escape = (s) =>
  s.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const data = {
  fixtures: sha(Buffer.from(SUMS)),
  oracle: json("cic/oracle.json").copy,
  rounding: json("cic/oracle.json").rounding,
  commercial: { monthEnd, weekly, norm: { pack: "ucrf-commercial-3.11", cases: normCases } },
  consumer: { pack: "ucrf-consumer-3.75", files: consumer, checks: consumerChecks },
};

writeFileSync(
  OUT,
  `// GENERATED by packages/returns-kernel/scripts/contract-cases.mjs from the kernel's golden fixtures
// (packages/returns-kernel/test/fixtures, the owner's Returns Desk oracle with half-up rounding,
// R1-D-401 (2)); do not edit. Fictitious data only: every name, identifier and amount is invented.
export const RETURNS_KERNEL_GOLDEN = ${escape(JSON.stringify(data))} as const;
`,
);
console.log(`written ${OUT}`);
