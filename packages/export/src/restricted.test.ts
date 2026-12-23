// Folder profiles and restricted folders (PR-FBX-903, R1-fbx-903-904-plan §3.4 and §3.5; owner #269,
// R1-D-441): the writer places datasets by profile, seals a restricted folder's inner archive under
// its data key, and the offline verifier checks the outer archive without the key and opens the
// inner one only with it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ArchiveManifestV1, type RestrictedFolderClass } from "@infrabyx/contracts/export";
import { LocalKms, randomBytes, sha256Hex } from "@infrabyx/crypto";
import { buildArchive, type ArchiveInput } from "./archive.js";
import { REF_EXPORT_MAP } from "./maps.js";
import { defineFolderProfile, folderOf, PLATFORM_REFERENCE_V1 } from "./profiles.js";
import { keyFingerprint, openRestricted, restrictedAad, restrictedRole } from "./restricted.js";
import { kmsArchiveSigner } from "./service.js";
import { readZip } from "./zip.js";

const kms = new LocalKms();
const tmp = mkdtempSync(join(tmpdir(), "ipb-export-restricted-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const col = (name: string, pgType = "text", nullable = false, dataClass = "INTERNAL") => ({
  name,
  pgType,
  nullable,
  dataClass,
});
const t0 = new Date("2026-12-14T10:00:00.000Z");

const PEOPLE = defineFolderProfile({
  id: "reference_restricted_v1",
  folders: [{ name: "01 Data" }, { name: "07 People", restricted: "hr" }],
  datasets: { membership: "07 People" },
});

async function input(over: Partial<ArchiveInput> = {}): Promise<ArchiveInput> {
  return {
    map: REF_EXPORT_MAP,
    archiveId: "arc_01M5XQT0PRXMKBEGFFSHNHTA61",
    tenantId: "tnt_demo",
    ownerName: "Demo Co",
    product: "REF",
    release: "0.1.0",
    scope: { type: "FULL_TENANT", ref: null },
    requester: "sha256:abc",
    approvers: ["sha256:def"],
    asOf: t0,
    predecessorArchiveId: null,
    datasets: [
      {
        name: "tenant",
        source: "tenancy.tenant",
        columns: [col("id"), col("name"), col("created_at", "timestamp with time zone")],
        rows: [{ id: "tnt_demo", name: "Demo Co", created_at: t0 }],
      },
      {
        name: "membership",
        source: "tenancy.membership",
        columns: [col("user_id"), col("roles", "ARRAY", false, "CONFIDENTIAL")],
        rows: [
          { user_id: "usr_b", roles: ["ORG_MEMBER"] },
          { user_id: "usr_a", roles: ["ORG_OWNER"] },
        ],
      },
    ],
    signer: await kmsArchiveSigner(kms, "local:sign:export"),
    ...over,
  };
}

function extract(zip: Buffer): string {
  const dir = mkdtempSync(join(tmp, "x-"));
  for (const [p, b] of readZip(zip)) {
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), b);
  }
  return dir;
}

