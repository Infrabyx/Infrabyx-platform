// Deterministic package.json in what the platform publishes (owner answer of 1 Dec 2026,
// R1-D-373 (4); R1-D-385). pnpm resolves `workspace:` ranges while it packs, and the order it
// writes the resolved keys in follows the order they resolve, so a rebuild at the release commit
// gave 14 of 16 tarballs whose only difference from the registry's was the order of their
// `@infrabyx/*` dependency keys (release run 455, `registry-dist` run 29). This resolves every
// `workspace:` range to the version pnpm would write, in place and in the source's key order,
// before anything is packed. Run by `pnpm release` (release.yml) and by registry-dist's
// reproducibility diff, so both pack the same bytes.
//
//   node scripts/publish-manifests.mjs          rewrite each published packages/*/package.json
//   node scripts/publish-manifests.mjs --check  print what would change; exit 1 if anything would
//   --root <dir>                                another checkout (registry-dist's rebuild at a ref)
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAPS = ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"];

/** The range pnpm publishes for `workspace:<spec>` of a package at `version`. */
export function resolveWorkspaceRange(spec, version) {
  const r = spec.slice("workspace:".length);
  if (r === "*" || r === "") return version;
  if (r === "^" || r === "~") return `${r}${version}`;
  return r;
}

/** `manifest` with every `workspace:` range resolved against `versions`; key order unchanged. */
export function resolveManifest(manifest, versions) {
  const out = { ...manifest };
  for (const field of MAPS) {
    const deps = manifest[field];
    if (!deps) continue;
    const next = {};
    for (const [name, spec] of Object.entries(deps)) {
      if (typeof spec === "string" && spec.startsWith("workspace:")) {
        const v = versions.get(name);
        if (!v) throw new Error(`${manifest.name}: ${field}.${name} is not a workspace package`);
        next[name] = resolveWorkspaceRange(spec, v);
      } else next[name] = spec;
    }
    out[field] = next;
  }
  return out;
}

function main() {
  const at = process.argv.indexOf("--root");
  const root = at > 0 ? process.argv[at + 1] : fileURLToPath(new URL("..", import.meta.url));
  if (!root) throw new Error("--root needs a directory");
  // The workspace globs of pnpm-workspace.yaml: packages/*, apps/*, apps/reference/*.
  const dirs = ["packages", "apps", join("apps", "reference")]
    .flatMap((g) => readdirSync(join(root, g)).map((d) => join(root, g, d)))
    .filter((d) => existsSync(join(d, "package.json")));
  const manifests = dirs.map((d) => ({
    file: join(d, "package.json"),
    json: JSON.parse(readFileSync(join(d, "package.json"), "utf8")),
  }));
  const versions = new Map(manifests.map((m) => [m.json.name, m.json.version]));
  const published = (m) => !m.json.private && m.file.startsWith(join(root, "packages") + "/");
  const check = process.argv.includes("--check");
  let changed = 0;
  for (const m of manifests) {
    if (!published(m)) continue;
    const before = `${JSON.stringify(m.json, null, 2)}\n`;
    const after = `${JSON.stringify(resolveManifest(m.json, versions), null, 2)}\n`;
    if (before === after) continue;
    changed++;
    if (check) console.log(`${m.json.name}: workspace ranges would be resolved`);
    else writeFileSync(m.file, after);
  }
  console.log(`${check ? "would resolve" : "resolved"} workspace ranges in ${changed} manifest(s)`);
  if (check && changed > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
