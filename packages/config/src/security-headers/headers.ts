import { randomBytes, toBase64Url } from "@infrabyx/crypto";

/**
 * How long a browser asks for TLS only, and for which names (IPB-02-21). There is no default, because
 * a wrong choice is slow to undo.
 * - `preload`: the domain and every name below it, for the list that browsers ship. Only for a
 *   domain that is ours as a whole.
 * - `host`: this one name. For the domain of a customer, whose other names are not ours.
 * - `off`: a local start without TLS.
 */
export type Hsts = "preload" | "host" | "off";

const TWO_YEARS = 63_072_000;
const HSTS: Readonly<Record<Hsts, string | null>> = {
  preload: `max-age=${TWO_YEARS}; includeSubDomains; preload`,
  host: `max-age=${TWO_YEARS}`,
  off: null,
};

/** What a page may use beyond its own origin. Each is a full origin, for example `https://a.example`. */
export interface AllowedOrigins {
  images?: readonly string[];
  /** Also `wss://` origins. */
  connections?: readonly string[];
  frames?: readonly string[];
  /** Where a form of the page may be sent, a redirect after it included. */
  forms?: readonly string[];
  styles?: readonly string[];
  fonts?: readonly string[];
  media?: readonly string[];
}

/** The devices a page may ask for. */
export type Device = "camera" | "microphone" | "geolocation";

export interface PageSecurityOptions {
  /** `app`: signed in, never indexed, never cached. `public`: a public site. */
  kind: "app" | "public";
  hsts: Hsts;
  /** Only `public`: whether search engines may list it (default true). An environment before production says false. */
  index?: boolean;
  allow?: AllowedOrigins;
  /** The origins that may show this page in a frame (default none). */
  frameAncestors?: readonly string[];
  /** Whether the page starts a worker of its own origin (default false). */
  worker?: boolean;
  /** The devices this page itself may ask for (default none). */
  devices?: readonly Device[];
  /** The page opens a window of another origin and talks to it, for example to pay or to sign in (default false). */
  popups?: boolean;
  /** A picture or file that other sites may show, for example the logo in a letter (default false). */
  shared?: boolean;
  /** Where the browser reports a breach of the policy: a path of this app or an `https:` address. */
  reportTo?: string;
}

/** What one request of a page needs. Make a new one for each request. */
export interface PageSecurity {
  nonce: string;
  policy: string;
  /** The answer's headers. */
  headers: Readonly<Record<string, string>>;
  /**
   * The request's headers for the page: a copy with `x-nonce` and the policy, in which Next.js looks for
   * the nonce of its own scripts. `extra` adds the app's own, for example `x-path`.
   */
  requestHeaders(from: Headers, extra?: Readonly<Record<string, string>>): Headers;
  /** Sets the headers on an answer and returns it; call it on a redirect and an error page too. */
  apply<T extends { headers: Headers }>(answer: T): T;
}

const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/;

/** One full origin; everything that would open the policy wider is refused. */
function origin(value: string, what: string, schemes: readonly string[]): string {
  const at = value.indexOf("://");
  const scheme = value.slice(0, at);
  if (at < 1 || !schemes.includes(scheme) || !HOST.test(value.slice(at + 3)))
    throw new RangeError(
      `${what}: ${JSON.stringify(value)} is not a full ${schemes.join(" or ")} origin such as https://a.example`,
    );
  return value;
}
const list = (values: readonly string[] | undefined, what: string, schemes = ["https"]): string =>
  (values ?? []).map((v) => ` ${origin(v, what, schemes)}`).join("");

