// The workbench style's markup and tokens (R1-D-480; FinbyxCl PR-FBX-988): nav icons and counts,
// the grouped "modules" sections, the top bar's slots and parts, the shared menu button, the page
// header and the sidebar frame; the derived state colours in every product and theme; and the
// opt-in rule (scoped, colour-free CSS; the default markup unchanged when nothing new is passed).
// Browser checks (axe in four themes, widths, focus ring, reduced motion) are in
// `workbench.browser.test.ts`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AccountMenu,
  AppShell,
  BusinessDateChip,
  COMPONENT_CSS,
  CreateMenu,
  GroupedNav,
  Header,
  IconButton,
  messages,
  ModuleSwitcher,
  PageHeader,
  PageTabs,
  SidebarFrame,
  SidebarNav,
  TopSearch,
  WORKBENCH_CSS,
  WorkspaceSwitcher,
  type NavTree,
} from "../index.js";
import {
  buildTheme,
  contrastFailures,
  contrastRatio,
  PRODUCTS,
  THEMES,
  themeCss,
} from "../tokens/index.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const icon = <svg viewBox="0 0 24 24" />;

const TREE: NavTree = [
  { id: "home", label: "Home", href: "/", icon },
  {
    id: "work",
    label: "Work",
    icon,
    modules: [
      {
        id: "queue",
        label: "Queue",
        href: "/queue",
        icon,
        pages: [
          { id: "mine", label: "Mine", href: "/queue/mine", count: 38, current: true },
          { id: "team", label: "Team", href: "/queue/team", count: 1 },
          { id: "done", label: "Done", href: "/queue/done" },
        ],
      },
      { id: "files", label: "Files", href: "/files", icon, count: 4 },
    ],
  },
];

describe("navigation with icons and counts (R1-D-480)", () => {
  it("puts the icon, label and count inside the link; the icon hidden, the count as text", () => {
    const out = html(<SidebarNav tree={TREE} />);
    expect(out).toContain(
      '<a class="ibx-sidenav__link" href="/files"><span class="ibx-nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24"></svg></span><span class="ibx-nav-label">Files</span><span class="ibx-nav-count" aria-hidden="true">4</span><span class="ibx-visually-hidden"> (4 items)</span></a>',
    );
    // The group heading carries its icon too.
    expect(out).toMatch(/ibx-sidenav__heading[^>]*><span class="ibx-nav-icon" aria-hidden="true">/);
  });

  it("renders a bare label, exactly as before, when there is neither icon nor count", () => {
    const plain: NavTree = [{ id: "a", label: "Alpha", href: "/a", current: true }];
    expect(html(<SidebarNav tree={plain} />)).toContain(
      '<a class="ibx-sidenav__link" href="/a" aria-current="page">Alpha</a>',
    );
  });

  it('shows a tab\'s count as "· n" and reads it as "(n items)", singular for one', () => {
    const out = html(<PageTabs tree={TREE} />);
    expect(out).toContain(
      '<span class="ibx-nav-count ibx-nav-count--inline" aria-hidden="true">· 38</span>',
    );
    expect(out).toContain("38 items");
    expect(out).toContain("(1 item)<");
    expect(out).toContain('aria-current="page"');
  });

  it("translates the hidden count text (hi-IN)", () => {
    expect(html(<PageTabs tree={TREE} t={messages("hi-IN")} />)).toContain("38 आइटम");
  });

  it('opens a module to show its pages with sections="modules", the current one open', () => {
    const out = html(<GroupedNav tree={TREE} sections="modules" />);
    expect(out).toMatch(/<details class="ibx-groupnav__group" name="navigation-groups" open="">/);
    expect(out).toContain('<a class="ibx-groupnav__link" href="/queue/mine" aria-current="page">');
    // The group is a heading over its modules; a module without pages stays a link.
    expect(out).toMatch(/ibx-sidenav__heading[^>]*>.*Work/);
    expect(out).toContain('<a class="ibx-groupnav__link" href="/files">');
    // The summary is not a link.
    expect(out).not.toMatch(/<summary[^>]*>[^]*?<a [^]*?<\/summary>/);
  });

  it("keeps the groups as sections by default", () => {
    const out = html(<GroupedNav tree={TREE} />);
    expect(out).toContain('<a class="ibx-groupnav__link" href="/queue" aria-current="true">');
  });

  it("shows the current module's icon and label on the switcher button", () => {
    const out = html(<ModuleSwitcher tree={TREE} />);
    expect(out).toContain('class="ibx-switcher ibx-switcher--modules"');
    expect(out).toMatch(/aria-haspopup="menu"[^>]*>.*Switch module.*ibx-nav-icon.*Queue/);
  });
});

