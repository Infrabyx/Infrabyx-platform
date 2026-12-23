// PR-EQ-016 (R1-D-539): the form limiter's key is the visitor's address as the trusted proxies saw
// it. Nothing the visitor sends (an X-Forwarded-For of their own, another User-Agent) gives a new key.
import { describe, expect, it } from "vitest";
import { clientKey } from "./http.ts";

const post = (headers: Record<string, string>) =>
  new Request("https://group.example.org/api/feedback", { method: "POST", headers });

describe("clientKey (PR-EQ-016)", () => {
  it("is not changed by a forged X-Forwarded-For or User-Agent", () => {
    const key = clientKey(post({ "x-forwarded-for": "203.0.113.7", "user-agent": "a" }), 1);
    expect(
      clientKey(post({ "x-forwarded-for": "198.51.100.1, 203.0.113.7", "user-agent": "b" }), 1),
    ).toBe(key);
    expect(clientKey(post({ "x-forwarded-for": "203.0.113.8", "user-agent": "a" }), 1)).not.toBe(
      key,
    );
  });

  it("is one shared key when no trusted proxy names the visitor", () => {
    expect(clientKey(post({}), 1)).toBe(clientKey(post({ "x-forwarded-for": "junk" }), 1));
    expect(clientKey(post({ "x-forwarded-for": "203.0.113.7" }), 0)).toBe(clientKey(post({}), 1));
  });
});
