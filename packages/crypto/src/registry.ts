// Algorithm registry and CBOM export (IPB-12 §12.6 item 1; fut.cbom-export OFF by default).
export type AlgorithmPurpose =
  | "hash"
  | "mac"
  | "aead"
  | "signature"
  | "kdf"
  | "rng"
  | "key-agreement"
  | "key-transport"
  | "file-encryption";
export type AlgorithmStatus = "approved" | "deprecated" | "planned";

export interface AlgorithmInfo {
  id: string;
  purpose: AlgorithmPurpose;
  status: AlgorithmStatus;
  primitive: string;
  parameterSet: string;
  oid?: string;
  usedFor: string[];
  note?: string;
}

export const ALGORITHMS: readonly AlgorithmInfo[] = Object.freeze([
  {
    id: "sha-256",
    purpose: "hash",
    status: "approved",
    primitive: "hash",
    parameterSet: "256",
    oid: "2.16.840.1.101.3.4.2.1",
    usedFor: [
      "audit ledger chain (C-01)",
      "digests",
      "migration checksums",
      "partner mTLS client-certificate thumbprint x5t#S256 (RFC 8705 §3.1) and fingerprint (PR-UDF-064, R1-D-238)",
      "PAdES/CMS verification digests, ESS certificate hashes and OCSP CertIDs (C-28, R1-D-246); verify only",
      "SSH host-key fingerprints (OpenSSH SHA256:, pinned, no trust on first use) and the curve25519-sha256 exchange hash (RFC 8731), FILE_TRANSFER sftp only (C-29, R1-D-254)",
      "the fingerprint of a file in the browser, by WebCrypto (`fingerprint-browser`; PR-FBX-944, R1-D-752)",
      "pins of certification authorities for the phone apps: the SHA-256 of the public key, compared by the operating system (IPB-02-50; PR-UDF-101, R1-D-756)",
    ],
  },
  {
    id: "sha-384",
    purpose: "hash",
    status: "approved",
    primitive: "hash",
    parameterSet: "384",
    oid: "2.16.840.1.101.3.4.2.2",
    usedFor: [
      "PAdES/CMS verification digests, ESS certificate hashes and OCSP CertIDs only (C-28, R1-D-246); verify only",
    ],
  },
  {
    id: "sha-512",
    purpose: "hash",
    status: "approved",
    primitive: "hash",
    parameterSet: "512",
    oid: "2.16.840.1.101.3.4.2.3",
    usedFor: [
      "PAdES/CMS verification digests, ESS certificate hashes and OCSP CertIDs only (C-28, R1-D-246); verify only",
      "inside Ed25519 (RFC 8032) for ssh-ed25519 only, in the SSH library (C-29, R1-D-254)",
    ],
  },
  {
    id: "hmac-sha-256",
    purpose: "mac",
    status: "approved",
    primitive: "mac",
    parameterSet: "256",
    oid: "1.2.840.113549.2.9",
    usedFor: [
      "ip_hash/ua_hash/actor pseudonyms (C-02)",
      "blind index (C-05)",
      "vendor webhook signatures: Razorpay, Cashfree, Meta, Standard Webhooks v1 (C-13; R1-D-199, owner review #150)",
      "telemetry and flag-context ID hashes, 128-bit truncation (C-21)",
      "suppression and marketing-consent address hash (C-23)",
      "LiveKit only, as HS256 JWTs: join tokens (≤ 300 s, one room, one identity), server-API tokens (≤ 60 s, one grant) and webhook verification (C-26); never for any other token",
      "offered in the SSH MAC list as hmac-sha2-256-etm@openssh.com only because the protocol needs a list; never negotiated, as every SSH cipher offered is AEAD (C-29, R1-D-254)",
      "EXTERNAL register export pseudonyms: KMS mac under the tenant's MAC key over label, scope and value, 128-bit truncation; never a caller's key (C-33, PR-FBX-72, R1-D-444)",
    ],
  },
  {
    id: "hmac-sha1",
    purpose: "mac",
    status: "approved",
    primitive: "mac",
    parameterSet: "160",
    oid: "1.2.840.113549.2.7",
    usedFor: ["Leegality webhook verification only (C-25); never for signing anything of ours"],
  },
  {
    id: "aes-256-gcm",
    purpose: "aead",
    status: "approved",
    primitive: "ae",
    parameterSet: "256",
    oid: "2.16.840.1.101.3.4.1.46",
    usedFor: [
      "field envelope encryption (C-04)",
      "LocalKms data-key wrap",
      "CMS AuthEnvelopedData content (RFC 5084) of an archive sealed for a lender's certificate (C-34, R1-D-700); encrypt only",
      "SSH transport cipher aes256-gcm@openssh.com (RFC 5647), inside the SSH library, FILE_TRANSFER sftp only (C-29, R1-D-254)",
    ],
  },
  {
    id: "ecdsa-p256-sha256",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "P-256",
    oid: "1.2.840.10045.4.3.2",
    usedFor: [
      "the assertion of a product that asks another, at the token endpoint and with each call: KMS sign, 60 seconds, used once (owner answer #391, R1-D-738)",
      "audit anchor signatures (C-03)",
      "JWT ES256 verification (C-11)",
      "export manifest and ExportCompleted detached JWS through KMS sign (C-22)",
      "regulated Ecosystem messages, detached JWS with kid, iat and jti through KMS sign (C-22 profile, R1-D-08)",
      "DPoP proof verification for customer sessions: ES256 only, jkt binding, iat window, jti replay (C-11, R1-D-18)",
      "DPoP proof signing in a customer's browser (`dpop-browser`): WebCrypto ES256 over a non-extractable P-256 key kept in IndexedDB, rotated on sign-out; the C-11 profile verifyDpopProof checks (PR-FBX-999, owner answer #9117, R1-D-506)",
      "DPoP proofs of a caller from outside with a bound token: the C-11 profile, made and checked by node:crypto (PR-FBX-940, R1-D-753)",
      "Apple App Attest assertion and credential-certificate verification, with the counter (C-27, R1-D-59); verify only",
      "on-premises agent request proofs: the C-22 profile with typ ipb-agent-request+jws, bound to tenant, agent, seq, method, path and body digest; agent-held P-256 keys (TallyPrime agent, R1-D-178)",
      "document transfer integrity (Ecosystem §3.6): the C-22 profile with typ ipb-document+jws over the JCS descriptor { document_id, version, sha256 } (PR-UDF-053, R1-D-219)",
      "document transfer integrity, descriptor v2: the same C-22 profile with typ ipb-document-v2+jws over the JCS descriptor { application_id?, document_id, media_type, sha256, size_bytes, type, version } (PR-UDF-061, R1-D-236)",
      "partner mTLS pinned-CA check: X.509 issuer signatures on P-256 only, verify only; any other issuer algorithm refused (PR-UDF-064, R1-D-238; owner question #170)",
      "outbound partner mTLS client authentication: the TLS CertificateVerify signature with the platform's SECRETS-held P-256 client key; any other key type refused (PR-UDF-069, R1-D-250; owner question #180)",
    ],
  },
  {
    id: "ecdsa-p384-sha384",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "P-384",
    oid: "1.2.840.10045.4.3.3",
    usedFor: [
      "Apple App Attest certificate chain to the pinned Apple App Attestation root only (C-27, R1-D-59); verify only",
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "rsassa-pss-sha256",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "RSA ≥ 2048, MGF1-SHA-256, salt 32",
    oid: "1.2.840.113549.1.1.10",
    usedFor: [
      "JWT PS256 verification (C-11)",
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "rsassa-pss-sha384",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "RSA ≥ 2048, MGF1-SHA-384, salt as signed",
    oid: "1.2.840.113549.1.1.10",
    usedFor: [
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "rsassa-pss-sha512",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "RSA ≥ 2048, MGF1-SHA-512, salt as signed",
    oid: "1.2.840.113549.1.1.10",
    usedFor: [
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "rsassa-pkcs1-v1_5-sha256",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "RSA, vendor-defined",
    oid: "1.2.840.113549.1.1.11",
    usedFor: [
      "Amazon SNS SignatureVersion 2 verification only (C-13)",
      "Google service-account assertion for FCM, Vertex AI and Play Integrity OAuth only (C-24, PL4-C-01, R1-D-59); never for platform tokens",
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "rsassa-pkcs1-v1_5-sha384",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "RSA ≥ 2048",
    oid: "1.2.840.113549.1.1.12",
    usedFor: [
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "rsassa-pkcs1-v1_5-sha512",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "RSA ≥ 2048",
    oid: "1.2.840.113549.1.1.13",
    usedFor: [
      "PAdES/CMS signature verification only: the CMS signer, its certificate chain to the pinned CCA India trust, RFC 3161 timestamps, caller-supplied CRLs and OCSP responses (C-28, R1-D-246); verify only, never sign",
    ],
  },
  {
    id: "hkdf-sha256",
    purpose: "kdf",
    status: "approved",
    primitive: "kdf",
    parameterSet: "256",
    usedFor: [
      "LocalKms dev key derivation (C-10)",
      "telemetry ID key, label ipb/telemetry-id/v1 (C-21)",
    ],
  },
  {
    id: "ctr-drbg-os",
    purpose: "rng",
    status: "approved",
    primitive: "drbg",
    parameterSet: "os",
    usedFor: ["node:crypto.randomBytes (C-06)"],
  },
  {
    // C-29 (owner instruction 21 Nov 2026 07:30 IST, R1-D-249; R1-D-254): Ed25519 in SSH only. The
    // generic `ed25519` entry below stays planned, so signRecord and the KMS port still refuse it.
    id: "ssh-ed25519",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "Ed25519",
    oid: "1.3.101.112",
    usedFor: [
      "SFTP client authentication with the ssh-ed25519 user key held in SECRETS (RFC 8709), signed inside the SSH library, FILE_TRANSFER sftp only (C-29, R1-D-254)",
      "verification of the server's ssh-ed25519 host-key signature, inside the SSH library, the key pinned by SHA-256 fingerprint (C-29, R1-D-254); verify only",
    ],
    note: "SSH only; key parsing and fingerprints in ssh.ts, the protocol in ssh2 on node:crypto",
  },
  {
    id: "curve25519-sha256",
    purpose: "key-agreement",
    status: "approved",
    primitive: "key-agree",
    parameterSet: "X25519",
    oid: "1.3.101.110",
    usedFor: [
      "SSH key exchange curve25519-sha256 (RFC 8731), inside the SSH library, FILE_TRANSFER sftp only (C-29, R1-D-254)",
    ],
  },
  {
    id: "rsa-oaep-sha256",
    purpose: "key-transport",
    status: "approved",
    primitive: "pke",
    parameterSet: "3072+",
    oid: "1.2.840.113549.1.1.7",
    usedFor: [
      "the content key of an archive sealed for a lender's certificate (RFC 8017, RFC 4055; C-34, R1-D-700); encrypt only, the platform has no private key",
      "the import of a tenant's own key material into AWS KMS (RSAES_OAEP_SHA_256; C-41, R1-D-754): the tenant wraps, AWS unwraps, the platform passes the wrapped form on; off, owner question #400",
    ],
  },
  {
    // C-42 (owner answer #371; PR-FBX-114, R1-D-757): the packet that GnuPG reads. Its integrity check
    // is SHA-1 inside the encryption, as the format says; it is no signature and no stored proof.
    id: "openpgp-seipdv1-aes256",
    purpose: "file-encryption",
    status: "approved",
    primitive: "other",
    parameterSet: "AES-256; Curve25519, NIST P-256/384/521 or RSA 3072+",
    usedFor: [
      "a file for one counterparty under its own OpenPGP key (RFC 9580 §5.13.1), by the library openpgp 6.3.2, FILE_ENCRYPTION only (C-42, R1-D-757); encrypt only",
    ],
  },
  {
    id: "chacha20-poly1305",
    purpose: "aead",
    status: "approved",
    primitive: "ae",
    parameterSet: "256",
    usedFor: [
      "SSH transport cipher chacha20-poly1305@openssh.com, inside the SSH library, FILE_TRANSFER sftp only (C-29, R1-D-254)",
    ],
  },
  {
    // C-40 (owner, 29 Dec 2026; PR-OH-50, R1-D-744): Ed25519 for requests between our products only,
    // as Ecosystem Spec §3.6 asks. The generic `ed25519` entry below stays planned.
    id: "http-signature-ed25519",
    purpose: "signature",
    status: "approved",
    primitive: "signature",
    parameterSet: "Ed25519",
    oid: "1.3.101.112",
    usedFor: [
      "RFC 9421 signature of an HTTP request or webhook between Infrabyx products (C-40, R1-D-744); signed in the KMS, verified by node:crypto; never a stored proof",
    ],
  },
  {
    id: "ed25519",
    purpose: "signature",
    status: "planned",
    primitive: "signature",
    parameterSet: "Ed25519",
    oid: "1.3.101.112",
    usedFor: [],
    note: "KMS support differs between providers [VERIFY] (C-03)",
  },
  {
    id: "ml-dsa-65+ecdsa-p256",
    purpose: "signature",
    status: "planned",
    primitive: "signature",
    parameterSet: "ML-DSA-65 hybrid",
    usedFor: [],
    note: "behind crypto.pqc.sign_hybrid / fut.pqc-hybrid-sign (IPB-OI-01-10)",
  },
]);

export function algorithmInfo(id: string): AlgorithmInfo | undefined {
  return ALGORITHMS.find((a) => a.id === id);
}

export function assertApproved(id: string, purpose?: AlgorithmPurpose): AlgorithmInfo {
  const a = algorithmInfo(id);
  if (!a || a.status !== "approved")
    throw new Error(`algorithm ${id} is not approved in the crypto registry`);
  if (purpose && a.purpose !== purpose)
    throw new Error(`algorithm ${id} is not approved for ${purpose}`);
  return a;
}

/** CycloneDX 1.6 cryptographic-asset BOM (CBOM) of the registry (IPB-12 A6). */
export function cbom(
  opts: { serialNumber?: string; timestamp?: string } = {},
): Record<string, unknown> {
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    ...(opts.serialNumber ? { serialNumber: opts.serialNumber } : {}),
    version: 1,
    metadata: {
      ...(opts.timestamp ? { timestamp: opts.timestamp } : {}),
      component: { type: "library", name: "@infrabyx/crypto" },
    },
    components: ALGORITHMS.map((a) => ({
      type: "cryptographic-asset",
      "bom-ref": `crypto/algorithm/${a.id}`,
      name: a.id,
      cryptoProperties: {
        assetType: "algorithm",
        ...(a.oid ? { oid: a.oid } : {}),
        algorithmProperties: {
          primitive: a.primitive,
          parameterSetIdentifier: a.parameterSet,
          executionEnvironment: "software-plain-ram",
        },
      },
      properties: [
        { name: "infrabyx:status", value: a.status },
        { name: "infrabyx:usedFor", value: a.usedFor.join("; ") },
      ],
    })),
  };
}
