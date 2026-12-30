// CSS custom properties from token sets (IPB-07 §07.4.1). The light theme is the default; the OS
// preference (`prefers-color-scheme`, `prefers-contrast`) applies until the person chooses, after
// which `data-theme` on the root element wins (IPB-06-16). Reduced motion zeroes every duration
// (IPB-06-34); `data-focus="enhanced"` widens the focus ring (IPB-06-21).
import {
  buildTheme,
  contrastFailures,
  DECLARED_PAIRS,
  devanagariStack,
  namedColours,
  SCALES,
  SHAPE_TOKENS,
  THEMES,
  type Product,
  type ProductLook,
  type Theme,
  type TokenSet,
} from "./themes.js";

const rem = (px: number) => `${px / 16}rem`;

/** The value, or an error when it could end its declaration or open a comment. */
function cssValue(name: string, v: string): string {
  if (!v.trim() || /[;{}<>]|\/\*/.test(v))
    throw new Error(`themeCss: ${name} is not a CSS value: ${v}`);
  return v;
}

export function tokenDeclarations(set: TokenSet): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries({ ...namedColours(set), ...set.colours }))
    lines.push(`--color-${k}: ${v};`);
  lines.push(`--font-body: ${cssValue("font-body", set.fonts.body)};`);
  lines.push(`--font-heading: ${cssValue("font-heading", set.fonts.heading)};`);
  lines.push(`--font-mono: ${cssValue("font-mono", set.fonts.mono)};`);
  lines.push(
    `color-scheme: ${set.theme === "dark" || set.theme === "hc_dark" ? "dark" : "light"};`,
  );
  return lines.join(" ");
}

function scaleDeclarations(): string {
  const lines: string[] = [];
  for (const [k, v] of Object.entries(SCALES.space)) lines.push(`--space-${k}: ${rem(v)};`);
  for (const [k, v] of Object.entries(SCALES.text)) lines.push(`--text-${k}: ${rem(v)};`);
  for (const [k, v] of Object.entries(SCALES.radius)) lines.push(`--radius-${k}: ${rem(v)};`);
  for (const [k, v] of Object.entries(SCALES.duration)) lines.push(`--duration-${k}: ${v}ms;`);
  lines.push(`--focus-width: ${SCALES.focusWidth.normal}px;`);
  lines.push(`--row-height: ${rem(SCALES.density.comfortable.row)};`);
  lines.push(`--control-min: ${rem(SCALES.density.comfortable.control)};`);
  lines.push(`--target-min: ${rem(SCALES.target.min)};`);
  // The scrim behind a dialog, drawer or sheet: dark in every theme (PR-EQ-036); a light one would
  // brighten a dark page behind the thing that needs attention.
  lines.push("--scrim: rgb(0 0 0 / 0.55);");
  lines.push("--shadow-1: 0 1px 2px rgb(0 0 0 / 0.12);");
  lines.push("--shadow-2: 0 4px 12px rgb(0 0 0 / 0.16);");
  return lines.join(" ");
}

function shapeDeclarations(set: TokenSet): string {
  return SHAPE_TOKENS.flatMap((k) => {
    const v = set.shape?.[k];
    return v === undefined ? [] : [`--${k}: ${cssValue(k, v)};`];
  }).join(" ");
}

