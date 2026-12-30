// A short-lived address for `GET /v1/documents/{id}` (Ecosystem Specification §6.13; Finbyx
// PR-FBX-2002; R1-D-794) that also serves what is no stored object: a text or a PDF sealed in the
// database. STORAGE signs addresses for its own objects; here the address holds 32 random bytes, and
// the product keeps their SHA-256 with what they open. There is no signature and no key.
//
// The address alone opens nothing: the caller is a signed-in client of the product, and only the
// client it was made for gets the document. A wrong client, an unknown address and one that is over
// are the same `null`, so nobody learns which it was. The bytes must have the SHA-256 that the
// document's own signature covers, or they are not served.
import { DOCUMENT_URL_MAX_TTL_SECONDS } from "@infrabyx/contracts/events";
import { sha256Hex } from "./hash.js";
import { randomBytes } from "./random.js";

export interface DocumentAddressTarget {
  tenantId: string;
  documentId: string;
  version: number;
  /** The machine client that may fetch it, as your guard names it. */
  clientId: string;
  /** SHA-256 of the bytes, as `DocumentShared` and the document's JWS say it. */
  sha256: string;
  mediaType: string;
}

export interface DocumentAddressRow extends DocumentAddressTarget {
  tokenSha256: string;
  expiresAt: Date;
}

/** Your table: one row for each address. Remove the rows that are over whenever you like. */
export interface DocumentAddressStore {
  put(row: DocumentAddressRow): Promise<void>;
  find(tokenSha256: string): Promise<DocumentAddressRow | null | undefined>;
}

export interface DocumentAddressesOptions {
  store: DocumentAddressStore;
  /** An https address of the product in India; the random part is added as the last segment. */
  base: string;
  /** At most 900 (§6.13), which is the default. */
  ttlSeconds?: number;
  now?: () => Date;
}

const HEX = /^[0-9a-f]{64}$/;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

export class DocumentAddresses {
  private readonly base: string;
  private readonly ttl: number;
  private readonly now: () => Date;

  constructor(private readonly o: DocumentAddressesOptions) {
    const u = URL.parse(o.base);
    if (!u || u.protocol !== "https:" || u.username || u.password || u.search || u.hash)
      throw new RangeError("base is a plain https address");
    this.base = u.href.replace(/\/$/, "");
    this.ttl = o.ttlSeconds ?? DOCUMENT_URL_MAX_TTL_SECONDS;
    if (!Number.isInteger(this.ttl) || this.ttl < 1 || this.ttl > DOCUMENT_URL_MAX_TTL_SECONDS)
      throw new RangeError(`ttlSeconds is 1 to ${DOCUMENT_URL_MAX_TTL_SECONDS}`);
    this.now = o.now ?? (() => new Date());
  }

  /** The three address fields of `DocumentRetrieval`. */
  async issue(
    t: DocumentAddressTarget,
  ): Promise<{ url: string; issued_at: string; url_expires_at: string }> {
    if (!HEX.test(t.sha256)) throw new RangeError("sha256 is 64 hex characters");
    if (!MEDIA_TYPE.test(t.mediaType)) throw new RangeError("mediaType is a plain media type");
    if (!t.clientId || !t.tenantId) throw new RangeError("an address has one client and tenant");
    const token = Buffer.from(randomBytes(32)).toString("base64url");
    const at = this.now();
    const expiresAt = new Date(at.getTime() + this.ttl * 1000);
    await this.o.store.put({
      tenantId: t.tenantId,
      documentId: t.documentId,
      version: t.version,
      clientId: t.clientId,
      sha256: t.sha256,
      mediaType: t.mediaType,
      tokenSha256: sha256Hex(token),
      expiresAt,
    });
    return {
      url: `${this.base}/${token}`,
      issued_at: at.toISOString(),
      url_expires_at: expiresAt.toISOString(),
    };
  }

  /** What the address opens for this client, or `null`. */
  async open(token: string, clientId: string): Promise<DocumentAddressRow | null> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !clientId) return null;
    const row = await this.o.store.find(sha256Hex(token));
    if (!row || row.clientId !== clientId || row.expiresAt.getTime() <= this.now().getTime())
      return null;
    return row;
  }

  /**
   * The body and headers of the answer. A `RangeError` when the bytes are not the document that was
   * shared: answer with an error of your own and look into it.
   */
  answer(
    row: DocumentAddressRow,
    bytes: Uint8Array,
  ): { body: Uint8Array; headers: Record<string, string> } {
    if (sha256Hex(bytes) !== row.sha256)
      throw new RangeError("the bytes are not the document that was shared");
    return {
      body: bytes,
      headers: {
        "content-type": row.mediaType,
        "content-length": String(bytes.byteLength),
        "content-disposition": "attachment",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    };
  }
}
