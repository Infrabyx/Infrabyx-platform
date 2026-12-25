// The generated settings page (PR-FBX-15 part (5), in the owner's layout of plan §6.1; R1-D-514).
// Server components: the page works without script, and `SettingsLiveFilter` adds search as you
// type. Home: a search field, "Needs your attention" (absent when there is nothing), and the
// sections as whole-box cards with a status chip, arranged by the person's saved choices
// (`arrangeSections`), with "Customise this page". A section: its rows (class, value, effective
// date, status, the maker-checker step the caller may take) under filter chips.
//
// The page only presents: who may propose, approve or withdraw is decided by the product's server
// (the workflow kernel, IPB-07-15), which sends each row's `action`; no value is read here.
import { useId, type ReactNode } from "react";
import { messages, type Messages } from "../i18n/messages.js";
import type { SectionArrangement } from "./arrange.js";
import { arrangeSections } from "./arrange.js";
import { BlockList, ClickableCard, ListRow, StatusChip, type StatusTone } from "./blocks.js";
import { SettingClassBadge } from "./changes.js";
import { Button, ButtonLink } from "./forms.js";
import { SearchGuard } from "./search-guard.js";
import { searchGuardText } from "./search-text.js";
import { SettingsLiveFilter } from "./settings-filter.js";
import {
  MAX_SETTINGS_ROWS,
  SETTINGS_FILTERS,
  filterSettingsLines,
  settingsFilterCounts,
  settingsQuery,
  settingsSearchText,
  settingsSectionStatus,
  type SettingsFilter,
  type SettingsLine,
  type SettingsSection,
  type SettingsSectionStatus,
} from "./settings-core.js";

const en = messages("en-IN");

/** The shortest text of the settings search. */
const MIN_SETTINGS_QUERY = { minLength: 2 };

/**
 * The settings search: a GET form (`q`) the server filters by, checked by `SearchGuard` before it
 * is sent, and filtered live in the browser by `SettingsLiveFilter` over `scopeId`.
 */
export function SettingsSearch({
  action,
  query,
  scopeId,
  id = "settings-search",
  t = en,
}: {
  /** The page the form is sent to (GET). */
  action: string;
  /** The query the server filtered by, kept in the field. */
  query?: string | undefined;
  /** The element holding what the search filters. */
  scopeId: string;
  id?: string;
  t?: Messages;
}) {
  const formId = `${id}-form`;
  const errorId = `${id}-error`;
  const statusId = `${id}-status`;
  return (
    <form className="ibx-settings-search" id={formId} method="get" action={action} role="search">
      <label className="ibx-field__label" htmlFor={id}>
        {t.t("ui.settings.search_label")}
      </label>
      <div className="ibx-settings-search__row">
        <input
          className="ibx-field__input ibx-settings-search__input"
          id={id}
          name="q"
          type="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          defaultValue={query}
          placeholder={t.t("ui.settings.search_placeholder")}
          aria-describedby={`${errorId} ${statusId}`}
        />
        <Button type="submit" t={t}>
          {t.t("ui.settings.search_submit")}
        </Button>
      </div>
      <p className="ibx-field__error ibx-search-error" id={errorId} role="alert" />
      <p className="ibx-settings-search__status" id={statusId} role="status" />
      <SearchGuard
        formId={formId}
        inputId={id}
        errorId={errorId}
        text={searchGuardText(t, MIN_SETTINGS_QUERY)}
        minLength={MIN_SETTINGS_QUERY.minLength}
      />
      <SettingsLiveFilter
        inputId={id}
        scopeId={scopeId}
        statusId={statusId}
        matches={t.t("ui.settings.matches")}
        matchesOne={t.t("ui.settings.matches_one")}
        none={t.t("ui.settings.no_matches")}
      />
    </form>
  );
}

/** One line of "Needs your attention": a count and the filtered list it opens. */
export interface SettingsAttentionLine {
  count: number;
  href: string;
}

/** One matter that waits for somebody (PR-EQ-038). */
export interface SettingsAttentionItem {
  id: string;
  /** What waits ("The refund limit has no value"). */
  title: string;
  /** One short sentence: why it matters, or by when. */
  note?: string;
  /** Who must act, in words ("You", "A checker other than you", "The compliance officer"). */
  who: string;
  /** Where it is done. */
  href: string;
}

const NO_LINE: SettingsAttentionLine = { count: 0, href: "" };

