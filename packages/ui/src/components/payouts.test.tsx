// The payout screens (step 4; R1-D-785): only "paid" is paid, who asked does not approve, and an unclear
// payout is never offered again. Invented data.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PAYOUT_CLOSINGS, PAYOUT_DIFFERENCES } from "@infrabyx/contracts/ports";
import { PAYOUT_DRAFT_WORDS } from "../i18n/payout-words.js";
import { messages } from "../i18n/messages.js";
import {
  payoutClosingFrom,
  PayoutDifferencePage,
  PayoutDifferencesPage,
  PayoutPage,
  PayoutReleasePage,
  PayoutsPage,
  payoutViewState,
  type PayoutDifferenceView,
  type PayoutView,
} from "./payouts.js";

const html = renderToStaticMarkup;
const post = { action: "/save", csrfToken: "tok" };
const payout: PayoutView = {
  id: "req_1",
  receiver: "Asha Rao",
  account: "\u20266789",
  amountMinor: 5_00_000_00,
  paidFrom: "Disbursements",
  mode: "NEFT",
  purpose: "Loan 9",
  askedBy: { id: "usr_1", name: "Ravi" },
  askedAt: "2026-12-30T06:00:00.000Z",
  state: "waits",
  utr: null,
};
const difference: PayoutDifferenceView = {
  id: "pdf_1",
  kind: "unknown_debit",
  payoutId: null,
  lineRef: "S-101",
  bookedOn: "2026-12-28",
  expectedMinor: null,
  foundMinor: 9_00,
  foundAt: "2026-12-30T03:00:00.000Z",
};
const list = (over: Partial<Parameters<typeof PayoutsPage>[0]> = {}) =>
  html(<PayoutsPage payouts={[payout]} hrefFor={(id) => `/p/${id}`} {...over} />);
const one = (over: Partial<PayoutView> = {}, viewerId = "usr_2") =>
  html(
    <PayoutPage
      payout={{ ...payout, ...over }}
      viewerId={viewerId}
      approve={{ ...post, action: "/approve" }}
      decline={{ ...post, action: "/decline" }}
    />,
  );

describe("payoutViewState", () => {
  it.each([
    [{ approval: "pending", sent: false }, "waits"],
    [{ approval: "approved", sent: false }, "approved"],
    [{ approval: "rejected", sent: false }, "declined"],
    [{ approval: "cancelled", sent: false }, "withdrawn"],
    [{ approval: "expired", sent: false }, "expired"],
    // It may have left, whatever became of the request.
    [{ approval: "approved", sent: true }, "unclear"],
    [{ approval: "cancelled", sent: true }, "unclear"],
    [{ approval: "executed", sent: false }, "unclear"],
    [{ approval: "a new word", sent: false }, "unclear"],
    [{ approval: "approved", sent: true, payout: "accepted" }, "on_its_way"],
    [{ approval: "approved", sent: true, payout: "processing" }, "on_its_way"],
    [{ approval: "executed", sent: true, payout: "settled" }, "paid"],
    [{ approval: "approved", sent: true, payout: "failed" }, "failed"],
    [{ approval: "approved", sent: true, payout: "reversed" }, "returned"],
    [{ approval: "expired", sent: true, unresolved: true }, "unclear"],
    [{ approval: "approved", sent: true, payout: "failed", unresolved: true }, "unclear"],
    [{ approval: "approved", sent: true, payout: "settled", unresolved: true }, "unclear"],
    // The bank says something else than the vendor.
    [{ approval: "approved", sent: true, payout: "failed", difference: true }, "unclear"],
    [{ approval: "approved", sent: true, payout: "settled", difference: true }, "unclear"],
    [{ approval: "approved", sent: true, payout: "reversed", difference: true }, "unclear"],
  ] as const)("%j is %s", (o, is) => expect(payoutViewState(o)).toBe(is));
});

describe("PayoutsPage", () => {
  it("shows each payout with its state in words, and links to it", () => {
    const out = list();
    for (const x of ["Asha Rao", "\u20b95,00,000.00", "Loan 9", "Waits for approval"])
      expect(out).toContain(x);
    expect(out).toContain('href="/p/req_1"');
    expect(out).toContain("Not compared with a bank statement yet.");
    expect(list({ payouts: [] })).toContain("No payouts yet");
  });

  it("offers the stop to whom it is given, and the release only while stopped", () => {
    expect(list()).not.toContain("Stop payouts");
    expect(list({ stop: post })).toContain("Stop payouts");
    const stopped = { by: "Ravi", at: "2026-12-30T07:00:00.000Z" };
    const out = list({ stop: post, stopped, askRelease: post });
    expect(out).toContain("Payouts are stopped.");
    expect(out).toContain("Ravi stopped them");
    expect(out).toContain("Ask to release");
    expect(out).not.toContain("Stop payouts");
    const asked = list({ stopped, askRelease: post, releaseHref: "/release" });
    expect(asked).toContain('href="/release"');
    expect(asked).not.toContain("Ask to release");
  });

  it("says how far the comparison came, that it is late, and what waits", () => {
    expect(list({ comparedUpTo: "2026-12-29" })).toContain("up to 29 Dec 2026");
    expect(list({ comparedUpTo: "2026-12-20", comparisonLate: true })).toContain(
      "The daily comparison is late.",
    );
    const out = list({ differences: { count: 2, href: "/d" }, comparisonLate: true });
    expect(out).toContain("Differences with the bank statement: 2");
    expect(out).toContain('href="/d"');
    expect(out).toContain("The daily comparison is late.");
  });
});

