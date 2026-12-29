// FILE_ENCRYPTION contract cases (Finbyx PR-FBX-114 (2); ADR-0023; R1-D-757).
import { expect } from "vitest";
import {
  fileEncryptedEntry,
  type FileEncryptionPort,
  type FileEncryptionRefusal,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import type { ContractCase } from "../contract.js";
export { FakeFileEncryption, type FakeRecipient } from "@infrabyx/fakes";

export interface FileEncryptionFixtures {
  storage: StoragePort;
  /** `tenant/<tenant id>/<module>`. */
  prefix: string;
  /** A recipient with a good key. */
  good: { name: string; fingerprint: string };
  /** Recipients whose keys must be refused, by the label they are refused with. */
  bad: Partial<Record<FileEncryptionRefusal, string>>;
}

const SECRET = "IDENTIFIER 00000 SYNTHETIC BORROWER";

export function fileEncryptionContractCases(
  fx: FileEncryptionFixtures,
): ContractCase<FileEncryptionPort>[] {
  const stored = async () => {
    const body = new TextEncoder().encode(`${SECRET}\n`.repeat(50));
    const file = {
      storageKey: `${fx.prefix}/${ulid()}.txt`,
      sha256: sha256Hex(body),
    };
    await fx.storage.put(file.storageKey, body, {
      contentType: "text/plain",
      bucketClass: "CONFIDENTIAL",
      sha256: file.sha256,
    });
    return { body, file };
  };
  return [
    {
      name: "gives a new file under the prefix, with both hashes, and nothing of the content in it",
      async run(p) {
        const { body, file } = await stored();
        const r = await p.encryptFile({ file, recipient: fx.good.name, outputPrefix: fx.prefix });
        expect(r).toMatchObject({
          sourceSha256: file.sha256,
          sourceBytes: body.byteLength,
          recipient: fx.good.name,
          recipientFingerprint: fx.good.fingerprint,
          signerFingerprint: null,
        });
        expect(r.file.storageKey).toMatch(/\.pgp$/);
        expect(r.file.storageKey.startsWith(`${fx.prefix}/`)).toBe(true);
        const out = (await fx.storage.get(r.file.storageKey)).body;
        expect(sha256Hex(out)).toBe(r.file.sha256);
        expect(out.byteLength).toBe(r.bytes);
        expect(Buffer.from(out).includes(SECRET)).toBe(false);
        expect(JSON.stringify(fileEncryptedEntry(r))).not.toContain(SECRET);
      },
    },
    {
      name: "refuses a recipient nobody has set, and a file that is not the one that was named",
      async run(p) {
        const { file } = await stored();
        await expect(
          p.encryptFile({ file, recipient: "nobody", outputPrefix: fx.prefix }),
        ).rejects.toMatchObject({ meta: { reason: "recipient_unknown" } });
        await expect(
          p.encryptFile({
            file: { ...file, sha256: "0".repeat(64) },
            recipient: fx.good.name,
            outputPrefix: fx.prefix,
          }),
        ).rejects.toMatchObject({ meta: { reason: "file_changed" } });
      },
    },
    {
      name: "refuses every key that must not be used, and writes nothing",
      async run(p) {
        const { file } = await stored();
        const before = (await fx.storage.list(fx.prefix)).keys.length;
        for (const [reason, recipient] of Object.entries(fx.bad)) {
          const e = await p.encryptFile({ file, recipient, outputPrefix: fx.prefix }).then(
            () => null,
            (x: unknown) => x,
          );
          expect(e, reason).toMatchObject({ meta: { reason } });
          expect(JSON.stringify(e), reason).not.toMatch(/BEGIN PGP/);
        }
        expect((await fx.storage.list(fx.prefix)).keys).toHaveLength(before);
      },
    },
  ];
}