/**
 * "Needs your attention" (plan §6.1, from `SettingsService.attention`): awaiting your approval,
 * your drafts, taking effect soon, setup incomplete; before them the matters the product names
 * (`items`), each with who must act. Absent when there is nothing.
 */
export function SettingsAttentionBlock({
  items = [],
  pending = NO_LINE,
  drafts = NO_LINE,
  scheduled = NO_LINE,
  setup = NO_LINE,
  withinDays = 30,
  level = 2,
  t = en,
}: {
  items?: readonly SettingsAttentionItem[];
  pending?: SettingsAttentionLine;
  drafts?: SettingsAttentionLine;
  scheduled?: SettingsAttentionLine;
  setup?: SettingsAttentionLine;
  /** The window of `scheduled`, in days. */
  withinDays?: number;
  level?: 2 | 3;
  t?: Messages;
}) {
  const lines = [
    { k: "pending", title: t.t("ui.settings.attention.pending"), line: pending },
    { k: "drafts", title: t.t("ui.settings.attention.drafts"), line: drafts },
    {
      k: "scheduled",
      title: t.t("ui.settings.attention.scheduled", { days: withinDays }),
      line: scheduled,
    },
    { k: "setup", title: t.t("ui.settings.attention.setup"), line: setup },
  ].filter((l) => l.line.count > 0);
  if (lines.length === 0 && items.length === 0) return null;
  return (
    <div className="ibx-settings-attention">
      <BlockList heading={t.t("ui.settings.attention")} level={level}>
        {items.map((i) => (
          <ListRow
            key={`item-${i.id}`}
            className="ibx-settings-attention__item"
            title={i.title}
            href={i.href}
            {...(i.note ? { description: i.note } : {})}
            facts={[t.t("ui.settings.attention.who", { who: i.who })]}
            t={t}
          />
        ))}
        {lines.map((l) => (
          <ListRow
            key={l.k}
            className="ibx-settings-attention__line"
            title={l.title}
            href={l.line.href}
            aside={<span className="ibx-settings-attention__count">{l.line.count}</span>}
            t={t}
          />
        ))}
      </BlockList>
    </div>
  );
}

const SECTION_TONE: Record<SettingsSectionStatus, StatusTone> = {
  pending: "warning",
  scheduled: "info",
  setup: "danger",
  ok: "success",
};

/** A section's status as a chip: the word always beside the colour. */
export function SettingsSectionChip({
  status,
  state,
  t = en,
}: {
  status: SettingsSectionStatus;
  /** The product's own words in place of the status word. */
  state?: string | undefined;
  t?: Messages;
}) {
  return (
    <StatusChip tone={SECTION_TONE[status]}>
      {state ?? t.t(`ui.settings.status.${status}`)}
    </StatusChip>
  );
}

function SectionCard({ s, level, t }: { s: SettingsSection; level: 2 | 3 | 4; t: Messages }) {
  return (
    <ClickableCard
      className="ibx-settings-card"
      level={level}
      title={s.title}
      href={s.href}
      description={s.description}
      icon={s.icon}
      meta={
        s.lines.length === 1
          ? t.t("ui.settings.count_one")
          : t.t("ui.settings.count", { count: s.lines.length })
      }
      status={<SettingsSectionChip status={settingsSectionStatus(s.lines)} state={s.state} t={t} />}
      t={t}
    />
  );
}

/**
 * The sections as whole-box cards, arranged by the person's saved choices: pinned first under
 * "Pinned", then the rest, and the hidden ones folded away at the end.
 */
export function SettingsSectionCards({
  sections,
  arrangement,
  t = en,
}: {
  sections: readonly SettingsSection[];
  arrangement?: SectionArrangement | null | undefined;
  t?: Messages;
}) {
  const { pinned, shown, hidden } = arrangeSections(sections, arrangement);
  return (
    <div className="ibx-settings-sections">
      {pinned.length ? (
        <BlockList layout="cards" heading={t.t("ui.settings.pinned")} level={2}>
          {pinned.map((s) => (
            <SectionCard key={s.id} s={s} level={3} t={t} />
          ))}
        </BlockList>
      ) : null}
      <BlockList layout="cards" heading={t.t("ui.settings.sections")} level={2}>
        {shown.map((s) => (
          <SectionCard key={s.id} s={s} level={3} t={t} />
        ))}
      </BlockList>
      {hidden.length ? (
        <details className="ibx-settings-hidden">
          <summary>{t.t("ui.settings.hidden", { count: hidden.length })}</summary>
          <BlockList layout="cards" label={t.t("ui.settings.hidden_label")}>
            {hidden.map((s) => (
              <SectionCard key={s.id} s={s} level={3} t={t} />
            ))}
          </BlockList>
        </details>
      ) : null}
    </div>
  );
}

