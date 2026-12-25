// Search as the person types (FinbyxCl PR-FBX-1000 and PR-FBX-1002; plan §7.3 of
// docs/phases/R1-finbyx-triage-plan.md). `FilterBar` heads a list the server filters: a search field and
// each filter as a row of chips, the URL being the state. `TypeAheadList` finds in rows the server
// has already sent. Server components: both are plain GET forms that work without script, and
// `LiveSearchField` adds the typing and the check for protected identifiers.
import { searchRefusal } from "@infrabyx/contracts/search-refusal";
import { messages, type Messages } from "../i18n/messages.js";
import { MAX_QUERY_LENGTH, listQuery } from "../search/index.js";
import { ListRow, type ListRowProps } from "./blocks.js";
import { LiveSearchField } from "./live-search-client.js";
import { NO_IDENTIFIER_PATTERN, holdsWords } from "./search-typing.js";
import { SettingsLiveFilter } from "./settings-filter.js";

const en = messages("en-IN");

/** A page's query, as Next.js's `searchParams` or a `URLSearchParams` gives it. */
export type FilterQuery =
  URLSearchParams | Readonly<Record<string, string | readonly string[] | undefined>>;

/** A changed filter starts at the first page. */
const PAGE_KEYS: readonly string[] = ["page", "cursor"];

function entriesOf(query: FilterQuery): [string, string][] {
  const all: [string, string][] =
    query instanceof URLSearchParams
      ? [...query]
      : Object.entries(query).flatMap(([k, v]) =>
          (typeof v === "string" ? [v] : (v ?? [])).map((x): [string, string] => [k, x]),
        );
  return all.filter(([k, v]) => v !== "" && !PAGE_KEYS.includes(k));
}

const hrefOf = (action: string, entries: readonly (readonly [string, string])[]): string => {
  const s = new URLSearchParams(entries.map(([k, v]) => [k, v])).toString();
  return s ? `${action}?${s}` : action;
};

/**
 * The link to `action` with the filter `key` set to `value`, or without it (`null`). The other
 * filters stay where they are; `page` and `cursor` are dropped.
 */
export function filterHref(
  action: string,
  query: FilterQuery,
  key: string,
  value: string | null,
): string {
  const entries = entriesOf(query);
  const at = entries.findIndex(([k]) => k === key);
  const kept = entries.filter(([k]) => k !== key);
  if (value !== null) kept.splice(at < 0 ? kept.length : at, 0, [key, value]);
  return hrefOf(action, kept);
}

/** The count as a sentence, for a status line. */
const countText = (count: number, t: Messages): string =>
  count === 0
    ? t.t("ui.search.none")
    : count === 1
      ? t.t("ui.search.count_one")
      : t.t("ui.search.count", { count });

interface FieldProps {
  id: string;
  name: string;
  label: string;
  hint?: string | undefined;
  /** As it came in the URL: checked here, and never repeated when it is refused. */
  raw: string | undefined;
  t: Messages;
}

/** The search field both components share, inside their form (`${id}-form`). */
function SearchField({ id, name, label, hint, raw, t }: FieldProps) {
  const value = listQuery(raw);
  const refused = value === undefined && !!raw?.trim();
  const inputId = `${id}-q`;
  const text = {
    refused: t.t("ui.search.refused"),
    refusedGstin: t.t("ui.search.refused_gstin"),
    tooLong: t.t("ui.search.too_long"),
    pressEnter: t.t("ui.search.press_enter"),
  };
  return (
    <div className="ibx-livesearch">
      <label className="ibx-field__label" htmlFor={inputId}>
        {label}
      </label>
      {hint ? (
        <p className="ibx-field__hint" id={`${inputId}-hint`}>
          {hint}
        </p>
      ) : null}
      <div className="ibx-livesearch__row">
        <input
          className="ibx-field__input ibx-livesearch__input"
          id={inputId}
          name={name}
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_QUERY_LENGTH}
          pattern={NO_IDENTIFIER_PATTERN}
          defaultValue={value}
          aria-invalid={refused || undefined}
          aria-describedby={`${hint ? `${inputId}-hint ` : ""}${inputId}-error ${inputId}-note`}
        />
        <noscript>
          <button className="ibx-button ibx-button--secondary" type="submit">
            {t.t("ui.search.submit")}
          </button>
        </noscript>
      </div>
      <p className="ibx-field__error ibx-search-error" id={`${inputId}-error`} role="alert">
        {refused ? t.t(searchRefusal(raw ?? "")?.messageKey ?? "ui.search.refused") : null}
      </p>
      <p className="ibx-livesearch__note" id={`${inputId}-note`} role="status" />
      <LiveSearchField formId={`${id}-form`} inputId={inputId} value={value ?? ""} text={text} />
    </div>
  );
}

const one = (query: FilterQuery, key: string): string | undefined => {
  const v = query instanceof URLSearchParams ? (query.get(key) ?? undefined) : query[key];
  return typeof v === "string" || v === undefined ? v : v[0];
};

/** One filter of a `FilterBar`, shown as a row of chips. */
export interface FilterBarRow {
  /** The query parameter ("status"). */
  key: string;
  /** The row's name, read before its chips ("Status"). */
  label: string;
  options: readonly { value: string; label: string }[];
}

