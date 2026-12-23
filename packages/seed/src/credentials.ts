// seed:credentials (IPB-11 §11.3.E, §11.4.6, §11.4.7). Generates one password per human persona,
// stores it in the seed vault (SECRETS) and on the IdP (IDENTITY), writes SEED_CREDENTIALS.md with
// mode 0600 and registers it in .git/info/exclude, and prints exactly one line. A password is never
// printed, logged or returned. Agents and services get no password (IPB-11-39).
//
// Idempotent (PR-FBX-75, R1-D-368): without `rotate`, a current credentials file (one
// `checkCredentialsFile` accepts; with `noFile`, a vault entry per persona) is kept with its users,
// and only a missing user is created, with the recorded password. With `rotate`, or without a current
// record, every persona gets a new password, and a user the IdP already holds (IPB-PORT-004 on create)
// has its password reset through `IdentityProvisioning.setPassword`.
import { appendFile, chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  PRODUCT_EMAIL_LABEL,
  SEED_REFUSED_ENVS,
  type AppEnv,
  type ProductCode,
} from "@infrabyx/contracts/env";
import { IpbError } from "@infrabyx/contracts/errors";
import type { IdentityProvisioning, SecretsPort } from "@infrabyx/contracts/ports";
import type { ProductRoleCatalogue } from "@infrabyx/contracts/roles";
import {
  SecretKey,
  fromHex,
  generateSeedPassword,
  hmacSha256Hex,
  isValidSeedPassword,
  randomBytes,
  toHex,
} from "@infrabyx/crypto";
import { seedPersonas } from "./platform.js";
import {
  personaRolesOf,
  serviceAccountsFor,
  type Persona,
  type PersonaRoles,
} from "./personas/index.js";
import { SEED_TENANT_IDS } from "./framework.js";

export interface CredentialsOptions {
  env: { APP_ENV: AppEnv; SEED_ENABLED?: boolean };
  product: ProductCode;
  /** AUTH_SUPER_ADMIN_EMAIL; the placeholder when unset. */
  superAdminEmail?: string;
  /** The product's own roles per persona key (LDC-69, R1-D-325; `seedAdapters.personaRoles`). */
  personaRoles?: PersonaRoles;
  /** The product's declared roles (PR-FBX-945, R1-D-468; `seedAdapters.productRoleCatalogue`). */
  productRoleCatalogue?: ProductRoleCatalogue;
  secrets: SecretsPort;
  identity: IdentityProvisioning;
  /** SEED_VAULT_PREFIX, e.g. secret://env/infrabyx/ldc/local/seed */
  vaultPrefix: string;
  /** Vault path of the cross-product salted hash list (IPB-11 §11.4.7), e.g. infrabyx/_seed/password-hashes. */
  hashListPath: string;
  /** SEED_CREDENTIALS_PATH */
  filePath: string;
  runId: string;
  noFile?: boolean;
  rotate?: boolean;
  /** Repository root holding .git (for .git/info/exclude). */
  repoRoot?: string;
  now?: Date;
  out?: (line: string) => void;
  onGenerated?: (data: {
    run_id: string;
    count: number;
    rotated: boolean;
    /** True when a current record was kept (no new password); PR-FBX-75. */
    kept?: boolean;
    /** Users created on this run (the rest already existed). */
    created?: number;
  }) => void;
  /**
   * Each persona's `tenancy.user` id and the IdP user `provisionUser` created for it, so the caller
   * links `tenancy.user.idp_subject` (PR-EQ-010, R1-D-378; `linkSeedSubjects`).
   */
  onProvisioned?: (links: readonly SeedSubjectLink[]) => Promise<void>;
}

/** A persona's platform user id and its IdP subject (PR-EQ-010). */
export interface SeedSubjectLink {
  userId: string;
  idpSubject: string;
}

export interface CredentialsResult {
  count: number;
  path: string | null;
  /** True when a current record was kept and no password changed (PR-FBX-75). */
  kept: boolean;
  /** Users created on this run; the others already existed on the IdP. */
  created: number;
}

const ENV_LIST = "local, dev, test, demo, staging";
const FORCE_CHANGE_ENVS: readonly AppEnv[] = ["staging", "demo"];
const MFA_ENVS: readonly AppEnv[] = ["staging", "demo", "prod"];

function vaultPath(prefix: string): string {
  const m = /^secret:\/\/[a-z][a-z0-9_-]*\/(.+)$/.exec(prefix);
  return (m?.[1] ?? prefix).replace(/\/+$/, "");
}

