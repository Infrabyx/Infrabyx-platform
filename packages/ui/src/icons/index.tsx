// `@infrabyx/ui/icons` (R4, R1-D-494): the lending domain icons, beside lucide-react for generic
// ones. A server component: no script, nothing in the client bundle. Decorative by default (beside
// text, hidden from assistive technology); give `label` when the icon stands alone, and it becomes
// an image with that name. Size follows the text (1em) unless `size` is given; colour is
// `currentColor`; the stroke stays 1.75 px at 24 px, as lucide-react's icons when products set
// `strokeWidth={1.75}` on them.
import { createElement } from "react";
import { DOMAIN_ICON_DATA } from "./data.js";

export { DOMAIN_ICON_DATA, type DomainIconData, type IconElement } from "./data.js";

export type DomainIconName = keyof typeof DOMAIN_ICON_DATA;
export const DOMAIN_ICONS = Object.keys(DOMAIN_ICON_DATA) as DomainIconName[];

/** The stroke the set is drawn at, in the 24 px view box. */
export const DOMAIN_ICON_STROKE = 1.75;

export function DomainIcon({
  name,
  label,
  size = "1em",
  className,
}: {
  name: DomainIconName;
  /** The icon's accessible name when it stands alone (a localised string). Omit when decorative. */
  label?: string;
  size?: number | string;
  className?: string;
}) {
  const icon = DOMAIN_ICON_DATA[name];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={DOMAIN_ICON_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ? `ibx-icon ${className}` : "ibx-icon"}
      data-icon={name}
      focusable="false"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {label ? <title>{label}</title> : null}
      {icon.elements.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}
