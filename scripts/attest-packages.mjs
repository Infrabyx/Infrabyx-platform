// Attests published packages and does not end before each one can be found in the public signing log
// (IPB-02-35; PR-EQ-044, R1-D-577). Both release jobs run it:
//
//   ATTEST_BOM=bom.cdx.json ATTEST_PACKAGES="@infrabyx/ui@1.2.3 …" node attest-packages.mjs
//
// For every package: download the tarball as the registry serves it (with NODE_AUTH_TOKEN, which
// the workflows set to GITHUB_TOKEN; #238, R1-D-360), attest it with the BOM as its CycloneDX
// predicate (cosign keyless), verify the attestation against this workflow's identity, check its
// entry in the log, and put the bundle on the package's GitHub release.
//
// The check has two parts, because cosign's own verification is offline and covers only the first:
//   1. the entry the bundle names is in the log, with the same content;
//   2. a search of the log by the tarball's SHA-256 finds that entry. The log fills its search index
//      after it accepts an entry and does not report a failure to do so: `a11y` 1.2.27 (release run
//      51278294116) was in the log and could not be found. A second attestation makes a new entry,
//      so a package that stays unfindable is attested again, at most ATTESTATIONS times.
// One package's failure does not stop the others; the run fails at the end and names them all.
//
// Node built-ins only: `attest-published` runs main's copy of this file against an older checkout.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const REKOR = "https://rekor.sigstore.dev";
const ISSUER = "https://token.actions.githubusercontent.com";
const ATTESTATIONS = 3;
const LOOKUPS = 6;
const NAME = /^@infrabyx\/[a-z0-9-]+@\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The log entry a Sigstore bundle carries: its index in the log and its content. */
export function entryOf(bundle) {
  const entry = bundle?.verificationMaterial?.tlogEntries?.[0];
  if (!/^\d+$/.test(entry?.logIndex ?? "") || typeof entry.canonicalizedBody !== "string")
    throw new Error("the bundle carries no log entry");
  return { logIndex: entry.logIndex, body: entry.canonicalizedBody };
}

// An entry id is 64 hex characters, with the 16 of its log's tree in front in some answers.
const leaf = (uuid) => String(uuid).slice(-64);

/**
 * Null when the log holds the bundle's entry and a search by the tarball's SHA-256 finds it; else
 * the reason. `lost` says that only the search fails, which a new entry can put right.
 */