export interface FilterBarProps {
  /** The bar's id; the form is `${id}-form`. `FilterBarNavigate` takes the same one. */
  id: string;
  /** The page the bar filters. */
  action: string;
  /** The page's current query. The bar reads the search text and the chosen values from it. */
  query: FilterQuery;
  search: { name?: string; label: string; hint?: string };
  rows?: readonly FilterBarRow[];
  /** How many items the list now has: shown, and announced politely when it changes. */
  count?: number;
  /** The bar's name for a screen reader ("Filter the list"). */
  label?: string;
  t?: Messages;
}

/**
 * A list page's filters: a search field, then each filter as a row of chips ("All" and each value,
 * the chosen one marked), with no drop-down and no "Show" button. The URL is the state, so a view
 * can be linked and the back button works. Without script, Enter and the chips do the same.
 *
 * To search as the person types, render `FilterBarNavigate` beside it with the router's `replace`.
 * On the server, read the search text with `listQuery`, which refuses a protected identifier.
 */
export function FilterBar({
  id,
  action,
  query,
  search,
  rows = [],
  count,
  label,
  t = en,
}: FilterBarProps) {
  const name = search.name ?? "q";
  const raw = one(query, name);
  const value = listQuery(raw);
  const others = entriesOf(query).filter(([k]) => k !== name);
  const current = new URLSearchParams(value === undefined ? others : [...others, [name, value]]);
  return (
    <div className="ibx-filterbar" role="search" aria-label={label ?? t.t("ui.filters.bar")}>
      <form id={`${id}-form`} method="get" action={action}>
        {others.map(([k, v], i) => (
          <input key={`${k}-${i}`} type="hidden" name={k} value={v} />
        ))}
        <SearchField id={id} name={name} label={search.label} hint={search.hint} raw={raw} t={t} />
      </form>
      {rows.map((r) => {
        const chosen = current.get(r.key);
        const chips = [{ value: null, label: t.t("ui.filters.all") }, ...r.options];
        return (
          <div
            key={r.key}
            className="ibx-filterbar__filter"
            role="group"
            aria-labelledby={`${id}-${r.key}`}
          >
            <span className="ibx-filterbar__label" id={`${id}-${r.key}`}>
              {r.label}
            </span>
            <ul className="ibx-filterbar__chips">
              {chips.map((c) => (
                <li key={c.value ?? ""}>
                  <a
                    className="ibx-fchip ibx-filterbar__chip"
                    href={filterHref(action, current, r.key, c.value)}
                    aria-current={c.value === chosen ? "true" : undefined}
                  >
                    {c.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {count === undefined ? null : (
        <p className="ibx-livesearch__count" role="status">
          {countText(count, t)}
        </p>
      )}
    </div>
  );
}

export interface TypeAheadItem {
  id: string;
  /** The row, always a whole block (`ListRow`). */
  row: ListRowProps;
  /**
   * What is searched: names, keys, citations. Default: the title and description, when they are
   * plain text. It is in the page, so put nothing in it that the row may not show.
   */
  text?: string;
}

const plain = (x: unknown): string => (typeof x === "string" ? x : "");

const searchText = (i: TypeAheadItem): string =>
  (i.text ?? `${plain(i.row.title)} ${plain(i.row.description)}`)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export interface TypeAheadListProps {
  id: string;
  /** The page the form is sent to on Enter (GET); it renders this list with `value`. */
  action: string;
  label: string;
  /** The query parameter (default `q`). */
  name?: string;
  hint?: string;
  /** The query as it came in the URL. */
  value?: string | undefined;
  /** Whether the rows show while nothing is typed (default `hide`). */
  idle?: "hide" | "show";
  items: readonly TypeAheadItem[];
  /** The list's name for a screen reader (default: the field's label). */
  listLabel?: string;
  t?: Messages;
}

/**
 * A finder over rows the page already holds: the rows that match show as the person types, and the
 * count is announced after a pause. Nothing typed leaves the browser until Enter. Without script
 * Enter sends a GET, which the server answers with the same component and `value`.
 */
export function TypeAheadList({
  id,
  action,
  label,
  name = "q",
  hint,
  value: raw,
  idle = "hide",
  items,
  listLabel,
  t = en,
}: TypeAheadListProps) {
  const value = listQuery(raw);
  // Under two characters is no search, as in the browser (`SettingsLiveFilter`).
  const query = value !== undefined && value.length >= 2 ? value : undefined;
  const rows = items.map((i) => {
    const text = searchText(i);
    return { ...i, text, shown: query === undefined || holdsWords(text, query) };
  });
  const list = (
    <ul className="ibx-blocklist__list" aria-label={listLabel ?? label}>
      {rows.map((r) => (
        <li
          key={r.id}
          className="ibx-blocklist__item"
          data-ibx-search={r.text}
          hidden={!r.shown || undefined}
        >
          <ListRow {...r.row} t={t} />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="ibx-typeahead ibx-blocklist ibx-blocklist--rows" id={id}>
      <form id={`${id}-form`} method="get" action={action} role="search">
        <SearchField id={id} name={name} label={label} hint={hint} raw={raw} t={t} />
      </form>
      <p className="ibx-livesearch__count" id={`${id}-count`} role="status">
        {query === undefined ? null : countText(rows.filter((r) => r.shown).length, t)}
      </p>
      {idle === "show" ? (
        list
      ) : (
        <div data-ibx-show-on-search="" hidden={query === undefined || undefined}>
          {list}
        </div>
      )}
      <SettingsLiveFilter
        inputId={`${id}-q`}
        scopeId={id}
        statusId={`${id}-count`}
        matches={t.t("ui.search.count")}
        matchesOne={t.t("ui.search.count_one")}
        none={t.t("ui.search.none")}
        settle={400}
      />
    </div>
  );
}
