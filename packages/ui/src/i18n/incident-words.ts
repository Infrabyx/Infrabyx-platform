// The words of the incident screens (Finbyx PR-FBX-111; R1-D-653). In their own module, so that they
// are not in the base catalogue every client view carries. A product's catalogue wins, as elsewhere:
// it may set any of these keys. The tenant's page is in English and Hindi (`docs/translation-review.md`);
// the operators' screens are the provider's own and in English, as the Studio is.
import type { Catalogue, Messages } from "./messages.js";

const EN = {
  "ui.incident.class.DATA_BREACH": "Data breach",
  "ui.incident.class.UNAUTHORISED_ACCESS": "Unauthorised access",
  "ui.incident.class.MALWARE": "Malware",
  "ui.incident.class.DENIAL_OF_SERVICE": "Denial of service",
  "ui.incident.class.PHISHING": "Phishing",
  "ui.incident.class.SERVICE_DISRUPTION": "Service disruption",
  "ui.incident.class.OTHER": "Other",
  "ui.incident.severity.SEV1": "Severity 1 (highest)",
  "ui.incident.severity.SEV2": "Severity 2",
  "ui.incident.severity.SEV3": "Severity 3",
  "ui.incident.severity.SEV4": "Severity 4 (lowest)",
  "ui.incident.status.OPEN": "Open",
  "ui.incident.status.CONTAINED": "Contained",
  "ui.incident.status.RESOLVED": "Resolved",
  "ui.incident.status.CLOSED": "Closed",
  "ui.incident.notices.title": "Incidents at your provider",
  "ui.incident.notices.description":
    "What your provider told you about incidents that affect your organisation.",
  "ui.incident.notices.none": "No incident notices",
  "ui.incident.notices.none_why": "Your provider has not reported an incident that affects you.",
  "ui.incident.notice.first": "{class}, detected {detected}",
  "ui.incident.notice.more": "{class}, detected {detected}: update {n}",
  "ui.incident.notice.reference": "Reference",
  "ui.incident.notice.sent": "Sent to you",
  "ui.incident.notice.late": "{at}, later than two hours after detection",
  "ui.incident.notice.report_due": "Your own report to RBI is due by",
  "ui.incident.notice.data": "Your data that is affected",
  "ui.incident.notice.data_none": "None known so far",
  "ui.incident.notice.opened": "Opened for you",
  "ui.incident.notice.known": "What is known",
  "ui.incident.notice.not_known": "What is not known yet",
  "ui.incident.list.title": "Incidents at the provider",
  "ui.incident.list.record": "Record an incident",
  "ui.incident.list.none": "No incidents recorded",
  "ui.incident.list.none_why": "An incident that is recorded here starts its two-hour clock.",
  "ui.incident.col.incident": "Incident",
  "ui.incident.col.detected": "Detected",
  "ui.incident.col.severity": "Severity",
  "ui.incident.col.class": "Kind",
  "ui.incident.col.told": "Customers told",
  "ui.incident.col.clock": "Clock",
  "ui.incident.col.first": "First notice",
  "ui.incident.col.customer": "Customer",
  "ui.incident.col.notices": "Notices",
  "ui.incident.col.status": "Status",
  "ui.incident.told": "{told} of {all}",
  "ui.incident.clock.overdue": "Overdue",
  "ui.incident.clock.due": "Not told yet",
  "ui.incident.clock.late": "Told late",
  "ui.incident.clock.done": "Told in time",
  "ui.incident.clock.all_done": "All told",
  "ui.incident.clock.withdrawn": "Recorded by mistake",
  "ui.incident.clock.no_notice": "No notice needed",
  "ui.incident.clock.due_by": "Due by {at}",
  "ui.incident.clock.told_at": "Told {at}",
  "ui.incident.no_status": "None yet",
  "ui.incident.facts.due": "First notice due by",
  "ui.incident.tenants": "Affected customers",
  "ui.incident.waiting": "Waiting for a second person",
  "ui.incident.waiting.written": "Written {at}",
  "ui.incident.waiting.own": "You wrote it: a different person must approve it",
  "ui.incident.form.title": "Title",
  "ui.incident.form.title_hint": "For your own team. It does not go to a customer.",
  "ui.incident.form.detected": "Detected (India time)",
  "ui.incident.form.detected_hint":
    "When it was noticed, not when it began. The clocks start here.",
  "ui.incident.form.customers": "Affected customers",
  "ui.incident.form.customers_hint": "You can add others later.",
  "ui.incident.form.record": "Record the incident",
  "ui.incident.form.add_title": "Add affected customers",
  "ui.incident.form.add": "Add the customers",
  "ui.incident.form.add_hint":
    "Customers found to be affected later. The clock does not start again.",
  "ui.incident.form.withdraw_title": "Take out customers recorded by mistake",
  "ui.incident.form.withdraw_hint":
    "Only customers who were sent no notice. They stay in the list, marked as a mistake.",
  "ui.incident.form.withdraw_reason": "Why it was a mistake",
  "ui.incident.form.withdraw": "Take the customers out",
  "ui.incident.form.choose": "Choose one",
  "ui.incident.form.write": "Write a notice",
  "ui.incident.form.customer": "Customer",
  "ui.incident.form.severity_for": "Severity for this customer",
  "ui.incident.form.data": "Affected data",
  "ui.incident.form.data_hint": "Leave it empty when none is known.",
  "ui.incident.form.known_hint":
    "Only about this customer. No other customer's name and no person's details.",
  "ui.incident.form.not_known_hint": "What you are still finding out.",
  "ui.incident.form.open_case": "Open the customer's own draft record from this notice",
  "ui.incident.form.request": "Send for approval",
  "ui.incident.review.title": "Notice to {customer}",
  "ui.incident.review.open_case": "Their draft record",
  "ui.incident.review.open_case_yes": "Opened when you approve",
  "ui.incident.review.open_case_no": "Not opened",
  "ui.incident.review.approve": "Approve and send",
  "ui.incident.review.reason": "Why you reject it",
  "ui.incident.review.reject": "Reject",
} as const;

