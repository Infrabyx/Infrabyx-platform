// Design tokens per product and theme (IPB-07 §07.4.1, IPB-06-16, IPB-06-59). One identity per
// product (IPB-D-11); four themes — light, dark, high-contrast light and high-contrast dark. Brand
// colours are moved, never replaced, until every declared pair meets its floor: text 4.5:1 (7:1 in
// the high-contrast themes), large text and UI 3:1. Components use these names only (IPB-07-31).
import {
  CONTRAST_MIN,
  contrastRatio,
  lightnessOf,
  mixColour,
  tintOf,
  nearestCompliant,
  onColour,
  parseHex,
  toHex,
} from "./contrast.js";

export const PRODUCTS = ["LD", "LDC", "EQ", "FBX", "UDF", "OH", "GRP"] as const;
export type Product = (typeof PRODUCTS)[number];
export const THEMES = ["light", "dark", "hc_light", "hc_dark"] as const;
export type Theme = (typeof THEMES)[number];

export interface ProductIdentity {
  primary: string;
  accent: string;
  body: string;
  heading: string;
  mono: string;
}

const SYSTEM_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';
const SYSTEM_SERIF = 'Georgia, "Noto Serif", serif';
const SYSTEM_MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
const stack = (family: string, fallback: string) => `"${family}", ${fallback}`;

/** IPB-07 §07.4.1 (IPB-D-11). The group pack uses the Operations Hub identity. */
export const PRODUCT_IDENTITY: Readonly<Record<Product, ProductIdentity>> = {
  LD: {
    primary: "#0B2545",
    accent: "#E07A1F",
    body: stack("Inter", SYSTEM_SANS),
    heading: stack("Source Serif 4", SYSTEM_SERIF),
    mono: stack("JetBrains Mono", SYSTEM_MONO),
  },
  LDC: {
    primary: "#0F4C3A",
    accent: "#C9A227",
    body: stack("IBM Plex Sans", SYSTEM_SANS),
    heading: stack("IBM Plex Sans", SYSTEM_SANS),
    mono: stack("IBM Plex Mono", SYSTEM_MONO),
  },
  // The owner's design system of 30 November 2026 (Equator EQ-BRAND-01, PR-EQ-019).
  EQ: {
    primary: "#0000FF",
    accent: "#FFA500",
    body: stack("Manrope", `"Noto Sans Devanagari", ${SYSTEM_SANS}`),
    heading: stack("Manrope", `"Noto Sans Devanagari", ${SYSTEM_SANS}`),
    mono: stack("JetBrains Mono", SYSTEM_MONO),
  },
  FBX: {
    primary: "#1E3A8A",
    accent: "#10B981",
    body: stack("Inter", SYSTEM_SANS),
    heading: stack("Inter", SYSTEM_SANS),
    mono: stack("JetBrains Mono", SYSTEM_MONO),
  },
  UDF: {
    primary: "#4338CA",
    accent: "#F59E0B",
    body: stack("Plus Jakarta Sans", SYSTEM_SANS),
    heading: stack("Plus Jakarta Sans", SYSTEM_SANS),
    mono: SYSTEM_MONO,
  },
  OH: {
    primary: "#1F2937",
    accent: "#2563EB",
    body: stack("Inter", SYSTEM_SANS),
    heading: stack("Inter", SYSTEM_SANS),
    mono: stack("JetBrains Mono", SYSTEM_MONO),
  },
  GRP: {
    primary: "#1F2937",
    accent: "#2563EB",
    body: stack("Inter", SYSTEM_SANS),
    heading: stack("Inter", SYSTEM_SANS),
    mono: stack("JetBrains Mono", SYSTEM_MONO),
  },
};

interface Neutrals {
  bg: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  focus: string;
  status: Record<"success" | "warning" | "danger" | "info", [fg: string, bg: string]>;
}

const NEUTRALS: Readonly<Record<Theme, Neutrals>> = {
  light: {
    bg: "#FFFFFF",
    surface: "#FFFFFF",
    surfaceRaised: "#F9FAFB",
    text: "#111827",
    textMuted: "#4B5563",
    border: "#8A9099",
    borderStrong: "#4B5563",
    focus: "#1D4ED8",
    status: {
      success: ["#166534", "#F0FDF4"],
      warning: ["#92400E", "#FFFBEB"],
      danger: ["#B91C1C", "#FEF2F2"],
      info: ["#1D4ED8", "#EFF6FF"],
    },
  },
  dark: {
    bg: "#0B0F19",
    surface: "#111827",
    surfaceRaised: "#1F2937",
    text: "#F9FAFB",
    textMuted: "#D1D5DB",
    border: "#6B7280",
    borderStrong: "#9CA3AF",
    focus: "#93C5FD",
    status: {
      success: ["#86EFAC", "#052E16"],
      warning: ["#FCD34D", "#3B2205"],
      danger: ["#FCA5A5", "#450A0A"],
      info: ["#93C5FD", "#172554"],
    },
  },
  hc_light: {
    bg: "#FFFFFF",
    surface: "#FFFFFF",
    surfaceRaised: "#FFFFFF",
    text: "#000000",
    textMuted: "#1F2937",
    border: "#000000",
    borderStrong: "#000000",
    focus: "#0000B3",
    status: {
      success: ["#14532D", "#FFFFFF"],
      warning: ["#78350F", "#FFFFFF"],
      danger: ["#7F1D1D", "#FFFFFF"],
      info: ["#1E3A8A", "#FFFFFF"],
    },
  },
  hc_dark: {
    bg: "#000000",
    surface: "#000000",
    surfaceRaised: "#000000",
    text: "#FFFFFF",
    textMuted: "#E5E7EB",
    border: "#FFFFFF",
    borderStrong: "#FFFFFF",
    focus: "#FFFF00",
    status: {
      success: ["#86EFAC", "#000000"],
      warning: ["#FDE68A", "#000000"],
      danger: ["#FCA5A5", "#000000"],
      info: ["#93C5FD", "#000000"],
    },
  },
};