function lineStatus(l: SettingsLine, t: Messages): ReactNode {
  const chips: ReactNode[] = [];
  if (l.pending)
    chips.push(
      <StatusChip key="p" tone="warning">
        {l.pending.effectiveFrom
          ? t.t("ui.settings.pending_from", { date: l.pending.effectiveFrom })
          : t.t("ui.setting.pending")}
      </StatusChip>,
    );
  if (l.scheduled)
    chips.push(
      <StatusChip key="s" tone="info">
        {t.t("ui.settings.scheduled_from", { date: l.scheduled.effectiveFrom })}
      </StatusChip>,
    );
  if (l.setupIncomplete)
    chips.push(
      <StatusChip key="u" tone="danger">
        {t.t("ui.settings.not_set")}
      </StatusChip>,
    );
  return chips.length ? chips : undefined;
}

/**
 * One setting: the whole row opens it; the class (with the citation of a regulatory floor), the
 * value in force and its date, its status, and the step the caller may take, beside the row.
 */
export function SettingsLineRow({ line, t = en }: { line: SettingsLine; t?: Messages }) {
  const facts: ReactNode[] = [
    <SettingClassBadge key="c" value={line.kind} t={t} />,
    ...(line.kind === "regulatory" && line.citation
      ? [
          <span key="r" className="ibx-setting__citation">
            {line.citation}
          </span>,
        ]
      : []),
    <span key="v" className="ibx-setting__value">
      {line.value}
    </span>,
    ...(line.effectiveFrom
      ? [<span key="e">{t.t("ui.setting.effective", { date: line.effectiveFrom })}</span>]
      : []),
    <code key="k" className="ibx-setting__key">
      {line.key}
    </code>,
  ];
  return (
    <ListRow
      className="ibx-setting"
      title={line.label}
      href={line.href}
      description={line.help}
      facts={facts}
      status={lineStatus(line, t)}
      actions={
        line.action && line.kind !== "fixed" ? (
          <ButtonLink
            href={line.action.href}
            variant={line.action.kind === "approve" ? "primary" : "secondary"}
          >
            {t.t(`ui.settings.action.${line.action.kind}`)}
            <span className="ibx-visually-hidden">: {line.label}</span>
          </ButtonLink>
        ) : undefined
      }
      t={t}
    />
  );
}

/**
 * A list of settings rows. Each row carries its search text, so `SettingsLiveFilter` can narrow
 * the list; rows the server's `query` leaves out start hidden.
 */
