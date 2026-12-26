// The screens of an incident at the provider (PR-FBX-111).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  ProviderIncidentNotice,
  ProviderIncidentView,
} from "@infrabyx/contracts/provider-incident";
import {
  IncidentNoticesPage,
  messages,
  ProviderIncidentForm,
  providerIncidentFrom,
  ProviderIncidentNoticeForm,
  providerIncidentNoticeFrom,
  ProviderIncidentNoticeReview,
  ProviderIncidentPage,
  ProviderIncidentWithdrawForm,
  ProviderIncidentsPage,
} from "../index.js";
import { INCIDENT_DRAFT_WORDS } from "../i18n/incident-words.js";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const T = [
  { id: "tnt_a", name: "Alpha" },
  { id: "tnt_b", name: "Beta" },
];
const view: ProviderIncidentView = {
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
  waiting: [
    {
      tenantId: "tnt_b",
      requestId: "apr_1",
      writtenBy: "usr_one",
      writtenAt: "2026-12-26T06:10:00.000Z",
    },
  ],
};
const notice: ProviderIncidentNotice = {
  id: "pnt_1",
  incidentId: view.incidentId,
  seq: 1,
  detectedAt: view.detectedAt,
  dueAt: view.noticeDueAt,
  notifiedAt: "2026-12-26T07:00:00.000Z",
  late: true,
  reportDueAt: "2026-12-26T10:00:00.000Z",
  severity: "SEV2",
  class: "DATA_BREACH",
  status: "OPEN",
  affectedData: ["CONTACT_DETAILS"],
  known: "A copy was in the wrong place.\n\nIt was there for <ten> minutes.",
  notKnown: "Whether anybody read it.",
  opened: ["case_1"],
};

