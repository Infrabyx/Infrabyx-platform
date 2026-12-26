// The screens of an incident at the provider (Finbyx PR-FBX-111; R1-D-653; `ProviderIncidents` of
// `@infrabyx/trust`). Server components with no script, from the platform's own page frames, tables,
// chips and fields. The provider's people: `ProviderIncidentsPage`, `ProviderIncidentForm`,
// `ProviderIncidentPage`, `ProviderIncidentTenantsForm`, `ProviderIncidentWithdrawForm`,
// `ProviderIncidentNoticeForm` and `ProviderIncidentNoticeReview`. The affected tenant: `IncidentNoticesPage`.
// The service decides who may do what; a screen only shows it.
import { useId, type ReactNode } from "react";
import {
  PROVIDER_INCIDENT_SEVERITIES,
  SECURITY_INCIDENT_CLASSES,
  SECURITY_INCIDENT_STATUSES,
  type ProviderIncidentNotice,
  type ProviderIncidentNoticeInput,
  type ProviderIncidentTenantView,
  type ProviderIncidentView,
} from "@infrabyx/contracts/provider-incident";
import { DEFAULT_TIME_ZONE, formatDate } from "../i18n/format.js";
import { incidentWords, type IncidentWord } from "../i18n/incident-words.js";
import { messages, type Messages } from "../i18n/messages.js";
import { BlockList, ListRow, OptionCardGroup, StatusChip } from "./blocks.js";
import type { ReviewAction } from "./changes.js";
import { DataTable } from "./data.js";
import { Button, CheckboxField, ErrorSummary, Field, SelectField } from "./forms.js";
import { EmptyState } from "./states.js";
import { DetailPage, ListPage } from "./templates.js";

const en = messages("en-IN");

/** A moment as `26 Dec 2026, 09:30 IST`. */
function at(iso: string): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: DEFAULT_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
  return `${formatDate(iso)}, ${time} IST`;
}

