// Navigation variants over one tree (PR-FBX-976): the filter and the seven-item ceiling that counts
// groups (IPB-07-05, `IPB-UX-002`), the server-rendered sidebar, page tabs and grouped sections with
// their hint lines, the module switcher's first render and its menu-button keys (WAI-ARIA APG), and
// the tooltip's timing and dismissal (WCAG 2.2 SC 1.4.13). Browser checks run on the gallery.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AppShell,
  assertNavTree,
  currentNavModule,
  filterNavTree,
  GroupedNav,
  Header,
  MAX_SIMPLE_NAV,
  MENU_CLOSED,
  menuButtonKey,
  menuKey,
  messages,
  ModuleSwitcher,
  PageTabs,
  pageSections,
  SidebarNav,
  Tooltip,
  TOOLTIP_IDLE,
  tooltipStep,
  topLevelCount,
  type NavGroup,
  type NavModule,
  type NavTree,
  type TooltipEvent,
  type TooltipState,
} from "../index.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

const TREE: NavTree = [
  {
    id: "lending",
    label: "Lending",
    hint: "Applications to closure",
    modules: [
      {
        id: "origination",
        label: "Origination",
        href: "/origination",
        hint: "New applications",
        pages: [
          { id: "orig-queue", label: "Queue", href: "/origination", current: true },
          { id: "orig-review", label: "Review", href: "/origination/review", hint: "Checker" },
        ],
      },
      { id: "servicing", label: "Servicing", href: "/servicing" },
    ],
  },
  {
    id: "risk",
    label: "Risk",
    modules: [
      { id: "collections", label: "Collections", href: "/collections" },
      { id: "reports", label: "Reports", href: "/reports" },
    ],
  },
  { id: "inbox", label: "Inbox", href: "/inbox", hint: "Tasks and approvals" },
];

const many = (n: number, grouped: boolean): NavTree =>
  Array.from({ length: n }, (_, i) =>
    grouped
      ? ({
          id: `g${i}`,
          label: `Group ${i}`,
          modules: [
            { id: `g${i}a`, label: "A", href: `/g${i}/a` },
            { id: `g${i}b`, label: "B", href: `/g${i}/b` },
          ],
        } satisfies NavGroup)
      : ({ id: `m${i}`, label: `Module ${i}`, href: `/m${i}` } satisfies NavModule),
  );

describe("PR-FBX-976: one filtered tree and the ceiling (IPB-07-05, IPB-UX-002)", () => {
  it("counts each group once however many modules it holds", () => {
    expect(topLevelCount(TREE)).toBe(3);
    expect(() => assertNavTree(many(7, true))).not.toThrow();
    expect(() => assertNavTree(many(8, true))).toThrow(
      expect.objectContaining({ code: "IPB-UX-002" }),
    );
    expect(() => assertNavTree(many(8, false))).toThrow(
      expect.objectContaining({ code: "IPB-UX-002" }),
    );
    expect(() => assertNavTree(many(5, false), MAX_SIMPLE_NAV)).toThrow(
      expect.objectContaining({ code: "IPB-UX-002" }),
    );
  });

  it("refuses repeated ids and ids that cannot name an element", () => {
    expect(() =>
      assertNavTree([
        { id: "a", label: "A", href: "/a" },
        { id: "a", label: "B", href: "/b" },
      ]),
    ).toThrow(/used twice/);
    expect(() => assertNavTree([{ id: "a b", label: "A", href: "/a" }])).toThrow(
      /plain identifier/,
    );
  });

  it("filters for the person and drops what the filter empties", () => {
    const hidden = new Set(["servicing", "orig-queue", "orig-review", "collections", "reports"]);
    const out = filterNavTree(TREE, (n) => !hidden.has(n.id));
    // Origination lost every page, Lending lost every module, Risk lost every module.
    expect(out.map((e) => e.id)).toEqual(["inbox"]);
    const noRisk = filterNavTree(TREE, (n) => n.id !== "risk");
    expect(noRisk.map((e) => e.id)).toEqual(["lending", "inbox"]);
    // The ceiling applies after filtering: eight entries for one role, seven for another.
    const tree8 = many(8, false);
    expect(() => assertNavTree(filterNavTree(tree8, (n) => n.id !== "m7"))).not.toThrow();
  });

  it("finds the module that holds the current page", () => {
    const at = currentNavModule(TREE);
    expect(at?.module.id).toBe("origination");
    expect(at?.group?.id).toBe("lending");
  });
});

