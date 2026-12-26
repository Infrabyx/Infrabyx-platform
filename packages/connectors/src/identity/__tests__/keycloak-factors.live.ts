// A customer's second factors on a real Keycloak (LawDocs PR-LD-12 and PR-LD-28, R1-D-636): the
// `CustomerFactors.java` step of the extension, reached as a product reaches it and, for what the
// platform never sends, straight at the token endpoint. Run by keycloak-customer.contract.test.ts,
// which owns the container.
import { createServer } from "node:http";
import { chromium } from "playwright-core";
import { beforeAll, describe, expect, it } from "vitest";
import type {
  CustomerFactorNotice,
  NewFactorChallenge,
  NewPasskeyAnswer,
  PasskeyAnswer,
  PasskeyCreationOptions,
  PasskeyRequestOptions,
  VerifiedCustomerClaims,
} from "@infrabyx/contracts/ports";
import { MemoryReplayStore } from "@infrabyx/crypto";
import { totp } from "@infrabyx/testing";
import { MemoryRevocationStore } from "../common.js";
import { MemoryCustomerAuthStore } from "../customer.js";
import { KeycloakCustomerIdentity, keycloakCustomerUsername } from "../keycloak-customer.js";
import { capturingSender, testDevice, type TestDevice } from "./dpop-device.js";
import { base32Decode, PasskeyDevice, type Wrong } from "./passkey-device.js";

const REALM = "ipb-customer-factors";
const TENANT = "tnt_f";
const ORIGIN = "http://localhost:3000";
const URL_ = "https://api.example.test/v1/me";

/** The members of a page used here; this package's types have no DOM. */
interface BrowserPage {
  PublicKeyCredential: Record<
    "parseCreationOptionsFromJSON" | "parseRequestOptionsFromJSON",
    (json: unknown) => unknown
  >;
  navigator: {
    credentials: Record<
      "create" | "get",
      (o: { publicKey: unknown }) => Promise<{ toJSON(): unknown }>
    >;
  };
}

/** The browser's part, as the product guide gives it (§7mt): JSON in, JSON out. */
const inBrowser = (page: import("playwright-core").Page) => ({
  create: (o: PasskeyCreationOptions) =>
    page.evaluate(async (json) => {
      const w = globalThis as unknown as BrowserPage;
      const publicKey = w.PublicKeyCredential.parseCreationOptionsFromJSON(json);
      return (await w.navigator.credentials.create({ publicKey })).toJSON();
    }, o) as Promise<NewPasskeyAnswer>,
  get: (o: PasskeyRequestOptions) =>
    page.evaluate(async (json) => {
      const w = globalThis as unknown as BrowserPage;
      const publicKey = w.PublicKeyCredential.parseRequestOptionsFromJSON(json);
      return (await w.navigator.credentials.get({ publicKey })).toJSON();
    }, o) as Promise<PasskeyAnswer>,
});

