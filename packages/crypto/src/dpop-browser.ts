// DPoP proofs (RFC 9449) made in the browser, for a web portal's customer session (`@infrabyx/
// crypto/dpop-browser`; Finbyx PR-FBX-999, owner answer #9117 "browser-held key", R1-D-506). The
// profile is the one `verifyDpopProof` checks (C-11, R1-D-18): ES256 over a P-256 key, a header of
// exactly `typ`, `alg` and `jwk`, a payload of `jti`, `htm`, `htu`, `iat` and, with an access token,
// `ath`. The key pair is made by WebCrypto with a non-extractable private key, so no script, not even
// this module, can read it; it is kept in IndexedDB (structured clone keeps it non-extractable) so
// the session survives a reload, and deleted on sign-out, so the next session has a new key (rotation).
// Every operation is the browser's own WebCrypto (`generateKey`, `sign`, `digest`,
// `getRandomValues`): nothing here implements a primitive, and products call this module instead of
// writing their own (IPB-12-05). No `node:` import, so it bundles for the browser.

/** An EC P-256 public key as a DPoP proof carries it (the same shape as `DpopJwk`). */
export interface BrowserDpopJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

/** Where the key pair is kept between page loads. */
export interface DpopKeyStore {
  /** The stored pair, or undefined. */
  get(): Promise<CryptoKeyPair | undefined>;
  /**
   * Keep `pair` unless a pair is already stored, and answer the one kept, so two tabs that make a
   * key at once end up with the same one.
   */
  putIfAbsent(pair: CryptoKeyPair): Promise<CryptoKeyPair>;
  /** Forget the pair (sign-out). */
  delete(): Promise<void>;
  /** False for the in-memory fallback: the key lasts for this page only. */
  readonly persistent: boolean;
}

export interface BrowserDpopOptions {
  /** Default `indexedDbDpopKeyStore()`, or `memoryDpopKeyStore()` where IndexedDB is unavailable. */
  store?: DpopKeyStore;
  /** Default `globalThis.crypto`; tests pass another WebCrypto. */
  crypto?: Crypto;
  /** Seconds since the epoch; default the clock (`Date.now()`). */
  now?: () => number;
}

/** What one proof is for. */
export interface BrowserDpopProofInput {
  /** The request's method, upper case. */
  htm: string;
  /** The request's URL; its query and fragment are dropped (RFC 9449 §4.2). */
  htu: string;
  /** The access token the request carries, which adds `ath`. */
  accessToken?: string;
}

export interface BrowserDpop {
  /** The public key the proofs carry. */
  jwk(): Promise<BrowserDpopJwk>;
  /** Its RFC 7638 thumbprint: the `dpop_jkt` to send at authorisation, the token's `cnf.jkt`. */
  thumbprint(): Promise<string>;
  /** A compact DPoP proof JWT for one request, with a fresh `jti`. */
  proof(p: BrowserDpopProofInput): Promise<string>;
  /** Discard the key and make a new one now. */
  rotate(): Promise<void>;
  /** Discard the key on sign-out; the next proof makes a new one. */
  signOut(): Promise<void>;
  /** Whether the key survives a reload (IndexedDB) or lasts for this page only. */
  readonly persistent: boolean;
}

const ALG = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;
const HTM = /^[A-Z]{3,10}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const b64json = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));

/**
 * The URL as `htu`: https (http only for localhost), no query, no fragment, no credentials, the host
 * lowercased and the default port dropped, the same form the verifier compares.
 */
export function dpopHtu(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new TypeError("htu: not an absolute URL");
  }
  if (u.username || u.password) throw new TypeError("htu: credentials in the URL");
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname)))
    throw new TypeError("htu: https only (http for localhost)");
  return `${u.protocol}//${u.host}${u.pathname}`;
}

async function sha256b64(c: Crypto, s: string): Promise<string> {
  return b64url(new Uint8Array(await c.subtle.digest("SHA-256", enc.encode(s))));
}

/** In-memory key store, for a browser without IndexedDB (some private windows) and for tests. */
export function memoryDpopKeyStore(): DpopKeyStore {
  let pair: CryptoKeyPair | undefined;
  return {
    persistent: false,
    get: async () => pair,
    putIfAbsent: async (p) => (pair ??= p),
    delete: async () => {
      pair = undefined;
    },
  };
}

export interface IndexedDbDpopKeyStoreOptions {
  /** Default "infrabyx-dpop". */
  dbName?: string;
  /** One key per name, for a page that holds sessions with more than one issuer. Default "default". */
  keyName?: string;
  /** Default `globalThis.indexedDB`. */
  indexedDB?: IDBFactory;
}

