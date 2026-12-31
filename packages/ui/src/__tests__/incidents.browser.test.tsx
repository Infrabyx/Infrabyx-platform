// @vitest-environment node
// The operators' screens in a real browser: incidents (PR-FBX-111), the reset of second factors
// (R1-D-661), the page "Connections" (R1-D-760) and the payout screens (R1-D-785): no axe finding and no sideways scrolling, on a
// desktop and on a phone.
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import type { ReactNode } from "react";
import { chromium, type Browser } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ProviderIncidentNotice,
  ProviderIncidentView,
} from "@infrabyx/contracts/provider-incident";
import type { CustomerFactorDeskRequest } from "@infrabyx/contracts";
import { PAYOUT_DIFFERENCES } from "@infrabyx/contracts/ports";
import {
  ConnectionChoiceForm,
  ConnectionsPage,
  PayoutDifferencePage,
  PayoutDifferencesPage,
  PayoutPage,
  PayoutReleasePage,
  PayoutsPage,
  type PayoutDifferenceView,
  type PayoutView,
  CustomerFactorResetPage,
  CustomerFactorResetsPage,
  IncidentNoticesPage,
  messages,
  type ConnectionView,
  ProviderIncidentForm,
  ProviderIncidentNoticeForm,
  ProviderIncidentNoticeReview,
  ProviderIncidentPage,
  ProviderIncidentsPage,
  ProviderIncidentTenantsForm,
  ProviderIncidentWithdrawForm,
} from "../index.js";
import { COMPONENT_CSS } from "../styles.js";
import { themeCss } from "../tokens/css.js";

function findChromium(): string | undefined {
  const env = process.env["IPB_CHROMIUM"];
  if (env && existsSync(env)) return env;
  for (const root of ["/opt/pw-browsers", `${process.env["HOME"] ?? ""}/.cache/ms-playwright`]) {
    if (!existsSync(root)) continue;
    for (const d of readdirSync(root)
      .filter((x) => /^chromium-\d+$/.test(x))
      .sort()
      .reverse())
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"])
        if (existsSync(`${root}/${d}/${sub}`)) return `${root}/${d}/${sub}`;
  }
  return ["/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
}
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ executablePath: findChromium()! });
});
afterAll(() => browser?.close());