describe("top bar (R1-D-480)", () => {
  const header = html(
    <Header
      switcher={<span>SWITCHER</span>}
      businessDate={<BusinessDateChip date="2026-11-30" />}
      search={<TopSearch action="/search" shortcut="/" />}
      create={
        <CreateMenu
          sections={[{ id: "n", items: [{ id: "a", label: "Application", href: "/new" }] }]}
        />
      }
      utilities={<IconButton label="Notifications" icon={icon} href="/n" badge={3} />}
      account={
        <AccountMenu
          name="Asha Kumar"
          initials="AK"
          sections={[{ id: "m", items: [{ id: "p", label: "Profile", href: "/me" }] }]}
        />
      }
    />,
  );

  it("derives the account menu's initials from the name when none are given (PR-FBX-989)", () => {
    const html = renderToStaticMarkup(
      <AccountMenu
        name="Asha Kumar"
        sections={[{ id: "m", items: [{ id: "p", label: "Profile", href: "/me" }] }]}
      />,
    );
    expect(html).toContain('<span class="ibx-avatar" aria-hidden="true">AK</span>');
  });

  it("places the slots in order and needs no brand link", () => {
    const order = [
      "SWITCHER",
      "ibx-bizdate",
      "ibx-topsearch",
      "ibx-switcher--create",
      "ibx-iconbutton",
      "ibx-switcher--account",
    ];
    const at = order.map((s) => header.indexOf(s));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(header).not.toContain("ibx-header__brand");
  });

  it("labels the business date and gives it a machine-readable date", () => {
    expect(header).toContain("Business date");
    expect(header).toContain(
      '<time class="ibx-bizdate__value" dateTime="2026-11-30">30 Nov 2026</time>',
    );
  });

  it("labels the search, POSTs it and announces its shortcut", () => {
    expect(header).toContain(
      '<form class="ibx-topsearch" id="top-search-form" role="search" action="/search" method="post">',
    );
    expect(header).toMatch(/<label class="ibx-visually-hidden" for="top-search">Search<\/label>/);
    expect(header).toContain('aria-keyshortcuts="/"');
    expect(header).toContain('aria-describedby="top-search-hint top-search-error"');
    // The alert the browser's check fills (PR-FBX-997); empty when the page is served.
    expect(header).toContain(
      '<p class="ibx-field__error ibx-search-error ibx-topsearch__error" id="top-search-error" role="alert"></p>',
    );
    expect(header).toContain("Press / to search.");
    expect(html(<TopSearch action="/s" shortcut="Ctrl+K" />)).toContain(
      'aria-keyshortcuts="Control+K"',
    );
  });

  it("names icon buttons and reads their badge", () => {
    expect(header).toContain('<span class="ibx-visually-hidden">Notifications</span>');
    expect(header).toContain("3 new");
    expect(html(<IconButton label="Help" icon={icon} />)).toMatch(
      /<button class="ibx-iconbutton" type="button">/,
    );
    expect(html(<IconButton label="Inbox" icon={icon} badge={0} />)).not.toContain(
      "ibx-iconbutton__badge",
    );
  });

  it("makes Create and the account menu APG menu buttons with names", () => {
    expect(header).toMatch(
      /id="create-menu-button"[^>]*aria-haspopup="menu" aria-expanded="false" aria-controls="create-menu-menu">.*Create/,
    );
    expect(header).toContain(
      '<span class="ibx-avatar" aria-hidden="true">AK</span><span class="ibx-visually-hidden">Account: Asha Kumar</span>',
    );
    expect(header).toContain('role="menu"');
    expect(header).toContain('role="menuitem"');
  });

  it("keeps the old header when only the old props are given", () => {
    const old = html(
      <Header brand={{ name: "Example", href: "/" }} nav={[{ label: "Home", href: "/" }]} />,
    );
    expect(old).not.toContain("ibx-header__end");
    expect(old).toContain('<a class="ibx-header__brand" href="/">');
  });
});