const STORE = "keys";

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
  });
}

/** The key pair in IndexedDB, as non-extractable `CryptoKey` objects (never as key material). */
export function indexedDbDpopKeyStore(o: IndexedDbDpopKeyStoreOptions = {}): DpopKeyStore {
  const idb = o.indexedDB ?? globalThis.indexedDB;
  if (!idb) throw new Error("IndexedDB is not available");
  const name = o.keyName ?? "default";
  let db: Promise<IDBDatabase> | undefined;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = idb.open(o.dbName ?? "infrabyx-dpop", 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error("IndexedDB open failed"));
      r.onblocked = () => reject(new Error("IndexedDB open blocked"));
    }));
  const tx = async (mode: IDBTransactionMode) =>
    (await open()).transaction(STORE, mode).objectStore(STORE);
  const valid = (v: unknown): v is CryptoKeyPair =>
    typeof v === "object" &&
    v !== null &&
    (v as CryptoKeyPair).privateKey instanceof CryptoKey &&
    (v as CryptoKeyPair).publicKey instanceof CryptoKey;
  return {
    persistent: true,
    async get() {
      const v: unknown = await request((await tx("readonly")).get(name));
      return valid(v) ? v : undefined;
    },
    async putIfAbsent(pair) {
      // One readwrite transaction reads and writes, so a second tab's pair loses to the first.
      const s = await tx("readwrite");
      const cur: unknown = await request(s.get(name));
      if (valid(cur)) return cur;
      await request(s.put(pair, name));
      return pair;
    },
    async delete() {
      await request((await tx("readwrite")).delete(name));
    },
  };
}

function defaultStore(): DpopKeyStore {
  try {
    return globalThis.indexedDB ? indexedDbDpopKeyStore() : memoryDpopKeyStore();
  } catch {
    return memoryDpopKeyStore();
  }
}

/** A browser's DPoP proof maker over a key it creates on first use. */
export function browserDpop(o: BrowserDpopOptions = {}): BrowserDpop {
  const c = o.crypto ?? globalThis.crypto;
  if (!c?.subtle) throw new Error("WebCrypto is not available (a secure context is required)");
  const store = o.store ?? defaultStore();
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  let current: Promise<{ pair: CryptoKeyPair; jwk: BrowserDpopJwk }> | undefined;

  const make = async () => {
    const pair = (await c.subtle.generateKey(ALG, false, ["sign", "verify"])) as CryptoKeyPair;
    return store.putIfAbsent(pair);
  };
  const load = () =>
    (current ??= (async () => {
      const pair = (await store.get()) ?? (await make());
      if (pair.privateKey.extractable) throw new Error("the stored DPoP key is extractable");
      const j = await c.subtle.exportKey("jwk", pair.publicKey);
      if (j.kty !== "EC" || j.crv !== "P-256" || !j.x || !j.y)
        throw new Error("the stored DPoP key is not a P-256 key");
      return { pair, jwk: { kty: "EC", crv: "P-256", x: j.x, y: j.y } as BrowserDpopJwk };
    })().catch((e: unknown) => {
      current = undefined;
      throw e;
    }));

  const thumbprint = async () => {
    const { jwk } = await load();
    // RFC 7638: the required members in lexical order, no whitespace.
    return sha256b64(c, JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
  };

  return {
    persistent: store.persistent,
    jwk: async () => ({ ...(await load()).jwk }),
    thumbprint,
    async proof(p) {
      if (!HTM.test(p.htm)) throw new TypeError("htm: an upper-case HTTP method");
      const htu = dpopHtu(p.htu);
      if (p.accessToken !== undefined && !/^[\x21-\x7e]+$/.test(p.accessToken))
        throw new TypeError("accessToken: not a token");
      const { pair, jwk } = await load();
      const jti = new Uint8Array(16);
      c.getRandomValues(jti);
      const h = b64json({ typ: "dpop+jwt", alg: "ES256", jwk });
      const body = b64json({
        jti: b64url(jti),
        htm: p.htm,
        htu,
        iat: now(),
        ...(p.accessToken !== undefined ? { ath: await sha256b64(c, p.accessToken) } : {}),
      });
      // WebCrypto's ECDSA signature is r || s, 64 bytes: JWS's ES256 form as it is.
      const sig = await c.subtle.sign(SIGN, pair.privateKey, enc.encode(`${h}.${body}`));
      return `${h}.${body}.${b64url(new Uint8Array(sig))}`;
    },
    async rotate() {
      current = undefined;
      await store.delete();
      await load();
    },
    async signOut() {
      current = undefined;
      await store.delete();
    },
  };
}
