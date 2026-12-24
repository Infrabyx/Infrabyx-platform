// Whole-block components (R1-D-483; FinbyxCl PR-FBX-988 R2a): one primary target per block with
// its name and description, secondary actions outside it, the selected, current and disabled
// states, option cards on native inputs, filter chips from the URL, the drawer, the action bar,
// the on-screen date and the short lakh/crore figure. The browser checks (whole-block click,
// keyboard, focus ring, axe in four themes, widths) are in `__tests__/blocks.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  BlockList,
  ClickableCard,
  COMPONENT_CSS,
  DateDisplay,
  Drawer,
  EmptyState,
  FilterChips,
  filterChipsFromQuery,
  ListRow,
  messages,
  OptionCardGroup,
  StatusChip,
  StickyActionBar,
  Tile,
  WORKBENCH_CSS,
} from "../index.js";
import { formatAmountShortInr, formatDateDisplay } from "../i18n/format.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe("ClickableCard: one stretched target (R1-D-483)", () => {
  it("is a link carrying the name, described by its sentence, with actions outside it", () => {
    const out = html(
      <ClickableCard
        href="/loans/1"
        title="Loan 1"
        description="Due on 31-12-2026"
        status={<StatusChip tone="warning">Due soon</StatusChip>}
        actions={<button type="button">Approve</button>}
      />,
    );
    expect(count(out, /class="ibx-block__link"/g)).toBe(1);
    expect(out).toMatch(
      /<h3 class="ibx-block__title"><a class="ibx-block__link" href="\/loans\/1"/,
    );
    const describedBy = out.match(/aria-describedby="([^"]+)"/)![1]!;
    expect(out).toContain(`id="${describedBy}">Due on 31-12-2026</p>`);
    // The action is not inside the link.
    const link = out.match(/<a class="ibx-block__link"[^>]*>(.*?)<\/a>/)![1]!;
    expect(link).toBe("Loan 1");
    expect(out).toMatch(
      /<div class="ibx-block__actions"><button type="button">Approve<\/button><\/div>/,
    );
  });

  it("is a submit button for a form action, a plain button for a client handler", () => {
    const post = html(
      <ClickableCard action={{ name: "plan", value: "basic", form: "f" }} title="Basic" />,
    );
    const button = post.match(/<button [^>]*>/)![0];
    for (const a of [
      'class="ibx-block__link ibx-block__button"',
      'type="submit"',
      'name="plan"',
      'value="basic"',
      'form="f"',
    ])
      expect(button).toContain(a);
    const click = html(<ClickableCard onClick={() => undefined} title="Open" selected />);
    expect(click).toMatch(/type="button"[^>]*aria-pressed="true"/);
  });

  it("marks current and selected on the whole block and in the name", () => {
    const cur = html(<ClickableCard href="/a" title="A" current />);
    expect(cur).toContain("ibx-block--selected");
    expect(cur).toContain('aria-current="page"');
    const sel = html(<ClickableCard href="/a" title="A" selected />);
    expect(sel).toContain('<span class="ibx-visually-hidden">, Selected</span>');
    const hi = html(<ClickableCard href="/a" title="A" selected t={messages("hi-IN")} />);
    expect(hi).toContain(", चुना गया");
  });

  it("has no target when disabled, and says why", () => {
    const out = html(<ClickableCard href="/a" title="A" disabledReason="Closed for the day." />);
    expect(out).not.toContain("<a ");
    expect(out).toContain("ibx-block--disabled");
    expect(out).toContain('<span class="ibx-block__name">A</span>');
    expect(out).toContain("Closed for the day.");
  });

  it("uses the heading level asked for", () => {
    expect(html(<ClickableCard href="/a" title="A" level={2} />)).toContain("<h2 ");
  });
});

describe("Tile: KPI and queue tiles", () => {
  it("names the tile by its label and describes it by the value and context", () => {
    const out = html(
      <Tile
        href="/due"
        title="Due today"
        value="₹12.35 lakh"
        context="4 more than yesterday"
        trend="up"
      />,
    );
    const ids = out.match(/aria-describedby="([^"]+)"/)![1]!.split(" ");
    expect(ids).toHaveLength(2);
    expect(out).toContain(`id="${ids[0]}">₹12.35 lakh</div>`);
    expect(out).toContain(`id="${ids[1]}">4 more than yesterday</span>`);
    expect(out).toMatch(/<span class="ibx-tile__trend" aria-hidden="true">↑<\/span>/);
  });
});

