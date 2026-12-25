// Keycloak login driver (PR-FBX-901, R1-D-438): drives an IdP's HTML login pages the way a browser
// would, so a test can prove the authorisation code flow with PKCE, a password login, the forced
// password change, TOTP enrolment and an OTP login end to end. It understands the Keycloak login
// theme (form ids and field names), nothing else. Tests only: never point it at a production IdP.
// It is the driver the `connectors` IDENTITY contract leg uses.
import { randomBytes, sha256, toBase64Url, toHex } from "@infrabyx/crypto";
// RFC 6238 TOTP is HMAC-SHA-1, which @infrabyx/crypto rightly does not offer; this file only plays
// the user's authenticator app against a test IdP.
// eslint-disable-next-line ipb/no-direct-crypto
import { createHmac } from "node:crypto";

/**
 * Page kinds `keycloakPageKind` returns: `login`, `update_password`, `configure_totp`, `otp`,
 * `passkey_register`, `passkey`, `error:<message>` or `unknown`.
 */
export type KeycloakPage = string;

export interface KeycloakLoginResult {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  /** The pages answered, in order. */
  pages: KeycloakPage[];
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) over the raw secret bytes. */
export function totp(secret: Uint8Array, at = Date.now(), step = 0): string {
  const counter = Math.floor(at / 30_000) + step;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const o = h[h.length - 1]! & 0x0f;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, "0");
}

const unescape = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&#x3D;/gi, "=")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

/**
 * One browser session against a Keycloak realm. `issuer` is the realm URL
 * (`<base>/realms/<realm>`); `clientId` a public client whose redirect URI is `redirectUri`.
 * Exchange the returned code at the token endpoint with `codeVerifier` (PKCE S256).
 */
export class KeycloakLoginDriver {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly issuer: string,
    private readonly clientId: string,
    private readonly redirectUri = "http://127.0.0.1/callback",
  ) {}

  private store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair!.indexOf("=");
      this.cookies.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
  }

  private async go(url: string, form?: Record<string, string>): Promise<Response> {
    const res = await fetch(url, {
      method: form ? "POST" : "GET",
      redirect: "manual",
      headers: {
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      ...(form ? { body: new URLSearchParams(form).toString() } : {}),
    });
    this.store(res);
    return res;
  }

  /**
   * Log in with a password and answer each page with `answer` until the IdP redirects back with
   * an authorisation code. `answer` gets the page kind and its HTML and returns the form fields.
   * `params` adds to the authorisation request (`acr_values`, `prompt`). With `pushed`, the request
   * is pushed first with the client's secret (RFC 9126), and `browser` is what a person then puts in
   * the link beside the reference.
   */
  async login(
    answer: (page: KeycloakPage, html: string) => Record<string, string>,
    params: Readonly<Record<string, string>> = {},
    pushed?: { clientSecret: string; browser?: Readonly<Record<string, string>> },
  ): Promise<KeycloakLoginResult> {
    const codeVerifier = toBase64Url(randomBytes(32));
    const challenge = toBase64Url(sha256(codeVerifier));
    let q = new URLSearchParams({
      ...params,
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: "code",
      scope: "openid",
      state: toHex(randomBytes(8)),
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    if (pushed) {
      const r = await fetch(`${this.issuer}/protocol/openid-connect/ext/par/request`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams([...q, ["client_secret", pushed.clientSecret]]).toString(),
      });
      const { request_uri } = (await r.json()) as { request_uri?: string };
      if (!request_uri) throw new Error(`the pushed request was refused (${r.status})`);
      q = new URLSearchParams({ ...pushed.browser, client_id: this.clientId, request_uri });
    }
    let res = await this.go(`${this.issuer}/protocol/openid-connect/auth?${q}`);
    const pages: string[] = [];
    // A sign-in over a tenant's provider with two factors takes a dozen steps, redirects counted.
    for (let i = 0; i < 16; i++) {
      if (res.status === 302 || res.status === 303) {
        const loc = res.headers.get("location") ?? "";
        if (loc.startsWith(this.redirectUri)) {
          const code = new URL(loc).searchParams.get("code");
          if (!code) throw new Error(`redirect without a code: ${new URL(loc).search}`);
          return { code, codeVerifier, redirectUri: this.redirectUri, pages };
        }
        res = await this.go(new URL(loc, this.issuer).toString());
        continue;
      }
      const html = await res.text();
      const page = keycloakPageKind(html);
      pages.push(page);
      const form = /<form[^>]*\baction="([^"]+)"[^>]*>([\s\S]*?)<\/form>/.exec(html);
      if (!form) throw new Error(`no form on page ${page} (status ${res.status})`);
      res = await this.go(unescape(form[1]!), { ...hiddenInputs(form[2]!), ...answer(page, html) });
    }
    throw new Error(`login did not finish: ${pages.join(" → ")}`);
  }
}

/** Hidden form fields (e.g. the selected credential), sent back as a browser would. */
function hiddenInputs(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const name = /name="([^"]+)"/.exec(m[0])?.[1];
    if (name) out[name] = unescape(/value="([^"]*)"/.exec(m[0])?.[1] ?? "");
  }
  return out;
}

/** Which Keycloak login page `html` is. */
export function keycloakPageKind(html: string): KeycloakPage {
  if (/id="kc-form-login"/.test(html)) return "login";
  if (/<form id="register"[\s\S]*name="attestationObject"/.test(html)) return "passkey_register";
  if (/<form id="webauth"/.test(html)) return "passkey";
  if (/name="password-new"/.test(html)) return "update_password";
  if (/name="totpSecret"/.test(html)) return "configure_totp";
  if (/id="kc-otp-login-form"|name="otp"/.test(html)) return "otp";
  if (/id="kc-error-message"|class="[^"]*kc-feedback-text/.test(html)) {
    const m = /kc-feedback-text">([^<]*)</.exec(html);
    return `error:${m?.[1]?.trim() ?? "unknown"}`;
  }
  return "unknown";
}

/** The raw TOTP secret Keycloak puts in the enrolment form. */
export const keycloakTotpSecret = (html: string): Uint8Array =>
  new TextEncoder().encode(unescape(/name="totpSecret"[^>]*value="([^"]+)"/.exec(html)?.[1] ?? ""));