describe("page header, sidebar frame and workspace box (R1-D-480)", () => {
  it("has a breadcrumb, one h1, a subtitle and the primary action last", () => {
    const out = html(
      <PageHeader
        breadcrumb={[
          { label: "Work", href: "/w" },
          { label: "Queue", href: "/w/q" },
        ]}
        title="Queue"
        subtitle="Everything waiting for you."
        primaryAction={{ label: "Review", href: "/review", icon }}
        actions={<a href="/x">Export</a>}
      />,
    );
    expect(out.match(/<h1/g)?.length).toBe(1);
    expect(out).toContain('aria-label="Breadcrumb"');
    expect(out).toContain('<p class="ibx-pagehead__subtitle">Everything waiting for you.</p>');
    expect(out.indexOf("Export")).toBeLessThan(out.indexOf("ibx-button--primary"));
  });

  it("frames the sidebar in a named complementary landmark", () => {
    const out = html(
      <SidebarFrame
        top={<p>W</p>}
        context={<span>Entity</span>}
        nav={<SidebarNav tree={TREE} />}
        footer={<p>F</p>}
      />,
    );
    expect(out).toMatch(/^<aside class="ibx-sideframe" aria-label="Workspace">/);
    expect(out).toContain("ibx-sideframe__context");
  });

  it("shows a mark and a description in the workspace box, and the plain label without them", () => {
    const ws = [
      { key: "a", label: "Example Co", description: "Operations", href: "/a" },
      { key: "b", label: "Example Co", description: "Finance", href: "/b" },
    ];
    const out = html(<WorkspaceSwitcher assigned={ws} current={ws[0]!} mark={icon} />);
    expect(out).toContain('<span class="ibx-workspace__mark" aria-hidden="true">');
    expect(out).toContain('<span class="ibx-workspace__description"> Operations</span>');
    const plain = html(
      <WorkspaceSwitcher
        assigned={[
          { key: "a", label: "A", href: "/a" },
          { key: "b", label: "B", href: "/b" },
        ]}
        current={{ key: "a", label: "A", href: "/a" }}
      />,
    );
    expect(plain).toContain('<span class="ibx-visually-hidden">Workspace: </span>A</summary>');
  });

  it("puts the page header before the tab bar inside main", () => {
    const out = html(
      <AppShell header={<header />} footer={<footer />} head={<p>HEAD</p>} tabs={<p>TABS</p>}>
        BODY
      </AppShell>,
    );
    expect(out).toMatch(/<main[^>]*><p>HEAD<\/p><p>TABS<\/p>BODY<\/main>/);
  });
});

describe("derived state colours (R1-D-480; IPB-07-32)", () => {
  it("every product in every theme meets the floors on the tint, hover and pressed colours", () => {
    for (const p of PRODUCTS)
      for (const t of THEMES) expect(contrastFailures(buildTheme(p, t)), `${p} ${t}`).toEqual([]);
  });

  it("a tenant's primary recomputes them, still within the floors, in four themes", () => {
    for (const primary of ["#0F766E", "#7C3AED", "#B45309", "#1E3A8A", "#DB2777"])
      for (const t of THEMES) {
        const set = buildTheme("FBX", t, { primary });
        expect(contrastFailures(set), `${primary} ${t}`).toEqual([]);
        expect(
          contrastRatio(set.colours.focus, set.colours["primary-tint"]),
        ).toBeGreaterThanOrEqual(3);
      }
  });

  it("tints in the light and dark themes and leaves high contrast on the surface", () => {
    const light = buildTheme("FBX", "light").colours;
    expect(light["primary-tint"]).not.toBe(light.surface);
    expect(light.hover).not.toBe(light.surface);
    for (const t of ["hc_light", "hc_dark"] as const) {
      const c = buildTheme("FBX", t).colours;
      expect([c["primary-tint"], c.hover, c.pressed]).toEqual([c.surface, c.surface, c.surface]);
    }
  });

  it("emits them as custom properties in each token stylesheet", () => {
    const css = themeCss("OH");
    for (const k of ["--color-primary-tint:", "--color-hover:", "--color-pressed:"])
      expect(css).toContain(k);
  });
});

