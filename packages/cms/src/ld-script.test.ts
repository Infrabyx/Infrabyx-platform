// @IPB-02 (XSS) ldScript escapes every character that could end the script element early or be
// read as markup inside it (PR-EQ-005; R1-D-377).
import { describe, expect, it } from "vitest";
import { ldJson, ldScript } from "./seo.js";

const body = (html: string) => /^<script[^>]*>([\s\S]*)<\/script>$/.exec(html)![1]!;

describe("@IPB-02 ldScript (PR-EQ-005)", () => {
  const hostile = {
    "@type": "Article",
    headline: "</script><script>alert(1)</script> <!-- & --> a\u2028b\u2029c",
  };

  it("escapes <, >, &, U+2028 and U+2029 as \\u escapes", () => {
    const inner = body(ldScript(hostile));
    expect(inner).not.toMatch(/[<>&\u2028\u2029]/);
    expect(inner).toContain("\\u003c/script\\u003e");
    expect(inner).toContain("\\u003c!-- \\u0026 --\\u003e");
    expect(inner).toContain("a\\u2028b\\u2029c");
  });

  it("ldJson is exactly the text inside the element (PR-EQ-017)", () => {
    expect(ldJson(hostile)).toBe(body(ldScript(hostile, "n")));
  });

  it("round-trips: the JSON a parser reads is the original object", () => {
    expect(JSON.parse(body(ldScript(hostile)))).toEqual(hostile);
  });

  it("closes exactly once and keeps the nonce attribute escaped", () => {
    const html = ldScript(hostile, 'n"1');
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html.startsWith('<script type="application/ld+json" nonce="n&quot;1">')).toBe(true);
  });

  it("leaves a payload without those characters as JSON.stringify writes it", () => {
    const plain = { "@type": "Organization", name: "Infrabyx" };
    expect(body(ldScript(plain))).toBe(JSON.stringify(plain));
  });
});
