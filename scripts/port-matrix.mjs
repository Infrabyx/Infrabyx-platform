// port-contract matrix (PL2-D-13): which ports' contract legs run for a change. Per-port path
// filters on PRs; changed ports nightly (--since); every port weekly and before a release (--all). Only ports with an adapter
// folder under packages/connectors/src/<port>/ have a leg to run.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

/** Ports with adapters under packages/connectors/src/ (PL2's thirteen, then PL3's, PL4's and R1's as they land). */
export const PORTS = [
  "SECRETS",
  "KMS",
  "OBSERVABILITY",
  "FEATURE_FLAG",
  "IDENTITY",
  "AUTHZ",
  "STORAGE",
  "QUEUE",
  "WORKFLOW",
  "EMAIL",
  "SMS",
  "WHATSAPP",
  "PAYMENTS",
  "PAYOUTS",
  "RULES",
  "PUSH",
  "ESIGN",
  "LLM",
  "EMBEDDING",
  "IMAGE_GEN",
  "MEDIA",
  "KYC",
  "CAPTCHA",
  "DEVICE_ATTESTATION",
  "VIDEO_MEET",
  "BUREAU",
  "AA_FIU",
  "ESTAMP",
  "DOCGEN",
  "AV",
  "PDF",
  "STATEMENT_ANALYSIS",
  "GRC",
  "FILE_TRANSFER",
  "FILE_ENCRYPTION",
  "PLEDGE_DEP",
  "LIEN_RTA",
  "PRICE_FEED",
  "STORAGE_TARGET",
  "MAILBOX",
  "DISPATCH",
];

export const portDir = (port) => port.toLowerCase().replace(/_/g, "-");

/** A change under any of these paths runs every port. */
export const SHARED_PATHS = [
  "packages/connectors/src/core/",
  "packages/connectors/src/messaging/",
  "packages/testing/src/stubs/",
  "packages/connectors/package.json",
  "packages/contracts/src/ports/common.ts",
  "packages/contracts/src/ports/payload-class.ts",
  "packages/contracts/src/routing.ts",
  "packages/testing/src/contract.ts",
  "packages/testing/src/containers.ts",
  "packages/testing/src/images.ts",
  "packages/testing/src/ports/",
  "packages/crypto/src/",
  "pnpm-lock.yaml",
  ".github/workflows/port-contract.yml",
  "scripts/port-matrix.mjs",
];

/** Extra paths per port: the AI ports share their adapters and contracts (PL4 plan §5); IDENTITY its Keycloak image. */
const EXTRA_PATHS = {
  // The customer realms run on Keycloak with the one-time-code extension (R1-D-19).
  IDENTITY: ["infra/keycloak/"],
  LLM: ["packages/contracts/src/ports/ai.ts"],
  EMBEDDING: ["packages/connectors/src/llm/", "packages/contracts/src/ports/ai.ts"],
  IMAGE_GEN: ["packages/connectors/src/llm/", "packages/contracts/src/ports/ai.ts"],
  // The AV contract and fake are named for what they do, not the catalogue's short name.
  AV: ["packages/contracts/src/ports/file-scan.ts", "packages/testing/src/ports/file-scan"],
  // The BUREAU and AA_FIU contracts are named for what they do (R1-D-274).
  BUREAU: ["packages/contracts/src/ports/credit-bureau.ts"],
  AA_FIU: ["packages/contracts/src/ports/account-aggregator.ts"],
  // PDF text extraction (PR-LDC-39): the port lives beside DOCGEN, and needs a CLEAN scan.
  PDF: [
    "packages/contracts/src/ports/docgen.ts",
    "packages/contracts/src/ports/pdf-text.ts",
    "packages/contracts/src/ports/file-scan.ts",
    "packages/testing/src/ports/pdf-text",
  ],
  // PR-UDF-048: the fake lives in @infrabyx/fakes; the migration under connectors/migrations.
  STATEMENT_ANALYSIS: [
    "packages/fakes/src/ports/statement-analysis.ts",
    "packages/connectors/migrations/0014_statement_analysis.sql",
  ],
  // PR-FBX-51: the fake lives in @infrabyx/fakes; the bodies are the §6.15 event schemas.
  GRC: ["packages/fakes/src/ports/grc.ts", "packages/contracts/src/events/grc-events.ts"],
  // PR-UDF-071: the fake lives in @infrabyx/fakes; the §3.11 manifest helpers beside the port; the
  // leg starts TEST_IMAGES.sftp (images.ts is a shared path already).
  FILE_TRANSFER: [
    "packages/fakes/src/ports/file-transfer.ts",
    "packages/contracts/src/ports/file-exchange.ts",
  ],
  FILE_ENCRYPTION: ["packages/fakes/src/ports/file-encryption.ts"],
  // PR-FBX-909: the three fakes share one file in @infrabyx/fakes (their cases are under the shared
  // packages/testing/src/ports/), and the pledge and lien bodies check the §6.5 securities.
  PLEDGE_DEP: [
    "packages/fakes/src/ports/collateral.ts",
    "packages/contracts/src/events/collateral-events.ts",
  ],
  LIEN_RTA: [
    "packages/fakes/src/ports/collateral.ts",
    "packages/contracts/src/events/collateral-events.ts",
  ],
  PRICE_FEED: ["packages/fakes/src/ports/collateral.ts"],
  // PR-FBX-904: the `target-sftp` adapter runs on the FILE_TRANSFER SFTP client and its path rule.
  STORAGE_TARGET: [
    "packages/fakes/src/ports/storage-target.ts",
    "packages/connectors/src/file-transfer/sftp.ts",
    "packages/contracts/src/ports/file-transfer.ts",
  ],
  MAILBOX: ["packages/fakes/src/ports/mailbox.ts"],
  DISPATCH: ["packages/fakes/src/ports/dispatch.ts"],
};

export const portPaths = (port) => [
  `packages/connectors/src/${portDir(port)}/`,
  `packages/contracts/src/ports/${portDir(port)}.ts`,
  `packages/testing/src/ports/${portDir(port)}`,
  ...(EXTRA_PATHS[port] ?? []),
];

/** Ports to run for `changed` files; `all` selects every port; `has` says whether a port has adapters. */
export function selectPorts(changed, { all = false, has = () => true } = {}) {
  const shared = changed.some((f) => SHARED_PATHS.some((p) => f === p || f.startsWith(p)));
  const picked = PORTS.filter(
    (port) => all || shared || changed.some((f) => portPaths(port).some((p) => f.startsWith(p))),
  );
  return picked.filter(has);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const all = process.argv.includes("--all");
  const base = arg("--base");
  // Nightly (PL2-D-44): only ports whose files changed on this branch since the given time.
  const since = arg("--since");
  const git = (args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);
  const changed = all
    ? []
    : since
      ? git(["log", `--since=${since}`, "--name-only", "--pretty=format:"])
      : base
        ? git(["diff", "--name-only", `${base}...HEAD`])
        : [];
  const ports = selectPorts(changed, {
    all: all || (!base && !since),
    has: (p) => existsSync(`packages/connectors/src/${portDir(p)}`),
  });
  process.stdout.write(`ports=${JSON.stringify(ports)}\n`);
}
