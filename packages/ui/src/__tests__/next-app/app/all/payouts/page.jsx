// The payout screens (step 4 of the bank payouts), each rendered once by a server component. Invented data.
import {
  PayoutDifferencePage,
  PayoutDifferencesPage,
  PayoutPage,
  PayoutReleasePage,
  PayoutsPage,
} from "@infrabyx/ui";

export const dynamic = "force-dynamic";

const post = { action: "/save", csrfToken: "tok" };
const payout = {
  id: "req_1",
  receiver: "Asha Rao",
  account: "\u20266789",
  amountMinor: 50000000,
  paidFrom: "Disbursements",
  mode: "NEFT",
  purpose: "Loan 9, first part",
  askedBy: { id: "usr_1", name: "Ravi" },
  askedAt: "2026-12-30T06:00:00.000Z",
  state: "waits",
  utr: null,
};
const stopped = { by: "Ravi", at: "2026-12-30T07:00:00.000Z" };
const difference = {
  id: "pdf_1",
  kind: "paid_twice",
  payoutId: "ipbp_1",
  lineRef: "S-101",
  bookedOn: "2026-12-28",
  expectedMinor: 50000000,
  foundMinor: 50000000,
  foundAt: "2026-12-30T03:00:00.000Z",
};

export default function Page() {
  return (
    <main>
      <PayoutsPage
        payouts={[payout]}
        hrefFor={(id) => `/payouts/${id}`}
        stopped={stopped}
        askRelease={post}
        differences={{ count: 1, href: "/differences" }}
        comparedUpTo="2026-12-29"
      />
      <PayoutPage payout={payout} viewerId="usr_2" approve={post} decline={post} />
      <PayoutReleasePage
        stopped={stopped}
        askedBy={payout.askedBy}
        viewerId="usr_2"
        approve={post}
        decline={post}
      />
      <PayoutDifferencesPage
        differences={[difference]}
        hrefFor={(id) => `/differences/${id}`}
        comparedUpTo="2026-12-29"
      />
      <PayoutDifferencePage difference={difference} payoutHref="/payouts/req_1" close={post} />
    </main>
  );
}
