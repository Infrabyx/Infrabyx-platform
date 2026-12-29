// C1 (R1-D-723): the headers of IPB-02-21, IPB-02-41, IPB-02-47 and IPB-10-11, what they refuse, and
// the check that a product runs against its own app.
import { describe, expect, it } from "vitest";
import {
  apiHeaders,
  apiSecurityHeaders,
  checkSecurityHeaders,
  pageSecurity,
  type PageSecurityOptions,
} from "./index.js";

const app = (over: Partial<PageSecurityOptions> = {}) =>
  pageSecurity({ kind: "app", hsts: "preload", ...over });
const directive = (policy: string, name: string) =>
  policy.split("; ").find((d) => d.startsWith(`${name} `));

describe("@IPB-02-41 @IPB-02-47 the headers of a page", () => {
  it("a signed-in app: a closed policy, never indexed, never kept", () => {
    const p = app();
    expect(p.policy).toBe(
      [
        "default-src 'self'",
        `script-src 'nonce-${p.nonce}' 'strict-dynamic'`,
        "style-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        "connect-src 'self'",
        "media-src 'self'",
        "frame-src 'none'",
        "worker-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
      ].join("; "),
    );
    expect(p.headers).toEqual({
      "Content-Security-Policy": p.policy,
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-site",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "no-store",
    });
  });

  it("a public site is indexed and may be kept, unless it says no", () => {
    const h = pageSecurity({ kind: "public", hsts: "host" }).headers;
    expect(h["Strict-Transport-Security"]).toBe("max-age=63072000");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h).not.toHaveProperty("X-Robots-Tag");
    expect(h).not.toHaveProperty("Cache-Control");
    const no = pageSecurity({ kind: "public", hsts: "off", index: false }).headers;
    expect(no["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect(no).not.toHaveProperty("Strict-Transport-Security");
  });

  it("the nonce has 16 bytes and is new each time", () => {
    const seen = new Set(Array.from({ length: 50 }, () => app().nonce));
    expect(seen.size).toBe(50);
    for (const n of seen) expect(n).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it("opens what a page names, and nothing else", () => {
    const p = app({
      allow: {
        images: ["https://cdn.example.com"],
        connections: ["https://api.example.com", "wss://live.example.com:8443"],
        frames: ["https://pay.example.com"],
        forms: ["https://bank.example.com"],
      },
      frameAncestors: ["https://portal.example.com"],
      worker: true,
      devices: ["camera"],
      popups: true,
      shared: true,
      reportTo: "/api/csp-report",
    });
    expect(directive(p.policy, "img-src")).toBe("img-src 'self' data: https://cdn.example.com");
    expect(directive(p.policy, "connect-src")).toBe(
      "connect-src 'self' https://api.example.com wss://live.example.com:8443",
    );
    expect(directive(p.policy, "frame-src")).toBe("frame-src https://pay.example.com");
    expect(directive(p.policy, "form-action")).toBe("form-action 'self' https://bank.example.com");
    expect(directive(p.policy, "frame-ancestors")).toBe(
      "frame-ancestors https://portal.example.com",
    );
    expect(directive(p.policy, "worker-src")).toBe("worker-src 'self'");
    expect(directive(p.policy, "style-src")).toBe("style-src 'self'");
    expect(p.policy.endsWith("; report-to csp")).toBe(true);
    expect(p.headers["Reporting-Endpoints"]).toBe('csp="/api/csp-report"');
    // The old header knows no list and would shut out the page that may frame this one.
    expect(p.headers).not.toHaveProperty("X-Frame-Options");
    expect(p.headers["Permissions-Policy"]).toBe("camera=(self), microphone=(), geolocation=()");
    expect(p.headers["Cross-Origin-Opener-Policy"]).toBe("same-origin-allow-popups");
    expect(p.headers["Cross-Origin-Resource-Policy"]).toBe("cross-origin");
  });

  it.each([
    "*",
    "https:",
    "https://*.example.com",
    "http://a.example.com",
    "https://a.example.com/path",
    "https://a.example.com; script-src *",
    "https://a.example.com 'unsafe-inline'",
    "'unsafe-inline'",
    "data:",
    "wss://a.example.com",
    "https://user@a.example.com",
    "https://A.example.com\n",
    "",
  ])("refuses %j as an origin", (bad) => {
    expect(() => app({ allow: { images: [bad] } })).toThrow(RangeError);
    expect(() => app({ frameAncestors: [bad] })).toThrow(RangeError);
  });

  it("refuses an address for reports that would end the header, and unknown values", () => {
    for (const reportTo of ["//evil.example", 'https://a.example/"x', "http://a.example", "x"])
      expect(() => app({ reportTo }), reportTo).toThrow(RangeError);
    expect(app({ reportTo: "https://r.example/csp" }).headers["Reporting-Endpoints"]).toBe(
      'csp="https://r.example/csp"',
    );
    expect(() => app({ hsts: "yes" as never })).toThrow(RangeError);
    expect(() => app({ hsts: "constructor" as never })).toThrow(RangeError);
    expect(() => app({ kind: "x" as never })).toThrow(RangeError);
    expect(() => app({ devices: ["usb" as never] })).toThrow(RangeError);
  });

  it("the page's request carries the nonce, and a visitor cannot choose it", () => {
    const p = app();
    const h = p.requestHeaders(
      new Headers({ "x-nonce": "mine", "content-security-policy": "default-src *", cookie: "a=b" }),
      { "x-path": "/x", "x-nonce": "app" },
    );
    expect(h.get("x-nonce")).toBe(p.nonce);
    expect(h.get("content-security-policy")).toBe(p.policy);
    expect(h.get("x-path")).toBe("/x");
    expect(h.get("cookie")).toBe("a=b");
  });
});

describe("@IPB-10-11 the headers of an API", () => {
  it("nothing is a page, nothing is kept; as a middleware of Express", () => {
    const set = new Map<string, string>();
    let went = 0;
    apiSecurityHeaders({ hsts: "preload" })(
      {},
      { setHeader: (k, v) => set.set(k, v) },
      () => went++,
    );
    expect(went).toBe(1);
    expect(Object.fromEntries(set)).toEqual(apiHeaders({ hsts: "preload" }));
    expect(set.get("Cache-Control")).toBe("no-store");
    expect(set.get("Content-Security-Policy")).toBe(
      "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
  });
});

describe("the check for a product's own app", () => {
  const html = (nonce: string, more = "") =>
    `<html><script nonce="${nonce}" src="/a.js"></script><script type="application/ld+json">{}</script>${more}`;
  const page = (over: Record<string, string | null> = {}, more = "") => {
    return async () => {
      const p = app();
      const h = new Headers({ "content-type": "text/html; charset=utf-8", ...p.headers });
      for (const [k, v] of Object.entries(over)) {
        if (v === null) h.delete(k);
        else h.set(k, v.replaceAll("NONCE", p.nonce));
      }
      return new Response(html(p.nonce, more), { headers: h });
    };
  };
  const faults = async (
    get: () => Promise<Response>,
    hsts: "preload" | "host" | "off" = "preload",
  ) => (await checkSecurityHeaders({ get, pages: ["/"], hsts })).map((f) => f.fault);

  it("finds nothing on the platform's own headers, for a page and for an API", async () => {
    expect(await faults(page())).toEqual([]);
    const api = async () =>
      new Response("{}", {
        headers: { ...apiHeaders({ hsts: "host" }), "content-type": "application/json" },
      });
    expect(await checkSecurityHeaders({ get: api, api: ["/v1/x"], hsts: "host" })).toEqual([]);
    const site = pageSecurity({ kind: "public", hsts: "host" });
    const seen = await checkSecurityHeaders({
      get: async () => new Response(null, { headers: { ...site.headers } }),
      pages: ["/"],
      kind: "public",
      hsts: "host",
    });
    // One answer for every request: the only fault is the nonce that never changes.
    expect(seen).toEqual([{ path: "/", fault: "the nonce is the same for two requests" }]);
  });

  it.each([
    "content-security-policy",
    "strict-transport-security",
    "x-content-type-options",
    "referrer-policy",
    "permissions-policy",
    "cross-origin-opener-policy",
    "cross-origin-resource-policy",
  ])("names %s when it is missing", async (name) => {
    expect(await faults(page({ [name]: null }))).toContain(`${name} is missing`);
  });

  it.each([
    ["an open picture source", "content-security-policy", "img-src *", "img-src is open (*)"],
    ["inline scripts", "content-security-policy", "script-src 'unsafe-inline'", "is open"],
    ["no nonce", "content-security-policy", "script-src 'self'", "has no nonce"],
    ["a short nonce", "content-security-policy", "script-src 'nonce-abc'", "has no nonce"],
    ["plain http", "content-security-policy", "connect-src http://a.example", "is open"],
    ["any name of a domain", "content-security-policy", "frame-src https://*.a.example", "is open"],
    [
      "no rule for frames",
      "content-security-policy",
      "object-src 'none'",
      "frame-ancestors is missing",
    ],
    ["a page that others may keep", "cache-control", "public, max-age=60", "cache-control"],
    ["a page that is indexed", "x-robots-tag", "all", "noindex"],
    ["a day of HSTS", "strict-transport-security", "max-age=86400", "needs a year"],
    ["the full address to others", "referrer-policy", "unsafe-url", "too much"],
    ["the software's name", "x-powered-by", "Next.js", "names the software"],
  ])("finds %s", async (_what, name, value, say) => {
    expect((await faults(page({ [name]: value }))).join("\n")).toContain(say);
  });

  it("finds a script without the nonce, and HSTS that reaches beyond a customer's host", async () => {
    expect(await faults(page({}, "<script>x()</script>"))).toEqual([
      "1 of 3 scripts do not carry the nonce",
    ]);
    expect((await faults(page(), "host")).join()).toContain("reaches names beyond this host");
  });

  it("a check of nothing is refused", async () => {
    await expect(checkSecurityHeaders({ get: page(), hsts: "off" })).rejects.toThrow(RangeError);
  });
});
