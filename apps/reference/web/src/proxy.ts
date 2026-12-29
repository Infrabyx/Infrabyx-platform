// Runs before every route (Next 16 proxy, Node runtime): a per-request CSP nonce, the security
// headers and `noindex` (a signed-in app is never indexed), as in `apps/console`. The pages decide
// what a signed-out visitor sees; the API checks every call.
import { NextResponse, type NextRequest } from "next/server";
import { pageSecurity } from "@infrabyx/config/security-headers";

export const config = {
  matcher: ["/((?!_next/static|_next/image|health/).*)"],
};

export function proxy(request: NextRequest) {
  const page = pageSecurity({ kind: "app", hsts: "host" });
  return page.apply(
    NextResponse.next({ request: { headers: page.requestHeaders(request.headers) } }),
  );
}
