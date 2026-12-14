#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Infrabyx
//
// Offline verifier for an Infrabyx archive (archive standard 1.0 and 1.1). It needs only Node.js 20
// or later and no network. It checks:
//   1. every file listed in "00 Start Here/manifest.json" exists with the listed size and SHA-256,
//      and no other file is present (besides manifest.json, manifest.json.jws, export-manifest.csv);
//   2. the pack-level SHA-256 over the sorted "path sha256" lines;
//   3. the detached JWS signature in manifest.json.jws over manifest.json (ES256), with the public
//      key in "00 Start Here/verify/export-signing-key.jwk.json" (compare its fingerprint with the
//      one printed in README.txt);
//   4. each dataset CSV's header against its JSON Schema, and its row count against the control
//      totals;
//   5. the audit trail hash chains (entry_hash = sha256(prev_hash "\n" JCS(entry))), lane by lane;
//   6. (standard 1.1) the JSONL row counts of an incremental's changes/ and reversals/ against the
//      control totals.
//   7. (restricted folders) each encrypted folder is listed and hashed like any other file, so the
//      checks above cover it without its key.
// With --key <key> (the base64url data key released to the requester) it also opens the restricted
// folder whose key fingerprint matches: it checks the AES-256-GCM tag, the decrypted ZIP's SHA-256,
// the inner manifest's SHA-256 and every file inside (hashes, CSV headers, row counts), and with
// --out <folder> writes the folder's files there.
// With --chain it checks every archive named, oldest first, and that they form one chain: it starts
// with a FULL archive (a 1.0 archive counts as one), and each incremental names its predecessor's
// archive id and pack SHA-256, starts where the predecessor ended (since = its as_of) and is next in
// sequence (chain_seq), for the same tenant and scope.
//
// Usage: node verify.mjs [path to the archive folder]   (default: two folders up from this file)
//        node verify.mjs --chain <archive folder> <archive folder> ...   (oldest first)
//        node verify.mjs [archive folder] --key <key> [--out <folder>]
// Exit code 0 when every check passes, 1 otherwise. A failure names its reason where FinbyxCl has
// one (export_control_total_mismatch, export_chain_broken).
import { createDecipheriv, createHash, createPublicKey, verify } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const b64u = (b) => Buffer.from(b).toString("base64url");

function walk(root, dir = root) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(root, p));
    else out.push(relative(root, p).split(sep).join("/"));
  }
  return out;
}

/** RFC 8785 for the JSON this archive contains (strings, integers, booleans, null, arrays, objects). */
function jcs(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(jcs).join(",")}]`;
  const keys = Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((k) => `${JSON.stringify(k)}:${jcs(v[k])}`).join(",")}}`;
}

function csvHeader(buf) {
  let s = buf.toString("utf8");
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const line = s.slice(0, s.indexOf("\r\n"));
  return line.split(",").map((c) => c.replace(/^"|"$/g, "").replace(/""/g, '"'));
}

function csvRowCount(buf) {
  let s = buf.toString("utf8");
  let rows = 0;
  let inQuote = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') inQuote = !inQuote;
    else if (!inQuote && c === "\n") rows += 1;
  }
  return rows - 1;
}

