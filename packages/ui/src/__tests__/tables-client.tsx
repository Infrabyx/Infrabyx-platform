// The client entry of the R2c page: hydrates the server markup, as a product's bundle would.
import { hydrateRoot } from "react-dom/client";
import { TablesPage, type TablesView } from "./tables-page.js";

const root = document.getElementById("root")!;
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(root, <TablesPage view={(root.dataset["view"] ?? "list") as TablesView} />, {
    onRecoverableError: (e) => {
      (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
      (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
    },
  });
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
