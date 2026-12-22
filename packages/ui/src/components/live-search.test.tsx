// The filter bar and the type-ahead list as markup, and the pure checks behind them (PR-FBX-1000,
// PR-FBX-1002; plan §7.3). The typing, sending and clearing are in `live-search.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FilterBar, TypeAheadList, filterHref } from "../index.js";
import { messages } from "../i18n/messages.js";
import { listQuery } from "../search/index.js";
import { NO_IDENTIFIER_PATTERN, isPartialIdentifier } from "./search-typing.js";

const ROWS = [
  {
    key: "status",
    label: "Status",
    options: [
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
    ],
  },
] as const;

const bar = (query: Record<string, string | readonly string[] | undefined>, extra = {}) =>
  renderToStaticMarkup(
    <FilterBar
      id="loans"
      action="/loans"
      query={query}
      search={{ name: "q", label: "Search loans", hint: "Name or reference" }}
      rows={ROWS}
      {...extra}
    />,
  );

describe("listQuery (PR-FBX-1002)", () => {
  it("answers the trimmed query, and undefined for what a server may not use", () => {
    expect(listQuery("  asha  ")).toBe("asha");
    expect(listQuery("ab")).toBe("ab");
    for (const bad of [
      undefined,
      "",
      "  ",
      "2345 6789 0124",
      "9134567890123450",
      "4111111111111111",
      "abcde1234f",
      "x".repeat(201),
    ])
      expect(listQuery(bad), String(bad)).toBeUndefined();
    expect(listQuery(["asha", "ravi"])).toBe("asha");
  });
});

describe("text that may be becoming a protected identifier", () => {
  it.each(["23456", "2345 6", "loan 2345-6789-01", "abcde1", "PAN ABCDE1234", "२३४५६"])(
    "%s is held",
    (t) => expect(isPartialIdentifier(t)).toBe(true),
  );
  it.each(["", "asha", "abcde", "LN-2026", "Plot 12", "2345", "abcdef1"])("%s is not", (t) =>
    expect(isPartialIdentifier(t)).toBe(false),
  );
});

describe("the pattern that refuses an identifier without script", () => {
  // As the browser reads `pattern`: the whole value, with the v flag.
  const re = new RegExp(`^(?:${NO_IDENTIFIER_PATTERN})$`, "v");
  it.each([
    "234567890124",
    "2345 6789 0124",
    "ref 2345-6789-0124 x",
    "4111 1111 1111 1111",
    "ABCDE1234F",
    "pan abcde1234f please",
  ])("refuses %s", (t) => expect(re.test(t)).toBe(false));
  it.each(["asha", "LN-2026-000123", "9876543210", "Plot 12, Sector 4", "ABCDE12345"])(
    "allows %s",
    (t) => expect(re.test(t)).toBe(true),
  );
});

describe("filterHref", () => {
  it("sets or removes one filter, keeps the others, and drops the page and the cursor", () => {
    const q = { status: "open", entity: "e1", page: "3", cursor: "abc", q: "asha", empty: "" };
    expect(filterHref("/loans", q, "status", "closed")).toBe(
      "/loans?status=closed&entity=e1&q=asha",
    );
    expect(filterHref("/loans", q, "status", null)).toBe("/loans?entity=e1&q=asha");
    expect(filterHref("/loans", { status: "open" }, "status", null)).toBe("/loans");
    expect(filterHref("/loans", { tag: ["a", "b"] }, "status", "open")).toBe(
      "/loans?tag=a&tag=b&status=open",
    );
  });
});

