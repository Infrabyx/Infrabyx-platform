// One attachment of a received message into the tenant's STORAGE and through the AV port (IPB-02-44), for
// replies (PR-LDC-50) and for a mailbox (PR-OH-38).
import { IpbError } from "@infrabyx/contracts/errors";
import {
  isValidStorageKey,
  scanDecision,
  type FileScanPort,
  type ReplyAttachment,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";

export async function keepAttachment(
  to: { storage: StoragePort; av: FileScanPort },
  tenantId: string,
  /** The object's name: a ULID. */
  name: string,
  kind: "reply_attachment" | "mailbox_attachment",
  f: { filename: string | null; mimeType: string; content: ArrayBuffer | Uint8Array | string },
): Promise<ReplyAttachment> {
  const body =
    typeof f.content === "string" ? new TextEncoder().encode(f.content) : new Uint8Array(f.content);
  const sha256 = sha256Hex(body);
  const storageKey = `tenant/${tenantId}/notify/${name}.bin`;
  if (!isValidStorageKey(storageKey))
    throw new IpbError("IPB-SEC-018", { meta: { reason: "prefix" } });
  await to.storage.put(storageKey, body, {
    contentType: "application/octet-stream",
    bucketClass: "CONFIDENTIAL",
    sha256,
    tags: { kind },
  });
  const scan = await to.av.scan({ storageKey, sha256 }, { tenantId });
  const d = scanDecision(scan);
  return {
    storageKey,
    filename: f.filename ? [...f.filename].slice(0, 200).join("") : null,
    contentType: f.mimeType.toLowerCase().slice(0, 120),
    bytes: body.byteLength,
    sha256,
    state: d.action === "release" ? "RELEASED" : d.action === "reject" ? "REJECTED" : "QUARANTINED",
    verdict: scan.verdict,
  };
}