export function customerFactorsLive(
  at: () => { base: string; admin: { username: string; password: string } },
  /** Without `exe` the browser case is skipped, but never in CI. */
  browserOf: { exe?: string; ci: boolean },
): void {
  describe("@IPB-01-15 @IPB-02-02 customers' second factors on keycloak (R1-D-636)", () => {
    const store = new MemoryCustomerAuthStore();
    const mail = capturingSender();
    const notices: CustomerFactorNotice[] = [];
    const spec = {
      realm: REALM,
      apiClientId: "ipb-customer-api",
      adminClientId: "ipb-customer-admin",
      audience: "ipb-customer-api",
      customerRoles: ["IPB_CUSTOMER"],
      factors: { rpId: "localhost", name: "Example", origins: [ORIGIN] },
    };
    let p: KeycloakCustomerIdentity;
    let clientSecret = "";
    const htu = () => `${at().base}/realms/${REALM}/protocol/openid-connect/token`;
    const proof = (d: TestDevice) => d.proof("POST", htu());

    beforeAll(async () => {
      const { base, admin } = at();
      const secrets = await KeycloakCustomerIdentity.applyCustomerRealm({
        baseUrl: base,
        masterAdmin: admin,
        allowLoopbackHttp: true,
        spec,
      });
      clientSecret = secrets.clientSecret;
      p = new KeycloakCustomerIdentity({
        baseUrl: base,
        realm: REALM,
        clientId: spec.apiClientId,
        clientSecret,
        adminClientId: spec.adminClientId,
        adminClientSecret: secrets.adminClientSecret,
        audience: spec.audience,
        store,
        replay: new MemoryReplayStore(),
        revocations: new MemoryRevocationStore(),
        sender: { ...mail.sender, factorNotice: async (m) => void notices.push(m) },
        customerRoles: ["IPB_CUSTOMER"],
        allowLoopbackHttp: true,
        factors: true,
        factorSite: { rpId: "localhost", name: "Example" },
        mayConfirmFactorReset: async () => true,
      });
    });

    /** Put Keycloak's own account client back as it is in a new realm. */
    const accountClientOn = async () => {
      const { base, admin } = at();
      const t = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", ...admin }),
      }).then((r) => r.json() as Promise<{ access_token: string }>);
      const headers = {
        authorization: `Bearer ${t.access_token}`,
        "content-type": "application/json",
      };
      const url = `${base}/admin/realms/${REALM}/clients`;
      const [c] = (await fetch(`${url}?clientId=account`, { headers }).then((r) =>
        r.json(),
      )) as Array<{ id: string; enabled: boolean }>;
      const r = await fetch(`${url}/${c!.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ ...c, enabled: true }),
      });
      if (!r.ok) throw new Error(`account client: ${r.status}`);
      return c!.enabled;
    };

    const claimsOf = (d: TestDevice, accessToken: string): Promise<VerifiedCustomerClaims> =>
      p.verifyRequest({
        authorization: `DPoP ${accessToken}`,
        dpopProof: d.proof("GET", URL_, { accessToken }),
        method: "GET",
        url: URL_,
        fresh: true,
      });

    class Person {
      readonly device = testDevice();
      token = "";
      constructor(readonly login: string) {}
      async signIn() {
        // The resend interval is another test's business.
        (store as unknown as { guards: Map<string, unknown> }).guards.clear();
        const c = await p.startChallenge({
          tenantId: TENANT,
          channel: "sms",
          login: this.login,
          dpopProof: proof(this.device),
        });
        const s = await p.verifyChallenge({
          tenantId: TENANT,
          challengeId: c.challengeId,
          code: mail.inbox.get(this.login)!,
          dpopProof: proof(this.device),
        });
        this.token = s.accessToken;
        return this;
      }
      claims() {
        return claimsOf(this.device, this.token);
      }
      async start(kind: "passkey" | "app") {
        const c = await p.startAddFactor({
          claims: await this.claims(),
          kind,
          name: "Asha",
          dpopProof: proof(this.device),
        });
        if (c.kind !== kind) throw new Error("another kind");
        return c;
      }
      /** Everything `addFactor` needs, made but not sent. */
      async readyPasskey() {
        const c = (await this.start("passkey")) as Extract<NewFactorChallenge, { kind: "passkey" }>;
        return {
          claims: await this.claims(),
          challengeId: c.challengeId,
          answer: new PasskeyDevice(ORIGIN).create(c.publicKey),
          dpopProof: proof(this.device),
        };
      }
      async addPasskey(k = new PasskeyDevice(ORIGIN), w: Wrong = {}) {
        const c = (await this.start("passkey")) as Extract<NewFactorChallenge, { kind: "passkey" }>;
        const done = await p.addFactor({
          claims: await this.claims(),
          challengeId: c.challengeId,
          answer: k.create(c.publicKey, w),
          label: "Laptop",
          dpopProof: proof(this.device),
        });
        return { k, done };
      }
      async check(k: PasskeyDevice, w: Wrong = {}) {
        const claims = await this.claims();
        const c = await p.startFactorCheck({
          claims,
          kind: "passkey",
          dpopProof: proof(this.device),
        });
        if (c.kind !== "passkey") throw new Error("another kind");
        return p.confirmFactorCheck({
          claims,
          challengeId: c.challengeId,
          answer: k.get(c.publicKey, w),
          dpopProof: proof(this.device),
        });
      }
    }
    const withPasskey = async (k: PasskeyDevice, d: TestDevice, w: Wrong = {}, tenant = TENANT) => {
      const c = await p.startPasskeySignIn({ tenantId: tenant, dpopProof: proof(d) });
      return p.signInWithPasskey({
        tenantId: tenant,
        challengeId: c.challengeId,
        answer: k.get(c.publicKey, w),
        dpopProof: proof(d),
      });
    };
    /** Between tests and wrong answers: Keycloak locks an account for two failures in one second. */
    const calm = async () => {
      (store as unknown as { guards: Map<string, unknown> }).guards.clear();
      await new Promise((r) => setTimeout(r, 1_200));
    };
    const refused = (reason: string) => ({ code: "IPB-IDN-001", meta: { reason } });

    it("adds a passkey, signs in with it, and refuses every wrong answer", async () => {
      const a = await new Person("+919800005001").signIn();
      const { sub } = await a.claims();
      for (const w of [
        { origin: "https://evil.example" },
        { rpId: "evil.example" },
        { challenge: "x".repeat(43) },
        { unverified: true },
      ] satisfies Wrong[]) {
        await expect(
          a.addPasskey(new PasskeyDevice(ORIGIN), w),
          JSON.stringify(w),
        ).rejects.toMatchObject(refused("factor"));
        await calm();
      }
      expect(await p.listFactors(await a.claims())).toEqual({ factors: [], recoveryCode: false });

      const { k, done } = await a.addPasskey();
      expect(done).toMatchObject({
        factor: { kind: "passkey", label: "Laptop" },
        noticed: true,
        signedOut: true,
      });
      expect(done.recoveryCode).toMatch(/^[A-Z0-9]{12}$/);
      expect(await p.listFactors(await a.claims())).toMatchObject({
        factors: [{ id: done.factor.id, kind: "passkey", label: "Laptop" }],
        recoveryCode: true,
      });
      expect(await a.claims()).toMatchObject({ acr: "passkey", mfa: true, amr: ["passkey"] });

      const d = testDevice();
      const s = await withPasskey(k, d);
      const signedIn = await claimsOf(d, s.accessToken);
      expect(signedIn).toMatchObject({ sub, tid: TENANT, acr: "passkey" });
      // The device and the person, whom Keycloak has it check: MFA (owner answer #361).
      expect(signedIn).toMatchObject({ mfa: true, amr: ["passkey"] });

      // Keycloak's own guard locks for a minute after ten wrong answers in ten minutes.
      await (
        p as unknown as { api(method: string, path: string): Promise<{ status: number }> }
      ).api("DELETE", `/attack-detection/brute-force/users/${sub}`);
      for (const w of [
        { origin: "https://evil.example" },
        { rpId: "evil.example" },
        { challenge: "x".repeat(43) },
        { unverified: true },
        { stranger: true },
        { count: 1 },
        { userHandle: Buffer.from("somebody-else").toString("base64url") },
      ] satisfies Wrong[]) {
        await expect(withPasskey(k, testDevice(), w), JSON.stringify(w)).rejects.toMatchObject(
          refused("passkey"),
        );
        await calm();
      }
      await expect(withPasskey(k, testDevice(), {}, "tnt_other")).rejects.toMatchObject(
        refused("passkey"),
      );
      // None of it shut out the person.
      const again = testDevice();
      const s2 = await withPasskey(k, again);
      expect((await claimsOf(again, s2.accessToken)).sub).toBe(sub);
    });

    it("a second passkey needs the first one, and the same one is not added twice", async () => {
      const a = await new Person("+919800005002").signIn();
      const { k } = await a.addPasskey();
      await a.signIn();
      await expect(a.start("passkey")).rejects.toMatchObject({
        code: "IPB-SEC-001",
        meta: { required_acr: "app" },
      });
      await a.check(k);
      await expect(a.addPasskey(k)).rejects.toMatchObject(refused("factor"));
      await calm();
      const { done } = await a.addPasskey();
      expect(done).toMatchObject({ factor: { label: "Laptop (2)" } });
      expect(done.recoveryCode).toBeUndefined();
      const { factors } = await p.listFactors(await a.claims());
      expect(factors).toHaveLength(2);
      expect(
        await p.removeFactor({
          claims: await a.claims(),
          factorId: factors[0]!.id,
          dpopProof: proof(a.device),
        }),
      ).toEqual({ noticed: true, signedOut: true });
      expect(await p.listFactors(await a.claims())).toMatchObject({
        factors: [{ id: factors[1]!.id }],
        recoveryCode: true,
      });
    });

    it("an authenticator app: added by its first code, each code once, and the recovery code", async () => {
      const a = await new Person("+919800005003").signIn();
      const c = (await a.start("app")) as Extract<NewFactorChallenge, { kind: "app" }>;
      expect(c.uri).toBe(
        `otpauth://totp/Example:Asha?secret=${c.secret}&issuer=Example&algorithm=SHA1&digits=6&period=30`,
      );
      const secret = base32Decode(c.secret);
      const add = async (code: string) =>
        p.addFactor({
          claims: await a.claims(),
          challengeId: c.challengeId,
          answer: { code },
          dpopProof: proof(a.device),
        });
      const right = totp(secret);
      await expect(add(right === "000000" ? "000001" : "000000")).rejects.toMatchObject(
        refused("factor"),
      );
      await calm();
      const { recoveryCode } = await add(right);
      expect(recoveryCode).toMatch(/^[A-Z0-9]{12}$/);
      expect(await a.claims()).toMatchObject({ acr: "app", mfa: true, amr: ["totp"] });

      const check = async (code: string) => {
        const claims = await a.claims();
        const s = await p.startFactorCheck({ claims, kind: "app", dpopProof: proof(a.device) });
        return p.confirmFactorCheck({
          claims,
          challengeId: s.challengeId,
          answer: { code },
          dpopProof: proof(a.device),
        });
      };
      await expect(check(right)).rejects.toMatchObject(refused("factor"));
      await calm();
      const next = totp(secret, Date.now(), 1);
      expect(await check(next)).toMatchObject({ acr: "app" });
      await expect(check(next)).rejects.toMatchObject(refused("factor"));
      await calm();

      const recover = async (code: string) =>
        p.useRecoveryCode({ claims: await a.claims(), code, dpopProof: proof(a.device) });
      await expect(recover("AAAAAAAAAAAA")).rejects.toMatchObject(refused("recovery_code"));
      await calm();
      const renewed = await p.newRecoveryCode({
        claims: await a.claims(),
        dpopProof: proof(a.device),
      });
      await expect(recover(recoveryCode!)).rejects.toMatchObject(refused("recovery_code"));
      await calm();
      const spaced = renewed.recoveryCode.toLowerCase().replace(/(.{4})(?=.)/g, "$1-");
      expect(await recover(spaced)).toEqual({ removed: 1, noticed: true, signedOut: true });
      expect(await p.listFactors(await a.claims())).toEqual({ factors: [], recoveryCode: false });
      expect((await a.claims()).mfa).toBe(false);
      await expect(recover(renewed.recoveryCode)).rejects.toMatchObject(refused("no_factor"));
    });

    it("Keycloak's own account API removes no factor, also in a realm that had it on", async () => {
      const a = await new Person("+919800005008").signIn();
      await a.addPasskey();
      expect(await accountClientOn()).toBe(false);
      const s = await a.signIn();
      const { factors } = await p.listFactors(await a.claims());
      const url = `${at().base}/realms/${REALM}/account/credentials/${factors[0]!.id}`;
      const call = (method: string, u: string) =>
        fetch(u, {
          method,
          headers: {
            accept: "application/json",
            authorization: `DPoP ${s.token}`,
            dpop: a.device.proof(method, u, { accessToken: s.token }),
          },
        }).then((r) => r.status);
      const list = `${at().base}/realms/${REALM}/account/credentials`;
      // What this guards against: with that client on, a sign-in by code is enough there.
      expect(await call("GET", list)).toBe(200);
      const { base, admin } = at();
      await KeycloakCustomerIdentity.applyCustomerRealm({
        baseUrl: base,
        masterAdmin: admin,
        allowLoopbackHttp: true,
        spec,
      });
      expect(await call("GET", list)).toBeGreaterThanOrEqual(400);
      expect(await call("DELETE", url)).toBeGreaterThanOrEqual(400);
      expect((await p.listFactors(await a.claims())).factors).toHaveLength(1);
    });

    it("of two first factors at once on two devices, at most one stays", async () => {
      const login = "+919800005009";
      const [a, b] = [await new Person(login).signIn(), await new Person(login).signIn()];
      const ready = await Promise.all([a, b].map((x) => x.readyPasskey()));
      const done = await Promise.allSettled(ready.map((x) => p.addFactor(x)));
      const added = done.filter((x) => x.status === "fulfilled").length;
      expect(added).toBeLessThanOrEqual(1);
      const { factors } = await p.listFactors(await (await a.signIn()).claims());
      expect(factors).toHaveLength(added);
    });

    it("a reset by a colleague removes every factor after the wait", async () => {
      const a = await new Person("+919800005004").signIn();
      await a.addPasskey();
      const b = await new Person("+919800005005").signIn();
      await b.addPasskey();
      await a.signIn();
      const r = await p.requestFactorReset({
        claims: await a.claims(),
        dpopProof: proof(a.device),
      });
      await p.confirmFactorReset({
        claims: await b.claims(),
        resetId: r.id,
        dpopProof: proof(b.device),
      });
      const finish = async () =>
        p.finishFactorReset({
          claims: await a.claims(),
          resetId: r.id,
          dpopProof: proof(a.device),
        });
      await expect(finish()).rejects.toMatchObject(refused("reset_wait"));
      const rows = (store as unknown as { resets: Map<string, { opensAt?: number }> }).resets;
      rows.get(r.id)!.opensAt = Date.now() - 1;
      expect(await finish()).toEqual({ removed: 1, noticed: true, signedOut: true });
      expect(await p.listFactors(await a.claims())).toEqual({ factors: [], recoveryCode: false });
    });

    it.skipIf(!browserOf.exe && !browserOf.ci)(
      "a real browser makes the passkey, shows it and signs in with it",
      async () => {
        const web = createServer((_q, r) =>
          r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>t</title>"),
        );
        await new Promise<void>((r) => web.listen(3000, "127.0.0.1", r));
        const browser = await chromium.launch({ executablePath: browserOf.exe! });
        try {
          const page = await browser.newPage();
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("WebAuthn.enable");
          await cdp.send("WebAuthn.addVirtualAuthenticator", {
            options: {
              protocol: "ctap2",
              transport: "internal",
              hasResidentKey: true,
              hasUserVerification: true,
              isUserVerified: true,
              automaticPresenceSimulation: true,
            },
          });
          await page.goto(`${ORIGIN}/`);
          const b = inBrowser(page);
          const a = await new Person("+919800005007").signIn();
          const claims = await a.claims();
          const c = (await a.start("passkey")) as Extract<NewFactorChallenge, { kind: "passkey" }>;
          await p.addFactor({
            claims,
            challengeId: c.challengeId,
            answer: await b.create(c.publicKey),
            dpopProof: proof(a.device),
          });
          // The browser itself refuses to add the same authenticator again.
          const same = (await a.start("passkey")) as typeof c;
          await expect(b.create(same.publicKey)).rejects.toThrow(/InvalidStateError/);
          const f = await p.startFactorCheck({
            claims,
            kind: "passkey",
            dpopProof: proof(a.device),
          });
          if (f.kind !== "passkey") throw new Error("another kind");
          expect(
            await p.confirmFactorCheck({
              claims,
              challengeId: f.challengeId,
              answer: await b.get(f.publicKey),
              dpopProof: proof(a.device),
            }),
          ).toMatchObject({ acr: "passkey" });
          // Nobody is named before the sign-in: the passkey itself names the account.
          const d = testDevice();
          const s = await p.startPasskeySignIn({ tenantId: TENANT, dpopProof: proof(d) });
          const session = await p.signInWithPasskey({
            tenantId: TENANT,
            challengeId: s.challengeId,
            answer: await b.get(s.publicKey),
            dpopProof: proof(d),
          });
          const again = await claimsOf(d, session.accessToken);
          expect(again.sub).toBe(claims.sub);
          // Nobody typed a login here: it is read for the next code (PR-LD-48).
          expect((await p.accountLogin(again))?.login).toMatch(/^\+91/);
        } finally {
          await browser.close();
          await new Promise((r) => web.close(r));
        }
      },
    );

    it("the extension refuses the steps of a client that is not marked for them", async () => {
      const login = "+919800005006";
      await new Person(login).signIn();
      const step = (over: Record<string, string> = {}) =>
        fetch(htu(), {
          method: "POST",
          headers: { dpop: testDevice().proof("POST", htu()) },
          body: new URLSearchParams({
            grant_type: "password",
            client_id: spec.apiClientId,
            client_secret: clientSecret,
            username: keycloakCustomerUsername(TENANT, login),
            ipb_otp_step: "app_start",
            ...over,
          }),
        });
      expect((await step()).status).toBe(202);
      expect((await step({ ipb_otp_step: "app_other" })).status).toBe(401);
      const { base, admin } = at();
      await KeycloakCustomerIdentity.applyCustomerRealm({
        baseUrl: base,
        masterAdmin: admin,
        allowLoopbackHttp: true,
        spec: { ...spec, factors: undefined } as never,
      });
      const off = await step();
      expect(off.status).toBeGreaterThanOrEqual(400);
      expect(await off.text()).not.toContain("secret");
      await expect(
        KeycloakCustomerIdentity.applyCustomerRealm({
          baseUrl: base,
          masterAdmin: admin,
          allowLoopbackHttp: true,
          spec: {
            ...spec,
            factors: { ...spec.factors, rpId: "example.test", origins: ["https://example.test"] },
          },
        }),
      ).rejects.toThrow(/passkeys belong to localhost/);
    });
  });
}
