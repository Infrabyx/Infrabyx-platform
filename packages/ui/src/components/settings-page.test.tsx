// The generated settings page (PR-FBX-15 part (5), plan §6.1; R1-D-514), server-rendered, and its
// rules in `settings-core.ts`. Browser checks (axe in four themes, search as you type, the cards'
// whole-box links, 390 px) are in `__tests__/settings.browser.test.ts`.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { messages } from "../i18n/messages.js";
import { DRAFT_TRANSLATIONS } from "../i18n/drafts.js";
import {
  filterSettingsLines,
  matchesSettingsQuery,
  needsAction,
  settingsFilterCounts,
  settingsFilterFrom,
  settingsQuery,
  settingsSectionStatus,
  type SettingsLine,
  type SettingsSection,
} from "./settings-core.js";
import {
  SettingsAttentionBlock,
  SettingsCustomise,
  SettingsFilterChips,
  SettingsHome,
  SettingsLineRow,
  SettingsSectionCards,
  SettingsSectionView,
} from "./settings-page.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

const line = (key: string, extra: Partial<SettingsLine> = {}): SettingsLine => ({
  key,
  label: `Label ${key}`,
  href: `/settings/k/${key}`,
  kind: "commercial",
  value: "12",
  ...extra,
});

const sections: SettingsSection[] = [
  {
    id: "loans",
    title: "Loans",
    href: "/settings/loans",
    lines: [
      line("loan.max_tenor", { help: "The longest tenor offered", effectiveFrom: "01-12-2026" }),
      line("loan.penal_rate", {
        kind: "regulatory",
        citation: "Penal charges direction, para 4",
        pending: { effectiveFrom: "01-01-2027" },
        action: { kind: "approve", href: "/settings/v/9" },
      }),
    ],
  },
  {
    id: "collections",
    title: "Collections",
    href: "/settings/collections",
    lines: [line("collect.grace_days", { scheduled: { effectiveFrom: "05-01-2027" } })],
  },
  {
    id: "brand",
    title: "Brand",
    href: "/settings/brand",
    lines: [line("brand.sender", { setupIncomplete: true, kind: "fixed" })],
  },
  { id: "misc", title: "Other", href: "/settings/misc", lines: [line("misc.x")] },
];

const hrefs = {
  all: "/s",
  action: "/s?filter=action",
  pending: "/s?filter=pending",
  scheduled: "/s?filter=scheduled",
  regulatory: "/s?filter=regulatory",
  recent: "/s?filter=recent",
};

describe("settings-core (plan §6.1)", () => {
  it("gives a section the first status that applies: pending, scheduled, setup, up to date", () => {
    expect(sections.map((s) => settingsSectionStatus(s.lines))).toEqual([
      "pending",
      "scheduled",
      "setup",
      "ok",
    ]);
    expect(
      settingsSectionStatus([
        line("a", { setupIncomplete: true }),
        line("b", { scheduled: { effectiveFrom: "x" } }),
      ]),
    ).toBe("scheduled");
  });

  it("needs action: a change the caller may approve, or a required key not set", () => {
    expect(needsAction(line("a", { action: { kind: "approve", href: "/" } }))).toBe(true);
    expect(needsAction(line("a", { setupIncomplete: true }))).toBe(true);
    expect(needsAction(line("a", { action: { kind: "propose", href: "/" } }))).toBe(false);
    expect(needsAction(line("a", { action: { kind: "withdraw", href: "/" } }))).toBe(false);
  });

  it("searches key, label and help text by every word, case and spaces folded", () => {
    const l = line("loan.max_tenor", { help: "The longest tenor offered" });
    expect(matchesSettingsQuery(l, "  LONGEST   tenor ")).toBe(true);
    expect(matchesSettingsQuery(l, "max_tenor")).toBe(true);
    expect(matchesSettingsQuery(l, "tenor penal")).toBe(false);
    expect(matchesSettingsQuery(l, "")).toBe(true);
    expect(settingsQuery("x".repeat(300))).toHaveLength(200);
    expect(settingsQuery(undefined)).toBe("");
  });

  it("filters and counts, and reads only the five filters from a query string", () => {
    const all = sections.flatMap((s) => s.lines);
    expect(filterSettingsLines(all, "action").map((l) => l.key)).toEqual([
      "loan.penal_rate",
      "brand.sender",
    ]);
    expect(filterSettingsLines(all, "regulatory", "penal").map((l) => l.key)).toEqual([
      "loan.penal_rate",
    ]);
    expect(filterSettingsLines(all, undefined, "nothing")).toEqual([]);
    expect(settingsFilterCounts(all)).toEqual({
      action: 2,
      pending: 1,
      scheduled: 1,
      regulatory: 1,
      recent: 0,
    });
    expect(settingsFilterFrom("pending")).toBe("pending");
    expect(settingsFilterFrom("constructor")).toBeUndefined();
    expect(settingsFilterFrom(null)).toBeUndefined();
  });
});

