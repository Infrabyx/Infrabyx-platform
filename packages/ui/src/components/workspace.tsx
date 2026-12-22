// The workspace switcher (Finbyx PR-FBX-09; IPB-07-05). Which workspaces exist, and who is
// assigned to which, are the product's; this is the control and the rule that a remembered choice
// counts only while it is still assigned. A native disclosure of links: no script, and each link
// is a route of the product's that records the choice (a preference, not a credential).
import type { ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";

const en = messages("en-IN");

export interface Workspace {
  key: string;
  label: string;
  /** The product route that switches to it. */
  href: string;
  /**
   * A second line under the label (the product or the role), shown in the summary (R1-D-480) and
   * under each label in the menu (FinbyxCl PR-FBX-993). Part of the link's name.
   */
  description?: string;
}

/** The workspace in use: the remembered one while still assigned, else the first, else none. */
export function resolveWorkspace<W extends { key: string }>(
  assigned: readonly W[],
  remembered?: string | null,
): W | null {
  return assigned.find((w) => w.key === remembered) ?? assigned[0] ?? null;
}

export function WorkspaceSwitcher({
  assigned,
  current,
  homeHref = "/",
  mark,
  labelVisible = false,
  t = en,
}: {
  assigned: readonly Workspace[];
  current: Workspace | null;
  homeHref?: string;
  /** A decorative mark (a logo) before the current workspace's name (R1-D-480). */
  mark?: ReactNode;
  /**
   * Shows the "Workspace" label beside the current name instead of only to assistive technology, still read
   * once (FinbyxCl PR-FBX-986, R1-D-528). Off by default.
   */
  labelVisible?: boolean;
  t?: Messages;
}) {
  const label = labelVisible ? (
    <span className="ibx-workspace__label">
      {t.t("ui.workspace.label")}
      <span className="ibx-visually-hidden">: </span>
    </span>
  ) : (
    <span className="ibx-visually-hidden">{t.t("ui.workspace.label")}: </span>
  );
  const shown = (w: Workspace) =>
    mark === undefined && w.description === undefined ? (
      w.label
    ) : (
      <>
        {mark !== undefined ? (
          <span className="ibx-workspace__mark" aria-hidden="true">
            {mark}
          </span>
        ) : null}
        <span className="ibx-workspace__name">
          {w.label}
          {w.description ? (
            <span className="ibx-workspace__description"> {w.description}</span>
          ) : null}
        </span>
      </>
    );
  if (!current)
    return (
      <p className="ibx-workspace ibx-workspace--none">
        {t.t("ui.workspace.none")} <a href={homeHref}>{t.t("ui.workspace.home")}</a>
      </p>
    );
  if (assigned.length < 2)
    return (
      <p className="ibx-workspace">
        {label}
        {shown(current)}
      </p>
    );
  return (
    <details className="ibx-workspace ibx-disclosure">
      <summary className="ibx-workspace__summary">
        {label}
        {shown(current)}
      </summary>
      <nav aria-label={t.t("ui.workspace.label")}>
        <ul className="ibx-workspace__list">
          {assigned.map((w) => (
            <li key={w.key}>
              <a href={w.href} aria-current={w.key === current.key ? "true" : undefined}>
                {w.label}
                {w.description ? (
                  <span className="ibx-workspace__description"> {w.description}</span>
                ) : null}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}
