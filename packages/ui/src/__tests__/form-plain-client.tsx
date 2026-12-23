import { hydrateRoot } from "react-dom/client";
import { FormPlainPage } from "./form-plain-page.js";

const w = window as unknown as { hydrated: Promise<void>; hydrationErrors: string[] };
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(document.getElementById("root")!, <FormPlainPage />, {
    onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
  });
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