describe("the style is opt-in (R1-D-480)", () => {
  const rules = WORKBENCH_CSS.replace(/\/\*[^]*?\*\//g, "")
    .split("}")
    .map((r) => r.trim())
    .filter((r) => r.includes("{"));

  it('scopes every rule under data-ibx-style="workbench"', () => {
    for (const r of rules) {
      const selector = r
        .slice(0, r.lastIndexOf("{"))
        .replace(/^@media[^{]*\{/, "")
        .trim();
      for (const part of selector.split(/,(?![^(]*\))/))
        expect(part.trim(), r).toMatch(/^(:root)?\[data-ibx-style="workbench"\]/);
    }
  });

  it("uses tokens for every colour: no hex, rgb() or named colour", () => {
    expect(WORKBENCH_CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(WORKBENCH_CSS).not.toMatch(/\brgba?\(|\bhsla?\(/);
    expect(WORKBENCH_CSS).not.toMatch(/:\s*(white|black|red|blue|gray|grey)\b/);
  });

  it("leaves the default stylesheet without workbench rules", () => {
    expect(COMPONENT_CSS).not.toContain("data-ibx-style");
    expect(COMPONENT_CSS).not.toContain("--color-primary-tint");
  });

  it("uses the duration tokens for motion, so reduced motion stops it (IPB-06-34)", () => {
    for (const m of WORKBENCH_CSS.matchAll(/transition:([^;]+);/g))
      expect(m[1]).toContain("var(--duration-");
  });
});

describe("the compact top bar (R1-D-530)", () => {
  const search = <TopSearch action="/search" />;
  const date = <BusinessDateChip date="2026-11-30" display="30-11-2026" />;
  const create = (
    <CreateMenu sections={[{ id: "n", items: [{ id: "a", label: "Application", href: "/a" }] }]} />
  );

  it("leaves the full bar as it was when compact is not set", () => {
    const html = renderToStaticMarkup(
      <Header search={search} businessDate={date} create={create} />,
    );
    expect(html).not.toContain("ibx-header--compact");
    expect(html).not.toContain("ibx-searchbutton");
    expect(html).not.toContain("popover");
    expect(html).not.toContain("ibx-header__wide");
  });

  it("adds a search button that opens the search as a popover sheet, and marks what the drawer carries", () => {
    const html = renderToStaticMarkup(
      <Header
        compact
        search={search}
        businessDate={date}
        create={create}
        utilities={<IconButton label="Help" icon="?" href="/help" />}
        narrowUtilities={<IconButton label="Work inbox" icon="i" href="/inbox" badge={3} />}
      />,
    );
    expect(html).toContain('class="ibx-header ibx-header--compact"');
    expect(html).toMatch(
      /<button type="button" class="ibx-iconbutton ibx-searchbutton" popovertarget="ibx-search-sheet">/i,
    );
    expect(html).toContain('<span class="ibx-visually-hidden">Search</span></button>');
    expect(html).toMatch(/<div class="ibx-header__search" id="ibx-search-sheet" popover="auto">/);
    expect(html.match(/ibx-header__wide/g)).toHaveLength(2);
    expect(html).toContain("ibx-header__utilities ibx-header__utilities--wide");
    expect(html).toContain("ibx-header__utilities ibx-header__utilities--narrow");
    // The search button comes first in the end group, before the utilities and the account.
    expect(html.indexOf("ibx-searchbutton")).toBeLessThan(html.indexOf("ibx-header__utilities"));
  });

  it("has no search button without a search, and one utilities group without narrowUtilities", () => {
    const html = renderToStaticMarkup(
      <Header compact utilities={<IconButton label="Help" icon="?" href="/help" />} />,
    );
    expect(html).not.toContain("ibx-searchbutton");
    expect(html).toContain('<div class="ibx-header__utilities">');
  });

  it("puts menuExtras in a named region at the top of the drawer, and only with a drawer", () => {
    const html = renderToStaticMarkup(
      <AppShell
        header={<Header compact />}
        footer={<footer />}
        sidebar={<nav aria-label="Main">x</nav>}
        sidebarDrawer
        menuExtras={date}
      >
        body
      </AppShell>,
    );
    expect(html).toMatch(
      /id="ibx-sidebar" popover="auto"><section class="ibx-shell__menuextras" aria-label="Menu">/,
    );
    expect(() =>
      renderToStaticMarkup(
        <AppShell header={<Header />} footer={<footer />} menuExtras={date}>
          body
        </AppShell>,
      ),
    ).toThrow(/menuExtras needs a sidebar with sidebarDrawer/);
  });

  it("styles the compact bar below 48rem only, and hides the drawer copy from 48rem", () => {
    const narrow = COMPONENT_CSS.slice(COMPONENT_CSS.indexOf("The compact top bar (R1-D-530)"));
    expect(narrow).toContain(
      ".ibx-searchbutton, .ibx-header__utilities--narrow, .ibx-shell__menuextras { display: none; }",
    );
    expect(narrow).toMatch(
      /@media \(max-width: 48rem\) \{\s+\.ibx-header--compact \{[^}]*min-height: 3\.5rem/,
    );
    expect(narrow).toContain(
      "body:has(.ibx-shell__menuextras) .ibx-header--compact .ibx-header__wide { display: none; }",
    );
  });
});
