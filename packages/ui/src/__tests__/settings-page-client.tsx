// The client entry of the settings test page (R1-D-514): hydrates the server markup, as a product's
// bundle would, so the search filters as the person types.
import { hydrateRoot } from "react-dom/client";
import { SettingsTestPage } from "./settings-page-fixture.js";
import { Ready } from "./ready.js";

const root = document.getElementById("root")!;
const view = (document.documentElement.dataset["view"] ?? "home") as "home" | "section";
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(
    root,
    <Ready done={resolve}>
      <SettingsTestPage view={view} />
    </Ready>,
    {
      onRecoverableError: (e) => {
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
      },
    },
  );
});
