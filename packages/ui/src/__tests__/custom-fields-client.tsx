import { hydrateRoot } from "react-dom/client";
import { CustomFieldsPage } from "./custom-fields-page.js";
import { Ready } from "./ready.js";

const w = window as unknown as {
  props: Parameters<typeof CustomFieldsPage>[0];
  hydrated: Promise<void>;
  hydrationErrors: string[];
};
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(
    document.getElementById("root")!,
    <Ready done={resolve}>
      <CustomFieldsPage {...w.props} />
    </Ready>,
    {
      onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
    },
  );
});
