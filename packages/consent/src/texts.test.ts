// A consent text as it is shown, with its names filled and its links (PR-LD-42).
import { describe, expect, it } from "vitest";
import { consentTextParts, DEFAULT_TEXTS } from "./texts.js";

const body = DEFAULT_TEXTS.find((t) => t.key === "consent.contact_form")!.body;
const vars = { product_name: "Example" };

describe("a consent text as it is shown", () => {
  it("fills the name and links the notice", () => {
    expect(consentTextParts(body, vars, { "Privacy Notice": "/legal/privacy" })).toEqual([
      { text: "Example may use these details to reply to me, as the " },
      { text: "Privacy Notice", href: "/legal/privacy" },
      { text: " explains." },
    ]);
    expect(consentTextParts("A and B", {}, { B: "https://x.example/b", A: "/a" })).toEqual([
      { text: "A", href: "/a" },
      { text: " and " },
      { text: "B", href: "https://x.example/b" },
    ]);
  });
  it("refuses a gap in the text, a link that is not there and one that leads elsewhere", () => {
    expect(() => consentTextParts(body)).toThrow("needs product_name");
    expect(() => consentTextParts(body, { product_name: " " })).toThrow("needs product_name");
    expect(() => consentTextParts("{{constructor}}")).toThrow("needs constructor");
    expect(() => consentTextParts(body, vars, { "Cookie Notice": "/c" })).toThrow("does not name");
    for (const href of [
      "javascript:alert(1)",
      "//evil.example",
      "/\\evil",
      "http://x.example",
      "a b",
    ])
      expect(() => consentTextParts(body, vars, { "Privacy Notice": href }), href).toThrow("path");
  });
});
