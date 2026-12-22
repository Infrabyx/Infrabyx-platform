// A sample work page built from the whole-block components (R1-D-483), for the browser test and
// the comparison page. Synthetic and generic: no product's names, screens or icons.
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BlockList,
  Button,
  ClickableCard,
  COMPONENT_CSS,
  DateDisplay,
  Drawer,
  EmptyState,
  FilterChips,
  filterChipsFromQuery,
  HelpButton,
  ListRow,
  OptionCardGroup,
  Skeleton,
  StatusChip,
  StickyActionBar,
  Tile,
  WORKBENCH_CSS,
} from "../index.js";
import { formatAmountShortInr } from "../i18n/format.js";
import { themeCss, type Product, type Theme } from "../tokens/index.js";

const svg = (d: string): ReactNode => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);
const ICON = {
  file: svg("M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5"),
  user: svg("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0"),
  inbox: svg("M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z"),
};

const filters = filterChipsFromQuery("/work", "status=overdue&branch=north&sort=age", [
  { key: "status", label: "Status", valueLabel: (v) => (v === "overdue" ? "Overdue" : v) },
  { key: "branch", label: "Branch", valueLabel: (v) => (v === "north" ? "North" : v) },
]);

export interface PageOptions {
  drawer?: "md" | "lg";
}

function Page({ drawer }: PageOptions) {
  return (
    <>
      <main className="ibx-main" id="main">
        <h1>Work queue</h1>
        <p>
          Items assigned to you today. <a href="/help/queue">How the queue is sorted</a>.
        </p>
        <BlockList layout="tiles" label="Key figures">
          <Tile
            href="/work?status=due"
            title="Due today"
            value="38"
            context="6 more than yesterday"
            trend="up"
            actions={
              <HelpButton
                label="Due today"
                entry={{
                  key: "hlp.queue.due",
                  term: "Due today",
                  plain: "Items whose due date is today.",
                }}
              />
            }
          />
          <Tile
            href="/work?status=overdue"
            title="Overdue"
            value="7"
            context="2 fewer than yesterday"
            trend="down"
          />
          <Tile
            href="/work/amounts"
            title="Amount pending"
            value={formatAmountShortInr(123_456_789)}
            context="Across 45 items"
          />
          <Tile title="Escalated" value="0" disabledReason="No access to escalations." />
        </BlockList>

        <FilterChips
          chips={filters.chips}
          {...(filters.clearHref ? { clearHref: filters.clearHref } : {})}
        />

        <BlockList heading="Overdue" count={3}>
          <ListRow
            href="/work/101"
            title="Item 101"
            icon={ICON.file}
            facts={["North branch", "Second follow-up"]}
            status={<StatusChip tone="danger">Overdue</StatusChip>}
            aside={<DateDisplay date="2026-12-14T12:00:00+05:30" />}
            actions={
              <Button variant="secondary" type="button">
                Assign
              </Button>
            }
          />
          <ListRow
            href="/work/102"
            title="Item 102"
            icon={ICON.user}
            facts={["South branch"]}
            status={<StatusChip tone="warning">Due soon</StatusChip>}
            aside={<DateDisplay date="2026-12-18T12:00:00+05:30" />}
            current
          />
          <ListRow
            href="/work/103"
            title="Item 103"
            icon={ICON.inbox}
            description="Waiting for a document."
            status={<StatusChip tone="info">Waiting</StatusChip>}
            aside={<DateDisplay date="2026-12-20T12:00:00+05:30" />}
          />
        </BlockList>

        <BlockList heading="Start something" layout="cards">
          <ClickableCard
            href="/work/new/visit"
            icon={ICON.user}
            title="Plan a visit"
            description="Pick a borrower and a time slot."
          />
          <ClickableCard
            href="/work/new/upload"
            icon={ICON.file}
            title="Upload a file"
            description="Statements, receipts or letters."
            status={<StatusChip tone="success">Ready</StatusChip>}
            selected
          />
          <ClickableCard
            href="/work/new/bulk"
            icon={ICON.inbox}
            title="Bulk update"
            description="Change many items at once."
            disabledReason="Only a team lead can do this."
          />
        </BlockList>

        <form id="prefs" action="/work/prefs" method="post">
          <OptionCardGroup
            legend="Reminder channel"
            name="channel"
            defaultValue="sms"
            required
            columns={3}
            options={[
              { value: "sms", label: "Text message", description: "Sent at 10:00." },
              { value: "mail", label: "Email", description: "Sent with the statement." },
              {
                value: "call",
                label: "Call",
                description: "Placed by the team.",
                disabledReason: "Not on weekends.",
              },
            ]}
          />
          <OptionCardGroup
            legend="Include"
            name="include"
            type="checkbox"
            defaultValue={["notes"]}
            options={[
              { value: "notes", label: "Notes" },
              { value: "history", label: "History" },
            ]}
          />
          <EmptyState
            purpose="Saved replies you write appear here."
            icon={ICON.inbox}
            action={{ label: "Write a reply", href: "/work/replies/new" }}
          />
          <Skeleton shape="text" rows={3} />
          <StickyActionBar status="Saved 2 minutes ago">
            <Button variant="secondary" type="button">
              Cancel
            </Button>
            <Button variant="primary" type="submit">
              Save
            </Button>
          </StickyActionBar>
        </form>
      </main>
      {drawer ? (
        <Drawer
          title="Item 102"
          subtitle="South branch · due 18-12-2026"
          closeHref="/work?status=overdue"
          size={drawer}
          footer={
            <Button variant="primary" type="button">
              Mark done
            </Button>
          }
        >
          <p>The borrower asked for a call after 16:00.</p>
        </Drawer>
      ) : null}
    </>
  );
}

/** The whole document; `style` "workbench" links the opt-in stylesheet. */
export function blocksDocument(o: {
  product: Product;
  theme: Theme;
  style: "default" | "workbench";
  drawer?: "md" | "lg";
}): string {
  const body = renderToStaticMarkup(<Page {...(o.drawer ? { drawer: o.drawer } : {})} />);
  const wb = o.style === "workbench";
  return `<!doctype html><html lang="en-IN" data-theme="${o.theme}"${wb ? ' data-ibx-style="workbench" data-density="compact"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Work queue · Example Co</title><style>${themeCss(o.product)}\n${COMPONENT_CSS}\n${wb ? WORKBENCH_CSS : ""}</style></head><body>${body}</body></html>`;
}