interface HashList {
  salt: string;
  hashes: string[];
}

async function loadHashList(secrets: SecretsPort, path: string): Promise<HashList> {
  try {
    return JSON.parse((await secrets.get(path)).value) as HashList;
  } catch {
    return { salt: toHex(randomBytes(32)), hashes: [] };
  }
}

function render(
  o: CredentialsOptions,
  rows: Array<{ p: Persona & { email: string }; password: string }>,
  at: string,
  earlierLog: readonly string[] = [],
): string {
  const label = PRODUCT_EMAIL_LABEL[o.product];
  const tenant = (p: Persona) => p.tenant;
  const envs = (p: Persona) =>
    p.role === "PLT_SUPER_ADMIN" ? `${ENV_LIST} (prod: invitation link, not seeded)` : ENV_LIST;
  const lines = [
    `# SEED_CREDENTIALS — ${o.product} — generated ${at} by pnpm seed:credentials (run id ${o.runId})`,
    "",
    "> Gitignored and blocked by repository ruleset. Do not paste into chats, tickets or wikis.",
    "> Valid for environments: local, dev, test, demo, staging. Production never uses this file.",
    `> All passwords: 24+ chars, CSPRNG, unique per app and persona. Also stored at ${o.vaultPrefix}.`,
    "> On first login in staging/demo/prod: password change + MFA enrolment are forced.",
    "",
    "| Persona | Role | Email | Password | Tenant | Environments |",
    "|---|---|---|---|---|---|",
    ...rows.map(
      ({ p, password }) =>
        `| ${p.label} | ${personaRolesOf(p).join(", ")} | ${p.email} | ${password} | ${tenant(p)} | ${envs(p)} |`,
    ),
    "",
    "## Service accounts (no passwords; client credentials in vault only)",
    "| Identity | Role | Client ID | Vault path |",
    "|---|---|---|---|",
    ...serviceAccountsFor(o.product).map(
      (s) => `| ${s.label} | ${s.role} | ${label}-${s.clientSuffix} | ${o.vaultPrefix}/${s.key} |`,
    ),
    "",
    "## Rotation log",
    "| Date | Run id | Rotated by | Reason |",
    "|---|---|---|---|",
    ...earlierLog,
    `| ${at} | ${o.runId} | pnpm seed:credentials | ${o.rotate ? "rotation" : earlierLog.length ? "regenerated (no current file)" : "initial generation"} |`,
    "",
  ];
  return lines.join("\n");
}

/** The nearest folder at or above `from` that holds `.git`, or `from` when there is none. */
async function gitRoot(from: string): Promise<string> {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (await stat(join(dir, ".git")).catch(() => null)) return dir;
    if (dir === dirname(dir)) return resolve(from);
  }
}

/** Git's common directory. A worktree's `.git` is a file that names its own directory (PR-EQ-029). */
async function gitCommonDir(repoRoot: string): Promise<string> {
  const dotGit = join(repoRoot, ".git");
  const link = await readFile(dotGit, "utf8").catch(() => "");
  const own = /^gitdir: (.+)$/m.exec(link)?.[1]?.trim();
  if (!own) return dotGit;
  const gitDir = resolve(repoRoot, own);
  const common = await readFile(join(gitDir, "commondir"), "utf8").catch(() => ".");
  return resolve(gitDir, common.trim());
}

async function excludeFromGit(from: string, filePath: string): Promise<void> {
  const root = await gitRoot(from);
  // Git matches a pattern against the path inside the repository.
  const entry = relative(root, resolve(from, filePath)).split(sep).join("/");
  if (entry.startsWith("../") || isAbsolute(entry)) return; // outside the repository
  const exclude = join(await gitCommonDir(root), "info", "exclude");
  let current = "";
  try {
    current = await readFile(exclude, "utf8");
  } catch {
    await mkdir(dirname(exclude), { recursive: true }).catch(() => undefined);
  }
  if (!current.split("\n").includes(entry))
    await appendFile(exclude, `${current.endsWith("\n") || current === "" ? "" : "\n"}${entry}\n`);
}

