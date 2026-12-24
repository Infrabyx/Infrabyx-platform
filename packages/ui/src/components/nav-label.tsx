// A navigation entry's visible content (R1-D-480): an optional decorative icon, the label and an
// optional count. Shared by the server views (`nav.tsx`) and the client menu (`link-menu.tsx`), so
// it imports nothing that would reach `@infrabyx/contracts` (PR-FBX-96). With neither an icon nor a
// count it renders the bare label, exactly as before, so a product that passes neither sees no
// change. The count's digits are hidden from assistive technology and replaced by text ("(38
// items)"), so the link's name reads as a sentence and not as two numbers run together.
import type { ReactNode } from "react";
import type { Messages } from "../i18n/messages.js";

/** "(n items)" as hidden text, after visible digits (a pill, or "· n" on a tab). */
export function CountText({
  count,
  t,
  inline = false,
  kind = "items",
}: {
  count: number;
  t: Messages;
  /** On a tab: " · 38" inline instead of a pill. */
  inline?: boolean | undefined;
  /** `items` for navigation counts, `new` for a badge. */
  kind?: "items" | "new";
}) {
  const key = kind === "new" ? "ui.badge.count" : count === 1 ? "ui.nav.count_one" : "ui.nav.count";
  return (
    <>
      <span
        className={inline ? "ibx-nav-count ibx-nav-count--inline" : "ibx-nav-count"}
        aria-hidden="true"
      >
        {inline ? `· ${count}` : count}
      </span>
      <span className="ibx-visually-hidden"> ({t.t(key, { count })})</span>
    </>
  );
}

export function NavLabel({
  label,
  icon,
  count,
  t,
  inline = false,
  newTab = false,
}: {
  label: string;
  icon?: ReactNode | undefined;
  count?: number | undefined;
  t: Messages;
  inline?: boolean | undefined;
  /** The entry opens another website in a new tab: a mark, and the words for everybody else. */
  newTab?: boolean | undefined;
}) {
  if (icon === undefined && count === undefined && !newTab) return <>{label}</>;
  return (
    <>
      {icon !== undefined ? (
        <span className="ibx-nav-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="ibx-nav-label">{label}</span>
      {count !== undefined ? <CountText count={count} t={t} inline={inline} /> : null}
      {newTab ? (
        <>
          <span className="ibx-nav-newtab" aria-hidden="true">
            {"\u2197"}
          </span>
          <span className="ibx-visually-hidden"> ({t.t("ui.nav.new_tab")})</span>
        </>
      ) : null}
    </>
  );
}

/** The attributes of a link to another website: a new tab that cannot reach back into this page. */
export const newTabLink = (newTab: boolean | undefined) =>
  newTab ? { target: "_blank", rel: "noopener" } : {};