const wordsOf = (code: string) => {
  const s = code.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const STATUS_TONE = {
  OPEN: "warning",
  CONTAINED: "info",
  RESOLVED: "success",
  CLOSED: "neutral",
} as const;

interface FormError {
  fieldId: string;
  message: string;
}
interface FormProps {
  /** Where the form posts, and its CSRF token. */
  submit: ReviewAction;
  /** What was typed, when the page comes back with errors. */
  values?: Readonly<Record<string, string | undefined>>;
  errors?: readonly FormError[];
  /** A tenant to choose: its id and the name the operator knows it by. */
  tenants: readonly { id: string; name: string }[];
  /** The tenants chosen when the page loads. */
  chosen?: readonly string[];
  t?: Messages;
}

function Posted({ a, children }: { a: ReviewAction; children: ReactNode }) {
  return (
    <form method="post" action={a.action}>
      {a.csrfToken ? <input type="hidden" name="csrf" value={a.csrfToken} /> : null}
      {a.name ? <input type="hidden" name={a.name} value={a.value ?? ""} /> : null}
      {children}
    </form>
  );
}
const errorOf = (errors: readonly FormError[] | undefined, id: string) =>
  errors?.find((e) => e.fieldId === id)?.message;

/** Where a customer stands, short enough for a card on a phone; the time is in its own column. */
function Clock({ x, t }: { x: ProviderIncidentTenantView; t: Messages }) {
  const w = incidentWords(t);
  if (x.withdrawn)
    return <StatusChip tone="neutral">{w("ui.incident.clock.withdrawn")}</StatusChip>;
  if (x.overdue) return <StatusChip tone="danger">{w("ui.incident.clock.overdue")}</StatusChip>;
  if (x.notifiedAt === null)
    return <StatusChip tone="warning">{w("ui.incident.clock.due")}</StatusChip>;
  return x.late ? (
    <StatusChip tone="danger">{w("ui.incident.clock.late")}</StatusChip>
  ) : (
    <StatusChip tone="success">{w("ui.incident.clock.done")}</StatusChip>
  );
}

/** The operators' list: each incident with how many customers were told and its clock. */
export function ProviderIncidentsPage(p: {
  incidents: readonly ProviderIncidentView[];
  /** The page of one incident. */
  hrefFor: (incidentId: string) => string;
  /** The page with `ProviderIncidentForm`. */
  recordHref: string;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  return (
    <ListPage
      title={w("ui.incident.list.title")}
      primaryAction={{ label: w("ui.incident.list.record"), href: p.recordHref }}
      t={t}
    >
      <DataTable
        caption={w("ui.incident.list.title")}
        columns={[
          { key: "incident", header: w("ui.incident.col.incident"), rowHeader: true },
          { key: "detected", header: w("ui.incident.col.detected") },
          { key: "class", header: w("ui.incident.col.class") },
          { key: "severity", header: w("ui.incident.col.severity") },
          { key: "due", header: w("ui.incident.facts.due") },
          { key: "told", header: w("ui.incident.col.told") },
          { key: "clock", header: w("ui.incident.col.clock") },
        ]}
        card={{ columns: ["severity", "due", "told"], status: "clock" }}
        rowId={(_r, n) => p.incidents[n]!.incidentId}
        rowHref={(_r, n) => p.hrefFor(p.incidents[n]!.incidentId)}
        rows={p.incidents.map((i) => {
          const all = i.tenants.filter((x) => !x.withdrawn);
          const open = all.find((x) => x.overdue) ?? all.find((x) => !x.notifiedAt);
          return {
            incident: i.title,
            detected: at(i.detectedAt),
            class: w(`ui.incident.class.${i.class}`),
            severity: w(`ui.incident.severity.${i.severity}`),
            due: at(i.noticeDueAt),
            told: w("ui.incident.told", {
              told: all.filter((x) => x.notifiedAt).length,
              all: all.length,
            }),
            clock:
              open || !all.length ? (
                <Clock x={open ?? i.tenants[0]!} t={t} />
              ) : (
                <StatusChip tone="success">{w("ui.incident.clock.all_done")}</StatusChip>
              ),
          };
        })}
        empty={
          <EmptyState
            title={w("ui.incident.list.none")}
            purpose={w("ui.incident.list.none_why")}
            t={t}
          />
        }
        t={t}
      />
    </ListPage>
  );
}

/** One incident: its facts, each customer's clock, and the notices that wait. The forms are `children`. */
export function ProviderIncidentPage(p: {
  incident: ProviderIncidentView;
  /** The name the operator knows a tenant by. */
  tenantName: (tenantId: string) => string;
  /** The page with `ProviderIncidentNoticeReview`. */
  reviewHref: (tenantId: string, requestId: string) => string;
  /** The person who looks: a notice of their own says that somebody else approves it. */
  viewerId: string;
  children?: ReactNode;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  const i = p.incident;
  return (
    <DetailPage
      title={i.title}
      facts={[
        { label: w("ui.incident.notice.reference"), value: i.incidentId },
        { label: w("ui.incident.col.class"), value: w(`ui.incident.class.${i.class}`) },
        { label: w("ui.incident.col.severity"), value: w(`ui.incident.severity.${i.severity}`) },
        { label: w("ui.incident.col.detected"), value: at(i.detectedAt) },
        { label: w("ui.incident.facts.due"), value: at(i.noticeDueAt) },
      ]}
      t={t}
    >
      {i.waiting.length ? (
        <BlockList heading={w("ui.incident.waiting")} count={i.waiting.length}>
          {i.waiting.map((d) => {
            const own = d.writtenBy === p.viewerId;
            return (
              <ListRow
                key={d.requestId}
                title={p.tenantName(d.tenantId)}
                {...(own
                  ? { disabledReason: w("ui.incident.waiting.own") }
                  : { href: p.reviewHref(d.tenantId, d.requestId) })}
                facts={[w("ui.incident.waiting.written", { at: at(d.writtenAt) })]}
                t={t}
              />
            );
          })}
        </BlockList>
      ) : null}
      <DataTable
        caption={w("ui.incident.tenants")}
        columns={[
          { key: "customer", header: w("ui.incident.col.customer"), rowHeader: true },
          { key: "clock", header: w("ui.incident.col.clock") },
          { key: "first", header: w("ui.incident.col.first") },
          { key: "status", header: w("ui.incident.col.status") },
          { key: "notices", header: w("ui.incident.col.notices"), numeric: true },
        ]}
        card={{ columns: ["first", "status", "notices"], status: "clock" }}
        rowId={(_r, n) => i.tenants[n]!.tenantId}
        rows={i.tenants.map((x) => ({
          customer: p.tenantName(x.tenantId),
          clock: <Clock x={x} t={t} />,
          first: x.notifiedAt
            ? w("ui.incident.clock.told_at", { at: at(x.notifiedAt) })
            : x.withdrawn
              ? w("ui.incident.clock.no_notice")
              : w("ui.incident.clock.due_by", { at: at(i.noticeDueAt) }),
          status: x.status ? w(`ui.incident.status.${x.status}`) : w("ui.incident.no_status"),
          notices: x.notices,
        }))}
        t={t}
      />
      {p.children}
    </DetailPage>
  );
}

function Box({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="ibx-review" aria-labelledby={id}>
      <h2 className="ibx-review__title" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Customers({
  p,
  hint,
  id = "tenantIds",
  t,
}: {
  p: FormProps;
  hint: IncidentWord;
  id?: string;
  t: Messages;
}) {
  const w = incidentWords(t);
  const error = errorOf(p.errors, id);
  return (
    <OptionCardGroup
      id={id}
      name="tenantIds"
      type="checkbox"
      legend={w("ui.incident.form.customers")}
      hint={w(hint)}
      options={p.tenants.map((x) => ({ value: x.id, label: x.name }))}
      defaultValue={p.chosen ?? []}
      {...(error ? { error } : {})}
      t={t}
    />
  );
}

const options = <T extends string>(
  w: ReturnType<typeof incidentWords>,
  group: "class" | "severity" | "status",
  values: readonly T[],
) => [
  // Nothing is chosen for the operator: the browser asks for a choice.
  { value: "", label: w("ui.incident.form.choose") },
  ...values.map((v) => ({ value: v, label: w(`ui.incident.${group}.${v}` as IncidentWord) })),
];

/** Record an incident. `providerIncidentFrom` reads what it posts. */
export function ProviderIncidentForm(
  p: FormProps & {
    /**
     * The field for the time of detection: a `BusinessDateTimePicker` (`@infrabyx/ui/date-picker`) with
     * the id and name `detectedAt`. Without it, the browser's own field.
     */
    detectedField?: ReactNode;
  },
) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  const v = p.values ?? {};
  return (
    <DetailPage title={w("ui.incident.list.record")} t={t}>
      <ErrorSummary errors={p.errors ?? []} t={t} />
      <Posted a={p.submit}>
        <Field
          id="title"
          label={w("ui.incident.form.title")}
          hint={w("ui.incident.form.title_hint")}
          helpKey="hlp.trust.incident"
          required
          minLength={3}
          maxLength={200}
          defaultValue={v["title"]}
          error={errorOf(p.errors, "title")}
          t={t}
        />
        {p.detectedField ?? (
          <Field
            id="detectedAt"
            type="datetime-local"
            label={w("ui.incident.form.detected")}
            hint={w("ui.incident.form.detected_hint")}
            helpKey="hlp.trust.incident_clock"
            required
            defaultValue={v["detectedAt"]}
            error={errorOf(p.errors, "detectedAt")}
            t={t}
          />
        )}
        <SelectField
          id="class"
          label={w("ui.incident.col.class")}
          helpKey="hlp.trust.incident"
          options={options(w, "class", SECURITY_INCIDENT_CLASSES)}
          defaultValue={v["class"]}
          required
          error={errorOf(p.errors, "class")}
          t={t}
        />
        <SelectField
          id="severity"
          label={w("ui.incident.col.severity")}
          helpKey="hlp.trust.incident"
          options={options(w, "severity", PROVIDER_INCIDENT_SEVERITIES)}
          defaultValue={v["severity"]}
          required
          error={errorOf(p.errors, "severity")}
          t={t}
        />
        <Customers p={p} hint="ui.incident.form.customers_hint" t={t} />
        <Button type="submit" variant="primary" t={t}>
          {w("ui.incident.form.record")}
        </Button>
      </Posted>
    </DetailPage>
  );
}

/** Add customers found to be affected later: `form.getAll("tenantIds")` is what it posts. */
export function ProviderIncidentTenantsForm(p: FormProps) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  return (
    <Box title={w("ui.incident.form.add_title")}>
      <Posted a={p.submit}>
        <Customers p={p} hint="ui.incident.form.add_hint" t={t} />
        <Button type="submit" t={t}>
          {w("ui.incident.form.add")}
        </Button>
      </Posted>
    </Box>
  );
}

/**
 * Take out customers that were recorded by mistake: `tenants` are those who were sent no notice. It
 * posts `tenantIds` and `reason`, for `ProviderIncidents.withdrawTenants`. The ids of its fields, for
 * `errors`, are `withdrawIds` and `withdrawReason`.
 */
export function ProviderIncidentWithdrawForm(p: FormProps) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  return (
    <Box title={w("ui.incident.form.withdraw_title")}>
      <Posted a={p.submit}>
        <Customers p={p} id="withdrawIds" hint="ui.incident.form.withdraw_hint" t={t} />
        <Field
          id="withdrawReason"
          name="reason"
          label={w("ui.incident.form.withdraw_reason")}
          helpKey="hlp.trust.incident"
          required
          minLength={3}
          maxLength={500}
          defaultValue={p.values?.["reason"]}
          error={errorOf(p.errors, "withdrawReason")}
          t={t}
        />
        <Button type="submit" t={t}>
          {w("ui.incident.form.withdraw")}
        </Button>
      </Posted>
    </Box>
  );
}

/** Write the notice to one customer. `providerIncidentNoticeFrom` reads what it posts. */
export function ProviderIncidentNoticeForm(
  p: FormProps & {
    /** The incident's severity, chosen when the page loads. */
    severity: ProviderIncidentView["severity"];
    /** The product's data categories: the code sent and its label. */
    dataCategories: readonly { code: string; label: string }[];
    /** Offer to open the customer's own record (the product's `onNotice` opens it). */
    canOpenCase?: boolean;
  },
) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  const v = p.values ?? {};
  const dataError = errorOf(p.errors, "affectedData");
  return (
    <Box title={w("ui.incident.form.write")}>
      <ErrorSummary errors={p.errors ?? []} t={t} />
      <Posted a={p.submit}>
        <SelectField
          id="tenantId"
          label={w("ui.incident.form.customer")}
          helpKey="hlp.trust.incident_notice"
          options={[
            { value: "", label: w("ui.incident.form.choose") },
            ...p.tenants.map((x) => ({ value: x.id, label: x.name })),
          ]}
          defaultValue={v["tenantId"]}
          required
          error={errorOf(p.errors, "tenantId")}
          t={t}
        />
        <SelectField
          id="severity"
          label={w("ui.incident.form.severity_for")}
          helpKey="hlp.trust.incident_notice"
          options={options(w, "severity", PROVIDER_INCIDENT_SEVERITIES)}
          defaultValue={v["severity"] ?? p.severity}
          required
          error={errorOf(p.errors, "severity")}
          t={t}
        />
        <SelectField
          id="status"
          label={w("ui.incident.col.status")}
          helpKey="hlp.trust.incident_notice"
          options={options(w, "status", SECURITY_INCIDENT_STATUSES)}
          defaultValue={v["status"]}
          required
          error={errorOf(p.errors, "status")}
          t={t}
        />
        <OptionCardGroup
          id="affectedData"
          name="affectedData"
          type="checkbox"
          legend={w("ui.incident.form.data")}
          hint={w("ui.incident.form.data_hint")}
          options={p.dataCategories.map((x) => ({ value: x.code, label: x.label }))}
          defaultValue={(v["affectedData"] ?? "").split(",").filter(Boolean)}
          {...(dataError ? { error: dataError } : {})}
          t={t}
        />
        <Field
          id="known"
          label={w("ui.incident.notice.known")}
          hint={w("ui.incident.form.known_hint")}
          helpKey="hlp.trust.incident_notice"
          multiline
          required
          minLength={10}
          maxLength={4000}
          defaultValue={v["known"]}
          error={errorOf(p.errors, "known")}
          t={t}
        />
        <Field
          id="notKnown"
          label={w("ui.incident.notice.not_known")}
          hint={w("ui.incident.form.not_known_hint")}
          helpKey="hlp.trust.incident_notice"
          multiline
          required
          minLength={3}
          maxLength={4000}
          defaultValue={v["notKnown"]}
          error={errorOf(p.errors, "notKnown")}
          t={t}
        />
        {p.canOpenCase ? (
          <CheckboxField
            id="openCase"
            label={w("ui.incident.form.open_case")}
            helpKey="hlp.trust.incident_notice"
            checked={v["openCase"] === "yes"}
          />
        ) : null}
        <Button type="submit" variant="primary" t={t}>
          {w("ui.incident.form.request")}
        </Button>
      </Posted>
    </Box>
  );
}

const Paragraphs = ({ text }: { text: string }) => (
  <>
    {text
      .split(/\n+/)
      .filter((x) => x.trim())
      .map((x, n) => (
        <p key={n}>{x}</p>
      ))}
  </>
);

type Told = Pick<ProviderIncidentNotice, "affectedData" | "known" | "notKnown">;
const dataWords = (n: Told, label: ((code: string) => string) | undefined, none: string) =>
  n.affectedData.length ? n.affectedData.map(label ?? wordsOf).join(", ") : none;

function Facts({ facts }: { facts: readonly { label: string; value: ReactNode }[] }) {
  return (
    <dl className="ibx-facts">
      {facts.map((f) => (
        <div className="ibx-facts__row" key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Text({ n, w }: { n: Told; w: ReturnType<typeof incidentWords> }) {
  return (
    <>
      <h3 className="ibx-review__subtitle">{w("ui.incident.notice.known")}</h3>
      <Paragraphs text={n.known} />
      <h3 className="ibx-review__subtitle">{w("ui.incident.notice.not_known")}</h3>
      <Paragraphs text={n.notKnown} />
    </>
  );
}

/** The second person reads the notice as the customer will, and approves or rejects it. */
export function ProviderIncidentNoticeReview(p: {
  /** The answer of `openNotice`. */
  notice: ProviderIncidentNoticeInput & { incidentId: string; detectedAt: string };
  tenantName: string;
  dataLabel?: (code: string) => string;
  approve: ReviewAction;
  /** Posts the reason as `reason`. */
  reject: ReviewAction;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  const n = p.notice;
  return (
    <DetailPage
      title={w("ui.incident.review.title", { customer: p.tenantName })}
      facts={[
        { label: w("ui.incident.notice.reference"), value: n.incidentId },
        { label: w("ui.incident.col.detected"), value: at(n.detectedAt) },
        ...(n.severity
          ? [
              {
                label: w("ui.incident.form.severity_for"),
                value: w(`ui.incident.severity.${n.severity}`),
              },
            ]
          : []),
        { label: w("ui.incident.col.status"), value: w(`ui.incident.status.${n.status}`) },
        {
          label: w("ui.incident.form.data"),
          value: dataWords(n, p.dataLabel, w("ui.incident.notice.data_none")),
        },
        {
          label: w("ui.incident.review.open_case"),
          value: w(
            n.openCase ? "ui.incident.review.open_case_yes" : "ui.incident.review.open_case_no",
          ),
        },
      ]}
      t={t}
    >
      <Box title={w("ui.incident.review.title", { customer: p.tenantName })}>
        <Text n={n} w={w} />
        <div className="ibx-review__actions">
          <Posted a={p.approve}>
            <Button type="submit" variant="primary" t={t}>
              {w("ui.incident.review.approve")}
            </Button>
          </Posted>
          <Posted a={p.reject}>
            <Field
              id="reason"
              label={w("ui.incident.review.reason")}
              helpKey="hlp.trust.incident_notice"
              multiline
              required
              maxLength={500}
              t={t}
            />
            <Button type="submit" t={t}>
              {w("ui.incident.review.reject")}
            </Button>
          </Posted>
        </div>
      </Box>
    </DetailPage>
  );
}

/** The affected organisation's page: every notice it was sent, the newest first. */
export function IncidentNoticesPage(p: {
  /** The answer of `notices`. */
  notices: readonly ProviderIncidentNotice[];
  dataLabel?: (code: string) => string;
  /** For an organisation that reports to RBI: show when its own report is due. */
  reportsToRbi?: boolean;
  /** A link to what the product opened, by its reference. */
  openedLink?: (ref: string) => { label: string; href: string } | undefined;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = incidentWords(t);
  return (
    <DetailPage
      title={w("ui.incident.notices.title")}
      description={w("ui.incident.notices.description")}
      t={t}
    >
      {p.notices.length === 0 ? (
        <EmptyState
          title={w("ui.incident.notices.none")}
          purpose={w("ui.incident.notices.none_why")}
          t={t}
        />
      ) : null}
      {p.notices.map((n) => {
        const links = n.opened.map((r) => p.openedLink?.(r)).filter((x) => x !== undefined);
        const of = { class: w(`ui.incident.class.${n.class}`), detected: at(n.detectedAt) };
        return (
          <Box
            key={n.id}
            title={
              n.seq === 1
                ? w("ui.incident.notice.first", of)
                : w("ui.incident.notice.more", { ...of, n: n.seq - 1 })
            }
          >
            <Facts
              facts={[
                {
                  label: w("ui.incident.col.status"),
                  value: (
                    <StatusChip tone={STATUS_TONE[n.status]}>
                      {w(`ui.incident.status.${n.status}`)}
                    </StatusChip>
                  ),
                },
                {
                  label: w("ui.incident.col.severity"),
                  value: w(`ui.incident.severity.${n.severity}`),
                },
                {
                  label: w("ui.incident.notice.sent"),
                  value: n.late
                    ? w("ui.incident.notice.late", { at: at(n.notifiedAt) })
                    : at(n.notifiedAt),
                },
                ...(p.reportsToRbi
                  ? [{ label: w("ui.incident.notice.report_due"), value: at(n.reportDueAt) }]
                  : []),
                {
                  label: w("ui.incident.notice.data"),
                  value: dataWords(n, p.dataLabel, w("ui.incident.notice.data_none")),
                },
                { label: w("ui.incident.notice.reference"), value: n.incidentId },
                ...(links.length
                  ? [
                      {
                        label: w("ui.incident.notice.opened"),
                        value: links.map((l, k) => (
                          <span key={l.href}>
                            {k ? ", " : null}
                            <a href={l.href}>{l.label}</a>
                          </span>
                        )),
                      },
                    ]
                  : []),
              ]}
            />
            <Text n={n} w={w} />
          </Box>
        );
      })}
    </DetailPage>
  );
}

const field = (f: FormData, name: string) => {
  const v = f.get(name);
  return typeof v === "string" ? v : "";
};

/** What `ProviderIncidentForm` posts, for `ProviderIncidents.record` (which checks it). */
export function providerIncidentFrom(f: FormData): Record<string, unknown> {
  const local = field(f, "detectedAt");
  return {
    // The field has no zone; its label says India time.
    detectedAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? `${local}:00+05:30` : local,
    severity: field(f, "severity"),
    class: field(f, "class"),
    title: field(f, "title"),
    tenantIds: f.getAll("tenantIds").map(String),
  };
}

/** What `ProviderIncidentNoticeForm` posts, for `ProviderIncidents.requestNotice` (which checks it). */
export function providerIncidentNoticeFrom(f: FormData): Record<string, unknown> {
  return {
    tenantId: field(f, "tenantId"),
    severity: field(f, "severity"),
    status: field(f, "status"),
    affectedData: f.getAll("affectedData").map(String),
    known: field(f, "known"),
    notKnown: field(f, "notKnown"),
    openCase: f.get("openCase") === "yes",
  };
}
