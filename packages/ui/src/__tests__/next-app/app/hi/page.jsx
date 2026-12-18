// The same screen with a translator passed to every server wrapper (`t={messages("hi-IN")}`).
import { messages } from "@infrabyx/ui/i18n";
import { Screen } from "../../screen.jsx";

export const dynamic = "force-dynamic";

export default function Page() {
  return <Screen t={messages("hi-IN")} />;
}
