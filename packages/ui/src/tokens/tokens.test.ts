// @IPB-06-AT-10: every declared pair meets its floor in all four themes, for every product.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMPONENT_CSS } from "../styles.js";
import { WORKBENCH_CSS } from "../workbench.js";
import {
  buildTheme,
  contrastFailures,
  contrastRatio,
  devanagariStack,
  namedColours,
  nearestCompliant,
  onColour,
  PRODUCTS,
  SCALES,
  THEMES,
  themeCss,
  type ProductLook,
} from "./index.js";

describe("@IPB-06-AT-10 four themes meet contrast", () => {
  for (const product of PRODUCTS)
    for (const theme of THEMES)
      it(`${product} ${theme}: text ≥4.5:1 (≥7:1 high contrast), non-text ≥3:1`, () => {
        expect(contrastFailures(buildTheme(product, theme))).toEqual([]);
      });
});

describe("contrast maths", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#767676", "#FFFFFF")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBe(1);
  });

  it("suggests the nearest colour that passes, keeping the hue", () => {
    // @IPB-07-AT-24 example: #FFD54F as a primary on white.
    const fixed = nearestCompliant("#FFD54F", "#FFFFFF", 4.5);
    expect(contrastRatio(fixed, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(fixed).not.toBe("#000000");
    // On-primary for #FFD54F is dark text that meets 4.5:1.
    expect(contrastRatio(onColour("#FFD54F"), "#FFD54F")).toBeGreaterThanOrEqual(4.5);
  });

  it("moves a brand colour only when it fails (the Udofin amber needs dark text)", () => {
    const udf = buildTheme("UDF", "light");
    expect(udf.colours.primary).toBe("#4338CA");
    expect(udf.colours["on-accent"]).not.toBe("#FFFFFF");
    // Navy LawDocs primary is lightened for the dark theme so links stay readable.
    expect(buildTheme("LD", "dark").colours.primary).not.toBe("#0B2545");
  });
});

