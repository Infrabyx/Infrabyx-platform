// PR-EQ-040: a variable as a link's whole address, the brand's logo, and SMS templates by language.
import { describe, expect, it } from "vitest";
import { NotificationClass } from "@infrabyx/contracts/ports";
import { lintCatalogues } from "./catalogue.js";
import { catalogueSms } from "./service.js";
import {
  lintEmailTemplate,
  renderEmailTemplate,
  smsLocaleEntry,
  templateVariables,
} from "./template-lint.js";
import { templateLocales } from "./template-store.js";

const raw = {
  id: "case.invite",
  category: "transactional",
  resend: "safe",
  default_channels: ["email", "sms"],
  help_key: "hlp.case.invite",
  deep_link: "/cases/{id}",
  variables: ["name", "link"],
  templates: {
    email: { key: "case.invite", locales: ["en"] },
    sms: {
      dlt_template_id: "1107160000000000001",
      header: "IBXPLT",
      vars: ["name", "link"],
      by_locale: {
        hi: { dlt_template_id: "1107160000000000002", vars: ["link", "name"] },
        "ta-IN": { dlt_template_id: "1107160000000000003" },
      },
    },
  },
};
const cls = NotificationClass.parse(raw);
const opts = { linkHosts: ["example.test"], brandLogo: true };
const base = { subject: "Invite", text: "Open {{link}}" };
const messages = (html: string, o: object = opts) =>
  lintEmailTemplate({ ...base, html }, templateVariables(cls), o).map((f) => f.message);
const html = (h: string, vars: Record<string, unknown>, logo?: { url: string } | null) =>
  renderEmailTemplate(cls, { ...base, html: h }, { name: "A", ...vars }, opts, logo).html;
const reason = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as { meta?: { reason?: string } }).meta?.reason;
  }
  return "no error";
};
const LINK = '<a href="{{link}}">Open</a>';
const LOGO = `<img src="{{brand_logo}}" alt="A &amp; B <1>" width="120">`;

describe("a variable as a link's whole address", () => {
  it("is allowed only as the whole quoted href of a link, and only with named hosts", () => {
    expect(messages(LINK)).toEqual([]);
    expect(messages(LINK, {})).toEqual([expect.stringMatching(/names the allowed link hosts/)]);
    expect(messages(LINK, { linkHosts: [] })).toHaveLength(1);
    for (const bad of [
      '<a href="https://example.test/{{link}}">x</a>',
      '<a href="{{link}}?a=1">x</a>',
      "<a href={{link}}>x</a>",
      '<a href="{{link}}{{name}}">x</a>',
      '<p title="{{link}}">x</p>',
      '<img src="{{link}}" alt="x">',
    ])
      expect(messages(bad), bad).not.toEqual([]);
    expect(messages('<a href="{{other}}">x</a>')).toEqual([
      expect.stringMatching(/unknown variable/),
    ]);
  });

  it("puts an allowed address in, escaped", () => {
    expect(html(LINK, { link: "https://app.example.test/i?a=1&b='2'" })).toBe(
      '<a href="https://app.example.test/i?a=1&amp;b=&#39;2&#39;">Open</a>',
    );
  });

  it.each([
    "http://example.test/",
    "https://example.test.evil.test/",
    "https://evilexample.test/",
    "https://example.test@evil.test/",
    "https://user:pw@example.test/",
    "https://example.test:8443/",
    "https:/example.test/",
    "https:///evil.test",
    "https://evil.test\\@example.test/",
    "java\tscript:alert(1)",
    "https://exa\nmple.test/",
    " https://example.test/",
    "//example.test/",
    "mailto:a@example.test",
    "data:text/html,x",
    "",
    42,
    `https://example.test/${"a".repeat(2_048)}`,
  ])("refuses %j at delivery, without repeating it", (link) => {
    expect(reason(() => html(LINK, { link }))).toBe("template_link_refused");
    try {
      html(LINK, { link });
    } catch (e) {
      if (link !== "" && link !== 42) expect(JSON.stringify(e)).not.toContain(String(link));
    }
  });

  it("checks the address however the tag is written", () => {
    for (const h of [
      '<a title="x"href="{{link}}">Open</a>',
      "<a\n\tHREF = '{{ link }}'>Open</a>",
      '<a title="> <a " href="{{link}}"/>',
    ]) {
      expect(messages(h), h).toEqual([]);
      expect(
        reason(() => html(h, { link: "javascript:alert(1)" })),
        h,
      ).toBe("template_link_refused");
      expect(html(h, { link: "https://example.test/" }), h).toContain("https://example.test/");
    }
  });

  it("a missing address is named as missing", () => {
    expect(reason(() => html(LINK, {}))).toBe("template_variable_missing");
  });
});

