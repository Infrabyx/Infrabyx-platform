// The client entry of the addendum page (R1-D-495): hydrates the server markup, as a product's
// bundle would.
import { hydrateRoot } from "react-dom/client";
import { CardsPage } from "./cards-page.js";

const root = document.getElementById("root")!;
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(root, <CardsPage />, {
    onRecoverableError: (e) => {
      (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
      (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
    },
  });
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