/** What a product's own design system fixes in a theme, over the neutrals and the brand pair. */
interface OwnTheme {
  neutrals: Partial<Neutrals>;
  /** The brand pair as designed for this theme; not used when a tenant sets its own colours. */
  brand?: Record<"primary" | "on-primary" | "accent" | "on-accent", string>;
  /** Status backgrounds and the current row: that colour mixed into the surface (IPB-07-32: computed). */
  mixTints?: boolean;
  /** The fourth chart series, where the palette's would break the brand. */
  chart4: string;
}

const EQ_LIGHT = { text: "#1A1A1A", warning: "#855B00", danger: "#B3261E", info: "#2F5D8A" };
const EQ_DARK = { text: "#EDEDED", warning: "#E3B341", danger: "#FF8A80", info: "#8AB4E8" };
const eqStatus = (c: typeof EQ_LIGHT, bg: string): Neutrals["status"] => ({
  // Success is a tick and a word in the text colour: the brand has no green.
  success: [c.text, bg],
  warning: [c.warning, bg],
  danger: [c.danger, bg],
  info: [c.info, bg],
});

/**
 * Equator (PR-EQ-019): the owner's values, copied and never adjusted here. The owner names light and
 * dark; the high-contrast pair keeps the platform's black and white, without its green.
 */
const OWN_THEMES: Partial<Readonly<Record<Product, Readonly<Record<Theme, OwnTheme>>>>> = {
  EQ: {
    light: {
      neutrals: {
        bg: "#FAFAF8",
        surface: "#FFFFFF",
        surfaceRaised: "#FFFFFF",
        text: EQ_LIGHT.text,
        textMuted: "#5C5C5C",
        border: "#DCDCDC",
        borderStrong: "#767676",
        focus: "#0000FF",
        status: eqStatus(EQ_LIGHT, "#FFFFFF"),
      },
      brand: {
        primary: "#0000FF",
        "on-primary": "#FFFFFF",
        accent: "#FFA500",
        "on-accent": "#1A1A1A",
      },
      mixTints: true,
      chart4: EQ_LIGHT.warning,
    },
    dark: {
      neutrals: {
        bg: "#121212",
        surface: "#1C1C1C",
        surfaceRaised: "#1C1C1C",
        text: EQ_DARK.text,
        textMuted: "#A8A8A8",
        border: "#333333",
        borderStrong: "#8A8A8A",
        focus: "#9DAAFF",
        status: eqStatus(EQ_DARK, "#1C1C1C"),
      },
      brand: {
        primary: "#9DAAFF",
        "on-primary": "#0A0A3D",
        accent: "#FFB733",
        "on-accent": "#1A1A1A",
      },
      mixTints: true,
      chart4: EQ_DARK.warning,
    },
    hc_light: {
      neutrals: { status: { ...NEUTRALS.hc_light.status, success: ["#000000", "#FFFFFF"] } },
      chart4: EQ_LIGHT.warning,
    },
    hc_dark: {
      neutrals: { status: { ...NEUTRALS.hc_dark.status, success: ["#FFFFFF", "#000000"] } },
      chart4: EQ_DARK.warning,
    },
  },
};

/** Values a style writes itself unless a token set gives them (PR-EQ-019 (3)). */
export const SHAPE_TOKENS = [
  "radius-sm",
  "radius-md",
  "radius-lg",
  /** Buttons, where they differ from other controls (PR-UDF-148): "999px" for a pill. */
  "radius-button",
  /** Status chips. */
  "radius-chip",
  /** Dialogs, and the top corners of sheets. */
  "radius-dialog",
  "shadow-1",
  /** A block (card), at rest and under the pointer; "0 0 transparent" for none. */
  "shadow-block",
  "shadow-block-hover",
  /** The shading at the edge of a tab bar that scrolls: a `background`, or "none". */
  "pagetabs-edge",
  /** The `text-decoration` of a navigation label under the pointer. */
  "nav-hover-line",
  "font-weight-heading",
  /** The widest the main content grows. */
  "main-width",
  /** The edge of the top bar's controls and of option cards. */
  "control-edge",
] as const;
export type ShapeToken = (typeof SHAPE_TOKENS)[number];
export type Shape = Readonly<Partial<Record<ShapeToken, string>>>;

