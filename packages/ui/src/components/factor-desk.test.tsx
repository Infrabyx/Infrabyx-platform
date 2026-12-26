// The platform's two screens for somebody who lost every second factor (R1-D-661).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CustomerFactorDeskRequest } from "@infrabyx/contracts";
import { CustomerFactorResetPage, CustomerFactorResetsPage } from "../index.js";

const NOW = new Date("2026-12-28T04:00:00.000Z");
const asked: CustomerFactorDeskRequest = {
  resetId: "AAAAAAAAAAAAAAAAAAAAAA",
  userId: "kc-1",
  requestedAt: "2026-12-26T04:00:00.000Z",
  expiresAt: "2027-01-02T04:00:00.000Z",
};
const checked: CustomerFactorDeskRequest = {
  ...asked,
  check: {
    by: "usr_one",
    at: "2026-12-26T05:00:00.000Z",
    method: "video_call",
    reference: "case 4711",
  },
};
const confirmed = (
  opensAt: string,
  byPlatform = true,
  noticed = true,
): CustomerFactorDeskRequest => ({
  ...checked,
  confirmed: { at: "2026-12-26T06:00:00.000Z", opensAt, byPlatform, noticed },
});
const page = (request: CustomerFactorDeskRequest, over: object = {}) =>
  renderToStaticMarkup(
    <CustomerFactorResetPage
      request={request}
      accountName="Account 7"
      viewerId="usr_two"
      check={{ action: "/check", csrfToken: "tok" }}
      confirm={{ action: "/confirm" }}
      stop={{ action: "/stop" }}
      tellAgain={{ action: "/tell" }}
      now={NOW}
      {...over}
    />,
  );

describe("the reset of second factors by the platform", () => {
  it("offers only the step that is next", () => {
    const first = page(asked);
    expect(first).toContain('action="/check"');
    expect(first).toContain('name="csrf" value="tok"');
    expect(first).toContain('name="code"');
    expect(first).toContain('action="/stop"');
    expect(first).not.toContain('action="/confirm"');
    const second = page(checked);
    expect(second).toContain('action="/confirm"');
    expect(second).toContain('action="/stop"');
    expect(second).not.toContain('action="/check"');
    expect(second).toContain("case 4711");
    const third = page(confirmed("2026-12-29T06:00:00.000Z"));
    expect(third).not.toMatch(/"\/(check|confirm)"/);
    expect(third).toContain("Waiting time runs");
    expect(third).toContain("29 Dec 2026, 11:30 IST");
  });

  it("who made the check is told that somebody else confirms", () => {
    const own = page(checked, { viewerId: "usr_one" });
    expect(own).toContain("Another person has to confirm it");
    expect(own).not.toContain('action="/confirm"');
  });

  it("asks to send the notice again as long as the person was not told", () => {
    const at = "2026-12-29T06:00:00.000Z";
    expect(page(confirmed(at, true, false))).toContain('action="/tell"');
    expect(page(confirmed(at))).not.toContain('action="/tell"');
    expect(page(confirmed(at, false, false))).not.toContain('action="/tell"');
    expect(page(checked)).not.toContain('action="/tell"');
  });

  it("the list says how far each request is, and what the page is for when there is none", () => {
    const list = (requests: CustomerFactorDeskRequest[]) =>
      renderToStaticMarkup(
        <CustomerFactorResetsPage
          requests={requests}
          accountName={(id) => `Account ${id}`}
          hrefFor={(id) => `/resets/${id}`}
          now={NOW}
        />,
      );
    const all = list([
      asked,
      checked,
      confirmed("2026-12-29T06:00:00.000Z"),
      confirmed("2026-12-28T03:00:00.000Z"),
      confirmed("2026-12-29T06:00:00.000Z", false),
    ]);
    for (const words of [
      "Identity check needed",
      "Waits for the second person",
      "Waiting time runs",
      "The person can finish it",
      "Confirmed by a colleague",
    ])
      expect(all).toContain(words);
    expect(all).toContain('href="/resets/AAAAAAAAAAAAAAAAAAAAAA"');
    expect(list([])).toContain("No open requests");
  });

  it("keeps what was typed and ties each error to its field", () => {
    const out = page(asked, {
      values: { reference: "x", method: "in_person" },
      errors: [{ fieldId: "reference", message: "Too short" }],
    });
    expect(out).toContain('value="x"');
    expect(out).toContain('href="#reference"');
    expect(out.match(/Too short/g)).toHaveLength(2);
  });
});