const HI: Partial<Record<keyof typeof EN, string>> = {
  "ui.incident.class.DATA_BREACH": "डेटा उल्लंघन",
  "ui.incident.class.UNAUTHORISED_ACCESS": "अनधिकृत पहुँच",
  "ui.incident.class.MALWARE": "मैलवेयर",
  "ui.incident.class.DENIAL_OF_SERVICE": "सेवा से इनकार का हमला",
  "ui.incident.class.PHISHING": "फ़िशिंग",
  "ui.incident.class.SERVICE_DISRUPTION": "सेवा में रुकावट",
  "ui.incident.class.OTHER": "अन्य",
  "ui.incident.severity.SEV1": "गंभीरता 1 (सबसे अधिक)",
  "ui.incident.severity.SEV2": "गंभीरता 2",
  "ui.incident.severity.SEV3": "गंभीरता 3",
  "ui.incident.severity.SEV4": "गंभीरता 4 (सबसे कम)",
  "ui.incident.status.OPEN": "खुली",
  "ui.incident.status.CONTAINED": "नियंत्रण में",
  "ui.incident.status.RESOLVED": "हल हो गई",
  "ui.incident.status.CLOSED": "बंद",
  "ui.incident.col.severity": "गंभीरता",
  "ui.incident.col.status": "स्थिति",
  "ui.incident.notices.title": "आपके प्रदाता के यहाँ हुई घटनाएँ",
  "ui.incident.notices.description":
    "आपके संगठन पर असर डालने वाली घटनाओं के बारे में प्रदाता ने आपको क्या बताया।",
  "ui.incident.notices.none": "घटना की कोई सूचना नहीं",
  "ui.incident.notices.none_why": "आपके प्रदाता ने आप पर असर डालने वाली कोई घटना नहीं बताई है।",
  "ui.incident.notice.first": "{class}, {detected} को पता चला",
  "ui.incident.notice.more": "{class}, {detected} को पता चला: अपडेट {n}",
  "ui.incident.notice.reference": "संदर्भ",
  "ui.incident.notice.sent": "आपको भेजा गया",
  "ui.incident.notice.late": "{at}, पता चलने के दो घंटे से अधिक बाद",
  "ui.incident.notice.report_due": "RBI को आपकी अपनी रिपोर्ट की अंतिम समय-सीमा",
  "ui.incident.notice.data": "आपका प्रभावित डेटा",
  "ui.incident.notice.data_none": "अभी तक कोई ज्ञात नहीं",
  "ui.incident.notice.opened": "आपके लिए खोला गया",
  "ui.incident.notice.known": "क्या पता है",
  "ui.incident.notice.not_known": "अभी क्या पता नहीं है",
};

export type IncidentWord = keyof typeof EN;
/** The Hindi words, drafted by the platform and not yet reviewed (R1-D-490 (b)). */
export const INCIDENT_DRAFT_WORDS = HI;

/** `t` with the incident screens' own words behind the product's catalogue. */
export function incidentWords(
  t: Messages,
): (key: IncidentWord, vars?: Readonly<Record<string, string | number>>) => string {
  const own = /^hi\b/.test(t.locale) ? HI : {};
  return (key, vars = {}) => {
    const set = t.t(key, vars);
    if (set !== key) return set;
    const text = (own as Catalogue)[key] ?? EN[key];
    return text.replace(/\{([a-z_]+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));
  };
}
