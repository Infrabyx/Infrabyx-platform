// @IPB-06-AT-10: every declared pair meets its floor in all four themes, for every product.
import { describe, expect, it } from "vitest";
import { COMPONENT_CSS } from "../styles.js";
import {
  buildTheme,
  contrastFailures,
  contrastRatio,
  devanagariStack,
  nearestCompliant,
  onColour,
  PRODUCTS,
  SCALES,
  THEMES,
  themeCss,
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
