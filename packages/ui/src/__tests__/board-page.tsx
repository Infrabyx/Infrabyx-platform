// The stage board of the browser tests (PR-OH-29). Synthetic data.
import { StageBoard } from "../board/index.js";

export function BoardPage() {
  return (
    <main id="main">
      <h1>Tickets</h1>
      <StageBoard
        id="tickets"
        label="Tickets by stage"
        action="/tickets/move"
        csrfToken="tok"
        stages={[
          {
            id: "new",
            label: "New",
            count: 12,
            more: { href: "/tickets?s=new", label: "All new" },
          },
          { id: "doing", label: "In progress", summary: "2 due today" },
          { id: "done", label: "Done" },
        ]}
        cards={[
          { id: "T1", stage: "new", title: "Broken link", href: "/tickets/T1", version: 3 },
          { id: "T2", stage: "new", title: "Slow page", moveTo: ["doing"] },
          { id: "T3", stage: "doing", title: "Closed month", fixedReason: "The month is closed." },
        ]}
      />
    </main>
  );
}
