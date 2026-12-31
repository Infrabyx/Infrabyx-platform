// The client entry of the website-frame pages: hydrates the server markup, as a product's bundle would.
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { SITE_PAGES } from "./site-page.js";
import { Ready } from "./ready.js";

const root = document.getElementById("root")!;
const win = window as unknown as { hydrated: Promise<void>; hydrationErrors: string[] };
win.hydrationErrors = [];
win.hydrated = new Promise((resolve) => {
  hydrateRoot(
    root,
    <Ready done={resolve}>
      {createElement(SITE_PAGES[root.dataset["page"] as keyof typeof SITE_PAGES])}
    </Ready>,
    {
      onRecoverableError: (e) => win.hydrationErrors.push(String(e)),
    },
  );
});