function verifier(dir: string, root: string, ...args: string[]): { ok: boolean; out: string } {
  try {
    const out = execFileSync(
      process.execPath,
      [join(dir, root, "00 Start Here", "verify", "verify.mjs"), join(dir, root), ...args],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
}

/** The same files, signature aside (ECDSA signatures differ on every signing). */
function sameFiles(a: Map<string, Buffer>, b: Map<string, Buffer>): boolean {
  const keys = [...a.keys()].filter((k) => !k.endsWith("manifest.json.jws"));
  return (
    keys.length === [...b.keys()].filter((k) => !k.endsWith("manifest.json.jws")).length &&
    keys.every((k) => b.get(k)?.equals(a.get(k)!) === true)
  );
}

const hrKey = () => new Uint8Array(randomBytes(32));

describe("folder profiles (PR-FBX-903)", () => {
  it("refuses a fixed folder, a profile with no open folder, a class twice and a dataset placed nowhere", () => {
    expect(() =>
      defineFolderProfile({ id: "bad_fixed", folders: [{ name: "02 Audit Trail" }] }),
    ).toThrow(/fixed folder/);
    expect(() =>
      defineFolderProfile({ id: "bad_open", folders: [{ name: "07 People", restricted: "hr" }] }),
    ).toThrow(/no unrestricted folder/);
    expect(() =>
      defineFolderProfile({
        id: "bad_twice",
        folders: [
          { name: "01 Data" },
          { name: "07 People", restricted: "hr" },
          { name: "08 Staff", restricted: "hr" },
        ],
      }),
    ).toThrow(/two folders of class hr/);
    expect(() =>
      defineFolderProfile({
        id: "bad_place",
        folders: [{ name: "01 Data" }],
        datasets: { membership: "09 Nowhere" },
      }),
    ).toThrow(/not a folder/);
    expect(() => defineFolderProfile({ id: "X", folders: [{ name: "01 Data" }] })).toThrow();
    expect(() =>
      defineFolderProfile({ id: "bad_name", folders: [{ name: "01 Data/../x" }] }),
    ).toThrow(/plain name/);
  });

  it("places an unplaced dataset in the first open folder", () => {
    expect(folderOf(PEOPLE, "tenant").name).toBe("01 Data");
    expect(folderOf(PEOPLE, "membership")).toEqual({ name: "07 People", restricted: "hr" });
    expect(restrictedRole("hr")).toBe("FN:EXPORT_RESTRICTED_HR");
  });

  it("the default profile writes the same bytes as an archive written without one", async () => {
    const a = await buildArchive(await input({ normalise: true }));
    const b = await buildArchive(await input({ normalise: true, profile: PLATFORM_REFERENCE_V1 }));
    expect(sameFiles(a.files, b.files)).toBe(true);
    expect(a.manifest.folder_profile).toBe("platform_reference_v1");
    expect(a.manifest.restricted_folders).toBeUndefined();
  });

  it("a product profile places datasets in its folders and the verifier checks them", async () => {
    const profile = defineFolderProfile({
      id: "product_tenant_v1",
      folders: [{ name: "01 Organisation" }, { name: "05 Members" }],
      datasets: { membership: "05 Members" },
    });
    const built = await buildArchive(await input({ profile }));
    expect([...built.files.keys()]).toEqual(
      expect.arrayContaining(["01 Organisation/tenant.csv", "05 Members/membership.csv"]),
    );
    expect(built.manifest.folder_profile).toBe("product_tenant_v1");
    const readme = built.files.get("00 Start Here/README.txt")!.toString("utf8");
    expect(readme).toContain("05 Members: one CSV (and one JSONL) per dataset: membership.");
    const dir = extract(built.zip);
    expect(verifier(dir, built.root).ok).toBe(true);
    // A changed row in a profile folder is caught.
    const csv = join(dir, built.root, "05 Members", "membership.csv");
    writeFileSync(csv, `${readFileSync(csv, "utf8")}usr_c,{}\r\n`);
    expect(verifier(dir, built.root).ok).toBe(false);
  });
});

describe("restricted folders (PR-FBX-903, owner #257 and #269)", () => {
  it("seals the folder: the outer archive holds only ciphertext and verifies without the key", async () => {
    const key = hrKey();
    const keys = new Map<RestrictedFolderClass, Uint8Array>([["hr", key]]);
    const built = await buildArchive(await input({ profile: PEOPLE, restrictedKeys: keys }));
    const paths = [...built.files.keys()];
    expect(paths.some((p) => p.startsWith("07 People/") && !p.endsWith(".zip.enc"))).toBe(false);
    expect(paths).toContain("07 People/restricted-hr.zip.enc");
    expect(paths).not.toContain("00 Start Here/schemas/membership.schema.json");
    const dict = built.files.get("00 Start Here/data-dictionary.csv")!.toString("utf8");
    expect(dict).not.toContain("membership");
    expect(built.manifest.control_totals).not.toHaveProperty("membership");
    const entry = ArchiveManifestV1.parse(built.manifest).restricted_folders![0]!;
    expect(entry).toMatchObject({
      folder: "07 People",
      class: "hr",
      alg: "A256GCM",
      key_sha256: keyFingerprint(key),
      datasets: ["membership"],
    });
    const csv = built.files.get("00 Start Here/export-manifest.csv")!.toString("utf8");
    expect(csv).toMatch(
      /07 People\/restricted-hr\.zip\.enc,[0-9a-f]{64},\d+,text\/plain,,,,,[^,]*,[^,]*,,Y,/,
    );
    // A held record inside the sealed folder marks the sealed file (PR-OH-24 of 23 Dec).
    const held = await buildArchive(
      await input({
        profile: PEOPLE,
        restrictedKeys: keys,
        legalHold: { datasets: ["membership"] },
      }),
    );
    expect(held.files.get("00 Start Here/export-manifest.csv")!.toString("utf8")).toMatch(
      /07 People\/restricted-hr\.zip\.enc,.*,Y,[a-z]+,Y,N\r\n/,
    );
    // No plaintext of the folder anywhere in the outer archive.
    for (const b of built.files.values()) expect(b.includes(Buffer.from("usr_b"))).toBe(false);

    const sealed = built.files.get(entry.file)!;
    const zip = openRestricted(
      key,
      sealed,
      restrictedAad(built.manifest.archive_id, "07 People", "hr"),
    );
    expect(sha256Hex(zip)).toBe(entry.plaintext_sha256);
    const inner = readZip(zip);
    expect([...inner.keys()].sort()).toEqual([
      "07 People/data-dictionary.csv",
      "07 People/manifest.json",
      "07 People/membership.csv",
      "07 People/membership.jsonl",
      "07 People/schemas/membership.schema.json",
    ]);
    expect(sha256Hex(inner.get("07 People/manifest.json")!)).toBe(entry.inner_manifest_sha256);
    // Bound to its archive, folder and class: another AAD does not open it.
    expect(() =>
      openRestricted(
        key,
        sealed,
        restrictedAad("arc_01M5XQT0PRXMKBEGFFSHNHTA62", "07 People", "hr"),
      ),
    ).toThrow();
    expect(() =>
      openRestricted(key, sealed, restrictedAad(built.manifest.archive_id, "07 People", "legal")),
    ).toThrow();

    const dir = extract(built.zip);
    const plain = verifier(dir, built.root);
    expect(plain.ok).toBe(true);
    const readme = readFileSync(join(dir, built.root, "00 Start Here", "README.txt"), "utf8");
    expect(readme).toContain("07 People (hr)");
    expect(readme).toContain("--key <key> --out <folder>");
  });

  it("opens the folder only with its released key and writes the checked files", async () => {
    const key = hrKey();
    const built = await buildArchive(
      await input({ profile: PEOPLE, restrictedKeys: new Map([["hr", key]]) }),
    );
    const dir = extract(built.zip);
    const out = join(dir, "opened");
    const wrong = verifier(dir, built.root, "--key", Buffer.from(hrKey()).toString("base64url"));
    expect(wrong.ok).toBe(false);
    expect(wrong.out).toContain("the key opens no restricted folder");
    const right = verifier(
      dir,
      built.root,
      "--key",
      Buffer.from(key).toString("base64url"),
      "--out",
      out,
    );
    expect(right.out).toContain("restricted folder 07 People (hr) opened and verified");
    expect(right.ok).toBe(true);
    const csv = readFileSync(join(out, "07 People", "membership.csv"), "utf8");
    expect(csv).toContain("usr_a");
    // A changed ciphertext fails the outer check and does not open.
    const enc = join(dir, built.root, "07 People", "restricted-hr.zip.enc");
    const b = readFileSync(enc);
    b[20] = b[20]! ^ 1;
    writeFileSync(enc, b);
    rmSync(out, { recursive: true, force: true });
    const tampered = verifier(
      dir,
      built.root,
      "--key",
      Buffer.from(key).toString("base64url"),
      "--out",
      out,
    );
    expect(tampered.ok).toBe(false);
    expect(tampered.out).toContain("does not decrypt");
    expect(existsSync(out)).toBe(false);
  });

  it("refuses a restricted dataset without its class's key, and an incremental in a restricted folder", async () => {
    await expect(buildArchive(await input({ profile: PEOPLE }))).rejects.toThrow(
      /has no key of 32 bytes/,
    );
    const i = await input({ profile: PEOPLE, restrictedKeys: new Map([["hr", hrKey()]]) });
    const windowed = { ...i, datasets: i.datasets.map((d) => ({ ...d, windowed: true })) };
    await expect(buildArchive(windowed)).rejects.toThrow(/cannot be in restricted folder/);
  });

  it("a normalised archive keeps the inner archive's hash in place of its ciphertext", async () => {
    const one = await buildArchive(
      await input({ profile: PEOPLE, restrictedKeys: new Map([["hr", hrKey()]]), normalise: true }),
    );
    const two = await buildArchive(
      await input({ profile: PEOPLE, restrictedKeys: new Map([["hr", hrKey()]]), normalise: true }),
    );
    expect(sameFiles(one.files, two.files)).toBe(true);
    const entry = one.manifest.restricted_folders![0]!;
    expect(one.files.get(entry.file)!.toString("utf8")).toBe(
      `NORMALISED A256GCM ${entry.plaintext_sha256}\n`,
    );
    expect(entry.key_sha256).toBe("0".repeat(64));
  });
});