describe("FilterBar (PR-FBX-1002)", () => {
  it("is a GET form with the other filters hidden, and no button or drop-down", () => {
    const html = bar({ status: "open", entity: "e1", q: "asha", page: "2" });
    expect(html).toContain('role="search"');
    expect(html).toContain('method="get"');
    expect(html).toContain('action="/loans"');
    expect(html).toContain('<input type="hidden" name="status" value="open"/>');
    expect(html).toContain('<input type="hidden" name="entity" value="e1"/>');
    expect(html).not.toContain('name="page"');
    expect(html.match(/name="q"/g)).toHaveLength(1);
    expect(html).toContain('value="asha"');
    expect(html).not.toContain("<select");
    // The only button is for a browser without script.
    expect(html.replace(/<noscript>.*?<\/noscript>/s, "")).not.toContain("<button");
  });

  it("shows each filter as a named group of links, the chosen one marked", () => {
    const html = bar({ status: "open", q: "asha" });
    expect(html).toMatch(/role="group" aria-labelledby="loans-status"/);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*href="\/loans\?status=open&amp;q=asha"[^>]*aria-current="true"/);
    expect(html).toMatch(/<a [^>]*href="\/loans\?q=asha"[^>]*>All<\/a>/);
    expect(bar({})).toMatch(/<a [^>]*href="\/loans"[^>]*aria-current="true"/);
    // A value the bar does not know: neither "All" nor a chip claims to be the state.
    expect(bar({ status: "other" })).not.toContain("aria-current");
  });

  it("never repeats a protected identifier that came in the URL", () => {
    for (const q of ["2345 6789 0124", "ABCDE1234F", "4111111111111111"]) {
      const html = bar({ status: "open", q });
      expect(html).not.toContain(q);
      expect(html).not.toContain(encodeURIComponent(q));
      expect(html).toContain("Search by name or reference instead.");
      expect(html).toContain('aria-invalid="true"');
    }
  });

  it("states the size of the list politely, in the page's language", () => {
    const status = (count: number, t = messages("en-IN")) =>
      /ibx-livesearch__count" role="status">([^<]*)</.exec(bar({ q: "asha" }, { count, t }))?.[1];
    expect(status(0)).toBe("No results. Try another word.");
    expect(status(1)).toBe("1 result");
    expect(status(12)).toBe("12 results");
    expect(status(12, messages("hi-IN"))).toBe("12 परिणाम");
  });
});

describe("TypeAheadList (PR-FBX-1000)", () => {
  const items = [
    { id: "a", row: { title: "Grace period", href: "/s/a", description: "Days after due" } },
    { id: "b", row: { title: "Fee cap", href: "/s/b" }, text: "Fee cap fees.cap RBI 12.3" },
  ];
  const list = (p: { value?: string; idle?: "hide" | "show" } = {}) =>
    renderToStaticMarkup(
      <TypeAheadList id="find" action="/settings" label="Find a setting" items={items} {...p} />,
    );
  const shown = (html: string) =>
    [...html.matchAll(/<li ([^>]*data-ibx-search="[^"]*"[^>]*)>/g)].map(
      (m) => !m[1]!.includes("hidden"),
    );

  it("renders every row as a whole block with its search text", () => {
    const html = list({ idle: "show" });
    expect(html).toContain('method="get"');
    expect(html).toContain('data-ibx-search="grace period days after due"');
    expect(html).toContain('data-ibx-search="fee cap fees.cap rbi 12.3"');
    expect(html.match(/ibx-row/g)!.length).toBeGreaterThanOrEqual(2);
    expect(shown(html)).toEqual([true, true]);
  });

  it("answers the GET without script with the same words the browser matches", () => {
    expect(shown(list({ value: "rbi fee" }))).toEqual([false, true]);
    expect(list({ value: "rbi fee" })).toMatch(/role="status"[^>]*>1 result</);
    expect(list({ value: "zzz" })).toMatch(/role="status"[^>]*>No results/);
    expect(list()).toMatch(/data-ibx-show-on-search="" hidden=""/);
    expect(list({ value: "grace" })).not.toMatch(/data-ibx-show-on-search="" hidden/);
  });

  it("never repeats a protected identifier that came in the URL", () => {
    const html = list({ value: "2345 6789 0124" });
    expect(html).not.toContain("2345");
    expect(html).toContain("Search by name or reference instead.");
  });
});
