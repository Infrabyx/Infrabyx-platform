import { hydrateRoot } from "react-dom/client";
import { TabsPage } from "./tabs-page.js";

const w = window as unknown as { hydrated: Promise<void>; open: number };
w.hydrated = new Promise((resolve) => {
  hydrateRoot(document.getElementById("root")!, <TabsPage open={w.open} />);
  requestAnimationFrame(() => setTimeout(resolve, 50));
});
