// A person's own text size (PR-EQ-037; IPB-06 SC 1.4.4): `data-text-scale` on `<html>` sets the root
// text size, and everything measured in rem (text, spacing, controls) follows it. The browser's own
// zoom and text size still work on top. The product keeps the choice (a USER setting or a cookie).

/** The sizes offered, in per cent of the browser's own. */
export const TEXT_SCALES = [100, 125, 150, 175, 200] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

/** A stored or posted value as a size; 100 for anything else. */
export function textScaleFrom(raw: unknown): TextScale {
  const n = typeof raw === "string" && /^\d{3}$/.test(raw) ? Number(raw) : raw;
  return TEXT_SCALES.find((s) => s === n) ?? 100;
}

/** The attribute for `<html>`; none at 100, so a page nobody changed stays as it was. */
export function textScaleAttribute(scale: TextScale): { "data-text-scale"?: string } {
  return scale === 100 ? {} : { "data-text-scale": String(scale) };
}
