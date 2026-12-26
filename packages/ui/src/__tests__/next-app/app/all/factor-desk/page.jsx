// The reset of second factors by the platform (R1-D-661), rendered once by a server component.
// Synthetic and generic data.
import { CustomerFactorResetPage, CustomerFactorResetsPage } from "@infrabyx/ui";

export const dynamic = "force-dynamic";

const post = { action: "/save", csrfToken: "tok" };
const request = {
  resetId: "AAAAAAAAAAAAAAAAAAAAAA",
  userId: "usr_1",
  requestedAt: "2026-12-26T04:00:00.000Z",
  expiresAt: "2027-01-02T04:00:00.000Z",
};

export default function Page() {
  return (
    <main>
      <CustomerFactorResetsPage
        requests={[request]}
        accountName={() => "Sample account"}
        hrefFor={(id) => `/resets/${id}`}
      />
      <CustomerFactorResetPage
        request={request}
        accountName="Sample account"
        viewerId="usr_one"
        check={post}
        confirm={post}
        stop={post}
        tellAgain={post}
      />
    </main>
  );
}
