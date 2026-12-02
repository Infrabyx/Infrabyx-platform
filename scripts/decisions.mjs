#!/usr/bin/env node
// Decision fragments (owner, 2 Dec 2026; R1-D-387 (3), R1-D-390). A PR records each new decision as
// one file, `docs/decisions/pending/<id>.md`, instead of appending a row to `docs/DECISIONS.md`, so
// that PRs stop colliding on the table's last line. `assemble` appends the pending fragments to the
// table, in date then id order, and deletes them; the version PR (`pnpm version-packages`) and the
// session's handover PR run it. A recorded row is never edited, removed or moved.
//
//   node scripts/decisions.mjs check [--base <git ref>]
//   node scripts/decisions.mjs assemble
//
// `check` parses the table and every fragment, refuses an id recorded twice, and proves that
// assembling would reproduce the table followed by exactly the fragments' rows. With `--base` (CI,
// on a pull request) it also compares with the base: every base row is still there, unchanged and in
// order; a row added to the table came from a fragment the base had pending and this change removed,
// rendered from it exactly; and no pending fragment disappeared without its row.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const TABLE = "docs/DECISIONS.md";
export const PENDING = "docs/decisions/pending";
const COLUMNS = 5; // Date | ID | Decision | Reason | Spec section affected
const ID = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = { Date: "date", Reason: "reason", "Spec section affected": "spec" };

/** Splits a table line into trimmed cells; `\|` is a literal pipe inside a cell. */
export function cells(line) {
  const inner = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => c.trim());
}

/** The decision rows of DECISIONS.md: every table line after the header's separator line. */
export function parseTable(text, where = TABLE) {
  const lines = text.split("\n");
  const sep = lines.findIndex((l) => /^\|\s*-+\s*\|/.test(l));
  if (sep < 1) throw new Error(`${where}: no decision table`);
  const head = cells(lines[sep - 1]);
  if (head.length !== COLUMNS || head[0] !== "Date" || head[1] !== "ID")
    throw new Error(`${where}: the table's header must be Date | ID | Decision | Reason | Spec`);
  const rows = [];
  for (let i = sep + 1; i < lines.length; i++) {
    const l = lines[i];
    // A note between rows (line 169 has one) is kept as it is; it is not a decision.
    if (!l.startsWith("|")) continue;
    const c = cells(l);
    // Some recorded rows have no fifth cell, or an unescaped pipe in their text; they are compared
    // cell for cell as they stand. Every row has at least a date, an id and the decision.
    if (c.length < 3) throw new Error(`${where}:${i + 1}: ${c.length} cells, not at least 3`);
    if (!DATE.test(c[0]) || !c[1]) throw new Error(`${where}:${i + 1}: no date and id`);
    rows.push({ line: i + 1, cells: c });
  }
  return rows;
}

const escapePipes = (s) => s.replace(/(?<!\\)\|/g, "\\|");

/** A fragment: `# <id>`, the list of fields, then the decision text (its lines joined). */
export function parseFragment(text, file) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const heading = /^# (\S+)\s*$/.exec(lines[0] ?? "");
  if (!heading) throw new Error(`${file}: the first line must be "# <id>"`);
  const f = { id: heading[1], file };
  let i = 1;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === "") {
      if (f.date && f.reason && f.spec) break;
      continue;
    }
    const m = /^- \*\*([^*]+):\*\* (.+)$/.exec(l);
    if (!m || !FIELDS[m[1]])
      throw new Error(
        `${file}:${i + 1}: expected "- **Date:**", "- **Reason:**" or "- **Spec section affected:**"`,
      );
    if (f[FIELDS[m[1]]]) throw new Error(`${file}:${i + 1}: ${m[1]} given twice`);
    f[FIELDS[m[1]]] = m[2].trim();
  }
  for (const [label, key] of Object.entries(FIELDS))
    if (!f[key]) throw new Error(`${file}: "- **${label}:**" is missing`);
  const body = lines
    .slice(i)
    .map((l) => l.trim())
    .filter(Boolean);
  if (body.some((l) => l.startsWith("|") || l.startsWith("#")))
    throw new Error(`${file}: the decision text is prose: no table rows or headings`);
  f.decision = body.join(" ");
  if (!f.decision) throw new Error(`${file}: the decision text is empty`);
  if (!ID.test(f.id)) throw new Error(`${file}: "${f.id}" is not a decision id`);
  if (!DATE.test(f.date) || Number.isNaN(Date.parse(`${f.date}T00:00:00Z`)))
    throw new Error(`${file}: Date "${f.date}" is not YYYY-MM-DD`);
  if (!file.endsWith(`/${f.id}.md`)) throw new Error(`${file}: the file must be named ${f.id}.md`);
  return f;
}

