// The Kubernetes login of `vault-transit`, shared with the SECRETS adapter `vault` (PR-FBX-110 (1)).
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultSecrets } from "../../secrets/vault.js";
import { VaultTransit, type VaultTransitOptions } from "../vault-transit.js";

const JWT = "service-account-jwt-value";
const aad = new TextEncoder().encode("a");
const text = new TextEncoder().encode("x");

let server: Server;
let address: string;
let dir: string;
let jwtPath: string;
/** The stub Vault: what the login answers, which tokens still work, and what it saw. */
let login: (n: number) => { status: number; body: string };
let valid: Set<string>;
let logins: { path: string; body: unknown; namespace: unknown }[];
let calls: { path: string; token: unknown }[];

const granted = (token: string, lease_duration: number) => ({
  status: 200,
  body: JSON.stringify({ auth: { client_token: token, lease_duration } }),
});

async function read(req: IncomingMessage): Promise<string> {
  let s = "";
  for await (const c of req) s += String(c);
  return s;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "vault-login-"));
  jwtPath = join(dir, "token");
  server = createServer((req, res) => {
    void read(req).then((body) => {
      const path = req.url ?? "";
      res.setHeader("content-type", "application/json");
      if (path.endsWith("/login")) {
        logins.push({
          path,
          body: JSON.parse(body) as unknown,
          namespace: req.headers["x-vault-namespace"],
        });
        const a = login(logins.length);
        if (a.status === 200) {
          try {
            valid.add((JSON.parse(a.body) as { auth: { client_token: string } }).auth.client_token);
          } catch {
            // a malformed answer grants nothing
          }
        }
        res.statusCode = a.status;
        return void res.end(a.body);
      }
      const token = req.headers["x-vault-token"];
      calls.push({ path, token });
      res.statusCode = valid.has(String(token)) ? 200 : 403;
      res.end(
        JSON.stringify(
          res.statusCode === 200 ? { data: { ciphertext: "vault:v1:eA==", keys: ["k"] } } : {},
        ),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true });
});
beforeEach(async () => {
  logins = [];
  calls = [];
  valid = new Set();
  login = (n) => granted(`tok-${n}`, 3600);
  await writeFile(jwtPath, `${JWT}\n`);
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
const transit = (o: Partial<VaultTransitOptions> = {}) =>
  new VaultTransit({
    address,
    auth: { kind: "kubernetes", role: "pay-kms", jwtPath },
    allowLoopbackHttp: true,
    ...o,
  });

describe("VaultTransit with the Kubernetes login", () => {
  it("logs in with the role and the service-account token, once for concurrent calls", async () => {
    const kms = transit({ namespace: "team" });
    await Promise.all([1, 2, 3].map(() => kms.encrypt("k", text, aad)));
    expect(logins).toEqual([
      {
        path: "/v1/auth/kubernetes/login",
        body: { role: "pay-kms", jwt: JWT },
        namespace: "team",
      },
    ]);
    expect(calls.map((c) => c.token)).toEqual(["tok-1", "tok-1", "tok-1"]);
  });

  it("uses another auth mount when the options name one", async () => {
    await transit({
      auth: { kind: "kubernetes", role: "r", mount: "k8s-dr", jwtPath },
    }).encrypt("k", text);
    expect(logins[0]?.path).toBe("/v1/auth/k8s-dr/login");
  });

  it("logs in again a minute before the token ends, with the file's token of that moment", async () => {
    const kms = transit();
    await kms.encrypt("k", text);
    later(3539);
    await kms.encrypt("k", text);
    expect(logins).toHaveLength(1);
    await writeFile(jwtPath, "replaced-jwt");
    later(1);
    await kms.encrypt("k", text);
    expect(logins.map((l) => (l.body as { jwt: string }).jwt)).toEqual([JWT, "replaced-jwt"]);
    expect(calls.at(-1)?.token).toBe("tok-2");
  });

  it("keeps a short-lived token for half its life, and one without a life for no second call", async () => {
    login = (n) => granted(`tok-${n}`, n === 1 ? 40 : 0);
    const kms = transit();
    await kms.encrypt("k", text);
    later(19);
    await kms.encrypt("k", text);
    expect(logins).toHaveLength(1);
    later(1);
    await kms.encrypt("k", text);
    await kms.encrypt("k", text);
    expect(logins).toHaveLength(3);
  });

  it("logs in again when a token in use was revoked, and sends the call once more", async () => {
    const kms = transit();
    await kms.encrypt("k", text);
    valid.clear();
    later(61);
    await Promise.all([kms.encrypt("k", text), kms.encrypt("k", text)]);
    expect(logins).toHaveLength(2);
    expect(calls.filter((c) => c.token === "tok-2")).toHaveLength(2);
  });

  it("takes a 403 on a new token as the policy's answer: no second login, no loop", async () => {
    const kms = transit();
    await kms.encrypt("k", text);
    valid.clear();
    later(10);
    await expect(kms.encrypt("k", text)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    expect(logins).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it.each([
    [400, "IPB-PORT-001"],
    [403, "IPB-PORT-001"],
    [404, "IPB-PORT-002"],
    [503, "IPB-PORT-002"],
  ])(
    "fails closed when the login answers %i, and tries again at the next call",
    async (st, code) => {
      login = (n) =>
        n === 1 ? { status: st, body: `{"errors":["${JWT}"]}` } : granted("tok-b", 60);
      const kms = transit();
      const e: unknown = await kms.encrypt("k", text).catch((x: unknown) => x);
      expect(e).toMatchObject({ code });
      expect(inspect(e, { depth: 9 })).not.toContain(JWT);
      expect(calls).toHaveLength(0);
      await kms.encrypt("k", text);
      expect(calls.map((c) => c.token)).toEqual(["tok-b"]);
    },
  );

  it.each([
    ["no token", "{}"],
    ["null", "null"],
    ["a body that is not JSON", "<html>secret-token"],
    ["an empty token", '{"auth":{"client_token":"","lease_duration":60}}'],
  ])("refuses a login answer with %s, and does not quote it", async (_what, body) => {
    login = () => ({ status: 200, body });
    const e: unknown = await transit()
      .encrypt("k", text)
      .catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "IPB-PORT-002" });
    expect(inspect(e, { depth: 9 })).not.toContain("secret-token");
    expect(calls).toHaveLength(0);
  });

  it("says that the service-account token is missing, and sends nothing", async () => {
    const kms = transit({ auth: { kind: "kubernetes", role: "r", jwtPath: join(dir, "none") } });
    await expect(kms.encrypt("k", text)).rejects.toMatchObject({ code: "IPB-PORT-001" });
    await expect(kms.decrypt("k", text)).rejects.toMatchObject({ code: "IPB-KMS-001" });
    expect(logins).toHaveLength(0);
  });

  it("never shows the token when the adapter itself is printed", async () => {
    const kms = transit();
    await kms.encrypt("k", text);
    expect(inspect(kms, { depth: 9, showHidden: true })).not.toContain("tok-1");
  });

  it("still takes a static token and a token provider", async () => {
    valid = new Set(["s", "p"]);
    await transit({ auth: { kind: "token", token: "s" } }).encrypt("k", text);
    await transit({ auth: { kind: "token-provider", token: async () => "p" } }).encrypt("k", text);
    expect(calls.map((c) => c.token)).toEqual(["s", "p"]);
    expect(logins).toHaveLength(0);
  });
});

describe("VaultSecrets with the same login", () => {
  it("shares one login between concurrent calls and replaces a revoked token", async () => {
    const s = new VaultSecrets({
      address,
      auth: { kind: "kubernetes", role: "pay", jwtPath },
      allowLoopbackHttp: true,
    });
    await Promise.all([s.list("a/"), s.list("b/")]);
    expect(logins).toHaveLength(1);
    valid.clear();
    later(120);
    expect(await s.list("a/")).toEqual(["a/k"]);
    expect(logins).toHaveLength(2);
    expect(await s.health()).toMatchObject({ status: "down" }); // the stub has no /sys/health
  });

  it("asks a token provider at each call, so a renewed token needs no new start (PR-OH-55)", async () => {
    const file = join(dir, "renewed");
    await writeFile(file, "one\n");
    const s = new VaultSecrets({
      address,
      auth: { kind: "token-provider", token: () => readFile(file, "utf8") },
      allowLoopbackHttp: true,
    });
    valid = new Set(["one"]);
    await s.list("a/");
    valid = new Set(["two"]);
    await writeFile(file, "two\n");
    await s.list("a/");
    expect(calls.map((c) => c.token)).toEqual(["one", "two"]);
    expect(logins).toHaveLength(0);
  });

  it("sends nothing without a token, and never shows what the provider threw", async () => {
    for (const token of [
      async () => " ",
      async () => Promise.reject(new Error("secret-token in /run/token")),
    ]) {
      const auth = { kind: "token-provider" as const, token };
      const s = new VaultSecrets({ address, auth, allowLoopbackHttp: true });
      const e = await s.list("a/").catch((x: unknown) => x);
      expect(e).toMatchObject({ code: "IPB-PORT-001" });
      expect(inspect(e, { depth: 9 })).not.toContain("secret-token");
      await expect(transit({ auth }).encrypt("k", text)).rejects.toMatchObject({
        code: "IPB-PORT-001",
      });
    }
    expect(calls).toHaveLength(0);
  });
});
