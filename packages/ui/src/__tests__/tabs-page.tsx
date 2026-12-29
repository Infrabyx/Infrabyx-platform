// One line of page tabs, for the browser test and its client bundle.
import { PageTabs } from "../components/nav.js";
import type { NavTree } from "../components/nav-core.js";

export const TAB_LABELS = ["Overview of filings", "Documents", "People and roles", "History"];

/** Four pages of one module, the `open`-th of them open. */
export function TabsPage({ open }: { open: number }) {
  const pages = TAB_LABELS.map((label, i) => ({
    ...{ id: `t${i}`, label, href: `/t/${i}`, current: i === open },
  }));
  const tree: NavTree = [{ id: "m", label: "Filings", href: "/t", current: true, pages }];
  return (
    <main>
      <h1>Filings</h1>
      <PageTabs tree={tree} shown={6} />
    </main>
  );
}
