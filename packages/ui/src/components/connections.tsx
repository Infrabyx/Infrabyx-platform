// The page "Connections" (group C; R1-D-760): each outside service with its vendors, on or off, tried or
// not tried, a test button, and the way to a change, which a second person approves. Server components
// with no script, from the platform's own page frame, rows, chips and fields. The data is
// `connectionLines` of `@infrabyx/connectors/connections`, which holds names and states and no credential.
// The product's server decides who may test, change or approve; the page only shows it.
import {
  connectionServiceName,
  connectionWords,
  type ConnectionWord,
} from "../i18n/connection-words.js";
import { messages, type Messages } from "../i18n/messages.js";
import { StatusChip } from "./blocks.js";
import type { ReviewAction } from "./changes.js";
import { DataTable } from "./data.js";
import { Button, ButtonLink, ErrorSummary, SelectField } from "./forms.js";
import { at, errorOf, Posted, type FormError } from "./operator-parts.js";
import { EmptyState } from "./states.js";
import { DetailPage, ListPage } from "./templates.js";

const en = messages("en-IN");

export interface ConnectionVendorView {
  adapter: string;
  name: string;
  state: "ready" | "off" | "not_built" | "not_tried";
  tried: boolean;
  /** 1 for the first choice, and so on. */
  place: number | null;
}

export interface ConnectionView {
  service: string;
  /** Somebody chose; otherwise the platform's order counts. */
  chosen: boolean;
  /** The vendor that takes a new request. */
  inUse: string | null;
  vendors: readonly ConnectionVendorView[];
}

/** What the last press of a test button gave (`connectionTester`). */
export interface ConnectionTestView {
  status: "up" | "degraded" | "down";
  /** `false`: the vendor has no question for a test, so it was not asked. */
  asked?: boolean;
  at: string;
}

const STATE_TONE = {
  ready: "success",
  off: "neutral",
  not_built: "neutral",
  not_tried: "warning",
} as const;

const isOn = (v: ConnectionVendorView) => v.state === "ready" || v.state === "not_tried";

/** The vendors of one service. A phone shows each as a card. */
function Vendors({
  name,
  connection,
  test,
  results,
  t,
}: {
  name: string;
  connection: ConnectionView;
  test: ReviewAction | undefined;
  results: Readonly<Record<string, ConnectionTestView>>;
  t: Messages;
}) {
  const w = connectionWords(t);
  const vendors = connection.vendors;
  return (
    <DataTable
      caption={name}
      columns={[
        { key: "vendor", header: w("ui.connection.col.vendor"), rowHeader: true },
        { key: "place", header: w("ui.connection.col.place") },
        { key: "state", header: w("ui.connection.col.state") },
        { key: "tried", header: w("ui.connection.col.tried") },
        { key: "test", header: w("ui.connection.col.test") },
      ]}
      card={{ columns: ["place", "tried", "test"], status: "state" }}
      rowId={(_r, n) => vendors[n]!.adapter}
      rows={vendors.map((v) => {
        const result = Object.hasOwn(results, v.adapter) ? results[v.adapter] : undefined;
        return {
          vendor: v.name,
          place:
            v.adapter === connection.inUse
              ? w("ui.connection.in_use")
              : v.place === null
                ? w("ui.connection.not_chosen")
                : w("ui.connection.place", { n: v.place }),
          state: (
            <StatusChip tone={STATE_TONE[v.state]}>
              {w(`ui.connection.state.${v.state}`)}
            </StatusChip>
          ),
          tried: w(v.tried ? "ui.connection.tried" : "ui.connection.state.not_tried"),
          test: result
            ? w(`ui.connection.test.${result.asked === false ? "not_asked" : result.status}`, {
                at: at(result.at),
              })
            : w("ui.connection.test.none"),
        };
      })}
      {...(test
        ? {
            rowActions: (_r: unknown, n: number) =>
              isOn(vendors[n]!) ? (
                <Posted a={test}>
                  <Button type="submit" name="adapter" value={vendors[n]!.adapter} t={t}>
                    {w("ui.connection.test")}
                    <span className="ibx-visually-hidden">: {vendors[n]!.name}</span>
                  </Button>
                </Posted>
              ) : null,
          }
        : {})}
      t={t}
    />
  );
}

