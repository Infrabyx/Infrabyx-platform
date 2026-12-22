// The client entry of the controls page: hydrates the server markup, as a product's bundle would.
import { hydrateRoot } from "react-dom/client";
import { ControlsPage } from "./controls-page.js";

const root = document.getElementById("root")!;
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(
    root,
    <ControlsPage
      serverErrors={root.dataset["serverErrors"] === "1"}
      groups={root.dataset["groups"] === "1"}
    />,
    {
      onRecoverableError: (e) => {
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
      },
    },
  );
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