describe("ListRow and BlockList", () => {
  it("puts each block in its own list item under a group heading with a count", () => {
    const out = html(
      <BlockList heading="Overdue" count={2}>
        <ListRow href="/1" title="One" facts={["Branch A", "3 days"]} />
        <ListRow href="/2" title="Two" aside={<DateDisplay date="2026-12-31T12:00:00+05:30" />} />
      </BlockList>,
    );
    expect(count(out, /<li class="ibx-blocklist__item">/g)).toBe(2);
    expect(out).toMatch(/<ul class="ibx-blocklist__list" aria-labelledby="[^"]+-h">/);
    expect(out).toContain('<span class="ibx-blocklist__count">2</span>');
    expect(out).toMatch(
      /<ul class="ibx-row__facts" id="[^"]+"><li>Branch A<\/li><li>3 days<\/li><\/ul>/,
    );
    expect(out).toContain('<time class="ibx-date" dateTime="2026-12-31">31-12-2026</time>');
  });

  it("names a list without a heading by its label", () => {
    const out = html(
      <BlockList layout="tiles" label="Key figures">
        <Tile href="/x" title="X" value="1" />
      </BlockList>,
    );
    expect(out).toContain('aria-label="Key figures"');
    expect(out).toContain("ibx-blocklist--tiles");
  });
});

describe("StatusChip: never colour alone", () => {
  it("has an icon and text for every tone", () => {
    for (const tone of ["success", "warning", "danger", "info", "neutral"] as const) {
      const out = html(<StatusChip tone={tone}>Text</StatusChip>);
      expect(out).toMatch(
        new RegExp(
          `^<span class="ibx-chip ibx-chip--${tone}"><span class="ibx-chip__icon" aria-hidden="true">.+</span>Text</span>$`,
        ),
      );
    }
  });
});

describe("FilterChips: the URL is the state", () => {
  const fields = [
    { key: "status", label: "Status", valueLabel: (v: string) => v[0]!.toUpperCase() + v.slice(1) },
    { key: "branch", label: "Branch" },
  ];

  it("links each chip to the page without its value, keeps other parameters, resets the page", () => {
    const { chips, clearHref } = filterChipsFromQuery(
      "/loans",
      "?status=overdue&status=due&branch=north&sort=amount&page=3",
      fields,
    );
    expect(chips).toEqual([
      { label: "Status: Overdue", removeHref: "/loans?branch=north&sort=amount&status=due" },
      { label: "Status: Due", removeHref: "/loans?branch=north&sort=amount&status=overdue" },
      { label: "Branch: north", removeHref: "/loans?status=overdue&status=due&sort=amount" },
    ]);
    expect(clearHref).toBe("/loans?sort=amount");
  });

  it("returns nothing to show when no filter is set", () => {
    expect(filterChipsFromQuery("/loans", "sort=amount", fields)).toEqual({
      chips: [],
      clearHref: undefined,
    });
    expect(html(<FilterChips chips={[]} />)).toBe("");
  });

  it("names each chip's link as a removal, with Clear all", () => {
    const out = html(
      <FilterChips
        chips={[{ label: "Status: Overdue", removeHref: "/loans" }]}
        clearHref="/loans"
      />,
    );
    expect(out).toContain('role="group" aria-label="Active filters"');
    expect(out).toContain('aria-label="Remove filter: Status: Overdue"');
    expect(out).toContain(">Clear all filters</a>");
  });
});

