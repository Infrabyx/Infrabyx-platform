import { hydrateRoot } from "react-dom/client";
import { FormPlainPage } from "./form-plain-page.js";
import { Ready } from "./ready.js";

const w = window as unknown as { hydrated: Promise<void>; hydrationErrors: string[] };
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(
    document.getElementById("root")!,
    <Ready done={resolve}>
      <FormPlainPage />
    </Ready>,
    {
      onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
    },
  );
});
