// The default catalogue: no `t` passed, as FinbyxCl's staff pages render the shell (PR-FBX-991).
import { Screen } from "../screen.jsx";

// Rendered per request, as a signed-in page is: a fault shows as a 500, not at build time.
export const dynamic = "force-dynamic";

export default function Page() {
  return <Screen />;
}