describe("SettingsAttentionBlock", () => {
  const zero = { count: 0, href: "/x" };
  it("is absent when all four are zero", () => {
    expect(
      html(
        <SettingsAttentionBlock
          pending={zero}
          drafts={zero}
          scheduled={zero}
          setup={zero}
          withinDays={7}
        />,
      ),
    ).toBe("");
  });

  it("lists only the lines with a count, each a whole-row link with its count", () => {
    const out = html(
      <SettingsAttentionBlock
        pending={{ count: 3, href: "/s?filter=action" }}
        drafts={zero}
        scheduled={{ count: 1, href: "/s?filter=scheduled" }}
        setup={zero}
        withinDays={7}
      />,
    );
    expect(out).toContain("<h2");
    expect(out).toContain("Needs your attention");
    expect(out).toContain('href="/s?filter=action"');
    expect(out).toContain("Awaiting your approval");
    expect(out).toContain("Taking effect in the next 7 days");
    expect(out).not.toContain("Your drafts");
    expect(out).toContain('<span class="ibx-settings-attention__count">3</span>');
  });
});

describe("SettingsSectionCards", () => {
  it("makes each section a whole-box card with its status chip, word beside the colour", () => {
    const out = html(<SettingsSectionCards sections={sections} />);
    expect(out.match(/class="ibx-block__link"/g)).toHaveLength(4);
    expect(out).toContain('href="/settings/loans"');
    expect(out).toContain('ibx-chip--warning"><span class="ibx-chip__icon" aria-hidden="true">');
    for (const w of ["Pending", "Scheduled", "Setup incomplete", "Up to date"])
      expect(out).toContain(w);
    expect(out).toContain("2 settings");
    expect(out).toContain("1 setting<");
    expect(out).not.toContain("Pinned");
    expect(out).not.toContain("<details");
  });

  it("arranges by the saved choices: pinned first, hidden folded away", () => {
    const out = html(
      <SettingsSectionCards
        sections={sections}
        arrangement={{ pinned: ["misc"], hidden: ["brand"], order: ["collections"] }}
      />,
    );
    const at = (s: string) => out.indexOf(s);
    expect(at("Pinned")).toBeLessThan(at("/settings/misc"));
    expect(at("/settings/misc")).toBeLessThan(at("/settings/collections"));
    expect(at("/settings/collections")).toBeLessThan(at("/settings/loans"));
    expect(out).toContain("<details");
    expect(out).toContain("Hidden sections (1)");
    expect(at("Hidden sections (1)")).toBeLessThan(at("/settings/brand"));
  });
});

describe("SettingsLineRow", () => {
  it("shows the class with its citation, the value, the date, the status and the step", () => {
    const out = html(<SettingsLineRow line={sections[0]!.lines[1]!} />);
    expect(out).toContain("Regulatory floor");
    expect(out).toContain("Penal charges direction, para 4");
    expect(out).toContain("Pending check, from 01-01-2027");
    expect(out).toContain('href="/settings/v/9"');
    expect(out).toContain("Review and approve");
    expect(out).toContain('<span class="ibx-visually-hidden">: Label loan.penal_rate</span>');
    expect(out).toContain('<code class="ibx-setting__key">loan.penal_rate</code>');
  });

  it("gives a fixed setting no step, and says when a required key is not set", () => {
    const out = html(
      <SettingsLineRow
        line={line("brand.sender", {
          kind: "fixed",
          setupIncomplete: true,
          action: { kind: "propose", href: "/p" },
        })}
      />,
    );
    expect(out).toContain("Fixed");
    expect(out).toContain("Not set yet");
    expect(out).not.toContain('href="/p"');
  });
});