/** The table cells a fragment becomes. */
export const rowCells = (f) => [f.date, f.id, f.decision, f.reason, f.spec].map(escapePipes);
export const renderRow = (f) => `| ${rowCells(f).join(" | ")} |`;

/** Fragments in the order they are assembled: by date, then by id (numbers compared as numbers). */
export const ordered = (fragments) =>
  [...fragments].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id, "en", { numeric: true }),
  );

/** The pending fragments, read through `read(path)` from the names `list()` returns. */
export function readFragments(list, read) {
  return list()
    .filter((n) => n.endsWith(".md") && n !== "README.md")
    .map((n) => parseFragment(read(`${PENDING}/${n}`), `${PENDING}/${n}`));
}

const fsList = () => (existsSync(PENDING) ? readdirSync(PENDING) : []);
const fsRead = (p) => readFileSync(p, "utf8");

/** The table with the fragments' rows appended (unformatted). */
export function assembleText(table, fragments) {
  const rows = ordered(fragments).map(renderRow);
  return rows.length ? `${table.replace(/\n+$/, "")}\n${rows.join("\n")}\n` : table;
}

const sameCells = (a, b) => a.length === b.length && a.every((c, i) => c === b[i]);

/** Every check that needs only this tree. Returns a list of problems (empty when sound). */
export function checkTree(table, fragments) {
  const problems = [];
  const rows = parseTable(table);
  const recorded = new Map();
  for (const r of rows) {
    const id = r.cells[1];
    if (recorded.has(id)) problems.push(`${TABLE}:${r.line}: ${id} is recorded twice`);
    recorded.set(id, r);
  }
  const seen = new Set();
  for (const f of fragments) {
    if (recorded.has(f.id)) problems.push(`${f.file}: ${f.id} is already in ${TABLE}`);
    if (seen.has(f.id)) problems.push(`${f.file}: ${f.id} is pending twice`);
    seen.add(f.id);
  }
  // Assembling reproduces the table, then exactly the fragments' rows, in order.
  const after = parseTable(assembleText(table, fragments), `${TABLE} (assembled)`);
  const want = [...rows.map((r) => r.cells), ...ordered(fragments).map(rowCells)];
  if (after.length !== want.length || !after.every((r, i) => sameCells(r.cells, want[i])))
    problems.push(`${TABLE}: assembling the pending fragments does not reproduce them exactly`);
  return problems;
}

