import { hydrateRoot } from "react-dom/client";
import { TabsPage } from "./tabs-page.js";
import { Ready } from "./ready.js";

const w = window as unknown as { hydrated: Promise<void>; open: number };
w.hydrated = new Promise((resolve) => {
  hydrateRoot(
    document.getElementById("root")!,
    <Ready done={resolve}>
      <TabsPage open={w.open} />
    </Ready>,
  );
});