/** Every service with its vendors. */
export function ConnectionsPage(p: {
  connections: readonly ConnectionView[];
  /** Where the test button posts `adapter`. Without it nobody may test. */
  test?: ReviewAction;
  /** The last answer of a vendor, by its adapter name. */
  results?: Readonly<Record<string, ConnectionTestView>>;
  /** The page with `ConnectionChoiceForm`, where this person may change the service. */
  changeHref?: (service: string) => string | undefined;
  /** The page of a change that waits for a second person. */
  waitingHref?: (service: string) => string | undefined;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = connectionWords(t);
  return (
    <ListPage title={w("ui.connection.title")} description={w("ui.connection.description")} t={t}>
      {p.connections.length === 0 ? (
        <EmptyState title={w("ui.connection.none")} purpose={w("ui.connection.none_why")} t={t} />
      ) : null}
      {p.connections.map((c) => {
        const name = connectionServiceName(t, c.service);
        const waiting = p.waitingHref?.(c.service);
        const change = waiting ? undefined : p.changeHref?.(c.service);
        return (
          <div className="ibx-connection" key={c.service}>
            <h2 className="ibx-connection__name">{name}</h2>
            {c.vendors.length ? (
              <Vendors name={name} connection={c} test={p.test} results={p.results ?? {}} t={t} />
            ) : null}
            {c.inUse === null ? (
              <p className="ibx-connection__note">
                <StatusChip tone="warning">{w("ui.connection.no_vendor")}</StatusChip>
              </p>
            ) : !c.chosen ? (
              <p className="ibx-connection__note">{w("ui.connection.by_default")}</p>
            ) : null}
            {waiting ? (
              <p className="ibx-connection__note">
                <StatusChip tone="warning">{w("ui.connection.waits")}</StatusChip>
              </p>
            ) : null}
            {waiting || (change && c.vendors.length) ? (
              <p className="ibx-connection__note">
                <ButtonLink href={(waiting ?? change)!}>
                  {w(waiting ? "ui.connection.review" : "ui.connection.change")}
                  <span className="ibx-visually-hidden">: {name}</span>
                </ButtonLink>
              </p>
            ) : null}
          </div>
        );
      })}
    </ListPage>
  );
}

/** Put the vendors of one service in order. `connectionChoiceFrom` reads what it posts. */
export function ConnectionChoiceForm(p: {
  connection: ConnectionView;
  submit: ReviewAction;
  /** What was chosen, when the page comes back with errors. */
  order?: readonly string[];
  errors?: readonly FormError[];
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = connectionWords(t);
  const now = [...p.connection.vendors]
    .filter((v) => v.place !== null)
    .sort((a, b) => a.place! - b.place!)
    .map((v) => v.adapter);
  const order = p.order ?? now;
  return (
    <DetailPage
      title={w("ui.connection.form.title", {
        service: connectionServiceName(t, p.connection.service),
      })}
      description={w("ui.connection.form.hint")}
      t={t}
    >
      <ErrorSummary errors={p.errors ?? []} t={t} />
      <Posted a={p.submit}>
        {p.connection.vendors.map((_, i) => {
          const id = `choice${i + 1}`;
          return (
            <SelectField
              key={id}
              id={id}
              label={w("ui.connection.place", { n: i + 1 })}
              helpKey="hlp.int.connections"
              options={[
                { value: "", label: w("ui.connection.form.none") },
                ...p.connection.vendors.map((v) => ({
                  value: v.adapter,
                  label:
                    v.state === "ready"
                      ? v.name
                      : `${v.name} (${w(`ui.connection.state.${v.state}`)})`,
                })),
              ]}
              defaultValue={order[i] ?? ""}
              required={i === 0}
              error={errorOf(p.errors, id)}
              t={t}
            />
          );
        })}
        <Button type="submit" variant="primary" t={t}>
          {w("ui.connection.form.send")}
        </Button>
      </Posted>
    </DetailPage>
  );
}

/** The order that `ConnectionChoiceForm` posted, or what to say beside its fields. */
export function connectionChoiceFrom(
  fields: Readonly<Record<string, unknown>>,
  connection: ConnectionView,
  t: Messages = en,
): { order: string[] } | { order: string[]; errors: FormError[] } {
  const w = connectionWords(t);
  const known = new Set(connection.vendors.map((v) => v.adapter));
  const order: string[] = [];
  const errors: FormError[] = [];
  const say = (fieldId: string, k: ConnectionWord) => errors.push({ fieldId, message: w(k) });
  connection.vendors.forEach((_, i) => {
    const id = `choice${i + 1}`;
    const value = fields[id];
    if (value === undefined || value === "") {
      if (i === 0) say(id, "ui.connection.form.first");
      return;
    }
    if (typeof value !== "string" || !known.has(value)) say(id, "ui.connection.form.unknown");
    else if (order.includes(value)) say(id, "ui.connection.form.twice");
    else order.push(value);
  });
  return errors.length ? { order, errors } : { order };
}
