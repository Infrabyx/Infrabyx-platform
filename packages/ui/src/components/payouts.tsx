// The payout screens (step 4 of the bank payouts; R1-D-785): the list, one payout with its approval, the
// stop with its release, and the differences with the bank statement. Server components with no script,
// built as the page "Connections" is. The service decides who may do what; a screen only shows it.
import type {
  PayoutClosing,
  PayoutDifferenceKind,
  PayoutMode,
  PayoutState,
} from "@infrabyx/contracts/ports";
import { PAYOUT_CLOSINGS } from "@infrabyx/contracts/ports";
import { amountInWordsInr, formatAmountInr, formatDate } from "../i18n/format.js";
import { messages, type Messages } from "../i18n/messages.js";
import type { Words } from "../i18n/own-words.js";
import { payoutWords, type PayoutWord } from "../i18n/payout-words.js";
import { StatusChip } from "./blocks.js";
import type { ReviewAction } from "./changes.js";
import { DataTable } from "./data.js";
import { Button, ButtonLink, ErrorSummary, SelectField } from "./forms.js";
import { Banner } from "./notices.js";
import { at, Box, errorOf, Posted, type FormError } from "./operator-parts.js";
import { EmptyState } from "./states.js";
import { DetailPage, ListPage } from "./templates.js";

const en = messages("en-IN");
const HELP = "hlp.int.payouts";

/** What a person sees of a payout. Only `paid` is paid. */
export type PayoutViewState =
  | "waits"
  | "approved"
  | "on_its_way"
  | "unclear"
  | "paid"
  | "failed"
  | "returned"
  | "declined"
  | "withdrawn"
  | "expired";

const TONE = {
  waits: "warning",
  approved: "info",
  on_its_way: "info",
  unclear: "danger",
  paid: "success",
  failed: "neutral",
  returned: "danger",
  declined: "neutral",
  withdrawn: "neutral",
  expired: "neutral",
} as const;
/** The states of a request at the approvals engine while nothing was sent. Every other word is unclear. */
const NOT_SENT: Readonly<Record<string, PayoutViewState>> = {
  pending: "waits",
  approved: "approved",
  rejected: "declined",
  cancelled: "withdrawn",
  expired: "expired",
};

/**
 * The state for the screen. What is not known for sure is "unclear", never "not paid" and never "not sent".
 *
 * - `approval`: the state of the request at the approvals engine.
 * - `sent`: whether it may have left, from the payout's record or from `getStatus`: only `not_sent` and
 *   `not_found` mean false. When you cannot tell, it is true.
 * - `payout`: the vendor's last answer.
 * - `unresolved`: the last call ended in `IPB-PORT-002` that is not `definite`, and no final answer came
 *   before it; or its reason is `payout_mismatch` or `seen_before`.
 * - `difference`: a difference of this payout is open.
 */
export function payoutViewState(o: {
  approval: string;
  sent: boolean;
  payout?: PayoutState | undefined;
  unresolved?: boolean;
  difference?: boolean;
}): PayoutViewState {
  if (o.unresolved || o.difference) return "unclear";
  if (o.payout === "settled") return "paid";
  if (o.payout === "reversed") return "returned";
  if (o.payout === "failed") return "failed";
  if (o.payout) return "on_its_way";
  if (o.sent) return "unclear";
  return NOT_SENT[o.approval] ?? "unclear";
}

export interface PayoutView {
  /** The product's number of the request. */
  id: string;
  receiver: string;
  /** The end of the account's number, as `…6789`. Never the whole number. */
  account: string;
  amountMinor: number;
  /** The name of the account that pays, and the way: both are part of what is approved. */
  paidFrom: string;
  mode: PayoutMode;
  purpose: string;
  /** The id of the person who asked, and the name to show. */
  askedBy: { id: string; name: string };
  askedAt: string;
  /** Who approved it so far. */
  approvedBy?: readonly { id: string; name: string }[] | undefined;
  state: PayoutViewState;
  /** The bank's reference, once paid. */
  utr: string | null;
}

export interface PayoutStopView {
  by: string;
  at: string;
}

const chip = (s: PayoutViewState, w: (k: PayoutWord) => string) => (
  <StatusChip tone={TONE[s]}>{w(`ui.payout.state.${s}`)}</StatusChip>
);

const comparedText = (day: string | undefined, w: Words<PayoutWord>) =>
  day ? w("ui.payout.compared", { day: formatDate(day) }) : w("ui.payout.never_compared");
/** How far the comparison came. */
function Compared(p: { day: string | undefined; late: boolean | undefined; w: Words<PayoutWord> }) {
  const text = comparedText(p.day, p.w);
  return p.late ? (
    <Banner tone="warning" name={p.w("ui.payout.late")}>
      {text}
    </Banner>
  ) : (
    <p>{text}</p>
  );
}