describe("PayoutPage", () => {
  it("lets the second person decide, and not the one who asked", () => {
    const out = one();
    expect(out).toContain('action="/approve"');
    expect(out).toContain('action="/decline"');
    expect(out).toContain("Rupees five lakh only");
    const own = one({}, "usr_1");
    expect(own).not.toContain('action="/approve"');
    expect(own).not.toContain('action="/decline"');
    expect(own).toContain("Another person has to approve it");
    // Who approved once does not approve twice, and who may not approve sees no button.
    const twice = one({ approvedBy: [{ id: "usr_2", name: "Meena" }] });
    expect(twice).not.toContain("<form");
    expect(twice).toContain("You approved this");
    expect(twice).toContain("Meena");
    expect(html(<PayoutPage payout={payout} viewerId="usr_3" />)).not.toContain("<form");
    // Both are part of what is approved.
    expect(out).toContain("Disbursements");
    expect(out).toContain("NEFT");
  });

  it("offers nothing once it was decided, and warns where money may have left", () => {
    for (const state of [
      "approved",
      "on_its_way",
      "unclear",
      "paid",
      "failed",
      "returned",
    ] as const)
      expect(one({ state })).not.toContain("<form");
    expect(one({ state: "unclear" })).toContain("Do not pay this again");
    expect(one({ state: "returned" })).toContain("First find the money on the bank statement");
    expect(
      html(
        <PayoutPage
          payout={{ ...payout, state: "unclear" }}
          viewerId="usr_2"
          differenceHref="/d/1"
        />,
      ),
    ).toContain('href="/d/1"');
    expect(one({ state: "paid", utr: "HDFCN5202612" })).toContain("HDFCN5202612");
  });

  it("the release of a stop has the same rule", () => {
    const page = (viewerId: string) =>
      html(
        <PayoutReleasePage
          stopped={{ by: "Ravi", at: "2026-12-30T07:00:00.000Z" }}
          askedBy={{ id: "usr_1", name: "Meena" }}
          viewerId={viewerId}
          approve={post}
          decline={post}
        />,
      );
    expect(page("usr_2")).toContain("<form");
    expect(page("usr_1")).not.toContain("<form");
  });
});

describe("the differences", () => {
  it("lists them in words, and says when there is none", () => {
    const page = (differences: PayoutDifferenceView[]) =>
      html(
        <PayoutDifferencesPage
          differences={differences}
          hrefFor={(id) => `/d/${id}`}
          comparedUpTo={undefined}
          comparisonLate
        />,
      );
    expect(page([difference])).toContain("Money left, and no payout explains it");
    expect(page([difference])).toContain("\u20b99.00");
    // An empty list says how much was compared: here nothing.
    expect(page([])).toContain("No open differences");
    expect(page([])).toContain("Not compared with a bank statement yet.");
    expect(page([])).toContain("The daily comparison is late.");
  });

  it("closes one with a reason of the list only", () => {
    const out = html(<PayoutDifferencePage difference={difference} close={post} />);
    for (const c of PAYOUT_CLOSINGS) expect(out).toContain(`value="${c}"`);
    expect(payoutClosingFrom({ reason: "explained" })).toEqual({ reason: "explained" });
    for (const reason of [undefined, "", "because", ["explained"]])
      expect(payoutClosingFrom({ reason })).toMatchObject({ errors: [{ fieldId: "reason" }] });
    const linked = { ...difference, payoutId: "ipbp_1" };
    expect(
      html(<PayoutDifferencePage difference={linked} payoutHref="/p/1" close={post} />),
    ).toContain('href="/p/1"');
  });

  it("has words for every kind, in Hindi too", () => {
    const hi = messages("hi-IN");
    for (const kind of PAYOUT_DIFFERENCES) {
      const out = html(<PayoutDifferencePage difference={{ ...difference, kind }} close={post} />);
      expect(out).not.toContain("ui.payout");
      expect(
        html(<PayoutDifferencePage difference={{ ...difference, kind }} close={post} t={hi} />),
      ).toContain(PAYOUT_DRAFT_WORDS[`ui.payout.difference.kind.${kind}`]);
    }
  });
});