/** A product's own sets pass the same contrast check as the platform's (IPB-07 §07.4.1). */
function checked(sets: Readonly<Record<Theme, TokenSet>>): Readonly<Record<Theme, TokenSet>> {
  for (const t of THEMES) {
    if (sets[t].theme !== t)
      throw new Error(`themeCss: ${t}: the set given is for ${sets[t].theme}`);
    for (const [name, colour] of Object.entries({ ...sets[t].named, ...sets[t].colours }))
      if (!/^[a-z][a-z0-9-]*$/.test(name) || !/^#[0-9A-F]{6}$/i.test(colour))
        throw new Error(`themeCss: ${t}: ${name} is not a #RRGGBB colour: ${colour}`);
  }
  const low = THEMES.flatMap((t) =>
    contrastFailures({ ...sets[t], pairs: DECLARED_PAIRS }).map(
      (f) => `${t}: ${f.fg} on ${f.bg} is ${f.ratio.toFixed(2)}:1, needs ${f.min}:1`,
    ),
  );
  if (low.length) throw new Error(`themeCss: below the contrast floor. ${low.join("; ")}`);
  return sets;
}

/**
 * The complete token stylesheet, all four themes: a product's, a product's own look (PR-LDC-76), or a
 * whole set of its own (PR-EQ-019).
 * Start each theme of an own set from `buildTheme(product, theme)` and change what the design system
 * fixes: colours, fonts, `shape`. A set below a contrast floor is refused. The values come from the
 * product's code, never from a person or a tenant (those go through `@infrabyx/brand`).
 */
export function themeCss(
  source: Product | ProductLook | Readonly<Record<Theme, TokenSet>>,
): string {
  const built = (from: Product | ProductLook) =>
    Object.fromEntries(THEMES.map((t) => [t, buildTheme(from, t)])) as Record<Theme, TokenSet>;
  const sets =
    typeof source === "string"
      ? built(source)
      : checked("product" in source ? built(source) : source);
  const { product, fonts, languageFonts = {} } = sets.light;
  // Print shows every chart in the light palette; a colour that is not the palette's own reaches it
  // by this name (`charts.css`).
  const palette: Readonly<Record<string, string>> = buildTheme("GRP", "light").colours;
  const print = Object.entries(sets.light.colours)
    .filter(([k, v]) => k.startsWith("chart-") && v !== palette[k])
    .map(([k, v]) => ` --${k}-print: ${v};`)
    .join("");
  const shape = shapeDeclarations(sets.light);
  const out: string[] = [];
  out.push(`/* @infrabyx/ui tokens: ${product} (IPB-07 §07.4.1) */`);
  out.push(
    `:root { ${scaleDeclarations()} ${shape ? `${shape} ` : ""}${tokenDeclarations(sets.light)}${print} }`,
  );
  out.push(
    `@media (prefers-color-scheme: dark) { :root:not([data-theme]) { ${tokenDeclarations(sets.dark)} } }`,
  );
  out.push(
    `@media (prefers-contrast: more) { :root:not([data-theme]) { ${tokenDeclarations(sets.hc_light)} } }`,
  );
  out.push(
    `@media (prefers-contrast: more) and (prefers-color-scheme: dark) { :root:not([data-theme]) { ${tokenDeclarations(sets.hc_dark)} } }`,
  );
  for (const t of THEMES) out.push(`:root[data-theme="${t}"] { ${tokenDeclarations(sets[t])} }`);
  out.push(`:root[data-focus="enhanced"] { --focus-width: ${SCALES.focusWidth.enhanced}px; }`);
  // Density on the root or on any container (IPB-07-22): compact rows 36 px, controls 36 px; a
  // coarse pointer keeps 44 px controls and targets whatever the density (PR-FBX-976).
  for (const d of ["compact", "comfortable"] as const)
    out.push(
      `[data-density="${d}"] { --row-height: ${rem(SCALES.density[d].row)}; --control-min: ${rem(SCALES.density[d].control)}; }`,
    );
  // Spacious (PR-EQ-032): larger rows, controls and targets, also on touch; the text keeps its size.
  const wide = SCALES.density.spacious;
  const spacious = `--row-height: ${rem(wide.row)}; --control-min: ${rem(wide.control)}; --target-min: ${rem(SCALES.target.touch)};`;
  out.push(
    `@media (pointer: coarse) { :root, [data-density] { --control-min: ${rem(SCALES.target.touch)}; --target-min: ${rem(SCALES.target.touch)}; } }`,
  );
  out.push(`[data-density="spacious"] { ${spacious} }`);
  // Devanagari (PR-FBX-977): Noto after the brand family wherever the language is Hindi, unless the set
  // has typefaces of its own for it (PR-UDF-148).
  const hindi = { body: devanagariStack(fonts.body), heading: devanagariStack(fonts.heading) };
  for (const [lang, own] of Object.entries({
    ...languageFonts,
    hi: { ...hindi, ...languageFonts.hi },
  })) {
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang))
      throw new Error(`themeCss: ${lang} is not a language tag`);
    const lines = (["body", "heading"] as const).flatMap((k) =>
      own[k] === undefined ? [] : [`--font-${k}: ${cssValue(`font-${k} of ${lang}`, own[k])};`],
    );
    if (lines.length) out.push(`:lang(${lang}) { ${lines.join(" ")} }`);
  }
  out.push(
    "@media (prefers-reduced-motion: reduce) { :root:not([data-motion]) { --duration-fast: 0ms; --duration-base: 0ms; --duration-slow: 0ms; } }",
  );
  out.push(
    ':root[data-motion="reduced"] { --duration-fast: 0ms; --duration-base: 0ms; --duration-slow: 0ms; }',
  );
  return out.join("\n") + "\n";
}
