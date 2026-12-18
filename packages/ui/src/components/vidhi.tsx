// The Vidhi side panel (FinbyxCl PR-FBX-988 R3; R1-D-489; the components sheet "Vidhi side panel
// (AI)"; IPB-03). A server component; Esc and focus reuse the overlays' client piece.
//
// A complementary region beside the page, not a modal. Its AI label, data class and autonomy level
// are always shown in text (the stylesheet keeps them visible in every theme and style). Vidhi is a
// maker only: a proposed action is a card the person approves or dismisses, never done by the panel,
// and the card is not focused when it appears. Answers are announced politely. The product supplies
// the answer, its sources and the reasons; the kernel enforces the locked actions (IPB-03), not this.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import { overlayCloseHref } from "./blocks.js";
import { OverlayKeys } from "./overlay-client.js";
import { AiLabel } from "./status.js";

const en = messages("en-IN");

export interface VidhiSource {
  /** "Loan ledger, FBX-LN-000912"; "Instrument · paragraph · date". */
  label: string;
  href?: string;
}

export interface VidhiProposal {
  /** What would be done, in one sentence. */
  text: ReactNode;
  approve: { action: string; csrfToken?: string; name?: string; value?: string };
  dismiss: { action: string; csrfToken?: string; name?: string; value?: string };
}

export interface VidhiPanelProps {
  /** The data class of what the answer draws on ("Confidential"). */
  dataClass: string;
  /** The autonomy level in words ("Suggest only"). */
  autonomy: string;
  /** The answer. */
  children: ReactNode;
  sources?: readonly VidhiSource[];
  /** Why this answer: the reasoning in plain words, behind a disclosure. */
  why?: ReactNode;
  proposal?: VidhiProposal;
  /** The page without the panel. */
  closeHref: string;
  /** The control that opened the panel, focused again when it closes. */
  returnFocusId?: string;
  /** The AI label's text from `@infrabyx/vidhi` `disclosure`. */
  aiLabel?: string;
  id?: string;
  t?: Messages;
}

function Post({
  a,
  label,
  variant,
}: {
  a: VidhiProposal["approve"];
  label: string;
  variant: string;
}) {
  return (
    <form method="post" action={a.action}>
      {a.csrfToken ? <input type="hidden" name="csrf" value={a.csrfToken} /> : null}
      {a.name ? <input type="hidden" name={a.name} value={a.value ?? ""} /> : null}
      <button type="submit" className={`ibx-button ibx-button--${variant}`}>
        {label}
      </button>
    </form>
  );
}

/** Vidhi's side panel: answer, sources, why, and a proposed action a person approves. */
export function VidhiPanel(p: VidhiPanelProps) {
  const t = p.t ?? en;
  const auto = useId();
  const id = p.id ?? `ibx-vidhi-${auto.replace(/[^\w-]/g, "")}`;
  const hid = `${id}-title`;
  return (
    <aside className="ibx-vidhi" id={id} aria-labelledby={hid}>
      <div className="ibx-vidhi__head">
        <h2 className="ibx-vidhi__title" id={hid} tabIndex={-1}>
          {t.t("ui.vidhi.title")}
        </h2>
        <a
          className="ibx-iconbutton ibx-vidhi__close"
          href={overlayCloseHref(p.closeHref, p.returnFocusId)}
          data-ibx-close=""
        >
          <span aria-hidden="true">{"\u00D7"}</span>
          <span className="ibx-visually-hidden">{t.t("ui.drawer.close")}</span>
        </a>
      </div>
      <p className="ibx-vidhi__meta">
        <AiLabel {...(p.aiLabel ? { text: p.aiLabel } : {})} t={t} />
        <span>{t.t("ui.vidhi.data_class", { value: p.dataClass })}</span>
        <span>{t.t("ui.vidhi.autonomy", { value: p.autonomy })}</span>
      </p>
      <div className="ibx-vidhi__answer" aria-live="polite">
        {p.children}
      </div>
      {p.sources?.length ? (
        <>
          <h3 className="ibx-vidhi__subtitle">{t.t("ui.vidhi.sources")}</h3>
          <ol className="ibx-vidhi__sources">
            {p.sources.map((s) => (
              <li key={s.label}>{s.href ? <a href={s.href}>{s.label}</a> : s.label}</li>
            ))}
          </ol>
        </>
      ) : null}
      {p.why ? (
        <details className="ibx-vidhi__why">
          <summary>{t.t("ui.vidhi.why")}</summary>
          <div>{p.why}</div>
        </details>
      ) : null}
      {p.proposal ? (
        <section className="ibx-vidhi__proposal" aria-labelledby={`${id}-proposal`}>
          <h3 className="ibx-vidhi__subtitle" id={`${id}-proposal`}>
            {t.t("ui.vidhi.proposal")}
          </h3>
          <p>{p.proposal.text}</p>
          <div className="ibx-vidhi__actions">
            <Post a={p.proposal.approve} label={t.t("ui.vidhi.approve")} variant="primary" />
            <Post a={p.proposal.dismiss} label={t.t("ui.vidhi.dismiss")} variant="ghost" />
          </div>
        </section>
      ) : null}
      <p className="ibx-vidhi__footer">{t.t("ui.vidhi.footer")}</p>
      <OverlayKeys
        containerId={id}
        titleId={hid}
        {...(p.returnFocusId ? { returnFocusId: p.returnFocusId } : {})}
      />
    </aside>
  );
}
