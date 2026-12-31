import { hydrateRoot } from "react-dom/client";
import { BoardPage } from "./board-page.js";
import { Ready } from "./ready.js";

const w = window as unknown as { hydrated: Promise<void>; hydrationErrors: string[] };
w.hydrationErrors = [];
w.hydrated = new Promise((resolve) => {
  hydrateRoot(
    document.getElementById("root")!,
    <Ready done={resolve}>
      <BoardPage />
    </Ready>,
    {
      onRecoverableError: (e) => w.hydrationErrors.push(String(e)),
    },
  );
});
