#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Infrabyx
//
// Checks the tables whose rows change in place, over a chain of archives. It needs only Node.js 20
// or later and no network. Run `verify.mjs --chain` first: it checks every file against the signed
// manifests.
//
// An incremental carries the rows changed in its window and, in `changes/<table>-ids.csv`, the ids of
// every row there was. Read one after the other, each row that the list does not name taken out, the
// archives give exactly the rows of the last list. A row that no archive holds was added or changed
// without its "last changed" column being set.
//
// Usage: node verify-changes.mjs <full archive> <incremental> ...   (oldest first)
// Exit code 0 when nothing is missing, 1 otherwise.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const roots = process.argv.slice(2);
if (roots.length < 2) {
  console.error("usage: node verify-changes.mjs <full archive> <incremental> ...   (oldest first)");
  process.exit(2);
}

/** The values of a CSV with one column, its header first. */
function oneColumn(text) {
  const out = [];
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (at < text.length) {
    let v = "";
    if (text[at] === '"') {
      for (at += 1; at < text.length; at += 1) {
        if (text[at] !== '"') v += text[at];
        else if (text[at + 1] === '"') {
          v += '"';
          at += 1;
        } else break;
      }
      at = text.indexOf("\r\n", at);
    } else {
      const end = text.indexOf("\r\n", at);
      v = text.slice(at, end < 0 ? undefined : end);
      at = end;
    }
    out.push(v);
    if (at < 0) break;
    at += 2;
  }
  return out;
}

const archives = roots.map((root) => {
  const read = (p) => readFileSync(join(root, ...p.split("/")), "utf8");
  const manifest = JSON.parse(read("00 Start Here/manifest.json"));
  return { root, read, manifest, paths: manifest.files.map((f) => f.path) };
});
const LIST = /^changes\/([a-z0-9_]+)-ids\.csv$/;
const tables = new Set(archives.flatMap((a) => a.paths.flatMap((p) => LIST.exec(p)?.[1] ?? [])));
let failed = 0;
for (const name of [...tables].sort()) {
  let rows = null;
  let gone = 0;
  const idsOf = (a, path, column) =>
    a
      .read(path)
      .split("\n")
      .filter(Boolean)
      .map((l) => String(JSON.parse(l)[column]));
  // The name of the id column is the header of the lists.
  const first = archives.find((a) => a.paths.includes(`changes/${name}-ids.csv`));
  const column = oneColumn(first.read(`changes/${name}-ids.csv`))[0];
  for (const a of archives) {
    const whole = a.paths.find((p) => {
      const at = p.split("/");
      return at.length === 2 && at[1] === `${name}.jsonl` && !/^(changes|reversals)$/.test(at[0]);
    });
    if (whole) rows = new Set(idsOf(a, whole, column));
    const list = `changes/${name}-ids.csv`;
    if (whole || !a.paths.includes(list)) continue;
    const ids = oneColumn(a.read(list)).slice(1);
    if (ids.length !== a.manifest.control_totals[`ids.${name}`]) {
      failed += 1;
      console.error(`FAIL ${a.root}: the list of ${name} differs from its control total`);
    }
    const have = rows ?? new Set();
    for (const id of idsOf(a, `changes/${name}.jsonl`, column)) have.add(id);
    const now = new Set(ids);
    const missing = ids.filter((id) => !have.has(id)).length;
    if (missing) {
      failed += 1;
      console.error(`FAIL ${a.root}: ${missing} row(s) of ${name} are in no archive of the chain`);
    }
    for (const id of have)
      if (!now.has(id)) {
        have.delete(id);
        gone += 1;
      }
    rows = have;
  }
  console.log(`${name}: ${rows.size} row(s) now, ${gone} deleted since the first archive`);
}
if (failed) process.exit(1);
console.log(
  `OK: ${tables.size} table(s) whose rows change in place, over ${archives.length} archives`,
);
