import { hydrateRoot } from "react-dom/client";
import { FormGuardsPage } from "./form-guards-page.js";
import { Ready } from "./ready.js";

const w = window as unknown as { hydrated: Promise<void>; hydrationErrors: string[] };
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(
    document.getElementById("root")!,
    <Ready done={resolve}>
      <FormGuardsPage />
    </Ready>,
    {
      onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
    },
  );
});