/** Every check of one archive folder: its failures, its manifest and its audit event count. */
function verifyArchive(root) {
  const start = join(root, "00 Start Here");
  const failures = [];
  const fail = (m) => failures.push(m);
  const manifestBytes = readFileSync(join(start, "manifest.json"));
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  const RESERVED = new Set([
    "00 Start Here/manifest.json",
    "00 Start Here/manifest.json.jws",
    "00 Start Here/export-manifest.csv",
  ]);

  // 1. Files, sizes and hashes.
  const listed = new Map(manifest.files.map((f) => [f.path, f]));
  for (const f of manifest.files) {
    let b;
    try {
      b = readFileSync(join(root, ...f.path.split("/")));
    } catch {
      fail(`missing file: ${f.path}`);
      continue;
    }
    if (b.length !== f.bytes) fail(`size differs: ${f.path}`);
    if (sha256(b) !== f.sha256) fail(`SHA-256 differs: ${f.path}`);
  }
  for (const p of walk(root)) if (!listed.has(p) && !RESERVED.has(p)) fail(`unlisted file: ${p}`);

  // 2. Pack hash.
  const lines = [...manifest.files]
    .map((f) => `${f.path} ${f.sha256}\n`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .join("");
  if (sha256(Buffer.from(lines, "utf8")) !== manifest.pack_sha256) fail("pack SHA-256 differs");

  // 3. Signature.
  try {
    const jws = readFileSync(join(start, "manifest.json.jws"), "utf8").trim();
    const [h, p, s] = jws.split(".");
    const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8"));
    const jwk = JSON.parse(
      readFileSync(join(start, "verify", "export-signing-key.jwk.json"), "utf8"),
    );
    if (p !== "" || header.alg !== "ES256") fail("manifest.json.jws is not a detached ES256 JWS");
    else if (header.kid !== manifest.signature.kid || header.kid !== jwk.kid)
      fail("the signing key id does not match the manifest");
    else {
      const key = createPublicKey({
        key: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
        format: "jwk",
      });
      const ok = verify(
        "sha256",
        Buffer.from(`${h}.${b64u(manifestBytes)}`, "ascii"),
        { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(s, "base64url"),
      );
      if (!ok) fail("the manifest signature does not verify");
    }
  } catch (e) {
    fail(`signature check failed: ${e.message}`);
  }

  // 4. CSV headers and row counts (every data folder of the archive's folder profile).
  for (const f of manifest.files) {
    const m = /^(?!00 Start Here\/)[^/]+\/([a-z0-9_]+)\.csv$/.exec(f.path);
    if (!m) continue;
    const name = m[1];
    const csv = readFileSync(join(root, ...f.path.split("/")));
    const schema = JSON.parse(readFileSync(join(start, "schemas", `${name}.schema.json`), "utf8"));
    const header = csvHeader(csv);
    if (header.join(",") !== Object.keys(schema.properties).join(","))
      fail(`CSV header does not match its schema: ${name}`);
    const total = manifest.control_totals[name];
    if (total !== undefined && csvRowCount(csv) !== total)
      fail(`row count differs from control totals: ${name} (export_control_total_mismatch)`);
  }

  // 6. An incremental's changes/ and reversals/ (standard 1.1).
  for (const f of manifest.files) {
    const m = /^(changes|reversals)\/([a-z0-9_]+)\.jsonl$/.exec(f.path);
    if (!m) continue;
    const total = manifest.control_totals[`${m[1]}.${m[2]}`];
    const lines = readFileSync(join(root, ...f.path.split("/")), "utf8")
      .split("\n")
      .filter(Boolean).length;
    if (total === undefined || lines !== total)
      fail(
        `row count differs from control totals: ${m[1]}/${m[2]} (export_control_total_mismatch)`,
      );
  }

  // 5. Audit chain.
  const HASHED = [
    "action",
    "actor_id",
    "actor_type",
    "after_digest",
    "before_digest",
    "corrects_id",
    "id",
    "ip_hash",
    "occurred_at",
    "resource_id",
    "resource_type",
    "seq",
    "tenant_id",
    "trace_id",
    "ua_hash",
  ];
  const audit = manifest.files
    .map((f) => f.path)
    .filter((p) => /^02 Audit Trail\/audit-events-\d{4}-\d{2}\.jsonl$/.test(p))
    .sort();
  // Since audit/0006 (REF-EXPORT-1.4) a tenant's ledger is a set of lanes, each its own chain; an
  // entry without a lane is lane 0 at its seq. The monthly files split by time, so every entry is
  // read first and each lane checked in seq order, which is its order in the lane.
  const entries = [];
  for (const p of audit) {
    for (const line of readFileSync(join(root, ...p.split("/")), "utf8").split("\n")) {
      if (line) entries.push(JSON.parse(line));
    }
  }
  entries.sort((a, b) => Number(a.seq) - Number(b.seq));
  const lanes = new Map();
  let count = 0;
  for (const e of entries) {
    count += 1;
    const laned = e.lane !== undefined && e.lane !== null;
    const lane = laned ? Number(e.lane) : 0;
    const pos = laned ? Number(e.lane_seq) : Number(e.seq);
    const prev = lanes.get(lane);
    if (prev && e.prev_hash !== prev.hash)
      fail(`audit chain broken before seq ${e.seq} (lane ${lane})`);
    if (prev && pos !== prev.pos + 1) fail(`audit sequence gap before seq ${e.seq} (lane ${lane})`);
    const body = {};
    for (const k of HASHED) body[k] = e[k];
    // The branch joins the hash only when set (audit/0004, REF-EXPORT-1.3), as in the ledger chain,
    // and so do the lane and its position (audit/0006, REF-EXPORT-1.4).
    if (e.branch_id !== undefined && e.branch_id !== null) body.branch_id = e.branch_id;
    // Business ids join it only when set too (audit/0010, REF-EXPORT-1.6), in their stored order.
    if (e.business_ids !== undefined && e.business_ids !== null) body.business_ids = e.business_ids;
    if (laned) {
      body.lane = lane;
      body.lane_seq = pos;
    }
    if (sha256(Buffer.from(`${e.prev_hash}\n${jcs(body)}`, "utf8")) !== e.entry_hash)
      fail(`audit entry hash differs at seq ${e.seq}`);
    lanes.set(lane, { pos, hash: e.entry_hash });
  }
  if (
    manifest.control_totals.audit_event !== undefined &&
    count !== manifest.control_totals.audit_event
  )
    fail("audit event count differs from control totals (export_control_total_mismatch)");
  return { failures, manifest, count };
}

/** The entries of a ZIP (stored or DEFLATE, no ZIP64), by name. */
function readZip(buf) {
  const files = new Map();
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("not a ZIP");
  const n = buf.readUInt16LE(end + 10);
  let off = buf.readUInt32LE(end + 16);
  for (let k = 0; k < n; k += 1) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error("bad ZIP directory");
    const method = buf.readUInt16LE(off + 10);
    const size = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extra = buf.readUInt16LE(off + 30);
    const comment = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString("utf8");
    const lName = buf.readUInt16LE(local + 26);
    const lExtra = buf.readUInt16LE(local + 28);
    const start = local + 30 + lName + lExtra;
    const body = buf.subarray(start, start + size);
    files.set(name, method === 0 ? Buffer.from(body) : inflateRawSync(body));
    off += 46 + nameLen + extra + comment;
  }
  return files;
}

/**
 * Open the restricted folder whose key fingerprint matches `keyText` (a base64url 32-byte key):
 * decrypt, check the inner ZIP and every file in it, and write them under `out` when given.
 */
function openRestricted(root, manifest, keyText, out) {
  const failures = [];
  const fail = (m) => failures.push(m);
  const key = Buffer.from(keyText ?? "", "base64url");
  if (key.length !== 32)
    return { failures: ["--key is not a 32-byte base64url key"], opened: null };
  const entry = (manifest.restricted_folders ?? []).find((r) => r.key_sha256 === sha256(key));
  if (!entry)
    return { failures: ["the key opens no restricted folder of this archive"], opened: null };
  const sealed = readFileSync(join(root, ...entry.file.split("/")));
  let zip;
  try {
    const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(`${manifest.archive_id}\n${entry.folder}\n${entry.class}`, "utf8"));
    d.setAuthTag(sealed.subarray(sealed.length - 16));
    zip = Buffer.concat([d.update(sealed.subarray(12, sealed.length - 16)), d.final()]);
  } catch {
    return {
      failures: [`restricted folder ${entry.folder} does not decrypt with this key`],
      opened: null,
    };
  }
  if (sha256(zip) !== entry.plaintext_sha256)
    fail(`restricted folder ${entry.folder}: SHA-256 differs`);
  const all = readZip(zip);
  const prefix = `${entry.folder}/`;
  const inner = new Map();
  for (const [p, b] of all) {
    if (!p.startsWith(prefix)) fail(`restricted folder ${entry.folder}: entry outside it: ${p}`);
    else inner.set(p.slice(prefix.length), b);
  }
  const mBytes = inner.get("manifest.json");
  if (!mBytes || sha256(mBytes) !== entry.inner_manifest_sha256) {
    fail(`restricted folder ${entry.folder}: inner manifest differs`);
    return { failures, opened: entry };
  }
  const m = JSON.parse(mBytes.toString("utf8"));
  if (m.archive_id !== manifest.archive_id || m.folder !== entry.folder || m.class !== entry.class)
    fail(`restricted folder ${entry.folder}: inner manifest names another archive or folder`);
  const listed = new Set(m.files.map((f) => f.path));
  for (const f of m.files) {
    const b = inner.get(f.path);
    if (!b) fail(`restricted folder ${entry.folder}: missing file ${f.path}`);
    else if (b.length !== f.bytes || sha256(b) !== f.sha256)
      fail(`restricted folder ${entry.folder}: SHA-256 differs: ${f.path}`);
  }
  for (const p of inner.keys())
    if (p !== "manifest.json" && !listed.has(p))
      fail(`restricted folder ${entry.folder}: unlisted file ${p}`);
  for (const f of m.files) {
    const c = /^([a-z0-9_]+)\.csv$/.exec(f.path);
    if (!c) continue;
    const csv = inner.get(f.path);
    const schemaBytes = inner.get(`schemas/${c[1]}.schema.json`);
    if (!csv || !schemaBytes) continue;
    const schema = JSON.parse(schemaBytes.toString("utf8"));
    if (csvHeader(csv).join(",") !== Object.keys(schema.properties).join(","))
      fail(`restricted folder ${entry.folder}: CSV header does not match its schema: ${c[1]}`);
    const total = m.control_totals[c[1]];
    if (total !== undefined && csvRowCount(csv) !== total)
      fail(
        `restricted folder ${entry.folder}: row count differs from control totals: ${c[1]} (export_control_total_mismatch)`,
      );
  }
  if (out && !failures.length) {
    for (const [p, b] of inner) {
      const dest = join(out, entry.folder, ...p.split("/"));
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, b);
    }
  }
  return { failures, opened: entry };
}