/** The persona table's passwords by email, and the rotation log's rows, of a credentials file. */
function parseFile(text: string): { passwords: Map<string, string>; log: string[] } {
  const passwords = new Map<string, string>();
  const lines = text.split("\n");
  for (const l of lines) {
    if (!/^\| [^|]+ \| [A-Z][A-Z0-9_]+(, [A-Z][A-Z0-9_]+)* \| [^|]+@[^|]+ \|/.test(l)) continue;
    const c = l.split("|").map((x) => x.trim());
    if (c[3] && c[4]) passwords.set(c[3], c[4]);
  }
  const at = lines.indexOf("## Rotation log");
  const log =
    at < 0
      ? []
      : lines
          .slice(at + 3)
          .filter((l) => /^\| \d{4}-\d{2}-\d{2}T[^|]+ \| [^|]+ \| [^|]+ \| [^|]+ \|$/.test(l));
  return { passwords, log };
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

function isConflict(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === "IPB-PORT-004";
}

export async function generateCredentials(o: CredentialsOptions): Promise<CredentialsResult> {
  if (SEED_REFUSED_ENVS.includes(o.env.APP_ENV) || o.env.SEED_ENABLED !== true) {
    throw new IpbError("IPB-SEED-001", {
      detail: `seed credentials are refused in ${o.env.APP_ENV} or without SEED_ENABLED=true`,
    });
  }
  const out = o.out ?? ((l: string) => process.stdout.write(`${l}\n`));
  const label = PRODUCT_EMAIL_LABEL[o.product];
  const personas = seedPersonas(o);
  const prefix = vaultPath(o.vaultPrefix);
  const temporary = FORCE_CHANGE_ENVS.includes(o.env.APP_ENV);
  const spec = (p: (typeof personas)[number], password: string) => ({
    email: p.email,
    displayName: p.label,
    tenantId: SEED_TENANT_IDS[p.tenant],
    roles: personaRolesOf(p),
    password: { value: password, temporary },
    mfaRequired: p.mfaAlways === true || MFA_ENVS.includes(o.env.APP_ENV),
    // The `uid` claim: the context's principal id is this persona's tenancy.user id (PR-EQ-010).
    userId: p.userId,
  });

  // Excluded before anything is written, so a repository this cannot write to changes nothing.
  if (o.repoRoot && !o.noFile) await excludeFromGit(o.repoRoot, o.filePath);

  // 1. The current record, kept unless `rotate` (PR-FBX-75 (a)).
  const existingText = o.noFile ? null : await readText(o.filePath);
  const earlier = existingText === null ? null : parseFile(existingText);
  let current: Map<string, string> | null = null;
  if (!o.rotate) {
    if (o.noFile) {
      const fromVault = new Map<string, string>();
      for (const p of personas) {
        try {
          fromVault.set(p.email, (await o.secrets.get(`${prefix}/${p.key}`)).value);
        } catch {
          break;
        }
      }
      if (fromVault.size === personas.length) current = fromVault;
    } else if (
      existingText !== null &&
      earlier !== null &&
      checkCredentialsFile(existingText, o.product, o.superAdminEmail, o.personaRoles).length ===
        0 &&
      personas.every((p) => (earlier.passwords.get(p.email) ?? "").length > 0)
    ) {
      current = earlier.passwords;
    }
  }
  if (current) {
    if (!o.noFile) {
      try {
        for (const p of personas) {
          const path = `${prefix}/${p.key}`;
          const has = await o.secrets.get(path).then(
            () => true,
            () => false,
          );
          if (!has)
            await o.secrets.put(path, current.get(p.email) ?? "", {
              owner: "seed",
              dataClass: "SECRET",
            });
        }
      } catch {
        throw new IpbError("IPB-SEED-006", { detail: "seed vault write failed" });
      }
    }
    let created = 0;
    const kept: SeedSubjectLink[] = [];
    for (const p of personas) {
      try {
        const { id } = await o.identity.provisionUser(spec(p, current.get(p.email) ?? ""));
        kept.push({ userId: p.userId, idpSubject: id });
        created++;
      } catch (e) {
        if (!isConflict(e)) throw e;
      }
    }
    // Only the users created now are linked; an existing user's link was made when it was created.
    if (o.onProvisioned) await o.onProvisioned(kept);
    const where = o.noFile ? `the seed vault at ${o.vaultPrefix}` : o.filePath;
    out(
      `Kept ${personas.length} credentials in ${where}; created ${created} missing users (run ${o.runId})`,
    );
    o.onGenerated?.({
      run_id: o.runId,
      count: personas.length,
      rotated: false,
      kept: true,
      created,
    });
    return {
      count: personas.length,
      path: o.noFile ? null : o.filePath,
      kept: true,
      created,
    };
  }

  // 2. New passwords: a first run, no current record, or `rotate` (PR-FBX-75 (b)).
  const list = await loadHashList(o.secrets, o.hashListPath);
  const salt = new SecretKey("seed-password-salt", "hmac-sha-256", fromHex(list.salt));
  const known = new Set(list.hashes);
  const rows: Array<{ p: (typeof personas)[number]; password: string }> = [];
  const fresh: string[] = [];
  for (const p of personas) {
    const forbidden = [p.key, ...p.key.split(/[._]/), label, o.product.toLowerCase()].filter(
      (s) => s.length >= 3,
    );
    let password = "";
    for (let i = 0; i < 20; i++) {
      password = generateSeedPassword({ forbidden });
      const h = hmacSha256Hex(salt, password);
      if (!known.has(h) && !fresh.includes(h)) {
        fresh.push(h);
        break;
      }
      password = "";
    }
    if (!password || !isValidSeedPassword(password, forbidden))
      throw new IpbError("IPB-SEED-005", {
        detail: `could not generate a unique password for ${p.key}`,
      });
    rows.push({ p, password });
  }
  try {
    for (const { p, password } of rows) {
      await o.secrets.put(`${prefix}/${p.key}`, password, { owner: "seed", dataClass: "SECRET" });
    }
    await o.secrets.put(
      o.hashListPath,
      JSON.stringify({ salt: list.salt, hashes: [...list.hashes, ...fresh] }),
      { owner: "seed", dataClass: "SECRET" },
    );
  } catch {
    throw new IpbError("IPB-SEED-006", {
      detail: "seed vault write failed; no credentials file written",
    });
  }
  let created = 0;
  const links: SeedSubjectLink[] = [];
  for (const { p, password } of rows) {
    try {
      const { id } = await o.identity.provisionUser(spec(p, password));
      links.push({ userId: p.userId, idpSubject: id });
      created++;
    } catch (e) {
      if (!isConflict(e)) throw e;
      // The user exists already: its old password is no longer recorded, so it is reset.
      await o.identity.setPassword(p.email, password, temporary);
    }
  }
  if (o.onProvisioned) await o.onProvisioned(links);
  const runShort = o.runId;
  const onGenerated = {
    run_id: o.runId,
    count: rows.length,
    rotated: o.rotate === true,
    kept: false,
    created,
  };
  if (o.noFile) {
    out(
      `Stored ${rows.length} credentials in the seed vault at ${o.vaultPrefix} (run ${runShort})`,
    );
    o.onGenerated?.(onGenerated);
    return { count: rows.length, path: null, kept: false, created };
  }
  const at = (o.now ?? new Date()).toISOString();
  await writeFile(o.filePath, render(o, rows, at, earlier?.log ?? []), { mode: 0o600 });
  await chmod(o.filePath, 0o600);
  out(`Wrote ${rows.length} credentials to ${o.filePath} (run ${runShort})`);
  o.onGenerated?.(onGenerated);
  return { count: rows.length, path: o.filePath, kept: false, created };
}

/**
 * IPB-11-27 / IPB-SEED-003: the credentials file lists exactly the product's personas (email,
 * roles, tenant); with `personaRoles`, each persona's product roles after its platform role (LDC-69).
 */
export function checkCredentialsFile(
  text: string,
  product: ProductCode,
  superAdminEmail?: string,
  personaRoles?: PersonaRoles,
): string[] {
  const rows = text
    .split("\n")
    .filter((l) => /^\| [^|]+ \| [A-Z][A-Z0-9_]+(, [A-Z][A-Z0-9_]+)* \| [^|]+@[^|]+ \|/.test(l))
    .map((l) => l.split("|").map((c) => c.trim()))
    .map((c) => ({ role: c[2], email: c[3], tenant: c[5] }));
  const want = seedPersonas({ product, superAdminEmail, personaRoles }).map((p) => ({
    role: personaRolesOf(p).join(", "),
    email: p.email,
    tenant: p.tenant,
  }));
  const key = (r: {
    role: string | undefined;
    email: string | undefined;
    tenant: string | undefined;
  }) => `${r.email}|${r.role}|${r.tenant}`;
  const have = new Set(rows.map(key));
  const need = new Set(want.map(key));
  return [
    ...[...need].filter((k) => !have.has(k)).map((k) => `missing ${k}`),
    ...[...have].filter((k) => !need.has(k)).map((k) => `unexpected ${k}`),
  ];
}
