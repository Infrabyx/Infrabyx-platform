// The screens of an incident at the provider (PR-FBX-111), each rendered once by a server component.
// Synthetic and generic data.
import {
  IncidentNoticesPage,
  ProviderIncidentForm,
  ProviderIncidentNoticeForm,
  ProviderIncidentNoticeReview,
  ProviderIncidentPage,
  ProviderIncidentsPage,
  ProviderIncidentTenantsForm,
  ProviderIncidentWithdrawForm,
} from "@infrabyx/ui";
import { BusinessDateTimePicker } from "@infrabyx/ui/date-picker";

export const dynamic = "force-dynamic";

const post = { action: "/save", csrfToken: "tok" };
const tenants = [{ id: "tnt_a", name: "Sample Services" }];
const incident = {
  incidentId: "pic_01JB0000000000000000000001",
  detectedAt: "2026-12-26T04:00:00.000Z",
  noticeDueAt: "2026-12-26T06:00:00.000Z",
  severity: "SEV2",
  class: "SERVICE_DISRUPTION",
  title: "The service was away",
  tenants: [
    {
      tenantId: "tnt_a",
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
      tenantId: "tnt_a",
      requestId: "apr_1",
      writtenBy: "usr_one",
      writtenAt: "2026-12-26T05:00:00.000Z",
    },
  ],
};
const text = {
  severity: "SEV2",
  status: "OPEN",
  affectedData: [],
  known: "The service was away for ten minutes.",
  notKnown: "The cause.",
};

export default function Page() {
  return (
    <main>
      <ProviderIncidentsPage incidents={[incident]} hrefFor={(id) => `/i/${id}`} recordHref="/n" />
      <ProviderIncidentForm
        submit={post}
        tenants={tenants}
        detectedField={
          <BusinessDateTimePicker
            id="detectedAt"
            name="detectedAt"
            label="Detected"
            helpKey="hlp.trust.incident_clock"
            businessDate="2026-12-26"
          />
        }
      />
      <ProviderIncidentPage
        incident={incident}
        tenantName={() => "Sample Services"}
        reviewHref={(tenant, request) => `/review/${tenant}/${request}`}
        viewerId="usr_two"
      >
        <ProviderIncidentNoticeForm
          submit={post}
          tenants={tenants}
          severity="SEV2"
          dataCategories={[{ code: "CONTACT_DETAILS", label: "Contact details" }]}
        />
        <ProviderIncidentTenantsForm submit={post} tenants={tenants} />
        <ProviderIncidentWithdrawForm submit={post} tenants={tenants} />
      </ProviderIncidentPage>
      <ProviderIncidentNoticeReview
        notice={{
          ...text,
          tenantId: "tnt_a",
          openCase: false,
          incidentId: incident.incidentId,
          detectedAt: incident.detectedAt,
        }}
        tenantName="Sample Services"
        approve={post}
        reject={post}
      />
      <IncidentNoticesPage
        notices={[
          {
            ...text,
            id: "pnt_1",
            incidentId: incident.incidentId,
            seq: 1,
            detectedAt: incident.detectedAt,
            dueAt: incident.noticeDueAt,
            notifiedAt: "2026-12-26T05:30:00.000Z",
            late: false,
            reportDueAt: "2026-12-26T10:00:00.000Z",
            class: "SERVICE_DISRUPTION",
            opened: [],
          },
        ]}
      />
    </main>
  );
}
