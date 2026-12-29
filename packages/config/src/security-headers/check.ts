// The test every product can run on its started app (C1, R1-D-723): it reads the answers as a browser
// gets them and names each header that is missing or open. It changes nothing.
import type { Hsts } from "./headers.js";

/** One fault: the path, and what is wrong there in words. */
export interface HeaderFault {
  path: string;
  fault: string;
}

export interface CheckSecurityHeadersOptions {
  /** Fetches one path of the started app, without following a redirect (`redirect: "manual"`). */
  get(path: string): Promise<Response>;
  /** Pages: take one of each kind, a redirect and a missing page among them. */
  pages?: readonly string[];
  /** Whether the pages belong to a signed-in app or to a public site that search engines may list. */
  kind?: "app" | "public";
  /** Paths of an API. */
  api?: readonly string[];
  /** What the app was started with; `off` only for a local start. */
  hsts: Hsts;
}

const directives = (policy: string): Map<string, string[]> =>
  new Map(
    policy
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name!.toLowerCase(), values] as const),
  );
/** A source that lets everybody in, or the author of an injected text. */
const OPEN =
  /^(?:\*|https?:|wss?:|(?:https?:\/\/|wss?:\/\/)?\*.*|http:\/\/.*|ws:\/\/.*|blob:|filesystem:|'unsafe-(?:inline|eval|hashes)')$/i;
const NONCE = /^'nonce-([A-Za-z0-9+/_-]{22,}={0,2})'$/;

function common(h: Headers, hsts: Hsts, csp: Map<string, string[]>): string[] {
  const out: string[] = [];
  const want = (name: string, ok: (v: string) => boolean, say: string) => {
    const v = h.get(name);
    if (v === null) out.push(`${name} is missing`);
    else if (!ok(v.toLowerCase())) out.push(`${name}: ${say}`);
  };
  want("x-content-type-options", (v) => v === "nosniff", "must be nosniff");
  want(
    "referrer-policy",
    (v) => ["no-referrer", "same-origin", "strict-origin-when-cross-origin"].includes(v),
    "tells other sites too much",
  );
  want(
    "permissions-policy",
    (v) => ["camera", "microphone", "geolocation"].every((d) => new RegExp(`${d}=\\(`).test(v)),
    "must name camera, microphone and geolocation",
  );
  want(
    "cross-origin-opener-policy",
    (v) => v === "same-origin" || v === "same-origin-allow-popups",
    "must be same-origin",
  );
  want(
    "cross-origin-resource-policy",
    (v) => v === "same-site" || v === "same-origin",
    "must be same-site",
  );
  if (hsts !== "off") {
    want(
      "strict-transport-security",
      (v) =>
        Number(/max-age=(\d+)/.exec(v)?.[1] ?? 0) >= 31_536_000 &&
        (hsts !== "preload" || (v.includes("includesubdomains") && v.includes("preload"))),
      hsts === "preload"
        ? "needs a year at least, includeSubDomains and preload"
        : "needs a year at least",
    );
    // On a customer's domain the wider form would reach names that are not ours.
    if (
      hsts === "host" &&
      /includesubdomains|preload/i.test(h.get("strict-transport-security") ?? "")
    )
      out.push("strict-transport-security: reaches names beyond this host");
  }
  for (const [name, values] of csp)
    for (const v of values)
      if (OPEN.test(v)) out.push(`content-security-policy: ${name} is open (${v})`);
  if (h.has("x-powered-by")) out.push("x-powered-by names the software");
  return out;
}

function page(h: Headers, o: CheckSecurityHeadersOptions, csp: Map<string, string[]>): string[] {
  const out: string[] = [];
  const say = (d: string, what: string) => out.push(`content-security-policy: ${d} ${what}`);
  const script = csp.get("script-src") ?? [];
  if (!script.some((v) => NONCE.test(v))) say("script-src", "has no nonce of 16 bytes");
  if (!script.includes("'strict-dynamic'")) say("script-src", "has no 'strict-dynamic'");
  for (const d of ["default-src", "frame-ancestors", "form-action"])
    if (!csp.get(d)?.length) say(d, "is missing");
  for (const d of ["object-src", "base-uri"]) {
    const v = csp.get(d);
    if (!v) say(d, "is missing");
    else if (v.join() !== "'none'" && !(d === "base-uri" && v.join() === "'self'"))
      say(d, "must be 'none'");
  }
  if ((o.kind ?? "app") === "app") {
    if (!/noindex/i.test(h.get("x-robots-tag") ?? "")) out.push("x-robots-tag: must say noindex");
    if (!/no-store|private/i.test(h.get("cache-control") ?? ""))
      out.push("cache-control: a signed-in page may be kept by others");
  }
  return out;
}

function api(h: Headers, csp: Map<string, string[]>): string[] {
  const out: string[] = [];
  if (csp.get("default-src")?.join() !== "'none'")
    out.push("content-security-policy: default-src must be 'none'");
  if (csp.get("frame-ancestors")?.join() !== "'none'")
    out.push("content-security-policy: frame-ancestors must be 'none'");
  if (!/no-store/i.test(h.get("cache-control") ?? "")) out.push("cache-control: must be no-store");
  return out;
}

const nonceOf = (csp: Map<string, string[]>): string | undefined =>
  csp.get("script-src")?.flatMap((v) => NONCE.exec(v)?.[1] ?? [])[0];

/** Every fault of the named paths; empty when all is as the Standard says. Never throws for a fault. */
export async function checkSecurityHeaders(o: CheckSecurityHeadersOptions): Promise<HeaderFault[]> {
  if (!o.pages?.length && !o.api?.length)
    throw new RangeError("name at least one page or one path of the API");
  const out: HeaderFault[] = [];
  const read = async (path: string, kind: "page" | "api") => {
    const r = await o.get(path);
    const add = (fault: string) => out.push({ path, fault });
    const policy = r.headers.get("content-security-policy");
    if (policy === null) add("content-security-policy is missing");
    const csp = directives(policy ?? "");
    common(r.headers, o.hsts, csp).forEach(add);
    if (policy !== null)
      (kind === "page" ? page(r.headers, o, csp) : api(r.headers, csp)).forEach(add);
    return { r, csp, add };
  };
  for (const path of o.pages ?? []) {
    const { r, csp, add } = await read(path, "page");
    const nonce = nonceOf(csp);
    const html = /text\/html/i.test(r.headers.get("content-type") ?? "") ? await r.text() : "";
    if (!nonce) continue;
    const again = directives((await o.get(path)).headers.get("content-security-policy") ?? "");
    if (nonceOf(again) === nonce) add("the nonce is the same for two requests");
    // A script without the nonce is blocked, and nobody sees why.
    const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
    const bare = scripts.filter(
      (s) =>
        !s.includes(`nonce="${nonce}"`) &&
        !/type="(?:application\/(?:ld\+)?json|speculationrules)"/i.test(s),
    );
    if (bare.length) add(`${bare.length} of ${scripts.length} scripts do not carry the nonce`);
  }
  for (const path of o.api ?? []) await read(path, "api");
  return out;
}