describe("the incident screens (PR-FBX-111)", () => {
  it("lists incidents with how many were told and the most urgent clock, in words", () => {
    const out = html(
      <ProviderIncidentsPage incidents={[view]} hrefFor={(id) => `/i/${id}`} recordHref="/i/new" />,
    );
    expect(out).toContain(`href="/i/${view.incidentId}"`);
    expect(out).toContain("1 of 2");
    expect(out).toContain("Overdue</span>");
    expect(out).toContain("26 Dec 2026, 09:30 IST");
    expect(
      html(<ProviderIncidentsPage incidents={[]} hrefFor={String} recordHref="/n" />),
    ).toContain("No incidents recorded");
  });

  it("shows each customer's clock, and a notice that waits to everybody but its writer", () => {
    const page = (viewerId: string) =>
      html(
        <ProviderIncidentPage
          incident={view}
          tenantName={(id) => T.find((x) => x.id === id)!.name}
          reviewHref={(t, r) => `/review/${t}/${r}`}
          viewerId={viewerId}
        />,
      );
    expect(page("usr_two")).toContain('href="/review/tnt_b/apr_1"');
    expect(page("usr_two")).toContain("Told 26 Dec 2026, 10:30 IST");
    expect(page("usr_one")).not.toContain("/review/");
    expect(page("usr_one")).toContain("a different person must approve it");
  });

  it("marks a customer recorded by mistake, and leaves it out of the count and the clock", () => {
    const [told, wrong] = view.tenants;
    const incident = {
      ...view,
      waiting: [],
      tenants: [told!, { ...wrong!, overdue: false, withdrawn: true }],
    };
    const list = html(
      <ProviderIncidentsPage incidents={[incident]} hrefFor={(id) => id} recordHref="/i/new" />,
    );
    expect(list).toContain("1 of 1");
    expect(list).toContain("All told");
    const page = html(
      <ProviderIncidentPage
        incident={incident}
        tenantName={(id) => id}
        reviewHref={() => "/r"}
        viewerId="usr_two"
      >
        <ProviderIncidentWithdrawForm
          submit={{ action: "/take-out", csrfToken: "c" }}
          tenants={[{ id: "tnt_c", name: "Gamma" }]}
          errors={[{ fieldId: "withdrawReason", message: "Say why" }]}
        />
      </ProviderIncidentPage>,
    );
    expect(page).toContain("Recorded by mistake");
    expect(page).toContain("No notice needed");
    expect(page).toContain('name="tenantIds"');
    expect(page).toContain('name="reason"');
    expect(page).toContain("Say why");
  });

  it("reads what the forms post: India time, the customers and an unticked box", () => {
    const f = new FormData();
    for (const [k, v] of [
      ["detectedAt", "2026-12-26T09:30"],
      ["severity", "SEV2"],
      ["class", "OTHER"],
      ["title", "Backup"],
      ["tenantIds", "tnt_a"],
      ["tenantIds", "tnt_b"],
    ] as const)
      f.append(k, v);
    expect(providerIncidentFrom(f)).toEqual({
      detectedAt: "2026-12-26T09:30:00+05:30",
      severity: "SEV2",
      class: "OTHER",
      title: "Backup",
      tenantIds: ["tnt_a", "tnt_b"],
    });
    f.append("tenantId", "tnt_a");
    f.append("status", "OPEN");
    f.append("known", "x");
    expect(providerIncidentNoticeFrom(f)).toEqual({
      tenantId: "tnt_a",
      severity: "SEV2",
      status: "OPEN",
      affectedData: [],
      known: "x",
      notKnown: "",
      openCase: false,
    });
  });

  it("keeps what was typed and ties each error to its field", () => {
    const out = html(
      <ProviderIncidentForm
        submit={{ action: "/i", csrfToken: "tok" }}
        tenants={T}
        chosen={["tnt_b"]}
        values={{ title: "Backup" }}
        errors={[
          { fieldId: "tenantIds", message: "Choose a customer" },
          { fieldId: "title", message: "Too short" },
        ]}
      />,
    );
    expect(out).toContain('name="csrf" value="tok"');
    expect(out).toContain('href="#tenantIds"');
    expect(out).toContain('id="tenantIds"');
    expect(out).toContain('value="Backup"');
    expect(out.match(/Choose a customer/g)).toHaveLength(2);
    const write = html(
      <ProviderIncidentNoticeForm
        submit={{ action: "/n" }}
        tenants={T}
        severity="SEV3"
        dataCategories={[{ code: "CONTACT_DETAILS", label: "Contact details" }]}
      />,
    );
    expect(write).toMatch(/<option value="SEV3" selected="">/);
    expect(write).not.toContain('name="openCase"');
    // Nothing else is chosen for the operator.
    expect(write.match(/<option value="">Choose one/g)).toHaveLength(3);
    expect(write.match(/ selected=""/g)).toHaveLength(1);
  });

  it("shows the second person what the customer will read", () => {
    const out = html(
      <ProviderIncidentNoticeReview
        notice={{
          tenantId: "tnt_a",
          severity: "SEV2",
          status: "OPEN",
          affectedData: [],
          known: notice.known,
          notKnown: notice.notKnown,
          openCase: true,
          incidentId: view.incidentId,
          detectedAt: view.detectedAt,
        }}
        tenantName="Alpha"
        approve={{ action: "/a", name: "decision", value: "approve" }}
        reject={{ action: "/r" }}
      />,
    );
    expect(out).toContain("<p>It was there for &lt;ten&gt; minutes.</p>");
    expect(out).toContain("None known so far");
    expect(out).toContain("Opened when you approve");
    expect(out).toContain('name="decision" value="approve"');
    expect(out).toContain('name="reason"');
  });

  it("shows a tenant its notices, and RBI's time only to one that reports to RBI", () => {
    const page = (p: Partial<Parameters<typeof IncidentNoticesPage>[0]> = {}) =>
      html(
        <IncidentNoticesPage
          notices={[{ ...notice, id: "pnt_2", seq: 2, late: false }, notice]}
          {...p}
        />,
      );
    const out = page({
      reportsToRbi: true,
      openedLink: (r) => ({ label: `Report ${r}`, href: `/r/${r}` }),
    });
    expect(out).toContain("Data breach, detected 26 Dec 2026, 09:30 IST: update 1");
    expect(out).toContain("26 Dec 2026, 12:30 IST, later than two hours after detection");
    expect(out).toContain("26 Dec 2026, 15:30 IST");
    expect(out).toContain("Contact details");
    expect(out).toContain('href="/r/case_1"');
    expect(page()).not.toContain("RBI");
    expect(page({ notices: [] })).toContain("No incident notices");
    expect(page({ t: messages("hi-IN") })).toContain("डेटा उल्लंघन");
    // A product's own word wins.
    const own = messages("en-IN", { "en-IN": { "ui.incident.class.DATA_BREACH": "Leak" } });
    expect(page({ t: own })).toContain("Leak, detected");
  });

  it("has a Hindi word with the same placeholders for all that a tenant reads", () => {
    const en = messages("en-IN");
    expect(en.t("ui.incident.notice.known")).toBe("ui.incident.notice.known");
    for (const [k, v] of Object.entries(INCIDENT_DRAFT_WORDS))
      expect(v, k).toMatch(/[\u0900-\u097f]/);
    const hi = html(
      <IncidentNoticesPage
        notices={[notice, { ...notice, id: "x", seq: 2 }]}
        dataLabel={() => "संपर्क"}
        reportsToRbi
        t={messages("hi-IN")}
      />,
    );
    const latin = hi.replace(/<[^>]*>/g, " ").match(/\b[A-Za-z]{4,}\b/g) ?? [];
    expect(latin.filter((x) => !`${notice.known} ${notice.notKnown}`.includes(x))).toEqual([]);
  });
});
