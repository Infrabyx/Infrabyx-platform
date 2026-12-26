// The two screens on which two people of the platform help somebody who is alone in an organisation and
// lost every second factor (OWNER-QUESTIONS #362; R1-D-661; `CustomerFactorDesk` of
// `@infrabyx/connectors`). Server components with no script, built as the incident screens are. The
// service decides who may do what; a screen only shows it.
import type { CustomerFactorDeskRequest } from "@infrabyx/contracts";
import { factorDeskWords, type FactorDeskWord } from "../i18n/factor-desk-words.js";
import { messages, type Messages } from "../i18n/messages.js";
import { StatusChip } from "./blocks.js";
import type { ReviewAction } from "./changes.js";
import { DataTable } from "./data.js";
import { Button, ErrorSummary, Field, SelectField } from "./forms.js";
import { at, Box, errorOf, Posted, type FormError } from "./operator-parts.js";
import { EmptyState } from "./states.js";
import { DetailPage, ListPage } from "./templates.js";

const en = messages("en-IN");
const HELP = "hlp.trust.factor_reset";
type CheckMethod = NonNullable<CustomerFactorDeskRequest["check"]>["method"];
const METHODS: readonly CheckMethod[] = ["in_person", "video_call", "registered_address"];

type State = "check" | "confirm" | "wait" | "ready" | "colleague";
const TONE = {
  check: "warning",
  confirm: "warning",
  wait: "info",
  ready: "success",
  colleague: "neutral",
} as const;

const stateOf = (r: CustomerFactorDeskRequest, now: Date): State => {
  if (!r.confirmed) return r.check ? "confirm" : "check";
  if (!r.confirmed.byPlatform) return "colleague";
  return Date.parse(r.confirmed.opensAt) > now.getTime() ? "wait" : "ready";
};
const chip = (s: State, w: (k: FactorDeskWord) => string) => (
  <StatusChip tone={TONE[s]}>{w(`ui.factor_desk.state.${s}`)}</StatusChip>
);