export async function lookUp({ bundle, sha256, fetchImpl = fetch }) {
  const { logIndex, body } = entryOf(bundle);
  const ask = async (path, init) => {
    const res = await fetchImpl(`${REKOR}${path}`, {
      ...init,
      headers: { accept: "application/json", "content-type": "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`the log answered HTTP ${res.status}`);
    return res.json();
  };
  try {
    const found = Object.entries(await ask(`/api/v1/log/entries?logIndex=${logIndex}`));
    const entry = found.find(([, e]) => e?.body === body);
    if (!entry) return { lost: false, reason: `entry ${logIndex} is not the one in the bundle` };
    const ids = await ask("/api/v1/index/retrieve", {
      method: "POST",
      body: JSON.stringify({ hash: `sha256:${sha256}` }),
    });
    if (Array.isArray(ids) && ids.some((id) => leaf(id) === leaf(entry[0]))) return null;
    return { lost: true, reason: `a search by SHA-256 does not find entry ${logIndex}` };
  } catch (e) {
    return { lost: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Attests one tarball until its entry can be found. Returns the bundle's log index. */
export async function attestUntilFound({
  attest,
  look,
  sleep = wait,
  log = console.log,
  attestations = ATTESTATIONS,
  lookups = LOOKUPS,
}) {
  let miss;
  for (let a = 1; a <= attestations; a++) {
    const bundle = await attest();
    for (let i = 1; i <= lookups; i++) {
      miss = await look(bundle);
      if (!miss) return entryOf(bundle).logIndex;
      if (i < lookups) await sleep(5_000 * i);
    }
    log(`attestation ${a} of ${attestations}: ${miss.reason}`);
    // A log that does not answer, or answers with another entry, is not put right by one more.
    if (!miss.lost) break;
  }
  throw new Error(miss.reason);
}

/** The package's own section of its CHANGELOG, as Changesets writes it into a GitHub release. */
export function changelogSection(text, version) {
  const lines = text.split("\n");
  const start = lines.indexOf(`## ${version}`);
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
}

async function main() {
  const env = process.env;
  const packages = (env.ATTEST_PACKAGES ?? "").trim().split(/\s+/).filter(Boolean);
  const bom = env.ATTEST_BOM ?? "";
  if (packages.length === 0) throw new Error("ATTEST_PACKAGES names no package");
  const wrong = packages.filter((p) => !NAME.test(p));
  if (wrong.length > 0) throw new Error(`not an @infrabyx name@version: ${wrong.join(", ")}`);
  const signed = `${bom}.sigstore.json`;
  if (!existsSync(bom) || !existsSync(signed)) throw new Error("ATTEST_BOM is not a signed BOM");

  const identity = `https://github.com/${env.GITHUB_WORKFLOW_REF}`;
  const repo = ["--repo", env.GITHUB_REPOSITORY];
  const dir = join(env.RUNNER_TEMP, "attest");
  mkdirSync(dir, { recursive: true });
  const run = (cmd, args) =>
    execFileSync(cmd, args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const note = (line) => {
    console.log(line);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };

  const download = async (p) => {
    // A version just published can take a moment to be served; try for up to a minute.
    for (let i = 1; ; i++) {
      try {
        const out = run("npm", ["pack", p, "--registry", "https://npm.pkg.github.com", "--json"]);
        return JSON.parse(out)[0];
      } catch (e) {
        if (i === 6) throw e;
        await wait(10_000);
      }
    }
  };

  const one = async (p) => {
    const { filename: tgz, integrity } = await download(p);
    const sha256 = run("sha256sum", ["--", tgz]).slice(0, 64);
    const file = `${tgz}.cdx.sigstore.json`;
    const logIndex = await attestUntilFound({
      attest: () => {
        const type = ["--type", "cyclonedx"];
        run("cosign", ["attest-blob", "--yes", ...type, "--predicate", bom, "--bundle", file, tgz]);
        run("cosign", [
          "verify-blob-attestation",
          ...type,
          ...["--bundle", file],
          ...["--certificate-identity", identity],
          ...["--certificate-oidc-issuer", ISSUER],
          tgz,
        ]);
        return JSON.parse(readFileSync(join(dir, file), "utf8"));
      },
      look: (bundle) => lookUp({ bundle, sha256 }),
    });
    // The release job can publish and then fail creating a GitHub release (a GitHub 500 in release
    // run 46672865697, R1-D-383): create it here on its existing tag. --verify-tag never makes one.
    try {
      run("gh", ["release", "view", p, ...repo]);
    } catch {
      const at = p.lastIndexOf("@");
      const changelog = join(
        env.GITHUB_WORKSPACE,
        "packages",
        p.slice("@infrabyx/".length, at),
        "CHANGELOG.md",
      );
      const notes = join(dir, "notes.md");
      writeFileSync(notes, changelogSection(readFileSync(changelog, "utf8"), p.slice(at + 1)));
      const about = ["--verify-tag", "--title", p, "--notes-file", notes];
      run("gh", ["release", "create", p, ...repo, ...about]);
      note(`- ${p}: GitHub release created on its tag`);
    }
    run("gh", ["release", "upload", p, ...repo, "--clobber", bom, signed, file]);
    note(`- ${p}: ${tgz} attested, log entry ${logIndex}, sha256:${sha256}, ${integrity}`);
  };

  const failed = [];
  for (const p of packages) {
    try {
      await one(p);
    } catch (e) {
      failed.push(p);
      note(`- ${p}: NOT attested: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  if (failed.length > 0) {
    throw new Error(
      `${failed.length} of ${packages.length} packages: ${failed.join(" ")}. They are published; ` +
        "run this workflow by hand (attest-published) with this commit and these packages.",
    );
  }
  note(`${packages.length} packages attested and found in the public log`);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