const PRODUCT_SHAPE: Partial<Readonly<Record<Product, Shape>>> = {
  EQ: {
    "radius-sm": "0.75rem",
    "radius-md": "0.75rem",
    "radius-lg": "0.75rem",
    "radius-chip": "999px",
    "radius-dialog": "1rem",
    "shadow-1": "0 0 transparent",
    "shadow-block-hover": "0 0 transparent",
    "pagetabs-edge": "none",
    "nav-hover-line": "none",
    "font-weight-heading": "600",
    "main-width": "70rem",
    "control-edge": "var(--color-border-strong)",
  },
};

/**
 * The chart palette (R4, R1-D-494): one per theme, never a tenant's. A product may name its own in its
 * look (R1-D-633; Equator's fourth series, PR-EQ-019): the 3:1 floor is checked, colour-blind
 * separation is the product's to prove. Four series in a fixed order that follows the entity, "Other",
 * a one-hue sequential ramp for magnitude and ageing buckets (step 5 is the worst, and is hatched
 * where it means NPA), and the grid. The values are the data-visualisation sheet's, validated there
 * for colour-blind separation; `buildTheme` moves a series colour that falls short of 3:1 against a
 * surface (never replaces it), as it does the brand colours.
 */
const CHART_PALETTE: Readonly<
  Record<"light" | "dark", { series: readonly string[]; other: string; seq: readonly string[] }>
> = {
  light: {
    series: ["#2A4DB0", "#C2578A", "#6F9BEF", "#008F9C"],
    other: "#64748B",
    seq: ["#BFD0F7", "#93B0F0", "#5F85E0", "#2A4DB0", "#0E1C47"],
  },
  dark: {
    series: ["#6F9BEF", "#D872A5", "#4A6FD0", "#2BA6A6"],
    other: "#8492A6",
    seq: ["#26407A", "#3B63CC", "#6F9BEF", "#93C5FD", "#DBE6FE"],
  },
};
/** Grid lines: faint in light and dark; in high contrast a mid grey, still quieter than the marks. */
const CHART_GRID: Readonly<Record<Theme, string>> = {
  light: "#E2E8F0",
  dark: "#243049",
  hc_light: "#6B7280",
  hc_dark: "#9CA3AF",
};

/**
 * The edge of a control (PR-FBX-983): between `border` and `border-strong`, at 3:1 or more on every
 * surface (SC 1.4.11). Neutral, so the same for every product. The values are the design handoff's.
 */
const BORDER_CONTROL: Readonly<Record<Theme, string>> = {
  light: "#64748B",
  dark: "#8492A6",
  hc_light: "#0F172A",
  hc_dark: "#E2E8F0",
};

type PanelFill = Record<
  "primary-fill" | "on-primary-fill" | "panel" | "on-panel" | "on-panel-muted",
  string
>;

/** Finbyx's panel and filled primary, from its design handoff (PR-FBX-983); others are derived. */
const FBX_PANEL_FILL: Readonly<Record<Theme, PanelFill>> = {
  light: {
    "primary-fill": "#1E3A8A",
    "on-primary-fill": "#FFFFFF",
    panel: "#0E1C47",
    "on-panel": "#FFFFFF",
    "on-panel-muted": "#B6C4E6",
  },
  dark: {
    "primary-fill": "#3B63CC",
    "on-primary-fill": "#FFFFFF",
    panel: "#13224A",
    "on-panel": "#F1F5FB",
    "on-panel-muted": "#B6C4E6",
  },
  hc_light: {
    "primary-fill": "#172554",
    "on-primary-fill": "#FFFFFF",
    panel: "#0E1C47",
    "on-panel": "#FFFFFF",
    "on-panel-muted": "#E2E8F0",
  },
  hc_dark: {
    "primary-fill": "#BFDBFE",
    "on-primary-fill": "#000000",
    panel: "#0B1220",
    "on-panel": "#FFFFFF",
    "on-panel-muted": "#E2E8F0",
  },
};

/** Fixed scales (IPB-07-03, -04; IPB-06-21). */
export const SCALES = {
  space: { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48, 16: 64 },
  text: { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24, "3xl": 30, "4xl": 36, "5xl": 48 },
  radius: { sm: 4, md: 8, lg: 12 },
  duration: { fast: 100, base: 200, slow: 300 },
  focusWidth: { normal: 2, enhanced: 4 },
  /** Row height and control height by density in CSS px (IPB-07-13, IPB-07-22; PR-FBX-976). */
  density: {
    compact: { row: 36, control: 36 },
    comfortable: { row: 44, control: 44 },
    /** For people who need bigger targets (PR-EQ-032); offered only by a product that chooses to. */
    spacious: { row: 56, control: 52 },
  },
  /** Smallest target: 24 px (WCAG 2.2 SC 2.5.8), 44 px where the pointer is coarse (touch). */
  target: { min: 24, touch: 44 },
} as const;
export type Density = keyof typeof SCALES.density;

/**
 * The Devanagari families placed after the brand family under `:lang(hi)` (PR-FBX-977; IPB-06 SC
 * 3.1.2): Latin letters and digits keep the brand face, Devanagari takes Noto. Products self-host
 * the OFL font files, as they do the brand families; the platform ships no font binaries.
 */