/** The open requests of one organisation's tenant: the answer of `requests`. */
export function CustomerFactorResetsPage(p: {
  requests: readonly CustomerFactorDeskRequest[];
  /** What the platform's people know the account by; never its login in clear. */
  accountName: (userId: string) => string;
  /** The page with `CustomerFactorResetPage`. */
  hrefFor: (resetId: string) => string;
  /** The time of the page. */
  now?: Date;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = factorDeskWords(t);
  const now = p.now ?? new Date();
  return (
    <ListPage title={w("ui.factor_desk.title")} description={w("ui.factor_desk.description")} t={t}>
      <DataTable
        caption={w("ui.factor_desk.title")}
        columns={[
          { key: "account", header: w("ui.factor_desk.col.account"), rowHeader: true },
          { key: "asked", header: w("ui.factor_desk.col.asked") },
          { key: "until", header: w("ui.factor_desk.col.until") },
          { key: "state", header: w("ui.factor_desk.col.state") },
        ]}
        card={{ columns: ["asked", "until"], status: "state" }}
        rowId={(_r, n) => p.requests[n]!.resetId}
        rowHref={(_r, n) => p.hrefFor(p.requests[n]!.resetId)}
        rows={p.requests.map((r) => ({
          account: p.accountName(r.userId),
          asked: at(r.requestedAt),
          until: at(r.expiresAt),
          state: chip(stateOf(r, now), w),
        }))}
        empty={
          <EmptyState
            title={w("ui.factor_desk.none")}
            purpose={w("ui.factor_desk.none_why")}
            t={t}
          />
        }
        t={t}
      />
    </ListPage>
  );
}

/** One request, with the one step that is next and the way to stop it. */
export function CustomerFactorResetPage(p: {
  request: CustomerFactorDeskRequest;
  accountName: string;
  /** The person who looks: who made the check does not confirm it. */
  viewerId: string;
  /** The name of one of the platform's people; without it, the id. */
  personName?: (id: string) => string;
  /** Posts `code`, `method` and `reference`, for `check`. */
  check: ReviewAction;
  confirm: ReviewAction;
  /** For `stop`. */
  stop: ReviewAction;
  /** For `tell`: shown as long as the person was not told at every address. */
  tellAgain: ReviewAction;
  values?: Readonly<Record<string, string | undefined>>;
  errors?: readonly FormError[];
  now?: Date;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = factorDeskWords(t);
  const r = p.request;
  const state = stateOf(r, p.now ?? new Date());
  const v = p.values ?? {};
  return (
    <DetailPage
      title={w("ui.factor_desk.request", { account: p.accountName })}
      facts={[
        { label: w("ui.factor_desk.col.state"), value: chip(state, w) },
        { label: w("ui.factor_desk.col.asked"), value: at(r.requestedAt) },
        ...(r.check
          ? [
              { label: w("ui.factor_desk.fact.checked"), value: at(r.check.at) },
              {
                label: w("ui.factor_desk.fact.checked_by"),
                value: p.personName?.(r.check.by) ?? r.check.by,
              },
              {
                label: w("ui.factor_desk.fact.method"),
                value: w(`ui.factor_desk.method.${r.check.method}`),
              },
              { label: w("ui.factor_desk.fact.reference"), value: r.check.reference },
            ]
          : []),
        ...(r.confirmed
          ? [
              { label: w("ui.factor_desk.fact.confirmed"), value: at(r.confirmed.at) },
              { label: w("ui.factor_desk.fact.opens"), value: at(r.confirmed.opensAt) },
            ]
          : []),
        { label: w("ui.factor_desk.col.until"), value: at(r.expiresAt) },
      ]}
      t={t}
    >
      {r.confirmed?.byPlatform && !r.confirmed.noticed ? (
        <Box title={w("ui.factor_desk.notice.title")}>
          <p>{w("ui.factor_desk.notice.why")}</p>
          <Posted a={p.tellAgain}>
            <Button type="submit" variant="primary" t={t}>
              {w("ui.factor_desk.notice.submit")}
            </Button>
          </Posted>
        </Box>
      ) : null}
      {state === "check" ? (
        <Box title={w("ui.factor_desk.check.title")}>
          <p>{w("ui.factor_desk.check.why")}</p>
          <ErrorSummary errors={p.errors ?? []} t={t} />
          <Posted a={p.check}>
            <Field
              id="code"
              label={w("ui.factor_desk.check.code")}
              hint={w("ui.factor_desk.check.code_hint")}
              helpKey={HELP}
              required
              maxLength={20}
              autoComplete="off"
              defaultValue={v["code"]}
              error={errorOf(p.errors, "code")}
              t={t}
            />
            <SelectField
              id="method"
              label={w("ui.factor_desk.fact.method")}
              helpKey={HELP}
              options={[
                { value: "", label: w("ui.factor_desk.check.choose") },
                ...METHODS.map((m) => ({ value: m, label: w(`ui.factor_desk.method.${m}`) })),
              ]}
              defaultValue={v["method"]}
              required
              error={errorOf(p.errors, "method")}
              t={t}
            />
            <Field
              id="reference"
              label={w("ui.factor_desk.check.reference")}
              hint={w("ui.factor_desk.check.reference_hint")}
              helpKey={HELP}
              required
              minLength={3}
              maxLength={200}
              defaultValue={v["reference"]}
              error={errorOf(p.errors, "reference")}
              t={t}
            />
            <Button type="submit" variant="primary" t={t}>
              {w("ui.factor_desk.check.submit")}
            </Button>
          </Posted>
        </Box>
      ) : null}
      {state === "confirm" ? (
        <Box title={w("ui.factor_desk.confirm.title")}>
          {r.check!.by === p.viewerId ? (
            <p>{w("ui.factor_desk.confirm.own")}</p>
          ) : (
            <>
              <p>{w("ui.factor_desk.confirm.why")}</p>
              <Posted a={p.confirm}>
                <Button type="submit" variant="primary" t={t}>
                  {w("ui.factor_desk.confirm.submit")}
                </Button>
              </Posted>
            </>
          )}
        </Box>
      ) : null}
      <Box title={w("ui.factor_desk.stop.title")}>
        <p>{w("ui.factor_desk.stop.why")}</p>
        <Posted a={p.stop}>
          <Button type="submit" t={t}>
            {w("ui.factor_desk.stop.submit")}
          </Button>
        </Posted>
      </Box>
    </DetailPage>
  );
}
