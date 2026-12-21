// Settings rows, the maker-checker review, effective-dated history and the activity timeline
// (FinbyxCl PR-FBX-988 R3; R1-D-489; the product's modern UI/UX standard §4, §5 and its components
// sheet). Server components with no script.
//
// The review only presents the change: the rule that a maker cannot check their own change is
// enforced by the product's server (the workflow kernel, IPB-07-15). `viewerIsMaker` only explains
// it on screen, by making Approve unavailable with the reason.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { ListRow, StatusChip, type StatusTone } from "./blocks.js";
import { Button } from "./forms.js";

const en = messages("en-IN");

export type SettingClass = "regulatory" | "commercial";

const CLASS_ICON: Record<SettingClass | "fixed", string> = {
  regulatory: "\u{1F512}\uFE0E",
  commercial: "\u270E",
  fixed: "\u25A0",
};

/**
 * A setting's class as icon and word (lock: regulatory floor; pencil: commercial; square: fixed,
 * which nobody changes on screen; R1-D-514).
 */
export function SettingClassBadge({
  value,
  t = en,
}: {
  value: SettingClass | "fixed";
  t?: Messages;
}) {
  return (
    <span className={`ibx-setting-class ibx-setting-class--${value}`}>
      <span className="ibx-setting-class__icon" aria-hidden="true">
        {CLASS_ICON[value]}
      </span>
      {t.t(`ui.setting.${value}`)}
    </span>
  );
}

export interface SettingsRowProps {
  /** The setting's name, which opens its effective-dated drawer. */
  title: string;
  href: string;
  /** What it does, in one sentence. */
  description?: ReactNode;
  settingClass: SettingClass;
  /** The value in force, already formatted. */
  value: ReactNode;
  /** The date it took effect, as shown on screens (DD-MM-YYYY). */
  effectiveFrom: string;
  /** A change awaits a checker. */
  pending?: boolean;
  t?: Messages;
}

/** A row of a settings list: the whole row opens the setting (standard §2, components sheet). */
export function SettingsRow(p: SettingsRowProps) {
  const t = p.t ?? en;
  return (
    <ListRow
      className="ibx-setting"
      title={p.title}
      href={p.href}
      description={p.description}
      facts={[
        <SettingClassBadge key="c" value={p.settingClass} t={t} />,
        <span key="v" className="ibx-setting__value">
          {p.value}
        </span>,
        <span key="e">{t.t("ui.setting.effective", { date: p.effectiveFrom })}</span>,
      ]}
      status={
        p.pending ? <StatusChip tone="warning">{t.t("ui.setting.pending")}</StatusChip> : undefined
      }
      t={t}
    />
  );
}

export interface ChangeLine {
  /** The field changed ("Processing fee (%)"). */
  label: string;
  before: ReactNode;
  after: ReactNode;
}

export interface ReviewAction {
  action: string;
  csrfToken?: string;
  name?: string;
  value?: string;
}

export interface ChangeReviewProps {
  /** "Change awaiting approval: Processing fee (%)". */
  title: string;
  changes: readonly ChangeLine[];
  /** As shown on screens (DD-MM-YYYY). */
  effectiveFrom: string;
  /** Each consequence in a sentence: who it applies to, what is recalculated, whether it can be reversed. */
  consequences: readonly ReactNode[];
  maker: { name: string; at: string };
  /** Set once checked; otherwise "awaiting · cannot be the maker". */
  checker?: { name: string; at: string };
  /** The viewer made the change: Approve is unavailable, with the reason (the server enforces it). */
  viewerIsMaker?: boolean;
  /** Where Approve posts. Leave out once checked. */
  approve?: ReviewAction;
  /** Where "Return with comment" posts, with the comment as `comment`. */
  returnTo?: ReviewAction;
  /** The heading level (2 by default). */
  level?: 2 | 3;
  t?: Messages;
}

function Hidden({ a }: { a: ReviewAction }) {
  return (
    <>
      {a.csrfToken ? <input type="hidden" name="csrf" value={a.csrfToken} /> : null}
      {a.name ? <input type="hidden" name={a.name} value={a.value ?? ""} /> : null}
    </>
  );
}

