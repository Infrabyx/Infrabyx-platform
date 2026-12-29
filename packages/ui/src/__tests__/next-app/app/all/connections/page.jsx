// The page "Connections" and its form (group C), each rendered once by a server component. Invented data.
import { ConnectionChoiceForm, ConnectionsPage } from "@infrabyx/ui";

export const dynamic = "force-dynamic";

const post = { action: "/save", csrfToken: "tok" };
const sms = {
  service: "sms",
  chosen: true,
  inUse: "msg91",
  vendors: [
    { adapter: "msg91", name: "First vendor", state: "ready", tried: true, place: 1 },
    { adapter: "gupshup-sms", name: "Second vendor", state: "off", tried: false, place: 2 },
  ],
};

export default function Page() {
  return (
    <main>
      <ConnectionsPage connections={[sms]} test={post} changeHref={(s) => `/connections/${s}`} />
      <ConnectionChoiceForm connection={sms} submit={post} />
    </main>
  );
}