/** The chain links between archives, oldest first (standard 1.1; a 1.0 archive is a FULL at 0). */
function chainFailures(list) {
  const out = [];
  const kind = (m) => m.kind ?? "FULL";
  const seq = (m) => m.chain_seq ?? 0;
  list.forEach(({ root, manifest: m }, i) => {
    const name = `${root}`;
    if (i === 0) {
      if (kind(m) !== "FULL")
        out.push(`${name}: the chain does not start with a FULL archive (export_chain_broken)`);
      return;
    }
    const p = list[i - 1].manifest;
    const broken = (why) => out.push(`${name}: ${why} (export_chain_broken)`);
    if (kind(m) === "FULL") broken("a FULL archive inside the chain");
    if (m.tenant_id !== p.tenant_id) broken("another tenant than its predecessor");
    if (m.scope?.type !== p.scope?.type || (m.scope?.ref ?? null) !== (p.scope?.ref ?? null))
      broken("another scope than its predecessor");
    if (m.predecessor_archive_id !== p.archive_id)
      broken("its predecessor is not the archive before it");
    if (m.predecessor_pack_sha256 !== p.pack_sha256)
      broken("its predecessor's pack SHA-256 differs");
    if (m.since !== p.as_of) broken("its window does not start where the predecessor ended");
    if (seq(m) !== seq(p) + 1) broken(`chain_seq ${seq(m)} does not follow ${seq(p)}`);
  });
  return out;
}

