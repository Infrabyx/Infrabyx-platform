import { hydrateRoot } from "react-dom/client";
import { FormGuardsPage } from "./form-guards-page.js";

const w = window as unknown as { hydrated: Promise<void>; hydrationErrors: string[] };
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(document.getElementById("root")!, <FormGuardsPage />, {
    onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
  });
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
