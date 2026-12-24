import { hydrateRoot } from "react-dom/client";
import { CustomFieldsPage } from "./custom-fields-page.js";

const w = window as unknown as {
  props: Parameters<typeof CustomFieldsPage>[0];
  hydrated: Promise<void>;
  hydrationErrors: string[];
};
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(document.getElementById("root")!, <CustomFieldsPage {...w.props} />, {
    onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
  });
  requestAnimationFrame(() => setTimeout(resolve, 0));
});