const raw = process.argv.slice(2);
const option = (name) => {
  const k = raw.indexOf(name);
  if (k < 0) return undefined;
  const v = raw[k + 1];
  raw.splice(k, 2);
  return v ?? "";
};
const keyText = option("--key");
const outDir = option("--out");
const argv = raw;
const chained = argv[0] === "--chain";
const roots = chained
  ? argv.slice(1).map((r) => resolve(r))
  : [resolve(argv[0] ?? join(here, "..", ".."))];
if (
  !roots.length ||
  (chained && keyText !== undefined) ||
  (outDir !== undefined && keyText === undefined)
) {
  console.error(
    "usage: node verify.mjs [archive folder] [--key <key> [--out <folder>]] | --chain <archive folder> ...",
  );
  process.exit(2);
}
const results = roots.map((root) => ({ root, ...verifyArchive(root) }));
const failures = results.flatMap((r) =>
  r.failures.map((f) => (results.length > 1 ? `${r.root}: ${f}` : f)),
);
if (chained) failures.push(...chainFailures(results));
let opened = null;
if (keyText !== undefined) {
  const r = openRestricted(
    results[0].root,
    results[0].manifest,
    keyText,
    outDir && resolve(outDir),
  );
  failures.push(...r.failures);
  opened = r.opened;
}
const files = results.reduce((n, r) => n + r.manifest.files.length, 0);
const count = results.reduce((n, r) => n + r.count, 0);

if (failures.length) {
  for (const f of failures) console.error(`FAIL ${f}`);
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
console.log(
  chained
    ? `OK: a chain of ${results.length} archives, ${files} files, signatures, control totals and ${count} audit events verified`
    : `OK: ${files} files, signature, control totals and ${count} audit events verified`,
);
if (opened)
  console.log(
    `OK: restricted folder ${opened.folder} (${opened.class}) opened and verified${outDir ? `, written to ${resolve(outDir)}` : ""}`,
  );