export const DEVANAGARI = { sans: "Noto Sans Devanagari", serif: "Noto Serif Devanagari" } as const;
/** Line height for Devanagari text, headings included, so matras and conjuncts are not clipped. */
export const DEVANAGARI_LINE_HEIGHT = 1.5;

/** A font stack with the Devanagari family inserted after its first (brand) family. */
export function devanagariStack(stack: string): string {
  const family = /(^|,)\s*serif\s*$/.test(stack) ? DEVANAGARI.serif : DEVANAGARI.sans;
  const first = stack.match(/^\s*("[^"]*"|[^,]+)\s*(,|$)/);
  if (stack.includes(`"${family}"`)) return stack;
  if (!first) return `"${family}", ${stack}`;
  const rest = stack.slice(first[0].length).trim();
  return rest ? `${first[1]}, "${family}", ${rest}` : `${first[1]}, "${family}"`;
}

export type ColourToken =
  | "primary"
  | "on-primary"
  | "accent"
  | "on-accent"
  | "bg"
  | "surface"
  | "surface-raised"
  | "text"
  | "text-muted"
  | "border"
  | "border-strong"
  | "focus"
  | "link"
  | "success"
  | "success-bg"
  | "warning"
  | "warning-bg"
  | "danger"
  | "danger-bg"
  | "info"
  | "info-bg"
  | "primary-tint"
  | "hover"
  | "pressed"
  | "primary-fill"
  | "on-primary-fill"
  | "panel"
  | "on-panel"
  | "on-panel-muted"
  | "border-control"
  | "chart-1"
  | "chart-2"
  | "chart-3"
  | "chart-4"
  | "chart-other"
  | "chart-seq-1"
  | "chart-seq-2"
  | "chart-seq-3"
  | "chart-seq-4"
  | "chart-seq-5"
  | "chart-grid";

/**
 * Names every stylesheet has beside `ColourToken` (PR-LDC-77): a soft ground of the accent, and the
 * current row and the lines of the panel. They are read from the finished set (`namedColours`), so a
 * product that builds its own set does not have to know them.
 */
export const SIDE_COLOURS = ["tint", "panel-current", "panel-line"] as const;
export type SideColour = (typeof SIDE_COLOURS)[number];

/** `decorative`: a line that carries no meaning and marks no control, so it has no floor (SC 1.4.11). */
export type PairKind = "text" | "ui" | "decorative";
export interface ContrastPair {
  fg: ColourToken;
  bg: ColourToken;
  kind: PairKind;
}

/** A pair of any two names, a product's own among them. */
export interface NamedPair {
  fg: string;
  bg: string;
  kind: PairKind;
}

/** A colour the platform has no name for: `--color-<name>` in the stylesheet (PR-LDC-77). */
export interface NamedColour {
  colours: Readonly<Record<Theme, string>>;
  /**
   * What it is placed on (`as: "fg"`) or carries (`as: "bg"`), by any colour's name, with the floor
   * to meet. At least one; a colour that carries no meaning says `decorative`.
   */
  pairs: readonly { as: "fg" | "bg"; with: string; kind: PairKind }[];
}

/**
 * A product's own look (PR-LDC-76), as plain data in the product's code. `buildTheme`, `themeCss`
 * and the brand package's `contrastGuard` take it in place of the product's code. A colour that is
 * named is used as it is, never moved; `themeCss` refuses a look with a pair below its floor. What is
 * left out is derived, as for a product without a look: the dark primary from the light one, too.
 */
export interface ProductLook {
  product: Product;
  colours: Readonly<
    Partial<Record<Theme, Readonly<Partial<Record<ColourToken | SideColour, string>>>>>
  >;
  named?: Readonly<Record<string, NamedColour>>;
  fonts?: Readonly<Partial<TokenSet["fonts"]>>;
  languageFonts?: LanguageFonts;
  /** In place of the product's own shape. */
  shape?: Shape;
  /**
   * What stays the look's when a customer sets a primary of its own (PR-LD-46): `panel`, the side
   * panel with its texts, its current row and its lines. For a page that shows the panel in the
   * product's colour for everybody; the contrast is then measured on that panel.
   */
  keeps?: readonly "panel"[];
}

/**
 * The typefaces of a language, by its tag ("hi", "ta"; PR-UDF-148 (1)): whole stacks, used where the page
 * says `lang`. What a language leaves out stays the set's own; Hindi then gets Noto Sans Devanagari, as before.
 */
export type LanguageFonts = Readonly<
  Record<string, Readonly<Partial<Pick<TokenSet["fonts"], "body" | "heading">>>>
>;

export interface TokenSet {
  product: Product;
  theme: Theme;
  colours: Readonly<Record<ColourToken, string>>;
  fonts: { body: string; heading: string; mono: string };
  /** Read from the light set. */
  languageFonts?: LanguageFonts;
  /** The product's own shape, read from the light set; the styles' defaults apply where absent. */
  shape?: Shape;
  /** Every pair a component may place together, with the floor it must meet. */
  pairs: readonly ContrastPair[];
  /** What the product's look names beside `ColourToken`, and the pairs of it. */
  named?: Readonly<Record<string, string>>;
  namedPairs?: readonly NamedPair[];
}

/** The pairs IPB-07 §07.4.1 declares; the token test checks every one. */
export const DECLARED_PAIRS: readonly ContrastPair[] = [
  { fg: "text", bg: "bg", kind: "text" },
  { fg: "text", bg: "surface", kind: "text" },
  { fg: "text", bg: "surface-raised", kind: "text" },
  { fg: "text-muted", bg: "bg", kind: "text" },
  { fg: "text-muted", bg: "surface", kind: "text" },
  { fg: "text-muted", bg: "surface-raised", kind: "text" },
  { fg: "link", bg: "bg", kind: "text" },
  { fg: "link", bg: "surface", kind: "text" },
  { fg: "link", bg: "surface-raised", kind: "text" },
  { fg: "on-primary", bg: "primary", kind: "text" },
  { fg: "on-accent", bg: "accent", kind: "text" },
  { fg: "success", bg: "success-bg", kind: "text" },
  { fg: "warning", bg: "warning-bg", kind: "text" },
  { fg: "danger", bg: "danger-bg", kind: "text" },
  { fg: "info", bg: "info-bg", kind: "text" },
  // Dividers and card edges (PR-EQ-019 (4)). A control's edge is `border-control` or `border-strong`.
  { fg: "border", bg: "surface", kind: "decorative" },
  { fg: "border-strong", bg: "surface", kind: "ui" },
  { fg: "focus", bg: "bg", kind: "ui" },
  { fg: "focus", bg: "surface", kind: "ui" },
  { fg: "primary", bg: "surface", kind: "ui" },
  // Derived state backgrounds (R1-D-480; IPB-07-32: computed, never set): the current row, hover
  // and pressed. What sits on them must still read, and the focus ring must still show.
  { fg: "primary", bg: "primary-tint", kind: "text" },
  { fg: "text", bg: "primary-tint", kind: "text" },
  { fg: "text-muted", bg: "primary-tint", kind: "text" },
  { fg: "focus", bg: "primary-tint", kind: "ui" },
  { fg: "text", bg: "hover", kind: "text" },
  { fg: "text-muted", bg: "hover", kind: "text" },
  { fg: "primary", bg: "hover", kind: "text" },
  { fg: "focus", bg: "hover", kind: "ui" },
  { fg: "text", bg: "pressed", kind: "text" },
  { fg: "primary", bg: "pressed", kind: "text" },
  { fg: "focus", bg: "pressed", kind: "ui" },
  // PR-FBX-983: the filled primary, the dark panel with its own text, and the edge of a control.
  { fg: "on-primary-fill", bg: "primary-fill", kind: "text" },
  { fg: "primary-fill", bg: "surface", kind: "ui" },
  { fg: "on-panel", bg: "panel", kind: "text" },
  { fg: "on-panel-muted", bg: "panel", kind: "text" },
  { fg: "border-control", bg: "bg", kind: "ui" },
  { fg: "border-control", bg: "surface", kind: "ui" },
  { fg: "border-control", bg: "surface-raised", kind: "ui" },
  // No accent/surface pair: the accent is never text, an icon, a border or a focus ring (PL5-D-05).
  // The chart marks a reader must tell from the card (R4, R1-D-494; SC 1.4.11): each series, "Other"
  // and the three darkest sequential steps. Steps 1 and 2 sit between a 1 px surface gap and the next
  // step; the table view, the text labels and the hatch carry what they mean.
  ...(
    [
      "chart-1",
      "chart-2",
      "chart-3",
      "chart-4",
      "chart-other",
      "chart-seq-3",
      "chart-seq-4",
      "chart-seq-5",
    ] as const
  ).flatMap((fg) =>
    (["surface", "surface-raised"] as const).map((bg) => ({ fg, bg, kind: "ui" as const })),
  ),
];

const SIDE_PAIRS: readonly NamedPair[] = [
  { fg: "text", bg: "tint", kind: "text" },
  { fg: "text-muted", bg: "tint", kind: "text" },
  { fg: "link", bg: "tint", kind: "text" },
  { fg: "on-panel", bg: "panel-current", kind: "text" },
  { fg: "on-panel-muted", bg: "panel-current", kind: "text" },
  { fg: "panel-line", bg: "panel", kind: "decorative" },
];

const isHighContrast = (t: Theme) => t === "hc_light" || t === "hc_dark";

/** The floor a pair must meet in a theme. */
export function pairFloor(kind: PairKind, theme: Theme): number {
  if (kind === "decorative") return 1;
  if (kind === "ui") return CONTRAST_MIN.ui;
  return isHighContrast(theme) ? CONTRAST_MIN.enhanced : CONTRAST_MIN.text;
}

type ChartToken = Extract<ColourToken, `chart-${string}`>;

/** The surface a mark must stand out from: the one it contrasts with least. */
function closestSurface(n: Neutrals): string {
  return [n.bg, n.surface, n.surfaceRaised].reduce((worst, s) =>
    contrastRatio("#808080", s) < contrastRatio("#808080", worst) ? s : worst,
  );
}

/**
 * The chart tokens of a theme (R1-D-494): the theme's palette (high-contrast themes start from the
 * light or dark one), each series colour, "Other" and steps 3 to 5 moved to 3:1 against the surface
 * where they fall short. A tenant never sets them; a product may in its own look (PR-LDC-76).
 */
function chartColours(theme: Theme, surface: string): Record<ChartToken, string> {
  const p = CHART_PALETTE[theme === "dark" || theme === "hc_dark" ? "dark" : "light"];
  const ui = (c: string) => nearestCompliant(c, surface, CONTRAST_MIN.ui);
  return {
    "chart-1": ui(p.series[0]!),
    "chart-2": ui(p.series[1]!),
    "chart-3": ui(p.series[2]!),
    "chart-4": ui(p.series[3]!),
    "chart-other": ui(p.other),
    "chart-seq-1": toHex(parseHex(p.seq[0]!)),
    "chart-seq-2": toHex(parseHex(p.seq[1]!)),
    "chart-seq-3": ui(p.seq[2]!),
    "chart-seq-4": ui(p.seq[3]!),
    "chart-seq-5": ui(p.seq[4]!),
    "chart-grid": CHART_GRID[theme],
  };
}

/**
 * The panel and the filled primary of a brand colour (PR-FBX-983). The panel is the brand's hue,
 * dark in every theme, so its text is light. The fill is the theme's primary, except in the dark
 * theme, where the primary is a pale link colour: there it is the brand's hue at a lightness that
 * carries white text and still stands out from the surface.
 */
function panelFill(brand: string, primary: string, theme: Theme, surface: string): PanelFill {
  const textMin = pairFloor("text", theme);
  const muted = isHighContrast(theme) ? "#E2E8F0" : "#D1D5DB";
  const dark = theme === "dark" || theme === "hc_dark";
  let panel = tintOf(brand, Math.min(lightnessOf(brand), dark ? 0.18 : 0.167), 0.7);
  if (contrastRatio(muted, panel) < textMin) panel = nearestCompliant(panel, "#FFFFFF", 12);
  let fill = primary;
  if (theme === "dark") {
    const steps = Array.from({ length: 199 }, (_, i) => tintOf(brand, (199 - i) / 200, 0.7));
    fill =
      steps.find(
        (c) =>
          contrastRatio("#FFFFFF", c) >= textMin && contrastRatio(c, surface) >= CONTRAST_MIN.ui,
      ) ?? primary;
  }
  return {
    "primary-fill": fill,
    "on-primary-fill": onColour(fill, textMin),
    panel,
    "on-panel": "#FFFFFF",
    "on-panel-muted": muted,
  };
}

/** Every name of the platform: a look cannot give one of them another meaning. */
const PLATFORM_NAMES: ReadonlySet<string> = new Set([
  ...DECLARED_PAIRS.flatMap((p) => [p.fg, p.bg]),
  ...(["chart-seq-1", "chart-seq-2", "chart-grid"] satisfies ColourToken[]),
  ...SIDE_COLOURS,
]);

/**
 * What follows the primary and what follows the accent: recomputed, not the look's, when a tenant
 * sets its own.
 */
const OF_PRIMARY: ReadonlySet<string> = new Set<ColourToken | SideColour>([
  ...(["primary", "on-primary", "link", "primary-tint", "hover", "pressed"] as const),
  ...(["primary-fill", "on-primary-fill", "panel", "on-panel", "on-panel-muted"] as const),
  // The tint too: links are read on it.
  ...(["panel-current", "panel-line", "tint"] as const),
]);
const OF_PANEL = ["panel", "on-panel", "on-panel-muted", "panel-current", "panel-line"] as const;
const OF_ACCENT: ReadonlySet<string> = new Set<ColourToken | SideColour>([
  ...(["accent", "on-accent", "tint"] as const),
]);

function lookNeutrals(base: Neutrals, c: ProductLook["colours"][Theme] = {}): Neutrals {
  const status = (k: keyof Neutrals["status"]): [string, string] => [
    c[k] ?? base.status[k][0],
    c[`${k}-bg`] ?? base.status[k][1],
  ];
  return {
    bg: c.bg ?? base.bg,
    surface: c.surface ?? base.surface,
    surfaceRaised: c["surface-raised"] ?? base.surfaceRaised,
    text: c.text ?? base.text,
    textMuted: c["text-muted"] ?? base.textMuted,
    border: c.border ?? base.border,
    borderStrong: c["border-strong"] ?? base.borderStrong,
    focus: c.focus ?? base.focus,
    status: {
      success: status("success"),
      warning: status("warning"),
      danger: status("danger"),
      info: status("info"),
    },
  };
}

/** What the look names itself in a theme, with the pairs to check. */
function lookNamed(look: ProductLook, theme: Theme, gone: (name: string) => boolean) {
  const own = look.colours[theme] ?? {};
  const named: Record<string, string> = {};
  for (const k of SIDE_COLOURS)
    if (own[k] !== undefined && !gone(k)) named[k] = toHex(parseHex(own[k]));
  const pairs = SIDE_PAIRS.filter((p) => p.fg in named || p.bg in named);
  for (const [name, c] of Object.entries(look.named ?? {})) {
    if (!/^[a-z][a-z0-9-]*$/.test(name) || PLATFORM_NAMES.has(name))
      throw new Error(`a look cannot name a colour "${name}": lower case, and not the platform's`);
    if (!c.pairs.length)
      throw new Error(`the look's colour "${name}" needs a pair, or its contrast is not checked`);
    named[name] = toHex(parseHex(c.colours[theme]));
    for (const p of c.pairs)
      pairs.push(
        p.as === "fg"
          ? { fg: name, bg: p.with, kind: p.kind }
          : { fg: p.with, bg: name, kind: p.kind },
      );
  }
  return { named, namedPairs: pairs };
}

/**
 * Every colour beside `ColourToken` in a set: `SIDE_COLOURS`, derived where the look names none, and
 * the look's own. Each derived one is as strong as the text on it allows.
 */
export function namedColours(
  set: Pick<TokenSet, "theme" | "colours" | "named">,
): Readonly<Record<SideColour, string> & Record<string, string>> {
  const c = set.colours;
  const min = pairFloor("text", set.theme);
  const mixed = (over: string, ground: string, from: number, readers: readonly string[]) =>
    Array.from({ length: from }, (_, i) => mixColour(over, ground, (from - i) / 100)).find((g) =>
      readers.every((r) => contrastRatio(r, g) >= min),
    ) ?? ground;
  const onPanel = [c["on-panel"], c["on-panel-muted"]];
  return {
    tint: isHighContrast(set.theme)
      ? c.surface
      : mixed(c.accent, c.surface, 16, [c.text, c["text-muted"], c.link]),
    "panel-current": mixed(c["on-panel"], c.panel, 14, onPanel),
    "panel-line": isHighContrast(set.theme)
      ? c["on-panel-muted"]
      : mixColour(c["on-panel"], c.panel, 0.2),
    ...set.named,
  };
}

/**
 * The token set of a product in a theme, or of its own look. `override` is a tenant's white-label layer (IPB-07-32):
 * only primary and accent; derived colours are recomputed and the contrast guard in `brand`
 * refuses an override this function had to move.
 */
export function buildTheme(
  source: Product | ProductLook,
  theme: Theme,
  override: Partial<Pick<ProductIdentity, "primary" | "accent">> = {},
): TokenSet {
  const look = typeof source === "string" ? undefined : source;
  const product = typeof source === "string" ? source : source.product;
  const set = look?.colours[theme];
  const base0 = PRODUCT_IDENTITY[product];
  const product0: ProductIdentity = {
    ...base0,
    ...look?.fonts,
    primary: look?.colours.light?.primary ?? base0.primary,
    accent: look?.colours.light?.accent ?? base0.accent,
  };
  const id = { ...product0, ...override };
  const same = (k: "primary" | "accent", of: ProductIdentity) =>
    id[k].toUpperCase() === of[k].toUpperCase();
  /** What the look names and a tenant's own colour replaces. */
  const keepsPanel = look?.keeps?.includes("panel") ?? false;
  const gone = (name: string) =>
    !(keepsPanel && (OF_PANEL as readonly string[]).includes(name)) &&
    ((OF_PRIMARY.has(name) && !same("primary", product0)) ||
      (OF_ACCENT.has(name) && !same("accent", product0)));
  const own = OWN_THEMES[product]?.[theme];
  const n = lookNeutrals({ ...NEUTRALS[theme], ...own?.neutrals }, set);
  const brand: Partial<NonNullable<OwnTheme["brand"]>> = {
    ...(same("primary", base0) && same("accent", base0) ? own?.brand : undefined),
    ...Object.fromEntries(
      (["primary", "on-primary", "accent", "on-accent"] as const).flatMap((k) =>
        set?.[k] === undefined || gone(k) ? [] : [[k, toHex(parseHex(set[k]))]],
      ),
    ),
  };
  const textMin = pairFloor("text", theme);
  // The primary is also the link colour, so it must read as text on every surface.
  const darkest = [n.bg, n.surface, n.surfaceRaised].reduce((worst, s) =>
    contrastRatio(id.primary, s) < contrastRatio(id.primary, worst) ? s : worst,
  );
  let derived = nearestCompliant(id.primary, darkest, textMin);
  // Moved away from the surface it was closest to, a near-black primary can still be too close to a
  // lighter surface of a dark theme (PR-LDC-80): then away from the one nearest to mid-grey.
  if ([n.bg, n.surface, n.surfaceRaised].some((s) => contrastRatio(derived, s) < textMin))
    derived = nearestCompliant(id.primary, closestSurface(n), textMin);
  const primary = brand.primary ?? derived;
  // The accent is a fill only (badges, highlights, chart fills, decorative bands; PL5-D-05): it
  // need not stand out from the surface, but text on it must meet the text floor. A mid-tone that
  // neither white nor dark text can meet (7:1 in high contrast) moves away from the surface.
  let accent = brand.accent ?? toHex(parseHex(id.accent));
  if (contrastRatio(onColour(accent, textMin), accent) < textMin) {
    const lightSurface = contrastRatio(n.surface, "#000000") > contrastRatio(n.surface, "#FFFFFF");
    accent = nearestCompliant(accent, lightSurface ? "#FFFFFF" : "#000000", textMin);
  }
  const statusBg = (name: keyof Neutrals["status"]): string => {
    const [fg, bg] = n.status[name];
    if (!own?.mixTints) return bg;
    const tints = Array.from({ length: 10 }, (_, i) => mixColour(fg, n.surface, (10 - i) / 100));
    return (
      tints.find((c) => contrastRatio(fg, c) >= textMin && contrastRatio(n.text, c) >= textMin) ??
      bg
    );
  };
  const base: Omit<
    Record<ColourToken, string>,
    "primary-tint" | "hover" | "pressed" | "border-control" | keyof PanelFill | ChartToken
  > = {
    primary,
    "on-primary": brand["on-primary"] ?? onColour(primary, textMin),
    accent,
    "on-accent": brand["on-accent"] ?? onColour(accent, textMin),
    bg: n.bg,
    surface: n.surface,
    "surface-raised": n.surfaceRaised,
    text: n.text,
    "text-muted": n.textMuted,
    border: n.border,
    "border-strong": n.borderStrong,
    focus: n.focus,
    link: primary,
    success: n.status.success[0],
    "success-bg": statusBg("success"),
    warning: n.status.warning[0],
    "warning-bg": statusBg("warning"),
    danger: n.status.danger[0],
    "danger-bg": statusBg("danger"),
    info: n.status.info[0],
    "info-bg": statusBg("info"),
  };
  // The state backgrounds (R1-D-480): the current row is the primary's hue at a lightness just off
  // the surface; hover and pressed are the text colour mixed into the surface. Each is as strong as
  // the declared pairs allow, stepping towards the surface. High-contrast themes use the surface
  // itself: the bar and the weight carry the state.
  const passes = (c: string, readers: readonly ColourToken[]) =>
    readers.every((r) =>
      r === "focus"
        ? contrastRatio(base.focus, c) >= CONTRAST_MIN.ui
        : contrastRatio(base[r as keyof typeof base], c) >= textMin,
    );
  const firstPassing = (candidates: string[], readers: readonly ColourToken[]) =>
    isHighContrast(theme) ? n.surface : (candidates.find((c) => passes(c, readers)) ?? n.surface);
  const steps = (from: number) => Array.from({ length: from }, (_, i) => from - i);
  const surfaceL = lightnessOf(n.surface);
  const light = surfaceL > 0.5;
  const tint = firstPassing(
    own?.mixTints
      ? steps(8).map((pct) => mixColour(primary, n.surface, pct / 100))
      : steps(4).map((k) => tintOf(primary, light ? surfaceL - k / 100 : surfaceL + k / 100, 0.6)),
    ["primary", "text", "text-muted", "focus"],
  );
  const mix = (from: number, readers: readonly ColourToken[]) =>
    firstPassing(
      steps(from).map((pct) => mixColour(n.text, n.surface, pct / 100)),
      readers,
    );
  const fillOf = (brand: string) =>
    product === "FBX" && brand === PRODUCT_IDENTITY.FBX.primary
      ? FBX_PANEL_FILL[theme]
      : panelFill(brand, primary, theme, n.surface);
  const { panel, "on-panel": onPanel, "on-panel-muted": onPanelMuted } = fillOf(product0.primary);
  const colours: Record<ColourToken, string> = {
    ...base,
    ...chartColours(theme, closestSurface(n)),
    ...(own ? { "chart-4": nearestCompliant(own.chart4, n.surface, CONTRAST_MIN.ui) } : {}),
    ...fillOf(id.primary),
    ...(keepsPanel ? { panel, "on-panel": onPanel, "on-panel-muted": onPanelMuted } : {}),
    "border-control": BORDER_CONTROL[theme],
    "primary-tint": tint,
    hover: mix(5, ["text", "text-muted", "primary", "focus"]),
    pressed: mix(10, ["text", "primary", "focus"]),
  };
  // What the look names is used as it is; `contrastFailures` says where that is too weak.
  for (const [k, v] of Object.entries(set ?? {}))
    if (k in colours && v !== undefined && !gone(k)) colours[k as ColourToken] = toHex(parseHex(v));
  const shape = look?.shape ?? PRODUCT_SHAPE[product];
  return {
    product,
    theme,
    colours,
    fonts: { body: id.body, heading: id.heading, mono: id.mono },
    ...(look?.languageFonts ? { languageFonts: look.languageFonts } : {}),
    ...(shape ? { shape } : {}),
    pairs: DECLARED_PAIRS,
    ...(look ? lookNamed(look, theme, gone) : {}),
  };
}

/** Pairs below their floor; empty when the set is compliant. */
export function contrastFailures(
  set: TokenSet,
): { fg: string; bg: string; ratio: number; min: number }[] {
  const all: Readonly<Record<string, string>> = { ...namedColours(set), ...set.colours };
  const colour = (name: string) => {
    const c = all[name];
    if (c === undefined) throw new Error(`a pair names a colour that is not there: ${name}`);
    return c;
  };
  return [...set.pairs, ...(set.namedPairs ?? [])]
    .map((p) => ({
      fg: p.fg,
      bg: p.bg,
      ratio: contrastRatio(colour(p.fg), colour(p.bg)),
      min: pairFloor(p.kind, set.theme),
    }))
    .filter((r) => r.ratio < r.min);
}
