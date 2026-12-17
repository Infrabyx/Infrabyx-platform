// Page banners and the info popover (FinbyxCl PR-FBX-988 R2b; R1-D-487; the product's modern UI/UX
// standard §4, §6). Server components with no script.
//
// A banner states a system or tenant condition for as long as it holds (a sandbox, close of
// business running, a person viewing as another, break-glass access): it starts with its name in
// words, pairs an icon with text (never colour alone), offers at most one action (a link or a
// button the product supplies) and cannot be dismissed while the condition holds.
//
// The info popover explains a figure or term beside it: its button opens it on click, Enter or
// Space, never on hover alone; it is a non-modal dialog named by its title, built on the native
// `popover` attribute, so Esc or a click outside closes it and focus returns to the button. A
// regulatory reference cites the instrument, the paragraph and the date.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";

const en = messages("en-IN");

export type BannerTone = "info" | "warning" | "danger" | "neutral";

const BANNER_ICON: Record<BannerTone, string> = {
  info: "i",
  warning: "!",
  danger: "!",
  neutral: "i",
};

export interface BannerProps {
  tone: BannerTone;
  /** The condition's name, first and in words ("SANDBOX", "Close of business", "Break-glass access"). */
  name: string;
  /** One or two sentences: what holds and what it means for the person. */
  children: ReactNode;
  /** At most one action ("Stop viewing", "End session"): a link or button the product renders. */
  action?: ReactNode;
  /**
   * How a change is announced: `polite` (`role="status"`, the default) or `assertive`
   * (`role="alert"`, for break-glass, rendered once when it starts). Banners present when the page
   * loads are read with the page; a live region only announces what changes after.
   */
  live?: "polite" | "assertive";
  /** Text set across every printed page (the sandbox's "SANDBOX"); not shown on screen. */
  printWatermark?: string;
}

/** A page banner for a system or tenant condition (standard §6). Not dismissible. */
export function Banner(p: BannerProps) {
  return (
    <div
      className={`ibx-banner ibx-banner--${p.tone}`}
      role={p.live === "assertive" ? "alert" : "status"}
    >
      <span className="ibx-banner__icon" aria-hidden="true">
        {BANNER_ICON[p.tone]}
      </span>
      <p className="ibx-banner__text">
        <strong className="ibx-banner__name">{p.name}</strong> {p.children}
      </p>
      {p.action ? <div className="ibx-banner__action">{p.action}</div> : null}
      {p.printWatermark ? (
        <span className="ibx-banner__watermark" aria-hidden="true">
          {p.printWatermark}
        </span>
      ) : null}
    </div>
  );
}

/** A regulatory reference: instrument, paragraph and date, and a link to the source if there is one. */
export interface RegulatoryReference {
  instrument: string;
  paragraph: string;
  /** As the product shows dates on screens (DD-MM-YYYY, `formatDateDisplay`). */
  date: string;
  href?: string;
}

export interface InfoPopoverProps {
  /** The term or figure explained ("Overdue EMIs"); names the button "About Overdue EMIs". */
  label: string;
  /** The popover's heading; defaults to `label`. */
  title?: string;
  /** The definition: one or two plain sentences. */
  children: ReactNode;
  /** The regulatory reference, or a placeholder sentence while it is being sourced. */
  reference?: RegulatoryReference | { placeholder: string };
  /** A page explaining the calculation ("How this is calculated"). */
  howCalculatedHref?: string;
  /** The title's heading level in the page's outline (default 3); the reference's is one below. */
  level?: 2 | 3 | 4;
  t?: Messages;
}

/**
 * The "i" button and its popover beside a figure or term (standard §4, the components sheet). Only
 * phrasing elements (spans, with `role="heading"` for the titles), so it is valid inside a
 * paragraph, a label or a table cell; `children` should be phrasing content too.
 */
export function InfoPopover(p: InfoPopoverProps) {
  const t = p.t ?? en;
  const id = `ibx-info-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const ref = p.reference;
  const level = p.level ?? 3;
  return (
    <span className="ibx-info">
      <button
        type="button"
        className="ibx-info__button"
        popoverTarget={id}
        aria-label={t.t("ui.info.button", { label: p.label })}
      >
        <span aria-hidden="true">i</span>
      </button>
      <span
        className="ibx-info__popover"
        popover="auto"
        id={id}
        role="dialog"
        aria-labelledby={`${id}-title`}
      >
        <span className="ibx-info__title" role="heading" aria-level={level} id={`${id}-title`}>
          {p.title ?? p.label}
        </span>
        <span className="ibx-info__body">{p.children}</span>
        {ref ? (
          <span className="ibx-info__ref" role="group" aria-labelledby={`${id}-ref`}>
            <span
              className="ibx-info__ref-title"
              role="heading"
              aria-level={level + 1}
              id={`${id}-ref`}
            >
              {t.t("ui.help.regulatory_reference")}
            </span>
            {"placeholder" in ref ? (
              <span className="ibx-info__ref-text">{ref.placeholder}</span>
            ) : (
              <span className="ibx-info__ref-text">
                {ref.href ? (
                  <a href={ref.href} rel="noopener noreferrer">
                    {ref.instrument}
                  </a>
                ) : (
                  ref.instrument
                )}
                {` · ${ref.paragraph} · ${ref.date}`}
              </span>
            )}
          </span>
        ) : null}
        {p.howCalculatedHref ? (
          <span className="ibx-info__more">
            <a href={p.howCalculatedHref}>{t.t("ui.info.how_calculated")}</a>
          </span>
        ) : null}
      </span>
    </span>
  );
}