const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 << 20,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The checks against the base of a pull request. */
export function checkAgainstBase(base, head) {
  const problems = [];
  const baseRows = parseTable(base.table, `${TABLE} at the base`);
  const headRows = parseTable(head.table);
  const headIds = headRows.map((r) => r.cells[1]);
  // Nothing recorded is lost, edited or moved: the base's rows are the head's first rows.
  baseRows.forEach((r, i) => {
    const h = headRows[i];
    if (!h || h.cells[1] !== r.cells[1]) {
      const at = headIds.indexOf(r.cells[1]);
      problems.push(
        at < 0
          ? `${TABLE}: ${r.cells[1]} was removed; a recorded decision is never removed`
          : `${TABLE}: ${r.cells[1]} moved; recorded decisions are never reordered`,
      );
    } else if (!sameCells(h.cells, r.cells))
      problems.push(`${TABLE}:${h.line}: ${r.cells[1]} was edited; record a new decision instead`);
  });
  if (problems.length) return problems;
  // Rows added here came from fragments the base had pending and this change assembled.
  const basePending = new Map(base.fragments.map((f) => [f.id, f]));
  const headPending = new Set(head.fragments.map((f) => f.id));
  const added = headRows.slice(baseRows.length);
  const assembled = [];
  for (const r of added) {
    const f = basePending.get(r.cells[1]);
    if (!f)
      problems.push(
        `${TABLE}:${r.line}: ${r.cells[1]} was added to the table directly; write ${PENDING}/${r.cells[1]}.md instead`,
      );
    else if (headPending.has(f.id))
      problems.push(`${TABLE}:${r.line}: ${f.id} is in the table and still pending`);
    else if (!sameCells(r.cells, rowCells(f)))
      problems.push(`${TABLE}:${r.line}: ${f.id} differs from its fragment; run the assembler`);
    else assembled.push(f);
  }
  if (
    assembled.length &&
    !sameCells(
      assembled.map((f) => f.id),
      ordered(assembled).map((f) => f.id),
    )
  )
    problems.push(`${TABLE}: the assembled rows are not in date and id order`);
  // A pending fragment never disappears without its row.
  const addedIds = new Set(added.map((r) => r.cells[1]));
  for (const f of base.fragments)
    if (!headPending.has(f.id) && !addedIds.has(f.id))
      problems.push(`${f.file}: removed without its row in ${TABLE}; a decision is never lost`);
  return problems;
}

function baseState(ref) {
  const table = git("show", `${ref}:${TABLE}`);
  let names = [];
  try {
    names = git("ls-tree", "--name-only", `${ref}:${PENDING}`).split("\n").filter(Boolean);
  } catch {
    names = []; // the base has no pending fragments directory yet
  }
  const fragments = readFragments(
    () => names,
    (p) => git("show", `${ref}:${p}`),
  );
  return { table, fragments };
}

async function format(text, filepath) {
  const prettier = await import("prettier");
  const options = (await prettier.resolveConfig(filepath)) ?? {};
  return prettier.format(text, { ...options, filepath });
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === "check") {
    const at = rest.indexOf("--base");
    const ref = at >= 0 ? rest[at + 1] : undefined;
    if (at >= 0 && !ref) throw new Error("--base needs a git ref");
    const head = { table: fsRead(TABLE), fragments: readFragments(fsList, fsRead) };
    const problems = checkTree(head.table, head.fragments);
    if (ref) problems.push(...checkAgainstBase(baseState(ref), head));
    if (problems.length) {
      for (const p of problems) console.error(`decisions: ${p}`);
      process.exit(1);
    }
    console.log(
      `decisions: ${parseTable(head.table).length} recorded, ${head.fragments.length} pending${ref ? `, consistent with ${ref}` : ""}`,
    );
    return;
  }
  if (command === "assemble") {
    const table = fsRead(TABLE);
    const fragments = readFragments(fsList, fsRead);
    const problems = checkTree(table, fragments);
    if (problems.length) throw new Error(problems.join("\n"));
    if (!fragments.length) {
      console.log("decisions: nothing pending");
      return;
    }
    writeFileSync(TABLE, await format(assembleText(table, fragments), TABLE));
    for (const f of fragments) unlinkSync(f.file);
    console.log(
      `decisions: assembled ${ordered(fragments)
        .map((f) => f.id)
        .join(", ")}`,
    );
    return;
  }
  throw new Error("usage: decisions.mjs check [--base <ref>] | assemble");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  main(process.argv.slice(2)).catch((e) => {
    console.error(`decisions: ${e.message}`);
    process.exit(1);
  });
