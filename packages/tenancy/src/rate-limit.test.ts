// PR-UDF-102 (IPB-10-09, IPB-10-AT-07): a 429 from `RateLimiter.consume` carries the wait where
// `toProblem` reads it, so the problem has `retry_after_seconds` and the response `Retry-After`.
import { describe, expect, it } from "vitest";
import { problemHeaders, toProblem } from "@infrabyx/contracts/errors";
import { rateLimitError, rateLimitHeaders, type RateLimitResult } from "./rate-limit.js";

const refused: RateLimitResult = {
  allowed: false,
  limit: 5,
  remaining: 0,
  resetAt: "2026-11-29T16:00:30.000Z",
  retryAfterSeconds: 30,
};

describe("rateLimitError (PR-UDF-102) @IPB-10-AT-07", () => {
  it("sets meta.retryAfterSeconds and keeps meta.retry_after", () => {
    const e = rateLimitError(refused);
    expect(e.code).toBe("IPB-SEC-019");
    expect(e.httpStatus).toBe(429);
    expect(e.meta).toMatchObject({ retryAfterSeconds: 30, retry_after: 30, limit: 5 });
  });

  it("toProblem gives retry_after_seconds and problemHeaders gives Retry-After", () => {
    const p = toProblem(rateLimitError(refused));
    expect(p.status).toBe(429);
    expect(p.retry_after_seconds).toBe(30);
    expect(problemHeaders(p)).toEqual({ "Retry-After": "30" });
  });

  it("agrees with rateLimitHeaders at the smallest and largest waits", () => {
    for (const s of [1, 86_400]) {
      const r = { ...refused, retryAfterSeconds: s };
      expect(problemHeaders(toProblem(rateLimitError(r)))["Retry-After"]).toBe(
        rateLimitHeaders(r)["Retry-After"],
      );
    }
  });
});
