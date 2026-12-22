// PR-EQ-002: a Next.js 16 proxy takes a `NextRequest`, not a Fetch `Request`. The cases take the
// proxy as it is written, typed by what `toRequest` returns; `tsc` over this file is the proof.
import { describe, expect, it } from "vitest";
import { nextProxyZstdContractCases, type NextProxyLike } from "./next-proxy-zstd.js";

/** Stands for `NextRequest`: a `Request` with members of its own, which the proxy reads. */
class ProductRequest extends Request {
  get nextPath(): string {
    return new URL(this.url).pathname;
  }
}

function refuse(request: Request, path: string): Response | undefined {
  const named = (request.headers.get("content-encoding") ?? "").toLowerCase();
  if (!named.includes("zstd")) return undefined;
  return new Response(
    JSON.stringify({
      status: 415,
      code: "IPB-SEC-010",
      reason: "content_encoding",
      instance: path,
    }),
    {
      status: 415,
      headers: { "content-type": "application/problem+json", "cache-control": "no-store" },
    },
  );
}

const proxy = (request: ProductRequest) => refuse(request, request.nextPath);

describe("nextProxyZstdContractCases with a proxy that takes its own request class (PR-EQ-002)", () => {
  for (const c of nextProxyZstdContractCases({ toRequest: (r) => new ProductRequest(r) }))
    it(c.name, () => c.run(proxy));

  it("a proxy that takes a plain Request needs no toRequest", async () => {
    const plain: NextProxyLike = (r) => refuse(r, new URL(r.url).pathname);
    const cases = nextProxyZstdContractCases();
    expect(cases).toHaveLength(4);
    for (const c of cases) await c.run(plain);
  });
});