const T = [
  { id: "tnt_a", name: "Alpha Services" },
  { id: "tnt_b", name: "Beta Services" },
];
const incident: ProviderIncidentView = {
  incidentId: "pic_01JB0000000000000000000001",
  detectedAt: "2026-12-26T04:00:00.000Z",
  noticeDueAt: "2026-12-26T06:00:00.000Z",
  severity: "SEV2",
  class: "DATA_BREACH",
  title: "Backup copied to a wrong place",
  tenants: [
    {
      tenantId: "tnt_a",
      notifiedAt: "2026-12-26T05:00:00.000Z",
      late: false,
      overdue: false,
      withdrawn: false,
      status: "OPEN",
      notices: 1,
    },
    {
      tenantId: "tnt_b",
      notifiedAt: null,
      late: false,
      overdue: true,
      withdrawn: false,
      status: null,
      notices: 0,
    },
  ],
  waiting: ["usr_one", "usr_two"].map((writtenBy, i) => ({
    tenantId: T[i]!.id,
    requestId: `apr_${i}`,
    writtenBy,
    writtenAt: "2026-12-26T06:10:00.000Z",
  })),
};
const notice: ProviderIncidentNotice = {
  id: "pnt_1",
  incidentId: incident.incidentId,
  seq: 1,
  detectedAt: incident.detectedAt,
  dueAt: incident.noticeDueAt,
  notifiedAt: "2026-12-26T07:00:00.000Z",
  late: true,
  reportDueAt: "2026-12-26T10:00:00.000Z",
  severity: "SEV2",
  class: "DATA_BREACH",
  status: "OPEN",
  affectedData: ["CONTACT_DETAILS", "LOAN_ACCOUNTS"],
  known: "A copy of a backup was in the wrong place.\n\nIt was there for ten minutes.",
  notKnown: "Whether anybody read it.",
  opened: ["case_1"],
};
const post = { action: "/x", csrfToken: "tok" };
const reset: CustomerFactorDeskRequest = {
  resetId: "AAAAAAAAAAAAAAAAAAAAAA",
  userId: "usr_1",
  requestedAt: "2026-12-26T04:00:00.000Z",
  expiresAt: "2027-01-05T06:00:00.000Z",
};
const checkedReset: CustomerFactorDeskRequest = {
  ...reset,
  check: {
    by: "usr_one",
    at: "2026-12-26T05:00:00.000Z",
    method: "registered_address",
    reference: "case 4711",
  },
};
const resetPage = (request: CustomerFactorDeskRequest, over: object = {}) => (
  <CustomerFactorResetPage
    request={request}
    accountName="Account 7"
    viewerId="usr_two"
    check={post}
    confirm={post}
    stop={post}
    tellAgain={post}
    now={new Date("2026-12-28T04:00:00.000Z")}
    {...over}
  />
);
const connections: ConnectionView[] = [
  {
    service: "credit_bureau",
    chosen: true,
    inUse: "cibil",
    vendors: [
      { adapter: "cibil", name: "TransUnion CIBIL", state: "ready", tried: true, place: 1 },
      { adapter: "crif", name: "CRIF High Mark", state: "not_tried", tried: false, place: 2 },
      { adapter: "equifax", name: "Equifax", state: "off", tried: false, place: null },
      { adapter: "experian", name: "Experian", state: "not_built", tried: false, place: null },
    ],
  },
  {
    service: "sms",
    chosen: false,
    inUse: "msg91",
    vendors: [
      { adapter: "msg91", name: "MSG91", state: "ready", tried: true, place: 1 },
      { adapter: "gupshup-sms", name: "Gupshup", state: "ready", tried: true, place: 2 },
    ],
  },
  { service: "kyc_ckyc", chosen: false, inUse: null, vendors: [] },
];
const payout: PayoutView = {
  id: "req_1",
  receiver: "Asha Rao",
  account: "\u20266789",
  amountMinor: 5_00_000_00,
  paidFrom: "Disbursements",
  mode: "NEFT",
  purpose: "Loan 9, first part",
  askedBy: { id: "usr_1", name: "Ravi" },
  askedAt: "2026-12-30T06:00:00.000Z",
  state: "waits",
  utr: null,
};
const difference: PayoutDifferenceView = {
  id: "pdf_1",
  kind: "paid_twice",
  payoutId: `ipbp_${"a1".repeat(16)}`,
  lineRef: "S-101",
  bookedOn: "2026-12-28",
  expectedMinor: 5_00_000_00,
  foundMinor: 5_00_000_00,
  foundAt: "2026-12-30T03:00:00.000Z",
};
const payoutsPage = (t?: ReturnType<typeof messages>) => (
  <PayoutsPage
    payouts={(
      [
        "waits",
        "approved",
        "on_its_way",
        "unclear",
        "paid",
        "failed",
        "returned",
        "declined",
        "withdrawn",
        "expired",
      ] as const
    ).map((state, i) => ({ ...payout, id: `req_${i}`, state }))}
    hrefFor={(id) => `/payouts/${id}`}
    {...(t
      ? { stop: post, comparedUpTo: "2026-12-29" }
      : {
          stopped: { by: "Ravi", at: "2026-12-30T07:00:00.000Z" },
          askRelease: post,
          differences: { count: 2, href: "/differences" },
          comparedUpTo: "2026-12-29",
        })}
    {...(t ? { t } : {})}
  />
);
const connectionsPage = (t?: ReturnType<typeof messages>) => (
  <ConnectionsPage
    connections={connections}
    test={post}
    results={{
      cibil: { status: "up", at: "2026-12-29T10:00:00.000Z" },
      msg91: { status: "down", at: "2026-12-29T10:00:00.000Z" },
    }}
    changeHref={(s) => `/change/${s}`}
    waitingHref={(s) => (s === "sms" ? "/check/1" : undefined)}
    {...(t ? { t } : {})}
  />
);
const PAGES: Record<string, { el: ReactNode; lang?: string }> = {
  list: {
    el: (
      <ProviderIncidentsPage incidents={[incident]} hrefFor={(id) => `/i/${id}`} recordHref="/n" />
    ),
  },
  record: {
    el: (
      <ProviderIncidentForm
        submit={post}
        tenants={T}
        errors={[{ fieldId: "tenantIds", message: "Choose a customer" }]}
      />
    ),
  },
  incident: {
    el: (
      <ProviderIncidentPage
        incident={incident}
        tenantName={(id) => T.find((x) => x.id === id)!.name}
        reviewHref={(t, r) => `/review/${t}/${r}`}
        viewerId="usr_one"
      >
        <ProviderIncidentNoticeForm
          submit={post}
          tenants={T}
          severity="SEV2"
          dataCategories={[{ code: "CONTACT_DETAILS", label: "Contact details" }]}
          canOpenCase
        />
        <ProviderIncidentTenantsForm submit={post} tenants={[{ id: "tnt_c", name: "Gamma" }]} />
        <ProviderIncidentWithdrawForm submit={post} tenants={[{ id: "tnt_c", name: "Gamma" }]} />
      </ProviderIncidentPage>
    ),
  },
  review: {
    el: (
      <ProviderIncidentNoticeReview
        notice={{ ...notice, tenantId: "tnt_a", openCase: true }}
        tenantName="Alpha Services"
        approve={post}
        reject={post}
      />
    ),
  },
  notices: {
    el: (
      <IncidentNoticesPage
        notices={[{ ...notice, id: "pnt_2", seq: 2, late: false, status: "CLOSED" }, notice]}
        reportsToRbi
        openedLink={() => ({ label: "Draft report", href: "/r/1" })}
      />
    ),
  },
  resets: {
    el: (
      <CustomerFactorResetsPage
        requests={[reset, checkedReset]}
        accountName={(id) => `Account ${id}`}
        hrefFor={(id) => `/r/${id}`}
        now={new Date("2026-12-28T04:00:00.000Z")}
      />
    ),
  },
  "reset-check": {
    el: resetPage(reset, { errors: [{ fieldId: "reference", message: "Enter the case number" }] }),
  },
  "reset-confirm": { el: resetPage(checkedReset) },
  "reset-not-told": {
    el: resetPage({
      ...checkedReset,
      confirmed: {
        at: "2026-12-26T06:00:00.000Z",
        opensAt: "2026-12-29T06:00:00.000Z",
        byPlatform: true,
        noticed: false,
      },
    }),
  },
  connections: { el: connectionsPage() },
  "connections-hi": { el: connectionsPage(messages("hi-IN")), lang: "hi" },
  "connection-choice": {
    el: (
      <ConnectionChoiceForm
        connection={connections[0]!}
        submit={post}
        order={["cibil", "cibil"]}
        errors={[{ fieldId: "choice2", message: "Choose each vendor once" }]}
      />
    ),
  },
  payouts: { el: payoutsPage() },
  "payouts-hi": { el: payoutsPage(messages("hi-IN")), lang: "hi" },
  payout: {
    el: <PayoutPage payout={payout} viewerId="usr_2" approve={post} decline={post} />,
  },
  "payout-release": {
    el: (
      <PayoutReleasePage
        stopped={{ by: "Ravi", at: "2026-12-30T07:00:00.000Z" }}
        askedBy={payout.askedBy}
        viewerId="usr_2"
        approve={post}
        decline={post}
      />
    ),
  },
  "payout-differences": {
    el: (
      <PayoutDifferencesPage
        differences={PAYOUT_DIFFERENCES.map((kind, i) => ({ ...difference, id: `d${i}`, kind }))}
        hrefFor={(id) => `/d/${id}`}
        comparedUpTo="2026-12-29"
      />
    ),
  },
  "payout-difference": {
    el: (
      <PayoutDifferencePage
        difference={difference}
        payoutHref="/p/1"
        close={post}
        errors={[{ fieldId: "reason", message: "Choose what it was" }]}
      />
    ),
  },
  "notices-hi": {
    el: <IncidentNoticesPage notices={[notice]} reportsToRbi t={messages("hi-IN")} />,
    lang: "hi",
  },
};

describe("the operators' screens in a browser", () => {
  for (const [name, { el, lang = "en" }] of Object.entries(PAGES))
    for (const width of [1280, 375])
      it(`${name} at ${width} px`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        try {
          await page.setContent(
            `<!doctype html><html lang="${lang}"><head><title>Incidents</title><meta name="viewport" content="width=device-width"><style>${themeCss("FBX")}${COMPONENT_CSS}</style></head><body class="ibx"><main style="padding:16px">${renderToStaticMarkup(el)}</main></body></html>`,
          );
          const shots = process.env["IPB_SHOTS"];
          if (shots)
            await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true });
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            ),
          ).toBe(0);
          await page.addScriptTag({ path: AXE });
          const found = await page.evaluate(async () => {
            const axe = (
              globalThis as unknown as {
                axe: {
                  run(): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }>;
                };
              }
            ).axe;
            return (await axe.run()).violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`);
          });
          expect(found).toEqual([]);
        } finally {
          await page.close();
        }
      });
});