/** Every payout of one account, with its stop. */
export function PayoutsPage(p: {
  payouts: readonly PayoutView[];
  hrefFor: (id: string) => string;
  /** The open stop, when there is one. */
  stopped?: PayoutStopView | undefined;
  /** Where the stop button posts. Without it this person sees no button. */
  stop?: ReviewAction | undefined;
  /** Where the request to release is asked for, while payouts are stopped. */
  askRelease?: ReviewAction | undefined;
  /** The page with `PayoutReleasePage`, once somebody asked. */
  releaseHref?: string | undefined;
  /** The open differences with the bank statement, and their page. */
  differences?: { count: number; href: string } | undefined;
  /** The last day that was compared (`PayoutComparison.lastDay`). */
  comparedUpTo?: string | undefined;
  /** The comparison did not run when it should have. */
  comparisonLate?: boolean | undefined;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = payoutWords(t);
  const compared = comparedText(p.comparedUpTo, w);
  return (
    <ListPage title={w("ui.payout.title")} description={w("ui.payout.description")} t={t}>
      {p.stopped ? (
        <Banner
          tone="danger"
          name={w("ui.payout.stopped")}
          action={
            p.releaseHref ? (
              <ButtonLink href={p.releaseHref}>{w("ui.payout.release.review")}</ButtonLink>
            ) : p.askRelease ? (
              <Posted a={p.askRelease}>
                <Button type="submit" t={t}>
                  {w("ui.payout.release.ask")}
                </Button>
              </Posted>
            ) : undefined
          }
        >
          {w("ui.payout.stopped_by", { person: p.stopped.by, at: at(p.stopped.at) })}
        </Banner>
      ) : null}
      {p.differences?.count ? (
        <Banner
          tone="warning"
          name={w("ui.payout.differences", { n: p.differences.count })}
          action={
            <ButtonLink href={p.differences.href}>{w("ui.payout.differences.show")}</ButtonLink>
          }
        >
          {p.comparisonLate ? `${w("ui.payout.late")} ${compared}` : compared}
        </Banner>
      ) : (
        <Compared day={p.comparedUpTo} late={p.comparisonLate} w={w} />
      )}
      <DataTable
        caption={w("ui.payout.title")}
        columns={[
          { key: "receiver", header: w("ui.payout.col.receiver"), rowHeader: true },
          { key: "amount", header: w("ui.payout.col.amount"), numeric: true },
          { key: "purpose", header: w("ui.payout.col.purpose") },
          { key: "asked", header: w("ui.payout.col.asked") },
          { key: "state", header: w("ui.payout.col.state") },
        ]}
        card={{ columns: ["amount", "purpose", "asked"], status: "state" }}
        rowId={(_r, n) => p.payouts[n]!.id}
        rowHref={(_r, n) => p.hrefFor(p.payouts[n]!.id)}
        rows={p.payouts.map((x) => ({
          receiver: x.receiver,
          amount: formatAmountInr(x.amountMinor),
          purpose: x.purpose,
          asked: at(x.askedAt),
          state: chip(x.state, w),
        }))}
        empty={<EmptyState title={w("ui.payout.none")} purpose={w("ui.payout.none_why")} t={t} />}
        t={t}
      />
      {p.stop && !p.stopped ? (
        <Box title={w("ui.payout.stop.title")}>
          <p>{w("ui.payout.stop.why")}</p>
          <Posted a={p.stop}>
            <Button type="submit" variant="danger" t={t}>
              {w("ui.payout.stop.submit")}
            </Button>
          </Posted>
        </Box>
      ) : null}
    </ListPage>
  );
}

/** The two answers of another person: not of who asked, and not twice of the same one. */
function Decision(p: {
  title: string;
  why: string;
  viewerId: string;
  askedBy: { id: string };
  approvedBy?: readonly { id: string }[] | undefined;
  approve?: ReviewAction | undefined;
  decline?: ReviewAction | undefined;
  t: Messages;
}) {
  const w = payoutWords(p.t);
  const no =
    p.askedBy.id === p.viewerId
      ? w("ui.payout.check.own")
      : p.approvedBy?.some((x) => x.id === p.viewerId)
        ? w("ui.payout.check.done")
        : !p.approve && !p.decline
          ? w("ui.payout.check.other")
          : null;
  return (
    <Box title={p.title}>
      {no ? (
        <p>{no}</p>
      ) : (
        <>
          <p>{p.why}</p>
          <div className="ibx-review__actions">
            {p.approve ? (
              <Posted a={p.approve}>
                <Button type="submit" variant="primary" t={p.t}>
                  {w("ui.payout.check.approve")}
                </Button>
              </Posted>
            ) : null}
            {p.decline ? (
              <Posted a={p.decline}>
                <Button type="submit" t={p.t}>
                  {w("ui.payout.check.decline")}
                </Button>
              </Posted>
            ) : null}
          </div>
        </>
      )}
    </Box>
  );
}

/** One payout: what is paid to whom, the approval while it waits, and how it stands. */
export function PayoutPage(p: {
  payout: PayoutView;
  /** The person who looks, by the same kind of id as `askedBy`: who asked for it does not approve it. */
  viewerId: string;
  /** Only for a person who has the right to approve. */
  approve?: ReviewAction | undefined;
  decline?: ReviewAction | undefined;
  /** The page of its open difference with the bank statement. */
  differenceHref?: string | undefined;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = payoutWords(t);
  const x = p.payout;
  return (
    <DetailPage
      title={w("ui.payout.one", { receiver: x.receiver })}
      facts={[
        { label: w("ui.payout.col.state"), value: chip(x.state, w) },
        { label: w("ui.payout.col.receiver"), value: x.receiver },
        { label: w("ui.payout.fact.account"), value: x.account },
        { label: w("ui.payout.col.amount"), value: formatAmountInr(x.amountMinor) },
        {
          label: w("ui.payout.fact.words"),
          value: amountInWordsInr(x.amountMinor, /^hi\b/.test(t.locale) ? "hi-IN" : "en-IN"),
        },
        { label: w("ui.payout.fact.from"), value: x.paidFrom },
        { label: w("ui.payout.fact.way"), value: x.mode },
        { label: w("ui.payout.col.purpose"), value: x.purpose },
        { label: w("ui.payout.fact.asked_by"), value: x.askedBy.name },
        { label: w("ui.payout.col.asked"), value: at(x.askedAt) },
        ...(x.approvedBy?.length
          ? [
              {
                label: w("ui.payout.fact.approved_by"),
                value: x.approvedBy.map((a) => a.name).join(", "),
              },
            ]
          : []),
        ...(x.utr ? [{ label: w("ui.payout.fact.utr"), value: x.utr }] : []),
      ]}
      t={t}
    >
      {x.state === "waits" ? (
        <Decision
          title={w("ui.payout.check.title")}
          why={w("ui.payout.check.why")}
          viewerId={p.viewerId}
          askedBy={x.askedBy}
          approvedBy={x.approvedBy}
          approve={p.approve}
          decline={p.decline}
          t={t}
        />
      ) : null}
      {x.state === "unclear" ? (
        <Box title={w("ui.payout.unclear.title")}>
          <p>{w("ui.payout.unclear.why")}</p>
          {p.differenceHref ? (
            <p>
              <a href={p.differenceHref}>{w("ui.payout.unclear.difference")}</a>
            </p>
          ) : null}
        </Box>
      ) : null}
      {x.state === "returned" ? (
        <Box title={w("ui.payout.returned.title")}>
          <p>{w("ui.payout.returned.why")}</p>
        </Box>
      ) : null}
    </DetailPage>
  );
}

/** The release of a stop, for the second person. */
export function PayoutReleasePage(p: {
  stopped: PayoutStopView;
  /** Who asked for the release. */
  askedBy: { id: string; name: string };
  viewerId: string;
  approvedBy?: readonly { id: string; name: string }[] | undefined;
  approve?: ReviewAction | undefined;
  decline?: ReviewAction | undefined;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = payoutWords(t);
  return (
    <DetailPage
      title={w("ui.payout.release.title")}
      facts={[
        { label: w("ui.payout.release.stopped_by"), value: p.stopped.by },
        { label: w("ui.payout.release.stopped_at"), value: at(p.stopped.at) },
        { label: w("ui.payout.fact.asked_by"), value: p.askedBy.name },
      ]}
      t={t}
    >
      <Decision
        title={w("ui.payout.check.title")}
        why={w("ui.payout.release.why")}
        viewerId={p.viewerId}
        askedBy={p.askedBy}
        approvedBy={p.approvedBy}
        approve={p.approve}
        decline={p.decline}
        t={t}
      />
    </DetailPage>
  );
}

/** `OpenPayoutDifference` of `@infrabyx/connectors/payouts`, with its time as text. */
export interface PayoutDifferenceView {
  id: string;
  kind: PayoutDifferenceKind;
  payoutId: string | null;
  lineRef: string | null;
  /** The day of that line, `YYYY-MM-DD`. */
  bookedOn: string | null;
  expectedMinor: number | null;
  foundMinor: number | null;
  foundAt: string;
}

const amount = (minor: number | null, none: string) =>
  minor === null ? none : formatAmountInr(minor);

/** What the daily comparison found, until a person closed it. */
export function PayoutDifferencesPage(p: {
  differences: readonly PayoutDifferenceView[];
  /** The page with `PayoutDifferencePage`. */
  hrefFor: (id: string) => string;
  /** As on `PayoutsPage`: without them an empty list would look like "all is well". */
  comparedUpTo: string | undefined;
  comparisonLate?: boolean | undefined;
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = payoutWords(t);
  const none = w("ui.payout.difference.unknown");
  return (
    <ListPage
      title={w("ui.payout.difference.title")}
      description={w("ui.payout.difference.description")}
      t={t}
    >
      <Compared day={p.comparedUpTo} late={p.comparisonLate} w={w} />
      <DataTable
        caption={w("ui.payout.difference.title")}
        columns={[
          { key: "kind", header: w("ui.payout.difference.col.kind"), rowHeader: true },
          { key: "expected", header: w("ui.payout.difference.col.expected"), numeric: true },
          { key: "found", header: w("ui.payout.difference.col.found"), numeric: true },
          { key: "at", header: w("ui.payout.difference.col.at") },
        ]}
        card={{ columns: ["expected", "found", "at"] }}
        rowId={(_r, n) => p.differences[n]!.id}
        rowHref={(_r, n) => p.hrefFor(p.differences[n]!.id)}
        rows={p.differences.map((d) => ({
          kind: w(`ui.payout.difference.kind.${d.kind}`),
          expected: amount(d.expectedMinor, none),
          found: amount(d.foundMinor, w("ui.payout.difference.not_seen")),
          at: at(d.foundAt),
        }))}
        empty={
          <EmptyState
            title={w("ui.payout.difference.none")}
            purpose={w("ui.payout.difference.none_why")}
            t={t}
          />
        }
        t={t}
      />
    </ListPage>
  );
}

/** One difference, and how a person closes it. `payoutClosingFrom` reads what it posts. */
export function PayoutDifferencePage(p: {
  difference: PayoutDifferenceView;
  /** The page of the payout, when there is one. */
  payoutHref?: string | undefined;
  /** Posts `reason`. */
  close: ReviewAction;
  errors?: readonly FormError[];
  t?: Messages;
}) {
  const t = p.t ?? en;
  const w = payoutWords(t);
  const d = p.difference;
  const none = w("ui.payout.difference.unknown");
  return (
    <DetailPage
      title={w(`ui.payout.difference.kind.${d.kind}`)}
      facts={[
        {
          label: w("ui.payout.difference.col.payout"),
          value:
            d.payoutId && p.payoutHref ? (
              <a href={p.payoutHref}>{d.payoutId}</a>
            ) : (
              (d.payoutId ?? none)
            ),
        },
        { label: w("ui.payout.difference.col.line"), value: d.lineRef ?? none },
        { label: w("ui.payout.difference.col.expected"), value: amount(d.expectedMinor, none) },
        {
          label: w("ui.payout.difference.col.found"),
          value: amount(d.foundMinor, w("ui.payout.difference.not_seen")),
        },
        ...(d.bookedOn
          ? [{ label: w("ui.payout.difference.col.booked"), value: formatDate(d.bookedOn) }]
          : []),
        { label: w("ui.payout.difference.col.at"), value: at(d.foundAt) },
      ]}
      t={t}
    >
      <Box title={w("ui.payout.difference.close.title")}>
        <p>{w("ui.payout.difference.close.why")}</p>
        <ErrorSummary errors={p.errors ?? []} t={t} />
        <Posted a={p.close}>
          <SelectField
            id="reason"
            label={w("ui.payout.difference.close.reason")}
            helpKey={HELP}
            options={[
              { value: "", label: w("ui.payout.difference.close.choose") },
              ...PAYOUT_CLOSINGS.map((c) => ({
                value: c,
                label: w(`ui.payout.difference.as.${c}`),
              })),
            ]}
            required
            error={errorOf(p.errors, "reason")}
            t={t}
          />
          <Button type="submit" variant="primary" t={t}>
            {w("ui.payout.difference.close.submit")}
          </Button>
        </Posted>
      </Box>
    </DetailPage>
  );
}

/** The reason that `PayoutDifferencePage` posted, or what to say beside its field. */
export function payoutClosingFrom(
  fields: Readonly<Record<string, unknown>>,
  t: Messages = en,
): { reason: PayoutClosing } | { errors: FormError[] } {
  const reason = PAYOUT_CLOSINGS.find((c) => c === fields["reason"]);
  return reason
    ? { reason }
    : {
        errors: [
          { fieldId: "reason", message: payoutWords(t)("ui.payout.difference.close.missing") },
        ],
      };
}