/** A maker-checker review: before and after in text, consequences, who made it, Approve or Return. */
export function ChangeReview(p: ChangeReviewProps) {
  const t = p.t ?? en;
  const id = useId();
  const H = p.level === 3 ? "h3" : "h2";
  return (
    <section className="ibx-review" aria-labelledby={`${id}-h`}>
      <H className="ibx-review__title" id={`${id}-h`}>
        {p.title}
      </H>
      <table className="ibx-review__diff">
        <thead>
          <tr>
            <th scope="col">{t.t("ui.change.field")}</th>
            <th scope="col">{t.t("ui.change.before")}</th>
            <th scope="col">{t.t("ui.change.after")}</th>
          </tr>
        </thead>
        <tbody>
          {p.changes.map((c) => (
            <tr key={c.label}>
              <th scope="row">{c.label}</th>
              <td className="ibx-review__before">{c.before}</td>
              <td className="ibx-review__after">{c.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ibx-review__effective">
        {t.t("ui.change.effective", { date: p.effectiveFrom })}
      </p>
      {p.consequences.length ? (
        <>
          <h3 className="ibx-review__subtitle">{t.t("ui.change.consequences")}</h3>
          <ul className="ibx-review__consequences">
            {p.consequences.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="ibx-review__people">
        {t.t("ui.change.maker", p.maker)}
        <br />
        {p.checker ? t.t("ui.change.checker", p.checker) : t.t("ui.change.checker_awaiting")}
      </p>
      {p.approve || p.returnTo ? (
        <div className="ibx-review__actions">
          {p.approve ? (
            <form method="post" action={p.approve.action}>
              <Hidden a={p.approve} />
              {p.viewerIsMaker ? (
                <Button variant="primary" disabledReason={t.t("ui.change.own_change")} t={t}>
                  {t.t("ui.change.approve")}
                </Button>
              ) : (
                <Button variant="primary" type="submit" t={t}>
                  {t.t("ui.change.approve")}
                </Button>
              )}
            </form>
          ) : null}
          {p.returnTo ? (
            <form method="post" action={p.returnTo.action} className="ibx-review__return">
              <Hidden a={p.returnTo} />
              <div className="ibx-field">
                <label className="ibx-field__label" htmlFor={`${id}-c`}>
                  {t.t("ui.change.comment")}
                </label>
                <textarea className="ibx-input" id={`${id}-c`} name="comment" rows={2} required />
              </div>
              <Button type="submit" t={t}>
                {t.t("ui.change.return")}
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export type HistoryState = "current" | "proposed" | "scheduled" | "superseded";

const HISTORY_TONE: Record<HistoryState, StatusTone> = {
  current: "success",
  proposed: "warning",
  scheduled: "info",
  superseded: "neutral",
};

export interface HistoryEntry {
  /** As shown on screens (DD-MM-YYYY). */
  effectiveFrom: string;
  value: ReactNode;
  state: HistoryState;
}

/**
 * An effective-dated setting's entries, newest first (for its drawer). Entries are never deleted:
 * a later entry supersedes an earlier one.
 */
export function EffectiveDatedHistory({
  name,
  entries,
  t = en,
}: {
  /** The setting's name, for the list's label. */
  name: string;
  entries: readonly HistoryEntry[];
  t?: Messages;
}) {
  return (
    <ol className="ibx-history" aria-label={t.t("ui.history.label", { name })}>
      {entries.map((e) => (
        <li
          key={`${e.effectiveFrom}-${e.state}`}
          className={`ibx-history__entry ibx-history__entry--${e.state}`}
        >
          <span className="ibx-history__date">{e.effectiveFrom}</span>
          <span className="ibx-history__value">{e.value}</span>
          <StatusChip tone={HISTORY_TONE[e.state]}>{t.t(`ui.history.${e.state}`)}</StatusChip>
        </li>
      ))}
    </ol>
  );
}

export interface TimelineItem {
  id: string;
  /** The ISO date-time, for `<time datetime>`. */
  at: string;
  /** As shown on screens ("30-11-2026 10:42 IST"). */
  atText: string;
  /** Who did it ("Rohan Verma", "System", "Vidhi"). */
  actor: string;
  /** What happened, in one sentence. */
  children: ReactNode;
  /** `ai` marks an act made or proposed by an AI agent with the AI label. */
  kind?: "person" | "system" | "ai";
}

/** A record's activity, newest first (standard §4: record pages). */
export function ActivityTimeline({
  items,
  label,
  t = en,
}: {
  items: readonly TimelineItem[];
  label?: string;
  t?: Messages;
}) {
  return (
    <ol className="ibx-timeline" aria-label={label ?? t.t("ui.timeline.label")}>
      {items.map((i) => (
        <li key={i.id} className={`ibx-timeline__item ibx-timeline__item--${i.kind ?? "person"}`}>
          <span className="ibx-timeline__dot" aria-hidden="true" />
          <p className="ibx-timeline__head">
            <span className="ibx-timeline__actor">{i.actor}</span>
            {i.kind === "ai" ? <span className="ibx-ai-label">{t.t("ui.ai.label")}</span> : null}
            <time className="ibx-timeline__time" dateTime={i.at}>
              {i.atText}
            </time>
          </p>
          <div className="ibx-timeline__text">{i.children}</div>
        </li>
      ))}
    </ol>
  );
}
