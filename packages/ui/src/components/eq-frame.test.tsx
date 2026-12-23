// PR-EQ-036, 037, 038, 042 and 048: the markup of the frame, forms, settings and navigation parts.
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AppShell,
  Button,
  ConfirmDialog,
  confirmWordMatches,
  GroupedNav,
  ModuleSwitcher,
  OptionCardGroup,
  PageTabs,
  SettingsAttentionBlock,
  SettingsCustomise,
  SettingsCustomisePage,
  SettingsHome,
  SidebarNav,
  StatusChip,
  SwitchField,
  SwitchForm,
  TabBar,
  textScaleAttribute,
  textScaleFrom,
  TopBarPanel,
} from "../index.js";
import { BulkActionBar } from "../table/index.js";

const tree = [
  { id: "home", label: "Home", href: "/", current: true },
  { id: "site", label: "Public website", href: "https://www.example.org/", newTab: true },
];

describe("an entry for another website (PR-EQ-048)", () => {
  it.each([
    ["SidebarNav", <SidebarNav key="a" tree={tree} />],
    ["GroupedNav", <GroupedNav key="b" tree={tree} />],
    ["ModuleSwitcher", <ModuleSwitcher key="c" tree={tree} />],
  ])("%s opens it in a new tab and says so", (_n, el) => {
    const out = html(el);
    expect(out.match(/target="_blank" rel="noopener"/g)).toHaveLength(1);
    expect(out).toMatch(/Public website.*\(opens in a new tab\)/);
    expect(out).toContain('aria-hidden="true">\u2197<');
  });

  it("leaves other entries as they were", () => {
    const pages = [
      { id: "a", label: "A", href: "/a", current: true },
      { id: "b", label: "B", href: "/b" },
    ];
    const out = html(<PageTabs tree={[{ id: "m", label: "M", href: "/m", pages }]} />);
    expect(out).toContain('href="/b">B</a>');
    expect(out).not.toContain("_blank");
  });
});

describe("switches (PR-EQ-048)", () => {
  it("SwitchField is a native checkbox with the switch role and both state words", () => {
    const out = html(<SwitchField id="s" label="Hints" helpKey="h.s" checked hint="Short help" />);
    expect(out).toContain('type="checkbox" role="switch"');
    expect(out).toContain('checked=""');
    expect(out).toContain('aria-describedby="s-hint"');
    expect(out).toContain('<span class="ibx-switch__on">On</span>');
    expect(out).toContain('<span class="ibx-switch__off">Off</span>');
  });

  it("SwitchForm posts the other state", () => {
    const form = (on: boolean) =>
      html(
        <SwitchForm
          action="/mode"
          name="simple"
          label="Simple view"
          on={on}
          csrf={{ name: "_c", value: "t" }}
        />,
      );
    expect(form(true)).toMatch(/aria-checked="true" value="off" name="simple"/);
    expect(form(false)).toMatch(/aria-checked="false" value="on" name="simple"/);
    expect(form(true)).toContain('type="hidden" name="_c" value="t"');
  });
});

describe("the frame (PR-EQ-036)", () => {
  it("a top-bar panel holds rows that open and rows that post, with chips", () => {
    const out = html(
      <TopBarPanel
        id="places"
        label="Places"
        text="North desk"
        action="/switch"
        csrf={{ name: "_c", value: "t" }}
        rows={[
          { id: "a", title: "North desk", post: { name: "place", value: "a" }, selected: true },
          {
            id: "b",
            title: "South desk",
            href: "/b",
            chip: <StatusChip tone="warning">2 waiting</StatusChip>,
          },
        ]}
      />,
    );
    expect(out).toContain('<form id="places-form" action="/switch" method="post">');
    expect(out).toContain('type="submit" value="a" form="places-form" name="place"');
    expect(out).toContain('href="/b"');
    expect(out).toContain("2 waiting");
    expect(out).toContain('<span class="ibx-visually-hidden">Places: </span>');
  });

  it("a posting row without the panel's action is refused", () => {
    const rows = [{ id: "a", title: "A", post: { name: "x", value: "1" } }];
    expect(() => html(<TopBarPanel id="p" label="P" icon="x" rows={rows} />)).toThrow(/action/);
    expect(() => html(<TopBarPanel id="p" label="P" rows={[]} />)).toThrow(/icon or a text/);
  });

  it("the tab bar's More opens the drawer and counts towards the five", () => {
    const items = [1, 2, 3, 4].map((n) => ({ label: `T${n}`, href: `/${n}` }));
    const out = html(<TabBar items={items} more={{ skipTarget: true }} />);
    expect(out).toMatch(/<button type="button" id="sidebar-menu"[^>]*popoverTarget="ibx-sidebar"/i);
    expect(out).toContain(">More</span>");
    expect(() =>
      html(<TabBar items={[...items, { label: "T5", href: "/5" }]} more={{}} />),
    ).toThrow(/at most 5/);
  });

  it("the drawer may come from the bottom", () => {
    const shell = (from?: "bottom") =>
      html(
        <AppShell
          header={null}
          footer={null}
          sidebar="s"
          sidebarDrawer
          {...(from ? { drawerFrom: from } : {})}
        >
          x
        </AppShell>,
      );
    expect(shell("bottom")).toContain("ibx-shell__side--drawer ibx-shell__side--bottom");
    expect(shell()).not.toContain("--bottom");
  });
});