export function SettingsLines({
  lines,
  heading,
  label,
  query,
  level = 2,
  t = en,
}: {
  lines: readonly SettingsLine[];
  heading?: ReactNode;
  /** The list's name when there is no heading. */
  label?: string;
  /** The server's search, so a page sent with `q` shows its matches without script. */
  query?: string | undefined;
  level?: 2 | 3 | 4;
  t?: Messages;
}) {
  const q = settingsQuery(query);
  const shown = new Set(q ? filterSettingsLines(lines, undefined, q) : lines);
  const rows = lines.slice(0, MAX_SETTINGS_ROWS);
  if (rows.length === 0)
    return (
      <p className="ibx-settings-empty" role="status">
        {t.t("ui.state.filtered_empty")}
      </p>
    );
  return (
    <section
      className="ibx-blocklist ibx-blocklist--rows ibx-settings-lines"
      aria-label={heading ? undefined : label}
    >
      {heading ? <SettingsHeading level={level}>{heading}</SettingsHeading> : null}
      {q && shown.size === 0 ? (
        <p className="ibx-settings-empty">{t.t("ui.settings.no_matches")}</p>
      ) : null}
      <ul className="ibx-blocklist__list">
        {rows.map((l) => (
          <li
            className="ibx-blocklist__item"
            key={l.key}
            data-ibx-search={settingsSearchText(l)}
            hidden={!shown.has(l)}
          >
            <SettingsLineRow line={l} t={t} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SettingsHeading({ level, children }: { level: 2 | 3 | 4; children: ReactNode }) {
  const H = `h${level}` as "h2" | "h3" | "h4";
  return <H className="ibx-blocklist__heading">{children}</H>;
}

/**
 * The filter chips over a section's rows: "All" and the five filters (plan §6.1), each a link to
 * the section with that filter, with its count; the current one is marked.
 */
export function SettingsFilterChips({
  lines,
  current,
  hrefs,
  t = en,
}: {
  lines: readonly SettingsLine[];
  current?: SettingsFilter | undefined;
  /** The section's URL for each filter, and for none (`all`). */
  hrefs: Readonly<Record<SettingsFilter | "all", string>>;
  t?: Messages;
}) {
  const counts = settingsFilterCounts(lines);
  const chip = (f: SettingsFilter | "all", count: number) => (
    <li key={f}>
      <a
        className="ibx-segmented__item ibx-settings-filter"
        href={hrefs[f]}
        aria-current={(current ?? "all") === f ? "true" : undefined}
      >
        {t.t(`ui.settings.filter.${f}`)}
        <span className="ibx-settings-filter__count">{count}</span>
      </a>
    </li>
  );
  return (
    <div className="ibx-settings-filters" role="group" aria-label={t.t("ui.settings.filters")}>
      <ul className="ibx-segmented ibx-settings-filters__list">
        {chip("all", lines.length)}
        {SETTINGS_FILTERS.map((f) => chip(f, counts[f]))}
      </ul>
    </div>
  );
}

interface CustomiseProps {
  sections: readonly Pick<SettingsSection, "id" | "title" | "icon">[];
  arrangement?: SectionArrangement | null | undefined;
  /** The product's form action (POST). */
  action: string;
  /** A hidden field the product's form handling needs (a CSRF token). */
  csrf?: { name: string; value: string };
  t?: Messages;
}

const PATHS = {
  pin: "M9 4h6l-1 6 4 4H6l4-4zM12 14v6",
  unpin: "M9 4h6l-1 6 4 4H6l4-4zM12 14v6M4 4l16 16",
  hide: "M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6zM4 4l16 16",
  show: "M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6zM12 11v2",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
} as const;

const ActionIcon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" focusable="false">
    <path
      d={PATHS[name]}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

function CustomiseForm({
  sections,
  arrangement,
  action,
  csrf,
  icons = false,
  t = en,
}: CustomiseProps & { icons?: boolean }) {
  const id = useId();
  const { pinned, shown, hidden } = arrangeSections(sections, arrangement);
  const order = [...pinned, ...shown, ...hidden];
  const isPinned = new Set(pinned.map((s) => s.id));
  const isHidden = new Set(hidden.map((s) => s.id));
  const button = (what: keyof typeof PATHS, s: { id: string; title: string }) => (
    <Button
      type="submit"
      name="intent"
      value={`${what}:${s.id}`}
      {...(icons ? { icon: <ActionIcon name={what} /> } : {})}
      t={t}
    >
      {t.t(`ui.settings.${what}`)}
      <span className="ibx-visually-hidden">: {s.title}</span>
    </Button>
  );
  return (
    <form method="post" action={action} className="ibx-settings-customise__form">
      {csrf ? <input type="hidden" name={csrf.name} value={csrf.value} /> : null}
      <p className="ibx-field__hint" id={`${id}-hint`}>
        {t.t("ui.settings.customise_hint")}
      </p>
      <ol className="ibx-settings-customise__list" aria-describedby={`${id}-hint`}>
        {order.map((s, i) => (
          <li key={s.id} className="ibx-settings-customise__item">
            <span className="ibx-settings-customise__name">
              {icons && s.icon ? (
                <span className="ibx-block__icon" aria-hidden="true">
                  {s.icon}
                </span>
              ) : null}
              {s.title}
              {isPinned.has(s.id) ? (
                <StatusChip tone="info">{t.t("ui.settings.pinned")}</StatusChip>
              ) : null}
              {isHidden.has(s.id) ? (
                <StatusChip tone="neutral">{t.t("ui.settings.is_hidden")}</StatusChip>
              ) : null}
            </span>
            <span className="ibx-settings-customise__actions">
              {isPinned.has(s.id)
                ? button("unpin", s)
                : isHidden.has(s.id)
                  ? null
                  : button("pin", s)}
              {button(isHidden.has(s.id) ? "show" : "hide", s)}
              {i > 0 ? button("up", s) : null}
              {i < order.length - 1 ? button("down", s) : null}
            </span>
          </li>
        ))}
      </ol>
      <Button type="submit" name="intent" value="reset" t={t}>
        {t.t("ui.settings.reset")}
      </Button>
    </form>
  );
}

/**
 * "Customise this page": pin, hide and order the sections, for this person only. A plain form that
 * posts `intent` (`pin:<id>`, `unpin:<id>`, `hide:<id>`, `show:<id>`, `up:<id>`, `down:<id>` or
 * `reset`); the product applies it with `customiseSections` and keeps it with `UiPreferences`.
 */
export function SettingsCustomise({ t = en, ...p }: CustomiseProps) {
  return (
    <details className="ibx-settings-customise">
      <summary>{t.t("ui.settings.customise")}</summary>
      <CustomiseForm {...p} t={t} />
    </details>
  );
}

/**
 * The same choices as a page of its own (PR-EQ-038): the page's `h1`, each section with its icon,
 * and buttons with an icon and a word, at least 44 px high whatever the density. The settings home
 * links to it with `customise={{ href }}`.
 */
export function SettingsCustomisePage({
  backHref,
  t = en,
  ...p
}: CustomiseProps & {
  /** The settings home. */
  backHref: string;
}) {
  return (
    <div className="ibx-settings ibx-settings-customise--page">
      <h1>{t.t("ui.settings.customise")}</h1>
      <CustomiseForm {...p} icons t={t} />
      <p>
        <ButtonLink href={backHref}>{t.t("ui.settings.customise_back")}</ButtonLink>
      </p>
    </div>
  );
}

/**
 * The settings home (plan §6.1): the search, "Needs your attention", every setting as search
 * results (shown while a search is typed, or when the page is sent with `q`), the section cards,
 * and "Customise this page" when `customise` is given.
 */
export function SettingsHome({
  sections,
  arrangement,
  attention,
  searchAction,
  query,
  customise,
  id = "settings-home",
  t = en,
}: {
  sections: readonly SettingsSection[];
  arrangement?: SectionArrangement | null | undefined;
  attention?: Omit<Parameters<typeof SettingsAttentionBlock>[0], "t" | "level">;
  /** This page's URL, which the search form is sent to. */
  searchAction: string;
  query?: string | undefined;
  /** The form folded into this page (`action`), or a link to `SettingsCustomisePage` (`href`). */
  customise?: { action: string; csrf?: { name: string; value: string } } | { href: string };
  id?: string;
  t?: Messages;
}) {
  const q = settingsQuery(query);
  const searching = q.length >= 2;
  const all = sections.flatMap((s) => s.lines);
  return (
    <div className="ibx-settings" id={id}>
      <SettingsSearch action={searchAction} query={query} scopeId={id} id={`${id}-q`} t={t} />
      <div data-ibx-show-on-search="" hidden={!searching}>
        <SettingsLines
          lines={all}
          heading={t.t("ui.settings.results")}
          query={searching ? q : undefined}
          t={t}
        />
      </div>
      <div className="ibx-settings__home" data-ibx-hide-on-search="" hidden={searching}>
        {attention ? <SettingsAttentionBlock {...attention} t={t} /> : null}
        <SettingsSectionCards sections={sections} arrangement={arrangement} t={t} />
        {customise && "href" in customise ? (
          <p>
            <ButtonLink href={customise.href}>{t.t("ui.settings.customise")}</ButtonLink>
          </p>
        ) : customise ? (
          <SettingsCustomise
            sections={sections}
            arrangement={arrangement}
            action={customise.action}
            {...(customise.csrf ? { csrf: customise.csrf } : {})}
            t={t}
          />
        ) : null}
      </div>
    </div>
  );
}

/** A section's page: its title, the search, the filter chips and its rows. */
export function SettingsSectionView({
  section,
  filter,
  query,
  searchAction,
  filterHrefs,
  id = "settings-section",
  t = en,
}: {
  section: SettingsSection;
  filter?: SettingsFilter | undefined;
  query?: string | undefined;
  searchAction: string;
  filterHrefs: Readonly<Record<SettingsFilter | "all", string>>;
  id?: string;
  t?: Messages;
}) {
  const lines = filterSettingsLines(section.lines, filter);
  return (
    <div className="ibx-settings" id={id}>
      <SettingsSearch action={searchAction} query={query} scopeId={id} id={`${id}-q`} t={t} />
      <SettingsFilterChips lines={section.lines} current={filter} hrefs={filterHrefs} t={t} />
      <SettingsLines lines={lines} label={section.title} query={query} t={t} />
    </div>
  );
}
