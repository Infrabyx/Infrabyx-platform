// The generated settings page's test pages (PR-FBX-15 part (5), R1-D-514): the home with
// "Needs your attention", saved choices and Customise, and one section with its filter chips.
// Synthetic data only: no product's names, rules or values.
import { renderToString } from "react-dom/server";
import {
  COMPONENT_CSS,
  SettingsHome,
  SettingsSectionView,
  WORKBENCH_CSS,
  type SettingsSection,
} from "../index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";

export const SECTIONS: SettingsSection[] = [
  {
    id: "loans",
    title: "Loan terms",
    description: "Tenors, amounts and charges offered to borrowers.",
    href: "/settings/loans",
    lines: [
      {
        key: "demo.loan.max_tenor_months",
        label: "Longest tenor",
        help: "The longest repayment period offered, in months.",
        href: "/settings/k/demo.loan.max_tenor_months",
        kind: "commercial",
        value: "60 months",
        effectiveFrom: "01-12-2026",
        action: { kind: "propose", href: "/settings/k/demo.loan.max_tenor_months/propose" },
        changedRecently: true,
      },
      {
        key: "demo.loan.penal_rate",
        label: "Penal charge rate",
        help: "Charged on overdue instalments.",
        href: "/settings/k/demo.loan.penal_rate",
        kind: "regulatory",
        citation: "Example direction, para 4",
        value: "2.00% a year",
        effectiveFrom: "01-04-2026",
        pending: { effectiveFrom: "01-01-2027" },
        action: { kind: "approve", href: "/settings/v/demo-9" },
      },
    ],
  },
  {
    id: "collections",
    title: "Collections",
    description: "Reminders and grace periods.",
    href: "/settings/collections",
    lines: [
      {
        key: "demo.collect.grace_days",
        label: "Grace period",
        help: "Days after the due date before a reminder is sent.",
        href: "/settings/k/demo.collect.grace_days",
        kind: "commercial",
        value: "3 days",
        effectiveFrom: "01-10-2026",
        scheduled: { effectiveFrom: "05-01-2027" },
      },
    ],
  },
  {
    id: "brand",
    title: "Sender and brand",
    href: "/settings/brand",
    lines: [
      {
        key: "demo.brand.sender_domain",
        label: "Sender domain",
        help: "The verified domain your organisation's email comes from.",
        href: "/settings/k/demo.brand.sender_domain",
        kind: "fixed",
        value: "Not set",
        setupIncomplete: true,
      },
    ],
  },
  {
    id: "misc",
    title: "Other",
    href: "/settings/misc",
    lines: [
      {
        key: "demo.misc.timezone",
        label: "Time zone",
        href: "/settings/k/demo.misc.timezone",
        kind: "commercial",
        value: "Asia/Kolkata",
      },
    ],
  },
];

const HREFS = {
  all: "/settings/loans",
  action: "/settings/loans?filter=action",
  pending: "/settings/loans?filter=pending",
  scheduled: "/settings/loans?filter=scheduled",
  regulatory: "/settings/loans?filter=regulatory",
  recent: "/settings/loans?filter=recent",
};

export function SettingsTestPage({
  view = "home",
  query,
}: {
  view?: "home" | "section";
  query?: string | undefined;
}) {
  return (
    <main id="main" className="sp-main">
      <h1>{view === "home" ? "Settings" : "Loan terms"}</h1>
      {view === "home" ? (
        <SettingsHome
          sections={SECTIONS}
          arrangement={{ pinned: ["collections"], hidden: ["misc"] }}
          searchAction="/settings"
          query={query}
          attention={{
            pending: { count: 1, href: "/settings?attention=pending" },
            drafts: { count: 0, href: "/settings?attention=drafts" },
            scheduled: { count: 1, href: "/settings?attention=scheduled" },
            setup: { count: 1, href: "/settings?attention=setup" },
            withinDays: 7,
          }}
          customise={{ action: "/settings/customise", csrf: { name: "csrf", value: "token-1" } }}
        />
      ) : (
        <SettingsSectionView
          section={SECTIONS[0]!}
          searchAction="/settings/loans"
          query={query}
          filterHrefs={HREFS}
        />
      )}
    </main>
  );
}

export function settingsDocument(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
  view?: "home" | "section";
  query?: string | undefined;
  script?: boolean;
}): string {
  const body = renderToString(<SettingsTestPage view={o.view ?? "home"} query={o.query} />);
  const wb = o.style === "workbench";
  const layout = "body { margin: 0; } .sp-main { padding: var(--space-4); max-width: 64rem; }";
  return `<!doctype html><html lang="en-IN" data-view="${o.view ?? "home"}" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Settings · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}\n${layout}</style></head><body><div id="root">${body}</div>${o.script ? '<script src="/client.js"></script>' : ""}</body></html>`;
}
