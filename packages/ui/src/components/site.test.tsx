// The website's head and foot (PR-LD-38, PR-UDF-157) and the small changes of the same group to the
// parts an application's page has (PR-LD-35 to 37, 41; PR-EQ-058; PR-UDF-150): markup and words.
// What a press or a key does is in `src/__tests__/site.browser.test.ts`.
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SitePage, PlainSitePage, PanelsPage } from "../__tests__/site-page.js";
import {
  EmptyState,
  FileDrop,
  Header,
  messages,
  SettingsAttentionBlock,
  SettingsCustomise,
  SettingsCustomisePage,
  SettingsHome,
  SiteFooter,
  SiteHeader,
  SkipLinks,
  TopBarPanel,
} from "../index.js";

const hi = messages("hi-IN");

describe("SiteHeader and SiteFooter", () => {
  const out = html(<SitePage />);
  it("writes each link of the menu once, for every width", () => {
    expect(out.match(/href="\/services\/advice"/g)).toHaveLength(1);
    expect(out.match(/<details[^>]*name="ibx-site-menu-entry"/g)).toHaveLength(2);
    expect(out).toContain('<ul class="ibx-sitepanel__under" aria-label="Advice">');
  });
  it("an entry without pages is a plain link, and the open page is marked", () => {
    expect(out).toContain('<a class="ibx-nav__link" href="/about">About</a>');
    expect(out).toContain('aria-current="page"><span class="ibx-sitepanel__name">Advice');
  });
  it("speaks the page's language", () => {
    const t = html(
      <SiteHeader
        t={hi}
        brand={{ name: "Example Co", href: "/" }}
        menu={[{ label: "सेवाएँ", href: "/s", links: [{ label: "सलाह", href: "/s/a" }] }]}
      />,
    );
    expect(t).toContain("सेवाएँ: सभी पेज");
    expect(t).toContain("मेनू");
    expect(t).not.toMatch(/>(Menu|Close|All of)/);
  });
  it("the foot has a line for contact and policies, and the entity, officers and copyright", () => {
    expect(out).toContain("ibx-footer--panel");
    expect(out.match(/ibx-sitefooter__row/g)).toHaveLength(5);
    expect(out).toContain("Registered office");
    expect(out).toContain("CIN U00000DL2026PTC000000");
    expect(out).toContain("Grievance Officer</a>: A. Officer");
    expect(out).toContain("(opens in a new tab)");
  });
  it("PR-UDF-167: notes hold links in their text, under the columns and outside the menu", () => {
    expect(out).toContain(
      'Loans come from <a href="/lenders/example-finance">Example Finance Limited</a> and ',
    );
    expect(out).toMatch(/Ombudsman<span class="ibx-visually-hidden"> \(opens in a new tab\)/);
    expect(out.indexOf("Who lends")).toBeGreaterThan(out.lastIndexOf("</nav>"));
  });
  it("PR-UDF-167: a contact without a telephone, and one with a number that is no link", () => {
    const foot = (contact: { phone?: string; phoneLink?: boolean }) =>
      html(
        <SiteFooter
          brand={{ name: "Example Co", href: "/" }}
          rows={[]}
          contact={{ registeredOffice: ["1 Example Road"], email: "a@example.test", ...contact }}
          entityLine="Example Co"
          officers={[]}
          social={[]}
          utilities={[]}
          copyright="©"
        />,
      );
    expect(foot({})).not.toContain("tel:");
    expect(foot({})).not.toContain("ibx-sitefooter__notes");
    const plain = foot({ phone: "[number to come]", phoneLink: false });
    expect(plain).toContain("<span>[number to come]</span>");
    expect(plain).not.toContain("tel:");
    expect(foot({ phone: "+91 11 0000 0000" })).toContain('href="tel:+911100000000"');
  });
  it("a header folds its links only when asked", () => {
    expect(html(<PlainSitePage />)).toMatch(/popovertarget="ibx-site-menu"/i);
    const brand = { name: "Example Co", href: "/" };
    expect(html(<Header brand={brand} nav={[{ label: "A", href: "/a" }]} />)).not.toContain(
      "popover",
    );
    expect(html(<Header brand={brand} menu nav={[]} />)).not.toContain("popover");
  });
  it("the skip links are translated", () => {
    expect(html(<SkipLinks filters table t={hi} />)).not.toMatch(/Skip/);
  });
});