describe("OptionCardGroup: native inputs, the label is the card", () => {
  it("renders radios in a fieldset with the default chosen and descriptions linked", () => {
    const out = html(
      <OptionCardGroup
        legend="Repayment"
        name="mode"
        defaultValue="emi"
        required
        options={[
          { value: "emi", label: "Monthly", description: "Equal instalments." },
          { value: "bullet", label: "At the end", disabledReason: "Not for this product." },
        ]}
      />,
    );
    expect(out).toMatch(
      /^<fieldset class="ibx-options" role="radiogroup" aria-required="true"><legend/,
    );
    expect(count(out, /<label class="ibx-option/g)).toBe(2);
    const [emi, bullet] = out.match(/<input [^>]*>/g)!;
    for (const a of ['type="radio"', 'name="mode"', 'value="emi"', 'checked=""', 'required=""'])
      expect(emi).toContain(a);
    expect(bullet).toContain('disabled=""');
    expect(bullet).not.toContain("checked");
    expect(out).toContain("Not for this product.");
    expect(out).toContain("ibx-option--disabled");
  });

  it("checkbox cards accept several defaults and show an inline error", () => {
    const out = html(
      <OptionCardGroup
        legend="Channels"
        name="ch"
        type="checkbox"
        defaultValue={["sms", "mail"]}
        error="Choose at least one channel."
        options={[
          { value: "sms", label: "SMS" },
          { value: "mail", label: "Email" },
          { value: "call", label: "Call" },
        ]}
      />,
    );
    expect(count(out, /checked=""/g)).toBe(2);
    expect(out).toContain("ibx-options--error");
    const by = out.match(/<fieldset[^>]*aria-describedby="([^"]+)"/)![1]!;
    expect(out).toContain(`id="${by}">Choose at least one channel.</p>`);
    expect(count(out, /aria-invalid="true"/g)).toBe(3);
  });
});

describe("Drawer, StickyActionBar, EmptyState icon", () => {
  it("is a named region with a close link back to the list", () => {
    const out = html(
      <Drawer title="Loan 1" closeHref="/loans?status=due" footer={<button>Save</button>}>
        <p>Details</p>
      </Drawer>,
    );
    // R2c: an id for its Esc handling, the title focusable for focus on open (R1-D-488).
    expect(out).toMatch(
      /^<section class="ibx-drawer ibx-drawer--md" id="(ibx-drawer-[\w-]+)" aria-labelledby="\1-title">/,
    );
    expect(out).toContain('href="/loans?status=due"');
    expect(out).toContain('<span class="ibx-visually-hidden">Close</span>');
    expect(out).toContain('<div class="ibx-drawer__foot"><button>Save</button></div>');
  });

  it("groups the page actions", () => {
    const out = html(
      <StickyActionBar status="Saved">
        <button>Submit</button>
      </StickyActionBar>,
    );
    expect(out).toContain('role="group" aria-label="Page actions"');
    expect(out).toContain('<p class="ibx-actionbar__status">Saved</p>');
  });

  it("shows a decorative icon in the empty state only when one is given", () => {
    expect(html(<EmptyState purpose="Loans you add appear here." />)).not.toContain(
      "ibx-state__icon",
    );
    // A page's own title says what is empty (PR-EQ-050).
    expect(html(<EmptyState title="No reports yet" purpose="x" headingLevel={2} />)).toContain(
      '<h2 class="ibx-state__title">No reports yet</h2>',
    );
    expect(html(<EmptyState purpose="x" icon={<svg />} />)).toContain(
      '<span class="ibx-state__icon" aria-hidden="true"><svg></svg></span>',
    );
  });
});

describe("formatters for screens (standard §4, §10)", () => {
  it("writes dates as DD-MM-YYYY in Asia/Kolkata", () => {
    expect(formatDateDisplay("2026-12-31T20:00:00Z")).toBe("01-01-2027");
    expect(formatDateDisplay(new Date("2026-03-05T06:00:00Z"))).toBe("05-03-2026");
    expect(formatDateDisplay("2026-12-31T20:00:00Z", { timeZone: "UTC" })).toBe("31-12-2026");
  });

  it("shortens amounts to lakh and crore, rounding half up", () => {
    expect(formatAmountShortInr(4_500_000)).toBe("₹45,000");
    expect(formatAmountShortInr(4_500_050)).toBe("₹45,001");
    expect(formatAmountShortInr(10_000_000)).toBe("₹1.00 lakh");
    expect(formatAmountShortInr(123_456_789)).toBe("₹12.35 lakh");
    expect(formatAmountShortInr(999_499_999)).toBe("₹99.95 lakh");
    expect(formatAmountShortInr(999_999_999)).toBe("₹1.00 crore");
    expect(formatAmountShortInr(1_234_500_000_000)).toBe("₹1,234.50 crore");
    expect(formatAmountShortInr(-123_456_789)).toBe("-₹12.35 lakh");
    expect(formatAmountShortInr(123_456_789, { locale: "hi-IN" })).toBe("₹12.35 लाख");
    expect(() => formatAmountShortInr(1.5)).toThrow();
  });
});

describe("the stylesheets (opt-in rule kept)", () => {
  it("stretches the target over the block and lifts the actions above it", () => {
    expect(COMPONENT_CSS).toMatch(
      /\.ibx-block__link::after \{ content: ""; position: absolute; inset: 0;/,
    );
    expect(COMPONENT_CSS).toMatch(
      /\.ibx-block__actions, \.ibx-block__raise \{ position: relative; z-index: 1; \}/,
    );
    expect(COMPONENT_CSS).toMatch(
      /\.ibx-block__link:focus-visible::after \{ outline: var\(--focus-width\) solid var\(--color-focus\)/,
    );
  });

  it("keeps every new workbench rule scoped and colour-free", () => {
    const rules = WORKBENCH_CSS.split("\n").filter((l) => /^\S.*\{/.test(l) && !l.startsWith("@"));
    for (const r of rules)
      expect(
        r.startsWith('[data-ibx-style="workbench"]') ||
          r.startsWith(':root[data-ibx-style="workbench"]'),
      ).toBe(true);
    expect(WORKBENCH_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
  });
});
