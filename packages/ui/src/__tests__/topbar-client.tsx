// The client entry of the compact top bar page (R1-D-530): hydrates the server markup, as a
// product's bundle would.
import { hydrateRoot } from "react-dom/client";
import { WorkbenchPage } from "./workbench-page.js";
import { Ready } from "./ready.js";

const root = document.getElementById("root")!;
(window as unknown as { hydrated: Promise<void> }).hydrated = new Promise((resolve) => {
  hydrateRoot(
    root,
    <Ready done={resolve}>
      <WorkbenchPage variant="classic" compact />
    </Ready>,
    {
      onRecoverableError: (e) => {
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors ??= [];
        (window as unknown as { hydrationErrors: string[] }).hydrationErrors.push(String(e));
      },
    },
  );
});
