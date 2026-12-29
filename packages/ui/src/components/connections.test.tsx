// The page "Connections" (group C; R1-D-760): what it shows, and what the form gives back.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CONNECTION_DRAFT_WORDS } from "../i18n/connection-words.js";
import { messages } from "../i18n/messages.js";
import {
  ConnectionChoiceForm,
  connectionChoiceFrom,
  ConnectionsPage,
  type ConnectionView,
} from "./connections.js";

const post = { action: "/test", csrfToken: "tok" };
const sms: ConnectionView = {
  service: "sms",
  chosen: true,
  inUse: "msg91",
  vendors: [
    { adapter: "msg91", name: "MSG91", state: "ready", tried: true, place: 1 },
    { adapter: "gupshup-sms", name: "Gupshup", state: "off", tried: false, place: null },
  ],
};
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe("ConnectionsPage", () => {
  it("shows the vendors with their state, and a test button only where a vendor is on", () => {
    const out = html(<ConnectionsPage connections={[sms]} test={post} />);
    for (const word of ["SMS", "MSG91", "In use", "Gupshup", "Off", "Not chosen"])
      expect(out).toContain(word);
    expect(out.match(/name="adapter"/g)).toHaveLength(1);
    expect(out).toContain('value="msg91"');
    expect(html(<ConnectionsPage connections={[sms]} />)).not.toContain('name="adapter"');
  });

  it("says the answer of a test, and never more than that", () => {
    const out = html(
      <ConnectionsPage
        connections={[sms]}
        test={post}
        results={{ msg91: { status: "down", at: "2026-12-29T10:00:00.000Z" } }}
      />,
    );
    expect(out).toContain("No answer, 29 Dec 2026, 15:30 IST");
  });

  it("offers the change, or the change that waits, not both", () => {
    const change = (s: string) => `/change/${s}`;
    expect(html(<ConnectionsPage connections={[sms]} changeHref={change} />)).toContain(
      "/change/sms",
    );
    const waits = html(
      <ConnectionsPage connections={[sms]} changeHref={change} waitingHref={() => "/check/1"} />,
    );
    expect(waits).toContain("/check/1");
    expect(waits).toContain("A change waits for a second person");
    expect(waits).not.toContain("/change/sms");
  });

  it("says so when no vendor can be used, when nobody chose, and when there is nothing", () => {
    const none = { ...sms, service: "kyc_ckyc", inUse: null, vendors: [] };
    expect(html(<ConnectionsPage connections={[none]} />)).toContain(
      "No vendor can be used for this yet",
    );
    expect(html(<ConnectionsPage connections={[{ ...sms, chosen: false }]} />)).toContain(
      "Nobody has chosen",
    );
    expect(html(<ConnectionsPage connections={[]} />)).toContain("No services to show");
    expect(html(<ConnectionsPage connections={[{ ...sms, service: "own_service" }]} />)).toContain(
      "own_service",
    );
  });

  it("speaks Hindi", () => {
    const out = html(<ConnectionsPage connections={[sms]} t={messages("hi-IN")} />);
    expect(out).toContain(CONNECTION_DRAFT_WORDS["ui.connection.title"]);
    expect(out).not.toContain("Not chosen");
  });
});

describe("ConnectionChoiceForm", () => {
  it("starts with the order in force and names a vendor that is off", () => {
    const out = html(<ConnectionChoiceForm connection={sms} submit={post} />);
    expect(out).toContain("Choose the vendors: SMS");
    expect(out).toMatch(/<option value="msg91" selected="">MSG91/);
    expect(out).toContain("Gupshup (Off)");
    expect(out).toContain("A second person approves the change");
  });

  it("reads the order back, and refuses an empty first, a doubled and an unknown choice", () => {
    const read = (f: Record<string, unknown>) => connectionChoiceFrom(f, sms);
    expect(read({ choice1: "gupshup-sms", choice2: "msg91" })).toEqual({
      order: ["gupshup-sms", "msg91"],
    });
    expect(read({ choice1: "msg91", choice2: "" })).toEqual({ order: ["msg91"] });
    for (const [f, field] of [
      [{ choice1: "", choice2: "msg91" }, "choice1"],
      [{ choice1: "msg91", choice2: "msg91" }, "choice2"],
      [{ choice1: "cibil" }, "choice1"],
      [{ choice1: ["msg91"] }, "choice1"],
    ] as const)
      expect(read(f)).toMatchObject({ errors: [{ fieldId: field }] });
  });
});