describe("the parts of an application's page", () => {
  it("a panel has named lists, and posts from any of them", () => {
    const out = html(<PanelsPage />);
    expect(out).toContain('<h3 class="ibx-blocklist__heading"');
    expect(out).toContain("All places</a></div>");
    const only = html(
      <TopBarPanel
        id="p"
        label="P"
        text="P"
        action="/go"
        sections={[
          {
            id: "a",
            heading: "A",
            rows: [{ id: "x", title: "X", post: { name: "n", value: "x" } }],
          },
        ]}
      />,
    );
    expect(only).toContain('id="p-form"');
    expect(only).not.toContain('aria-label="P"');
  });
  it("Sign out is a button of a form with its token", () => {
    const form = /<form[^>]*sign-out[^>]*>.*?<\/form>/.exec(html(<PanelsPage />))![0];
    expect(form).toContain('method="post"');
    expect(form).toContain('<input type="hidden" name="csrf" value="tok"/>');
    expect(form).toMatch(/<button [^>]*role="menuitem"[^>]*>/);
  });
  it("an empty page has the page's heading and more than one paragraph", () => {
    const out = html(
      <EmptyState title="Nothing yet" headingLevel={1} purpose={["One.", "Two."]} />,
    );
    expect(out).toContain('<h1 class="ibx-state__title">Nothing yet</h1>');
    expect(out).toContain("<p>One.</p><p>Two.</p>");
  });
  it("a required file says so in words", () => {
    const out = html(
      <FileDrop id="f" name="f" label="Your file" accept="application/pdf" hint="PDF" required />,
    );
    expect(out).toContain('<span class="ibx-field__req"> (required)</span>');
    expect(out).not.toContain("> *<");
  });
});

describe("the settings pages (PR-EQ-058)", () => {
  const sections = ["a", "b", "c", "d"].map((id) => ({
    id,
    title: id.toUpperCase(),
    href: `/s/${id}`,
    lines: [],
  }));
  const p = { sections, action: "/s/c", backHref: "/s" };
  const page = html(
    <SettingsCustomisePage
      {...p}
      arrangement={{ pinned: ["b"], hidden: ["d"] }}
      trail={[
        { label: "Home", href: "/" },
        { label: "Settings", href: "/s" },
      ]}
      saved
    />,
  );
  it("customise: three named groups, and moves only within a group", () => {
    expect(
      page.match(/<h2 class="ibx-blocklist__heading"[^>]*>[^<]*/g)?.map((h) => h.split(">")[1]),
    ).toEqual(["Pinned", "Sections", "Hidden sections"]);
    const values = page.match(/value="(up|down):\w"/g);
    expect(values).toEqual(['value="down:a"', 'value="up:c"']);
    // The fold inside the page offers no move that would change nothing either.
    expect(
      html(<SettingsCustomise {...p} arrangement={{ pinned: ["b"], hidden: ["d"] }} />).match(
        /value="(up|down):\w"/g,
      ),
    ).toEqual(values);
  });
  it("customise: one h1 with the way back above it, and the outcome in words", () => {
    expect(page.match(/<h1/g)).toHaveLength(1);
    expect(page).toContain('href="/s"');
    expect(page).toContain("Saved");
    expect(
      html(<SettingsCustomisePage {...p} head={false} error="A section cannot be hidden." />),
    ).toMatch(/role="alert".*Nothing was changed.*A section cannot be hidden\./s);
    expect(html(<SettingsCustomisePage {...p} head={false} />)).not.toContain("<h1");
  });
  it("home: a head of its own holds the way to customise; a calm card can stay silent", () => {
    const home = (extra: object) =>
      html(
        <SettingsHome
          sections={sections}
          searchAction="/s"
          customise={{ href: "/s/c" }}
          {...extra}
        />,
      );
    const own = home({ title: "Settings", okChip: false });
    expect(own.match(/<h1/g)).toHaveLength(1);
    expect(own.indexOf("Customise this page")).toBeLessThan(own.indexOf("ibx-settings__") >>> 0);
    expect(own).not.toContain("Up to date");
    expect(home({})).toContain("Up to date");
    expect(home({})).not.toContain("<h1");
  });
  it("a line that needs attention has its picture", () => {
    expect(
      html(
        <SettingsAttentionBlock
          items={[{ id: "x", title: "T", href: "/x", who: "You", icon: <svg /> }]}
        />,
      ),
    ).toContain("<svg>");
  });
});