describe("text size, buttons and pictures (PR-EQ-037)", () => {
  it("accepts only the sizes offered", () => {
    expect(["150", 150, "200"].map(textScaleFrom)).toEqual([150, 150, 200]);
    expect(["", "150%", "1e2", "999", 130, null, undefined].map(textScaleFrom)).toEqual(
      Array(7).fill(100),
    );
    expect(textScaleAttribute(150)).toEqual({ "data-text-scale": "150" });
    expect(textScaleAttribute(100)).toEqual({});
  });

  it("Button names a form outside itself, and not while it is off", () => {
    expect(html(<Button type="submit" form="f1" children="Save" />)).toContain('form="f1"');
    expect(
      html(<Button type="submit" form="f1" disabledReason="Not now" children="Save" />),
    ).not.toContain("form=");
  });

  it("an option's picture is decorative and above its text", () => {
    const out = html(
      <OptionCardGroup
        legend="Layout"
        name="layout"
        options={[
          { value: "a", label: "Wide", picture: <img src="/a.png" alt="" /> },
          { value: "b", label: "Plain" },
        ]}
      />,
    );
    expect(out.match(/ibx-option--picture/g)).toHaveLength(1);
    expect(out).toContain('<span class="ibx-option__picture" aria-hidden="true"><img');
  });
});

describe("the settings home (PR-EQ-038)", () => {
  const sections = [
    { id: "a", title: "Money", href: "/a", icon: <svg />, state: "2 changes wait", lines: [] },
    { id: "b", title: "People", href: "/b", lines: [] },
  ];

  it("cards carry the section's icon and its state in words", () => {
    const out = html(
      <SettingsHome sections={sections} searchAction="/s" customise={{ href: "/s/customise" }} />,
    );
    expect(out).toContain('<span class="ibx-block__icon" aria-hidden="true"><svg></svg></span>');
    expect(out).toContain("2 changes wait");
    expect(out).toContain("Up to date");
    expect(out).toContain('href="/s/customise"');
    expect(out).not.toContain("<details");
  });

  it("the customise page has its own heading, icons and the same intents as the fold", () => {
    const intents = (s: string) => s.match(/value="[a-z]+:[ab]"/g);
    const p = { sections, action: "/s/c", arrangement: { pinned: ["b"], order: [], hidden: [] } };
    const page = html(<SettingsCustomisePage {...p} backHref="/s" />);
    expect(page).toContain("<h1>Customise this page</h1>");
    expect(page).toContain("ibx-button__icon");
    expect(page).toContain('href="/s"');
    expect(intents(page)).toEqual(intents(html(<SettingsCustomise {...p} />)));
    expect(intents(page)!.length).toBeGreaterThan(4);
  });

  it("the attention block names who must act, and is absent when nothing waits", () => {
    const out = html(
      <SettingsAttentionBlock
        items={[
          {
            id: "x",
            title: "No limit is set",
            note: "Needed by 31-12-2026",
            who: "You",
            href: "/x",
          },
        ]}
      />,
    );
    expect(out).toContain("To act: You");
    expect(out).toContain("Needed by 31-12-2026");
    expect(html(<SettingsAttentionBlock items={[]} />)).toBe("");
  });
});

describe("confirming and bulk actions (PR-EQ-042)", () => {
  const dialog = (word: string, error?: string) =>
    html(
      <ConfirmDialog
        id="d"
        title="Close?"
        confirmLabel="Close"
        action="/close"
        cancelHref="/"
        destructive
        typeWord={{ word, ...(error ? { error } : {}) }}
        children="It cannot be reopened."
      />,
    );
  const pattern = (out: string) =>
    /pattern="([^"]*)"/.exec(out)![1]!.replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

  it.each(["CLOSE", "a.b", "50% (net)", "x-y/z", "[1]{2}|3", "बंद"])(
    "the browser's own check takes exactly %s",
    (word) => {
      const re = new RegExp(`^(?:${pattern(dialog(word))})$`, "v");
      expect(re.test(word)).toBe(true);
      expect(re.test(` ${word} `)).toBe(true);
      expect(re.test(`${word}x`)).toBe(false);
      expect(re.test("axb")).toBe(false);
      expect(confirmWordMatches(word, ` ${word} `)).toBe(true);
    },
  );

  it("the server's check refuses anything else", () => {
    for (const bad of ["close", "CLOSE it", "", undefined, null, ["CLOSE"]])
      expect(confirmWordMatches("CLOSE", bad)).toBe(false);
    expect(confirmWordMatches("", "")).toBe(false);
    expect(() => dialog(" ")).toThrow(/needs a word/);
  });

  it("shows the server's refusal beside the field", () => {
    const out = dialog("CLOSE", "Type CLOSE.");
    expect(out).toContain('aria-invalid="true" aria-describedby="d-word-error"');
  });

  it("each bulk action reads its consequence and why it is off", () => {
    const out = html(
      <BulkActionBar
        formId="f"
        action="/bulk"
        actions={[
          { value: "close", label: "Close", consequence: "Closes them for everybody." },
          {
            value: "assign",
            label: "Assign",
            consequence: "Changes the owner.",
            disabledReason: "You may not assign.",
          },
        ]}
      />,
    );
    expect(out).toContain('value="close" aria-describedby="f-intent-close-about" name="intent"');
    expect(out).toMatch(/aria-disabled="true" aria-describedby="f-intent-assign-about [^"]+"/);
    expect(out).not.toContain('value="assign"');
    expect(out).toContain("You may not assign.");
  });
});