const REPORT_PATH = /^\/[A-Za-z0-9/_.-]*$/;
function reportAddress(value: string): string {
  if (REPORT_PATH.test(value) && !value.startsWith("//")) return value;
  const u = URL.canParse(value) ? new URL(value) : null;
  if (u?.protocol !== "https:" || u.username || u.password || /["\\\s,;]/.test(value))
    throw new RangeError("reportTo: a path of this app or an https address");
  return value;
}

/** The names of a page's devices, each closed unless the page says that it asks for it. */
const DEVICES: readonly Device[] = ["camera", "microphone", "geolocation"];

function hstsHeader(hsts: Hsts): Record<string, string> {
  if (!Object.hasOwn(HSTS, hsts)) throw new RangeError("hsts: preload, host or off");
  const value = HSTS[hsts];
  return value ? { "Strict-Transport-Security": value } : {};
}

/** The headers of one request of a page, with a nonce of its own (IPB-02-41, IPB-02-47). */
export function pageSecurity(o: PageSecurityOptions): PageSecurity {
  if (o.kind !== "app" && o.kind !== "public") throw new RangeError("kind: app or public");
  const a = o.allow ?? {};
  const devices = o.devices ?? [];
  for (const d of devices)
    if (!DEVICES.includes(d)) throw new RangeError(`devices: ${JSON.stringify(d)} is not known`);
  const ancestors = list(o.frameAncestors, "frameAncestors");
  const report = o.reportTo === undefined ? null : reportAddress(o.reportTo);
  const nonce = toBase64Url(randomBytes(16));
  const frames = list(a.frames, "allow.frames");
  const policy = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self'${list(a.styles, "allow.styles")}`,
    `img-src 'self' data:${list(a.images, "allow.images")}`,
    `font-src 'self'${list(a.fonts, "allow.fonts")}`,
    `connect-src 'self'${list(a.connections, "allow.connections", ["https", "wss"])}`,
    `media-src 'self'${list(a.media, "allow.media")}`,
    frames ? `frame-src${frames}` : "frame-src 'none'",
    `worker-src ${o.worker ? "'self'" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    ancestors ? `frame-ancestors${ancestors}` : "frame-ancestors 'none'",
    `form-action 'self'${list(a.forms, "allow.forms")}`,
    ...(report ? ["report-to csp"] : []),
  ].join("; ");
  const app = o.kind === "app";
  const headers: Readonly<Record<string, string>> = Object.freeze({
    "Content-Security-Policy": policy,
    ...hstsHeader(o.hsts),
    "X-Content-Type-Options": "nosniff",
    // An old browser that does not know `frame-ancestors`; it has no form for a list of origins.
    ...(ancestors ? {} : { "X-Frame-Options": "DENY" }),
    "Referrer-Policy": app ? "same-origin" : "strict-origin-when-cross-origin",
    "Permissions-Policy": DEVICES.map((d) => `${d}=(${devices.includes(d) ? "self" : ""})`).join(
      ", ",
    ),
    "Cross-Origin-Opener-Policy": o.popups ? "same-origin-allow-popups" : "same-origin",
    "Cross-Origin-Resource-Policy": o.shared ? "cross-origin" : "same-site",
    ...(app || o.index === false ? { "X-Robots-Tag": "noindex, nofollow" } : {}),
    ...(app ? { "Cache-Control": "no-store" } : {}),
    ...(report ? { "Reporting-Endpoints": `csp="${report}"` } : {}),
  });
  return {
    nonce,
    policy,
    headers,
    requestHeaders(from, extra = {}) {
      const h = new Headers(from);
      for (const [k, v] of Object.entries(extra)) h.set(k, v);
      h.set("x-nonce", nonce);
      h.set("Content-Security-Policy", policy);
      return h;
    },
    apply(answer) {
      for (const [k, v] of Object.entries(headers)) answer.headers.set(k, v);
      return answer;
    },
  };
}

export interface ApiSecurityOptions {
  hsts: Hsts;
}

/**
 * The headers of an API's answer (IPB-10-11): nothing in it is a page, nothing is kept, nothing is
 * indexed. A route that serves a file for the eye sets its own policy afterwards.
 */
export function apiHeaders(o: ApiSecurityOptions): Readonly<Record<string, string>> {
  return Object.freeze({
    "Content-Security-Policy":
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    ...hstsHeader(o.hsts),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": DEVICES.map((d) => `${d}=()`).join(", "),
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-site",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store",
  });
}

/** `apiHeaders` as a middleware of Express or NestJS: `app.use(apiSecurityHeaders({ hsts }))`, first of all. */
export function apiSecurityHeaders(
  o: ApiSecurityOptions,
): (
  req: unknown,
  res: { setHeader(name: string, value: string): unknown },
  next: () => void,
) => void {
  const headers = Object.entries(apiHeaders(o));
  return (_req, res, next) => {
    for (const [k, v] of headers) res.setHeader(k, v);
    next();
  };
}