describe("SettingsFilterChips", () => {
  it("links each filter with its count and marks the current one", () => {
    const out = html(
      <SettingsFilterChips lines={sections[0]!.lines} current="pending" hrefs={hrefs} />,
    );
    expect(out).toContain('role="group" aria-label="Show settings"');
    expect(out.match(/<a /g)).toHaveLength(6);
    expect(out).toContain(
      '<a class="ibx-segmented__item ibx-settings-filter" href="/s?filter=pending" aria-current="true">Pending',
    );
    expect(out).toContain('href="/s">All<span class="ibx-settings-filter__count">2</span>');
    expect(out).toContain("Changed in 30 days");
  });
});

describe("SettingsCustomise", () => {
  it("posts one intent per button, each named with its section", () => {
    const out = html(
      <SettingsCustomise
        sections={sections}
        arrangement={{ pinned: ["loans"], hidden: ["misc"] }}
        action="/settings/customise"
        csrf={{ name: "csrf", value: "tok" }}
      />,
    );
    expect(out).toContain('action="/settings/customise" method="post"');
    expect(out).toContain('<input type="hidden" name="csrf" value="tok"/>');
    expect(out).toContain('value="unpin:loans" name="intent"');
    expect(out).toContain('value="pin:collections" name="intent"');
    expect(out).toContain('value="show:misc" name="intent"');
    expect(out).not.toContain('value="pin:misc"');
    expect(out).not.toContain('value="up:loans"');
    expect(out).not.toContain('value="down:misc"');
    expect(out).toContain('value="reset" name="intent"');
    expect(out).toContain('<span class="ibx-visually-hidden">: Collections</span>');
  });
});

describe("SettingsHome and SettingsSectionView", () => {
  it("home: search first, results hidden until a search, then the home parts", () => {
    const out = html(<SettingsHome sections={sections} searchAction="/settings" />);
    expect(out).toMatch(
      /^<div class="ibx-settings" id="settings-home"><form class="ibx-settings-search"/,
    );
    expect(out).toContain('action="/settings" method="get"');
    expect(out).toContain('role="search"');
    expect(out).toContain('<div data-ibx-show-on-search="" hidden="">');
    expect(out).toContain('data-ibx-hide-on-search=""');
    expect(out).toContain('data-ibx-search="loan.max_tenor label loan.max_tenor the longest');
    expect(out).not.toContain("Customise this page");
  });

  it("home sent with q: the matches shown, the home parts hidden, without script", () => {
    const out = html(
      <SettingsHome
        sections={sections}
        searchAction="/settings"
        query="grace"
        customise={{ action: "/c" }}
      />,
    );
    expect(out).toContain('<div data-ibx-show-on-search="">');
    expect(out).toMatch(/data-ibx-hide-on-search="" hidden=""/);
    expect(out).toMatch(/data-ibx-search="collect\.grace_days[^"]*">/);
    expect(out).toMatch(/data-ibx-search="loan\.max_tenor[^"]*" hidden="">/);
    expect(out).toContain('value="grace"');
  });

  it("home sent with a q nothing matches says so", () => {
    const out = html(<SettingsHome sections={sections} searchAction="/s" query="zzz" />);
    expect(out).toContain("No settings match. Try another word.");
  });

  it("a section: chips over its rows, the filter applied", () => {
    const out = html(
      <SettingsSectionView
        section={sections[0]!}
        filter="action"
        searchAction="/settings/loans"
        filterHrefs={hrefs}
      />,
    );
    expect(out).toContain('aria-current="true">Needs action');
    expect(out).toContain("loan.penal_rate");
    expect(out).not.toContain(">loan.max_tenor<");
  });

  it("a filter that leaves nothing says so", () => {
    const out = html(
      <SettingsSectionView
        section={sections[3]!}
        filter="pending"
        searchAction="/s"
        filterHrefs={hrefs}
      />,
    );
    expect(out).toContain("No results match these filters.");
  });
});

describe("the strings", () => {
  it("are in English and Hindi, the Hindi listed as drafts", () => {
    const hi = messages("hi-IN");
    const keys = [
      "ui.setting.fixed",
      "ui.settings.attention",
      "ui.settings.customise",
      "ui.settings.filter.recent",
      "ui.settings.status.ok",
    ];
    for (const k of keys) {
      expect(messages("en-IN").t(k)).not.toBe(k);
      expect(hi.t(k)).not.toBe(messages("en-IN").t(k));
      expect(DRAFT_TRANSLATIONS["hi-IN"]).toContain(k);
    }
  });
});
