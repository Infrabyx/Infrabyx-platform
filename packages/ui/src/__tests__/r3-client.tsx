// The client entry of the R3 page: hydrates the server markup, as a product's bundle would.
import { hydrateRoot } from "react-dom/client";
import { R3Page, type R3View } from "./r3-page.js";

const root = document.getElementById("root")!;
const props = JSON.parse(root.dataset["props"] ?? "{}") as { view: R3View; toastTimeout?: number };
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(root, <R3Page {...props} />, {
    onRecoverableError: (e) => {
      (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
      (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
    },
  });
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
