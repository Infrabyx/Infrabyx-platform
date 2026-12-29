// The SHA-256 fingerprint of a file, computed in the browser (`@infrabyx/crypto/fingerprint-browser`;
// Finbyx PR-FBX-944; IPB-02 data minimisation; IPB-12-05). The file never leaves the device: only the
// fingerprint is posted. The digest is the browser's own WebCrypto; nothing here implements a
// primitive. WebCrypto takes the whole file at once, so a file above `maxBytes` is refused before it
// is read. No `node:` import, so it bundles for the browser.

/** The largest file read by default: 50 MB. */
export const FINGERPRINT_MAX_BYTES = 50 * 1024 * 1024;

export type FingerprintFault = "empty" | "too_large" | "unreadable" | "unavailable";

export type FingerprintResult =
  /** 64 lower-case hexadecimal characters. */
  { sha256: string } | { fault: FingerprintFault };

export interface FingerprintOptions {
  maxBytes?: number;
  /** Default `globalThis.crypto`; tests pass another WebCrypto. */
  crypto?: Crypto;
}

/**
 * The fingerprint of `file`, or why there is none: the file is `empty`, `too_large` or `unreadable`
 * (moved or changed since it was chosen), or the page has no WebCrypto (`unavailable`: a page that
 * was not served over HTTPS). It never throws.
 */
export async function fingerprintOf(
  file: Blob,
  o: FingerprintOptions = {},
): Promise<FingerprintResult> {
  if (file.size === 0) return { fault: "empty" };
  if (file.size > (o.maxBytes ?? FINGERPRINT_MAX_BYTES)) return { fault: "too_large" };
  const subtle = (o.crypto ?? globalThis.crypto)?.subtle;
  if (!subtle) return { fault: "unavailable" };
  try {
    const digest = new Uint8Array(await subtle.digest("SHA-256", await file.arrayBuffer()));
    return { sha256: Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") };
  } catch {
    return { fault: "unreadable" };
  }
}
