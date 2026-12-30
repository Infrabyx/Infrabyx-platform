#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Infrabyx
//
// Checks an archive that has further ZIP files (parts). It needs only Node.js 20 or later and no
// network. It first runs verify.mjs, beside it, which checks the archive itself and the signature of
// its manifest. Then it checks the parts that the signed manifest names: each must be in the folder
// you give, with the listed size and SHA-256. The file names do not matter, only the content.
//
// Usage: node verify-parts.mjs <folder with the ZIP files of the parts>
// Exit code 0 when every check passes, 1 otherwise.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
if (process.argv.length !== 3) {
  console.error("usage: node verify-parts.mjs <folder with the ZIP files of the parts>");
  process.exit(2);
}
const folder = resolve(process.argv[2]);
const own = spawnSync(process.execPath, [join(here, "verify.mjs")], { stdio: "inherit" });
if (own.status !== 0) process.exit(1);

const manifest = JSON.parse(readFileSync(join(here, "..", "manifest.json"), "utf8"));
const parts = manifest.parts ?? [];
const sizes = new Set(parts.map((p) => p.bytes));

async function sha256Of(file) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}

const found = new Set();
for (const name of readdirSync(folder).sort()) {
  const file = join(folder, name);
  const s = statSync(file);
  // Only a file of a listed size can be a part, so nothing else is read.
  if (s.isFile() && sizes.has(s.size)) found.add(await sha256Of(file));
}
const missing = parts.filter((p) => !found.has(p.sha256));
if (missing.length) {
  for (const p of missing)
    console.error(
      `FAIL part ${p.number} is missing or was changed: ${p.file} (SHA-256 ${p.sha256})`,
    );
  console.error(`${missing.length} of ${parts.length} part(s) failed`);
  process.exit(1);
}
const files = parts.reduce((n, p) => n + p.files, 0);
console.log(`OK: ${parts.length} part(s) with ${files} file(s) are complete and unchanged`);
