// The client entry of the PR-FBX-997 page: hydrates the server markup, as a product's bundle would.
import { hydrateRoot } from "react-dom/client";
import { SearchGuardPage } from "./search-guard-page.js";
import { Ready } from "./ready.js";

const root = document.getElementById("root")!;
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(
    root,
    <Ready done={resolve}>
      <SearchGuardPage />
    </Ready>,
    {
      onRecoverableError: (e) => {
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
      },
    },
  );
});
