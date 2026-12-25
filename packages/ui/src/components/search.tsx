// The command palette and global search page (IPB-07-17, IPB-07-19; Finbyx PR-FBX-09). Server-
// rendered: the query goes as a form POST (never in a URL, so never in history or access logs).
// A refused query is not written back into the field or the page; the refusal shows its code and
// "Search by name or reference instead". In the browser the query is checked before it is sent
// (`SearchGuard`, PR-FBX-997): a protected identifier is cleared and never sent; without script the
// server's refusal above still applies. The product opens it with Ctrl+K through its
// `ShortcutRegistry`, focusing `#palette-query`. Results are grouped, each a heading and a list.
import { messages, type Messages } from "../i18n/messages.js";
import { minQueryLength, type SearchHit, type SearchResult } from "../search/index.js";
import { SearchGuard } from "./search-guard.js";
import { searchGuardText } from "./search-text.js";

const en = messages("en-IN");

export function CommandPalette({
  action,
  result,
  query,
  recent = [],
  csrfToken,
  minLength,
  t = en,
}: {
  /** The route the form posts to. */
  action: string;
  /** The last search's result, if any. */
  result?: SearchResult;
  /** The query to show again, only when it was searched (never a refused one). */
  query?: string;
  /** Recently opened items (records and pages, not queries). */
  recent?: readonly SearchHit[];
  csrfToken?: string;
  /** The shortest query (default 3); give your `globalSearch` the same number. */
  minLength?: number;
  t?: Messages;
}) {
  const refused = result?.status === "refused" ? result : undefined;
  const shown = result?.status === "ok" ? (query ?? "") : "";
  return (
    <div className="ibx-palette">
      <form
        className="ibx-palette__form"
        id="palette-form"
        method="post"
        action={action}
        role="search"
      >
        {csrfToken ? <input type="hidden" name="csrf" value={csrfToken} /> : null}
        <label className="ibx-field__label" htmlFor="palette-query">
          {t.t("ui.search.label")}
        </label>
        <p className="ibx-field__hint" id="palette-hint">
          {t.t("ui.search.hint")}
        </p>
        <div className="ibx-palette__row">
          <input
            className="ibx-field__input"
            id="palette-query"
            name="q"
            type="search"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            defaultValue={shown}
            aria-describedby="palette-hint palette-refusal"
            aria-invalid={refused ? true : undefined}
          />
          <button className="ibx-button ibx-button--primary" type="submit">
            {t.t("ui.search.submit")}
          </button>
        </div>
      </form>
      <p className="ibx-field__error ibx-search-error" id="palette-refusal" role="alert">
        {refused ? t.t(refused.messageKey, { min: minQueryLength({ minLength }) }) : null}
        {refused?.code === "IPB-UX-003" ? (
          <span className="ibx-palette__code">
            {" "}
            {t.t("ui.errors.reference", { code: refused.code })}
          </span>
        ) : null}
      </p>
      <SearchGuard
        formId="palette-form"
        inputId="palette-query"
        errorId="palette-refusal"
        text={searchGuardText(t, { minLength })}
        minLength={minLength}
      />
      {result?.status === "ok" ? <SearchResults result={result} t={t} /> : null}
      {!result && recent.length ? (
        <section className="ibx-palette__group" aria-labelledby="palette-recent">
          <h2 className="ibx-palette__heading" id="palette-recent">
            {t.t("ui.search.recent")}
          </h2>
          <HitList hits={recent} />
        </section>
      ) : null}
    </div>
  );
}

export function SearchResults({
  result,
  t = en,
}: {
  result: Extract<SearchResult, { status: "ok" }>;
  t?: Messages;
}) {
  const count = result.groups.reduce((n, g) => n + g.hits.length, 0);
  return (
    <div className="ibx-palette__results">
      <p className="ibx-live" role="status" aria-live="polite">
        {t.t(count === 1 ? "ui.search.count_one" : "ui.search.count", { count })}
      </p>
      {result.failed.length ? <p className="ibx-field__hint">{t.t("ui.search.partial")}</p> : null}
      {result.groups.map((g) => (
        <section className="ibx-palette__group" key={g.id} aria-labelledby={`palette-g-${g.id}`}>
          <h2 className="ibx-palette__heading" id={`palette-g-${g.id}`}>
            {g.label}
          </h2>
          <HitList hits={g.hits} />
        </section>
      ))}
    </div>
  );
}

function HitList({ hits }: { hits: readonly SearchHit[] }) {
  return (
    <ul className="ibx-palette__list">
      {hits.map((h) => (
        <li key={h.href}>
          <a className="ibx-palette__hit" href={h.href}>
            <span className="ibx-palette__label">{h.label}</span>
            {h.detail ? <span className="ibx-palette__detail">{h.detail}</span> : null}
          </a>
        </li>
      ))}
    </ul>
  );
}
