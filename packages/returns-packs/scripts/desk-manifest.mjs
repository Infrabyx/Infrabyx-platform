// Writes src/desk-manifest.json: each desk pack's id, version and SHA-256 (RFC 8785 canonical JSON). Run it
// after a desk pack changes: node packages/returns-packs/scripts/desk-manifest.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { canonicalDigest } from "@infrabyx/crypto";

const SRC = new URL("../src/", import.meta.url);
const packs = ["packs/nbfc-returns-rules-1.json", "packs/dnbs02-working-1.json"].map((file) => {
  const data = JSON.parse(readFileSync(new URL(file, SRC), "utf8"));
  return { file, id: data.id, packVersion: data.packVersion, sha256: canonicalDigest(data) };
});
const manifest = { packs, schema: "infrabyx.returns-packs.desk-manifest/1" };
writeFileSync(new URL("desk-manifest.json", SRC), `${JSON.stringify(manifest, null, 2)}\n`);
