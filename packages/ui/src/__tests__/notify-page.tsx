// The notification centre and preferences test page (R1-D-511): server markup only, no script.
// Synthetic data only.
import { renderToString } from "react-dom/server";
import {
  COMPONENT_CSS,
  NotificationCentre,
  NotificationPreferences,
  WORKBENCH_CSS,
} from "../index.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";

const bell = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </svg>
);

export function NotifyPage({
  empty = false,
  layout = "cards",
}: {
  empty?: boolean;
  layout?: "cards" | "table";
}) {
  return (
    <>
      <header className="np-bar">
        <NotificationCentre
          icon={bell}
          unread={empty ? 0 : 2}
          markAllReadAction="/notifications/read-all"
          csrf={{ name: "csrf", value: "token-1" }}
          allHref="/notifications"
          timeZone="Asia/Kolkata"
          items={
            empty
              ? []
              : [
                  {
                    id: "inm_1",
                    title: "Returned for changes: loan sanction",
                    href: "/notifications/inm_1/open",
                    createdAt: "2026-12-21T05:30:00Z",
                    readAt: null,
                  },
                  {
                    id: "inm_2",
                    title: "Scheduled: penal charge rate from 1 January",
                    description: "Approved by the checker; takes effect on 01-01-2027.",
                    href: "/notifications/inm_2/open",
                    createdAt: "2026-12-20T10:00:00Z",
                    readAt: "2026-12-20T11:00:00Z",
                  },
                  {
                    id: "inm_3",
                    title: "Approved: branch limit change",
                    href: "/notifications/inm_3/open",
                    createdAt: "2026-12-21T06:00:00Z",
                    readAt: null,
                  },
                ]
          }
        />
      </header>
      <main id="main" className="np-main">
        <h1>Notification preferences</h1>
        <NotificationPreferences
          layout={layout}
          action="/settings/notifications"
          csrf={{ name: "csrf", value: "token-1" }}
          emailAvailable={false}
          quietHours="21:00-08:00"
          digestTime="08:30"
          value={{ "inbox.mention": { email: false } }}
          classes={[
            {
              id: "approval.decided",
              label: "Request decided",
              group: "Approvals",
              helpKey: "hlp.notify.approval.decided",
              channels: ["inapp", "email"],
              mandatory: true,
              actionItem: true,
            },
            {
              id: "inbox.mention",
              label: "Mentions",
              group: "Inbox",
              helpKey: "hlp.notify.inbox.mention",
              channels: ["email", "inapp"],
            },
          ]}
        />
      </main>
    </>
  );
}

export function notifyDocument(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
  empty?: boolean;
  layout?: "cards" | "table";
}): string {
  const body = renderToString(<NotifyPage empty={o.empty ?? false} layout={o.layout ?? "cards"} />);
  const wb = o.style === "workbench";
  const layout =
    "body { margin: 0; } .np-bar { display: flex; justify-content: flex-end; padding: var(--space-2) var(--space-4); } .np-main { padding: var(--space-4); max-width: 48rem; }";
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Notifications · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}\n${layout}</style></head><body>${body}</body></html>`;
}
