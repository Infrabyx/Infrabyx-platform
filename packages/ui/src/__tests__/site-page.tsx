// The pages the browser test of the website frame and of the panels over the page draws, on the server
// and again when the client entry hydrates it. Synthetic data; no product's words.
import {
  AccountMenu,
  AppShell,
  Footer,
  Header,
  NotificationCentre,
  SidebarNav,
  SiteFooter,
  SiteHeader,
  StatusChip,
  TabBar,
  TopBarPanel,
} from "../index.js";

const FOOTER = (
  <Footer
    brand={{ name: "Example Co", href: "/" }}
    columns={[]}
    contact={{
      registeredOffice: ["1 Example Road"],
      phone: "+91 11 0000 0000",
      email: "a@example.test",
    }}
    entityLine="Example Co Private Limited"
    officers={[]}
    social={[]}
    utilities={[{ label: "Sitemap", href: "/sitemap" }]}
    copyright="© 2026 Example Co"
  />
);

const ICON = (
  <svg viewBox="0 0 24 24" width="20" height="20">
    <circle cx="12" cy="12" r="8" fill="currentColor" />
  </svg>
);

export function SitePage() {
  return (
    <AppShell
      header={
        <SiteHeader
          brand={{ name: "Example Co", href: "/" }}
          menu={[
            {
              label: "Services",
              href: "/services",
              current: true,
              lead: "What we do, by the kind of work.",
              links: [
                {
                  label: "Advice",
                  href: "/services/advice",
                  text: "A written answer to one question.",
                  current: true,
                  links: [
                    { label: "For companies", href: "/services/advice/companies" },
                    { label: "For persons", href: "/services/advice/persons" },
                  ],
                },
                { label: "Papers", href: "/services/papers", text: "Drafted and checked for you." },
                {
                  label: "Training",
                  href: "/services/training",
                  text: "Half a day at your office.",
                },
              ],
              note: (
                <>
                  <h2>How it works</h2>
                  <ol>
                    <li>Tell us what you need.</li>
                    <li>We send a plan.</li>
                  </ol>
                  <a className="ibx-button" href="/start">
                    Start
                  </a>
                </>
              ),
            },
            {
              label: "Learn",
              href: "/learn",
              links: [{ label: "Guides", href: "/learn/guides", text: "Short and free." }],
            },
            { label: "About", href: "/about" },
          ]}
          actions={
            <>
              <a href="/sign-in">Sign in</a>
              <a className="ibx-button ibx-button--primary" href="/start">
                Get started
              </a>
            </>
          }
          menuActions={
            <a className="ibx-button" href="/sign-in">
              Sign in
            </a>
          }
        />
      }
      footer={
        <SiteFooter
          tone="panel"
          brand={{ name: "Example Co", href: "/", line: "Plain answers." }}
          rows={[
            {
              columns: ["Advice", "Papers", "Training"].map((heading) => ({
                heading,
                links: [1, 2, 3].map((n) => ({
                  label: `${heading} ${n}`,
                  href: `/${heading}/${n}`,
                })),
              })),
            },
            {
              columns: ["Company", "Help"].map((heading) => ({
                heading,
                links: [1, 2].map((n) => ({ label: `${heading} ${n}`, href: `/${heading}/${n}` })),
              })),
            },
          ]}
          policies={[
            { label: "Privacy", href: "/privacy" },
            { label: "Terms", href: "/terms" },
          ]}
          notes={[
            {
              heading: "Who lends",
              text: [
                "Loans come from ",
                { label: "Example Finance Limited", href: "/lenders/example-finance" },
                " and ",
                { label: "Sample Credit Limited", href: "/lenders/sample-credit" },
                ". Each has a page with its officers and its rates.",
              ],
            },
            {
              text: [
                "Not satisfied with an answer? ",
                { label: "How to complain", href: "/complain" },
                ", or go to the ",
                { label: "Ombudsman", href: "https://example.test/ombudsman", external: true },
                ".",
              ],
            },
          ]}
          contact={{
            registeredOffice: ["1 Example Road", "New Delhi 110001"],
            phone: "+91 11 0000 0000",
            email: "hello@example.test",
            offices: [{ label: "Second office", lines: ["2 Example Road", "Mumbai 400001"] }],
          }}
          groupLink={{ label: "Example Group", href: "https://example.test", external: true }}
          entityLine="Example Co Private Limited · CIN U00000DL2026PTC000000"
          officers={[
            {
              role: "Grievance Officer",
              name: "A. Officer",
              email: "go@example.test",
              href: "/grievance",
            },
          ]}
          social={[]}
          utilities={[{ label: "Sitemap", href: "/sitemap" }]}
          copyright="© 2026 Example Co Private Limited. All rights reserved."
        />
      }
    >
      <h1>Services</h1>
      <p>Synthetic page.</p>
    </AppShell>
  );
}

export function PlainSitePage() {
  return (
    <AppShell
      footer={FOOTER}
      header={
        <Header
          menu
          brand={{ name: "Example Co", href: "/" }}
          nav={["Product", "Pricing", "Security", "Help", "About"].map((label, i) => ({
            label,
            href: `/${i}`,
            current: i === 0,
          }))}
          actions={<a href="/sign-in">Sign in</a>}
        />
      }
    >
      <h1>Product</h1>
    </AppShell>
  );
}

export function PanelsPage() {
  return (
    <AppShell
      footer={FOOTER}
      sidebarDrawer
      drawerFrom="bottom"
      header={
        <Header
          compact
          brand={{ name: "Example Co", href: "/" }}
          utilities={
            <>
              <TopBarPanel
                id="places"
                label="Places"
                text="North"
                action="/switch"
                aside={<a href="/places">All places</a>}
                rows={[
                  { id: "n", title: "North", post: { name: "place", value: "n" }, selected: true },
                ]}
                sections={[
                  {
                    id: "recent",
                    heading: "Opened lately",
                    rows: [
                      {
                        id: "s",
                        title: "South",
                        href: "/south",
                        chip: <StatusChip tone="info">New</StatusChip>,
                      },
                    ],
                  },
                ]}
              />
              <NotificationCentre
                icon={ICON}
                unread={1}
                markAllReadAction="/read"
                timeZone="Asia/Kolkata"
                items={[]}
              />
            </>
          }
          account={
            <AccountMenu
              name="Asha Kumar"
              sections={[
                {
                  id: "me",
                  items: [
                    { id: "profile", label: "Profile", href: "/profile", hint: "Name and photo" },
                    {
                      id: "out",
                      label: "Sign out",
                      form: { action: "/sign-out", fields: { csrf: "tok" } },
                    },
                  ],
                },
              ]}
            />
          }
        />
      }
      sidebar={
        <SidebarNav
          tree={[
            { id: "a", label: "Cases", href: "/a", hint: "Open and closed", icon: ICON },
            {
              id: "b",
              label: "People",
              href: "/b",
              hint: "Who takes part",
              icon: ICON,
              current: true,
            },
            { id: "c", label: "Papers", href: "/c", icon: ICON },
          ]}
        />
      }
      afterFooter={
        <TabBar
          items={[
            { label: "Home", href: "/", icon: ICON, current: true },
            { label: "Cases", href: "/a", icon: ICON, count: 3 },
          ]}
          more={{ skipTarget: true, icon: ICON }}
        />
      }
    >
      <h1>People</h1>
      <button type="button">Outside</button>
    </AppShell>
  );
}

export const SITE_PAGES = { site: SitePage, plain: PlainSitePage, panels: PanelsPage };