describe("PR-FBX-976: sidebar, page tabs and grouped sections", () => {
  it("renders the sidebar with group labels, hints linked by aria-describedby and aria-current", () => {
    const out = html(<SidebarNav tree={TREE} />);
    expect(out).toContain('<nav id="navigation" class="ibx-sidenav" aria-label="Main">');
    expect(out).toContain(
      '<ul class="ibx-sidenav__list" aria-labelledby="navigation-lending-label" aria-describedby="navigation-lending-hint">',
    );
    expect(out).toContain(
      'href="/origination" aria-current="true" aria-describedby="navigation-origination-hint">Origination</a>',
    );
    expect(out).toContain(
      '<span class="ibx-nav-hint" id="navigation-origination-hint">New applications</span>',
    );
    expect(out).toContain('href="/inbox" aria-describedby="navigation-inbox-hint">Inbox</a>');
    // A group without a hint has no dangling reference.
    expect(out).toContain('<ul class="ibx-sidenav__list" aria-labelledby="navigation-risk-label">');
    expect(count(out, /aria-describedby="([^"]+)"/g)).toBe(count(out, /class="ibx-nav-hint" id=/g));
  });

  it("shows the current module's pages as link tabs, not an ARIA tab list", () => {
    const out = html(<PageTabs tree={TREE} />);
    expect(out).toContain('aria-label="Pages in Origination"');
    expect(out).toContain('href="/origination" aria-current="page">Queue</a>');
    expect(out).toContain(
      'href="/origination/review" aria-describedby="page-tabs-orig-review-hint">Review</a>',
    );
    expect(out).not.toContain('role="tab');
    expect(html(<PageTabs tree={[{ id: "x", label: "X", href: "/x", current: true }]} />)).toBe("");
  });

  it("keeps page tabs to one line, with the rest under More and the open page in it (PR-LDC-85)", () => {
    const pages = (open: number) =>
      Array.from({ length: 23 }, (_, i) => ({
        ...{ id: `p${i}`, label: `Page ${i}`, href: `/m/${i}`, current: i === open },
        ...(i < 10 ? { section: "Work" } : { section: "Set-up" }),
      }));
    const tabs = (open: number, shown: number) =>
      html(
        <PageTabs
          shown={shown}
          tree={[{ id: "m", label: "M", href: "/m", current: true, pages: pages(open) }]}
        />,
      );
    const line = (out: string) =>
      [...out.split('role="menu"')[0]!.matchAll(/href="\/m\/(\d+)"/g)].map((m) => Number(m[1]));
    const menu = (out: string) => count(out, /role="menuitem"/g);
    const near = tabs(1, 6);
    expect([line(near), menu(near)]).toEqual([[0, 1, 2, 3, 4, 5], 17]);
    const far = tabs(17, 6);
    expect([line(far), menu(far)]).toEqual([[0, 1, 2, 3, 4, 17], 17]);
    expect(count(far, /aria-current="page"/g)).toBe(1);
    // The sections are the headings of the menu; the line has no headings.
    expect(far).toMatch(/ibx-switcher__heading"[^>]*>Work<.*ibx-switcher__heading"[^>]*>Set-up</s);
    expect(far).not.toContain("ibx-pagetabs__heading");
    expect(far).toMatch(/aria-haspopup="menu"[^>]*>More</);
    // Everything fits: no menu. A number that makes no sense still shows the open page.
    expect(tabs(1, 23)).not.toContain("menuitem");
    for (const n of [0, -3, Number.NaN]) expect(line(tabs(17, n))).toEqual([17]);
  });

  it("splits page tabs into labelled sections when pages carry one (PR-FBX-985)", () => {
    const pages = [
      { id: "a", label: "Capital", href: "/r/a", section: "Capital", current: true },
      { id: "b", label: "Ratios", href: "/r/b", section: "Capital" },
      { id: "c", label: "Limits", href: "/r/c", section: "Exposure" },
      { id: "d", label: "Notes", href: "/r/d" },
    ];
    const tree: NavTree = [{ id: "risk", label: "Risk", href: "/r", current: true, pages }];
    const out = html(<PageTabs tree={tree} />);
    expect(out).toContain('class="ibx-pagetabs ibx-pagetabs--sections" aria-label="Pages in Risk"');
    expect(out).toContain(
      '<span class="ibx-pagetabs__heading" id="page-tabs-section-0">Capital</span>',
    );
    expect(out).toContain('<ul class="ibx-pagetabs__list" aria-labelledby="page-tabs-section-1">');
    expect(count(out, /<ul class="ibx-pagetabs__list"/g)).toBe(3);
    // The last run has no section: an unlabelled list, with no dangling reference.
    expect(count(out, /aria-labelledby=/g)).toBe(2);
    expect(out).toContain('href="/r/a" aria-current="page">Capital</a>');
    expect(pageSections(pages)?.map((s) => [s.label, s.pages.length])).toEqual([
      ["Capital", 2],
      ["Exposure", 1],
      [undefined, 1],
    ]);
    // Without sections, one list as before.
    expect(pageSections(TREE.flatMap(() => []))).toBeNull();
    expect(html(<PageTabs tree={TREE} />)).not.toContain("ibx-pagetabs__section");
  });

  it("renders grouped sections that share a name, with the current group open", () => {
    const out = html(<GroupedNav tree={TREE} id="g" label="Modules" />);
    expect(count(out, /<details class="ibx-groupnav__group" name="g-groups"/g)).toBe(2);
    expect(out).toContain('<details class="ibx-groupnav__group" name="g-groups" open="">');
    expect(count(out, / open=""/g)).toBe(1);
    expect(out).toContain('<span class="ibx-nav-hint">Applications to closure</span>');
    expect(out).toContain('href="/inbox" aria-describedby="g-inbox-hint">Inbox</a>');
  });

  it("refuses a tree over the ceiling in every variant", () => {
    for (const C of [SidebarNav, GroupedNav, ModuleSwitcher])
      expect(() => html(<C tree={many(8, true)} />)).toThrow(
        expect.objectContaining({ code: "IPB-UX-002" }),
      );
  });

  it("the brand may carry a second drawing for the dark themes (PR-UDF-148)", () => {
    const brand = { name: "Studio", href: "/", logoSrc: "/l.svg" };
    const one = html(<Header brand={brand} nav={[]} />);
    expect(one.match(/<img /g)).toHaveLength(1);
    expect(one).not.toContain("ibx-header__logo--");
    const two = html(<Header brand={{ ...brand, logoSrcDark: "/d.svg" }} nav={[]} />);
    expect(two).toMatch(/ibx-header__logo--light" src="\/l.svg" alt="Studio"/);
    expect(two).toMatch(/ibx-header__logo--dark" src="\/d.svg" alt="Studio"/);
  });

  it("places the switcher left of search in the header and the sidebar beside main", () => {
    const header = html(
      <Header
        brand={{ name: "Product", href: "/" }}
        switcher={<span id="sw" />}
        search={<span id="search" />}
      />,
    );
    expect(header).not.toContain("<nav");
    // An empty list still gives the skip link its target, as before (the console's header).
    expect(html(<Header brand={{ name: "Studio", href: "/" }} nav={[]} />)).toContain(
      '<nav id="navigation" class="ibx-nav" aria-label="Main">',
    );
    expect(header).toContain(
      '<div class="ibx-header__tools"><span id="sw"></span><span id="search"></span></div>',
    );
    const shell = html(
      <AppShell
        header={<header />}
        footer={<footer />}
        sidebar={<SidebarNav tree={TREE} />}
        tabs={<PageTabs tree={TREE} />}
      >
        <h1>Queue</h1>
      </AppShell>,
    );
    expect(shell).toMatch(
      /<div class="ibx-shell"><div class="ibx-shell__side"><nav id="navigation"[^]*<\/nav><\/div><main id="main" class="ibx-main" tabindex="-1"><nav id="page-tabs"[^]*<h1>Queue<\/h1><\/main><\/div>/,
    );
    expect(count(shell, /id="navigation"/g)).toBe(1);
  });
});

describe("PR-FBX-976: module switcher (WAI-ARIA APG menu button)", () => {
  it("renders a closed menu button named by the current module", () => {
    const out = html(<ModuleSwitcher tree={TREE} t={messages("hi-IN")} />);
    expect(out).toContain(
      'aria-haspopup="menu" aria-expanded="false" aria-controls="module-switcher-menu"',
    );
    expect(out).toContain('<span class="ibx-visually-hidden">मॉड्यूल बदलें: </span>Origination');
    expect(out).toContain(
      'role="menu" aria-labelledby="module-switcher-button" class="ibx-switcher__menu" hidden=""',
    );
    expect(count(out, /role="menuitem" tabindex="-1"/g)).toBe(5);
    expect(out).toContain('<ul role="group" aria-labelledby="module-switcher-lending-label">');
    expect(out).toContain(
      'aria-current="page" aria-describedby="module-switcher-origination-hint">Origination</a>',
    );
  });

  it("opens from the button on the first or last entry", () => {
    expect(menuButtonKey(MENU_CLOSED, "ArrowDown", 5)).toMatchObject({
      state: { open: true, active: 0 },
      focus: "item",
      handled: true,
    });
    expect(menuButtonKey(MENU_CLOSED, "ArrowUp", 5).state).toEqual({ open: true, active: 4 });
    expect(menuButtonKey(MENU_CLOSED, "a", 5).handled).toBe(false);
    expect(menuButtonKey(MENU_CLOSED, "ArrowDown", 0).handled).toBe(false);
  });

  it("moves with arrows (wrapping), Home, End and type-ahead; Escape returns focus; Tab closes", () => {
    const labels = ["Origination", "Servicing", "Collections", "Reports", "Inbox"];
    const open = { open: true, active: 0 };
    expect(menuKey(open, "ArrowUp", labels).state.active).toBe(4);
    expect(menuKey({ open: true, active: 4 }, "ArrowDown", labels).state.active).toBe(0);
    expect(menuKey(open, "End", labels).state.active).toBe(4);
    expect(menuKey({ open: true, active: 3 }, "Home", labels).state.active).toBe(0);
    expect(menuKey(open, "r", labels).state.active).toBe(3);
    expect(menuKey({ open: true, active: 3 }, "c", labels).state.active).toBe(2);
    expect(menuKey(open, "z", labels)).toMatchObject({ state: open, handled: true });
    expect(menuKey(open, "Escape", labels)).toEqual({
      state: MENU_CLOSED,
      focus: "button",
      handled: true,
    });
    expect(menuKey(open, "Tab", labels)).toEqual({ state: MENU_CLOSED, handled: false });
    expect(menuKey(open, " ", labels)).toMatchObject({ activate: true, handled: true });
    expect(menuKey(open, "Enter", labels).handled).toBe(false);
  });
});

describe("PR-FBX-976: tooltip (WCAG 2.2 SC 1.4.13)", () => {
  const run = (events: TooltipEvent[], from: TooltipState = TOOLTIP_IDLE) => {
    const effects: (string | undefined)[] = [];
    let s = from;
    for (const e of events) {
      const r = tooltipStep(s, e);
      effects.push(r.effect);
      s = r.state;
    }
    return { s, effects };
  };

  it("shows only after the delay on hover or focus and stays while either lasts", () => {
    let r = run(["hover-start"]);
    expect(r.effects).toEqual(["schedule"]);
    expect(r.s.visible).toBe(false);
    r = run(["hover-start", "timer"]);
    expect(r.s.visible).toBe(true);
    r = run(["hover-start", "focus", "timer", "hover-end"]);
    expect(r.effects).toEqual(["schedule", undefined, undefined, undefined]);
    expect(r.s.visible).toBe(true);
    r = run(["hover-start", "timer", "hover-end"]);
    expect(r.s.visible).toBe(false);
  });

  it("cancels the timer when the pointer leaves before the delay", () => {
    const r = run(["hover-start", "hover-end", "timer"]);
    expect(r.effects).toEqual(["schedule", "cancel", undefined]);
    expect(r.s.visible).toBe(false);
  });

  it("is dismissed by Escape until hover and focus end, then works again", () => {
    let r = run(["focus", "timer", "escape"]);
    expect(r.s).toMatchObject({ visible: false, dismissed: true });
    r = run(["hover-start", "timer"], r.s);
    expect(r.s.visible).toBe(false);
    r = run(["hover-end", "blur", "focus", "timer"], r.s);
    expect(r.s.visible).toBe(true);
  });

  it("shows on a long press and stays until a tap elsewhere; a short tap does nothing", () => {
    let r = run(["press-start", "press-cancel", "timer"]);
    expect(r.effects).toEqual(["schedule", "cancel", undefined]);
    expect(r.s.visible).toBe(false);
    r = run(["press-start", "timer", "press-cancel"]);
    expect(r.s).toMatchObject({ visible: true, press: "held" });
    r = run(["outside"], r.s);
    expect(r.s.visible).toBe(false);
  });

  it("puts the text in the trigger's description from the first render, hidden until shown", () => {
    const out = html(
      <Tooltip content="Export the filtered rows">
        <button type="button" aria-describedby="other">
          Export
        </button>
      </Tooltip>,
    );
    const id = out.match(/role="tooltip" id="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`aria-describedby="other ${id}"`);
    expect(out).toMatch(/class="ibx-tooltip__bubble" hidden="">Export the filtered rows<\/span>/);
  });

  it("renders a lazy child as `next dev` passes it from a server component (PR-FBX-995 (a))", () => {
    // The shape React's Flight client gives a server-rendered child in development.
    const lazy = {
      $$typeof: Symbol.for("react.lazy"),
      _payload: <button type="button">Export</button>,
      _init: (payload: unknown) => payload,
    } as unknown as ReactElement<{ "aria-describedby"?: string }>;
    const out = html(<Tooltip content="Export the filtered rows">{lazy}</Tooltip>);
    expect(out).toContain('<button type="button">Export</button>');
    expect(out).toMatch(/role="tooltip" id="[^"]+"/);
  });
});