describe("CSS", () => {
  it("emits every theme, the OS preferences and reduced motion", () => {
    const css = themeCss("GRP");
    for (const t of THEMES) expect(css).toContain(`[data-theme="${t}"]`);
    expect(css).toContain("prefers-color-scheme: dark");
    expect(css).toContain("prefers-contrast: more");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("--color-focus:");
    expect(css).not.toMatch(/https?:\/\//);
  });
});

describe("accents are fill-only (PL5-D-05, OWNER-QUESTIONS #52)", () => {
  it("no component style uses the accent for text, borders, outlines or icon strokes", async () => {
    const { COMPONENT_CSS } = await import("../styles.js");
    const misuse =
      /(?:^|[;{\s])(?:color|border(?:-[a-z]+)*|outline(?:-color)?|stroke|fill|text-decoration-color|caret-color|column-rule-color)\s*:[^;}]*var\(--color-accent\)/m;
    expect(COMPONENT_CSS).not.toMatch(misuse);
  });

  it("keeps a light accent as set and puts text on it at 4.5:1", () => {
    const set = buildTheme("UDF", "light", { accent: "#F59E0B" });
    expect(set.colours.accent).toBe("#F59E0B");
    expect(contrastRatio(set.colours["on-accent"], set.colours.accent)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("PR-FBX-976: density and target tokens (IPB-07-13, IPB-07-22)", () => {
  it("sets 44 px rows by default, 36 px under compact, and 44 px controls on touch", () => {
    const css = themeCss("FBX");
    expect(css).toContain("--row-height: 2.75rem;");
    expect(css).toContain(
      '[data-density="compact"] { --row-height: 2.25rem; --control-min: 2.25rem; }',
    );
    expect(css).toContain(
      '[data-density="comfortable"] { --row-height: 2.75rem; --control-min: 2.75rem; }',
    );
    expect(css).toContain(
      "@media (pointer: coarse) { :root, [data-density] { --control-min: 2.75rem; --target-min: 2.75rem; } }",
    );
  });

  it("spacious enlarges rows, controls and targets, after the touch rule so it holds there too (PR-EQ-032)", () => {
    const css = themeCss("FBX");
    const rule =
      '[data-density="spacious"] { --row-height: 3.5rem; --control-min: 3.25rem; --target-min: 2.75rem; }';
    expect(css).toContain(rule);
    expect(css.indexOf(rule)).toBeGreaterThan(css.indexOf("@media (pointer: coarse)"));
    // The text keeps its size: the rule sets no text token.
    expect(rule).not.toMatch(/--text|font/);
  });

  it("never sets a row, control or target below 24 px", () => {
    for (const d of Object.values(SCALES.density)) {
      expect(d.row).toBeGreaterThanOrEqual(SCALES.target.min);
      expect(d.control).toBeGreaterThanOrEqual(36);
    }
    expect(SCALES.target.min).toBe(24);
    expect(SCALES.target.touch).toBe(44);
  });
});

describe("PR-FBX-977: Devanagari under :lang(hi)", () => {
  it("puts Noto Sans Devanagari after the brand family in the FBX stacks", () => {
    const css = themeCss("FBX");
    expect(css).toContain(':lang(hi) { --font-body: "Inter", "Noto Sans Devanagari", system-ui,');
    expect(css).toMatch(/--font-heading: "Inter", "Noto Sans Devanagari", system-ui,/);
  });

  it("uses the serif face for a serif stack and keeps the rest of the stack", () => {
    expect(devanagariStack('"Source Serif 4", Georgia, "Noto Serif", serif')).toBe(
      '"Source Serif 4", "Noto Serif Devanagari", Georgia, "Noto Serif", serif',
    );
    expect(devanagariStack("system-ui, sans-serif")).toBe(
      'system-ui, "Noto Sans Devanagari", sans-serif',
    );
    for (const p of PRODUCTS) expect(themeCss(p)).toContain(":lang(hi) {");
  });

  it("sets line-height 1.5 on Hindi text, headings included, and keeps code monospace", () => {
    expect(COMPONENT_CSS).toContain(
      ":where(:lang(hi)):not(code, kbd, pre, samp) { font-family: var(--font-body); line-height: 1.5; }",
    );
    expect(COMPONENT_CSS).toContain(
      ":where(:lang(hi)):is(h1, h2, h3, h4) { font-family: var(--font-heading); }",
    );
    // After the heading rule, so Hindi headings take 1.5 rather than 1.25.
    expect(COMPONENT_CSS.indexOf(":where(:lang(hi))")).toBeGreaterThan(
      COMPONENT_CSS.indexOf("line-height: 1.25"),
    );
  });
});

describe("PR-FBX-983: panel, primary-fill and border-control", () => {
  /** FinbyxCl's design handoff (docs/design/handoff/tokens/tokens.css). */
  const HANDOFF = {
    light: ["#1E3A8A", "#FFFFFF", "#0E1C47", "#FFFFFF", "#B6C4E6", "#64748B"],
    dark: ["#3B63CC", "#FFFFFF", "#13224A", "#F1F5FB", "#B6C4E6", "#8492A6"],
    hc_light: ["#172554", "#FFFFFF", "#0E1C47", "#FFFFFF", "#E2E8F0", "#0F172A"],
    hc_dark: ["#BFDBFE", "#000000", "#0B1220", "#FFFFFF", "#E2E8F0", "#E2E8F0"],
  } as const;
  const NAMES = [
    "primary-fill",
    "on-primary-fill",
    "panel",
    "on-panel",
    "on-panel-muted",
    "border-control",
  ] as const;

  for (const theme of THEMES)
    it(`carries the handoff's values for FBX in ${theme}`, () => {
      const c = buildTheme("FBX", theme).colours;
      expect(NAMES.map((n) => c[n])).toEqual([...HANDOFF[theme]]);
      for (const n of NAMES) expect(themeCss("FBX")).toContain(`--color-${n}: ${c[n]};`);
    });

  it("declares a contrast pair for each of them", () => {
    const pairs = buildTheme("FBX", "light").pairs.map((p) => `${p.fg}/${p.bg}/${p.kind}`);
    for (const p of [
      "on-primary-fill/primary-fill/text",
      "primary-fill/surface/ui",
      "on-panel/panel/text",
      "on-panel-muted/panel/text",
      "border-control/bg/ui",
      "border-control/surface/ui",
      "border-control/surface-raised/ui",
    ])
      expect(pairs).toContain(p);
  });

  // Some thousand themes: under a second here, over ten on a busy runner.
  it(
    "derives them for the other products and for any tenant primary, always within the floors",
    { timeout: 120_000 },
    () => {
      const primaries = [
        "#000000",
        "#FFFFFF",
        "#FFD54F",
        "#E11D48",
        "#00FF00",
        "#0000FF",
        "#7F7F7F",
      ];
      for (let h = 0; h < 360; h += 24)
        for (const l of [0.15, 0.35, 0.55, 0.8]) primaries.push(hsl(h, 0.9, l));
      const isNew = (t: string) => (NAMES as readonly string[]).includes(t);
      for (const product of PRODUCTS)
        for (const theme of THEMES)
          for (const primary of primaries) {
            const failed = contrastFailures(buildTheme(product, theme, { primary }));
            expect(
              failed.filter((f) => isNew(f.fg) || isNew(f.bg)),
              `${product} ${primary} ${theme}`,
            ).toEqual([]);
          }
    },
  );

  it("follows a tenant's primary rather than keeping the handoff's blue", () => {
    const own = buildTheme("FBX", "light", { primary: "#9F1239" }).colours;
    expect(own["primary-fill"]).toBe("#9F1239");
    expect(own.panel).not.toBe("#0E1C47");
    expect(own["border-control"]).toBe("#64748B");
  });
});

/** A colour of the given hue (degrees), saturation and lightness. */
function hsl(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * v)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

describe("Equator's own theme and a product's whole token set (PR-EQ-019)", () => {
  const eq = (t: (typeof THEMES)[number]) => buildTheme("EQ", t).colours;
  const setsOf = (p: "EQ" | "OH") =>
    Object.fromEntries(THEMES.map((t) => [t, buildTheme(p, t)])) as Record<
      (typeof THEMES)[number],
      ReturnType<typeof buildTheme>
    >;

  it("carries the owner's colours of 30 November in light and dark", () => {
    expect(eq("light")).toMatchObject({
      primary: "#0000FF",
      "on-primary": "#FFFFFF",
      accent: "#FFA500",
      "on-accent": "#1A1A1A",
      bg: "#FAFAF8",
      surface: "#FFFFFF",
      text: "#1A1A1A",
      "text-muted": "#5C5C5C",
      border: "#DCDCDC",
      "border-strong": "#767676",
      focus: "#0000FF",
      success: "#1A1A1A",
      warning: "#855B00",
      danger: "#B3261E",
      info: "#2F5D8A",
      "chart-4": "#855B00",
    });
    expect(eq("dark")).toMatchObject({
      primary: "#9DAAFF",
      "on-primary": "#0A0A3D",
      accent: "#FFB733",
      "on-accent": "#1A1A1A",
      bg: "#121212",
      surface: "#1C1C1C",
      text: "#EDEDED",
      "text-muted": "#A8A8A8",
      border: "#333333",
      "border-strong": "#8A8A8A",
      focus: "#9DAAFF",
      success: "#EDEDED",
      warning: "#E3B341",
      danger: "#FF8A80",
      info: "#8AB4E8",
      "chart-4": "#E3B341",
    });
  });

  it("mixes its tints from its own colours, as strong as the text on them allows", () => {
    const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    // At most 8% of #9DAAFF in #1C1C1C: a quiet row, not a navy one.
    channels(eq("dark")["primary-tint"]).forEach((c, i) => {
      expect(c).toBeGreaterThan(0x1c);
      expect(c).toBeLessThanOrEqual([0x27, 0x28, 0x2f][i]!);
    });
  });

  it("has no green and no teal in any theme", () => {
    for (const t of THEMES)
      for (const [name, hex] of Object.entries(eq(t))) {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [
          number,
          number,
          number,
        ];
        expect(g > r + 24 && g >= b - 8, `${t} ${name} ${hex}`).toBe(false);
      }
  });

  it("a tenant's own primary still leads: the fixed colours apply to Equator's brand only", () => {
    const own = buildTheme("EQ", "dark", { primary: "#9F1239" });
    expect(own.colours.primary).not.toBe("#9DAAFF");
    expect(contrastFailures(own)).toEqual([]);
  });

  it("border on a surface is decoration; every other product keeps it at 3:1", () => {
    for (const p of PRODUCTS)
      for (const t of THEMES) {
        const set = buildTheme(p, t);
        expect(set.pairs).toContainEqual({ fg: "border", bg: "surface", kind: "decorative" });
        if (p !== "EQ")
          expect(contrastRatio(set.colours.border, set.colours.surface)).toBeGreaterThanOrEqual(3);
      }
  });

  it("a product may give a whole token set: its colours, fonts and shape reach the sheet", () => {
    const sets = setsOf("OH");
    for (const t of THEMES)
      sets[t] = {
        ...sets[t],
        fonts: { ...sets[t].fonts, body: '"Own Sans", sans-serif' },
        shape: { "radius-dialog": "1rem" },
      };
    sets.light = { ...sets.light, colours: { ...sets.light.colours, info: "#123456" } };
    const css = themeCss(sets);
    expect(css).toContain("--color-info: #123456;");
    expect(css).toContain("--radius-dialog: 1rem;");
    expect(css).toContain(
      ':lang(hi) { --font-body: "Own Sans", "Noto Sans Devanagari", sans-serif;',
    );
    expect(themeCss(setsOf("EQ"))).toBe(themeCss("EQ"));
  });

  it("refuses a set below a contrast floor, and a value that is not one", () => {
    const pale = setsOf("OH");
    pale.dark = { ...pale.dark, colours: { ...pale.dark.colours, "text-muted": "#333333" } };
    expect(() => themeCss(pale)).toThrow(/dark: text-muted on surface/);
    const odd = setsOf("OH");
    odd.light = { ...odd.light, shape: { "radius-chip": "1px; } body { display: none" } };
    expect(() => themeCss(odd)).toThrow(/radius-chip/);
    const open = setsOf("OH");
    open.light = { ...open.light, shape: { "radius-chip": "1px /* wider" } };
    expect(() => themeCss(open)).toThrow(/radius-chip/);
    for (const f of ["body", "heading", "mono"] as const) {
      const font = setsOf("OH");
      font.dark = {
        ...font.dark,
        fonts: { ...font.dark.fonts, [f]: "x; } body { display: none" },
      };
      expect(() => themeCss(font)).toThrow(new RegExp(`font-${f}`));
    }
    // A set checks against its own floor, whatever it says of itself.
    const swapped = setsOf("OH");
    swapped.hc_dark = swapped.dark;
    expect(() => themeCss(swapped)).toThrow(/hc_dark: the set given is for dark/);
    const unpaired = { ...pale, dark: { ...pale.dark, pairs: [] } };
    expect(() => themeCss(unpaired)).toThrow(/dark: text-muted on surface/);
    const worse = setsOf("OH");
    worse.light = {
      ...worse.light,
      colours: { ...worse.light.colours, "chart-grid": "red; } body { display: none" },
    };
    expect(() => themeCss(worse)).toThrow(/chart-grid/);
  });

  it("a look may name a typeface for each language, Hindi's in place of Noto (PR-UDF-148)", () => {
    const look: ProductLook = {
      product: "UDF",
      colours: {},
      languageFonts: {
        hi: { body: '"Own Devanagari", sans-serif' },
        ta: { body: '"Own Tamil", sans-serif', heading: '"Own Tamil", sans-serif' },
      },
    };
    const css = themeCss(look);
    expect(css.match(/:lang\(hi\)/g)).toHaveLength(1);
    // Named: used as it is. Not named: the platform's own answer.
    expect(css).toMatch(
      /:lang\(hi\) \{ --font-body: "Own Devanagari", sans-serif; --font-heading: [^}]*Noto/,
    );
    expect(css).toContain(
      ':lang(ta) { --font-body: "Own Tamil", sans-serif; --font-heading: "Own Tamil", sans-serif; }',
    );
    for (const languageFonts of [
      { "hi) { } body": { body: "x" } },
      { hi: { body: "x; } body { display: none" } },
    ])
      expect(() => themeCss({ ...look, languageFonts })).toThrow(/language tag|font-body of hi/);
  });

  it("the shape tokens default to today's values and Equator sets its own", () => {
    const all = COMPONENT_CSS + WORKBENCH_CSS;
    for (const v of [
      "var(--radius-button, var(--radius-md))",
      "var(--radius-chip, var(--radius-sm))",
      "var(--radius-dialog, var(--radius-lg))",
      "var(--shadow-block, var(--shadow-1))",
      "var(--shadow-block-hover, var(--shadow-2))",
      "var(--nav-hover-line, underline)",
      "var(--font-weight-heading, 700)",
      "var(--main-width, 72rem)",
      "var(--main-width, none)",
      "var(--control-edge, var(--color-border))",
    ])
      expect(all, v).toContain(v);
    expect(all).toMatch(/var\(--pagetabs-edge,\s*linear-gradient/);
    expect(themeCss("OH")).not.toContain("--radius-chip");
    expect(themeCss("EQ")).toContain("--control-edge: var(--color-border-strong);");
  });
});

describe("Keycloak's pages in a product's look (PR-EQ-031)", () => {
  const dir = new URL("../../../../infra/keycloak/customer-otp/", import.meta.url);
  it("ships the platform's own tokens as the brand a product replaces", () => {
    expect(readFileSync(new URL("brand/brand.css", dir), "utf8")).toBe(themeCss("GRP"));
  });
  it("uses only tokens that every product's sheet has", () => {
    const css = readFileSync(new URL("theme/shared/infrabyx.css", dir), "utf8");
    const used = [...css.matchAll(/var\((--(?!pf-|keycloak-)[a-z0-9-]+)\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(40);
    for (const product of ["EQ", "FBX", "LD", "LDC", "GRP"] as const) {
      const sheet = themeCss(product);
      expect(used.filter((name) => !sheet.includes(`${name}: `))).toEqual([]);
    }
  });
  it("lets a product take red out of error text, still at AA contrast (PR-EQ-052 (4))", () => {
    const css = readFileSync(new URL("theme/shared/infrabyx.css", dir), "utf8");
    expect(css.match(/var\(--kc-error-text, var\(--color-danger\)\)/g)).toHaveLength(4);
    const docker = readFileSync(new URL("Dockerfile", dir), "utf8");
    expect(docker).toContain("var\\(--color-(text|danger)\\)");
    for (const product of PRODUCTS)
      for (const theme of THEMES) {
        const c = buildTheme(product, theme).colours;
        for (const text of [c.text, c.danger])
          for (const ground of [c.surface, c.bg, c["danger-bg"]])
            expect(contrastRatio(text, ground), `${product} ${theme}`).toBeGreaterThanOrEqual(4.5);
      }
  });
});

/** An invented product look: near-black in light, amber in dark, a panel that is always black. */
const LOOK: ProductLook = {
  product: "OH",
  colours: {
    light: { primary: "#101010", accent: "#D08A1D", panel: "#0C0C0C", "on-panel": "#FFFFFF" },
    dark: { primary: "#F0B450", panel: "#050505", "panel-current": "#222222", bg: "#0A0A0A" },
    hc_light: { "chart-1": "#101010" },
  },
  named: {
    seal: {
      colours: { light: "#7A2E2E", dark: "#F2B0B0", hc_light: "#5A1010", hc_dark: "#FFD0D0" },
      pairs: [{ as: "fg", with: "surface", kind: "text" }],
    },
  },
  fonts: { body: '"Own Sans", sans-serif' },
  shape: { "radius-md": "2px" },
};
const withDark = (dark: ProductLook["colours"]["dark"]): ProductLook => ({
  ...LOOK,
  colours: { ...LOOK.colours, dark: { ...LOOK.colours.dark, ...dark } },
});

describe("a product's own look (PR-LDC-76, 77 and 80)", () => {
  it("uses what the look names, derives the rest, and meets every floor", () => {
    for (const t of THEMES) expect(contrastFailures(buildTheme(LOOK, t))).toEqual([]);
    const dark = buildTheme(LOOK, "dark");
    expect(dark.colours).toMatchObject({ primary: "#F0B450", link: "#F0B450", bg: "#0A0A0A" });
    expect(dark.colours.surface).toBe(buildTheme("OH", "dark").colours.surface);
    expect(namedColours(dark)).toMatchObject({ "panel-current": "#222222", seal: "#F2B0B0" });
    const css = themeCss(LOOK);
    for (const part of [
      "--color-primary: #101010;",
      "--color-seal: #FFD0D0;",
      "--color-panel-line: #",
      '--font-body: "Own Sans", sans-serif;',
      "--radius-md: 2px;",
    ])
      expect(css).toContain(part);
    // Nothing named: the product as it is.
    expect(themeCss({ product: "OH", colours: {} })).toBe(themeCss("OH"));
  });

  it("refuses a colour that is too weak, the look's own names included", () => {
    expect(() => themeCss(withDark({ primary: "#4A3A10" }))).toThrow(/dark: primary on /);
    expect(() => themeCss(withDark({ "panel-current": "#EEEEEE" }))).toThrow(
      /dark: on-panel on panel-current/,
    );
    const pale = {
      ...LOOK.named!.seal!,
      colours: { ...LOOK.named!.seal!.colours, light: "#EEEEEE" },
    };
    expect(() => themeCss({ ...LOOK, named: { seal: pale } })).toThrow(/light: seal on surface/);
  });

  it("refuses a name of the platform's, one without a pair, and what is no colour", () => {
    const seal = LOOK.named!.seal!;
    for (const name of ["primary", "tint", "chart-grid", "Seal", "x; }"])
      expect(() => themeCss({ ...LOOK, named: { [name]: seal } })).toThrow(/cannot name a colour/);
    expect(() => themeCss({ ...LOOK, named: { seal: { ...seal, pairs: [] } } })).toThrow(/a pair/);
    const lost = { ...seal, pairs: [{ as: "fg", with: "nowhere", kind: "text" }] as const };
    expect(() => themeCss({ ...LOOK, named: { seal: lost } })).toThrow(/not there: nowhere/);
    expect(() => themeCss(withDark({ surface: "red; } body {" }))).toThrow();
  });

  it("gives way to a tenant's own brand, and keeps its own ground and names", () => {
    const t = buildTheme(LOOK, "dark", { primary: "#7A1F5C" });
    expect(t.colours.primary).not.toBe("#F0B450");
    expect(t.colours.panel).not.toBe("#050505");
    expect([t.colours.bg, t.named!.seal]).toEqual(["#0A0A0A", "#F2B0B0"]);
    expect(t.named).not.toHaveProperty("panel-current");
    expect(contrastFailures(t)).toEqual([]);
    // Its own primary given again, in any case of letters, is still its own.
    expect(buildTheme(LOOK, "dark", { primary: "#101010" }).colours.primary).toBe("#F0B450");
  });

  it("keeps its panel under a tenant's primary when it says so (PR-LD-46)", () => {
    const keeps: ProductLook = { ...LOOK, keeps: ["panel"] };
    const theirs = { primary: "#7A1F5C", accent: "#00AA88" };
    const names = ["panel", "on-panel", "on-panel-muted", "panel-current", "panel-line"] as const;
    const panel = (s: ReturnType<typeof buildTheme>) => {
      const all = { ...namedColours(s), ...s.colours } as Record<string, string>;
      return names.map((k) => all[k]);
    };
    for (const theme of THEMES) {
      const mine = buildTheme(keeps, theme);
      const t = buildTheme(keeps, theme, theirs);
      // Named or derived, in every theme: the same panel as for everybody else.
      expect(panel(t)).toEqual(panel(mine));
      expect(mine).toEqual(buildTheme(LOOK, theme));
      // Everything else is the tenant's, as without the mark.
      const { colours } = buildTheme(LOOK, theme, theirs);
      for (const [k, v] of Object.entries(colours))
        if (!(names as readonly string[]).includes(k))
          expect([k, t.colours[k as keyof typeof colours]]).toEqual([k, v]);
      expect(contrastFailures(t)).toEqual([]);
    }
  });

  it("every sheet has the three names, readable, for any product and tenant", () => {
    for (const p of PRODUCTS)
      for (const t of THEMES)
        for (const o of [{}, { primary: "#111111" }, { primary: "#F2C200", accent: "#00FFFF" }]) {
          const set = buildTheme(p, t, o);
          const c = namedColours(set);
          const min = t.startsWith("hc") ? 7 : 4.5;
          for (const [fg, bg] of [
            ["text", "tint"],
            ["text-muted", "tint"],
            ["on-panel", "panel-current"],
            ["on-panel-muted", "panel-current"],
          ] as const)
            expect(contrastRatio(set.colours[fg], c[bg])).toBeGreaterThanOrEqual(min);
        }
    expect(themeCss("GRP")).toMatch(/--color-tint: #[0-9A-F]{6};/);
  });

  it("derives a primary that passes on every surface from any colour (PR-LDC-80)", () => {
    const steps = ["00", "11", "33", "77", "BB", "FF"];
    const low: string[] = [];
    for (const r of steps)
      for (const g of steps)
        for (const b of steps)
          for (const t of THEMES) {
            const primary = `#${r}${g}${b}`;
            if (contrastFailures(buildTheme("LDC", t, { primary })).length)
              low.push(`${t} ${primary}`);
          }
    expect(low).toEqual([]);
  });
});