describe("the brand's logo", () => {
  it("is allowed only as an image's whole source, with an alt text, where it is offered", () => {
    expect(messages(LOGO)).toEqual([]);
    expect(messages(LOGO, { linkHosts: ["example.test"] })).toHaveLength(1);
    expect(messages('<img src="{{brand_logo}}">')).toEqual([expect.stringMatching(/alt text/)]);
    expect(messages('<p>{{brand_logo}} src="{{brand_logo}}"</p>')).toEqual([
      expect.stringMatching(/unknown variable/),
    ]);
    expect(messages('<a href="{{brand_logo}}">x</a>')).not.toEqual([]);
    // Reserved, also against a class that would declare it.
    const doc = {
      catalogue: "t",
      version: 1,
      classes: [{ ...raw, variables: ["name", "link", "brand_logo"] }],
    };
    expect(lintCatalogues([{ file: "t", doc }]).map((f) => f.message)).toEqual([
      "brand_logo is a reserved name",
    ]);
  });

  it("is filled from the product, never from the notification's variables", () => {
    const out = html(
      LOGO,
      { link: "x", brand_logo: "https://evil.test/x.png" },
      { url: "https://assets.example.test/l.png?a=1&b=2" },
    );
    expect(out).toBe(
      '<img src="https://assets.example.test/l.png?a=1&amp;b=2" alt="A &amp; B <1>" width="120">',
    );
  });

  it("gives way to its alt text when there is none, so the message still goes", () => {
    expect(html(`<p>${LOGO}</p>`, { link: "x" }, null)).toBe("<p>A &amp; B &lt;1&gt;</p>");
    for (const alt of ["AT&T", "Example&reg;"])
      expect(html(`<img alt="${alt}"src='{{brand_logo}}'>`, { link: "x" }, null)).toBe(alt);
  });

  it("refuses a logo that is not a plain https address", () => {
    for (const url of ["http://a.test/l.png", "data:image/png;base64,AA==", "https://u:p@a.test/"])
      expect(reason(() => html(LOGO, {}, { url }))).toBe("template_logo_refused");
  });
});

describe("one DLT template and variable order for each language", () => {
  const sms = cls.templates.sms!;
  it("takes the locale's entry, then its language's, then the class's", () => {
    expect(catalogueSms(sms, "hi-IN")).toEqual({
      id: "1107160000000000002",
      vars: ["link", "name"],
    });
    expect(catalogueSms(sms, "ta-IN")).toEqual({
      id: "1107160000000000003",
      vars: ["name", "link"],
    });
    for (const l of ["en", "ta", null, "constructor", "__proto__"])
      expect(catalogueSms(sms, l).id, String(l)).toBe("1107160000000000001");
    expect(smsLocaleEntry(undefined, "hi")).toBeUndefined();
  });

  it("a tenant's template in another language does not replace the one in the recipient's", () => {
    expect(templateLocales(cls, "sms", "hi-IN")).toEqual(["hi-IN", "hi"]);
    expect(templateLocales(cls, "sms", "mr-IN")).toEqual(["mr-IN", "mr", "en"]);
    expect(templateLocales(cls, "email", "hi-IN")).toEqual(["hi-IN", "hi", "en"]);
  });

  it("the catalogue lint and the class's variables cover every language's order", () => {
    const { variables: _v, ...open } = raw;
    const by = { hi: { dlt_template_id: "1107160000000000002", vars: ["court"] } };
    const with_ = (c: object) => ({
      ...c,
      templates: { ...raw.templates, sms: { ...raw.templates.sms, by_locale: by } },
    });
    expect(templateVariables(NotificationClass.parse(with_(open)))).toContain("court");
    const doc = { catalogue: "t", version: 1, classes: [with_(raw)] };
    expect(lintCatalogues([{ file: "t", doc }]).map((f) => f.message)).toEqual([
      expect.stringMatching(/sms \(hi\) template takes court/),
    ]);
  });
});
