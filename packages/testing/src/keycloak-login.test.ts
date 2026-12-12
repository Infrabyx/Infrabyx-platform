// The Keycloak login driver (PR-FBX-901): RFC 6238 vectors, page detection, and one full flow
// (password, forced change, TOTP enrolment, OTP, code with PKCE) against a local fake of the
// Keycloak login theme. The real Keycloak run is the `connectors` IDENTITY contract leg.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256, toBase64Url } from "@infrabyx/crypto";
import {
  KeycloakLoginDriver,
  keycloakPageKind,
  keycloakTotpSecret,
  totp,
} from "./keycloak-login.js";

describe("totp (RFC 6238, SHA-1, 6 digits)", () => {
  // RFC 6238 Appendix B, SHA-1 seed; the six-digit codes are the last six of the eight-digit vectors.
  const seed = new TextEncoder().encode("12345678901234567890");
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ])("at %i s gives %s", (t, code) => {
    expect(totp(seed, t * 1000)).toBe(code);
  });
  it("steps move by 30 s", () => {
    expect(totp(seed, 29_000, 1)).toBe(totp(seed, 59_000));
  });
});

describe("keycloakPageKind", () => {
  it.each([
    ['<form id="kc-form-login">', "login"],
    ['<input name="password-new">', "update_password"],
    ['<input type="hidden" name="totpSecret" value="x">', "configure_totp"],
    ['<form id="kc-otp-login-form">', "otp"],
    [
      '<div id="kc-error-message"><span class="kc-feedback-text">Expired</span></div>',
      "error:Expired",
    ],
    ["<p>other</p>", "unknown"],
  ])("%s → %s", (html, kind) => {
    expect(keycloakPageKind(html)).toBe(kind);
  });
  it("reads the enrolment secret, unescaped", () => {
    const html = '<input type="hidden" name="totpSecret" value="a&amp;b&#x3D;c">';
    expect(new TextDecoder().decode(keycloakTotpSecret(html))).toBe("a&b=c");
  });
});

// A fake of the login theme: login → update password → configure TOTP → OTP → redirect with code.
const SECRET = "fakeTotpSecret0123456";
const REDIRECT = "http://127.0.0.1/callback";
let server: Server;
let issuer = "";
const seen: { challenge?: string | null; method?: string | null; posts: Record<string, string>[] } =
  {
    posts: [],
  };

const body = (req: IncomingMessage) =>
  new Promise<Record<string, string>>((ok) => {
    let s = "";
    req.on("data", (c: Buffer) => (s += c.toString()));
    req.on("end", () => ok(Object.fromEntries(new URLSearchParams(s))));
  });

const page = (step: string, inner: string) =>
  `<html><form id="${step === "login" ? "kc-form-login" : step === "otp" ? "kc-otp-login-form" : "f"}" ` +
  `action="${issuer}/login-actions/${step}?session_code=a&amp;tab_id=b" method="post">` +
  `<input type="hidden" name="step" value="${step}">${inner}</form></html>`;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const cookie = req.headers.cookie ?? "";
    if (url.pathname.endsWith("/protocol/openid-connect/auth")) {
      seen.challenge = url.searchParams.get("code_challenge");
      seen.method = url.searchParams.get("code_challenge_method");
      res.writeHead(200, {
        "set-cookie": "KC_SESSION=s1; Path=/; HttpOnly",
        "content-type": "text/html",
      });
      res.end(page("login", '<input name="username"><input name="password">'));
      return;
    }
    if (!cookie.includes("KC_SESSION=s1")) {
      res.writeHead(400).end("no session cookie");
      return;
    }
    const step = url.pathname.split("/").pop();
    const form = await body(req);
    seen.posts.push(form);
    if (url.searchParams.get("session_code") !== "a" || url.searchParams.get("tab_id") !== "b") {
      res.writeHead(400).end("bad action URL");
      return;
    }
    const next: Record<string, string> = {
      login: page("update", '<input name="password-new"><input name="password-confirm">'),
      update: page(
        "totp",
        `<input type="hidden" name="totpSecret" value="${SECRET}"><input name="totp">`,
      ),
      totp: page("otp", '<input name="otp">'),
    };
    if (step && next[step]) {
      res.writeHead(200, { "content-type": "text/html" }).end(next[step]);
      return;
    }
    res.writeHead(302, { location: `${REDIRECT}?code=the-code&state=s` }).end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/realms/test`;
});

afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

describe("KeycloakLoginDriver", () => {
  it("answers every page and returns the code with a PKCE S256 verifier", async () => {
    let secret: Uint8Array | undefined;
    const r = await new KeycloakLoginDriver(issuer, "client", REDIRECT).login((kind, html) => {
      if (kind === "login") return { username: "u", password: "first" };
      if (kind === "update_password")
        return { "password-new": "second", "password-confirm": "second" };
      if (kind === "configure_totp") {
        secret = keycloakTotpSecret(html);
        return { totp: totp(secret) };
      }
      if (kind === "otp") return { otp: totp(secret!) };
      throw new Error(`unexpected page ${kind}`);
    });
    expect(r.code).toBe("the-code");
    expect(r.redirectUri).toBe(REDIRECT);
    expect(r.pages).toEqual(["login", "update_password", "configure_totp", "otp"]);
    expect(seen.method).toBe("S256");
    expect(seen.challenge).toBe(toBase64Url(sha256(r.codeVerifier)));
    expect(seen.posts[0]).toMatchObject({ step: "login", username: "u", password: "first" });
    expect(seen.posts[2]).toMatchObject({ step: "totp", totp: expect.stringMatching(/^\d{6}$/) });
  });
});
